# WOW LAB OS — session entry point

Next.js 15 (App Router) + Supabase app for a Romanian STEM-workshop company. User communication
is in Romanian; code, comments, commits and this file are in English.

## Where a new session resumes context from, in this order

0. **Run `npx tsx scripts/check_open_items_register.ts` FIRST, before reading anything else, and
   read its "item state drift" section.** It lists decisions with nothing blocking them that were
   never carried out, and work done in code that the register still reads as open (item 200). Item
   149 sat 27 days in that state because nothing ever surfaced an item with no blocker. A NEW
   UNTRIAGED candidate gets read and added to the script's `TRIAGE` map, with its reason, in the
   same session.
1. **`docs/OPEN_ITEMS.md`.** The single source of truth for what is open, what was decided, and
   what is in flight *right now*. Read the **"Readiness before invitation"** decision near the top
   first — it is Mihai's standing decision and outranks every item below it. Then read the
   **currently active items**, listed below. Do not start new work before reading this file; it
   has corrected its own past mistakes in place rather than hiding them, and the correction is
   usually the part that matters.
2. **`docs/DATABASE_CONVENTIONS.md`.** Every schema, RLS, and migration convention this project
   has settled on, numbered §1–§27 as of this writing. Check a new migration against it before
   writing one; conventions here are load-bearing, not style preferences.
3. **This file**, for how to run things. It does not restate decisions — those live in the two
   files above and go stale here the moment they do.

## Procedure: a reference in a prompt is checked before it is used

Mihai's rule, 2026-12-31. This is a procedure, not politeness: it was skipped twice and caught
twice ("item 199 point 1" on 29.12, which was point 5; the hole's date "30.12" on 31.12, which was
29.12).

1. **Before building anything from a prompt,** look up every item number, point, question number,
   date and figure it cites. Use the register (`docs/OPEN_ITEMS.md`), git, or the database.
2. **If one does not match,** the FIRST sentence of the reply gives the correct reference, and
   says what the prompt said.
3. **Build from the corrected reference,** and write the correction beside the work in the
   register, so nobody reads the old number twice.
4. **If the right reference cannot be found,** say so and ask. Do not pick the nearest match.

This is item 190's rule (a number in a prompt is measured, not trusted) applied to references.

## Operating guide: the first "school cancelled without notice" case

The trainer travelled, the room was empty, and the school had not given notice. By Anca's rule
the workshop is paid. The full guide, with what to check at each step, is under question 12 in
`docs/OPEN_ITEMS.md`. Its final form waits for Anca's answer to question 12.

- **Why the usual path fails:** since 29.12 a trainer cannot confirm a cancelled workshop, and
  approval needs a confirmation. So the money would sit forever as "neconfirmați".
- **Never** leave the workshop uncancelled so the trainer can confirm it. The amount is the same,
  but the record would say the workshop was held.

1. **Cancel it as `scoala_a_anulat_neanuntat`.** No screen does this: it is a migration calling
   `app.rpc_cancel_session`, with a header naming who decided it (§19/§23).
2. **If the slot names the wrong trainer,** use Realocă on the group page.
3. **Operations ticks the confirmation-correction checkbox** on the group page, for the trainer
   who travelled.
   - It needs `org.settings.manage` or `finance.operations.*`.
   - It is never done by that trainer themselves.
4. **Approve it on `/payroll`** (`finance.approvals.approve`). The amount is frozen there.

Induced end to end on 2026-12-31 and rolled back: 119,00 lei frozen at approval, with the row
still cancelled. The path is guarded by `db/tests/cancelled_session_assertions_guard.sql` point 3.

## Active items right now (update this list as items close or new ones open)

- **Item 163** — the trainer path to first login. Gated on Mihai's own four-condition phone check
  (see the standing decision), not on any calendar date — a date was written into this item once
  and had to be retracted (2026-10-27 correction inside the item itself). Check the item's current
  state before assuming an invitation has gone out.
- **Item 164** — process finding: human adoption steps ("a person tells two people") have no
  mechanism and no assertion anywhere in this codebase. Nothing is built for it. Read it before
  writing a date into any plan involving a person outside this session.
- **Items 165–166** — found 2026-10-29 on Mihai's own trainer-path walkthrough in Test Org B.
  Item 165 (the language switcher was unreachable from every screen a pure Trainer can open —
  **fixed**: moved to the shell, default now reads the browser) is closed. Item 166 (`sessions`
  INSERT can write an already-confirmed workshop on any date, through neither write-path guard —
  **not fixed**, a decided trigger) is open; read it before touching `sessions`' INSERT policy or
  grants, or before routing session creation through a new function.
- **Items 159–162** — the school-calendar and schedule-generation work this week: three schools'
  real calendars replacing a wrong national-default assumption, the resulting cancel/generate
  migrations, and a `§17c` audit of five more screens whose correctness depends on an unwritten
  property of the data.
- **Items 147, 152, 157** — the pay-grid version model and the three instances of "who gets
  recorded as the actor" (§19). Read before touching anything in `trainer_grade_*`,
  `*_bonus_*`, `*_uplift_*`, or `cancelled_by`/`confirmed_by`-shaped columns. **Item 147 itself
  resolved AGAIN 2026-10-30** — the grid is back to 111-150 (`202610300001`), this time on Anca's
  own present-tense confirmation, not arithmetic. Read its newest section before assuming the
  2026-10-20 100-135 restatement is still current.
- **Item 167** — a secundar trainer with no principal, closed with a CHECK constraint
  (`sessions_secundar_requires_principal_check`) rather than left as a report, because the
  trainer-principal bonus Anca asked for (2026-10-29, not yet a numbered item — see the proposal
  in conversation, not the register) depends on the two slots meaning something.
