import { createClient } from "@/lib/supabase/server";
import { MyWorkClient } from "./my-work-client";
import { AccessDenied } from "@/components/ui/access-denied";
import { PlanDecisionsNotice } from "./plan-decisions-notice";
import type { PlanDecision } from "./plan-decisions-notice";

// The trainer's own view of their own work. Every figure here is
// readable by a trainer today with no schema change -- confirmed
// against the live policies before this was built, not assumed:
//   sessions      -- mywork.* AND (principal = me OR secundar = me)
//   groups        -- mywork.* AND a session in that group with me on it
//   payroll_periods -- mywork.* is an explicit branch (202609150001)
//   trainer_grade_assignments -- trainer_id = app.current_user_id() is
//                    its FIRST branch, so a trainer reads their own grade
//                    without holding any finance capability
//
// The grade RATE is not read here and deliberately not shown: that lives
// in trainer_grade_rates, which is finance-gated, and the grade level is
// the fact the trainer owns. This page shows what someone is, not what
// they are owed.
//
// CONFIRMED vs DELIVERED -- the one real modelling choice on this page.
// "Sessions confirmed" counts the viewer's OWN trainer_*_confirmed_at
// timestamp, never sessions.status. Those two already disagree in every
// row that exists: both live sessions are status='planned' with both
// trainers' confirmations set. sessions.status also allows a separate
// value literally called 'confirmed', so three different things could be
// read as "confirmed" and two of them are Operations' scheduling state,
// not the trainer's assertion. Confirmation is the trainer's own act,
// it's what pay follows (202609150002: "Pay follows this timestamp, not
// attendance_count or status"), and it's the only one of the three with
// an unambiguous meaning today. What "delivered" should mean is an open
// question for Anca -- and not one this page should answer by picking a
// column quietly.

type SessionRow = {
  id: string;
  group_id: string;
  session_date: string;
  start_time: string | null;
  status: string;
  duration_minutes: number | null;
  organization_id: string;
  trainer_principal_id: string | null;
  trainer_secundar_id: string | null;
  trainer_principal_confirmed_at: string | null;
  trainer_secundar_confirmed_at: string | null;
};

type GroupRow = { id: string; client_id: string; module: string; schedule_pattern: string | null };
type ClientRow = { id: string; name: string };
type PayrollPeriodRow = { period: string; closed_at: string | null };
type GradeRow = { grade_level: number };

