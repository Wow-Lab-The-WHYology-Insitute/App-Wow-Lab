# Trainer walkthrough — the verification that ends the trials (item 212)

Written 2026-12-07 for Mihai's own phone walkthrough. "Probele" are this: **we** verify, **with a
trainer account**, **on the phone** (item 212). This document is the instrument: every step says
what to do, on which screen, and what must be true afterwards. The expected values were MEASURED on
the deployed app (https://app.wowlab.ro) on 2026-12-07 unless a step says "from code". Compare
against them. Do not estimate.
- **First measured on `d8cf971`.**
- **Re-measured on `abef313`,** after the push Mihai authorized before the walkthrough. Every
  value is identical except step 9's `/admin/users` text, which that push fixed.
- **No finding below has been fixed since, on purpose** (Mihai, 2026-12-07): the walkthrough
  checks the version this document describes.

**Phone version:** a worksheet page with the same steps, a checkbox and a notes field per step,
saved in the page's own store: https://claude.ai/artifact/FxaeqpMxbg5n91QuAUy6Ad (private to
Mihai). This file stays the reference. If the two ever disagree, this file is right and the page
is fixed.

**What this walkthrough cannot answer:** whether a trainer uses the screen. It finds defects. The
only evidence that a trainer uses the screen is Cătălina's evening of 12 November (10
confirmations, item 184). Nothing here adds to it.

---

## Before you start

**Account:** `maxdigitalro+trainerwalk@gmail.com`
- Role: **Trainer** only, member of **WOW LAB Test Org B** only (measured 2026-12-07). Grade 3.
- The email arrives in the `maxdigitalro@gmail.com` inbox (Gmail plus-addressing). It is a
  separate account from `maxdigitalro@gmail.com` itself, which is a wow-lab Owner (item 181). Do
  NOT sign in with that one for this walkthrough.

**For step 10 (the two empty states):**
- **10a, "nothing, ever":** `maxdigitalro+trainerb5@gmail.com`. Trainer, Test Org B, grade 5, zero
  workshops.
- **10b, "all confirmed, nothing ahead":** `maxdigitalro+trainerb3@gmail.com`. Trainer, Test Org B,
  grade 3, two past workshops, both confirmed, nothing ahead.
- Both accounts' `public.users.status` reads `invited`. My own sign-ins with both succeeded on
  2026-12-07, so that status does not block sign-in.

**How to sign in:** the app is magic-link only. Open https://app.wowlab.ro/login on the phone,
type the address, tap the button, open the link from the email. Supabase allows one link per
address roughly every 60 seconds; if the second request seems to do nothing, wait a minute.

**The browser matters.** The session and the language choice live in the browser the link opens
in. If Gmail opens the link in its own in-app browser, steps 2–10 happen there. Stay in the same
browser for the whole walkthrough, or the language step (8) will measure a different browser.

**Organization: Test Org B, not wow-lab.** Nothing in this walkthrough reads or writes wow-lab.
Cătălina's 10 confirmations of 12.11 (item 212, point 4) are not reachable from this account.

**Data in Test Org B for this account** (all on the group "doctor" at client MAX, the account as
principal trainer):

| date | status | confirmation | origin |
|---|---|---|---|
| 20.10.2026 | planned | confirmed (29.10) | existed before |
| 28.10.2026 | planned | confirmed (29.10) | existed before |
| 10.11.2026 | planned | **not** confirmed | existed before |
| 24.11.2026 | **cancelled** | not confirmed | **created 2026-12-07** — `7bc0bcd9-1af4-4d9e-be83-6046d8cfd4b0` |
| 01.12.2026 | planned, 60 min | not confirmed | **created 2026-12-07** — `e4c6d1e5-3aba-45a8-a93f-59e132d8ded0` |
| 19.01.2027 | planned, 60 min | not confirmed | **created 2026-12-07** — `52532f57-dfcc-44b9-a868-5ee795331920` |

- **Created by** `scripts/setup_trainer_walkthrough_data_test_org_b.ts`, as Test Org B's
  Organization Owner (`test+user-b@wowlab.dev`), through the same RLS path as the app.
  - The 24.11 workshop was created planned, then cancelled through `app.rpc_cancel_session`
    (category "școala a anulat, anunțat"). App users cannot write the cancellation columns.
  - Its `cancelled_by` and the `row_history` actor are that owner, not a NULL.
  - wow-lab's session count was asserted unchanged (220).