- **Items 168–174** — found 2026-10-30 from Anca's 14 observations plus a full read of the real
  payroll timesheet (10,950 rows): Avenor/Brandine confirmed a second time (168, don't revert);
  `legal_entity_id` answers "who invoices," not "who bears the trainer's cost" — breaks for
  Scoala Altfel specifically (169); a calendar week showing empty (the recurring clubs' own
  holiday) is not a week with no work in it (170); real coverage is 38 of 89 current-year rows,
  not "three schools" (171, with Scoala ARC's own CUI question to resolve before import); **no
  future import may create a client named "Scoala Altfel" or "Săptămâna Verde"** — the real school
  behind each of those 205+59 rows is lost in the source and has to be found separately (172); five
  more gaps a real user found by using the app (173); a whole propose/confirm trainer-allocation
  workflow, noted and not built (174).
- **A2 ("Choose an experiment doesn't work," Anca) is FIXED, not just investigated any more —
  see item 179.** The real gap was `sessions.experiment_delivered` being free text on three
  separate forms while 312 real `lesson_plans` and a working proposal/validation flow (item 117)
  sat unconnected beside it (also item 173 point 2 above). Mihai explicitly declined the other
  candidate fix (an Operations "propose on behalf of the trainer" path) — that was never built.
- **B2, the trainer-principal bonus is item 175, built** (`202610300003`). §20 applied to it
  explicitly, named as the first time that convention fired on this project's own finding rather
  than on something asked for.
- **Item 176, 2026-10-30 — four Scoala Germana sessions a trainer's own `/my-work` is currently
  showing as money, none of them real by the record that would know.** Two (14 October) were
  confirmed by item 152's import migration under a reason true for 36 rows and false for these 2;
  two (28 October) were never confirmed by anyone and are still priced, because
  `app.calculate_session_pay`'s own payability comment ("confirmed OR...") is not actually
  implemented in its code — only `/payroll`'s client-side `payableBani`/`pendingBani` split keeps
  an unconfirmed row out of the headline figure. **Also corrects this file's own prior reporting**:
  an earlier October total (714,00) summed payable and pending as one number; the real split is
  476,00 payable (half of which is the 14 October pair) / 238,00 pending. Nothing cancelled, nothing
  fixed — read it before touching `app.calculate_session_pay`, before closing October, or before
  reporting any payroll total without reading off the payable/pending split.
- **Item 177, built — the month-close snapshot (B2).** `payroll_period_totals`, one row per
  (period, trainer, entity), written once at close, never updated, read only for a "closed at X,
  now shows Y" drift banner on `/payroll` — never by any write path. The boundary against this
  becoming a ledger is written into the migration itself (`202610300004`); read it before adding
  any new read of this table. Includes the item-175 bonus in `amount_bani`, confirmed before
  building, not after.
- **Item 178 — names check run org-wide, exactly two contradictions found.** Cătălina's (fixed:
  `full_name` aligned to displayed "Cătălina Moale", `suppliers.legal_name` set to the real invoice
  name for the first time) and Răzvan's (reported only — a missing diacritic, no supplier row, a
  spelling question not a legal-name one). Read it before assuming any other user's `full_name` is
  trustworthy.
- **Item 179, built — `session_lesson_plans` is one-to-many now; `experiment_delivered` is
  retired.** This is what A2 above actually needed. New RPCs
  (`rpc_propose_session_lesson_plan` now ADDs rather than replaces, `rpc_remove_session_lesson_plan`,
  `rpc_update_session_lesson_plan_delivered`), a 3-column unique index replacing the old
  session+trainer one, `delivered` defaulting true with the reasoning written beside the column
  (`202610300007`). Tested, RLS suite re-run clean. Read it before touching
  `session_lesson_plans` or anything that used to read `sessions.experiment_delivered`.
- **Item 180 — per-child nominal attendance, NOT BUILT, register-only, 4th in queue.** Anca wants
  names, not just a count: "vor sa stie cine la ce ateliere au fost prezenti." Blocked on a
  personal-data-of-minors precondition (legal basis, school contract, retention/deletion) and
  three questions only Anca can answer (where names come from, Lycée-only or all groups, existing
  written agreement). Do not build any part of this without that precondition being met first.
- **Item 152's false confirmation on the two 14 October Scoala Germana sessions is withdrawn**
  (`202610300008`) — `trainer_principal_confirmed_at` cleared, status untouched, nothing cancelled.
  Deliberately unimpersonated: `row_history.actor_user_id = NULL` on both, by design, per the new
  **§23** convention (below). Lorina's October figure moved from 476,00 payable/238,00 pending to
  238,00 payable/476,00 pending, 714,00 total unchanged. The 28 October pair is untouched — nothing
  was ever asserted about it.
- **§23, new in `docs/DATABASE_CONVENTIONS.md`: a NULL `row_history.actor_user_id` is a documented
  state, not an absence.** Read it before writing any migration that corrects a record without a
  real human actor behind the correction — the migration's own header has to say so and why, the
  same way `202610300008` does.
- **Item 181, CORRECTED same day — `maxdigitalro@gmail.com` is a real, non-test, Organization
  Owner account that would have passed `rpc_correct_session_confirmation`'s gate; it just wasn't
  used.** First written as "no real account corresponds to Mihai's own authority," which was
  wrong — a premise never checked against item 157's own earlier record of the same account. The
  NULL in `202610300008` stays correct regardless (it records what actually happened); the only
  open question is whether a future correction Mihai directs personally should impersonate that
  account instead. Read it as the example of checking a conclusion against this register's own
  prior entries, not just against what's in front of you.
- **Item 182, BUILT and CLOSED 2026-11-09 (`202611090001`) — Avenor's billing entity split by
  contract, not by session.** `contracts.amends_contract_id` (same shape already live on
  `supplier_contracts`) lets the existing Avenor contract (Brandine, from 2026-10-01) amend a new
  predecessor (Experimente Wow, September only). Entity-on-session was measured and rejected, not
  just judged more complex: every real school's entity history is sequential except Scoala Altfel,
  whose apparent concurrency is item 172's own CUI-identity problem, not a true need (§17 shape,
  named explicitly). Read-side change in the same commit: `app/(app)/payroll/page.tsx`'s
  `entityOfGroup` walks the amends chain by the SESSION'S OWN date. The 2026-10-01 changeover date,
  written as an assumption, is **confirmed by Anca** — migration header updated in place to say so.
