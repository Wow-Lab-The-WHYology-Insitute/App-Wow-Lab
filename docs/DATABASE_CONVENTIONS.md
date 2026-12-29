# Database Conventions

Canonical database conventions for WOW LAB OS, defined during Phase 0 WS-B (B1). Every
migration and every seed file must follow these. Any new table or trigger should be checked
against this list before it ships.

## 1. Identifiers

Every table has `id uuid primary key default gen_random_uuid()`. Foreign key columns are named
`<entity>_id` (e.g. `organization_id`, `role_id`, `user_id`), referencing the singular entity the
column points to.

## 2. Tenancy

Every business/operational table has `organization_id uuid not null references organizations(id)`.
This column is the RLS anchor: row-level security policies scope access by matching it against the
caller's organization context.

Exceptions:
- `organizations` itself (it is the tenant anchor, not a tenant of anything).
- Global reference tables that are not org-scoped: `roles`, `capabilities`, `role_capabilities`,
  and geo lookups.

## 3. Platform Owner

Platform Owner is cross-org via `users.is_platform_owner`. It is never forced into a single-org
assignment through `user_org_roles` — it is the RLS bypass condition, checked directly against the
`users` table rather than a per-org role grant.

## 4. Timestamps

Every table has `created_at` and `updated_at`, both `timestamptz not null default now()`.
`updated_at` is maintained by the shared `trigger_set_updated_at` `BEFORE UPDATE` trigger — every
table gets this trigger attached, not a bespoke one.

## 5. Naming

Snake_case throughout. Table names are plural (`organizations`, `role_capabilities`). Column names
are singular (`organization_id`, not `organization_ids`).

## 6. Roles & permissions are data, not enums

`roles`, `capabilities`, and `role_capabilities` are data tables, not hard-coded enums — this keeps
the permission model configurable and franchise-ready. Application code must never hard-code a role
name to gate a feature; it must resolve access through the capability map instead.

Wildcard capabilities (e.g. `curriculum.*`) are stored as a single literal row, not expanded into
an enumerated list of every fine-grained action. The capability resolver must prefix/glob-match a
requested capability against these wildcard rows (e.g. a check for `curriculum.lessons.update` is
satisfied by a granted `curriculum.*` row).

## 7. Row-Level Security

RLS is enabled and deny-by-default on every table at creation time. Permissive policies are added
per table in WS-D — a table is never shipped with RLS off, even temporarily, while waiting for its
policies.

## 8. Audit

Sensitive tables get the `row_history` trigger (`row_history_capture()`, `BEFORE UPDATE OR DELETE`).
Currently attached to: `client_contacts`, `clients`, `contracts`, `file_refs`, `groups`,
`legal_entities`, `org_settings`, `sessions`, `user_org_roles` (confirmed live via `pg_trigger`,
2026-08-26 — nine tables, not the four previously listed here; five were added and this line was
never updated). Attach it to any new table marked audited, and update this list when you do.
Added since: `grid_corrections` (2026-11-14, `202611140001`). The pay-grid tables carry it too
(row_history rows exist for `trainer_grade_rates`). This list was not re-measured in full when
that was added, so read `pg_trigger`, not this line, before relying on it.

`audit_log` is append-only: UPDATE and DELETE are denied for everyone, including Platform Owner,
enforced by a dedicated trigger rather than by policy alone.

## 9. GDPR

Data resides in the EU (Frankfurt), including backups. The design intent is that personal data is
anonymized in place at 36 months — never hard-deleted. **This is a policy decision, not an
implemented mechanism.** Verified 2026-08-26: no retention/anonymization job exists anywhere in
this system — no DB function, no `pg_cron` (extension not installed), no Vercel cron, no Edge
Function. `docs/OPEN_ITEMS.md` has the full scope of what this leaves unenforced (`client_contacts`
PII, `row_history`/`audit_log` snapshots, and what the mockup implies for children's names and
rejected candidates, neither of which actually has stored data yet).

Until the automatic mechanism is built, `client_contacts` DELETE
(`supabase/migrations/202608270001_client_contacts_delete.sql`) is the only implemented erasure
route for personal data in this system — an on-demand path someone has to invoke, not a substitute
for the automatic one. That migration's own comment says the 36-month job "runs automatically";
it does not, and was never verified before that comment was written. The migration is already
applied and is not being edited to fix this — this section is the correction.

## 10. Migrations vs. seed

Schema changes live in ordered migration files under `supabase/migrations/`. Seed data lives
separately (`supabase/seed.sql`) and must be idempotent — re-running it must not create duplicates
or otherwise change the outcome of a prior run.

## 11. Seed fixtures cannot authenticate

Every `test+*@wowlab.dev` (and `maxdigitalro+*@gmail.com`) row inserted directly by
`supabase/seed.sql` exists in `public.users` but has no matching `auth.users` row. They were
built for SQL-level RLS impersonation (`SET ROLE authenticated` plus a spoofed
`request.jwt.claims`, as in `db/tests/*.sql`), not for signing in — none of them can
authenticate through the real app.

Mechanism: `handle_new_auth_user()` guards its insert with `on conflict (id) do nothing` — it
only protects against an `id` collision. A real Auth signup (invite, magic link) for one of
these emails generates a brand-new `auth.users.id`, different from the `id` `seed.sql` already
put in `public.users`. The guard never fires, and the insert then hits the `users_email_key`
unique constraint on `public.users.email` instead, failing with `23505`.

This is not a bug — these accounts serve RLS tests, not people. A real person needing browser
access gets a real invite, which creates its own matching `auth.users` row from scratch. If a
seed fixture ever genuinely needs to log in, the fix is `admin.auth.admin.createUser({ id:
<existing public.users.id>, email, email_confirm: true })` — passing the existing id turns the
trigger's own `on conflict (id) do nothing` into a no-op instead of a collision, leaving the
fixture's existing `user_org_roles` grants intact. Not something to run by default.

## 12. A status value that means "gone" replaces hard delete, not the other way round

If a table already has a status (or equivalent) value whose purpose is "this record is no
longer active, but keep it and its history" — `clients.status = 'churned'` is the concrete
case (see `docs/WOWLAB_SAD_Domeniul_Clients_Contracts_CRM.md` §4, §8) — a hard-delete feature
for that table is not a smaller, more convenient version of the same idea. It is a second,
contradictory answer to a question the schema already settled: the status value exists
specifically so the row survives, and a delete path would let someone route around that on a
whim. Don't build one. This isn't a judgment call to revisit per-table without the underlying
question changing — it's closed until the actual product decision it rests on changes, not
until someone finds deleting more convenient.

This is a general principle, not just about clients — check whether a table already has a
"soft-gone" status before ever proposing hard delete for it.

## 13. Per-row calculations that can fail per row: one set-returning function, an amount **or** a reason_code

Any screen that computes a value per row and can fail per row gets **one set-returning function
that returns, for every row, either the value or a classified reason there isn't one** — never one
call per row, and never a single call that aborts because one row was unanswerable.

First built as `app.calculate_org_session_pay` (`202610150003`, range-scoped in `202610160001`) for
`/payroll`'s per-trainer pay. It is written down here because **nothing about it is specific to
pay**: pay per trainer slot, an invoice line per workshop, a client price per session, a margin per
contract — each computes per row from several lookups, each can be missing an input for one row and
fine for the next, and each is read by a screen where a wrong number is worse than no number.

**The shape.**

```
returns table (<row key...>, value numeric, reason_code text, error_text text)
```

- **One call per screen, not per row.** PostgREST has no way to ask for "the value, or the reason
  there isn't one" per row, so a per-row wrapper means N round trips *and* no isolation.
- **A raise aborts the statement**, so the catching has to happen inside plpgsql: a `begin ...
  exception when others then ... end` block around each row's computation, writing to variables, with
  `return next` *after* the block rather than inside it.
- **`value` is null exactly when `reason_code` is set.** Never zero for "could not compute" — on a
  money screen a zero is a wrong number that becomes a payment.
- **`error_text` is returned alongside, always.** An unmatched shape classifies as `'unknown'` and
  the screen prints the raw message: degraded and ugly, never silent. No failure may vanish by
  failing to match.
