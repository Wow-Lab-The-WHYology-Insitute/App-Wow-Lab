-- db/tests/confirmation_cancelled_guard.sql
-- WOW LAB OS: a trainer cannot CONFIRM a cancelled workshop, whatever the
-- cancellation category -- and CLEARING a confirmation on one is never
-- refused (OPEN_ITEMS item 199, Mihai 2026-12-29).
--
-- A confirmation is the trainer's statement "I taught this". A cancelled
-- workshop is the record saying it did not happen. Until this guard,
-- rpc_confirm_session_attendance checked only the date, so the group page's
-- Confirm button on a cancelled workshop wrote the contradiction (induced
-- 2026-12-07 with the walkthrough account, item 212).
--
-- NO EXCEPTION, NOT EVEN scoala_a_anulat_neanuntat (Mihai, 2026-12-29). That
-- category is still PAID, by app.calculate_session_pay's own rule (payable =
-- confirmed OR cancelled-without-notice). Who records "I went and the room was
-- empty" is question 12 to Anca, and it is not built. Operations' correction
-- path (rpc_correct_session_confirmation) is deliberately left as it is: it is
-- the route rule A already names for a person to resolve a contradiction.
--
-- §27 control: point 1 -- the same trainer, the same call, on a held workshop
-- in the same group, returns ok.

-- ============================================================================
-- Point 1 -- the trainer's own path.
-- ============================================================================
begin;
  select set_config('app.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('app.lorina', (select id::text from public.users where email = 'lorina.ciurusniuc@gmail.com'), true);

  do $$
  declare v_group uuid; v_held uuid; v_vacanta uuid; v_no_notice uuid; v_dirty uuid;
  begin
    select g.id into v_group from public.groups g
    join public.clients c on c.id = g.client_id
    where g.organization_id = current_setting('app.org')::uuid and c.name = 'Scoala Germana'
    limit 1;

    -- Yesterday, for the same reason confirmation_future_guard.sql gives:
    -- always past, always inside a month still open in practice.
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

    -- The paid category. Refused all the same.
    insert into public.sessions (organization_id, group_id, session_date, start_time,
                                 trainer_principal_id, status, duration_minutes, location_tier)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '17:20',
            current_setting('app.lorina')::uuid, 'planned', 50, 'bucuresti')
    returning id into v_no_notice;

    -- A cancelled workshop ALREADY confirmed -- the state the old RPC let a
    -- trainer write. Written directly, because the guard makes it unreachable
    -- through the RPC. 0 such rows exist in any organization (measured
    -- 2026-12-29), so this is the repair path kept open, not a cleanup.
    insert into public.sessions (organization_id, group_id, session_date, start_time,
                                 trainer_principal_id, status, duration_minutes, location_tier, trainer_principal_confirmed_at)
    values (current_setting('app.org')::uuid, v_group, current_date - 1, '18:15',
            current_setting('app.lorina')::uuid, 'planned', 50, 'bucuresti', now())
    returning id into v_dirty;

    perform set_config('app.s_held', v_held::text, true);
    perform set_config('app.s_vacanta', v_vacanta::text, true);
    perform set_config('app.s_no_notice', v_no_notice::text, true);
    perform set_config('app.s_dirty', v_dirty::text, true);
  end $$;

  -- Cancelled the real way, through rpc_cancel_session, as the Platform Owner
  -- (the same caller cancel_session_pay_rule.sql uses): the cancellation
  -- consistency CHECK wants all four cancellation columns, and cancelled_by is
  -- the caller.
  select set_config('request.jwt.claims', json_build_object('sub',
    (select id from public.users where email = 'anca.tanasescu@gmail.com'), 'role', 'authenticated')::text, true);
  select set_config('test.cancel_out', concat_ws(',',
    app.rpc_cancel_session(current_setting('app.s_vacanta')::uuid, 'vacanta', null),
    app.rpc_cancel_session(current_setting('app.s_no_notice')::uuid, 'scoala_a_anulat_neanuntat', null),
    app.rpc_cancel_session(current_setting('app.s_dirty')::uuid, 'vacanta', null)), true);

  select set_config('request.jwt.claims',
    json_build_object('sub', current_setting('app.lorina')::text, 'role', 'authenticated')::text, true);

  select set_config('test.held', app.rpc_confirm_session_attendance(current_setting('app.s_held')::uuid, true), true);
  select set_config('test.vacanta', app.rpc_confirm_session_attendance(current_setting('app.s_vacanta')::uuid, true), true);
  select set_config('test.no_notice', app.rpc_confirm_session_attendance(current_setting('app.s_no_notice')::uuid, true), true);
  select set_config('test.dirty_clear', app.rpc_confirm_session_attendance(current_setting('app.s_dirty')::uuid, false), true);

  select set_config('test.vacanta_null', (
    select trainer_principal_confirmed_at is null from public.sessions where id = current_setting('app.s_vacanta')::uuid
  )::text, true);
  select set_config('test.no_notice_null', (
    select trainer_principal_confirmed_at is null from public.sessions where id = current_setting('app.s_no_notice')::uuid
  )::text, true);
  select set_config('test.dirty_is_clear', (
    select trainer_principal_confirmed_at is null from public.sessions where id = current_setting('app.s_dirty')::uuid
  )::text, true);

  select 'fixture: the three workshops were cancelled through rpc_cancel_session' as check_name,
    current_setting('test.cancel_out') as actual, 'ok,ok,ok' as expected,
    current_setting('test.cancel_out') = 'ok,ok,ok' as pass
  union all
  select 'control: the same trainer confirms a HELD workshop in the same group',
    current_setting('test.held'), 'ok',
    current_setting('test.held') = 'ok'
  union all
  select 'a trainer CANNOT confirm a workshop cancelled for the holidays',
    current_setting('test.vacanta'), 'session_cancelled',
    current_setting('test.vacanta') = 'session_cancelled'
  union all
  select 'and the timestamp really was not written',
    current_setting('test.vacanta_null'), 'true',
    current_setting('test.vacanta_null')::boolean
  union all
  select 'NO EXCEPTION: not even scoala_a_anulat_neanuntat, the paid category (question 12 stays open)',
    current_setting('test.no_notice'), 'session_cancelled',
    current_setting('test.no_notice') = 'session_cancelled'
  union all
  select 'and that timestamp really was not written either',
    current_setting('test.no_notice_null'), 'true',
    current_setting('test.no_notice_null')::boolean
  union all
  select 'CLEARING a confirmation on a cancelled workshop is allowed -- it is the repair',
    current_setting('test.dirty_clear'), 'ok',
    current_setting('test.dirty_clear') = 'ok'
  union all
  select 'and the cancelled row really is clean afterwards',
    current_setting('test.dirty_is_clear'), 'true',
    current_setting('test.dirty_is_clear')::boolean;