- **Item 183, rule, 2026-11-09 — a match against the real timesheet confirms; a mismatch means
  "ask," never "the app is wrong."** The timesheet is delayed evidence (trainers file late, Anca
  corrects it after the fact), not a settled reference. Confirmed a second way the same day: Lycée
  has two real, `planned` sessions (2–3 Nov) past its own last timesheet row (13 Oct) — an app row
  with no timesheet row yet is not an app error, same asymmetry item 170 already named at the week
  grain. Read it before trusting any future timesheet-vs-app comparison either way. **Second rule,
  2026-11-13:** every timesheet figure written into the register carries its window (which rows,
  which date column/range) and the date of the export it was counted on, or it is not a
  measurement. Three bare-number collisions in one week (38/41, 18/8, 205/41). Item 172 now holds
  the measured Scoala Altfel table: 212 whole-file / 41 current-year on the 2026-11-04 export.
- **Item 171's coverage is now TWO numbers, not one — 41 (upper bound: timesheet rows at schools the
  app knows about) vs. 40 (rows with an actual session/date/trainer correspondent, measured row by
  row).** The one gap is Scoala Germana's 14 October ambiguity (item 152). The old "avem 38" figure
  and the new 41 were answering different questions, not disagreeing — resolved, not a lingering
  discrepancy. "X of Y" coverage was never a threshold that reaches 100%; the denominator itself
  grows (Teodora alone went 7→20 rows in ten days).
- **Item 184, 2026-11-09, CORRECTED same day — zero real trainers have ever self-confirmed a
  session through the app, and this is still a real problem, not explained away.** Measured via
  `row_history`: every confirmation any of the three real trainers (Cătălina, Teodora, Lorina) has
  ever carried came from an import or a correction, never from the trainer tapping confirm. First
  read as "maybe the real process never needed trainers to confirm" — wrong, same error shape as
  item 182's own Scoala Altfel argument, in the other direction: two additive facts (confirmation
  is correct AND a separate approval step is missing) read as mutually exclusive. Anca's answer:
  both are true. The trainer screen is correct; zero self-confirmations stays unresolved. Lorina's
  own "27 octombrie" figure was also Mihai's own error, corrected in place to 19 Oct
  created/19 Oct confirmed/29 Oct last sign-in. `auth.audit_log_entries` is empty (0 rows)
  org-wide — known Supabase retention limit, not instrumented, since it only matters under the
  reading that's now closed. **NO LONGER ZERO since 2026-11-12 20:46 UTC: Cătălina confirmed 10 of
  her own sessions** through the deployed app (Avenor ×6, Lycée ×4, 2.025,00 lei, all unapproved).
  Her `last_sign_in_at` still reads 2026-09-06, because a live session refreshes without signing
  in. **Never read `last_sign_in_at` as "did not use the app".** Read `auth.sessions.refreshed_at`
  and `row_history` instead. Lorina and Teodora: still nothing, by either instrument.
  **2026-11-14, CORRECTED same day:**
  - **What she did.** Confirmed all 10 held workshops. Left unconfirmed the 4 cancelled ones
    (autumn break), which the group page still offers to confirm behind the collapsed "settled"
    bucket. Never used "Retrage".
  - **Judgment vs not looking** cannot be told apart: reads leave no trace.
  - **The 6 on 11-09 vs the 10 she confirmed** is a cut-off date, not a different filter: 4
    workshops became past between 9 and 12 November.
  - **Two screen defects, reported in item 184, NOT fixed:**
    - `/my-work`'s banner counts cancelled sessions.
    - The group page shows Confirm on cancelled sessions, and `rpc_confirm_session_attendance`
      accepts it.
- **Item 185, 2026-11-09 — measured, then item 186: no approval mechanism existed anywhere in this
  application before today.** No status/column resembled approval; `finance.operations.*`/
  `finance.reporting.*` unlocked nothing narrower than the whole month; nothing between
  confirmation and the payable figure was human. Anca's answer confirmed the exact missing shape
  (trainer confirms, Cătălina OR Anca approves, approval authorizes without recomputing) and gave
  the THIRD dated confirmation of the 111-150/11% uplift (2026-07-30, 2026-09-24, 2026-10-29/30,
  now reconfirmed 2026-11-09).
- **Item 186, BUILT 2026-11-09 (`202611090002`) — session-pay approval, capability-gated, amount
  frozen.** New capability `finance.approvals.approve`, granted to Operations Manager (how
  Cătălina — Trainer AND approver — gets it, proving approval is gated by capability, not role).
  Four new `sessions` columns (`trainer_{principal,secundar}_approved_at`/`_amount_bani`); who
  approved lives in `row_history`, not a new column (§19/§23). `app.rpc_approve_session_pay`,
  bulk by design. **Freezing the amount is required, not optional** — measured and proven in
  `db/tests/session_pay_approval.sql`: a grid restated in place (same shape as `202610300001`)
  moves a fresh calculation but never an already-approved amount. `/payroll` now has a third
  bucket (confirmed-unapproved, not payable) and an "Approve all" action gated on `canApprove`.
  `payroll_period_totals` (item 177) rebuilt to snapshot approved amounts, not confirmed ones.
  Full RLS suite re-run, 386/386 green. **Not built:** withdrawing an approval, a four-eyes rule —
  Mihai's open questions for Anca. **First live case prepared, not yet run:** Cătălina's own six
  past-unconfirmed sessions (Avenor ×4, Lycée ×2) — the only person who can test both halves.