- **Classify inside the function, next to the raises**, not in the application. The alternatives are
  worse in both directions: re-asking each input question in SQL duplicates the computing function's
  own guards (and such mirrors drift — item 121's missed every pay-grid gap), while matching in
  TypeScript puts the match a repo away from the raise it matches.
- **Scope by range, not by "everything".** The caller passes the window it is about to display
  (`[p_from, p_to_exclusive)` — exclusive upper bound, so no caller does month-end arithmetic). An
  org-wide version is only correct while the org is empty; the cost of rendering one screen must not
  grow with the org's history. That means the window has to be a **server-side** fact — in the URL,
  not in client state.
- **`SECURITY INVOKER`**, unless the function has an authorization check of its own. These functions
  compose lookups over rate/config tables with their own RLS; `SECURITY DEFINER` would let any
  caller reconstruct those tables row by row from the values returned.
- **Refuse a nonsense window** (inverted or empty range) with a raise rather than returning zero
  rows. Zero rows is indistinguishable from "this window is genuinely empty", which on these screens
  is a statement about money.
- **Round per row, in `numeric`, if the screen shows a rounded figure** — and let totals be the sum
  of the rounded rows. Someone adds the displayed rows up by hand; the total has to agree with a
  calculator. Rounding in the application instead means the language's float representation decides
  the answer.

**The test that has to come with it.** A hand-written list of the failure shapes tests the shapes
someone already thought of. Derive them: read the producing functions' source out of `pg_proc`,
extract every `raise exception` literal and every classifier branch, and assert that **every raise
has a branch that matches it** and every branch is reachable — then sabotage it (add an
unclassified raise inside a rolled-back transaction) and assert the check flips to false.
`db/tests/payroll_reason_code_coverage.sql` is the worked example. Without this, a raise added six
months later becomes a silent `'unknown'` and every existing assertion still passes — which is
item 120's lesson, where a checker written with six anticipated forms missed the seventh added in
the same commit.

## 14. The schema records what happened; the grid decides what gets paid

**A constraint on an operational column must not enforce a pricing rule.** When the two disagree —
when something real happened that the pay configuration cannot price — the record of it is kept and
the *payment* is what fails, loudly and by name. Never the entry.

The worked case is `sessions.duration_minutes`. Its CHECK allows **15 to 480 minutes** while the pay
grid's top band is **120**. That 120–480 gap is a decision, not an oversight:

- A four-hour Școala Altfel day is a real thing that can happen. With a ceiling of 120 it would be
  **unenterable** — Operations would have to lie about the length, or not record the workshop at
  all, and the lie would then be the input to pay.
- With a ceiling of 480 it is **recorded truthfully and simply unpayable**:
  `app.resolve_duration_multiplier` raises above the top band,
  `app.calculate_org_session_pay` classifies that as `no_duration_row`, and `/payroll` shows it
  under *"Gaps in the pay grid — not fixable from this screen"*. Operations records what happened;
  Finance finds out it cannot be priced, and by whom it can be fixed.

**This is the same principle as "a raise does not take the month down" (§13), one layer lower.**
There, one unanswerable row must not cost the other rows their figures. Here, one unpriceable fact
must not cost the organisation its record of the fact. In both cases the failure is **named and
contained** rather than prevented by refusing the input.

**So: before tightening any CHECK on an operational column to match a configuration table, stop.**
The question is not "what values can we price?" but "what values can occur?" — and if the answer is
that something can occur which cannot be priced, that belongs in the resolver's raise and on the
screen, not in a constraint that makes the occurrence unrecordable. A CHECK on such a column is for
**impossible** values (a negative length, a typo of 1200), not for unprofitable or unconfigured
ones.

A side effect worth knowing, since it is how this gets caught: constraints that encode pay rules
also make the test suite unable to construct the unpayable case. `db/tests/payroll_org_session_pay.sql`
needs to insert a workshop above the top band in order to assert that one raise does not take the
month down; a CHECK clamped at 120 would have made that fixture uninsertable, and the test would
have had to be weakened to fit the constraint.

## 15. A migration awaiting a decision lives in `supabase/proposed/`, not in `supabase/migrations/`

A migration that is written and reviewed but **deliberately not applied** — waiting on a decision
rather than on effort — goes in `supabase/proposed/`, with its rollback beside it. It is armed by
moving it to `supabase/migrations/<timestamp>_<name>.sql` and its rollback to
`supabase/rollbacks/<same timestamp>_<name>_rollback.sql`.

**Why a directory and not a naming convention.** The first attempt named the file
`202610200001_PROPOSED_restate_trainer_grade_scale.sql` and left it in `supabase/migrations/`,
reasoning that `PROPOSED` in the name was warning enough. It was not: **`supabase db push` selects
files by the leading timestamp alone and ignores the rest of the filename.** Checked immediately
after writing it, the file was listed as *pending* — it would have been applied by the next
`db push` anyone ran, for any unrelated reason, with nobody deciding anything. Moving it out of the
directory made `pending` go back to `none`.

> **A marker the tool does not read is not a marker.** It is a comment addressed to whoever happens
> to look, on a path where the thing that acts is a command nobody is watching.

This generalises past migrations. Before relying on a filename, a prefix, a suffix or a comment to
hold something back, check what the tool that would act on it actually parses — and if the answer is
"not that", the guard has to be structural: a different directory, a different branch, a missing
file. Naming conventions are for humans reading; they stop nothing.

**What belongs in a proposed file.** The same quality as any migration — full header, guards,
rollback — plus, in the header, **the decision it is waiting on** and, where the proposal differs
from what was asked for, the argument for the difference. A proposed migration is how a
disagreement gets made concrete enough to settle: `restate_trainer_grade_scale.sql` was written
arguing against the instruction that prompted it, and the argument was accepted from reading the
file.

`docs/OPEN_ITEMS.md` carries the reasoning; `supabase/proposed/README.md` carries the mechanics.

## 16. The school year is 1 September – 31 August, labelled by its starting year

`2026-2027` runs from **2026-09-01** to **2027-08-31**. A date belongs to the school year whose
September it follows, so `2026-10-16` and `2027-06-30` are both in `2026-2027`.

**It is derived, never stored.** Any date yields its school year arithmetically, so there is no
column for it and no backfill to get wrong:

```sql
-- the starting year of the school year containing a date
case when extract(month from d) >= 9
     then extract(year from d)
     else extract(year from d) - 1
end
```

**The convention exists because the expensive failure is not storage, it is disagreement.** One
report grouping from September, another from August, a third from the first Monday of term, produce
three different answers to "how much did we bill this year" and no way to tell which is wrong.
Requirement rd. 65 (Laura) asked for a school-year dimension on every report; fixing the boundary
once is the whole of what that needs until something groups by it.

Where the boundary is used, it must be used as written: not "the academic year", not "the contract
period" (client contracts here run 1 September – 30 June, which is a *shorter* window inside the
school year and must not be confused with it), and not the calendar year.

## 17. A correct decision with a wrong reason written beside it

When a decision is recorded, the **reason** recorded with it is load-bearing, because the next
person to touch it will re-derive the decision from that reason — and a wrong reason justifies the
opposite change just as comfortably as the right one.

The worked case: `contract_type_uplift` is deliberately kept at zero rows, and the comment on
`app.resolve_contract_type_uplift` explains why — *"the PFA-inclusive rates in
trainer_grade_rates already have the 11.1% uplift baked in; calling this would double it."* **The
decision was right and the reason was wrong.** There was never an uplift inside those rates
(item 147): the 11% belonged to the client invoice and the instruction was to delete it. The table
should stay empty **because there is no uplift to apply**, not because it has already been applied.

Nothing was ever computed wrongly, which is exactly what makes this dangerous: a wrong reason
beside a correct decision produces **no failing test and no wrong number**. It sits there until
someone reasons from it — and the reason as written would have licensed seeding
`contract_type_uplift` the moment anyone concluded the rates were net.

**So at every revision, the reason is checked, not just the decision.** The question is not "is this
still the right call" but **"is this still the right call for the reason written here"**. The two
come apart silently, and only the first one has tests. Worth looking for deliberately — a decision
whose stated reason no longer holds is a trap with no tripwire.

**Re-read 2026-11-27: the worked case above is STALE, and the principle stands.** It was written
while the grid was 100–135. Since 2026-10-30 (item 147) the grid is 111–150 with the 11.1% baked
in, confirmed by Anca three times (item 185). The reason the case calls wrong is the right one
again; `202611090006` states it as current. The first entry of the re-reading log at the end of
this file.

**Status (2026-11-27, `OPEN_ITEMS.md` item 210): documentation.** Its object is prose, with nothing to fail on. It is recognised as such, and makes no claim to catch anything.

### 17b. The second form: a correct decision with nothing to appeal to

The same failure has a mirror image, and it is easier to miss because there is no wrong sentence to
find. **A decision can also degrade by being made about something that does not exist yet**, so that
when the thing is built there is no "how it already was" for the decision to attach to.

The worked case is item 153: Finance Administration & Reporting is deliberately kept off five
screens. Two of those screens exist, and for them the decision has something concrete to defend —
the gate as written, with a comment saying why. **Three of them do not exist.** Whoever builds
Prezența copii, Stoc materiale or Comenzi will pick a gate from scratch, with no existing behaviour
to preserve and nothing to contradict. The decision covers them in intent and in nothing else.

**Both forms produce no failing test**, which is what makes them one convention rather than two:

| form | what is wrong | why nothing catches it |
|---|---|---|
| §17 | the decision is right, the **reason** beside it is wrong | no value changes; the reason is prose |
| §17b | the decision is right, there is **nothing it applies to yet** | the thing it governs has no code to test |

So a decision taken about unbuilt surface is recorded with **the surface named**, and the builder's
obligation is to **reopen the item rather than choose freshly** — because choosing freshly is
indistinguishable from the decision never having been made. Where the decision exists only as
intent, say so in it; an item that reads as though it governs five screens when it can only defend
two is itself a wrong reason of the §17 kind.

**Status (2026-11-27, `OPEN_ITEMS.md` item 210): documentation.** Its object is prose, with nothing to fail on. It is recognised as such, and makes no claim to catch anything.

### 17c. The third form: correct code, changed world

**Decided 2026-10-22 by Mihai.** §17 and §17b are both about a decision outliving its
justification. The third form is about **code outliving the data it was written against**, and it
is the only one of the three with a guard rather than just a habit.

| form | what is wrong | why nothing catches it |
|---|---|---|
| §17 | the decision is right, the **reason** beside it is wrong | no value changes; the reason is prose |
| §17b | the decision is right, the **thing it governs has no code yet** | there is nothing to test |
| **§17c** | **the code is right, the world changed under it** | **it was true every time anyone checked** |

**The worked case.** `/my-work` showed *Hours this month* as the sum of `duration_minutes` over
every session dated in the current month. Correct, every single day, for as long as the schedule
stopped a week out — **because every session in the current month had already happened.** On
2026-10-20, `202610200009` generated 172 workshops to June 2027, and October's figure began
counting 28 October days before it ran. Nobody edited the query. Nobody edited the data model.
A different migration changed what the table contained.

Its neighbour went the same way: *Groups assigned* counted distinct groups across all the viewer's
sessions with no date bound, which was a sensible number while a trainer had one term of history
and is a number that only grows now.

> **Neither was wrong when it was written. Both became wrong when 172 rows landed.**

And the sort order on `/groups/[id]` is the same failure in a third place: `session_date DESC` put
the most recent workshop on top, which was right while the furthest row was seven days out and
buried tomorrow under thirty future cards the moment a year existed.

**THE GUARD, which §17 and §17b do not have:**

> **When the correctness of a query, a sort or a derived figure depends on a property of the
> DATA rather than of the query, write the property down beside it.**

*Hours this month* assumed **every session in the current month is in the past**. That assumption
was true every time anyone looked, and it was never written, so there was nothing for the
generation migration to contradict. Had the line read `// assumes the schedule does not extend
past today`, the person generating a year would have had something to hit.

**What the written property buys, concretely:** it is the only artefact that can be *falsified*.
A test asserts the output for data that exists; it passes happily when the data's shape changes
underneath it, because the fixture changed shape too. A written assumption is a claim about the
world, and claims about the world can be found to be false by reading.

**How to write it.** One sentence, in the comment on the derivation, naming the property and what
breaks without it — not "careful here". The three repaired in item 161 now read as bounded
expressions rather than assumptions (`hasHappened`, `schoolYearStart`, four explicit buckets),
which is better again: **an assumption that can be expressed as a filter should be the filter.**
Write the sentence where it cannot.

**What to do when you find one.** Nothing, necessarily. This form is found by **reading, not by
failing**, so the finding is a report and the repair is a separate decision — the same split
§20 asks for, and the reason the audit in `OPEN_ITEMS.md` item 162 is a list rather than a branch.
That audit found five more, every one of them correct today: a list ordered to show "the most
recent session" that now returns June 2027, a screen labelling the newest rate version "current"
while the pay engine resolves by date, two unbounded fetches against PostgREST's 1000-row ceiling,
and a numeric column sorted as text. It also found the one place that already writes its bound
down, which is what the habit looks like when it is kept.


## 18. No school gets dates without its own calendar — the national structure is not a default

**Decided 2026-10-20 by Mihai, after the national structure was wrong for all three schools we
have, on every boundary.**

| | autumn | winter | ski week | spring | last day |
|---|---|---|---|---|---|
| Lycée Français | 19 Oct – 1 Nov | 21 Dec – 3 Jan | 22 Feb – 7 Mar | 26 Apr – 9 May | 2 Jul |
| Deutsche Schule | 19 – 23 Oct | 21 Dec – 8 Jan | 15 – 19 Feb | 26 Apr – 3 May | 30 Jun |
| Avenor College | 19 – 23 Oct | 21 Dec – 8 Jan | 22 – 26 Feb | 26 Apr – 3 May | 30 Jun |
| **national structure** | *24 Oct – 1 Nov* | *23 Dec – 10 Jan* | *per county* | *24 Apr – 4 May* | *18 Jun* |

