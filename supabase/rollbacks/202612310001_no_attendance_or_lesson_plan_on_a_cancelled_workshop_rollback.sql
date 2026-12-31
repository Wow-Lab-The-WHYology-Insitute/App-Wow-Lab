-- Rollback of 202612310001: restores the five function bodies and comments exactly as they were
-- live on 2026-12-31 (dumped with pg_get_functiondef / obj_description before the migration).

CREATE OR REPLACE FUNCTION app.rpc_decide_session_lesson_plan(p_row_id uuid, p_status text, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_status not in ('validated', 'changes_requested') then
    return 'invalid_status';
  end if;

  select organization_id into v_org
  from public.session_lesson_plans
  where id = p_row_id;

  if v_org is null then
    return 'not_found';
  end if;

  if not app.has_capability('curriculum.validate', v_org) then
    return 'not_permitted';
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
comment on function app.rpc_decide_session_lesson_plan(uuid, text, text) is 'Item 117. Catalina''s write: status + decided_by/decided_at/decision_note. Gated on has_capability(''curriculum.validate'') ALONE -- no is_platform_owner() branch, because that predicate reads the users column (false for Anca, who holds the role) and because has_capability already ORs it in. decided_by is taken from app.current_user_id(), never from a parameter. DELIBERATELY NOT month-gated, unlike app.rpc_update_session_attendance beside it: validation precedes delivery and feeds no pay figure.';

CREATE OR REPLACE FUNCTION app.rpc_propose_session_lesson_plan(p_session_id uuid, p_lesson_plan_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_principal uuid;
  v_secundar uuid;
  v_me uuid := app.current_user_id();
begin
  select organization_id, trainer_principal_id, trainer_secundar_id
    into v_org, v_principal, v_secundar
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
comment on function app.rpc_propose_session_lesson_plan(uuid, uuid) is 'Item 117, re-pointed 2026-10-30 (item 179, B1) at the new one-to-many unique key: ADDS a plan rather than replacing whatever was there. Calling it again with the same plan is a harmless no-op; a DIFFERENT plan is a second, independent row. Row match + mywork.*, unchanged.';

CREATE OR REPLACE FUNCTION app.rpc_remove_session_lesson_plan(p_row_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_trainer uuid;
begin
  select organization_id, trainer_id into v_org, v_trainer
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

  delete from public.session_lesson_plans where id = p_row_id;

  return 'ok';
end;
$function$;
comment on function app.rpc_remove_session_lesson_plan(uuid) is 'Item 179 (B1): the trainer''s own retraction of ONE proposed/validated plan. Own row only (trainer_id = caller + mywork.*). Allowed at any status -- the trainer''s authority over their own proposal, same shape as the confirmation Undo control.';

CREATE OR REPLACE FUNCTION app.rpc_update_session_attendance(p_session_id uuid, p_attendance_count integer, p_experiment_delivered text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_session_date date;
  v_principal uuid;
  v_secundar uuid;
  v_month_closed boolean;
begin
  select organization_id, session_date, trainer_principal_id, trainer_secundar_id
    into v_org, v_session_date, v_principal, v_secundar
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

  -- THE NEW GUARD. Unlike the confirmation guard, symmetric: nothing about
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
comment on function app.rpc_update_session_attendance(uuid, integer, text) is 'Item 91, guard added 202610280001. Writes ONLY attendance_count/experiment_delivered. Row match (caller is trainer_principal_id or trainer_secundar_id) + mywork.* + not-in-the-future + month-open. Returns: ok | not_found | not_assigned | future_session | month_closed. `future_session` fires whenever session_date > current_date, for EITHER value including a null -- unlike the confirmation guard (202610220001), there is no asymmetric "clearing is always allowed" case: nothing about attendance can be true, or need clearing, before the workshop happens.';

CREATE OR REPLACE FUNCTION app.rpc_update_session_lesson_plan_delivered(p_row_id uuid, p_delivered boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_trainer uuid;
  v_session_id uuid;
  v_session_date date;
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

  select session_date into v_session_date from public.sessions where id = v_session_id;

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
comment on function app.rpc_update_session_lesson_plan_delivered(uuid, boolean) is 'Item 179 (B1): the trainer''s own correction of whether a proposed/validated plan was actually delivered. Own row + mywork.* + month-open, same shape as app.rpc_update_session_attendance -- this is the same kind of post-workshop fact, recorded alongside it.';
