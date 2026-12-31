-- db/tests/cancelled_session_assertions_guard.sql
-- WOW LAB OS: on a CANCELLED workshop, nobody records attendance and nobody
-- writes a lesson plan, through any of the five functions that do it
-- (OPEN_ITEMS item 199, Mihai 2026-12-31).
--
-- Attendance and a lesson plan are statements about what happened in the
-- room. On a workshop that did not take place they are false. The group page
-- already HID the plans section on a cancelled workshop, but a direct call to
-- any of the four plan functions worked on one: a hidden screen protects
-- nothing (the INSERT-vs-UPDATE lesson, items 194 and 208, a third time).
--
-- Refused in BOTH directions, as decided: clearing attendance, removing a
-- plan, setting delivered=false and a reviewer's decision are refused too.
-- Measured 2026-12-31: 0 of 7 cancelled sessions carry attendance_count, and
-- 0 session_lesson_plans rows exist in any organization, so nothing is
-- stranded by the symmetry.
--
-- DELIBERATELY NOT REFUSED, and not tested as refused here:
-- rpc_update_session_allocation (Realocă). It asserts nothing about delivery,
-- and it is the one administrative way to correct WHO travelled on a
-- scoala_a_anulat_neanuntat workshop (Mihai, 2026-12-31). Point 1's last
-- check asserts it still returns ok on a cancelled workshop, so a future
-- "for consistency" refusal fails this file.
--
-- Point 3 keeps the WAY OUT of the scoala_a_anulat_neanuntat case open:
-- Operations' correction, then approval, on a cancelled workshop (question
-- 12's operating guide in OPEN_ITEMS, and in CLAUDE.md).
--
-- §27 control: point 1 -- every refused call has the same call, by the same
-- caller, on a HELD workshop in the same group, returning ok.