- **Item 187, 2026-11-09 — closing the loop on item 186: four real gaps, all now decided or
  built, across two rounds the same day.** (1) Both already-closed months snapshot at ZERO in
  `payroll_period_totals`, correctly — zero approvals exist yet. **Explained ON SCREEN now**,
  live, per entity, next to the 0,00 — never a combined figure (September's 26 confirmed-
  unapproved slots split 8 Brandine / 18 Experimente Wow — **corrected 2026-11-09, item 188: first
  written backwards, 18/8, my own verification error, not the resolver's; Mihai's own arithmetic
  caught it**). Mihai corrected the first
  draft's wording: explain what's true about the month, not when the feature shipped. (2) **36
  real sessions, 6,563.00 lei** (26 Sept / 10 Oct), confirmed before approval existed, held no
  frozen amount. **Decided: (b)** — stay confirmed-unapproved, 6,563.00 lei known not silent,
  never a retroactive approval by anyone outside the real screen. **(a) refused as MALFORMED, not
  merely risky** — Mihai's correction: an approval with no real author isn't weak, it's a second
  false assertion stacked on the first, in the money column. **The underlying hazard — in-place
  rate rewrites — CLOSED, built same day**: `trainer_grade_rates` is now immutable the instant a
  confirmed session resolves on it; a correction is a new version with `corrects_version_id`,
  same principle as `contracts.amends_contract_id` applied to a correction instead of a
  succession, written as one convention (§26). Measured first: 3 of 6 grades locked today;
  `202610200001` would NOT have been refused (nothing confirmed yet that moment), `202610300001`
  WOULD have been, for 3 of 6 rows — its correct expression is one new correcting version, not a
  partial UPDATE. Not extended to the other four grids — named, not silent. **Self-caught same
  day**: the first build bypassed the shared §22 resolver with a second, parallel one — caught by
  `grid_version_in_force.sql`'s own SABOTAGE block before being reported, fixed same day.
  (3) `/my-work`'s five-row cap FIXED — debt is never capped, only the future preview is.
  (4) `/payroll`'s approval backlog gained one line for work outside the displayed month.
- **Item 188, 2026-11-09 — §26 extended to `duration_multiplier` (BUILT, `202611090005`);
  `contract_type_uplift` tables COMMENTED not dropped (`202611090006`); `location_bonus`/
  `language_bonus` sized but not built, named next wave.** `duration_multiplier` went first
  because it is the only one of the four this project has actually edited since real confirmed
  data existed (`202610160004`, equality → nearest-band) — not for its lei sensitivity alone
  (3.863,00 lei on the busiest band, largest of the four). `contract_type_uplift` stayed at zero
  rows by design (the 11.1% uplift is baked into the 111-150 grid; `calculate_session_pay` never
  calls its resolver) but got a `COMMENT ON TABLE` rather than being dropped — dropping would
  break a live `/payment-config` UI section and three passing tests, the identical
  "bigger-and-unrequested-action" `202609240001` already refused for the resolver function itself.
- **Item 189, 2026-11-09, same day — item 188's own `duration_multiplier` claim was re-verified by
  INDUCING the computation (row_history: zero historical edits on wow-lab's real rows, ever,
  before this session's own migration; a disposable reconstruction of the pre-fix resolver called
  alongside the live one, same inputs, NULL vs 1.0) rather than trusted from reading the
  migration's own header prose — §24's exact weak-method failure, caught in the same section it
  was just rewritten to forbid.** Zero sessions were confirmed when the resolver changed (earliest
  confirmation org-wide: 2026-10-20, four days later) — explicit sentence, not its absence: nimic
  nu era confirmat atunci. Also found: `contract_type_uplift`'s choice had already been EXECUTED
  one round before being asked only to be named and justified — a third instance of the same
  lapse, inside the same answer. §24 gained a named recurring-pattern addendum (2026-10-30 item
  152's fourth-pass catch; 2026-11-09 both lapses above) with Mihai's own part written in: the
  2026-10-30 cause was build-instructions bundled with the ask; 2026-11-09 had no such bundling
  and the pattern happened anyway, so packaging was A cause once, not THE cause.
- **Item 190, 2026-11-09, a POSITIVE example of §20, not a violation — the same pattern, in Mihai's
  own prompt.** A Dependabot ask opened with "9 vulnerabilitati, 5 high" and a ten-day growth trend
  used to argue urgency — neither number had been measured; the only real source was 2026-10-30's
  push output ("6 vulnerabilities, 4 high, 2 moderate"). Caught not by re-deriving his number but by
  refusing to reconcile it with `npm audit`'s own independently-measured 12 advisories (1 critical,
  7 high, 4 moderate) — asking for the source instead of shaping a list to total 9. Mihai checked
  his own transcript and retracted both numbers in full. Written into §20 as its own addendum: §24's
  discipline binds a claim arriving IN a prompt as hard as one leaving code.
- **Item 191, 2026-11-10 — npm-audit vulnerability triage: DECIDED, APPLIED, PUSHED.** `sharp`
  0.34.5→0.35.5 (direct dependency), `source-map-js` 1.2.1→1.2.2 (via `overrides`), and `next`
  15.5.24→15.5.29 (not 15.5.28 — Mihai named 28, `^15.5.28` resolved to the newer 29, named
  explicitly rather than chosen silently) are all bumped: suite 409/409, clean `next build` (same
  route table), clean `tsc --noEmit`, smoke check of `/login`/`/my-work`/`/payroll`. Pushed
  (`ab085b6`) after TWO separate real measurements (not one reused) found zero session-confirmation
  events ever by any real trainer, Cătălina's six named sessions still all unconfirmed, neither she
  nor Lorina signed in that day — the `next` bump's own hold had rested on an unmeasured claim
  ("Cătălina is confirming right now"), caught as item 189's own pattern, a fourth time, with that
  item's diagnosis itself corrected (not packaging — already-approved-adjacent executable work
  beats a pending measurement, bundled or not). `postcss` nested under `next` (8.4.31) is DECIDED
  FINAL: stays open, no override — forcing Next's own build-tested copy up is a real, untested risk
  against four advisories that are build-time-only and already require commit access to exploit.
  The earlier claim that 15.5.28 would fix it "for free" was checked and found false on every
  `15.5.x` release; the real fix (`next` 16.4.6) is split out as its own migration, item 192, not
  folded into this triage. The critical RCE (`next`/`sharp`, CVE-2026-96889) stays moot now that
  `sharp` is patched, resting on the same three §17c config properties (no `images` block in
  `next.config.ts`).
- **Item 192, 2026-11-10 — `next` 16.4.6, a planned major-version migration, not started.** Split
  out of item 191 on Mihai's instruction: the only real fix for the nested `postcss` copy requires
  this jump, but a major framework upgrade gets its own breaking-change review, not a decision
  folded into a security triage.