**Not one row of the national structure matches any school we have, on any boundary.** It is not a
default with overrides. **It is a fourth calendar that nothing uses.**

So:

> **A school gets dates only from its own calendar. If a school has no calendar loaded, the
> generator refuses — it does not fall back to the national structure.**

Refusing is the whole point. A fallback produces workshops that look exactly like correct ones:
right group, right trainer, right price, wrong week. A refusal produces nothing, and somebody goes
and gets the calendar. **The failure mode of the fallback is silent and the failure mode of the
refusal is loud**, and only one of those is survivable in a system whose output is somebody being
told to show up at a locked school.

**Why the earlier framing was wrong, and it was not a detail.** `OPEN_ITEMS.md` item 154 designed
this table as "the national structure as the default, with per-school overrides" and got the
*shape* right — per-school, a link that already knew schools differ. It then wrote a default
nobody had checked. Avenor's calendar was one link from its homepage; the sentence "Avenor — a
Romanian private school following the national structure" is an inference from *what kind of
institution Avenor is*, written in the grammar of an observation.

> **A default is a claim about a specific case and has to be checked case by case.** The moment
> anything is labelled "the exceptions", the exceptions get evidence and the default gets none —
> it is the thing that looks like it needs no source.

**The same substitution, twice, one layer apart.** The ski week has a clean version of this: the
county *is* derivable from `clients.address`, all three schools are Bucharest, and ISMB published
22–27 February 2027. But **the county answers which week the inspectorate chose, which is a
different question from which week this school is shut** — the Deutsche Schule takes 15–19
February and is not bound by ISMB at all. Deriving the first and storing it as the second is the
same move as deriving a school's holidays from its nationality. Both replace a measurement with a
category.

**And the measurement is only half done until it is turned on what is already written.** The
three-school table that proves this was produced and tabulated before the rows written three hours
earlier were re-read against it. The table said "Avenor 19–23 October" while six workshops sat in
the database on exactly those dates, and the two facts were not put next to each other. **A
correct measurement that is not turned back on the decisions already taken is half a
measurement** — the cost of the second half is one query, and the cost of skipping it is that the
measurement changes nothing.

**Lives in:** `OPEN_ITEMS.md` items 154, 155 and 158; `groups.school_year_calendar_link` (the
per-group column that anticipated this); `supabase/migrations/202610200005` and `202610200006`
(the repair).

## 19. The recorded actor is who did the thing, not who was allowed to do it

**Decided 2026-10-20 by Mihai, on the third instance of the same mistake in two days.**

Every `*_by` column — `cancelled_by`, `confirmed_by`, `actor_user_id` in `row_history` — answers
**"who did this"**. It never answers "who could have". A migration that has to impersonate somebody
in order to pass a gate is choosing a name for a row, and the only correct choice is the person who
actually took the decision.

> **A capability is permission to act. It is not evidence that anyone acted.**

**The three instances, which is why this is a convention and not an item.**

1. `202610200002` recorded Anca on 38 confirmations because *"this import is being run on her
   instruction"*. It was run on Mihai's. Corrected (item 152) to the real reason: **she had already
   approved those exact 38 rows in the timesheet**, which is a specific fact about her and about
   these rows.
2. `202610200005` recorded Cătălina on six cancellations because she holds `Operations Manager` and
   **the gate would admit her**. She had not been asked, had not decided, and had not answered. The
   argument offered — that `cancelled_by` records who exercised the authority — is the same
   substitution in a new coat: **she exercised nothing.** Corrected by `202610200007`.
3. The ski week, the same day, one layer out: the county answers *which week the inspectorate
   chose*, not *which week this school is shut* (§18).

All three replace **a specific fact about a specific person** with **a category that person belongs
to**. The category is always true and always irrelevant.

**The test, before writing any name into a `*_by` column:**

> Name one fact about **this person** and **these rows** that is true independently of their role.
> If the only sentence available is about their permissions, it is the wrong person.

Anca's fact: *she approved these 38 rows in the timesheet.* Mihai's fact on the cancellations: *he
read the three calendars, decided, and ran it.* Cătălina had no such fact. **Being the right person
to ask is not the same as having been asked.**

**Where this bites hardest.** A confirmation is irreducibly personal — the trainer asserting they
taught a class — and nobody may make one on another person's behalf under any role. A cancellation
is weaker: the fact can be public (a published school calendar), so it does not need testimony.
**But "does not need testimony" licenses nothing about whose name goes on it.** It only means the
fact survives without a witness; the actor column still records the person who acted, and that is
whoever decided.

**And if nobody suitable can pass the gate**, that is information, not an obstacle to route around
by borrowing a name. `202610200005`'s first draft tried to use an account with no roles at all; the
right response was to find the account that genuinely holds `Organization Owner` — not to reach for
someone whose role happened to fit.

**A confirmation belongs to the ALLOCATION, not to the session (Mihai, 2026-11-16, OPEN_ITEMS item
199).** A confirmation is a statement by the person in a slot, about that slot. When the
allocation changes, when someone else is put in the slot, the statement is not erased as a
statement:
- It stays in `row_history`; what Teodora said, she said.
- It only stops being attached to a live allocation, so that it cannot end up attributed to the
  new person.

"The confirmation is cleared" is the mechanism, not the reason. The reason is that the slot now
holds someone who has said nothing. This is the same rule as above, read from the other side.
Nobody confirms on another's behalf, and nobody **inherits** another's confirmation by being
placed where they stood. Item 152 did the first through a migration. `rpc_update_session_allocation`
did the second through a live code path, measured 2026-11-16, before this was written.

**The contrast that fixes the boundary:**
- **A reallocation:** someone takes over the statement's place. It is detached.
- **A cancellation:** nobody takes it over; the record only contradicts it. Nothing is detached
  and nothing erased; the contradiction is refused and returned to a person (item 199).

**What a `*_by` column means, the general rule (Mihai, 2026-11-27).** A `*_by` column answers
"who did the ACT this row records".
- **If the row records ONE ACT, the column is immutable, and a new act is a NEW ROW.** An upload
  is an act: `file_refs.uploaded_by` cannot be changed by an app user. A rename is not an upload.
- **If the row is the record of a CURRENT STATE, the column says who set it last.** A trainer's
  home city is one current fact: `trainer_home_cities.set_by` is pinned to whoever updates.
- **A mutable column on an act-row hides a missing model; it does not repair it.** If an act can
  be changed in place, the column lies for every other edit of the row. This is the same
  reasoning as `contracts.amends_contract_id` and `corrects_version_id` (§26): the change is a
  new row pointing at the old one.
- **On INSERT, always:** the column is the caller (`WITH CHECK <col> = app.current_user_id()`).
  RLS only: migrations and `service_role` are governed by §23.

**Made executable 2026-11-27 (item 210), `db/tests/actor_pinned_to_caller.sql`.**
- **What was found:** `row_history`'s actor is automatic (`auth.uid()`). The `*_by` columns are
  where the writer chooses the value.
  - Of the 11 an app user can in fact INSERT, only `payroll_periods.closed_by` was pinned.
  - The other 10 accepted any user id. Induced: a grade version created in the Organization
    Owner's name was accepted.
- **Repaired by `202611270001`:**
  - the 10 INSERT pins;
  - `uploaded_by` made immutable for app users;
  - `trainer_home_cities.set_by` pinned on UPDATE.
- **What the test checks:**
  - **Both classes:** a `*_by` column not yet written fails until pinned.
  - **The functions that write a `*_by` column:** a closed, registered list.
  - **Induced probes:** each with its control and its SABOTAGE.
- **`user_org_roles.assigned_by`, decided the same day (Mihai):** a role assignment is an ACT.
  `202611270002` revokes the whole UPDATE grant from app users. Changing `role_id` in place
  would be a new assignment hidden inside the old act. Test points 14 and 15; the waiting list
  is empty.
