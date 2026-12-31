// Stable error strings for confirmSessionAttendance/updateSessionAttendance
// (actions.ts). Pulled into their own module, not exported from actions.ts
// directly -- a "use server" file may only export async functions, so a
// plain string constant needed a home outside it. group-detail-client.tsx
// imports these to show the translated (RO/EN) message instead of the raw
// English fallback; actions.ts imports them to return the same string it's
// matched against, so the two can never drift apart.
//
// Renamed from session-confirmation-errors.ts: SESSION_CONFIRMATION_
// NOT_ASSIGNED_ERROR's wording ("requires being the assigned trainer for
// this session") is generic enough to be correct for either write, so
// updateSessionAttendance reuses it rather than duplicating an identical
// string -- only the month-closed case needed its own wording per write,
// since "your confirmation" doesn't fit attendance.
export const SESSION_CONFIRMATION_MONTH_CLOSED_ERROR =
  "This month is closed. You can no longer change your confirmation.";
export const SESSION_ATTENDANCE_MONTH_CLOSED_ERROR =
  "This month is closed. You can no longer change attendance for this workshop.";
export const SESSION_CONFIRMATION_NOT_ASSIGNED_ERROR =
  "Not permitted (requires being the assigned trainer for this workshop).";

// 202610220001's new return code, on BOTH confirmation paths. The wording
// names the fact rather than the rule -- "has not happened yet" is something
// the reader can check against their own calendar, while "future-dated
// confirmations are not permitted" asks them to trust a policy. Same reason
// the closed-month string says what is closed rather than which gate fired.
export const SESSION_CONFIRMATION_FUTURE_ERROR =
  "This workshop has not happened yet. You can confirm it on the day.";

// 202612290001 (OPEN_ITEMS item 199): setting a confirmation on a cancelled
// workshop, any category. Names what is correct, not the rule that fired.
export const SESSION_CONFIRMATION_CANCELLED_ERROR =
  "This workshop is cancelled. A workshop that did not take place is cancelled, not confirmed.";

// 202612310001 (OPEN_ITEMS item 199): attendance and the four lesson-plan
// writes on a cancelled workshop. One sentinel for all five, because the
// fact is the same: nothing is recorded about a room that did not happen.
export const SESSION_CANCELLED_WRITE_ERROR =
  "This workshop is cancelled. Attendance and lesson plans are not recorded on a workshop that did not take place.";

// 202610280001's return code on app.rpc_update_session_attendance. Same
// wording shape as SESSION_CONFIRMATION_FUTURE_ERROR, but its own sentinel
// -- "record attendance" and "confirm" are different acts with different
// RPCs, and the two must stay independently matchable even though today
// they'd read almost the same.
export const SESSION_ATTENDANCE_FUTURE_ERROR =
  "This workshop has not happened yet. You can record attendance on the day.";

// 202611170001 (OPEN_ITEMS item 196): the group's language or workshop type
// feeds pay, and this group has confirmed, not-yet-approved workshops whose
// pay the change would move. The database refuses it (P0W01) unless it
// carries a confirmed impact statement -- a path that exists as an RPC
// (rpc_preview/apply_group_pay_change) and has NO screen yet. Says what is
// protected, not which gate fired, like the strings above.
export const GROUP_PAY_CHANGE_NEEDS_STATEMENT_ERROR =
  "This change would alter the pay of workshops already confirmed in this group.";