- **Item 193, 2026-11-10 — Scoala ARC, the fourth client, built as far as the real data is
  unambiguous (`202611100001`).** Client (CUI 37239989, from Mihai directly, blank on every pontaj
  row) and contract (`one_off_event`, Brandine Advertising, 19–20.10.2026, `signed`) are live.
  **Sessions are deliberately NOT built** — the pontaj cannot tell joint delivery (6+4 physical
  sessions needing a principal/secundar pair) from parallel delivery (12+8 independent ones, no
  bonus ever eligible), and guessing either way asserts a fact about what happened on-site that
  nothing here supports. Blocked on Anca's answer; same "don't assert a fact we don't have" rule as
  item 152, no exception for the inconvenience of waiting. Hazard 1 (pontaj duration is in hours,
  `sessions.duration_minutes` expects minutes) is narrowed but not retired by the existing
  15-minute-floor CHECK — `db/tests/arc_duration_hazard.sql` proves both halves live, induced
  through the real functions (412/412 suite green). **Also corrected item 171 and extended item 189
  (point 5, a fifth §24 instance, a different shape than the other four)**: that item's own "UN
  SINGUR bonus de 20 lei" was never Anca's quote — it was Mihai's own anticipatory note, promoted to
  a citation it never earned, caught only while deciding ARC's session shape. Mihai's own hand-check
  of the eventual total (2.626,00 lei) is already known to be off by 28,00 lei once real sessions
  exist — Teodora's live grade is 3, not 4 as assumed; real rate 127, not 134 — not adjusted to
  match, per §24.
- **Item 194, 2026-11-12 — §26 RE-FOUNDED: protect the PAY a confirmed session resolves to, not the
  grid row. BUILT (`202611120001`/`002`).** The 10–11 Nov UPDATE triggers stopped only migrations,
  because app users hold INSERT only. `/payment-config`'s "Versiune nouă" with a backdated date
  re-priced confirmed sessions silently (induced: 328,13 → 1.873,13). Now
  `app.grid_guard_confirmed_pay` (a deferred constraint trigger on all 8 tables of the 4 pay grids,
  INSERT and UPDATE, any writer, migrations included) refuses any write that changes
  `calculate_org_session_pay`'s answer for a confirmed, not-yet-approved slot. The refusal gives
  sessions, months and lei. Future-dated and pay-neutral writes pass. `app.rpc_create_grid_version`
  is the one atomic write path (no orphan header) and refuses dropped bands. The duration form
  renders the grid's own rows (7, not 5). Location/language (tranche 2) are covered by the same
  trigger. Read the item before touching any pay grid, `calculate_*_pay`, or `/payment-config`.
- **Item 195 — the sanctioned correction path. BUILT 2026-11-14 (`202611140001`).**
  - **How it works:** "Corectează această versiune" on `/payment-config` leads to the impact
    statement, which comes from the guard's own computation, never a second one. The person
    confirms it with a button carrying its numbers. The guard recomputes at write time and
    refuses with P0W02 if anything moved meanwhile.
  - **Approved slots** are listed as frozen, not moved. `/payroll` shows a corrected month's two
    rates by approval date.
  - **`grid_corrections`** holds only the confirmed statement; who and when live on the version
    row.
  - **Location and language** got `corrects_version_id` in the same step.
  - **Gate:** `finance.approvals.approve` and up, PROVISIONAL, pending Anca's four-eyes answer.
  - **Verified:** `202610300001` re-run through the real RPC reproduces 38 / 6.118,50 → 6.801,00.
  - **Known limits:** Cătălina cannot reach the page. Withdrawing an approval is still not built.
  - **Read before touching** any grid write path, `grid_corrections`, or the guard.
- **Item 198, 2026-11-16 — tenant isolation: a WRITE in one org changed another org's pay.**
  - **FIXED:** `resolve_trainer_grade` is org-scoped (`202611160001`), and the unscoped form is
    dropped. `db/tests/cross_org_pay_inputs.sql` is the first test of the missing class: a write
    as Org B must not move what Org A computes. Suite 483/483.
  - **OPEN, the class:** 0 of 29 org-to-org foreign keys are composite with `organization_id`.
    Induced: Org B wrote a band into wow-lab's duration grid (1.0 → 9.0), and an Org B contract
    flipped a wow-lab client to active. `/my-work`'s grade read has no org filter.
  - **Item 194's guard is NOT sound across orgs** (measured second round). It snapshots the
    written row's org. Org B writes passed it: an Altfel band (127 → 1.143) and a cross-org
    `corrects_version_id` (all 46 wow-lab confirmed slots, 8.588,00 → unpriceable).
    `resolve_grid_version`'s exclusion subquery has no org filter, and my first audit missed it.
  - **Decided:** tests FIRST and failing, then composite keys in 3 waves by money (1: pay
    tables, 194 redone; 2: clients/contracts/entities; 3: rest). The 26 FKs to `users` are out of
    scope by design.
  - **WAVE 1 BUILT (`202611160002`):** 15 pay-table keys are composite with `organization_id`, and
    `resolve_grid_version`'s subqueries are org-filtered.
    - `db/tests/cross_org_write_isolation.sql` was written first and failed 15/15 + both probes
      against the live schema. Each write has a control; each layer holds alone; SABOTAGE flips.
    - The 79 functions were SCANNED, not audited. The keys make completeness of any scan
      irrelevant (§26 applied to isolation).
  - **WAVES 2–3 BUILT (`202611160003`/`004`): all 29 org-to-org keys are composite.**
    `cross_org_write_isolation.sql` point 13 fails the suite on ANY future single-column key
    between two org-scoped tables. That is the check for tables not yet written.
  - **The isolation map is in item 198.** Parentless tables (version headers, `payroll_periods`,
    grade assignments, `grid_corrections`, `clients`, `legal_entities`) rest on RLS ALONE.
    DEFINER RPCs rest on their own code. Read the map before removing or widening any layer.
  - **§27 (new):** a probe without a control measures nothing; use the empty-parent technique.
  - Read the item before adding any FK or DEFINER read.