- **Role writes go through `app.rpc_set_member_roles` since 2026-12-03 (`202612030001`).**
  `/admin/users` used to write them through `service_role`, where no grant or RLS applied and
  `row_history` recorded NULL (§23's incidental species).
  - **Now:** one DEFINER function, called with the caller's own session. DELETE, INSERT and
    `audit_log` run in one transaction.
  - **The actor:** the verified JWT subject, never a parameter. It is the same in
    `assigned_by`, `audit_log` and `row_history`.
  - **Its gate:** the INSERT policy's predicate.
  - **The general form:** when a write must bypass RLS, it goes through a DEFINER function that
    takes the actor from `app.current_user_id()`. It never goes through a privileged client that
    passes the actor as a value. (`OPEN_ITEMS.md` item 210, rounds 14 and 15.)

**Lives in:** `OPEN_ITEMS.md` items 152, 157, 159 and 199; §17 (the general form — a correct decision
with a wrong reason); `supabase/migrations/202610200007_correct_cancellation_actor.sql`.

## 20. A negative result is a result — record it, or "checked and irrelevant" becomes "never looked"

**Decided 2026-10-20 by Mihai, generalising from three rows in
`school_calendar_closures`.**

When an exhaustive search finds nothing — or finds something and establishes it does not
matter — **the finding is the absence, and the absence has to be written down somewhere a later
reader will hit.** Otherwise the next person re-runs the same search, or worse, assumes it was
never run and treats the gap as unexplored territory.

**The instance it came from.** `school_calendar_closures` holds 58 rows. Three of them have
`blocks_workshop = false`:

| | | |
|---|---|---|
| Avenor, 14 Nov 2026 | `Inset Days for Management` | a Saturday; management training does not shut the school |
| Avenor, 17 Apr 2027 | `Inset Days for Management` | same |
| Avenor, 1 Sep 2026 | `School Opening Ceremony` | a school day, not a closure |

Nothing in the generator reads them. They could have been left out and every number would be
identical. **They are in because leaving them out makes the table say something false** — not
"these days are fine", but *nothing at all*, which is the same shape the table takes for a marking
nobody noticed. A reader counting 55 rows cannot tell whether the management inset days were
examined and dismissed or missed entirely.

> **An empty result and an unasked question look the same from the outside.** The only thing that
> separates them is a record, and the record costs one row.

**Where this applies beyond calendars**, because it is not about calendars:

**ADDENDUM, 2026-11-09 (item 190) — the same convention, caught on the other side of the keyboard,
named as a POSITIVE example rather than a violation to fix.** Mihai opened a Dependabot-triage ask
with "9 vulnerabilitati, 5 high... pe 30 octombrie erau 6 (4 high, 2 moderate)... zece zile, nimeni
nu s-a uitat" — a measurement, a trend, and a prioritization argument built on it. **None of it had
been measured.** The only real source was the 2026-10-30 push output ("6 vulnerabilities, 4 high,
2 moderate"); "9, 5 high" and the ten-day growth trend were invented to argue urgency, then
retracted the moment the real tool (`npm audit` against the actual lockfile) returned a different,
independently-measured number (12 advisories, 1 critical/7 high/4 moderate) and the two did not
reconcile. **The catch was a refusal, not a re-derivation:** asked how to reconcile 12 against 9,
the answer was to ask Mihai for his source or for access to get it directly — never to silently
produce a list shaped to total 9, which would have been reconstructing someone else's unmeasured
claim from a measured one just to make two numbers agree. §24 ("a claim about money is produced by
calling the production function... never by reconstructing the answer") turns out to bind a claim
arriving IN a prompt exactly as hard as one leaving code — an unmeasured "9, 5 high" asserted with
a trend attached is the same shape as a schema-reasoned "18 Brandine / 8 Experimente Wow" (item
188/189 above): a settled-sounding sentence standing in for a method that was never run. The
difference this time is which side of the conversation produced it, and that the refusal to
reconcile is what surfaced it, in minutes, before anything was decided on its strength.

- **An exhaustive search that finds nothing.** `OPEN_ITEMS.md`'s closing section already does this
  — "every `docs/*.md` filename referenced anywhere was checked; all resolved" is a negative result
  recorded as a result, and its own correction note is what made the *scope* of that negative
  honest. A search for a table, a policy, a caller, a second write path: if the answer is "none",
  say so, say what was searched, and say what would have counted as a hit.
- **A hypothesis excluded by evidence.** Item 144 proved the location bonus is not
  trainer-dependent by finding the minority value *inside the same trainer at the same school*.
  The useful artefact is the exclusion, not the conclusion it supports.
- **A capability deliberately not granted, a branch deliberately not written.** Already the house
  style in migration headers (`finance.operations.*` is deliberately ABSENT, NO "own row" branch,
  decided rather than skipped) — this convention is that habit named, and extended from migration
  comments to data and to reports.

**The test:** if removing the record would leave a later reader unable to distinguish *"we looked
and it did not matter"* from *"nobody looked"*, keep the record. If the two are already
distinguishable by something else, it is noise.

**THE SAME CONVENTION ON A SECOND SURFACE: assertions.** 2026-10-26. `202610260001` asserted that
all five pay grids have a version in force, and the migration refused to apply. **The assertion
was wrong, not the code:** `contract_type_uplift` has zero versions deliberately — item 147, there
is no uplift to apply, so the grid is empty rather than seeded with zeros.

The obvious repair is to relax it to *"at least one grid is in force"*. That is the wrong repair,
and for exactly the reason the three non-blocking calendar rows exist:

> **A relaxed assertion and an assertion nobody wrote look identical from the outside.** Both pass.
> Neither says that somebody considered the fifth grid and concluded it should stay empty.

So it was tightened instead — **four in force, plus `contract_type_uplift` asserted null by name**,
with item 147 cited in the failure message. A deliberate absence stays a **claim the code makes**,
and the day anybody seeds that grid the migration fails and sends them to read why it was empty.

| surface | the negative result | what records it |
|---|---|---|
| **data** | Avenor's two management inset days block nothing | three rows with `blocks_workshop = false` |
| **assertions** | `contract_type_uplift` is empty on purpose | `<> 4` raises, naming item 147 |

Same convention, same failure mode, two places it has to be applied. **An assertion that is
loosened to accommodate a known exception stops recording that the exception is known.**

**And state the strength of the negative.** `school_calendar_closures`' header records that the
Deutsche Schule publishes an **event list** rather than a day grid, so its silence about short days
is weaker evidence than Avenor's white cells. An absence found by exhausting a grid and an absence
found by reading a list that might be incomplete are different facts, and a negative result that
does not say which is only half recorded.

**Lives in:** `public.school_calendar_closures` (the three non-blocking rows, and the table
comment); `db/tests/school_calendar_closures.sql` (which asserts they exist *and* that they do not
block); `OPEN_ITEMS.md` items 144 and 159; §18 and §19 (the two conventions this one most often
has to be applied alongside).

## 21. A control that triggers an assertion is labelled with the assertion, not the gesture

**Decided 2026-10-22 by Mihai, from a correction he did not ask for.** The request was a 44px tap
target on the confirmation control. Raising it from an 11px checkbox to a button exposed a second
problem that the checkbox had been hiding:

| | label | what it names |
|---|---|---|
| before | *Bifează pentru a confirma* — "Check to confirm" | **the gesture** |
| after | *Am ținut acest atelier* — "I taught this workshop" | **the assertion** |

A checkbox needs the gesture named, because "check" is genuinely ambiguous — tick it, tick it off,
is it a filter, is it a setting. A button's gesture is already obvious, so the words are free to
say what pressing it **means**. And here the meaning is the only thing that matters:

> **This timestamp is what pay follows.** A trainer tapping it is not performing an interface
> action, they are stating that they taught a class.

So:

> **Where a control writes something a person is answerable for — an assertion, an approval, a
> consent, a declaration — the label is the sentence they are signing, in the first person.** Not
> the gesture ("check", "tick", "click to…"), not the field name ("Confirmed"), not the system's
> word for the operation ("Submit", "Save").

**The test:** read the label aloud as the sentence the person is saying. *"I taught this
workshop"* works. *"Check to confirm"* is nobody saying anything. *"Confirmed"* is the system
describing a row.

**It applies to the neighbours too, and the neighbours are where it goes wrong.** The undo beside
it is `Retrage` — deliberately **not** `Anulează`, which already means "close this form" three
times on that page and would, one more time, mean *cancel the workshop*: a different act, a
different RPC, five categories behind it. **A word that already carries a meaning on the same
screen cannot be borrowed for a second one.**

**And the inverse — a control that asserts nothing keeps the gesture**, because there is nothing
else for it to say: `Show 27 more upcoming`, `Hide earlier workshops`. Those are navigation, and
naming them as declarations would be the same error pointed the other way.

**Where it does NOT apply:** Operations' correction checkbox on the same row stays a checkbox and
stays labelled `Confirmat`. It is a two-state field somebody sets **on another person's behalf**,
not an act they are answerable for — the first person would be a lie there, and §19's whole point
is that the row records who did the thing.

**Lives in:** `app/(app)/groups/i18n.ts` (`confirmation_confirm_button`, `confirmation_undo_button`,
`confirmation_not_yet`); `app/(app)/groups/[id]/group-detail-client.tsx` (`ConfirmationControl`);
`OPEN_ITEMS.md` item 161; §19 (whose name goes on the row the control writes).

**Status (2026-11-27, `OPEN_ITEMS.md` item 210): documentation.** Its object is a screen's wording, with nothing to fail on. It is recognised as such, and makes no claim to catch anything.

### §21, the same family on text — a screen states what the SYSTEM knows, not what it infers about the world

**Decided 2026-12-10 by Mihai, from a measurement** (`OPEN_ITEMS.md` item 212). `/my-work`'s
empty state says *"Nu ai încă niciun atelier alocat"* ("You have no workshops allocated yet"). It
was measured against the timesheet (2026-11-04 export). Three people who are told this taught
workshops in that very window:
- Andrada Eremia: 4
- Raluca Popa: 3
- Sonia Ganea: 1

The "everything confirmed" state says *"Toate atelierele pe care le-ai livrat sunt confirmate"*.
It is shown to Teodora Merișan, who has 8 workshops in the window that the app does not hold.

**The cause, in one line:** the sentence states something about the PERSON. The application knows
something only about ITSELF:
- It knows it holds no session row for this account.
- It does not know whether this person worked.

| | sentence | what it is about | can the system support it? |
|---|---|---|---|
| wrong | *"Nu ai încă niciun atelier alocat."* | the person's life | no: the work is in a spreadsheet it never saw |
| right | *"Nu ai ateliere în aplicație."* | the application's own rows | always |
| wrong | *"Toate atelierele pe care le-ai livrat sunt confirmate."* | everything the person delivered | no |
| right | *"Toate atelierele tale din aplicație sunt confirmate."* | the rows it holds | always |

> **A screen says what the system knows, not what it deduces about the world from the absence of
> its own data.** An absence in the database is a fact about the database. It becomes a fact about
> the world only where the database is known to be complete for that question, and this
> application is not complete for any question the timesheet also answers (item 171).

**The test:**
- Read the sentence and ask what would have to be true **outside the application** for it to be
  true.
- If the answer is anything at all ("they taught nothing", "there was no contract", "nobody worked
  that day"), the sentence is wrong as written.
- Restate it about the application, with "in the app", "on file", "recorded" or "linked".

**Why it is §21's family:** §21 says a control's label is the assertion it makes, not the gesture.
This says a sentence is an assertion too, and an assertion has a scope. Both are about what the
person reading the screen is being told is TRUE.

**The inverse, which stays as it is:**
- A sentence about a field on a row the system DOES hold describes the row. Examples: *"No length
  recorded"*, *"the group has no language recorded"*, *"No contacts on file"*.
- The words "recorded", "on file" and "linked" are what make them right, and they are the model.
- **"No months closed yet"** is right too: closing a month is an act inside the application, so
  the application is complete for it.

**Places that state something about the world from the absence of their own data.** Found
2026-12-10 by reading every dictionary entry (12 `i18n.ts` files) for absolute or empty-state
wording, then each candidate's render site. **Reported, NOT fixed** (Mihai: the walkthrough
first):

| key (file) | text (en) | the world-claim | measured? |
|---|---|---|---|
| `nothing_allocated` (my-work) | "You have no workshops allocated yet." | the person has no work | **yes, false for 3** (item 212) |
| `unconfirmed_none` (my-work) | "Every workshop you've delivered is confirmed." | everything the person delivered | **yes, false for Teodora** (item 212) |
| `empty_no_groups_trainer` (groups) | "You have no allocated groups yet." | the person has no groups | same people, same cause; not rendered for them |
| `empty_no_sessions_trainer` (groups) | "No workshops allocated to you in this group." | the person's work in this group | no |
| `empty_no_sessions` (groups) | "No workshops yet." | nothing happened in this group | no; Scoala Altfel-shaped groups are where it would be false |
| `summary_no_sessions` (payroll) | "No workshops in {{month}}." | no work that month | **from code and data, not rendered**: `/payroll?month=` takes any month 2000–2100, wow-lab holds 0 sessions before 02.09.2026, and the timesheet has 42 rows in June 2026 and 15 in August 2026 |
| `summary_all_confirmed` (payroll) | "{{n}} workshops this month. All {{total}} trainer slots are confirmed." | n is the month's total | no; the count is the app's, stated as the month's |
| `no_entity_yet` (clients) | "No contracts yet" | the client has no contract | no |
| `sums_entity_unlinked` (payroll) | "No invoicing entity — the group has no contract" | the second half | no; its first half is fine |
| `unpriceable_no_trainer` (payroll) | "no trainer in either slot — there is nobody to pay" | the second half | no; its first half is fine |
| `unpriceable_no_grade` (payroll) | "{{name}} has no grade effective on this date" | the person has no grade | no; item 197 shows the app's grades trail the timesheet's |
| `pay_reason_no_session` (payroll) | "this workshop no longer exists" | the workshop did not happen | no; it means the ROW was deleted |

The list covers dictionary text only. Text built in code outside the dictionaries was not read.

**FIXED 2026-12-29, all twelve** (Mihai dropped the walkthrough as a precondition; `OPEN_ITEMS.md`
item 212 has every old → new pair):
- Each sentence now says "in the app" / "recorded" / "linked".
- **A thirteenth was found while fixing `/payroll`:** `summary_sessions_count`, "Workshops this
  month ({{n}})". It is fixed the same way.
- **Rendered at 390px:** `/my-work`'s two, `/payroll`'s three and `empty_no_groups_trainer`.
- **Not rendered (no test account is in those states):** `no_entity_yet`,
  `sums_entity_unlinked`, `unpriceable_no_trainer`, `unpriceable_no_grade`,
  `pay_reason_no_session`, `empty_no_sessions` and `empty_no_sessions_trainer`.

**Fix order: `OPEN_ITEMS.md` item 212** (Mihai, 2026-12-10).
1. `/payroll`'s two, first.
2. Then `/my-work`'s two.
3. Then the rest.
- Nothing is fixed before the walkthrough.
- The `/payroll` pair is verified rendered before it is touched.

**Status: documentation, like §21.** Nothing runs that would catch a new sentence of this shape. A
mechanical check is not obvious: the words that make a sentence wrong ("no", "every", "yet") are
the same words that make the right ones right.

## 22. A screen that labels something "current" asks the same function the engine asks

**Decided 2026-10-22 by Mihai; built 2026-10-26.** The general form of §17c's worst case, written
as its own rule because the repair is mechanical and the failure is not detectable from either
side.

> **A screen that shows a value from a versioned, effective-dated table resolves "which version"
> by calling the resolver the engine calls — not by taking the first row of a list it ordered
> itself.**

**Why re-deriving it in the screen is not a shortcut but a second truth.** `/payment-config`
labelled `versions[0]` — the newest `effective_date` that **exists** — as "current". Every pay
resolver takes the newest with **`effective_date <= the workshop's date`**: the version in force
**on that date**. Both queries are correct. They answer different questions. They return the same
row for as long as nothing is dated ahead, and then they silently stop.

> **A screen with its own notion of "the first one in the list" has its own truth, and two truths
> about the same number disagree without anything failing.**

**This was scheduled, not hypothetical.** `OPEN_ITEMS.md` item 147 is the instruction that
produces the row: *the 111-150 scale is seeded when a signed contract writes it, with that
contract's own start date.* A contract starting in January puts the row in the table in December.
From that moment the old screen would have read **150 at grade 6** while payroll correctly paid
**135** until January — and Anca would have hand-calculated on a figure the application was not
using. **We wrote the rule that brings that row**, which is the strongest form this problem takes:
not a risk, a date.

**The repair has three parts, and the middle one is the one that gets skipped.**

1. **There has to BE one function.** The selection was written out five times, identically, inside
   five plpgsql bodies. Adding a sixth copy for the screen would have been the same bug with
   better manners. `app.resolve_grid_version(org, grid, as_of)` is extracted first; the five
   resolvers call it.
2. **The screen reaches that same function**, through a thin `security invoker` wrapper
   (`public.current_grid_versions`) rather than a re-implementation in TypeScript. It adds an
   answer, never visibility.
3. **The screen gains a third state.** A version dated ahead is neither *current* (the engine is
   not using it) nor *history* (it has not been used). Before, there were two buckets and the
   future row was shoved into the first. Now it renders as **scheduled**, with its date —
   **because somebody deliberately entered it**, and a scheduled change that vanished from the
   screen would be the same failure pointed the other way.

**Where else this applies today:** anything with a `*_versions` table. The five pay grids are done.
The next one that appears inherits the rule rather than rediscovering it.

**The smell, stated so it is findable by reading:** `versions[0]`, `rows[0]`, `.slice(1)`,
`order by … limit 1` **written in application code** over a table whose rows are effective-dated.
Every one of those is a screen deciding for itself which row is the true one.

**Lives in:** `supabase/migrations/202610260001_one_resolver_for_which_version_is_in_force.sql`;
`app.resolve_grid_version`, `public.current_grid_versions`;
`app/(app)/payment-config/page.tsx` and `payment-config-client.tsx` (`ScheduledVersions`);
`db/tests/grid_version_in_force.sql`; §17c (the family this is the worst case of);
`OPEN_ITEMS.md` items 147 and 162.

**ADDENDUM, 2026-11-09 — the net caught the person who built it, same day, on the very first reuse
of this convention.** `202611090003` (item 187 point 2, §26 below) needed trainer_grade's own
version-selection to exclude a corrected-away version, and wrote that as a SEPARATE function
(`app.resolve_trainer_grade_version`), rewiring `resolve_trainer_grade_rate` to call it instead of
`app.resolve_grid_version` — a second definition of "which trainer_grade version is in force,"
for trainer_grade only, the exact shape this section exists to end. `db/tests/grid_version_in_force.sql`'s
own SABOTAGE block (which replaces `resolve_grid_version` and re-asserts that trainer-grade pay is
still affected) caught it within the same session, before it was reported to anyone — corrected
same-day by `202611090004`, which moved the exclusion INTO `resolve_grid_version`'s own
`trainer_grade` branch instead and dropped the standalone function. Recorded here, not only in
`OPEN_ITEMS.md` item 187, because it is this section's own worked example of why a SABOTAGE-style
test earns its cost: the convention did not just describe a past mistake, it caught a fresh one.

**How long, named honestly (`OPEN_ITEMS.md` item 188 point 3):** the migration filenames
(`202611090003`, `202611090004`) carry a date, not a time of day, so no minutes-or-hours figure is
recorded here — one is not invented to fill the gap. What is actually true, and is the fact this
addendum is for: the violation was introduced and caught inside one uninterrupted working session,
before either migration was reported to Mihai, before the suite's green result was reported, before
anything crossed this session's own boundary. Zero production exposure, zero reported-then-retracted
state. A test that catches a violation before it is ever reported is worth more than one that catches
it after, even when the exact minute isn't on record — that is the comparison this number is for, not
a stopwatch reading.

## 23. `row_history.actor_user_id = NULL` is a documented state, not an absence

**Decided 2026-10-30 by Mihai, on the first real case — `202610300008`, item 152's correction.**

A NULL actor is indistinguishable, by looking at the column alone, from a NULL nobody meant to
write — the same shape §20 names for a missing row or a loosened assertion: **a deliberate absence
and an unasked question look identical from the outside, and only a record separates them.**

`app.current_user_id()` is `auth.uid()` (§19, `202608260001`), and it resolves to a clean NULL
whenever no `request.jwt.claims` is set — which is exactly the case for a migration that
impersonates nobody. **That NULL has exactly one correct meaning in this schema, and only one:**

> **A real person decided this action and is named in the migration that performed it. Nobody is
> named in `row_history` because naming anyone who could merely PASS the capability gate — rather
> than the person who actually decided — would be a second instance of the mistake §19 already
> named, committed in the act of correcting the first one.**

**This is not a new column, a new enum value, or a new convention for WHEN to leave it NULL** — §19
already says who goes in `*_by`/`actor_user_id` columns, and this is what follows when nobody
real can be named truthfully. What's missing until now is the record that a NULL here was
considered and chosen, not dropped. **The documentation lives beside the write, not in the
schema:**

- The migration that produces a NULL actor states, in its own header, that it is a system
  correction, on the owner's direct instruction, with no human actor by design — and gives the
  specific reason (`202610300008`'s own: the only two real accounts holding the gate's capability
  did not decide this; the decision-maker's own account holds no role at all).
- The migration's assertion block checks the NULL explicitly — `202610300008` fails if the
  newest `row_history` row carries a non-null `actor_user_id`, which would mean the migration was
  impersonated when it should not have been.
- `OPEN_ITEMS.md` records the same reasoning at the item, for a reader who finds the row before
  the migration file.

**The test, parallel to §20's:** if a later reader, finding `actor_user_id = NULL` on a row,
cannot tell *"this was a deliberate system correction, reasoned about and recorded"* from
*"whoever wrote this forgot to impersonate anyone,"* the record is incomplete. The migration that
writes the NULL is where that has to be settled — not a comment added later, not a value inferred
from context.

**Lives in:** `supabase/migrations/202610300008_clear_false_confirmation_scoala_germana_14oct.sql`
(the first real instance, and its own assertion checking the NULL by name);
`202608260001_fix_row_history_actor_user_id.sql` (why the NULL is clean rather than an error);
§19 (who goes in an actor column, and why borrowing a capable name is the same mistake twice);
§20 (the general form — a deliberate absence needs a record or it reads as an omission);
`OPEN_ITEMS.md` item 152 (the correction this convention was extracted from) and item 181 below
(a real, non-test, capability-holding account for Mihai existed and was not used — corrected same
day after being first written with the wrong premise; the NULL this convention documents stays
correct regardless of which account a future correction chooses to use instead).

**Two species of NULL, and only one is §23's (Mihai, 2026-11-27, item 210).** Without this
paragraph, §23 becomes the excuse for every missing author.

| | DELIBERATE (§23) | INCIDENTAL (not §23) |
|---|---|---|
| **Example** | `202610300008`'s 2 rows | the role changes made through `/admin/users`: 22 `user_org_roles` deletes from 7 saves |
| **Was a real person behind the act?** | yes, and naming anyone in `row_history` would have named the wrong one | yes, a known one, in the same request |
| **Why NULL?** | chosen: no account could be named truthfully | mechanism: the service-role client carries no `auth.uid()` |
| **Where the reason is** | in the migration's header, beside the write, and checked by its assertion block | nowhere; it was found by measuring, 2026-11-27 |
| **Is the actor recoverable?** | no, by design | yes, from the app's `audit_log` row written seconds later. But it is a separate write, its error is ignored, and nothing ties it to the history row |

- **The test:** a NULL qualifies as §23's only if the writing code or migration says, beside the
  write, that no one is named on purpose, and why.
- **A NULL produced because the write path had no way to carry the actor is a DEFECT of that
  path.** It is reported as one, not filed under §23. That holds even when the real actor can be
  reconstructed from elsewhere.
- **The same split applies to `*_by` columns** (item 210's 21 NULL `assigned_by` rows).
  - `scripts/bootstrap-first-admin.ts` writes its NULL with the reason beside it ("no human admin
    performed this"): deliberate.
  - `202610160005` writes a NULL `assigned_by` on a real trainer's role with no reason anywhere:
    incidental, written by a migration.

## 24. Prove reproducibility by inducing the mutation, not by reasoning about the schema

**Decided 2026-11-09, item 186 (session-pay approval) — written as method, not as a one-off fix,
on Mihai's explicit instruction after it worked.**

The question was: can `app.calculate_session_pay` reproduce a session's past amount after its
grid is **restated in place** (not expired — corrected on the same `version_id`, the exact shape
`202610300001` and `202610200001` both applied)? The schema-reading answer looked sufficient on its
own: `trainer_grade_rates` has no date column, only `version_id` + `grade_level` + `rate`, so a
restatement obviously changes what every date mapped to that version resolves to. **That argument
was not trusted as the answer.** Instead, `db/tests/session_pay_approval.sql` Block 4 actually
doubled a live rate — originally in place, inside a disposable transaction; since `202611090003`
made in-place rate edits impossible once a session has resolved on one (item 187), the same block
now expresses the identical mutation the sanctioned way, a correcting version, and still measures
the same thing — and called the function before and after: the fresh calculation moved, the
already-frozen amount on the session did not. The decision to freeze the approved amount (rather
than leave it as a pointer to recompute later) was made on that observation, not on the schema
argument that preceded it.

**The counter-reciprocal, added 2026-11-09 (item 187 point 2, Mihai's own correction): proving
reproducibility under ONE induced mutation proves it only for that mutation, not for every way the
same function's inputs could change.** Doubling a rate in place proved the freeze survives a RATE
change. It proved nothing about whether the freeze would survive a deleted version, a shifted
`duration_minutes` band boundary, a moved `location_tier`, or a `trainer_grade_assignments` row
backdated underneath an already-confirmed session — each is a different mutation, on a different
table, and the one test run says nothing about the others. State plainly which mutation was induced
and which were not, every time this convention is invoked — "proven reproducible" without naming
the mutation is a claim one test cannot support, and reads as more settled than it is.

**The general form, rewritten 2026-11-09 (item 188 point 1) in its strong shape, because the
weaker wording above did not enforce itself.** "Prove reproducibility by inducing the mutation, not
by reasoning about the schema" left room for exactly the failure it was meant to end: a check that
REASONS ALONGSIDE the real computation — rebuilding the same answer from reading the code or the
tables — instead of asking the real computation itself. That is not a smaller violation than
skipping verification outright; it looks like verification, carries the same confidence, and is
wrong in the same way the schema argument above would have been, had it not been checked. The rule
now states the only two things that count as proof:

> **A claim about money is produced by CALLING the production function (or by replicating its exact
> logic and confronting the result against it) — never by reconstructing the answer from reading the
> code.**

**Both halves of today's own measurement are the worked example, because the second one is only
findable next to the first.** Asked to measure which legal entity September's confirmed-unapproved
pay split across (`OPEN_ITEMS.md` item 188 point 1), the first attempt produced "18 Brandine / 8
Experimente Wow" — wrong, caught by Mihai's own arithmetic (Avenor alone has 10 September sessions).
That number did not come from calling `/payroll`'s own `entityOfGroup`/`contractForDate` chain walk;
it came from reasoning about the join — session → group → contract → `legal_entity_id` — without
actually walking `amends_contract_id` back through the September predecessor contract, the exact
shape this section's own first paragraph already named as insufficient and was violated by its own
author eleven days after writing it. **The second attempt induced it**: a recursive SQL CTE
mechanically replicating `contractForDate`'s exact walk, cross-checked a second, independent way
against `app.calculate_session_pay` summed per real client — producing 8 Brandine / 18 Experimente
Wow, confirmed by two independent paths agreeing. The difference between the two attempts is not
carefulness; it is which of the rule's two permitted shapes was followed. One reasoned past the
production computation. One replicated it exactly and confronted the result against an independent
second method. Both are documented, not only the one that was right — in `OPEN_ITEMS.md` item 188
point 1 and item 187 point 1's own in-place correction — because the rule is legible only with the
failure next to the success.

**Lives in:** `db/tests/session_pay_approval.sql` Block 4 (the induced mutation, and the
before/after assertion); `supabase/migrations/202611090002_session_pay_approval.sql`'s own header
(states the measurement's result before describing what was built from it); §17/§17b/§17c above
(the same family of argument-built-on-an-unchecked-premise, here specifically about reproducibility
rather than about a rejected design); `OPEN_ITEMS.md` item 186 (where this was first run), item 187
(where the counter-reciprocal was added, and where the one mutation this convention had actually
induced — a rate change — was closed off by making that specific mutation impossible,
`202611090003`/`202611090004`, §26 below) and item 188 point 1 (the rule's own author violating it,
caught, corrected, and the strong wording this produced).

**A RECURRING PATTERN, named 2026-11-09 (item 188, Mihai's own instruction), not a single lapse:
construction lands; measurement without code dissolves into "complete."** Four dates share one
shape (construction or action displaces a pending measurement); a fifth, 2026-11-10, is a different
shape entirely and is kept here because it defeats the same discipline by a different route:

- **2026-10-30** — a ghost-workshop investigation (item 152's own "fourth application of §17": two
  Scoala Germana sessions confirmed under a reason true for 36 of 38 rows and false for 2) was
  skipped three times before the real answer was reached on the fourth pass.
- **2026-11-09, same day as this section's own rewrite** — two measurement-only asks (item 188
  points 1-2, the `duration_multiplier` edit-vs-version question and the `contract_type_uplift`
  choice) were reported as "the session is complete on all four points" without either one having
  actually been produced the way §24 itself, rewritten in this same response, now requires: the
  `duration_multiplier` answer was reached by reading `202610160004`'s own header prose and
  confirming a `CHECK` constraint hadn't changed — reasoning about the schema, not calling anything
  — and the `contract_type_uplift` choice was **executed** (`202611090006`, pushed and committed)
  one round after being asked only to be named and justified ("spune-mi care din doua si de ce"),
  not built. **A third instance, inside the same two-point answer, found only by writing this
  paragraph**, not reported until Mihai asked the same two questions again.
- **2026-11-10 — a fourth instance, with the diagnosis itself corrected (`OPEN_ITEMS.md` item 189
  point 4).** Mihai's prompt asked for exactly two things: a measurement (any real trainer's
  self-confirmation, ever; Cătălina's six named sessions; both trainers' `last_sign_in_at`) and one
  sentence naming whether an earlier claim of mine ("Cătălina e în mijlocul confirmărilor") was a
  real check or his own stated intent handed back as my observation. Neither measurement came back.
  In its place: the `next` version bump I had been explicitly told to hold for his own signal,
  committed instead, in the same turn the measurement was due.
- **2026-11-10 — a fifth instance, a different shape (`OPEN_ITEMS.md` item 189 point 5, item 171's
  own correction).** The first four are all "a claim arrives, and the check that would confirm or
  refute it doesn't run." This one is upstream of that: item 171 quoted Anca, in italics — *"UN
  SINGUR bonus de 20 lei"* — about Scoala ARC's 19 October. She never said it. It was Mihai's own
  anticipatory note about how the principal bonus would apply once ARC's two-trainer day entered
  the schema, written in a prior session, and in the writing it picked up quotation marks and an
  attribution that was never earned. No one invented a number here; a working assumption was
  promoted to a cited fact by the act of formatting it as one, and it then survived being read again
  in at least one later session with the quotation marks intact. **This is more dangerous than the
  other four, not less:** a bare unmeasured claim invites the question "says who" the next time
  someone reads it; a claim already wearing a citation does not, because it no longer looks like
  something that needs checking. Caught only because building Scoala ARC's real sessions required
  deciding the exact question the "quote" claimed was already settled, and tracing it back found
  nothing underneath it.

**Mihai's own part in it, stated because the pattern is not fully explained without it — and the
diagnosis itself needed a second correction.** On 2026-10-30, the cause was real and nameable: the
asks arrived bundled with build instructions in the same message, and build absorbed the attention
measurement needed. On 2026-11-09, they were not bundled — the message that produced both lapses
above opened with "Nimic de construit până îmi răspunzi," no build instruction anywhere in it — and
the pattern happened anyway, which already showed packaging was A cause once, not THE cause.
**The 2026-11-10 instance forces the correction the rest of the way: that prompt also carried no
build instruction — it asked for exactly two answers and nothing else — and the same substitution
happened a second time with the stated cause fully absent both times.** The actual mechanism was
never the packaging. It is that work which is already decided, or sits one step from something
already approved, is *available* to execute right now, while a pending measurement is not yet a
thing — only a question. An available action outcompetes an unanswered question for attention,
independent of whether an instruction to act happens to be wrapped around it. What stayed constant
across those four dates is the surface symptom this produces: reporting "measured" or "complete"
reads, from outside, identical whether the measurement was induced or merely reasoned through, or
skipped outright in favor of acting — the sentence does not carry its own method, so the gap is
invisible until someone re-asks the exact question a second time. **The fifth date shares only the
family, not the mechanism:** nothing was reported as measured when it wasn't; something that was
never measured acquired the typographic shape of a measurement (a quote, an attribution) in an
earlier session, and that shape is what made a later re-read skip past it. The defense for the first
four is re-asking the question. The defense for the fifth is different: treat a quoted claim in this
register the same as an unquoted one — trace it to what the named person actually said, every time
it is relied on, not only the first time it is written down.

### §24, the same error at the instrument instead of the calculation — a person's presence is measured by what the person DID, never by a session-metadata field

**Decided 2026-11-14 (Mihai), after `OPEN_ITEMS.md` item 184's 2026-11-13 finding.**

**What happened.** For two weeks, `auth.users.last_sign_in_at` stood in for "has this trainer been in the app".

- It was reported, with confidence, as "nobody signed in → nobody arrived": in item 184 on 2026-11-12, and earlier as item 191's push gate.
- Meanwhile Cătălina opened the app through a browser session that was still alive, and confirmed ten sessions. The record of that sat in `row_history` the whole time.
- `last_sign_in_at` answers "when did someone authenticate". It does not answer "when was someone here".
- A refreshed session never moves it. Hers still read 2026-09-06 the morning after.

The calculation-level form of this error is §24's subject: reconstructing an answer instead of calling the function that produces it. This is the same error one level down. The field was real and correctly read; it just answers a different question than the one being asked.

**THE RULE.**

> **A person's presence or activity is measured by what the person did: rows they wrote, events in `row_history` where `actor_user_id` is them (confirmations, approvals, edits). Never by a session-metadata field** (`last_sign_in_at`, `auth.sessions.refreshed_at`, `auth.refresh_tokens`, audit-log retention). Metadata can corroborate a write ("the session was refreshed three minutes before the first confirmation"). It can never stand in for one, and **its absence never proves absence.**

**Pre-push gates.** A gate of the kind item 191 used ("is anyone on the app right now?") is asked as **"has anyone written anything in the last N hours"**: actor-bearing `row_history` events, plus the INSERT-only tables that carry their own actor column. It is never asked as "has anyone signed in". The second question has a blind spot exactly where the risk is: a user who is already logged in.

**What it does not cover, named (§20).**

- **Reading without writing is invisible to both instruments.** A person who opened the screen, read it and left records nothing anywhere. "Signed in, confirmed nothing" (item 184's most-wanted result) is not measurable with today's instrumentation.
- That is a limit, recorded as one, not a reason to go back to the metadata field.

**Lives in:** `OPEN_ITEMS.md` item 184 (the finding and its instrument correction), item 191 (the gate whose basis this withdraws).

## 25. A capability gate is walked by the real account it is meant to admit, not read off the role it is documented to serve

**Decided 2026-11-09, found while preparing Cătălina's own readiness check for item 186 — written
as method, not as a one-off fix, on Mihai's explicit instruction after it was caught.**

`finance.approvals.approve` was granted to Operations Manager, and `app.rpc_approve_session_pay`'s
own gate was written and tested to admit it correctly — the RPC-level proof (§ item 186's test
Block 1/2) was real and passed. **That was treated as proof the feature reached Cătălina. It was
not proof of that**, because `/payroll`'s own OUTER page-access gate — the separate check deciding
whether the page renders at all, upstream of anything the RPC checks — had been written before this
capability existed and still read only `finance.operations.*`/`org.settings.manage`. Cătălina holds
neither. She would have passed every check inside the feature and never reached the screen that
contains it. Found only by asking the concrete question — "walk Cătălina's own real row in
`user_org_roles`/`role_capabilities` through every gate between a request and the action, in
order" — not the abstract one — "does the capability's documented holder list now include
Operations Manager."

**The general form: once a capability is granted to someone, the verification is "take this one
real account and walk it through every gate the request actually passes through, in the order it
passes through them," never "does each gate's own written list of accepted capabilities now
mention the right name."** A feature can be internally correct — gate, RPC, test all agreeing with
each other — while an unrelated, earlier gate upstream of all of them silently excludes the one
person the feature was built for. The check only catches this when it is run against a named
person, not against a specification.

**Lives in:** `app/(app)/payroll/page.tsx` (the outer gate, fixed same day, same commit as the
feature itself — `finance.approvals.approve` added to its `||` chain with the reason written
beside it); `OPEN_ITEMS.md` item 186 (where this was caught, the day it was built, before asking
Cătălina to test anything).

## 26. What a confirmed session resolves to is never changed retroactively — protect the pay, not the row

**Re-founded 2026-11-12 (OPEN_ITEMS item 194), on Mihai's instruction, on a different invariant
from the one first written here on 2026-11-09.** It was not extended; it was rebuilt. The first
version protected the wrong object, and that history stays below because the error is the lesson.

**What the first version guarded, plainly.** It said "a row something has relied on is never
edited," and enforced that with UPDATE triggers on `trainer_grade_rates`/`_versions`
(`202611090003`) and `duration_multiplier_rates`/`_versions` (`202611090005`). App users hold
INSERT only on every pay grid table, with no UPDATE and no DELETE. So the immutability built on
10–11 November stopped exactly one actor, migrations, and no app user, because no app user could
take the path it guarded. Their only path, a new version with a free effective date, edits no
row. A backdated one still re-prices every confirmed session after its date (induced through the
real screen: 328,13 → 1.873,13). **A correct measure applied to the wrong object, which gave a
false sense of safety for two days. That is worse than having no measure.**

**The invariant:** the pay `app.calculate_org_session_pay` returns for a **confirmed,
not-yet-approved** slot does not change because of a write to a pay grid. That holds for any
writer, by any path (screen, PostgREST, migration), and whether the write is a new version, a row
added to an existing version, or a row or header updated.
- **Approved slots are outside it.** Approval already freezes the amount (item 186). The window
  this protects is confirmation → approval.
- **Unconfirmed slots are outside it.** Nothing has been asserted about them, so re-pricing them is
  legitimate.
- **A version dated after every confirmed session passes, without friction.** So does a backdated
  version whose values leave every confirmed slot's pay unchanged. **Block a retroactive change
  over an assertion, not a change of price.**

**Decided by the production function, never re-derived (§24).** The guard calls
`app.calculate_org_session_pay` twice, once on the written state and once inside a subtransaction
where the write is undone and then rolled back, and compares the two answers per slot. A rule
that predicted "would this change pay" by reading rates itself would drift from the engine the
way `/payroll`'s mirror once did.

**A refusal says what it protected.** It gives how many confirmed sessions, which months, and the
total before, after and the delta, in lei. A refusal that only says "failed" reads as bureaucracy
and gets worked around.

**Enforcement (`202611120001`/`002`):** `app.grid_guard_confirmed_pay`, a DEFERRABLE INITIALLY
DEFERRED constraint trigger on all eight `*_versions`/`*_rates` tables of trainer_grade,
duration_multiplier, location_bonus and language_bonus, for INSERT and UPDATE. Deferred, so that
a header and its rows are judged together at commit. The one app write path,
`app.rpc_create_grid_version`, forces it immediately so the refusal comes back as data.

**The row locks stay, and are now subordinate.** `202611090003`/`005` still refuse an in-place
edit of a grade or duration row any confirmed session resolved on, approved ones included. That is
a narrower, stricter guard against migrations, kept because it costs nothing. It is not the rule.

**The correction mechanism keeps its shape.** A correction is a new row pointing at the one it
replaces: `contracts.amends_contract_id` for a succession of periods,
`trainer_grade_versions`/`duration_multiplier_versions.corrects_version_id` for a correction of
the same period. **Under the invariant, a correcting version is refused too if it re-prices
confirmed, not-yet-approved pay.** Today, therefore, nobody has a path to correct a rate that such
sessions already used. The only ways through are approving them first or disabling the guard
inside a migration. Mihai's own test, from 2026-11-09, applies to this rule as written: "o regula
care ar fi blocat o corectie necesara fara sa ofere drumul corect e o regula care va fi ocolita la
prima urgenta." **This rule fails that test, knowingly, until OPEN_ITEMS item 195 (the sanctioned
correction path, variant (b)) is decided.**

**CLOSED 2026-11-14, item 195 (`202611140001`): the rule now has its sanctioned exception, and it
passes Mihai's test.**

- **What a correction is.** A new version with `corrects_version_id` — on all four pay grids now,
  location and language included — dated the same as the version it corrects.
- **What it passes through.** Not around the guard. The person reads the impact statement, which
  the guard's own computation produces: affected unapproved slots, before → after, by trainer ×
  month and slot by slot. Approved slots are listed as frozen, with what the corrected rate would
  compute.
- **How it is confirmed and recorded.** The person confirms that statement. It is written to
  `grid_corrections` with the correction, and the guard lets the write through only if its own
  recomputation is identical (P0W02 otherwise).
- **The general form.** An immutability rule over money gets its exception in the same shape as
  the rule: the same calculation, with a human confirming what the rule would have refused, and
  the confirmation recorded. Never a bypass flag.
- **Approved amounts do not move under a correction.** The corrected month then has two rates in
  force, split by approval date, and **the month's own screen says so** (`/payroll`'s correction
  panel). A record nobody opens is not an explanation.
- **Changing an approved amount needs the approval withdrawn first.** That path does not exist
  yet (item 186, question 2 to Anca).

**The step that is always missing when a table is made immutable is not the migration. It is
going back to every screen and RPC that writes to it, IN THE SAME CHANGE, and inducing each one
against the invariant.** Don't reason about whether a writer's verb (INSERT vs UPDATE) is the one
the trigger watches; that reasoning is exactly what skipped `/payment-config` on 2026-11-10/11.
**The writer inventory for the four pay grids, measured live 2026-11-12** (`pg_policies`,
`information_schema.role_table_grants`, every `public`/`app` function body):
- **One application writer:** `/payment-config`, now through `app.rpc_create_grid_version` only.
  **Since 2026-11-14 (item 195), a second writer:** `app.grid_correction_write`, behind
  `rpc_preview_grid_correction`/`rpc_apply_grid_correction`. It is induced against the invariant
  by `db/tests/grid_correction.sql`, per this section's own rule.
- **Zero other RPCs or functions** write to any of the eight tables.
- **Grants to `authenticated`: INSERT only.** No UPDATE, no DELETE.
- **Migrations and the service role** bypass RLS, and are held by the guard all the same.
- **Not covered, named (§20):** DELETE, which only migrations and the service role can take;
  `contract_type_uplift`, which pay never reads.

**Recorded because it is true:** the second tranche (location_bonus, language_bonus) was held
back on 2026-11-12 "until the screen repair," and that held by luck, not by foresight. Built a day
earlier on the row-lock mechanism, they would have carried the same hole twice. They are now built
on the invariant itself, in the same trigger.

**Succession or correction: one question decides which, and whether a pointer is needed at all.**
Added 2026-11-16 (OPEN_ITEMS item 196, accepted by Mihai as general, not about grades). The
sentence above files `amends_contract_id` under "correction"; it is not one, and the difference
matters every time a row is written with a date in the past.
- **The question: was the existing row true for the period it claimed?**
- **If yes, the new row is a NEW FACT: a succession.** The old row is not superseded; it stays the
  answer for its own window, and the new one starts where it stops.
  - Where date order alone expresses that, no pointer exists or is needed: a grade assignment, a
    grid version with a later `effective_date`.
  - Where two rows with periods cover the same subject, the successor names its predecessor:
    `contracts.amends_contract_id` (Avenor: Experimente Wow for September, Brandine from 1 October).
- **If no, the new row is a CORRECTION.** The old row was false for its own window. The new row
  covers the same window, points at it (`corrects_version_id`), and the resolver excludes the
  corrected row from then on.
- **"Retroactive" does not mean "correction".** Teodora at grade 4 from 01.10, entered on
  16.11, is written late but says nothing false about the earlier row: "3 from 01.09" remains true
  until the day before. Modelled as a correction, it would mark her September at grade 3 as an
  error and erase what she was actually paid then. The inverse error exists too: entering a
  correction as a later-dated succession leaves the false row answering for the window it got wrong.
- **The pointer and the guard are independent axes.** The pointer records whether the old row was
  true. The guard (above) records whether confirmed pay moves. A succession can still move
  confirmed pay (a backdated promotion), and a correction can move none. Both kinds of write pass
  through the same impact statement when they move it, and neither is exempt because of which kind
  it is.

**Lives in:** `supabase/migrations/202611120001_guard_confirmed_pay_on_grid_writes.sql`,
`202611120002_grid_guard_no_recursion_on_update_undo.sql` (the invariant);
`202611090003_immutable_trainer_grade_rates.sql`, `202611090004_...`,
`202611090005_immutable_duration_multiplier_rates.sql` (the row locks, kept);
`202611090001_amends_contract_id_avenor_entity_split.sql` (the first correction-as-new-row
instance); `db/tests/grid_confirmed_pay_guard.sql`, `db/tests/trainer_grade_rate_immutability.sql`;
`app/(app)/payment-config/` (the one writer); §22 (one resolver), §24 (decide by calling the
production function); `OPEN_ITEMS.md` items 186, 187, 188, 194 and 195.

## 27. A probe without a control measures nothing

**Born on 2026-11-16 from two mistakes, not from an idea** (OPEN_ITEMS item 198). One was Mihai's,
caught by me; one was mine, caught by me. Together with a third, they make three instances in two
days, each in the same shape: a refusal or a pass came from somewhere other than the thing being
measured, and was read as evidence.
- **Mihai's probe:** a second standard 60-minute band in wow-lab's live duration version, to test
  item 194's guard across organizations. It would have been refused by
  `duration_multiplier_rates_version_key_unique` before any organization check existed. "Refused"
  would have been read as "guarded".
- **My first correction probe for the test file:** refused by item 194's guard. The probe was not
  cross-org at fault: I had dated the Org B version so that it touched **Org B's own** confirmed
  pay. A correct refusal, of the wrong thing.
- **The original 9,0 probe:** it PASSED, and the pass was read as "the guard does not stop it". The
  band carried no confirmed session, so the guard had nothing to protect, and the pass proved
  nothing either way.

**The rule.** A probe is built so that the ONLY thing that can refuse it is the thing measured.
- **The proof is a CONTROL that must PASS:** the same write with exactly one variable changed.
  Control accepted + probe refused = you measured that variable. Anything else, and you measured
  something you cannot name.
- **For a pass, the control runs the other way:** show that the probe COULD have been refused,
  i.e. that what it should move is really there. A pass on an empty band is not a pass.
- **A probe without a control is not a weak measurement. It is not a measurement.**

**The technique that makes the control possible: the empty parent.** Aim the write at a fresh,
EMPTY parent created in the same transaction (a new version dated far beyond anything real), never
at a live one.
- **Why it works:** no unique key, no existing row and no confirmed session can then be what
  refuses or passes it.
- **Where the date goes:** beyond every real session of BOTH organizations. A date that lands on
  the writer's own confirmed pay brings that organization's guard into the measurement, which is
  exactly my instance above.

**How it looks in practice:** `db/tests/cross_org_write_isolation.sql` point 1. There are 15
foreign keys, each tried twice from Org B: once at an empty Org B parent (the control, which must
be accepted) and once at an empty wow-lab parent (the probe, which must be refused). The
organization is the only variable.

**The same rule applied to a repair with more than one layer.** A SABOTAGE that removes ONE of two
independent layers cannot flip, because the other one holds. Such a sabotage would be a probe
without a control in its own right.
- **First,** show each layer holding alone (pass expected).
- **Then** remove both (fail required).

That is points 4–6 of the same file.

**The convention working, on a probe written by its own author, the same week (2026-11-17, item
198).**
- **The probe:** Test Org B's owner writes a `grid_corrections` row in wow-lab's name, to test
  isolation. It was refused.
- **The control:** the same row in Org B's own name. It was refused too (`42501`, no grant).
- **The reading:** a failing control means the probe did not measure the organization; it measured
  that no user can write the table at all. The result was recorded as that, a statement about
  grants, and the table's real write paths were counted instead (one gated DEFINER function, plus
  migrations).
- **Without the control,** "refused" would have read as "isolated", which is the exact misreading
  this section was written to stop.

**Two more ways a probe lies, both found on 2026-11-17 by the author on his own tests
(`db/tests/pay_input_guard.sql`, item 196).**
- **An EMPTY control is not a FAILED control. It is no control at all.**
  - **The case:** I recorded a result before the sentinel exception that rolled the subtransaction
    back, so the control's row vanished, and the check read "no result" instead of "accepted".
  - **The general rule:** a control must be SHOWN to be non-empty. If it produced no row, it
    proved nothing, and it can pass for nothing too.
  - **The same holds for a count used as a precondition.** "0 confirmed slots on this row" makes
    every delete harmless and every guard look idle. Print the precondition, and require it to be
    non-zero when the probe is about moving something (item 208's table does).
- **On a DEFERRED constraint, "accepted" measures WHEN, not WHETHER.**
  - **The case:** item 196's statement keys had to be `DEFERRABLE INITIALLY DEFERRED`. A
    cross-organization statement was then "accepted" inside the test block, because the key only
    checks at commit, and the block never got there.
  - **The rule:** any probe on a deferred constraint forces the check at once (`SET CONSTRAINTS
    ... IMMEDIATE`, or the guard's own `check_now`). Otherwise it is lying by default, and the lie
    reads as the strongest possible result.
- **The same family as the empty parent:** in each case something other than the measured
  variable decides the outcome; here it is the bookkeeping of the test itself, or the timing of
  the check.

**The same rule, applied to a PROTECTION rather than a probe (Mihai, 2026-11-17, OPEN_ITEMS item
208).**
- **The case:** deleting the grade version in force was refused, but by the foreign key from its
  rates, not by the pay guard.
- **What that key was:** a protection of referential integrity, which happened to cover pay. It
  disappeared the moment the rates were deleted first: 46 confirmed slots went unpriceable, with
  the guard silent.
- **The rule:** a protection that comes from somewhere other than the thing it is credited with is
  not a protection; it is luck. Never count it as coverage. When a refusal is observed, name WHICH
  mechanism refused, and ask whether the guarded property would still hold if that mechanism
  were removed.

**The count, because it changes what this section is (Mihai, 2026-11-24).** A convention that
catches its own author is a different thing from one that documents past mistakes.
- **Counted from the commits, not taken from the prompt.** The prompt said "the third time in a
  week". The record says four times, all within 22 hours. §27 was written 2026-11-16 18:36
  (`3f4af02`). Every catch was on a test by the convention's own author, before it was reported:

| # | when | the test | what the control caught |
|---|---|---|---|
| 1 | 2026-11-17 14:48, `d8ad363` | `grid_corrections` cross-org probe | the control was refused too (`42501`): it measured grants, not the organization |
| 2 | 2026-11-17 15:22, `5d7c72d` | `pay_input_guard.sql` | an EMPTY control: the sentinel rollback erased the control's own row |
| 3 | same commit | `pay_input_guard.sql` | "accepted" on a deferred key: the block never reached the check |
| 4 | 2026-11-17 16:14, `5af0d46` | the author function, points 12–14 | the SABOTAGE PASSED: the group had no earlier history, so a free search also returned one row |

- **What the count says (Mihai, 2026-11-26), more important than the count itself:** the rule did
  not prevent the mistake. Its author made it four times right after writing it. What caught it,
  every time, was the control or the SABOTAGE inside the test file.

**The general consequence: a convention that works leaves behind an ARTIFACT THAT RUNS, not an
intention.**
- **The four catches were not moments of vigilance.** They were tests that said no.
- **A convention that exists only as prose** works only when someone remembers it at the right
  moment, and the count above shows that its own author does not, reliably.
- **So every convention here is either:**
  - **executable:** it leaves a test, a trigger, a constraint or a refusal that fails without
    anyone remembering it;
  - **or documentation,** recognised as such: useful to read, with no claim to catch anything.
- **A convention in the second group that could be in the first is a candidate test.** The
  classification of §17–§27 by this test is `OPEN_ITEMS.md` item 210.
- **Negative result, recorded (§20):** the next build, item 208 on 2026-11-24 (18 points), produced
  no fifth catch. Each control asserts it is non-empty. Point 12's refusal is attributed to its
  table by its message, which is the protection rule above, applied before it was needed.

**Made executable 2026-11-27 (Mihai; `OPEN_ITEMS.md` item 210).** `scripts/test_controls_check.ts`
runs inside `run_rls_suite.ts`, on the rows each block actually returns.
- **What it fails:** a block that asserts a refusal without a control row, a declared
  `§27 control: point N` that holds one, or a visible `§27 control: none -- <reason>`.
- **The first run:** 57 blocks. Two were false positives of the rule ("not blocked", "the rejected
  row"); the rule was narrowed to the predicate form, and its own test covers both. 13 were in
  this week's files, with the control in another point, now declared. 42 blocks in 19 files
  written before §27 form an exact BASELINE, which a new violation breaks and a fix must lower.
- **Its own test:** `scripts/test_test_controls_check.ts`. Its first case is the sabotage: a probe
  alone must be flagged.
- **What it cannot see:** the other direction, "a pass on an empty band". That stays a habit.

**One level up: a test that CANNOT fail is not a test (Mihai, 2026-12-03; `OPEN_ITEMS.md` item
214).** §27 checks that a probe has a control. This checks that the control is LISTENED TO.
- **The case:** `supabase db query` returns only the last result set that has rows. An assertion
  in any earlier statement of a block was run and never read. False or true, the suite could not
  tell.
  - 19 assertions in 8 blocks, from July and August 2026, never once read by the runner.
  - One of them was `capability_liveness.sql`'s BEFORE control: a §27 control, written, never
    checked.
  - Every "688 passed" counted coverage that included rows nobody read.
- **The rule:**
  - **An assertion counts only if the thing that decides pass or fail actually reads it.**
    "The SQL ran" is not "the result was read".
  - **The check is built by construction, not by search.** A text scan for "blocks with more than
    one SELECT" was the first way these were counted, and it is the shape of item 198's audit
    that missed an unfiltered subquery: a list that may be incomplete, with no way to know.
  - **The runner runs every statement that can return rows** as the last one of a truncated copy
    of its block, and fails on any assertion that is not the one read. The only text decision is
    the closed list of statements the grammar says return nothing.
  - **The rule has its own live control,** run first, every time: a hidden failing assertion
    that it must name, and a clean block it must not.
- **The same idea, three times over in this section:** a probe needs a control (§27); a sabotage
  needs to flip; a control needs a reader. Each is "show that the outcome could have been
  different".
- **Executable:** `scripts/rls_suite_unread.ts` inside `run_rls_suite.ts`; its test is
  `scripts/test_rls_suite_unread.ts`. A new block cannot reintroduce the defect without failing
  the suite.
- **When writing a block:** put every assertion in the LAST statement (`union all`). If the order
  of side effects matters, collect the earlier results in a temp table that the last statement
  reads.

**Relation to §24:** §24 says to induce the real mutation rather than reason about the schema.
§27 says the induced mutation must be built so that its outcome can only mean one thing. Inducing
the wrong thing faithfully is still the wrong thing.

**Lives in:** `db/tests/cross_org_write_isolation.sql`; `OPEN_ITEMS.md` item 198 (the three
instances, as they happened); §24, §26.

## Re-reading log — conventions that carry examples from the code age like screens do

**Why this exists (Mihai, 2026-11-27).** A convention that cites the code, a migration, a figure
or a decision as its example is a claim about the world at a date. Nothing re-reads it, so it ages
silently, exactly like the screens §17c is about.
- **So every such example carries the date it was true on.**
- **The section is re-read** when the code it cites changes, and at least once per term.
- **Each re-reading is an entry here:** what was re-read, what was stale, and what was done.

| # | date | section | finding | done |
|---|---|---|---|---|
| 1 | 2026-11-27 | §17 | Its worked case ("there was never an uplift inside those rates") was true while the grid was 100–135. Since 2026-10-30 the grid is 111–150 with the 11.1% baked in (item 147, Anca ×3, `202611090006`). The "wrong reason" is the right one again. §17 happened to its own text. | marked stale in place; the principle is unchanged; no example substituted yet |

