import type { Dictionary } from "@/lib/i18n";

// app/(app)/payroll -- the only screen in this app for closing a month
// (payroll_periods, 202609150001). Gated on finance.operations.*, the
// capability that identifies "the person who closes payroll" -- see that
// migration's own comment for why not contracts.*, which Anka and Laura
// also happen to hold, coincidentally, for an unrelated reason.
export const payrollDict: Dictionary = {
  page_title: { en: "Payroll", ro: "Salarizare" },
  month_label: { en: "Month", ro: "Lună" },
  // The month lives in ?month=YYYY-MM since 202610160001, so changing it is
  // a server round-trip. Said out loud, because the alternative is the
  // previous month's figures sitting there looking like the new month's.
  month_loading: { en: "Loading…", ro: "Se încarcă…" },
  close_section_heading: { en: "Close a month", ro: "Închide o lună" },
  close_month_button: { en: "Close {{month}}", ro: "Închide {{month}}" },
  confirm_prompt: {
    en: "Close {{month}}? Trainers will no longer be able to change attendance or confirmation for workshops in this month.",
    ro: "Închizi {{month}}? Trainerii nu vor mai putea modifica prezența sau confirmarea pentru atelierele din această lună.",
  },
  // Shown instead of confirm_prompt when at least one trainer slot this
  // month is unconfirmed -- states the pay consequence directly, not just
  // the write-access one, per the payroll walkthrough finding that the
  // generic prompt said nothing about what closing does to an unconfirmed
  // trainer's pay.
  confirm_prompt_with_unconfirmed: {
    en: "{{n}} trainer slots for {{month}} are not confirmed. Per policy, a trainer is not paid for a workshop they haven't confirmed — closing {{month}} locks that in, and also removes trainers' ability to confirm or change attendance.",
    ro: "{{n}} sloturi de trainer pentru {{month}} nu sunt confirmate. Conform politicii, un trainer nu este plătit pentru un atelier neconfirmat — închiderea lunii {{month}} blochează această situație și le ia trainerilor posibilitatea de a confirma sau modifica prezența.",
  },
  // Item 185/186: closing only ever snapshots APPROVED slots now, so an
  // unapproved-but-confirmed slot silently gets no snapshot row unless
  // this says so first.
  confirm_prompt_with_awaiting_approval: {
    en: "{{n}} more are confirmed but not yet approved — closing now will not include them in the snapshot either.",
    ro: "Încă {{n}} sunt confirmate dar neaprobate — închiderea acum nu le include nici pe ele în instantaneu.",
  },
  confirm_close_button: { en: "Yes, close it", ro: "Da, închide" },
  cancel: { en: "Cancel", ro: "Anulează" },
  already_closed_notice: { en: "{{month}} is already closed.", ro: "{{month}} este deja închisă." },
  // Item 187, point 1 (corrected 2026-11-09, Mihai's own wording): explains
  // the snapshot's 0,00 lei where it is seen, per entity — never a combined
  // figure, same discipline as sums_entity_awaiting_approval above. Live,
  // not the frozen snapshot: this is the number that is supposed to move
  // the moment someone approves through the real screen.
  already_closed_breakdown: {
    en: "{{entity}}: {{approved}} lei approved; {{awaiting}} lei confirmed, not yet approved ({{n}} slots)",
    ro: "{{entity}}: {{approved}} lei aprobați; {{awaiting}} lei confirmați, neaprobați ({{n}} sloturi)",
  },
  // Dead-zone cover for the close button: shown from the moment the close
  // action succeeds until the revalidated `periods` prop actually
  // contains it -- isPending ending is not that signal (it resolves a
  // microtask before Next applies the refreshed tree), so without this
  // the button would flash back to "Close {{month}}" for a real window
  // while the month might not be reliably closed yet from here.
  closing_month: { en: "Closing {{month}}…", ro: "Se închide {{month}}…" },
  already_closed_error: { en: "This month is already closed.", ro: "Această lună este deja închisă." },
  network_error: {
    en: "The change was not saved. Check your connection and try again.",
    ro: "Modificarea nu a fost salvată. Verifică conexiunea și încearcă din nou.",
  },
  history_heading: { en: "Closed months", ro: "Luni închise" },
  history_empty: { en: "No months closed yet.", ro: "Nicio lună închisă încă." },
  closed_by_prefix: { en: "Closed by ", ro: "Închisă de " },
  // app.rpc_cancel_session has no month-closed gate, deliberately: that gate
  // exists on confirmation because confirmation is a pay input, and
  // cancellation is not. But a cancellation inside a closed month changes
  // the CLIENT billing count for a month already invoiced, so the closed
  // month has to SAY it rather than merely allow it (item 139's own
  // condition, which shipped late -- item 155).
  //
  // The wording names the consequence, not the mechanism. "A workshop was
  // cancelled" would read as housekeeping; "fewer workshops are billable
  // than when this month closed" is the fact somebody has to act on, and it
  // points at the invoice rather than at the schedule.
  history_late_cancellations: {
    en: "{{n}} workshop(s) cancelled after this month closed — fewer are billable than when it was closed",
    ro: "{{n}} ateliere anulate după închiderea lunii — sunt mai puține de facturat decât la închidere",
  },

  // Pre-close summary. The two "nothing to flag" states (no sessions /
  // all confirmed) are plain text, deliberately not a colored box of any
  // kind -- a suppressed copy of the warning box would just become the
  // box people learn to click past. Only the has-unconfirmed state gets
  // the orange treatment, and it's the only one anyone needs to act on.
  //
  // §21 on text (DATABASE_CONVENTIONS.md; OPEN_ITEMS item 212, fixed
  // 2026-12-29). Both used to state the MONTH, not the application: "No
  // workshops in June 2026" is false -- the timesheet has 42 rows in June
  // 2026 (2026-11-04 export) and the app holds no session before 02.09.2026,
  // and this page accepts any month. "{{n}} workshops this month" gave the
  // app's count as the month's total. Both now say "in the app", so they stay
  // true whatever happened outside it. "Atelier", not Mihai's proposed
  // "sesiune": the screen's own word everywhere else is atelier.
  //
  // The count is a label with a colon, not "{{n}} ateliere": Romanian plurals
  // (1 / 2-19 / 20+ "de") make an inline count wrong at n=1 and n>=20 -- the
  // reason summary_sessions_count below already brackets its number.
  summary_no_sessions: {
    en: "No workshops recorded in the app for {{month}}.",
    ro: "Niciun atelier înregistrat în aplicație pentru {{month}}.",
  },
  summary_all_confirmed: {
    en: "Workshops in the app this month, not cancelled: {{n}}. All trainer slots ({{total}}) are confirmed.",
    ro: "Ateliere neanulate în aplicație luna aceasta: {{n}}. Toate sloturile de trainer ({{total}}) sunt confirmate.",
  },
  // Count in parentheses rather than in the sentence. Romanian has three
  // plural forms (1 / 2-19 / 20+ with "de"), so "{{n}} ateliere" was wrong at
  // n=1 ("1 ateliere") and at n>=20 ("20 ateliere", missing "de"). A label with
  // a bracketed count sidesteps all three without Intl.PluralRules, and it is
  // the pattern "Ateliere ({{count}})" already uses elsewhere. The sentences
  // that genuinely need the number inline are left for a later pass.
  // The same §21 defect as summary_all_confirmed, in the state with
  // unconfirmed slots: the app's count under a label naming the month.
  // Found while fixing the pair above (2026-12-29); not in the 2026-12-10
  // inventory.
  summary_sessions_count: {
    en: "Workshops in the app this month, not cancelled ({{n}})",
    ro: "Ateliere neanulate în aplicație luna aceasta ({{n}})",
  },
  // Item 199, Mihai 2026-12-31 (variant 1): a cancelled workshop leaves the
  // unconfirmed count, its total and the close prompt -- only what CAN be
  // confirmed is counted as not confirmed -- but it stays on the screen, on
  // its own line. Mixed categories are all named ("6 — 4 vacanță, 2 școala a
  // anulat"), because the first month with two kinds would otherwise hide
  // the difference that matters: one of them is paid.
  summary_cancelled: {
    en: "Cancelled this month: {{n}} — {{list}}",
    ro: "Anulate luna aceasta: {{n}} — {{list}}",
  },
  summary_cancelled_item: { en: "{{n}} {{category}}", ro: "{{n}} {{category}}" },
  summary_only_cancelled: {
    en: "No workshops in the app for {{month}} other than cancelled ones.",
    ro: "Niciun atelier neanulat în aplicație pentru {{month}}.",
  },
  // The five categories of 202610200003, named. The two school ones are
  // split on notice because notice decides pay.
  cancellation_vacanta: { en: "holiday", ro: "vacanță" },
  cancellation_scoala_a_anulat_anuntat: { en: "school cancelled, with notice", ro: "școala a anulat, cu anunț" },
  cancellation_scoala_a_anulat_neanuntat: { en: "school cancelled, no notice", ro: "școala a anulat, fără anunț" },
  cancellation_trainer_indisponibil: { en: "trainer unavailable", ro: "trainer indisponibil" },
  cancellation_alt_motiv: { en: "other reason", ro: "alt motiv" },
  sums_row_cancelled: { en: "cancelled · {{category}}", ro: "anulat · {{category}}" },
  summary_unconfirmed_heading: {
    en: "{{n}} of {{total}} trainer slots are not confirmed",
    ro: "{{n}} din {{total}} sloturi de trainer nu sunt confirmate",
  },
  summary_unconfirmed_list_heading: { en: "Not confirmed:", ro: "Neconfirmate:" },

  // The pre-close completeness check (item 121). Wording follows
  // app.calculate_session_pay's own five raise messages, so the closer reads
  // the same sentence the calculation would produce -- translated, and with
  // the trainer NAMED rather than the column, because the trainer is the
  // actionable half. Luiza Mirt is the live instance: she has no grade by
  // Anca's own conditional answer ("grade 3 if she returns", item 95), so the
  // message has to say "Luiza Mirt has no grade on this date", not
  // "trainer_grade_assignments is missing a row".
  // Was "{{n}} workshop(s)" / "{{n}} atelier(e)" — the parenthesised-suffix
  // dodge, which avoids being wrong but reads as machine output and is STILL
  // wrong in Romanian at 20+ (needs "de"). As a heading the count belongs in
  // brackets anyway.
  // ONE heading, ONE count. Replaced unpriceable_heading and the sums
  // total's separate "excludes N" count, which described the same month by
  // two definitions and could disagree. unpriceable_list_heading is gone
  // with them: the list now has two named sections instead of one generic
  // "what is missing".
  unpayable_heading: {
    en: "Workshops in {{month}} that cannot be paid yet ({{n}})",
    ro: "Ateliere din {{month}} care nu pot fi încă plătite ({{n}})",
  },
  unpayable_hint: {
    en: "Closing the month is still possible — but no pay can be computed for these, and once the month is closed a trainer can no longer fix their part.",
    ro: "Luna poate fi închisă oricum — dar pentru acestea nu se poate calcula nicio plată, iar după închidere trainerul nu își mai poate corecta partea.",
  },
  // The two sections, split by who can act rather than by where the fact
  // lives. Neither is fixable on THIS screen -- duration and location sit
  // on the workshop, language on the group, the grade on trainer grades --
  // so the first heading says "somebody can still enter it", not "fix it
  // here", which would be a promise this screen cannot keep.
  unpayable_section_fixable: {
    en: "Missing information — someone can still enter it",
    ro: "Informații care lipsesc — se pot completa",
  },
  unpayable_section_not_fixable: {
    en: "Gaps in the pay grid — not fixable from this screen",
    ro: "Lipsuri în grila de plată — nu se repară din acest ecran",
  },
  unpriceable_no_duration: {
    en: "no length recorded on the workshop",
    ro: "atelierul nu are durata înregistrată",
  },
  unpriceable_no_location: {
    en: "no location tier recorded on the workshop",
    ro: "atelierul nu are nivelul de locație înregistrat",
  },
  unpriceable_no_language: {
    en: "the group has no language recorded",
    ro: "grupa nu are limba înregistrată",
  },
  // §21 on text (2026-12-29): states what the APP holds, not a fact about the world.
  unpriceable_no_trainer: {
    en: "no trainer recorded in either slot — the app has nobody to pay for it",
    ro: "niciun trainer înregistrat în niciunul din sloturi — aplicația nu are cui să plătească",
  },
  // The grade is the app's record; item 197 measured it trailing the
  // timesheet's for two people.
  unpriceable_no_grade: {
    en: "{{name}} has no grade in the app effective on this date",
    ro: "{{name}} nu are în aplicație un grad valabil la această dată",
  },
  // The same fact when the viewer cannot read that person's name. Not
  // "Unknown has no grade" -- that sentence names nobody and is less
  // actionable than naming the column it was written to avoid naming.
  unpriceable_no_grade_unnamed: {
    en: "someone allocated to this workshop has no grade in the app effective on this date, and their name is not visible to your role",
    ro: "o persoană alocată acestui atelier nu are în aplicație un grad valabil la această dată, iar numele ei nu este vizibil pentru rolul tău",
  },

  // ---- The sums, per trainer ----
  // The unit is the trainer because the unit of payment is the trainer:
  // "timesheet-ul se închide la sfârșit de lună și factura se emite din el"
  // (Anca, 2026-09-11), and the invoice is issued per person (PFA/SRL).
  sums_heading: {
    en: "What each trainer is owed — {{month}}",
    ro: "Cât i se cuvine fiecărui trainer — {{month}}",
  },
  sums_hint: {
    en: "Each workshop is rounded to the ban; a trainer's total is the sum of those rounded rows, so adding them up by hand gives the same figure. Unconfirmed workshops are listed but not included.",
    ro: "Fiecare atelier este rotunjit la ban; totalul unui trainer este suma rândurilor rotunjite, deci adunarea lor de mână dă aceeași cifră. Atelierele neconfirmate sunt listate, dar nu sunt incluse.",
  },
  // "lei" after the number, as every Romanian invoice writes it. Kept as a
  // key rather than hardcoded so the currency is in one place if a second
  // one ever appears (the supplier register already carries euro rows).
  sums_amount: { en: "{{amount}} lei", ro: "{{amount}} lei" },
  sums_pending: {
    en: "{{amount}} lei more, not confirmed — not payable yet",
    ro: "încă {{amount}} lei, neconfirmați — încă nu sunt de plată",
  },
  sums_row_unconfirmed: { en: "not confirmed", ro: "neconfirmat" },
  // Item 185/186 (2026-11-09): confirmed is step one of three, not
  // payable on its own. "Aprobat = se va plati ce a trecut trainerul.
  // Aprobarea AUTORIZEAZA suma, NU o modifica. Neaprobat = neplatibil"
  // (Anca, verbatim).
  sums_awaiting_approval: {
    en: "{{amount}} lei more, confirmed but not yet approved — not payable yet",
    ro: "încă {{amount}} lei, confirmați dar neaprobați — încă nu sunt de plată",
  },
  sums_row_awaiting_approval: { en: "confirmed, awaiting approval", ro: "confirmat, în așteptarea aprobării" },
  // Grouped by trainer id, so an unreadable name still gets its own row and
  // its own correct total instead of being merged with another unnamed
  // person under the word "Unknown" (item 122's rule, applied to a sum).
  sums_trainer_unnamed: {
    en: "A person whose name is not visible to your role",
    ro: "O persoană al cărei nume nu este vizibil pentru rolul tău",
  },
  // One heading per invoicing entity. The entity is the outer grouping
  // because a trainer issues one invoice PER ENTITY (Anca: "mai ales acum,
  // cand facturam de pe trei entitati diferite, de multe ori trebuie sa
  // specificam ce suma se factureaza de pe fiecare entitate"), so there is
  // no cross-entity total anywhere on this screen.
  sums_entity_pending: {
    en: "{{amount}} lei more for this entity, not confirmed — not payable yet",
    ro: "încă {{amount}} lei pe această entitate, neconfirmați — încă nu sunt de plată",
  },
  sums_entity_awaiting_approval: {
    en: "{{amount}} lei more for this entity ({{n}} slots), confirmed but not yet approved — not payable yet",
    ro: "încă {{amount}} lei pe această entitate ({{n}} sloturi), confirmați dar neaprobați — încă nu sunt de plată",
  },
  // The broken chain: the group has no contract, so there is no entity to
  // invoice from. The amount is known — this is not a pay failure, which is
  // why it is a heading and not a reason_code.
  // §21 on text (2026-12-29): states what the APP holds, not a fact about the world.
  sums_entity_unlinked: {
    en: "No invoicing entity — the group has no contract linked in the app",
    ro: "Fără entitate de facturare — grupa nu are un contract legat în aplicație",
  },
  sums_entity_unlinked_hint: {
    en: "These amounts are correct but cannot be assigned to an entity. Link the group to its contract, and they move to the right one.",
    ro: "Sumele sunt corecte, dar nu pot fi atribuite unei entități. Leagă grupa de contractul ei și trec la cea corectă.",
  },
  // Distinct from the above: the contract exists and names an entity, but
  // the entity row is not readable by this viewer. Item 123's rule — an
  // absence under RLS is not evidence of absence.
  sums_entity_unreadable: {
    en: "Entity not visible to your role",
    ro: "Entitate nevizibilă pentru rolul tău",
  },
  // ---- Approval (item 185/186, 2026-11-09) ----
  // Gated on finance.approvals.approve / finance.operations.* /
  // org.settings.manage — a CAPABILITY, never a role: Cătălina is a
  // Trainer and approves. Bulk by Anca's own decision: one action
  // authorizes every confirmed-and-unapproved slot the viewer selects,
  // not one tap per session.
  approve_section_heading: { en: "Awaiting approval", ro: "În așteptarea aprobării" },
  approve_section_hint: {
    en: "These workshops were confirmed by their trainer. Approving authorizes the amount exactly as confirmed — it does not change it.",
    ro: "Aceste ateliere au fost confirmate de trainerul lor. Aprobarea autorizează suma exact așa cum a rezultat din confirmare — nu o modifică.",
  },
  approve_button: { en: "Approve all ({{n}})", ro: "Aprobă tot ({{n}})" },
  approving: { en: "Approving…", ro: "Se aprobă…" },
  approve_done: { en: "{{n}} slot(s) approved.", ro: "{{n}} sloturi aprobate." },
  approve_partial: {
    en: "{{approved}} slot(s) approved; {{errors}} could not be — see the pay reason on those rows.",
    ro: "{{approved}} sloturi aprobate; {{errors}} nu au putut fi aprobate — vezi motivul pe acele rânduri.",
  },
  // Item 185/186, corrected 2026-11-09: approval work spans months by
  // construction (trainers confirm after the 1st; approving is a later,
  // separate pass) — this month's own count above is never the whole
  // backlog, so this is the one line that says what is waiting elsewhere.
  approve_other_months: {
    en: "Also waiting outside this month: {{list}}.",
    ro: "Mai sunt de aprobat și în afara acestei luni: {{list}}.",
  },
  approve_other_months_item: { en: "{{n}} in {{month}}", ro: "{{n}} în {{month}}" },

  // Grid corrections reaching the month on screen (item 195, 202611140001).
  corrections_heading: {
    en: "Grid corrections that reach {{month}}",
    ro: "Corecții de grilă care ating {{month}}",
  },
  corrections_item: {
    en: "{{grid}} — corrected on {{date}} by {{who}}",
    ro: "{{grid}} — corectată pe {{date}} de {{who}}",
  },
  corrections_affected_one: {
    en: "1 confirmed, then-unapproved pay slot in this month re-priced: {{before}} → {{after}} lei.",
    ro: "1 poziție de plată confirmată, neaprobată atunci, re-prețuită în luna asta: {{before}} → {{after}} lei.",
  },
  corrections_affected: {
    en: "{{n}} confirmed, then-unapproved pay slots in this month re-priced: {{before}} → {{after}} lei.",
    ro: "{{n}} {{de}}poziții de plată confirmate, neaprobate atunci, re-prețuite în luna asta: {{before}} → {{after}} lei.",
  },
  corrections_frozen_heading_one: {
    en: "1 pay slot had been approved BEFORE the correction and keeps the amount approved then:",
    ro: "1 poziție de plată fusese aprobată ÎNAINTE de corecție și păstrează suma aprobată atunci:",
  },
  corrections_frozen_heading: {
    en: "{{n}} pay slots had been approved BEFORE the correction and keep the amount approved then:",
    ro: "{{n}} {{de}}poziții de plată fuseseră aprobate ÎNAINTE de corecție și păstrează suma aprobată atunci:",
  },
  corrections_frozen_line: {
    en: "{{frozen}} lei, approved {{approved}}, at the rate before the correction (corrected rate: {{would}})",
    ro: "{{frozen}} lei, aprobat pe {{approved}}, la rata dinaintea corecției (cu rata corectată: {{would}})",
  },
  corrections_two_rates_note: {
    en: "So this month has two rates in force, split by when each amount was approved. Not an error: an approved amount does not move. Changing it needs the approval withdrawn first, which does not exist yet.",
    ro: "Deci luna are două rate în vigoare, după momentul în care a fost aprobată fiecare sumă. Nu e o eroare: o sumă aprobată nu se mișcă. Schimbarea ei cere întâi retragerea aprobării, care încă nu există.",
  },
  grid_trainer_grade: { en: "Trainer grades", ro: "Grade traineri" },
  grid_duration_multiplier: { en: "Duration multipliers", ro: "Coeficienți de durată" },
  grid_location_bonus: { en: "Location bonuses", ro: "Bonusuri de locație" },
  grid_language_bonus: { en: "Language bonuses", ro: "Bonusuri de limbă" },
  // Item 196: the two pay inputs a statement can now sanction besides the grids.
  grid_trainer_grade_assignment: { en: "A trainer's grade", ro: "Gradul unui trainer" },
  grid_group_pay: { en: "A group's language or workshop type", ro: "Limba sau tipul de atelier al unei grupe" },

  // ---- The trainer-principal bonus (B2, item 175) ----
  // Its own section, never folded into "What each trainer is owed" above --
  // Anca's own words are "plata pentru o sarcina in plus" (pay for an extra
  // task), not a rate differential, so it has nothing arithmetic in common
  // with the per-workshop sums beside it.
  bonus_heading: {
    en: "Trainer-principal bonus — {{month}}",
    ro: "Bonus trainer principal — {{month}}",
  },
  bonus_hint: {
    en: "20 lei per day, per school, for a trainer who held the principal slot with a secundar staffed — once per day and school, no matter how many workshops that day needed it.",
    ro: "20 lei pe zi, pe școală, pentru trainerul care a fost principal cu un secundar alocat — o singură dată pe zi și școală, indiferent de câte ateliere au avut nevoie de asta în ziua aceea.",
  },
  // ---- The month-close snapshot drift (B2, item 177) ----
  // Shown ONLY when a closed month's live figure now disagrees with what
  // was snapshotted at close time -- an unchanged month says nothing
  // here, same as the pending caveat above.
  closed_drift_heading: {
    en: "This month changed since it was closed",
    ro: "Luna aceasta s-a schimbat de la închidere",
  },
  closed_drift_row: {
    en: "{{trainer}} ({{entity}}): closed at {{closed}} lei, now shows {{now}} lei",
    ro: "{{trainer}} ({{entity}}): închisă la {{closed}} lei, acum arată {{now}} lei",
  },
  // sums_total_label / sums_total_pending were REMOVED, not left unused:
  // they rendered a single payable total across all entities, and since the
  // per-entity grouping there is no such number to show. A key kept "just in
  // case" is a key someone re-renders.
  // Count in brackets would read oddly mid-sentence here, and this sentence
  // genuinely needs the number inline. Romanian's three plural forms are
  // sidestepped by "de ateliere", which is correct for 20+ and reads
  // acceptably below it -- the alternative ("1 ateliere") is simply wrong.
  // Points at the single count in the block above rather than carrying a
  // second one. "the {{n}} workshops listed above" is deliberate wording:
  // it tells the reader these are the same workshops, not a further set.
  sums_total_excludes: {
    en: "Excludes the {{n}} workshop(s) listed above that cannot be paid yet.",
    ro: "Exclude cele {{n}} ateliere de mai sus care nu pot fi încă plătite.",
  },

  // ---- Why a row has no amount ----
  // One key per reason_code from app.calculate_org_session_pay
  // (202610150003), which classifies the fourteen shapes
  // app.calculate_session_pay and its five resolvers can raise. Deliberately
  // a separate set from the unpriceable_* keys above: that block answers
  // "what can a human still fix before closing?", this one answers "why is
  // there no number here?", and the second is a superset — it includes gaps
  // in the pay grid itself, which nobody can fix from this screen.
  pay_reason_no_duration: {
    en: "no length recorded",
    ro: "durata nu este înregistrată",
  },
  pay_reason_no_location: {
    en: "no location tier recorded",
    ro: "nivelul de locație nu este înregistrat",
  },
  pay_reason_no_language: {
    en: "the group has no language recorded",
    ro: "grupa nu are limba înregistrată",
  },
  pay_reason_no_grade: {
    en: "no grade effective on this date",
    ro: "nu are un grad valabil la această dată",
  },
  // Both of these are unreachable through this screen -- the function only
  // asks about trainers who hold a slot on a workshop it just read from the
  // table. They exist because db/tests/payroll_reason_code_coverage.sql
  // derives the required branches from the function sources and will not
  // accept a raise with no reason_code, reachable or not: "unreachable
  // today" is a fact about today's callers, not about the function.
  pay_reason_no_trainer: {
    en: "no trainer in this slot",
    ro: "niciun trainer în acest slot",
  },
  // §21 on text (2026-12-29): the ROW was deleted from the app; the workshop
  // itself may well have happened.
  pay_reason_no_session: {
    en: "this workshop is no longer in the app",
    ro: "acest atelier nu mai este în aplicație",
  },
  // Should be unreachable: the function is only ever asked about a trainer
  // who holds one of the two slots on that workshop. Worded plainly anyway
  // rather than left to the 'unknown' fallback.
  pay_reason_not_on_session: {
    en: "not allocated to this workshop",
    ro: "nu este alocat acestui atelier",
  },
  // The grid gaps. These are not data entry errors — they are holes in the
  // pay grid, and the sentence says who can close them, because /payroll is
  // not where they get fixed.
  pay_reason_no_grade_version: {
    en: "no rate grid in effect on this date — set one in Payment configuration",
    ro: "nicio grilă de tarife valabilă la această dată — se setează în Configurare plăți",
  },
  pay_reason_no_grade_rate_row: {
    en: "the rate grid in effect has no rate for this trainer's grade",
    ro: "grila de tarife valabilă nu are tarif pentru gradul acestui trainer",
  },
  pay_reason_no_duration_version: {
    en: "no duration grid in effect on this date — set one in Payment configuration",
    ro: "nicio grilă de durate valabilă la această dată — se setează în Configurare plăți",
  },
  // Since 202610160004 the duration resolver BANDS -- smallest band at or
  // above the actual length -- so this no longer means "no row for exactly
  // this length". It means the workshop is longer than anything the grid
  // prices, which is the grid's own ceiling (120 minutes today). The
  // wording changed with the meaning; the code stayed, because it is still
  // the one duration failure a closer can meet.
  pay_reason_no_duration_row: {
    en: "longer than the longest length the pay grid covers",
    ro: "mai lung decât cea mai mare durată acoperită de grila de plată",
  },
  // The other half of the resolver's new split: the grid version defines no
  // bands at all for this workshop type. Unreachable with today's data
  // (both contexts have bands in both organizations) but representable, and
  // db/tests/payroll_reason_code_coverage.sql does not accept an
  // unclassified raise on grounds of reachability.
  pay_reason_no_duration_bands: {
    en: "the pay grid has no durations at all for this workshop type",
    ro: "grila de plată nu are nicio durată pentru acest tip de atelier",
  },
  pay_reason_no_location_version: {
    en: "no location grid in effect on this date — set one in Payment configuration",
    ro: "nicio grilă de locații valabilă la această dată — se setează în Configurare plăți",
  },
  pay_reason_no_location_row: {
    en: "the location grid has no entry for this tier",
    ro: "grila de locații nu are un rând pentru acest nivel",
  },
  pay_reason_no_language_version: {
    en: "no language grid in effect on this date — set one in Payment configuration",
    ro: "nicio grilă de limbi valabilă la această dată — se setează în Configurare plăți",
  },
  pay_reason_no_language_row: {
    en: "the language grid has no entry for this group's language",
    ro: "grila de limbi nu are un rând pentru limba acestei grupe",
  },
  // Only reachable if a resolver's message is reworded without the
  // classifier being updated. Shows the raw message: ugly and technical,
  // but a failure nobody can see is worse than one that looks wrong.
  // db/tests/payroll_org_session_pay.sql asserts no real case lands here.
  pay_reason_unknown: {
    en: "could not be calculated: {{message}}",
    ro: "nu a putut fi calculat: {{message}}",
  },
};
