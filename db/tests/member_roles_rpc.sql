-- db/tests/member_roles_rpc.sql
-- Written first and run FAILING against the live schema (2026-12-03), before
-- app.rpc_set_member_roles existed (OPEN_ITEMS item 210, Mihai: variant (c)).
--
-- What the RPC must give, all three at once:
--   * ATOMICITY: DELETE + INSERT + audit_log in one transaction. A failure
--     anywhere leaves the person's roles exactly as they were (point 4).
--   * THE AUTHOR VERIFIED BY THE DATABASE: assigned_by, audit_log's actor
--     and row_history's actor all come from the caller's own JWT
--     (app.current_user_id()), never from a parameter (points 1, 9).
--   * ITS OWN GATE: the same predicate as user_org_roles' INSERT policy
--     (is_platform_owner() or org.members.manage in that organization),
--     because a DEFINER function bypasses RLS (points 2, 3, 8).
--
-- Fixtures: test+owner-a (Organization Owner, wow-lab), test+trainer-a and
-- test+trainer-b (Trainer, wow-lab), test+user-b (Organization Owner,
-- wow-lab-test-b). Every block is BEGIN/ROLLBACK.

-- ============================================================================
-- Point 1 -- CONTROL, and the verified author. An owner sets trainer-a's
-- roles to {Trainer, Evaluator}: 'ok'; exactly those rows; assigned_by, the
-- audit_log actor and the row_history actor of the replaced row are all the
-- caller.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('test.trainer', (select id::text from public.roles where name = 'Trainer'), true);
  select set_config('test.evaluator', (select id::text from public.roles where name = 'Evaluator'), true);
  create temp table before_rows on commit drop as
  select id from public.user_org_roles
  where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid;
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'result', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[current_setting('test.trainer')::uuid, current_setting('test.evaluator')::uuid], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'CONTROL: an owner setting a member''s roles is accepted' as check_name,
    (select v from r) as actual, 'ok' as expected, (select v from r) = 'ok' as pass
  union all
  select 'the member holds exactly the roles asked for, all with assigned_by = the caller',
    (select string_agg(ro.name || '/' || (x.assigned_by = current_setting('test.me')::uuid)::text, ',' order by ro.name)
       from public.user_org_roles x join public.roles ro on ro.id = x.role_id
       where x.organization_id = current_setting('test.org')::uuid and x.user_id = current_setting('test.target')::uuid),
    'Evaluator/true,Trainer/true',
    (select string_agg(ro.name || '/' || (x.assigned_by = current_setting('test.me')::uuid)::text, ',' order by ro.name)
       from public.user_org_roles x join public.roles ro on ro.id = x.role_id
       where x.organization_id = current_setting('test.org')::uuid and x.user_id = current_setting('test.target')::uuid) = 'Evaluator/true,Trainer/true'
  union all
  select 'one audit_log row, in the same transaction, actor = the caller (from the JWT)',
    (select count(*)::text || '/' || coalesce(bool_and(actor_user_id = current_setting('test.me')::uuid)::text, 'none')
       from public.audit_log where target_id = current_setting('test.target')::uuid and created_at = now() and event_type = 'user.roles_updated'),
    '1/true',
    (select count(*)::text || '/' || coalesce(bool_and(actor_user_id = current_setting('test.me')::uuid)::text, 'none')
       from public.audit_log where target_id = current_setting('test.target')::uuid and created_at = now() and event_type = 'user.roles_updated') = '1/true'
  union all
  select 'row_history records the replaced assignment with actor = the caller, not NULL',
    (select count(*)::text || '/' || coalesce(bool_and(actor_user_id = current_setting('test.me')::uuid)::text, 'none')
       from public.row_history where table_name = 'user_org_roles' and changed_at = now() and row_id in (select id from before_rows)),
    (select count(*) from before_rows)::text || '/true',
    (select count(*)::text || '/' || coalesce(bool_and(actor_user_id = current_setting('test.me')::uuid)::text, 'none')
       from public.row_history where table_name = 'user_org_roles' and changed_at = now() and row_id in (select id from before_rows))
      = (select count(*) from before_rows)::text || '/true';
rollback;

