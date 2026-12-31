-- 202612310001_no_attendance_or_lesson_plan_on_a_cancelled_workshop.sql
--
-- OPEN_ITEMS item 199, decided by Mihai 2026-12-31. On a CANCELLED workshop,
-- five functions now return 'session_cancelled' instead of writing:
--
--   app.rpc_update_session_attendance            (Înregistrează prezența)
--   app.rpc_propose_session_lesson_plan          (add a plan)
--   app.rpc_update_session_lesson_plan_delivered (delivered toggle)
--   app.rpc_remove_session_lesson_plan           (remove a plan)
--   app.rpc_decide_session_lesson_plan           (reviewer's accept / ask for changes)
--
-- WHY THESE FIVE. Attendance and a lesson plan are statements about what
-- happened in the room. On a workshop that did not take place they are
-- false. The group page already HID the plans section on a cancelled
-- workshop, but a direct call to any of the four plan functions worked on
-- one: hiding a screen is not a guard. Items 194 and 208 were the same lesson
-- (we guarded the path we thought of, not every path); this is the third time.
--
-- BOTH DIRECTIONS, as decided. Unlike the confirmation guard (202612290001),
-- where clearing stays allowed as the trainer's repair, here clearing
-- attendance, removing a plan, setting delivered=false and a reviewer's
-- decision are refused too. Mihai decided "refuz: prezența + cele 4 funcții".
-- What the symmetry costs was measured BEFORE building, 2026-12-31:
--   - 0 of the 7 cancelled sessions in any organization carry attendance_count;
--   - 0 session_lesson_plans rows exist in any organization.
-- So nothing is stranded today. If a plan was proposed before a later
-- cancellation, it now stays as it is. Whether removing it should be the one
-- exception (it withdraws a statement rather than making one) is named in
-- the item as Mihai's question, not decided here.
--
-- DELIBERATELY NOT CHANGED: app.rpc_update_session_allocation (Realocă).
-- It asserts nothing about delivery. It is also the one administrative way
-- to correct WHO travelled on a scoala_a_anulat_neanuntat workshop, a
-- cancellation that is paid. Refusing it would close the only way out of
-- that case (Mihai, 2026-12-31). db/tests/cancelled_session_assertions_guard.sql
-- asserts it still returns ok on a cancelled workshop, so a future refusal
-- "for consistency" fails the suite.
--
-- Also unchanged: rpc_correct_session_confirmation (Operations' correction,
-- the exit from the neanuntat case, see question 12) and
-- rpc_approve_session_pay (needs a confirmation already).
--
-- The guard runs after the caller checks and before the date and month
-- gates, so a refusal names the real reason.
--
-- Test: db/tests/cancelled_session_assertions_guard.sql, written first; it
-- failed 9 of 16 against the live schema, with its 7 controls passing.
-- Rollback: supabase/rollbacks/202612310001_..._rollback.sql restores the
-- five bodies and comments exactly as they were live on 2026-12-31.

create or replace function app.rpc_update_session_attendance(p_session_id uuid, p_attendance_count integer, p_experiment_delivered text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org uuid;
  v_session_date date;
  v_principal uuid;
  v_secundar uuid;
  v_status text;
  v_month_closed boolean;
begin
  select organization_id, session_date, trainer_principal_id, trainer_secundar_id, status
    into v_org, v_session_date, v_principal, v_secundar, v_status
  from public.sessions
  where id = p_session_id;

  if v_org is null then
    return 'not_found';
  end if;

  if v_principal is distinct from app.current_user_id() and v_secundar is distinct from app.current_user_id() then
    return 'not_assigned';
  end if;

  if not app.has_capability('mywork.*', v_org) then
    return 'not_assigned';
  end if;

  -- 202612310001: attendance on a workshop that did not take place is
  -- false, in either direction (item 199).
  if v_status = 'cancelled' then
    return 'session_cancelled';
  end if;

  -- Symmetric, like the cancellation guard above: nothing about
  -- attendance_count/experiment_delivered can be true yet for a workshop
  -- that has not happened, so there is no "clearing is always fine" case to
  -- carve out.
  if v_session_date > current_date then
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

  update public.sessions
    set attendance_count = p_attendance_count,
        experiment_delivered = p_experiment_delivered
    where id = p_session_id;

  return 'ok';
end;
$function$;

comment on function app.rpc_update_session_attendance(uuid, integer, text) is
  'Item 91, guards added 202610280001 (future) and 202612310001 (cancelled). Writes ONLY attendance_count/experiment_delivered. Row match (caller is trainer_principal_id or trainer_secundar_id) + mywork.* + not-cancelled + not-in-the-future + month-open. Returns: ok | not_found | not_assigned | session_cancelled | future_session | month_closed. Both `session_cancelled` and `future_session` fire for EITHER value including a null: nothing about attendance can be true on a workshop that did not or has not yet happened (item 199). Unlike the confirmation guards, there is no asymmetric "clearing is always allowed" case.';

create or replace function app.rpc_propose_session_lesson_plan(p_session_id uuid, p_lesson_plan_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org uuid;
  v_principal uuid;
  v_secundar uuid;
  v_status text;
  v_me uuid := app.current_user_id();
begin
  select organization_id, trainer_principal_id, trainer_secundar_id, status
    into v_org, v_principal, v_secundar, v_status
  from public.sessions
  where id = p_session_id;

  if v_org is null then
    return 'not_found';
  end if;

  if v_principal is distinct from v_me and v_secundar is distinct from v_me then
    return 'not_assigned';
  end if;

  if not app.has_capability('mywork.*', v_org) then
    return 'not_assigned';
  end if;

  -- 202612310001 (item 199): a plan is a statement about the room.
  if v_status = 'cancelled' then
    return 'session_cancelled';
  end if;

  if not exists (
    select 1 from public.lesson_plans lp
    where lp.id = p_lesson_plan_id and lp.organization_id = v_org
  ) then
    return 'plan_not_found';
  end if;

  insert into public.session_lesson_plans
    (organization_id, session_id, trainer_id, lesson_plan_id, status)
  values (v_org, p_session_id, v_me, p_lesson_plan_id, 'proposed')
  on conflict (session_id, trainer_id, lesson_plan_id) do nothing;

  return 'ok';
end;
$function$;

comment on function app.rpc_propose_session_lesson_plan(uuid, uuid) is
  'Item 117, re-pointed 2026-10-30 (item 179, B1) at the new one-to-many unique key: ADDS a plan rather than replacing whatever was there. Calling it again with the same plan is a harmless no-op; a DIFFERENT plan is a second, independent row. Row match + mywork.*. Refused with session_cancelled on a cancelled workshop (202612310001, item 199).';

create or replace function app.rpc_remove_session_lesson_plan(p_row_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org uuid;
  v_trainer uuid;
  v_status text;
begin
  select slp.organization_id, slp.trainer_id, s.status
    into v_org, v_trainer, v_status
  from public.session_lesson_plans slp
  join public.sessions s on s.id = slp.session_id
  where slp.id = p_row_id;

  if v_org is null then
    return 'not_found';
  end if;

  if v_trainer is distinct from app.current_user_id() then
    return 'not_assigned';
  end if;

  if not app.has_capability('mywork.*', v_org) then
    return 'not_assigned';
  end if;

  -- 202612310001 (item 199). Refused although removing withdraws rather
  -- than asserts: decided both directions; 0 plan rows exist anywhere.
  if v_status = 'cancelled' then
    return 'session_cancelled';
  end if;

  delete from public.session_lesson_plans where id = p_row_id;

  return 'ok';
end;
$function$;

comment on function app.rpc_remove_session_lesson_plan(uuid) is
  'Item 179 (B1): the trainer''s own retraction of ONE proposed/validated plan. Own row only (trainer_id = caller + mywork.*). Allowed at any plan status -- the trainer''s authority over their own proposal, same shape as the confirmation Undo control -- EXCEPT on a cancelled workshop, refused with session_cancelled (202612310001, item 199: decided in both directions).';

create or replace function app.rpc_update_session_lesson_plan_delivered(p_row_id uuid, p_delivered boolean)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org uuid;
  v_trainer uuid;
  v_session_id uuid;
  v_session_date date;
  v_status text;
  v_month_closed boolean;
begin
  select organization_id, trainer_id, session_id into v_org, v_trainer, v_session_id
  from public.session_lesson_plans
  where id = p_row_id;

  if v_org is null then
    return 'not_found';
  end if;

  if v_trainer is distinct from app.current_user_id() then
    return 'not_assigned';
  end if;

  if not app.has_capability('mywork.*', v_org) then
    return 'not_assigned';
  end if;

  select session_date, status into v_session_date, v_status from public.sessions where id = v_session_id;

  -- 202612310001 (item 199): delivered, either way, is a statement about the room.
  if v_status = 'cancelled' then
    return 'session_cancelled';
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

  update public.session_lesson_plans set delivered = p_delivered where id = p_row_id;

  return 'ok';
end;
$function$;

comment on function app.rpc_update_session_lesson_plan_delivered(uuid, boolean) is
  'Item 179 (B1): the trainer''s own correction of whether a proposed/validated plan was actually delivered. Own row + mywork.* + not-cancelled (202612310001, item 199) + month-open, same shape as app.rpc_update_session_attendance -- this is the same kind of post-workshop fact, recorded alongside it.';

create or replace function app.rpc_decide_session_lesson_plan(p_row_id uuid, p_status text, p_note text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org uuid;
  v_session_status text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_status not in ('validated', 'changes_requested') then
    return 'invalid_status';
  end if;

  select slp.organization_id, s.status into v_org, v_session_status
  from public.session_lesson_plans slp
  join public.sessions s on s.id = slp.session_id
  where slp.id = p_row_id;

  if v_org is null then
    return 'not_found';
  end if;

  if not app.has_capability('curriculum.validate', v_org) then
    return 'not_permitted';
  end if;

  -- 202612310001 (item 199): no review of a plan for a workshop that did
  -- not take place.
  if v_session_status = 'cancelled' then
    return 'session_cancelled';
  end if;

  -- Returned as its own code rather than left to the CHECK constraint, so the
  -- caller gets "say what to change" instead of a raw constraint-violation
  -- string. The CHECK stays as the backstop for any other write path.
  if p_status = 'changes_requested' and v_note is null then
    return 'note_required';
  end if;

  update public.session_lesson_plans
    set status = p_status,
        decision_note = v_note,
        decided_by = app.current_user_id(),
        decided_at = now(),
        -- A new decision is unseen by definition, including when it replaces
        -- an earlier one the trainer had already acknowledged.
        decision_seen_at = null
    where id = p_row_id;

  return 'ok';
end;
$function$;

comment on function app.rpc_decide_session_lesson_plan(uuid, text, text) is
  'Item 117. Catalina''s write: status + decided_by/decided_at/decision_note. Gated on has_capability(''curriculum.validate'') ALONE -- no is_platform_owner() branch, because that predicate reads the users column (false for Anca, who holds the role) and because has_capability already ORs it in. decided_by is taken from app.current_user_id(), never from a parameter. DELIBERATELY NOT month-gated, unlike app.rpc_update_session_attendance beside it: validation precedes delivery and feeds no pay figure. Refused with session_cancelled on a cancelled workshop (202612310001, item 199).';