-- ============================================================================
-- Point 1 -- attendance, the four plan functions, and Realocă.
-- ============================================================================
begin;
  select set_config('app.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('app.lorina', (select id::text from public.users where email = 'lorina.ciurusniuc@gmail.com'), true);
  select set_config('app.anca', (select id::text from public.users where email = 'anca.tanasescu@gmail.com'), true);
  select set_config('app.plan', (select id::text from public.lesson_plans
    where organization_id = (select id from public.organizations where slug = 'wow-lab') order by id limit 1), true);
  select set_config('app.plan2', (select id::text from public.lesson_plans
    where organization_id = (select id from public.organizations where slug = 'wow-lab') order by id offset 1 limit 1), true);

  do $$
  declare v_group uuid; v_held uuid; v_vacanta uuid; v_no_notice uuid; v_row uuid;
  begin
    select g.id into v_group from public.groups g
    join public.clients c on c.id = g.client_id
    where g.organization_id = current_setting('app.org')::uuid and c.name = 'Scoala Germana'
    limit 1;

    insert into public.sessions (organization_id, group_id, session_date, start_time,
                                 trainer_principal_id, status, duration_minutes, location_tier)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '15:30',
            current_setting('app.lorina')::uuid, 'delivered', 50, 'bucuresti')
    returning id into v_held;

    insert into public.sessions (organization_id, group_id, session_date, start_time,
                                 trainer_principal_id, status, duration_minutes, location_tier)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '16:25',
            current_setting('app.lorina')::uuid, 'planned', 50, 'bucuresti')
    returning id into v_vacanta;

    insert into public.sessions (organization_id, group_id, session_date, start_time,
                                 trainer_principal_id, status, duration_minutes, location_tier)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '17:20',
            current_setting('app.lorina')::uuid, 'planned', 50, 'bucuresti')
    returning id into v_no_notice;

    -- A plan row on the workshop that will be cancelled: the state a plan
    -- proposed BEFORE a later cancellation leaves behind. Written directly,
    -- because the guard makes it unreachable through the propose function.
    insert into public.session_lesson_plans (organization_id, session_id, trainer_id, lesson_plan_id, status)
    values (current_setting('app.org')::uuid, v_vacanta, current_setting('app.lorina')::uuid,
            current_setting('app.plan')::uuid, 'proposed')
    returning id into v_row;

    perform set_config('app.s_held', v_held::text, true);
    perform set_config('app.s_vacanta', v_vacanta::text, true);
    perform set_config('app.s_no_notice', v_no_notice::text, true);
    perform set_config('app.r_cancelled', v_row::text, true);
  end $$;

  -- Cancelled the real way, as the Platform Owner (the same caller
  -- confirmation_cancelled_guard.sql uses).
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.anca'), 'role', 'authenticated')::text, true);
  select set_config('test.cancel_out', concat_ws(',',
    app.rpc_cancel_session(current_setting('app.s_vacanta')::uuid, 'vacanta', null),
    app.rpc_cancel_session(current_setting('app.s_no_notice')::uuid, 'scoala_a_anulat_neanuntat', null)), true);

  -- ---- As Lorina, the assigned trainer ----
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.lorina'), 'role', 'authenticated')::text, true);

  -- Attendance.
  select set_config('test.att_held', app.rpc_update_session_attendance(current_setting('app.s_held')::uuid, 12, null), true);
  select set_config('test.att_vacanta', app.rpc_update_session_attendance(current_setting('app.s_vacanta')::uuid, 12, null), true);
  select set_config('test.att_no_notice', app.rpc_update_session_attendance(current_setting('app.s_no_notice')::uuid, 0, null), true);
  select set_config('test.att_clear', app.rpc_update_session_attendance(current_setting('app.s_vacanta')::uuid, null, null), true);

  -- Propose (the held one creates the control row the other three use).
  select set_config('test.prop_held', app.rpc_propose_session_lesson_plan(current_setting('app.s_held')::uuid, current_setting('app.plan')::uuid), true);
  select set_config('test.prop_cancelled', app.rpc_propose_session_lesson_plan(current_setting('app.s_vacanta')::uuid, current_setting('app.plan2')::uuid), true);
  select set_config('app.r_held', (select id::text from public.session_lesson_plans
    where session_id = current_setting('app.s_held')::uuid), true);

  -- Delivered.
  select set_config('test.deliv_held', app.rpc_update_session_lesson_plan_delivered(current_setting('app.r_held')::uuid, false), true);
  select set_config('test.deliv_cancelled', app.rpc_update_session_lesson_plan_delivered(current_setting('app.r_cancelled')::uuid, false), true);

  -- ---- As the Platform Owner, the reviewer ----
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.anca'), 'role', 'authenticated')::text, true);
  select set_config('test.dec_held', app.rpc_decide_session_lesson_plan(current_setting('app.r_held')::uuid, 'validated', null), true);
  select set_config('test.dec_cancelled', app.rpc_decide_session_lesson_plan(current_setting('app.r_cancelled')::uuid, 'validated', null), true);

  -- Realocă: deliberately NOT refused. Same trainer re-written, so the
  -- allocation is a no-op in substance; the point is the return code.
  select set_config('test.realloc_cancelled', app.rpc_update_session_allocation(
    current_setting('app.s_no_notice')::uuid, current_setting('app.lorina')::uuid, null), true);

  -- ---- Back to Lorina: remove ----
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.lorina'), 'role', 'authenticated')::text, true);
  select set_config('test.rem_held', app.rpc_remove_session_lesson_plan(current_setting('app.r_held')::uuid), true);
  select set_config('test.rem_cancelled', app.rpc_remove_session_lesson_plan(current_setting('app.r_cancelled')::uuid), true);

  -- What the rows really hold afterwards.
  select set_config('test.att_vacanta_null', (select (attendance_count is null)::text from public.sessions where id = current_setting('app.s_vacanta')::uuid), true);
  select set_config('test.att_no_notice_null', (select (attendance_count is null)::text from public.sessions where id = current_setting('app.s_no_notice')::uuid), true);
  select set_config('test.plan_rows_cancelled', (select count(*)::text from public.session_lesson_plans where session_id = current_setting('app.s_vacanta')::uuid), true);
  select set_config('test.r_cancelled_untouched', (select (status = 'proposed' and delivered and decided_at is null)::text
    from public.session_lesson_plans where id = current_setting('app.r_cancelled')::uuid), true);

  select 'fixture: two workshops cancelled through rpc_cancel_session' as check_name,
    current_setting('test.cancel_out') as actual, 'ok,ok' as expected,
    current_setting('test.cancel_out') = 'ok,ok' as pass
  union all
  select 'control: attendance on a HELD workshop', current_setting('test.att_held'), 'ok', current_setting('test.att_held') = 'ok'
  union all
  select 'attendance on a workshop cancelled for the holidays is refused', current_setting('test.att_vacanta'), 'session_cancelled', current_setting('test.att_vacanta') = 'session_cancelled'
  union all
  select 'attendance on scoala_a_anulat_neanuntat is refused too (the trainer was there, the children were not)', current_setting('test.att_no_notice'), 'session_cancelled', current_setting('test.att_no_notice') = 'session_cancelled'
  union all
  select 'CLEARING attendance on a cancelled workshop is refused too (decided both directions)', current_setting('test.att_clear'), 'session_cancelled', current_setting('test.att_clear') = 'session_cancelled'
  union all
  select 'and no attendance was written on either cancelled workshop',
    current_setting('test.att_vacanta_null') || ',' || current_setting('test.att_no_notice_null'), 'true,true',
    current_setting('test.att_vacanta_null') || ',' || current_setting('test.att_no_notice_null') = 'true,true'
  union all
  select 'control: proposing a plan on a HELD workshop', current_setting('test.prop_held'), 'ok', current_setting('test.prop_held') = 'ok'
  union all
  select 'proposing a plan on a cancelled workshop is refused', current_setting('test.prop_cancelled'), 'session_cancelled', current_setting('test.prop_cancelled') = 'session_cancelled'
  union all
  select 'control: delivered on a HELD workshop''s plan', current_setting('test.deliv_held'), 'ok', current_setting('test.deliv_held') = 'ok'
  union all
  select 'delivered on a cancelled workshop''s plan is refused', current_setting('test.deliv_cancelled'), 'session_cancelled', current_setting('test.deliv_cancelled') = 'session_cancelled'
  union all
  select 'control: a reviewer''s decision on a HELD workshop''s plan', current_setting('test.dec_held'), 'ok', current_setting('test.dec_held') = 'ok'
  union all
  select 'a reviewer''s decision on a cancelled workshop''s plan is refused', current_setting('test.dec_cancelled'), 'session_cancelled', current_setting('test.dec_cancelled') = 'session_cancelled'
  union all
  select 'control: removing a HELD workshop''s plan', current_setting('test.rem_held'), 'ok', current_setting('test.rem_held') = 'ok'
  union all
  select 'removing a cancelled workshop''s plan is refused', current_setting('test.rem_cancelled'), 'session_cancelled', current_setting('test.rem_cancelled') = 'session_cancelled'
  union all
  select 'and the cancelled workshop still has exactly its one plan row, untouched',
    current_setting('test.plan_rows_cancelled') || ',' || current_setting('test.r_cancelled_untouched'), '1,true',
    current_setting('test.plan_rows_cancelled') || ',' || current_setting('test.r_cancelled_untouched') = '1,true'
  union all
  select 'NOT REFUSED, on purpose: Realocă on a cancelled (neanuntat) workshop still returns ok -- the one way to correct who travelled',
    current_setting('test.realloc_cancelled'), 'ok', current_setting('test.realloc_cancelled') = 'ok';