-- ============================================================================
-- Point 2 -- PROBE: a Trainer (no org.members.manage) setting another
-- member's roles is refused, and nothing changed: no row, no audit entry.
-- §27 control: point 1
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-b@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table before_rows on commit drop as
  select id from public.user_org_roles
  where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid;
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'result', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Organization Owner')], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'a Trainer setting another member''s roles is refused (not_permitted)' as check_name,
    (select v from r) as actual, 'not_permitted' as expected, (select v from r) = 'not_permitted' as pass
  union all
  select 'after the refusal the member''s assignments are the same rows, and no audit entry was written',
    (select count(*) from public.user_org_roles x where x.organization_id = current_setting('test.org')::uuid
       and x.user_id = current_setting('test.target')::uuid and x.id in (select id from before_rows))::text
      || '/' || (select count(*) from public.audit_log where target_id = current_setting('test.target')::uuid and created_at = now())::text,
    (select count(*) from before_rows)::text || '/0',
    (select count(*) from public.user_org_roles x where x.organization_id = current_setting('test.org')::uuid
       and x.user_id = current_setting('test.target')::uuid and x.id in (select id from before_rows))::text
      || '/' || (select count(*) from public.audit_log where target_id = current_setting('test.target')::uuid and created_at = now())::text
      = (select count(*) from before_rows)::text || '/0';
rollback;

-- ============================================================================
-- Point 3 -- PROBE, cross-org: Org B's owner setting roles in wow-lab is
-- refused. CONTROL, same caller and same target, in Org B: accepted.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+user-b@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org_a', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('test.org_b', (select id::text from public.organizations where slug = 'wow-lab-test-b'), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'probe', public.rpc_set_member_roles(current_setting('test.org_a')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Organization Owner')], 'user.roles_updated');
  insert into r select 'control', public.rpc_set_member_roles(current_setting('test.org_b')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Trainer')], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'CONTROL: Org B''s owner setting the same member''s roles in Org B is accepted' as check_name,
    (select v from r where k = 'control') as actual, 'ok' as expected, (select v from r where k = 'control') = 'ok' as pass
  union all
  select 'Org B''s owner setting roles in wow-lab is refused (not_permitted)',
    (select v from r where k = 'probe'), 'not_permitted', (select v from r where k = 'probe') = 'not_permitted';
rollback;

-- ============================================================================
-- Point 4 -- ATOMICITY, induced. The second role id does not exist, so the
-- INSERT fails AFTER the DELETE has run inside the function. The whole call
-- fails (23503), and the member keeps the very same assignment rows, with no
-- audit entry. CONTROL in the block: the same call with valid ids, then 'ok'.
-- This is the case the three-request path could not survive: DELETE done,
-- INSERT failed, the person left with no role and no membership.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table before_rows on commit drop as
  select id from public.user_org_roles
  where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid;
  grant all on before_rows to authenticated;
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  do $$
  begin
    insert into r select 'broken', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
      array[(select id from public.roles where name = 'Evaluator'), '00000000-0000-0000-0000-0000000000ff'::uuid], 'user.roles_updated');
  exception when others then insert into r values ('broken', 'failed ' || sqlstate);
  end $$;
  insert into r select 'after', (select count(*) from public.user_org_roles x where x.organization_id = current_setting('test.org')::uuid
       and x.user_id = current_setting('test.target')::uuid and x.id in (select id from before_rows))::text
     || '/' || (select count(*) from public.user_org_roles x where x.organization_id = current_setting('test.org')::uuid
       and x.user_id = current_setting('test.target')::uuid)::text;
  insert into r select 'control', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Evaluator')], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'CONTROL: the same call with valid role ids is accepted' as check_name,
    (select v from r where k = 'control') as actual, 'ok' as expected, (select v from r where k = 'control') = 'ok' as pass
  union all
  select 'a call whose INSERT fails after its DELETE fails as a whole (23503)',
    (select v from r where k = 'broken'), 'failed 23503', (select v from r where k = 'broken') = 'failed 23503'
  union all
  select 'after the failed call the member keeps the same assignment rows, and only those',
    (select v from r where k = 'after'), (select count(*)::text || '/' || count(*)::text from before_rows),
    (select v from r where k = 'after') = (select count(*)::text || '/' || count(*)::text from before_rows)
  union all
  select 'the failed call left no audit entry (one entry: the control''s)',
    (select count(*)::text from public.audit_log where target_id = current_setting('test.target')::uuid and created_at = now()),
    '1',
    (select count(*) from public.audit_log where target_id = current_setting('test.target')::uuid and created_at = now()) = 1;
rollback;