- **Item 199 — session state vs the trainer's own confirmation, one family.**
  - **Decided:** a trainer swap CLEARS the confirmation, never transfers it.
  - **Measured:** a swap on an APPROVED slot hands the frozen amount to the new person. My variant
    is to refuse, with approval withdrawal as the route, not 195.
  - **Real data:** 0 survivors. Cancel/confirm contradictions: a rule is proposed. Nothing built.
  - **BUILT 2026-12-29 (`202612290001`):** a trainer cannot CONFIRM a cancelled workshop, ANY
    category, no override; clearing stays allowed. The button is gone, and `/my-work`'s banner and
    list are one list (`owed`). Points 1–2 (swaps) are NOT built.
  - **FOUND, NOT fixed:** `/payroll`'s unconfirmed-slot count includes a cancelled slot. It is a
    calculation, the round's stop condition, and it waits for Mihai.
  - **2026-12-31, MEASURED AND PROPOSED, NOTHING BUILT:**
    - **The cause:** `/payroll` never selects `status`. The wrong count is in three places: the
      summary, "Ateliere în aplicație (n)", and the month-close prompt.
    - **The month it touches:** wow-lab's October reads 10 unconfirmed, 6 of them vacanta; the
      true figure is 4 of 16. October is not closed.
    - **Proposed:** three display forms; my recommendation is its own summary line.
    - **The full list** of 11 actions a cancelled session still offers or lacks is in the item.
    - **No screen cancels a session at all.** Question 12 to Anca now carries the hole of
      29.12: a trainer who travelled for nothing has no path to say so.
  - **BUILT 2026-12-31 (`202612310001`, Mihai's decisions):**
    - **`/payroll`, variant 1.** A cancelled slot leaves the unconfirmed count, its total and the
      close prompt, and it stays on its own line, with every category named. Rendered: wow-lab's
      October reads 4 of 16, where it read 10.
    - **Refused on a cancelled workshop:** attendance and the four lesson-plan functions.
    - **Realocă is NOT refused, on purpose:** it is the way to correct who travelled. The test
      asserts it stays open. The reasons for every action are in item 199's table. Read it
      before "completing" the set.

- **Item 200 — register items decided and never done: 149, 5, 153, 21.** 160 and 188 are the
  inverse (done, not marked). A register check is proposed, not built.
- **Item 196, BUILT 2026-11-17 (`202611170001`) — the guard now covers grade assignments and a
  group's pay columns.** Read it before touching any pay input.
  - **What is refused:** a write that re-prices confirmed, unapproved pay (P0W01), in both
    directions.
  - **The sanctioned paths:** `rpc_preview/apply_grade_assignment` and
    `rpc_preview/apply_group_pay_change`. They are RPCs only; no screen collects a statement yet.
  - **`grid_corrections` is option (b):** one column per target (4 grid versions, assignment,
    group), exactly one set, a composite key on each, `target` generated. The target keys are
    DEFERRED on purpose (the guards undo by deleting the target).
  - **Assignments are unique per organization now** (they were cross-org blocking).
  - **Still unguarded:** `sessions`' own pay columns (items 166, 199).
  - **The author of a statement:** `correction_statement_author(statement_id)` (`202611170003`).
    It is BOUND to one statement, never a `row_history` search, behind the statements' read gate.
    Do not widen it; that would be the `org.audit.read` bypass it replaced.
- **Item 208, BUILT 2026-11-24 (`202611240001`) — DELETE and TRUNCATE on the 10 pay-input
  tables are guarded now.**
  - **How DELETE is judged:** the "before" is CAPTURED at the transaction's first delete per
    organization and compared at commit (P0W01). A guard that judges by undo can guard only
    reversible operations.
  - **TRUNCATE:** refused unconditionally (P0W03).
  - **Test:** `db/tests/pay_input_delete_guard.sql`, 18 points.
  - **Still unguarded:** the deliberate bypasses. They are in "Running things" below, not only
    here.
  - **Before guarding anything, ask:** ALL verbs, ALL mechanisms, ALL writers.
- **Item 209, BUILT 2026-11-26 (`202611260001`) — DELETE of a confirmed or approved session is
  refused (P0W04); TRUNCATE of `sessions` is refused unconditionally.** No sanctioned path: a
  session not to be paid is CANCELLED.
  - **Direct refusal, not capture:** measured, deleting all 176 unconfirmed sessions moved no
    confirmed pay.
  - **Same-transaction clear-then-delete** is refused too, read from `row_history`.
  - **History:** 41 confirmed sessions were ever deleted, all in Test Org B (verification
    cleanups); 0 in wow-lab.
  - **Still open:** clearing in one transaction and deleting in a later one (item 199).
- **Item 210 — which conventions (§17–§27) leave something that runs. Two candidates BUILT
  2026-11-27.**
  - **§27, in the suite:** `scripts/test_controls_check.ts`. A block asserting a refusal needs a
    control row, a `§27 control: point N`, or a visible `§27 control: none -- <reason>`.
    - **Baseline:** 42 blocks in 19 files written before §27, exact.
    - **Its own test:** `scripts/test_test_controls_check.ts`.
  - **§19, BUILT 2026-11-27 (`202611270001`), `db/tests/actor_pinned_to_caller.sql`:** the 10
    `*_by` columns that app users could write with ANYONE's id are pinned on INSERT.
    `file_refs.uploaded_by` is immutable, and `trainer_home_cities.set_by` is pinned on UPDATE.
    - **The rule, now in §19:** a row that records an ACT gets an immutable `*_by`, and a new
      act is a new row. A row recording a current STATE gets "set last by".
    - **`user_org_roles`, BUILT (`202611270002`):** immutable for app users, with the UPDATE
      grant revoked. A role change is DELETE plus a new row.
    - **Role assignment, BUILT 2026-12-03 (`202612030001`):** `app.rpc_set_member_roles`, a
      DEFINER function with its own gate, called with the caller's session. DELETE, INSERT and
      `audit_log` run in one transaction, and the actor is the verified JWT subject.
      - **Service-role is left only for creating the account in `inviteUser`,** and for
        resend, disable and enable, which are not role writes.
      - **Test:** `db/tests/member_roles_rpc.sql`.
      - **The ONLY write path since 2026-12-03 (`202612030002`):** `authenticated` holds SELECT
        on `user_org_roles` and nothing else. Measured first: no app code ever used the direct
        INSERT; three test blocks did and were reworked.
      - **The correction:** the author WAS recorded, in `audit_log` by the app. The real defect
        was atomicity.
    - **§23 has two species of NULL now.** A NULL with no reason beside the write is a defect,
      never §23.
  - **The suite, BUILT 2026-12-03:**
    - every block has a hard timeout (default 180 s; a timeout is a failure);
    - CLI errors raised before any SQL are retried, and if the block still did not run it is
      `DID NOT RUN (infrastructure)`;
    - the final line then says INCOMPLETE, never PASSED (exit 3).
    - The rules are in `scripts/rls_suite_block.ts`, and their test, which starts with a
      SABOTAGE, is `scripts/test_rls_suite_block.ts`.
    - **If the 2026-11-27 hanging window recurs:** run the suite once from another network
      before diagnosing anything (item 210).
  - **Documentation, recognised as such:** §17, §17b and §21. §17's stale example is entry 1 of
    the re-reading log at the end of `DATABASE_CONVENTIONS.md`.
- **Item 212, DECIDED 2026-12-03 (Mihai) — trainers do not come into the application until the
  trials are over.** Read it before anything that involves a trainer using the app.
  - **The 30 October "rămâne în app" decision on trainer pay is PAUSED,** not withdrawn. The
    pontaj is the real record while trainers do not confirm.
  - **Items 211 and 164 are postponed until after the trials.** Item 199 stays to be fixed:
    correct before anyone comes in.
  - **Cătălina's 10 confirmations of 12.11 are real production data,** never trial data. Their
    session ids are listed in the item; no cleanup touches them.
  - **Nothing enforces it:** the accounts stay enabled.
  - **"The trials" DEFINED 2026-12-07 (Mihai):** we verify, with a trainer account, on the phone.
    The instrument is `docs/TRAINER_WALKTHROUGH_2026-12.md`, with Test Org B data from
    `scripts/setup_trainer_walkthrough_data_test_org_b.ts`. **Its limit, never to be reworded as
    covered:** it finds defects, but does not answer "does a trainer use the screen". The only
    evidence for that is Cătălina's evening of 12 November.
  - **The empty state is the default, measured 2026-12-10:** on each of 51 days, 10 of 12 real
    trainers would have opened an empty `/my-work` (9 in state (a), Teodora in (b)). **Both
    empty-state sentences are FALSE for people who teach** (item 212: Andrada, Raluca, Sonia, and
    Teodora); condition 4 of the readiness decision fails. Rule: §21, "the same family, on text".
    **Fix order (Mihai, 2026-12-10), nothing before the walkthrough:** `/payroll`'s two ("No
    workshops in {{month}}", "{{n}} workshops this month") first, verified RENDERED before
    touching. Then `/my-work`'s two. State (b) is closed: one person in it (Teodora), and its
    sentence is false for her. The cause
    is coverage, not weekly cadence: "Ce urmează" has no date window. Not fixed: walkthrough first.
  - **2026-12-29 (Mihai): the walkthrough is NO LONGER a precondition.** Every fixed text is
    verified RENDERED at 390px instead. All 12 §21 texts (+1 found) are fixed, and so are state
    (b)'s two holes and the five interface defects. Item 212 has the old → new pairs and the list
    of what was NOT rendered.
  - **The walkthrough has two halves, and only the trainer half exists (Mihai, 2026-12-21).** The
    FINANCE half (`/payroll`) is NOT BUILT, by decision, until the trainer walkthrough is done.
    - **What it has to cover:** the two false sentences, approval (0 ever in wow-lab), item 195's
      correction path (`grid_corrections`: 0 rows anywhere), and a month close that writes an
      approved-amount snapshot (never run).
    - **Its shape:** the same as the trainer half, with the same note: on test accounts the two
      sentences can be true.
  - **Cătălina on 06.09 (item 164):** `/my-work` did not exist, she was not yet a Trainer (from
    16.10), and wow-lab had 0 sessions. The "saw state (b) and gave up" hypothesis FELL. That she
    did not open the app from 06.09 to 12.11 is measured (refresh-token chain). Why not from 20.10
    on stays open.
- **Item 213, NOT FIXED — `resendInvitation`/`disableAccess`/`enableAccess` on service-role.**
  Author asserted by code, not atomic, audit error unchecked.
  - **REPRODUCED 2026-12-03 through the deployed app** (`scripts/verify_member_target_check_through_app.ts`):
    Test Org B's owner banned a wow-lab-only test account, account-wide ("User is banned"),
    with a control on his own member. Restored the same way. The trace is only in Test Org B's
    `audit_log`. Nothing checks that the TARGET is a member of `orgId`.
  - **The fix is a separate decision of Mihai's.** Do not build it unasked.
  - **`public.users` has no `row_history` trigger** (0 rows ever). A status change leaves no
    history row at all.
- **Item 214, BUILT 2026-12-03 — the suite now FAILS on an assertion it does not read.** The CLI
  returns only the last result set that HAS ROWS. `scripts/rls_suite_unread.ts` runs every
  row-returning statement as the last of a truncated block and fails on an unread assertion, or
  on one that returns nothing. It found 19 (+1 false positive, fixed in the rule), and all 8
  blocks were rewritten.
  - **Write every assertion of a new block in its LAST statement** (`union all`, or a temp table
    the last statement reads).
- **Item 211, MEASURED 2026-11-27 — a reminder to trainers. Nothing built. POSTPONED (item 212).**
  - **What a message would contain:** Cătălina 8 (from 16.11), Lorina 12 (from 14.10, the item 152
    pair), Teodora 0 (and no future sessions).
  - **12.11 was NOT an email:** Cătălina used a session from 06.09. Every email we know of was
    awaited, and there are no open data.
  - **The app sends nothing but Auth mail,** so the first reminder is an infrastructure decision
    (sender, schedule, send log).
  - **DECIDED: no infrastructure.** Mihai writes to Lorina on WhatsApp first. Measure 48 hours
    after he gives the time: did she sign in, how many of her 12 did she confirm, and the 14.10
    pair (item 152).
- **Item 184, measured again 2026-11-26: since Cătălina's evening of 12.11 (ten confirmations),
  ZERO writes by any real person.**
  - Lorina and Teodora: never.
  - 12 workshops became past between 14.11 and 25.11: 0 confirmed (Cătălina 8, Lorina 4).
  - The grade rule, induced: by session date, the latest `effective_from` on or before it.
- **Item 197, 2026-11-16 — the progression rule cannot be derived from the timesheet.**
  - **Why:** the same step happens at 10 to 109 hours, and levels go DOWN, which no hours rule can
    produce. Item 149's "crossed hours threshold" is withdrawn.
  - **Behind / absent:** Teodora (3, timesheet 4 from 20.10) and Alexandra (2, timesheet 3) are
    behind. Andreea Cruglic and Diana Cocea have no account.
  - **Grade 7 is deliberately outside 1–6:** lesson-plan pay has had its own grid since
    `202609020002`; item 145 corrected.
  - **Item 193 precondition:** Teodora's grade is settled before ARC sessions are built (question
    10 to Anca).
