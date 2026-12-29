-- A trainer cannot CONFIRM a cancelled workshop. No exception, no override
-- parameter. CLEARING a confirmation on one is never refused.
-- OPEN_ITEMS item 199 (points 4-5, the trainer's direction), Mihai 2026-12-29.
--
-- ===========================================================================
-- WHAT WAS WRONG
-- ===========================================================================
-- A confirmation is the trainer's statement "I taught this" (§19). A cancelled
-- workshop is the record saying it did not happen. rpc_confirm_session_attendance
-- checked only the date (202610220001) and the month (closed or not), so the
-- group page's Confirm button on a cancelled workshop wrote both statements
-- onto one row. Induced 2026-12-07 with the walkthrough account (item 212),
-- reported first by item 184 on Cătălina's real screen (the 4 autumn-break
-- workshops she was offered to confirm).
--
-- MEASURED BEFORE THIS MIGRATION (2026-12-29): 0 sessions are cancelled AND
-- confirmed, in every organization. wow-lab has 6 cancelled (all `vacanta`),
-- Test Org B 1. Nothing to report row by row, nothing cleaned up.
--
-- ===========================================================================
-- WHY NO EXCEPTION, NOT EVEN FOR scoala_a_anulat_neanuntat
-- ===========================================================================
-- Rule A (item 199, decided 2026-11-16) let confirmation and cancellation
-- coexist for that one category: the trainer went and found an empty room. It
-- was blocked on question 12 to Anca (WHO records that). Mihai, 2026-12-29: the
-- trainer's RPC refuses always; the empty-room case stays question 12, NOT
-- built here.
--
-- What that costs, checked rather than assumed:
--   * PAY: nothing. app.calculate_session_pay pays that category from the
--     cancellation itself (payable = confirmed OR cancelled-without-notice);
--     it does not read the confirmation (202610200003).
--   * APPROVAL: an approval needs a confirmation (the CHECK in 202611090002).
--     The one route left to confirm such a workshop is Operations'
--     rpc_correct_session_confirmation, DELIBERATELY UNCHANGED here: rule A
--     names it as the way a person resolves a contradiction.
--   * DATA: 0 sessions in that category exist anywhere today.
--
-- ===========================================================================
-- THE GUARD IS ASYMMETRIC, the same way the date guard is
-- ===========================================================================
--   SETTING (true)  on a cancelled workshop -> 'session_cancelled'
--   CLEARING (false) on a cancelled workshop -> allowed
-- "I did not teach this" is true about a cancelled workshop by definition, and
-- clearing is the only repair a trainer has for a contradiction written before
-- this guard.
--
-- Checked BEFORE the month gate, so the refusal names the real reason: a
-- cancelled workshop in a closed month is refused because it was cancelled,
-- not because the month is closed.
--
-- Test: db/tests/confirmation_cancelled_guard.sql (written first, failed 4 of
-- 8 against the live schema, controls passing; SABOTAGE restores the old body).

create or replace function app.rpc_confirm_session_attendance(
  p_session_id uuid,
  p_confirmed boolean
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_session_date date;
  v_status text;
  v_principal uuid;
  v_secundar uuid;
  v_is_principal boolean;
  v_is_secundar boolean;
  v_month_closed boolean;
begin
  select organization_id, session_date, status, trainer_principal_id, trainer_secundar_id
    into v_org, v_session_date, v_status, v_principal, v_secundar
  from public.sessions
  where id = p_session_id;

  if v_org is null then
    return 'not_found';
  end if;

  v_is_principal := (v_principal = app.current_user_id());
  v_is_secundar := (v_secundar = app.current_user_id());
  if not v_is_principal and not v_is_secundar then
    return 'not_assigned';
  end if;

  if not app.has_capability('mywork.*', v_org) then
    return 'not_assigned';
  end if;

  -- Setting only. A workshop that did not happen cannot be confirmed as
  -- taught; it is cancelled, not confirmed. No category is exempt (header).
  if p_confirmed and v_status = 'cancelled' then
    return 'session_cancelled';
  end if;

  -- Setting only -- clearing a confirmation on a future workshop is always
  -- allowed, and is how a mistake gets repaired (202610220001).
  if p_confirmed and v_session_date > current_date then
    return 'future_session';
  end if;

  select exists (
    select 1 from public.payroll_periods pp
    where pp.organization_id = v_org
      and pp.period = date_trunc('month', v_session_date::timestamptz)::date
      and pp.closed_at is not null
  ) into v_month_closed;

  if v_month_closed then
    return 'month_closed';
  end if;

  -- Exactly one of the two columns, chosen by which slot the CALLER holds --
  -- never both, never the caller's own non-slot, and there is no p_column
  -- parameter to ask with (item 91).
  if v_is_principal then
    update public.sessions
      set trainer_principal_confirmed_at = case when p_confirmed then now() else null end
      where id = p_session_id;
  else
    update public.sessions
      set trainer_secundar_confirmed_at = case when p_confirmed then now() else null end
      where id = p_session_id;
  end if;

  return 'ok';
end;
$$;

comment on function app.rpc_confirm_session_attendance(uuid, boolean) is
  'The trainer''s own confirmation that they taught a workshop. Writes exactly one of the two timestamp columns, chosen by which slot the CALLER holds (item 91 -- there is no column parameter to ask with). Returns: ok | not_found | not_assigned | session_cancelled | future_session | month_closed. `session_cancelled` (202612290001, item 199): p_confirmed is true on a cancelled workshop, ANY category, scoala_a_anulat_neanuntat included -- a workshop that did not happen is cancelled, not confirmed; who records "I went and the room was empty" is question 12 to Anca, not built. `future_session`: p_confirmed is true and session_date > current_date (202610220001). CLEARING a confirmation is never refused by either guard -- that asymmetry is what lets a trainer repair their own mistake.';