-- ============================================================================
-- Point 5 -- PROBE: no signed-in caller (no JWT subject) is refused
-- (not_signed_in): there is no one to record as the author.
-- CONTROL in the block: the same call with the owner's JWT, 'ok'.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'probe', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Trainer')], 'user.roles_updated');
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  insert into r select 'control', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Trainer')], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'CONTROL: the same call with a signed-in owner is accepted' as check_name,
    (select v from r where k = 'control') as actual, 'ok' as expected, (select v from r where k = 'control') = 'ok' as pass
  union all
  select 'a call with no signed-in caller is refused (not_signed_in)',
    (select v from r where k = 'probe'), 'not_signed_in', (select v from r where k = 'probe') = 'not_signed_in';
rollback;

-- ============================================================================
-- Point 6 -- an empty role set keeps the person a member: exactly one
-- role-less membership row (what editRoles did when nothing was checked),
-- with assigned_by = the caller.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'result', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[]::uuid[], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'an empty role set is accepted' as check_name, (select v from r) as actual, 'ok' as expected, (select v from r) = 'ok' as pass
  union all
  select 'it leaves exactly one role-less membership row, authored by the caller',
    (select count(*)::text || '/' || coalesce(bool_and(role_id is null and assigned_by = current_setting('test.me')::uuid)::text, 'none')
       from public.user_org_roles where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid),
    '1/true',
    (select count(*)::text || '/' || coalesce(bool_and(role_id is null and assigned_by = current_setting('test.me')::uuid)::text, 'none')
       from public.user_org_roles where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid) = '1/true';
rollback;