rollback;

-- ============================================================================
-- Point 2 -- SABOTAGE CHECK. Restores 202610280001's attendance body (date
-- guard and month gate intact, NO cancellation guard) and re-runs point 1's
-- holiday refusal VERBATIM. Under it the trainer records attendance on the
-- cancelled workshop, so `pass` must flip to false.
-- ============================================================================
begin;
  select set_config('app.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('app.lorina', (select id::text from public.users where email = 'lorina.ciurusniuc@gmail.com'), true);

  create or replace function app.rpc_update_session_attendance(p_session_id uuid, p_attendance_count integer, p_experiment_delivered text)
  returns text language plpgsql security definer set search_path = public, pg_temp as $sab$
  declare v_org uuid; v_session_date date; v_principal uuid; v_secundar uuid;
  begin
    select organization_id, session_date, trainer_principal_id, trainer_secundar_id
      into v_org, v_session_date, v_principal, v_secundar from public.sessions where id = p_session_id;
    if v_org is null then return 'not_found'; end if;
    if v_principal is distinct from app.current_user_id() and v_secundar is distinct from app.current_user_id()
      then return 'not_assigned'; end if;
    if not app.has_capability('mywork.*', v_org) then return 'not_assigned'; end if;
    if v_session_date > current_date then return 'future_session'; end if;
    update public.sessions set attendance_count = p_attendance_count, experiment_delivered = p_experiment_delivered
      where id = p_session_id;
    return 'ok';
  end; $sab$;

  do $$
  declare v_group uuid; v_vacanta uuid;
  begin
    select g.id into v_group from public.groups g
    join public.clients c on c.id = g.client_id
    where g.organization_id = current_setting('app.org')::uuid and c.name = 'Scoala Germana' limit 1;
    insert into public.sessions (organization_id, group_id, session_date, start_time,
                                 trainer_principal_id, status, duration_minutes, location_tier)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '16:25',
            current_setting('app.lorina')::uuid, 'planned', 50, 'bucuresti')
    returning id into v_vacanta;
    perform set_config('app.s_vacanta', v_vacanta::text, true);
  end $$;

  select set_config('request.jwt.claims', json_build_object('sub',
    (select id from public.users where email = 'anca.tanasescu@gmail.com'), 'role', 'authenticated')::text, true);
  select app.rpc_cancel_session(current_setting('app.s_vacanta')::uuid, 'vacanta', null);

  select set_config('request.jwt.claims',
    json_build_object('sub', current_setting('app.lorina')::text, 'role', 'authenticated')::text, true);
  select set_config('test.att_vacanta', app.rpc_update_session_attendance(current_setting('app.s_vacanta')::uuid, 12, null), true);

  select 'SABOTAGE: attendance on a workshop cancelled for the holidays is refused, same assertion as point 1, cancellation guard removed' as check_name,
    current_setting('test.att_vacanta') as actual, 'session_cancelled' as expected,
    current_setting('test.att_vacanta') = 'session_cancelled' as pass;