rollback;

-- ============================================================================
-- Point 2 -- SABOTAGE CHECK. Restores 202610220001's body (date guard and
-- month gate intact, NO cancellation guard) and re-runs point 1's refusal
-- VERBATIM. Under it the trainer confirms the cancelled workshop, so `pass`
-- must flip to false.
-- ============================================================================
begin;
  select set_config('app.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('app.lorina', (select id::text from public.users where email = 'lorina.ciurusniuc@gmail.com'), true);

  create or replace function app.rpc_confirm_session_attendance(p_session_id uuid, p_confirmed boolean)
  returns text language plpgsql security definer set search_path = public, pg_temp as $sab$
  declare v_org uuid; v_session_date date; v_principal uuid; v_secundar uuid;
  begin
    select organization_id, session_date, trainer_principal_id, trainer_secundar_id
      into v_org, v_session_date, v_principal, v_secundar from public.sessions where id = p_session_id;
    if v_org is null then return 'not_found'; end if;
    if v_principal is distinct from app.current_user_id() and v_secundar is distinct from app.current_user_id()
      then return 'not_assigned'; end if;
    if p_confirmed and v_session_date > current_date then return 'future_session'; end if;
    update public.sessions
      set trainer_principal_confirmed_at = case when p_confirmed then now() else null end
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
  select set_config('test.vacanta', app.rpc_confirm_session_attendance(current_setting('app.s_vacanta')::uuid, true), true);

  select 'SABOTAGE: a trainer CANNOT confirm a workshop cancelled for the holidays, same assertion as point 1, cancellation guard removed' as check_name,
    current_setting('test.vacanta') as actual, 'session_cancelled' as expected,
    current_setting('test.vacanta') = 'session_cancelled' as pass;
rollback;