- **§24 instrument addendum (2026-11-14):** presence is measured by what a person WROTE
  (`row_history` actor), never by `last_sign_in_at` or other session metadata. A pre-push gate
  asks "has anyone written anything in the last N hours".
- **`docs/DATABASE_CONVENTIONS.md` gained §24, §25 and §26 this same day, all extracted from item
  186/187 as general method, not as one-off fixes:** §24 — prove reproducibility by inducing the
  real mutation, never by reasoning about the schema alone, **rewritten same day in its strong
  form** ("a claim about money is produced by calling the production function... never by
  reconstructing the answer from reading the code") after its own author violated the weak version
  within hours of writing it; carries the counter-reciprocal (proving it under ONE mutation proves
  it only for that mutation) and the recurring-pattern addendum (item 189) naming both occurrences.
  §25 — a capability gate is verified by walking the real, named account through every gate, never
  by checking that each gate's written list mentions the right capability. §26 — **re-founded
  2026-11-12 (item 194)**: the protected object is the pay a confirmed session resolves to, not the
  row; as first written: a row something has relied on is never edited; a correction is a new row pointing at the one it replaces — the
  general form behind `contracts.amends_contract_id`, `trainer_grade_versions.corrects_version_id`,
  and now `duration_multiplier_versions.corrects_version_id` too (item 188).

If the above list looks stale (dates have passed, an item below has clearly moved), trust
`docs/OPEN_ITEMS.md` over this file and update this list to match.

## Running things

- `npm run dev` / `npm run build` — standard Next.js.
- `npx supabase db push --linked` — apply pending migrations to the linked remote project (there
  is no local Docker stack in this environment; `supabase db push` talks to the real database).
  Always check `npx supabase migration list --linked` for pending migrations before and after.
- **The pay guards stop a MISTAKE, not a deliberate act. Read this before trusting "the guard
  refuses any write, by any writer, migrations included".**
  - **What they cover:** the triggers of items 194, 196, 208 and 209. They refuse INSERT, UPDATE,
    DELETE and TRUNCATE on the pay inputs and on confirmed sessions, by any writer that leaves
    triggers on.
  - **Every one of them is switched off by:**
    - `SET session_replication_role = replica`. **Measured 2026-11-24: the migration role is
      allowed to set it, and it silences EVERY trigger, foreign keys included.**
    - `ALTER TABLE ... DISABLE TRIGGER` / `DROP TRIGGER`, by the table's owner.
    - setting `app.grid_guard_undoing = on` by hand, the flag the guards' own undo uses.
  - **Never use any of these in a migration to get past a refusal.** The refusal is the answer:
    a correction is a new version (§26), and a session not to be paid is cancelled.
  - **If one is ever truly needed,** the migration says so in its header, with the reason, like
    any other §23-style deliberate act.
- **The suite also fails on UNREAD assertions** (`scripts/rls_suite_unread.ts`, item 214). A live
  self-check runs first. Probes that returned rows are cached by their exact SQL in
  `scripts/rls_suite_unread_cache.json`, which is committed; `RLS_SUITE_UNREAD_FULL=1` ignores it.
  Its test: `npx tsx scripts/test_rls_suite_unread.ts`.
- **The suite also enforces §27** (`scripts/test_controls_check.ts`, item 210). A new test block
  that asserts a refusal must carry a control row, or declare `-- §27 control: point N` or
  `-- §27 control: none -- <reason>` in its header comment. Fixing an old one means lowering
  that file's number in `BASELINE`.
- **Suite exit codes:**
  - 0 passed;
  - 1 failed (an assertion, an error or a TIMEOUT);
  - 2 refused by the lock;
  - 3 INCOMPLETE: some block DID NOT RUN, because the CLI failed before any SQL even after
    retries.
  **3 is not a pass:** rerun, and say that you did. `RLS_SUITE_BLOCK_TIMEOUT_S`,
  `RLS_SUITE_INFRA_ATTEMPTS` and `RLS_SUITE_INFRA_BACKOFF_S` tune it.
- `npx tsx scripts/run_rls_suite.ts` — the full RLS + business-logic test suite
  (`db/tests/*.sql`). Run after any migration touching `CREATE POLICY`/`ALTER POLICY`/
  `DROP POLICY`, or any migration renaming/dropping a column a policy or test reads. Takes several
  minutes; run in the background and poll rather than blocking on it. Never two at once: a second
  concurrent run exits 2 immediately (`scripts/rls_suite_lock.ts`; its test is
  `npx tsx scripts/test_rls_suite_lock.ts`) because concurrent runs make RLS blocks fail to connect.
- `npx tsx scripts/check_open_items_register.ts` — validates `docs/OPEN_ITEMS.md`'s own internal
  cross-references (an "item N above/below" pointing the wrong direction fails CI-style). Run
  after editing the register.

## Before ending a session

- `git status` clean (nothing uncommitted, nothing unpushed).
- `npx supabase migration list --linked` shows no pending migrations.
- The RLS suite is green.
- `docs/OPEN_ITEMS.md` reflects what is actually in flight, not just what was decided — a decision
  recorded without the week's real state (who's waiting on whom, what hasn't happened yet) is a
  session leaving its successor to ask "where was I."