rollback;

-- ============================================================================
-- Point 3 -- THE WAY OUT of the scoala_a_anulat_neanuntat case stays open
-- (question 12's operating guide, OPEN_ITEMS). The trainer travelled, the
-- school gave no notice, the workshop is PAID. The trainer cannot confirm it
-- (202612290001); Operations' correction then approval must still work, and
-- the row must stay cancelled. A guard added "for consistency" to
-- rpc_correct_session_confirmation or rpc_approve_session_pay fails here.
-- Induced first by hand 2026-12-31 (119,00 lei frozen); same calls.
-- ============================================================================
begin;
  select set_config('app.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('app.lorina', (select id::text from public.users where email = 'lorina.ciurusniuc@gmail.com'), true);
  select set_config('app.anca', (select id::text from public.users where email = 'anca.tanasescu@gmail.com'), true);
  select set_config('app.ops', (select id::text from public.users where email = 'test+catalina@wowlab.dev'), true);
  do $$
  declare v_group uuid; v_s uuid;
  begin
    select g.id into v_group from public.groups g join public.clients c on c.id = g.client_id
    where g.organization_id = current_setting('app.org')::uuid and c.name = 'Scoala Germana' limit 1;
    insert into public.sessions (organization_id, group_id, session_date, start_time, trainer_principal_id, status, duration_minutes, location_tier)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '16:25', current_setting('app.lorina')::uuid, 'planned', 50, 'bucuresti')
    returning id into v_s;
    perform set_config('app.s', v_s::text, true);
  end $$;

  -- Step 1: cancelled as "no notice" (Platform Owner; no screen does this).
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.anca'), 'role', 'authenticated')::text, true);
  select set_config('t.cancel', app.rpc_cancel_session(current_setting('app.s')::uuid, 'scoala_a_anulat_neanuntat', 'probe'), true);
  select set_config('t.pay_bani', round(app.calculate_session_pay(current_setting('app.s')::uuid, current_setting('app.lorina')::uuid) * 100)::text, true);

  -- Why the usual path fails: the trainer's own confirmation is refused.
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.lorina'), 'role', 'authenticated')::text, true);
  select set_config('t.trainer_confirm', app.rpc_confirm_session_attendance(current_setting('app.s')::uuid, true), true);

  -- Step 3: Operations' correction (Platform Owner holds finance.operations.*).
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.anca'), 'role', 'authenticated')::text, true);
  select set_config('t.correct', app.rpc_correct_session_confirmation(current_setting('app.s')::uuid, true, false), true);

  -- Step 4: approval (the Operations Manager test account).
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('app.ops'), 'role', 'authenticated')::text, true);
  select set_config('t.approve', (select string_agg(status || ':' || coalesce(amount_bani::text, 'null'), ',')
    from app.rpc_approve_session_pay(array[current_setting('app.s')::uuid])), true);
  select set_config('t.row', (select status || '|' || (trainer_principal_confirmed_at is not null)::text
    from public.sessions where id = current_setting('app.s')::uuid), true);

  select 'fixture: the workshop is cancelled as scoala_a_anulat_neanuntat, and it is priced above zero' as check_name,
    current_setting('t.cancel') || ',' || (current_setting('t.pay_bani')::int > 0)::text as actual, 'ok,true' as expected,
    current_setting('t.cancel') || ',' || (current_setting('t.pay_bani')::int > 0)::text = 'ok,true' as pass
  union all
  select 'control: the trainer''s own confirmation is refused (why the guide exists)',
    current_setting('t.trainer_confirm'), 'session_cancelled', current_setting('t.trainer_confirm') = 'session_cancelled'
  union all
  select 'THE WAY OUT, step 3: Operations'' correction on a cancelled workshop returns ok',
    current_setting('t.correct'), 'ok', current_setting('t.correct') = 'ok'
  union all
  select 'THE WAY OUT, step 4: approval freezes exactly the priced amount',
    current_setting('t.approve'), 'approved:' || current_setting('t.pay_bani'),
    current_setting('t.approve') = 'approved:' || current_setting('t.pay_bani')
  union all
  select 'and the workshop stays cancelled, now confirmed by the correction',
    current_setting('t.row'), 'cancelled|true', current_setting('t.row') = 'cancelled|true';
rollback;