-- ============================================================================
-- Point 7 -- the event. 'user.invited' is accepted, and its payload is read
-- from the database (the member's email and is_test_account), never sent
-- by the client. An event outside the two the RPC writes is refused
-- (invalid_event), and the control is the accepted 'user.invited' call.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'probe', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Trainer')], 'user.deleted');
  insert into r select 'control', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Trainer')], 'user.invited');
  select set_config('role', 'postgres', true);
  select 'CONTROL: a user.invited call is accepted' as check_name,
    (select v from r where k = 'control') as actual, 'ok' as expected, (select v from r where k = 'control') = 'ok' as pass
  union all
  select 'an event the RPC does not write is refused (invalid_event)',
    (select v from r where k = 'probe'), 'invalid_event', (select v from r where k = 'probe') = 'invalid_event'
  union all
  select 'the user.invited payload carries the email and the test flag read from the database',
    (select (payload ->> 'email') || '/' || (payload ->> 'isTestAccount') from public.audit_log
       where target_id = current_setting('test.target')::uuid and created_at = now() and event_type = 'user.invited'),
    'test+trainer-a@wowlab.dev/true',
    (select (payload ->> 'email') || '/' || (payload ->> 'isTestAccount') from public.audit_log
       where target_id = current_setting('test.target')::uuid and created_at = now() and event_type = 'user.invited') = 'test+trainer-a@wowlab.dev/true';
rollback;

-- ============================================================================
-- Point 8 -- SABOTAGE for point 2: the gate removed from the function. The
-- Trainer's call gets through.
-- ============================================================================
begin;
  do $$
  declare v_def text;
  begin
    v_def := pg_get_functiondef('app.rpc_set_member_roles(uuid, uuid, uuid[], text)'::regprocedure);
    v_def := replace(v_def, 'if not (app.is_platform_owner() or app.has_capability(''org.members.manage'', p_organization_id)) then', 'if false then');
    execute v_def;
  end $$;
  select set_config('test.me', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-b@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'result', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Organization Owner')], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'SABOTAGE: a Trainer setting another member''s roles is refused, same assertion as point 2, gate removed' as check_name,
    (select v from r) as actual, 'not_permitted' as expected, (select v from r) = 'not_permitted' as pass;
rollback;

-- ============================================================================
-- Point 9 -- SABOTAGE for point 1: the author taken from somewhere other
-- than the caller's JWT (here, a fixed other account). assigned_by no longer
-- matches the caller.
-- ============================================================================
begin;
  select set_config('test.other', (select id::text from public.users where email = 'test+trainer-b@wowlab.dev'), true);
  do $$
  declare v_def text;
  begin
    v_def := pg_get_functiondef('app.rpc_set_member_roles(uuid, uuid, uuid[], text)'::regprocedure);
    v_def := replace(v_def, 'v_actor uuid := app.current_user_id();', format('v_actor uuid := %L::uuid;', current_setting('test.other')));
    execute v_def;
  end $$;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  insert into r select 'result', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    array[(select id from public.roles where name = 'Trainer')], 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'SABOTAGE: every new assignment has assigned_by = the caller, same assertion as point 1, actor not from the JWT' as check_name,
    (select coalesce(bool_and(assigned_by = current_setting('test.me')::uuid)::text, 'none') from public.user_org_roles
       where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid) as actual,
    'true' as expected,
    (select coalesce(bool_and(assigned_by = current_setting('test.me')::uuid), false) from public.user_org_roles
       where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid) as pass;
rollback;

-- ============================================================================
-- Point 10 -- THE ONLY DOOR (Mihai, 2026-12-03, item 210 round 16). An
-- Organization Owner, who holds org.members.manage and so satisfies the
-- INSERT policy, writes an assignment directly, in their own name: refused
-- (42501), because authenticated no longer holds INSERT on the table.
-- CONTROL, in the block: the same owner adding the same role through the RPC
-- is accepted. And the privilege itself, from the catalog: authenticated
-- holds SELECT on user_org_roles and nothing else. Failed before
-- 202612030002: the direct insert was accepted, and the grant read
-- INSERT,SELECT.
-- ============================================================================
begin;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('test.held', (select coalesce(array_agg(role_id), '{}')::text from public.user_org_roles
    where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid and role_id is not null), true);
  select set_config('test.free', (select id::text from public.roles where id <> all (current_setting('test.held')::uuid[]) order by name limit 1), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  do $$
  begin
    insert into public.user_org_roles (organization_id, user_id, role_id, assigned_by)
    values (current_setting('test.org')::uuid, current_setting('test.target')::uuid, current_setting('test.free')::uuid, current_setting('test.me')::uuid);
    insert into r values ('direct', 'accepted');
  exception when others then insert into r values ('direct', 'refused ' || sqlstate);
  end $$;
  insert into r select 'rpc', public.rpc_set_member_roles(current_setting('test.org')::uuid, current_setting('test.target')::uuid,
    current_setting('test.held')::uuid[] || current_setting('test.free')::uuid, 'user.roles_updated');
  select set_config('role', 'postgres', true);
  select 'CONTROL: the same owner adding the same role through rpc_set_member_roles is accepted' as check_name,
    (select v from r where k = 'rpc') as actual, 'ok' as expected, (select v from r where k = 'rpc') = 'ok' as pass
  union all
  select 'an owner (holds org.members.manage) inserting into user_org_roles directly, in their own name, is refused (42501)',
    (select v from r where k = 'direct'), 'refused 42501', (select v from r where k = 'direct') = 'refused 42501'
  union all
  select 'authenticated holds SELECT on user_org_roles and nothing else (the RPC is the only write path)',
    (select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'user_org_roles' and grantee = 'authenticated'),
    'SELECT',
    (select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'user_org_roles' and grantee = 'authenticated') = 'SELECT';
rollback;

-- ============================================================================
-- Point 11 -- SABOTAGE for point 10: INSERT granted back to authenticated.
-- The owner's direct write gets through the policy, which it satisfies.
-- ============================================================================
begin;
  grant insert on public.user_org_roles to authenticated;
  select set_config('test.me', (select id::text from public.users where email = 'test+owner-a@wowlab.dev'), true);
  select set_config('test.target', (select id::text from public.users where email = 'test+trainer-a@wowlab.dev'), true);
  select set_config('test.org', (select id::text from public.organizations where slug = 'wow-lab'), true);
  select set_config('test.held', (select coalesce(array_agg(role_id), '{}')::text from public.user_org_roles
    where organization_id = current_setting('test.org')::uuid and user_id = current_setting('test.target')::uuid and role_id is not null), true);
  select set_config('test.free', (select id::text from public.roles where id <> all (current_setting('test.held')::uuid[]) order by name limit 1), true);
  create temp table r (k text, v text) on commit drop;
  grant all on r to authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.me'), 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
  do $$
  begin
    insert into public.user_org_roles (organization_id, user_id, role_id, assigned_by)
    values (current_setting('test.org')::uuid, current_setting('test.target')::uuid, current_setting('test.free')::uuid, current_setting('test.me')::uuid);
    insert into r values ('direct', 'accepted');
  exception when others then insert into r values ('direct', 'refused ' || sqlstate);
  end $$;
  select set_config('role', 'postgres', true);
  select 'SABOTAGE: an owner''s direct insert is refused, same assertion as point 10, INSERT granted back' as check_name,
    (select v from r) as actual, 'refused 42501' as expected, (select v from r) = 'refused 42501' as pass;
rollback;
