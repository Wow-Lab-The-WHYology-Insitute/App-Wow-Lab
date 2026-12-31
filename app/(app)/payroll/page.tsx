import { createClient } from "@/lib/supabase/server";
import { checkCapability } from "@/lib/capabilities";
import { displayName } from "@/lib/display-name";
import { PayrollClient, type MonthCorrection } from "./payroll-client";
import type { Declaration } from "../payment-config/actions";
import { AccessDenied } from "@/components/ui/access-denied";

type MembershipRow = { organization_id: string };
type PeriodRow = { id: string; period: string; closed_by: string | null; closed_at: string | null };
// A cancellation, for the closed-month check only. Fetched org-wide and
// unscoped by month on purpose: the closed-months list is itself the whole
// history, so scoping this to the displayed month would answer a different
// question. Bounded by the number of cancellations that have ever happened
// -- six a year on two groups of one school, by last year's centraliser --
// which is why one unfiltered read is acceptable here and is not acceptable
// for sessions (202610160001).
type CancellationRow = {
  session_date: string;
  cancelled_at: string | null;
  cancellation_category: string | null;
};
type UserLookupRow = { id: string; full_name: string; first_name: string | null; last_name: string | null };
type SessionRow = {
  id: string;
  session_date: string;
  group_id: string;
  trainer_principal_id: string | null;
  trainer_secundar_id: string | null;
  trainer_principal_confirmed_at: string | null;
  trainer_secundar_confirmed_at: string | null;
  trainer_principal_approved_at: string | null;
  trainer_principal_approved_amount_bani: number | null;
  trainer_secundar_approved_at: string | null;
  trainer_secundar_approved_amount_bani: number | null;
  duration_minutes: number | null;
  location_tier: string | null;
  status: string;
  cancellation_category: string | null;
};
type GroupRow = { id: string; client_id: string; language_group: string | null; contract_id: string | null };
// period_start/period_end/amends_contract_id exist so entity resolution can
// walk BACKWARD in time from a group's current contract (202611090001,
// item 182) -- a group's contract_id always names the contract in force
// TODAY; an older session can belong to a predecessor contract the chain
// points at instead.
type ContractEntityRow = {
  id: string;
  legal_entity_id: string;
  period_start: string;
  period_end: string | null;
  amends_contract_id: string | null;
};
type LegalEntityRow = { id: string; name: string };
type GradeRow = { trainer_id: string; grade_level: number; effective_from: string };
type CorrectionRow = {
  id: string;
  target: string;
  trainer_grade_version_id: string | null;
  duration_multiplier_version_id: string | null;
  location_bonus_version_id: string | null;
  language_bonus_version_id: string | null;
  trainer_grade_assignment_id: string | null;
  group_id: string | null;
  declaration: Declaration;
  created_at: string;
};
type ClientRow = { id: string; name: string };
// One row per trainer slot per workshop, from
// public.calculate_org_session_pay (202610150003). `amount` is already
// rounded to 2 decimals in numeric and is null exactly when reason_code is
// set; error_text carries the raw raised message, kept for the 'unknown'
// case so no failure can render as silence.
// One row per (trainer_principal_id, session_date, client) from
// public.calculate_org_principal_bonus (B2, item 175) -- a flat 20.00,
// never per-session: see that function's own header for why it is a
// second, independent read rather than a column on PayRow.
type BonusRow = { trainer_id: string; bonus_date: string; client_id: string; amount: number | string };
type PayRow = {
  session_id: string;
  trainer_id: string;
  slot: "principal" | "secundar";
  amount: number | string | null;
  reason_code: string | null;
  error_text: string | null;
};

// ---- The month, from the URL ----
// ?month=YYYY-MM. It was client state until 202610160001; moving it into
// the URL is what lets Anca send a link to a specific month and what lets
// the page survive a refresh, and it is the precondition for asking the
// database for one month instead of the whole org.
//
// The fallback is explicit and is the current month: a malformed, absent
// or out-of-range value must land somewhere real rather than render an
// empty screen that looks like "nobody is owed anything". Validated by
// reconstruction rather than by regex alone -- "2026-13" matches
// /\d{4}-\d{2}/ and is not a month, so the parsed value has to round-trip
// back to the same string to be accepted.
function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function resolveMonth(raw: string | string[] | undefined): string {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (!candidate || !/^\d{4}-\d{2}$/.test(candidate)) return currentMonthKey();
  const [year, month] = candidate.split("-").map(Number);
  if (month < 1 || month > 12) return currentMonthKey();
  // Years outside this range are not a month Anka meant to look at; they
  // are a hand-edited URL, and a date-range query on them is pointless.
  if (year < 2000 || year > 2100) return currentMonthKey();
  return `${year}-${String(month).padStart(2, "0")}`;
}