- **For 10b,** on the OTHER group ("green_energy", MAX), so steps 1–9 do not move. Written by
  `scripts/setup_trainer_all_confirmed_state_test_org_b.ts`:

  | date | status | confirmation | session id |
  |---|---|---|---|
  | 03.11.2026 | planned, 60 min | confirmed | `2339a154-483f-46c0-bc9c-e2555c31eb6a` |
  | 17.11.2026 | planned, 60 min | confirmed | `e408d26b-d6cd-484c-8f38-62efe8b5fdce` |

  - The sessions were inserted by the Test Org B owner, through RLS.
  - They were confirmed through `rpc_confirm_session_attendance` under **b3's own session**, so
    `row_history` names b3. **The script made those confirmations, not a person's tap.** They are
    labelled here so that no one reads them later as a human act.
- **Test Org B's payroll:** only September 2026 is closed. October, November and December are
  open, so every confirmation below is allowed by the month.

**When these numbers are valid:** from 2026-12-07 through 2026-12-31. On 1 January:
- the month name in the banner changes;
- "confirmed this month" and "hours this month" reset;
- 01.12 stops being "this month".

**Language:** the page is server-rendered in English and switches to Romanian in the browser
(saved choice first, then the phone's language). The Romanian texts below are the app's own
dictionary values (`app/(app)/my-work/i18n.ts`, `app/(app)/groups/i18n.ts`). The counts were
measured on the deployed pages.

**Dates on the phone** are formatted by the phone's browser. My machine formats them as
`mar., 10 nov.` on "Munca mea" and `10 nov. 2026` on the group page. A different browser may
differ by a dot or comma, and that is not a defect.

**Mihai's list, mapped to the steps below:**
- the order here is the order a person actually walks;
- the group page (his point 7) comes third because confirming happens on it.

| his point | step here |
|---|---|
| 1 first meeting | 1 |
| 2 `/my-work` | 2 |
| 7 group page | 3 |
| 3 confirm | 4 |
| 4 Retrage | 5 |
| 5 cancelled | 6 |
| 6 future | 7 |
| 8 language | 8 |
| 9 refusal | 9 |
| 10 empty state | 10 |

---

## Step 1 — The first meeting: from signed out to the first screen

**Do:**
1. On the phone, in a browser where you are not signed in, open https://app.wowlab.ro/my-work.
2. Type `maxdigitalro+trainerwalk@gmail.com` and tap the button.
3. Open the email and tap its button.

**Screen:** `/login`, then the email, then the first page after the link.

**Must be true:**
- Opening `/my-work` signed out lands on `/login` (measured: 307 to `/login?next=%2Fmy-work`).
- `/login` in Romanian:
  - says "Doar pe bază de invitație. Introdu adresa de email pentru un link de conectare.";
  - the button reads "Trimite link de conectare";
  - there is an EN/RO switcher on this page too.
- After the tap: "Verifică-ți emailul pentru linkul de conectare."
- The email, from code (`supabase/templates/magic_link.html`, `config.toml`), not received by me:
  - sender "WOW LAB";
  - subject **"Your sign-in link"**;
  - body "Click the button below to sign in to WOW LAB OS. This link can only be used once and
    expires in 24 hours.";
  - button **"Sign in"**.
  - **The email is English only.** A Romanian trainer's first contact with the app is in English.
    This is a finding, not fixed.
- After the link: you land on **"Munca mea"** (`/my-work`), not on "Profil". From code: an
  account whose capabilities are only `mywork.*`-shaped lands on `/my-work`.
- Navigation menu: exactly two entries, **"Profil"** and **"Munca mea"** (measured).

---

## Step 2 — "Munca mea": the banner against the list

**Do:** read the page top to bottom. Do not tap anything yet.

**Screen:** `/my-work`.

**Correction to the premise:** `/my-work` has **no four buckets**. It has:
- a banner;
- three figures;
- "Ce urmează";
- the grade.

The four buckets are on the group page (step 3).

**Must be true (measured, deployed):**
- Title "Munca mea". Subtitle "Atelierele, grupele și gradul tău. Ale nimănui altcuiva."
- **Banner, exact text:** "3 dintre atelierele tale nu sunt confirmate. decembrie 2026 este încă
  deschisă — confirmă-le și plata pentru ele rămâne."
  - (The month name starts the second sentence in lower case. A typographic finding, not fixed.)
- Three figures:
  - "Ateliere confirmate luna aceasta": **0**
  - "Grupe în anul școlar curent": **1**
  - "Ore la clasă luna aceasta": **1 h**, with the caveat "Ateliere deja ținute luna aceasta — nu
    este plata ta. Plata socotește un atelier de două ore ca 1,5×, iar gradul îl numără ca un
    singur atelier."
- "Ce urmează": **3 rows, exactly**:

  | date | where | label |
  |---|---|---|
  | mar., 10 nov. | MAX · doctor | De confirmat |
  | mar., 1 dec. | MAX · doctor | De confirmat |
  | mar., 19 ian. | MAX · doctor | Încă nu |

  - with the hint "Deschide un atelier pentru a confirma că l-ai ținut."
  - The row shows the module's internal code "doctor". The group page calls it "I Wanna Be a
    Doctor". This is a finding, not fixed.
- "Gradul tău": "Enthusiastic Mid 1", "Gradul 3".

**The check this step exists for:**
- The banner says **3**. The list shows **2** "De confirmat".
- The difference is the **cancelled 24.11** workshop. The banner counts it; the list hides it; and
  nothing on this screen names it.
- **This is item 184's defect, present on the deployed app.** If the banner and the list ever
  agree here without a deploy in between, something changed that this document does not know
  about. Stop and ask.

---

## Step 3 — The group page, opened from a row

**Do:** tap the **10 nov.** row in "Ce urmează".

**Screen:** `/groups/c4e3ba3d-c634-4414-b65d-0edc4ff41c91`.

**Must be true (measured, deployed):**
- Header: "MAX · I Wanna Be a Doctor". Workshops heading: **"Ateliere (6)"**.
- Buckets, in this order (an empty bucket is not shown, so there is no "Azi"):
  - **"De confirmat (2)"**, with the hint "Deja ținute, neconfirmate — plata urmează
    confirmarea." Its two cards, each with the button **"Am ținut acest atelier"**:
    - 10 nov. 2026
    - 1 dec. 2026
  - **"Următoarele (1)"**: 19 ian. 2027, with **no button**, only the text "Încă nu — poți
    confirma în ziua atelierului."
  - **"Anterioare (3)"**, collapsed, with the link "Arată 3 ateliere anterioare".
- The "Experimente și validare" section lists **all 6** workshops, the cancelled 24.11 included,
  each with "Alege experimentul".
  - Choosing an experiment for a workshop that was cancelled is a finding, not fixed.
- "← Grupe" leads to "Grupele tale", with 1 group (measured).

---

## Step 4 — Confirm a past workshop

**Do:**
1. On the group page, under "De confirmat", tap **"Am ținut acest atelier"** on the **1 dec.
   2026** card.
2. Then open "Munca mea" again from the menu.

**Screen:** the group page, then `/my-work`.

**Must be true:**
- The database accepts it. Measured 2026-12-07: the same RPC, the same account, the same workshop
  returned `ok`, and I withdrew it at once.
- On the group page, from code (the action revalidates the page; no reload should be needed):
  - "De confirmat (1)", with only 10 nov. 2026 left;
  - "Următoarele (1)";
  - "Anterioare (4)": 1 dec. has moved there;
  - "Ateliere (6)" is unchanged.
  - Expand "Anterioare": the 1 dec. card reads **"Confirmat"** and has the button **"Retrage"**.
- On "Munca mea", from code:
  - banner: "**2** dintre atelierele tale nu sunt confirmate. decembrie 2026 este încă deschisă —
    …";
  - "Ateliere confirmate luna aceasta": **1**;
  - "Ore la clasă luna aceasta": **1 h**, unchanged. It counts workshops held, not confirmed.
  - "Ce urmează": **2 rows**, "mar., 10 nov. — De confirmat" and "mar., 19 ian. — Încă nu".
    - The 1 dec. row **disappears**; it does not turn into "Confirmat". The list shows debt first,
      and a confirmed past workshop is not debt.

---

## Step 5 — "Retrage", immediately after

**Do:**
1. On the group page, expand "Anterioare" and tap **"Retrage"** on the **1 dec. 2026** card.
2. Open "Munca mea" again.

**Must be true:**
- The database accepts it (measured: `ok`).
- Everything is back to the state of steps 2 and 3:
  - group page: "De confirmat (2)", "Următoarele (1)", "Anterioare (3)";
  - banner: **3**;
  - "Ateliere confirmate luna aceasta": **0**;
  - "Ce urmează": the same 3 rows.
- **Do NOT tap "Retrage" on 20.10 or 28.10.** They are confirmed by an earlier test (29.10), and
  every number in this document assumes they stay confirmed.

---

## Step 6 — The Confirm button on a CANCELLED workshop (item 199)

**Do:**
1. On the group page, expand "Anterioare".
2. Find the **24 nov. 2026** card and read it.
3. Tap **"Am ținut acest atelier"** on it.
4. Open "Munca mea".
5. Come back and tap **"Retrage"** on it.

**Must be true — what a correct app would show:** no confirm button on a cancelled workshop.

**What the deployed app shows (the defect):**
- The 24 nov. 2026 card reads **"Anulată"** and carries the button **"Am ținut acest atelier"**.
  - From code: the settled bucket treats every cancelled workshop as "nothing to confirm" for the
    bucket, but the button on the card does not look at the status.
- **The database accepts the tap.** Measured 2026-12-07, the walkthrough account's own session:
  - `rpc_confirm_session_attendance` returned `ok`;
  - afterwards the row was `status = cancelled` with a confirmation time set;
  - it was withdrawn at once, and the end state is cancelled and not confirmed.
- After the tap, from code:
  - the card stays in "Anterioare" and reads "Confirmat", with "Retrage";
  - the bucket counts do not change;
  - **on "Munca mea" the banner drops from 3 to 2.** November is open, and the banner counts
    every past unconfirmed workshop, cancelled or not. Confirming a workshop that did not happen
    is the one way to make the banner match the list.
- After "Retrage": banner back to **3**.

**Not fixed.** Both halves are item 184's open defects, and the button is item 199's family. They
are to be fixed before anyone comes in (item 212, point 3).

---

## Step 7 — Try to confirm a FUTURE workshop

**Do:** on the group page, under "Următoarele", look at the **19 ian. 2027** card and try to
confirm it.

**Must be true (measured, deployed):**
- **There is no button to tap.** The card shows only "Încă nu — poți confirma în ziua
  atelierului." The screen refuses by not offering the action.
- The database refuses as well, independently of the screen. Measured 2026-12-07 with the
  walkthrough account's own session:
  - **control:** confirming 01.12 returned `ok`, and withdrawing it returned `ok`;
  - **probe:** confirming 19.01.2027 returned **`future_session`**;
  - afterwards both were unconfirmed.
- The Romanian message for that refusal exists ("Atelierul nu a avut loc încă. Îl poți confirma
  în ziua respectivă."). **No screen a trainer can reach can show it,** because there is no button
  to produce it. You cannot see it on the phone, and that is expected.

---

## Step 8 — The language switcher (item 165)

**Do:**
1. Find the EN/RO switcher at the top right, next to "Ieșire". It is in the header on every
   screen, phone width included.
2. Tap **EN**. Then tap **RO**.
3. Open "Profil", then "Munca mea", then the group page.
4. Close the browser tab, open https://app.wowlab.ro again in the same browser, and look at the
   language.

**Must be true:**
- The switcher is visible on `/my-work` and on the group page without opening any menu. From code:
  it is in the header, not in the sliding menu.
- The language changes on tap, with no reload.
- The choice survives navigation and a closed tab in the same browser. It is saved in the browser
  (localStorage), not on the account. **Another browser or another phone starts from the phone's
  language.** From code; this is the design, not a defect.
- In EN, the banner of step 2 reads "3 of your workshops aren't confirmed yet. December 2026 is
  still open — …" (measured).

---

## Step 9 — A refusal message: Romanian, and without technical keys

A trainer has only one way to meet a refusal: typing an address they are not allowed to open.
Every in-flow refusal is unreachable for this account:
- the future-date refusal, step 7;
- the closed-month refusal: the account has no workshop in September, the only closed month.

**Do:** with the language on RO, type these addresses:
1. https://app.wowlab.ro/admin/users
2. https://app.wowlab.ro/payroll

**Must be true:** a refusal in Romanian, with no capability key in it.

**What the deployed app shows (measured):**
- Heading "Acces interzis" on both.
- `/admin/users`: **"Nu ai dreptul să administrezi membrii în nicio organizație."** PASSES.
  - Measured on `abef313`, in English: "You don't have the right to manage members in any
    organization."
  - The Romanian text is the dictionary's.
  - On `d8cf971` it showed the key `org.members.manage`.
- `/payroll`: **"Nu deții finance.operations.* în nicio organizație."** FAILS.
  - Measured on `abef313`, in English: "You don't have finance.operations.* in any organization."
  - It was not part of the 3 December fix, which asked for the member-management text only.
  - Not fixed: left as found until after the walkthrough (Mihai, 2026-12-07).

---

## Step 10 — The two empty states

There are two empty states, not one:
- **(a) "nothing, ever":** a new account with no workshop at all.
- **(b) "all confirmed, nothing ahead":** Teodora's real screen today. **Every trainer reaches it
  between two modules**, not once in a lifetime; Cătălina will see it within a month. Nobody had
  looked at it before 2026-12-07.

### 10a — "nothing, ever"

**Do:**
1. Tap "Ieșire".
2. Sign in as `maxdigitalro+trainerb5@gmail.com`, the same way as in step 1.

**Screen:** `/my-work`.

**Must be true (measured, deployed):**
- Title "Munca mea", and the subtitle.
- **No banner, no three figures, no "Ce urmează".**
- One sentence: "Nu ai încă niciun atelier alocat. Când Operațiunile te programează la un
  atelier, va apărea aici."
- "Gradul tău": "Magic Senior 1", "Gradul 5".
**What this step CANNOT show (added 2026-12-10, item 212):**
- On these test accounts, both empty-state sentences are TRUE: b5 has nothing, and b3's two
  workshops are all it has.
- For real people they are FALSE:
  - "Nu ai încă niciun atelier alocat" is shown to Andrada, Raluca and Sonia, who taught in the
    window.
  - "Toate atelierele pe care le-ai livrat sunt confirmate" is shown to Teodora, who has 8
    workshops in the window that the app does not hold.
- That is condition 4 failing. **The walkthrough passing 10a/10b on test accounts does not clear
  it.** Rule: `DATABASE_CONVENTIONS.md` §21, "the same family, on text".

### 10b — "all confirmed, nothing ahead"

**Do:**
1. Tap "Ieșire".
2. Sign in as `maxdigitalro+trainerb3@gmail.com`.
3. Read the page. Then look for any way, from this screen, to reach the two workshops you taught.

**Screen:** `/my-work`.

**Must be true (measured, deployed, `abef313`):**
- Title "Munca mea", and the subtitle.
- A quiet line, not a banner: **"Toate atelierele pe care le-ai livrat sunt confirmate."**
- **The three figures ARE shown** (unlike 10a):
  - "Ateliere confirmate luna aceasta": **0**. Its two workshops are in November.
  - "Grupe în anul școlar curent": **1**
  - "Ore la clasă luna aceasta": **0 h**, with the caveat.
- **No "Ce urmează" section at all.**
- "Gradul tău": "Enthusiastic Mid 1", "Gradul 3".

**What this state shows that 10a does not, findings, not fixed:**
- **Nothing on the screen is a link.**
  - In 10a there is nothing to reach.
  - Here there are two taught workshops and a group, and the screen leads to none of them.
  - The menu has "Profil" and "Munca mea" only (step 1).
  - `/groups` exists and works: measured, "Grupele tale", 1 group. But it is reachable only by
    typing the address.
- **No sentence says that nothing is scheduled.**
  - The section disappears. A trainer cannot tell "nothing is planned" from "the page did not
    load that part".

**Why 10b exists (Mihai, 2026-12-07):**
- 10a is a trainer's first day.
- 10b is every gap between two modules.
- Teodora is in 10b today. Measured 2026-12-07, wow-lab data, read only:
  - 6 workshops, all her own principal slots, all 09.09–23.09.2026, all confirmed by an import
    (item 184);
  - none ahead.
- Item 211's "Teodora 0" counted reminders, not workshops.
- My first count of her workshops said 12. That was my own join, doubling her rows through her two
  roles, and it was corrected before being written.
- Her real screen was NOT rendered. I did not sign in as her. b3 is the same state on a test
  account. It differs in two harmless ways: November instead of a closed September, and 1 group
  instead of 2.

---

## After the walkthrough

- **The end state must equal the start state** (the data tables above):
  - 24.11 is cancelled and unconfirmed;
  - 01.12 and 19.01 are unconfirmed;
  - 20.10 and 28.10 are confirmed;
  - b3's 03.11 and 17.11 are confirmed. If a step was abandoned
  halfway, check this before the next walkthrough.
- **Re-measuring the deployed values:**
  `npx tsx --env-file=.env.local scripts/measure_trainer_walkthrough_screens.ts`. With `--guard`
  it re-runs the RPC probes of steps 4, 6 and 7, with their control, and leaves the state as it
  found it.
- **Findings this walkthrough already knows about, none of them fixed:**
  - the magic-link email is English only (step 1);
  - the banner counts the cancelled workshop (step 2, item 184);
  - "Ce urmează" shows the module code (step 2);
  - a cancelled workshop gets "Alege experimentul" (step 3);
  - the Confirm button on a cancelled workshop, which the database accepts (step 6, items
    184/199);
  - `/payroll`'s refusal shows a technical key (step 9).
  - in state 10b, nothing on `/my-work` leads anywhere, and no sentence says that nothing is
    scheduled (step 10b).