export default async function MyWorkPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return <AccessDenied reasonKey="access_denied_not_signed_in" />;
  }

  const today = new Date();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);
  const todayIso = today.toISOString().slice(0, 10);

  // Convention §16: the school year runs 1 September - 31 August, labelled by
  // its starting year. Needed because "Groups assigned" used to count every
  // group the viewer had EVER been on, with no date bound at all -- a figure
  // that only grows, and that would still name a school somebody left two
  // years ago.
  const schoolYearStart = `${today.getUTCMonth() >= 8 ? today.getUTCFullYear() : today.getUTCFullYear() - 1}-09-01`;

  // RLS already scopes a trainer to their own sessions -- but an owner or
  // Operations viewer would get the whole org back, and this page's
  // labels all say "your". The explicit slot filter is what makes the
  // page honest for them too, rather than showing org-wide totals under
  // a first-person heading.
  const { data: sessions } = await supabase
    .from("sessions")
    .select(
      "id, group_id, session_date, start_time, status, duration_minutes, organization_id, trainer_principal_id, trainer_secundar_id, trainer_principal_confirmed_at, trainer_secundar_confirmed_at",
    )
    .or(`trainer_principal_id.eq.${user.id},trainer_secundar_id.eq.${user.id}`)
    .returns<SessionRow[]>();

  const mine = sessions ?? [];

  // Which timestamp is "mine" depends on which slot I hold on that row --
  // never the co-trainer's, which is a different person's assertion.
  const myConfirmedAt = (s: SessionRow) =>
    s.trainer_principal_id === user.id
      ? s.trainer_principal_confirmed_at
      : s.trainer_secundar_confirmed_at;

  const inThisMonth = (s: SessionRow) => s.session_date >= monthStart;

  const confirmedThisMonth = mine.filter((s) => inThisMonth(s) && myConfirmedAt(s) !== null).length;

  // A workshop that has not happened is not work done. Both figures below
  // used to count the future, which was harmless while the schedule stopped
  // a week out and became a lie the moment 202610200009 generated the year:
  // October's hours already counted 28 October, days before it ran.
  const hasHappened = (s: SessionRow) => s.session_date <= todayIso;
  const notCancelled = (s: SessionRow) => s.status !== "cancelled";

  // ONE list, read by BOTH the banner and "What's next" (OPEN_ITEMS item 199,
  // 2026-12-29). The banner used to filter on its own -- past-or-today and
  // unconfirmed, cancelled INCLUDED -- while the list below excluded
  // cancelled workshops. Cătălina saw "4 aren't confirmed" with nothing on the
  // screen to act on: the four were her autumn-break cancellations. A
  // cancelled workshop cannot be confirmed any more (202612290001), so it is
  // not owed, and the banner and the list now count the same rows because
  // they ARE the same rows.
  //
  // Only workshops that have already happened can be "missing" a
  // confirmation -- a workshop next week isn't late, so counting it would turn
  // a normal state into a warning.
  const owed = mine
    .filter((s) => s.session_date <= todayIso && notCancelled(s) && myConfirmedAt(s) === null)
    .sort((a, b) => a.session_date.localeCompare(b.session_date));

  // Bounded to the current school year, and cancelled workshops do not make
  // a group "assigned" -- a group whose only session this year was called off
  // is not work.
  const groupsAssigned = new Set(
    mine.filter((s) => s.session_date >= schoolYearStart && notCancelled(s)).map((s) => s.group_id),
  ).size;

  // Taught, not scheduled: happened, and not cancelled.
  const monthSessions = mine.filter((s) => inThisMonth(s) && hasHappened(s) && notCancelled(s));
  const minutesThisMonth = monthSessions.reduce((sum, s) => sum + (s.duration_minutes ?? 0), 0);
  const sessionsMissingDuration = monthSessions.filter((s) => s.duration_minutes === null).length;

  // ---- What is next, READ-ONLY ---------------------------------------------
  // The page's whole content used to be four numbers, with no route forward:
  // a trainer landing here saw counters and no way to reach the workshop they
  // had just taught. This list is the route -- it names the next few and links
  // into the group page, where the confirm button already lives.
  //
  // DELIBERATELY NO CONFIRM BUTTON HERE. That would be this page's first write
  // path, first pending state and first error surface, four days before the
  // first trainer ever signs in. The button stays where it is tested.
  //
  // CORRECTED 2026-10-28, found on Mihai's own phone walkthrough: this used to
  // be `session_date >= todayIso`, sorted ascending -- the chronologically
  // NEXT five, full stop. That buries the debt. The banner above already names
  // "N workshops aren't confirmed yet" (the past-or-today ones, `unconfirmed`
  // below) -- and the chronological list could show a fifth, future, fully
  // irrelevant workshop instead of either of them, which is exactly what
  // happened: a 10 November row sat here labelled "To confirm" while the two
  // actually-owed workshops (20 and 27 October) were nowhere on the card.
  //
  // "What's next" has to mean "what do you need to look at", not "what is
  // chronologically closest" -- the same correction item 161 already made to
  // this page's group-detail sibling (the overdue/today/upcoming bucket order
  // in group-detail-client.tsx). This list now mirrors that exact order
  // instead of quietly disagreeing with it: overdue debt first (oldest
  // first -- the longest-standing one), then today, then future. A future
  // row only appears here once every debt row and today's row are already
  // shown and there is still room in the five.
  //
  // 2026-12-29: the debt part of this list IS `owed` above (today's
  // unconfirmed workshop included, at its end), so the banner's number and
  // the "To confirm" rows cannot disagree. Today's already-confirmed workshop
  // still shows, after the debt, as before.
  const todayConfirmed = mine
    .filter((s) => s.session_date === todayIso && notCancelled(s) && myConfirmedAt(s) !== null)
    .sort((a, b) => a.session_date.localeCompare(b.session_date));
  const futureSessions = mine
    .filter((s) => s.session_date > todayIso && notCancelled(s))
    .sort((a, b) => a.session_date.localeCompare(b.session_date));

  // CORRECTED 2026-11-09 (item 161, found while preparing Cătălina's own
  // readiness check for item 186): the plafond of 5 used to apply to the
  // WHOLE list, so a sixth real overdue session dropped off this list while
  // the banner above still counted it -- the banner said "6", this list
  // showed 5, and the sixth was only reachable sideways through a co-group
  // card. Same two-liars-on-one-screen shape the 27 October correction
  // already named, reappeared here. Debt is actionable, not a preview: it
  // is never capped. Only the future rows -- the actual "what's next"
  // preview this plafond was always meant for -- fill whatever room is
  // left after every overdue and today's row is already shown.
  const upcomingSessions = [
    ...owed,
    ...todayConfirmed,
    ...futureSessions.slice(0, Math.max(0, 5 - owed.length - todayConfirmed.length)),
  ];

  const upcomingGroupIds = [...new Set(upcomingSessions.map((s) => s.group_id))];
  const { data: upcomingGroups } = upcomingGroupIds.length > 0
    ? await supabase
        .from("groups")
        .select("id, client_id, module, schedule_pattern")
        .in("id", upcomingGroupIds)
        .returns<GroupRow[]>()
    : { data: [] as GroupRow[] };
  const groupById = new Map((upcomingGroups ?? []).map((g) => [g.id, g]));

  // A trainer CAN read the clients behind their own groups (checked live, not
  // assumed: Lorina's session returns exactly one client row). Where RLS
  // legitimately filters it, the name resolves to null and the row renders
  // without a school rather than with an id -- item 66.
  const upcomingClientIds = [
    ...new Set((upcomingGroups ?? []).map((g) => g.client_id)),
  ];
  const { data: upcomingClients } = upcomingClientIds.length > 0
    ? await supabase
        .from("clients")
        .select("id, name")
        .in("id", upcomingClientIds)
        .returns<ClientRow[]>()
    : { data: [] as ClientRow[] };
  const clientNameById = new Map((upcomingClients ?? []).map((c) => [c.id, c.name]));

  const upcoming = upcomingSessions.map((s) => {
    const group = groupById.get(s.group_id);
    return {
      id: s.id,
      groupId: s.group_id,
      sessionDate: s.session_date,
      startTime: s.start_time,
      durationMinutes: s.duration_minutes,
      schoolName: group ? (clientNameById.get(group.client_id) ?? null) : null,
      module: group?.module ?? null,
      confirmed: myConfirmedAt(s) !== null,
      // The second half of the same finding: a future, unconfirmed row was
      // labelled "To confirm" here while the group page -- correctly -- said
      // "Not yet, you can confirm this on the day" for the identical row. Two
      // screens, one fact, opposite statements. The client now needs to tell
      // the two apart to say the true one.
      isFuture: s.session_date > todayIso,
    };
  });

  // Close state for the current month. mywork.* is an explicit branch on
  // this table's SELECT policy, so a trainer genuinely can read whether
  // their own month is closed -- that's what makes the unconfirmed
  // warning actionable rather than just alarming.
  const { data: periods } = await supabase
    .from("payroll_periods")
    .select("period, closed_at")
    .eq("period", monthStart)
    .returns<PayrollPeriodRow[]>();
  const monthClosed = (periods ?? []).some((p) => p.closed_at !== null);

  // Own-row branch on trainer_grade_assignments; most recent assignment
  // effective on or before today.
  const { data: grades } = await supabase
    .from("trainer_grade_assignments")
    .select("grade_level")
    .eq("trainer_id", user.id)
    .lte("effective_from", todayIso)
    .order("effective_from", { ascending: false })
    .limit(1)
    .returns<GradeRow[]>();

  // ---- Decisions on my proposed experiments, not yet acknowledged ----
  // "Unseen" is a comparison between two columns on the same row
  // (decision_seen_at vs decided_at), and PostgREST cannot filter one column
  // against another -- so the decided rows come back and the comparison
  // happens here. The volume makes that free: a trainer has one row per
  // session they are on, and only decided ones are fetched at all.
  //
  // Why the comparison rather than `decision_seen_at is null`: a second
  // decision on the same row (changes requested, re-proposed, validated again)
  // must notify again even though the trainer had acknowledged the first one.
  const { data: decisionRows } = await supabase
    .from("session_lesson_plans")
    .select("id, session_id, lesson_plan_id, status, decision_note, decided_at, decision_seen_at")
    .eq("trainer_id", user.id)
    .not("decided_at", "is", null)
    .returns<{
      id: string;
      session_id: string;
      lesson_plan_id: string;
      status: string;
      decision_note: string | null;
      decided_at: string;
      decision_seen_at: string | null;
    }[]>();

  const unseen = (decisionRows ?? []).filter(
    (r) => r.decision_seen_at === null || r.decision_seen_at < r.decided_at,
  );

  const sessionById = new Map(mine.map((s) => [s.id, s]));
  const unseenPlanIds = [...new Set(unseen.map((r) => r.lesson_plan_id))];
  const { data: unseenPlans } = unseenPlanIds.length > 0
    ? await supabase
        .from("lesson_plans")
        .select("id, canonical_title")
        .in("id", unseenPlanIds)
        .returns<{ id: string; canonical_title: string }[]>()
    : { data: [] as { id: string; canonical_title: string }[] };
  const planTitleById = new Map((unseenPlans ?? []).map((p) => [p.id, p.canonical_title]));

  const decisions: PlanDecision[] = unseen.flatMap((r) => {
    const session = sessionById.get(r.session_id);
    // A decided row whose session this viewer cannot see is not renderable --
    // and should not be, since the link to the group would 404 for them.
    if (!session) return [];
    return [{
      rowId: r.id,
      groupId: session.group_id,
      sessionDate: session.session_date,
      planTitle: planTitleById.get(r.lesson_plan_id) ?? "—",
      status: r.status,
      note: r.decision_note,
    }];
  });

  return (
    <div className="flex flex-col gap-page">
      {/* gap-page / gap-section from the four-value scale in globals.css:
          40px between the page's major blocks, 24px between sibling cards in
          one grid. Both were a flat 24px/16px, which made the three stat cards
          and the grade card below them read as one undifferentiated run. */}
      <PlanDecisionsNotice decisions={decisions} />
      <MyWorkClient
      hasAnySessions={mine.length > 0}
      confirmedThisMonth={confirmedThisMonth}
      unconfirmedCount={owed.length}
      monthClosed={monthClosed}
      monthStart={monthStart}
      groupsAssigned={groupsAssigned}
      minutesThisMonth={minutesThisMonth}
      sessionsMissingDuration={sessionsMissingDuration}
      gradeLevel={grades?.[0]?.grade_level ?? null}
      upcoming={upcoming}
      todayIso={todayIso}
      />
    </div>
  );
}