// [from, toExclusive). The exclusive upper bound is the first day of the
// NEXT month, so nothing here has to know whether a month has 28, 29, 30
// or 31 days -- the single most common way a date-range filter quietly
// loses the last day. Month 12 rolls to January of the next year via the
// Date constructor's own normalisation.
function monthRange(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    from: `${year}-${pad(month)}-01`,
    toExclusive: `${nextYear}-${pad(nextMonth)}-01`,
  };
}

// finance.operations.* OR org.settings.manage -- matches
// closePayrollPeriod's own gate (app/(app)/payroll/actions.ts) exactly,
// so nobody who can act on this page is kept from reaching it, and
// nobody who can reach it is denied by the action underneath.
//
// finance.reporting.* is ABSENT BY DECISION, not by omission (2026-10-20,
// OPEN_ITEMS item 153). Anka asked in July 2026 for Finance Administration
// & Reporting to be added here (feedback rd. 8, one of five screens); the
// answer is no for now, against the Phase 0 finance segregation. Until that
// decision this gate had simply never been asked the question -- the role
// was missing because nobody had added it, which reads identically in code
// and is a different thing entirely.
//
// It costs nothing today: three accounts hold finance.reporting.* without
// this gate and all three are test accounts, while Anka herself also holds
// finance.operations.* and sees this page. Item 153 carries the reopening
// trigger -- the day a real person holds ONLY Finance Admin & Reporting.
export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const monthKey = resolveMonth((await searchParams).month);
  const { from, toExclusive } = monthRange(monthKey);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return <AccessDenied reasonKey="access_denied_not_signed_in" />;
  }

  const { data: memberships } = await supabase
    .from("user_org_roles")
    .select("organization_id")
    .eq("user_id", user.id)
    .returns<MembershipRow[]>();

  // finance.approvals.approve added 2026-11-09 (item 185/186) -- without
  // it, Cătălina (Operations Manager, holding only the new capability)
  // would pass canApprove below but never reach this page at all, since
  // this outer gate used to check only finance.operations.*/org.settings.
  // manage. Caught before asking her to test, not after.
  let orgId: string | null = null;
  for (const m of memberships ?? []) {
    if (
      (await checkCapability(supabase, "finance.operations.*", m.organization_id)) ||
      (await checkCapability(supabase, "org.settings.manage", m.organization_id)) ||
      (await checkCapability(supabase, "finance.approvals.approve", m.organization_id))
    ) {
      orgId = m.organization_id;
      break;
    }
  }

  if (!orgId) {
    return <AccessDenied reasonKey="access_denied_no_payroll_capability" />;
  }

  const { data: periods } = await supabase
    .from("payroll_periods")
    .select("id, period, closed_by, closed_at")
    .eq("organization_id", orgId)
    .order("period", { ascending: false })
    .returns<PeriodRow[]>();

  // The month-close snapshot (B2, item 177) for the month ON SCREEN,
  // only -- never fetched for the whole history, same one-month scope as
  // every other query on this page. Null when the displayed month was
  // never closed; comparing "now" against "nothing was ever snapshotted"
  // is not this page's job.
  const currentPeriodRow = (periods ?? []).find((p) => p.period === `${monthKey}-01`) ?? null;
  const { data: periodTotals } = currentPeriodRow
    ? await supabase
        .from("payroll_period_totals")
        .select("trainer_id, legal_entity_id, amount_bani")
        .eq("payroll_period_id", currentPeriodRow.id)
        .returns<{ trainer_id: string; legal_entity_id: string | null; amount_bani: number }[]>()
    : { data: null };

  // Month-scoped, since 202610160001. This fetch used to be org-wide
  // because the month picker was client state and the server could not
  // know which month to ask for; now that the month comes from the URL,
  // leaving it unfiltered would just move the growing scan from the
  // plpgsql loop to PostgREST. Same reasoning, same range, as the pay
  // call below -- and the two MUST use the same bounds, or the sums and
  // the confirmation list would describe different sets of workshops.
  //
  // `periods` above stays unscoped on purpose: it is the history of closed
  // months, not a view of one month.
  const { data: sessions } = await supabase
    .from("sessions")
    .select(
      "id, session_date, group_id, trainer_principal_id, trainer_secundar_id, trainer_principal_confirmed_at, trainer_secundar_confirmed_at, trainer_principal_approved_at, trainer_principal_approved_amount_bani, trainer_secundar_approved_at, trainer_secundar_approved_amount_bani, duration_minutes, location_tier, status, cancellation_category",
    )
    .eq("organization_id", orgId)
    .gte("session_date", from)
    .lt("session_date", toExclusive)
    .returns<SessionRow[]>();

  // ---- Approval backlog OUTSIDE the displayed month (item 185/186,
  // corrected 2026-11-09) ----
  // Mihai: work to approve spans months BY CONSTRUCTION -- Anca's own
  // process has trainers confirming after the 1st, and approving is a
  // second, later pass -- so a screen scoped to one month can never show
  // the whole backlog, same shape as session_date DESC burying a card at
  // position 31. Not a rewrite: this is a single extra fact next to the
  // list that already exists, not a second list.
  //
  // Unscoped by month, but NOT the unbounded sessions scan item 139's own
  // comment above warns against: the filter is on confirmed-but-
  // unapproved state, which is a backlog that should trend toward zero,
  // not a growing historical table. Bounded by outstanding work, not by
  // "every session this org has ever run."
  const { data: otherMonthApprovalRows } = await supabase
    .from("sessions")
    .select(
      "session_date, trainer_principal_id, trainer_principal_confirmed_at, trainer_principal_approved_at, trainer_secundar_id, trainer_secundar_confirmed_at, trainer_secundar_approved_at",
    )
    .eq("organization_id", orgId)
    .or(`session_date.lt.${from},session_date.gte.${toExclusive}`)
    .returns<
      Pick<
        SessionRow,
        | "session_date"
        | "trainer_principal_id"
        | "trainer_principal_confirmed_at"
        | "trainer_principal_approved_at"
        | "trainer_secundar_id"
        | "trainer_secundar_confirmed_at"
        | "trainer_secundar_approved_at"
      >[]
    >();

  const otherMonthsAwaitingApprovalCount = new Map<string, number>();
  for (const s of otherMonthApprovalRows ?? []) {
    const month = s.session_date.slice(0, 7);
    let n = 0;
    if (s.trainer_principal_id && s.trainer_principal_confirmed_at !== null && s.trainer_principal_approved_at === null) n++;
    if (s.trainer_secundar_id && s.trainer_secundar_confirmed_at !== null && s.trainer_secundar_approved_at === null) n++;
    if (n > 0) otherMonthsAwaitingApprovalCount.set(month, (otherMonthsAwaitingApprovalCount.get(month) ?? 0) + n);
  }
  const otherMonthsAwaitingApproval = [...otherMonthsAwaitingApprovalCount.entries()]
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const groupIds = [...new Set((sessions ?? []).map((s) => s.group_id))];
  const { data: groups } =
    groupIds.length > 0
      ? await supabase.from("groups").select("id, client_id, language_group, contract_id").in("id", groupIds).returns<GroupRow[]>()
      : { data: [] as GroupRow[] };
  const clientIdByGroupId = new Map((groups ?? []).map((g) => [g.id, g.client_id]));
  const languageByGroupId = new Map((groups ?? []).map((g) => [g.id, g.language_group]));

  // ---- Which entity invoices this workshop ----
  // session -> group -> contract -> legal_entity. It matters because a
  // trainer issues one invoice PER ENTITY, not one per month: WOW LAB bills
  // from three (Brandine Advertising SRL, Experimente Wow SRL, Asociatia
  // STEMplicity), and Anka currently works out by hand which amount goes on
  // which. Verified on the real chain before building: Cătălina's 26
  // workshops resolve to Brandine, Teodora's 6 and Lorina's 6 to
  // Experimente Wow.
  //
  // The chain has exactly ONE break point, and it is deliberate:
  // groups.contract_id is nullable because a group can legitimately exist
  // before its contract is signed (202608290001). contracts.legal_entity_id
  // is NOT NULL, so it never breaks there. A workshop whose group has no
  // contract is therefore PAYABLE BUT UNATTRIBUTABLE -- the amount is known,
  // the invoicing entity is not. That is a third state, not a pay failure,
  // and it gets its own reason rather than being dropped into whichever
  // bucket a join happens to put it in.
  // Fetched as a CHAIN, not a flat lookup: a group's contract_id is the
  // contract in force today, and 202611090001 (item 182) can give it a
  // PREDECESSOR via amends_contract_id when the invoicing entity changed
  // mid-relationship (Avenor: Experimente Wow for September, Brandine from
  // October) rather than at a contract renewal. Walking a few extra rounds
  // here keeps the "one query, not one per row" rule -- the loop runs at
  // most as many times as the longest amends chain, not once per session.
  const headContractIds = [...new Set((groups ?? []).map((g) => g.contract_id).filter((v): v is string => v !== null))];
  const contractById = new Map<string, ContractEntityRow>();
  {
    let frontier = headContractIds;
    while (frontier.length > 0) {
      const { data } = await supabase
        .from("contracts")
        .select("id, legal_entity_id, period_start, period_end, amends_contract_id")
        .in("id", frontier)
        .returns<ContractEntityRow[]>();
      const next: string[] = [];
      for (const row of data ?? []) {
        contractById.set(row.id, row);
        if (row.amends_contract_id && !contractById.has(row.amends_contract_id)) next.push(row.amends_contract_id);
      }
      frontier = [...new Set(next)];
    }
  }

  const entityIds = [...new Set([...contractById.values()].map((c) => c.legal_entity_id))];
  const { data: legalEntities } =
    entityIds.length > 0
      ? await supabase.from("legal_entities").select("id, name").in("id", entityIds).returns<LegalEntityRow[]>()
      : { data: [] as LegalEntityRow[] };
  const entityNameById = new Map((legalEntities ?? []).map((e) => [e.id, e.name]));

  // Which contract, in the head's own amends chain, actually covers a given
  // date -- walking backward only while the date is EARLIER than the
  // current link's period_start. Falls back to the head contract itself if
  // the chain runs out before covering the date (should not happen for real
  // data, since a chain is built exactly to cover the whole relationship,
  // but a session older than the earliest known contract reads as that
  // earliest contract's entity rather than as a silent gap).
  const contractForDate = (headId: string, date: string): ContractEntityRow | null => {
    let current = contractById.get(headId) ?? null;
    let last = current;
    let guard = 0;
    while (current && date < current.period_start && current.amends_contract_id) {
      const prior = contractById.get(current.amends_contract_id) ?? null;
      if (!prior || ++guard > 20) break;
      current = prior;
      last = current;
    }
    return last;
  };

  // Null entityId is the broken chain. Null entityName with a non-null id
  // would mean RLS hid the entity row, which is a different thing and must
  // not read as "no contract" -- kept distinct for the same reason item 123
  // keeps "unreadable" apart from "absent".
  const entityOfGroup = (groupId: string, date: string) => {
    const group = (groups ?? []).find((g) => g.id === groupId);
    if (!group || group.contract_id === null) return { id: null, name: null, unlinked: true };
    const contract = contractForDate(group.contract_id, date);
    const id = contract?.legal_entity_id ?? null;
    if (id === null) return { id: null, name: null, unlinked: true };
    return { id, name: entityNameById.get(id) ?? null, unlinked: false };
  };

  const clientIds = [...new Set((groups ?? []).map((g) => g.client_id))];
  const { data: clients } =
    clientIds.length > 0
      ? await supabase.from("clients").select("id, name").in("id", clientIds).returns<ClientRow[]>()
      : { data: [] as ClientRow[] };
  const clientNameById = new Map((clients ?? []).map((c) => [c.id, c.name]));

  // One combined lookup for both closer names and trainer names -- same
  // "one query, not one per row" convention payment-config/page.tsx uses
  // for its five grids' creator names.
  const trainerIds = [
    ...new Set((sessions ?? []).flatMap((s) => [s.trainer_principal_id, s.trainer_secundar_id]).filter((v): v is string => v !== null)),
  ];
  // ---- Cancellations made AFTER a month was closed ----
  // app.rpc_cancel_session (202610200003) deliberately has no month-closed
  // gate: that gate exists on confirmation because confirmation is a pay
  // input, and cancellation is not. But cancelling inside a closed month
  // changes the CLIENT billing count for a month already invoiced, so it
  // has to be VISIBLE rather than merely permitted -- which was decided to
  // ship with the function and did not (item 139). This is that guard.
  //
  // cancelled_at is compared against payroll_periods.closed_at, which is
  // why cancelled_at is a stored column rather than left to row_history:
  // the comparison is the whole feature.
  const { data: cancellations } = await supabase
    .from("sessions")
    .select("session_date, cancelled_at, cancellation_category")
    .eq("organization_id", orgId)
    .eq("status", "cancelled")
    .not("cancelled_at", "is", null)
    .returns<CancellationRow[]>();

  // Counted per month, and only where the cancellation came after the close.
  // A cancellation BEFORE the close is ordinary -- the closer saw it.
  const lateCancellationsByPeriod = new Map<string, number>();
  for (const p of periods ?? []) {
    if (p.closed_at === null) continue;
    const month = p.period.slice(0, 7);
    const n = (cancellations ?? []).filter(
      (c) =>
        c.session_date.slice(0, 7) === month &&
        c.cancelled_at !== null &&
        c.cancelled_at > p.closed_at!,
    ).length;
    if (n > 0) lateCancellationsByPeriod.set(p.id, n);
  }

  const closerIds = (periods ?? []).map((p) => p.closed_by).filter((v): v is string => v !== null);
  const allUserIds = [...new Set([...closerIds, ...trainerIds])];
  const { data: users } =
    allUserIds.length > 0
      ? await supabase.from("users").select("id, full_name, first_name, last_name").in("id", allUserIds).returns<UserLookupRow[]>()
      : { data: [] as UserLookupRow[] };
  // "Unnamed" (resolved, but no displayable name) vs "Unknown" (id not in
  // the lookup at all -- RLS blocked it, or the row is gone) stay distinct
  // fallbacks, same as the original closer-name logic this replaces.
  const nameById = new Map((users ?? []).map((u) => [u.id, displayName(u) || "Unnamed"]));

  // ---- Which workshops cannot be priced, and why (item 121) ----
  // The five inputs app.calculate_session_pay raises on, read from the same
  // places it reads them: duration_minutes and location_tier from the
  // workshop, language_group from the GROUP, a trainer in the slot, and a
  // trainer_grade_assignments row effective on or before the workshop's date.
  // Nothing here re-implements the arithmetic -- it only asks the same five
  // questions, so the closer sees the sentence the calculation would raise.
  const { data: grades } = await supabase
    .from("trainer_grade_assignments")
    .select("trainer_id, grade_level, effective_from")
    .eq("organization_id", orgId)
    .returns<GradeRow[]>();

  // Grade is only assessable if this viewer can actually read the table.
  // trainer_grade_assignments' SELECT policy admits finance.operations.* /
  // finance.reporting.* / own row / the platform-owner flag -- while
  // /payroll's own gate also admits org.settings.manage alone. For such a
  // viewer the read comes back empty, and reporting "no grade" for every
  // trainer would be a false alarm about other people's data they simply
  // cannot see. Zero rows read = the question goes unasked, not answered no.
  const gradesReadable = (grades ?? []).length > 0;
  const gradeOnDate = (trainerId: string, date: string) =>
    (grades ?? [])
      .filter((g) => g.trainer_id === trainerId && g.effective_from <= date)
      .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0] ?? null;

  const unpriceable = (sessions ?? []).flatMap((s) => {
    const reasons: { key: string; name?: string }[] = [];
    if (s.duration_minutes === null) reasons.push({ key: "no_duration" });
    if (s.location_tier === null) reasons.push({ key: "no_location" });
    if ((languageByGroupId.get(s.group_id) ?? null) === null) reasons.push({ key: "no_language" });

    const slots = [s.trainer_principal_id, s.trainer_secundar_id].filter(
      (v): v is string => v !== null,
    );
    if (slots.length === 0) {
      reasons.push({ key: "no_trainer" });
    } else if (gradesReadable) {
      for (const trainerId of slots) {
        if (gradeOnDate(trainerId, s.session_date) === null) {
          // The name, or no name -- never "Unknown". A slot is a plain FK to
          // users with no role requirement, and `users`' own SELECT policy
          // only admits TRAINER names to finance/ops viewers (202609160001),
          // so a non-trainer allocated to a workshop resolves to nothing here.
          // Printed as "Unknown has no grade effective on this date" that
          // sentence is worse than naming the column: it names nobody and
          // tells the closer nothing. Item 66's rule, applied to a message
          // rather than to a header: when the name is not readable, say what
          // IS known and stop. Measured, not hypothetical -- this is what the
          // first run of the verification script rendered.
          const name = nameById.get(trainerId);
          reasons.push(name ? { key: "no_grade", name } : { key: "no_grade_unnamed" });
        }
      }
    }

    if (reasons.length === 0) return [];
    const clientId = clientIdByGroupId.get(s.group_id);
    return [{
      id: s.id,
      sessionDate: s.session_date,
      clientName: (clientId ? clientNameById.get(clientId) : undefined) ?? "Unknown",
      reasons,
    }];
  });

  // ---- What each trainer is owed (the money this screen never showed) ----
  // One call for the displayed month, not one per slot:
  // app.calculate_session_pay raises on sixteen shapes of missing input,
  // and a raise aborts the statement -- so the per-slot catching has to
  // happen inside plpgsql. public.calculate_org_session_pay (202610160001)
  // returns one row per trainer slot in [from, toExclusive) with the
  // amount ALREADY ROUNDED to 2 decimals, or a reason_code naming why
  // there isn't one.
  //
  // Gated on being able to read the grids at all, not on /payroll's own
  // gate, because the two differ. The rate tables admit SELECT to
  // finance.operations.* / finance.reporting.* / platform owner
  // (202608310002), while this page also admits org.settings.manage. For a
  // viewer holding only the latter, every single row would come back as a
  // raise -- and rendering that as "nothing can be calculated" would be
  // item 123's mistake exactly: an absence under RLS read as evidence.
  // No live role actually lands there (org.settings.manage is granted only
  // to Organization Owner and Platform Owner, both of which also carry
  // finance.operations.*), so this is a guard against a role change, not
  // against today's data -- which is why it asks the capability rather
  // than counting rows: a capable viewer of an org with no grid seeded
  // yet must read as "no grid", never as "not for your eyes".
  const canReadPayGrids =
    (await checkCapability(supabase, "finance.operations.*", orgId)) ||
    (await checkCapability(supabase, "finance.reporting.*", orgId));

  // ---- Who can approve (item 185/186) ----
  // finance.approvals.approve is a NEW, narrow capability -- deliberately
  // not folded into finance.operations.* (Platform Owner/Organization
  // Owner/Finance Operations already pass the first branch) and
  // deliberately NOT gated on a role, because Cătălina (Operations
  // Manager, also a Trainer) approves and holds neither
  // finance.operations.* nor finance.reporting.*. org.settings.manage is
  // checked separately because it is never implied by any capability
  // check here (same convention closePayrollPeriod's own comment states).
  const canApprove =
    (await checkCapability(supabase, "org.settings.manage", orgId)) ||
    (await checkCapability(supabase, "finance.operations.*", orgId)) ||
    (await checkCapability(supabase, "finance.approvals.approve", orgId));

  let payRows: PayRow[] | null = null;
  if (canReadPayGrids) {
    const { data, error } = await supabase.rpc("calculate_org_session_pay", {
      p_organization_id: orgId,
      p_from: from,
      p_to_exclusive: toExclusive,
    });
    if (error) {
      // Loudly, and into Vercel's function logs, same as resolve_landing_flags'
      // own failure path. Then render the screen WITHOUT sums rather than with
      // zeroes: a zero beside a trainer's name is a wrong number, and this is
      // the one screen where a wrong number becomes a payment.
      console.error(
        "calculate_org_session_pay RPC failed — /payroll renders confirmations and the pre-close check, without sums:",
        error,
      );
    } else {
      payRows = (data ?? []) as PayRow[];
    }
  }

  // ---- Grid corrections that reach this month (item 195, 202611140001) ----
  // Mihai, 2026-11-14: after a correction that applied to unapproved slots
  // and left approved ones frozen, the SAME month has two rates in force,
  // split by approval state. Not an inconsistency -- the record of when each
  // amount was authorized -- but it has to be readable HERE, on the month,
  // not buried in a correction record nobody opens. So: every correction
  // whose confirmed statement names a slot in this month, what it re-priced
  // here, and which approved slots it left at their pre-correction amount.
  // Read from grid_corrections (the statement the person confirmed); who and
  // when from the correcting version row, which is where they live.
  // Since 202611170001 (item 196, option (b)) a statement names exactly one
  // target, in its own column: a grid version, a grade assignment, or a
  // group whose pay columns changed. `target` is derived from which one is set.
  const monthCorrections: MonthCorrection[] = [];
  if (canReadPayGrids) {
    const { data: corrections } = await supabase
      .from("grid_corrections")
      .select(
        "id, target, trainer_grade_version_id, duration_multiplier_version_id, location_bonus_version_id, language_bonus_version_id, trainer_grade_assignment_id, group_id, declaration, created_at",
      )
      .eq("organization_id", orgId)
      .returns<CorrectionRow[]>();
    const inMonth = (d: string) => d >= from && d < toExclusive;
    const relevant = (corrections ?? [])
      .map((c) => ({
        ...c,
        targetId:
          c.trainer_grade_version_id ??
          c.duration_multiplier_version_id ??
          c.location_bonus_version_id ??
          c.language_bonus_version_id ??
          c.trainer_grade_assignment_id ??
          c.group_id ??
          "",
        affected: c.declaration.affected.filter((a) => inMonth(a.date)),
        frozen: c.declaration.frozen.filter((f) => inMonth(f.date)),
      }))
      .filter((c) => c.affected.length > 0 || c.frozen.length > 0);

    // Who and when live on the target row, never on the statement (item 195):
    // a version's created_by/created_at, an assignment's set_by/created_at. A
    // group has no such column -- its author is only in row_history, which a
    // finance viewer may not read. So for a group the author comes from
    // correction_statement_author (202611170003): bound to THIS statement,
    // behind the statements' own read gate, returning only who and when --
    // never a search of row_history (Mihai, 2026-11-17, option 3).
    const versionMeta = new Map<string, { created_at: string; created_by: string | null; note: string | null }>();
    for (const grid of [...new Set(relevant.map((c) => c.target))].filter((t) => t.endsWith("_bonus") || t === "trainer_grade" || t === "duration_multiplier")) {
      const { data: versions } = await supabase
        .from(`${grid}_versions`)
        .select("id, created_at, created_by, note")
        .in("id", relevant.filter((c) => c.target === grid).map((c) => c.targetId))
        .returns<{ id: string; created_at: string; created_by: string; note: string | null }[]>();
      for (const v of versions ?? []) versionMeta.set(v.id, v);
    }
    const assignmentIds = relevant.filter((c) => c.target === "trainer_grade_assignment").map((c) => c.targetId);
    if (assignmentIds.length > 0) {
      const { data: assignments } = await supabase
        .from("trainer_grade_assignments")
        .select("id, created_at, set_by")
        .in("id", assignmentIds)
        .returns<{ id: string; created_at: string; set_by: string }[]>();
      for (const a of assignments ?? []) versionMeta.set(a.id, { created_at: a.created_at, created_by: a.set_by, note: null });
    }
    for (const c of relevant.filter((r) => r.target === "group_pay")) {
      const { data: author } = await supabase.rpc("correction_statement_author", { p_statement_id: c.id });
      const a = ((author ?? []) as { actor_user_id: string | null; changed_at: string }[])[0];
      versionMeta.set(c.targetId, { created_at: a?.changed_at ?? c.created_at, created_by: a?.actor_user_id ?? null, note: null });
    }
    const missingCreators = [...versionMeta.values()]
      .map((v) => v.created_by)
      .filter((id): id is string => id !== null && !nameById.has(id));
    if (missingCreators.length > 0) {
      const { data: creators } = await supabase
        .from("users")
        .select("id, full_name, first_name, last_name")
        .in("id", [...new Set(missingCreators)])
        .returns<UserLookupRow[]>();
      for (const u of creators ?? []) nameById.set(u.id, displayName(u) || "Unnamed");
    }

    for (const c of relevant) {
      const meta = versionMeta.get(c.targetId);
      monthCorrections.push({
        grid: c.target,
        correctedAt: meta?.created_at ?? null,
        // "—" only if the author could not be established (the function
        // returns nothing rather than guess); "Unknown" is a missing name.
        correctedByName: meta?.created_by ? nameById.get(meta.created_by) ?? "Unknown" : "—",
        note: meta?.note ?? null,
        affected: c.affected.map((a) => ({ date: a.date, client: a.client, trainer: a.trainer, before: a.before, after: a.after })),
        frozen: c.frozen.map((f) => ({ date: f.date, client: f.client, trainer: f.trainer, approvedAt: f.approved_at, frozen: f.frozen, wouldBe: f.would_be })),
      });
    }
    monthCorrections.sort((a, b) => (a.correctedAt ?? "").localeCompare(b.correctedAt ?? ""));
  }

  const payBySlot = new Map<string, PayRow>();
  for (const r of payRows ?? []) {
    payBySlot.set(`${r.session_id}:${r.slot}`, r);
  }

  // ---- The trainer-principal bonus (B2, item 175) ----
  // Same read-gate as the per-workshop sums: the bonus is derived from
  // the same rate-adjacent fact (two trainers staffed), so a viewer who
  // cannot read pay grids should not see this either.
  let bonusRows: BonusRow[] | null = null;
  if (canReadPayGrids) {
    const { data, error } = await supabase.rpc("calculate_org_principal_bonus", {
      p_organization_id: orgId,
      p_from: from,
      p_to_exclusive: toExclusive,
    });
    if (error) {
      console.error("calculate_org_principal_bonus RPC failed — /payroll renders without it:", error);
    } else {
      bonusRows = (data ?? []) as BonusRow[];
    }
  }

  // A bonus row carries a client, not a group -- resolved to an entity via
  // any group of that client already in hand from this month's sessions
  // (every bonus row's client necessarily has one, since the bonus is
  // derived from this exact range's sessions). Item 169's own caveat
  // applies here too: this assumes one entity per client, true for today's
  // three recurring schools, not guaranteed in general.
  const sampleGroupIdByClient = new Map<string, string>();
  for (const g of groups ?? []) {
    if (!sampleGroupIdByClient.has(g.client_id)) sampleGroupIdByClient.set(g.client_id, g.id);
  }
  const entityOfClient = (clientId: string, date: string) => {
    const groupId = sampleGroupIdByClient.get(clientId);
    return groupId ? entityOfGroup(groupId, date) : { id: null, name: null, unlinked: true };
  };

  // The snapshot itself, named for display -- a null legal_entity_id is
  // the same "payable but unattributable" bucket as everywhere else on
  // this page, not a different state to explain twice.
  const closedSnapshot = (periodTotals ?? []).map((r) => ({
    trainerId: r.trainer_id,
    trainerName: nameById.get(r.trainer_id) ?? "Unknown",
    entityId: r.legal_entity_id,
    entityName: r.legal_entity_id ? entityNameById.get(r.legal_entity_id) ?? null : null,
    entityUnlinked: r.legal_entity_id === null,
    amountBani: r.amount_bani,
  }));

  // Integer bani, never a float. Every amount arrives already rounded to 2
  // decimals (rounded in numeric, inside the function -- see its migration
  // header for why the language doing the rounding decides the answer), and
  // the totals are sums of those rounded rows. Summing 2-decimal floats
  // drifts (276.23 + 276.23 is 552.4599999999999 in float64), so the sums
  // are done on integers and divided once, at render.
  const baniOf = (r: PayRow | undefined) =>
    r && r.amount !== null ? Math.round(Number(r.amount) * 100) : null;

  const slotPay = (sessionId: string, slot: "principal" | "secundar") => {
    const r = payBySlot.get(`${sessionId}:${slot}`);
    return {
      bani: baniOf(r),
      reasonCode: r?.reason_code ?? null,
      errorText: r?.error_text ?? null,
    };
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <PayrollClient
        orgId={orgId}
        monthKey={monthKey}
        paySumsAvailable={payRows !== null}
        canApprove={canApprove}
        otherMonthsAwaitingApproval={otherMonthsAwaitingApproval}
        periods={(periods ?? []).map((p) => ({
          id: p.id,
          period: p.period,
          closedByName: p.closed_by ? nameById.get(p.closed_by) ?? "Unknown" : "Unknown",
          lateCancellations: lateCancellationsByPeriod.get(p.id) ?? 0,
        }))}
        sessions={(sessions ?? []).map((s) => {
          const clientId = clientIdByGroupId.get(s.group_id);
          const clientName = (clientId ? clientNameById.get(clientId) : undefined) ?? "Unknown";
          const entity = entityOfGroup(s.group_id, s.session_date);
          return {
            id: s.id,
            sessionDate: s.session_date,
            clientName,
            // Item 199 (2026-12-31): without these the client could not tell
            // a cancelled slot from a held one, and counted it as not
            // confirmed in three places.
            cancelled: s.status === "cancelled",
            cancellationCategory: s.cancellation_category,
            // The invoicing entity, from session -> group -> contract ->
            // legal_entity. A trainer issues one invoice per entity, so this
            // is the outer grouping on the screen. `unlinked` means the
            // group has no contract (contract_id is nullable by design,
            // 202608290001) -- the workshop is PAYABLE BUT UNATTRIBUTABLE,
            // which is neither an amount problem nor a pay failure.
            entityId: entity.id,
            entityName: entity.name,
            entityUnlinked: entity.unlinked,
            principal: s.trainer_principal_id
              ? {
                  // Grouped by id on the client, displayed by name: two people
                  // can share a display name, and a sum is the last place to
                  // merge two of them. The "Unknown" fallback stays for the
                  // existing confirmation list, which item 122 already records
                  // as owed a fix; the sums block renders the unnamed case
                  // through its own key instead of printing this word.
                  id: s.trainer_principal_id,
                  name: nameById.get(s.trainer_principal_id) ?? "Unknown",
                  named: nameById.has(s.trainer_principal_id),
                  confirmed: s.trainer_principal_confirmed_at !== null,
                  approved: s.trainer_principal_approved_at !== null,
                  approvedAmountBani: s.trainer_principal_approved_amount_bani,
                  ...slotPay(s.id, "principal"),
                }
              : null,
            secundar: s.trainer_secundar_id
              ? {
                  id: s.trainer_secundar_id,
                  name: nameById.get(s.trainer_secundar_id) ?? "Unknown",
                  named: nameById.has(s.trainer_secundar_id),
                  confirmed: s.trainer_secundar_confirmed_at !== null,
                  approved: s.trainer_secundar_approved_at !== null,
                  approvedAmountBani: s.trainer_secundar_approved_amount_bani,
                  ...slotPay(s.id, "secundar"),
                }
              : null,
          };
        })}
        unpriceable={unpriceable}
        principalBonuses={(bonusRows ?? []).map((r) => {
          const entity = entityOfClient(r.client_id, r.bonus_date);
          return {
            trainerId: r.trainer_id,
            trainerName: nameById.get(r.trainer_id) ?? "Unknown",
            bonusDate: r.bonus_date,
            clientName: clientNameById.get(r.client_id) ?? "Unknown",
            entityId: entity.id,
            entityName: entity.name,
            entityUnlinked: entity.unlinked,
            bani: Math.round(Number(r.amount) * 100),
          };
        })}
        bonusesAvailable={bonusRows !== null}
        closedSnapshot={closedSnapshot}
        monthCorrections={monthCorrections}
      />
    </div>
  );
}
