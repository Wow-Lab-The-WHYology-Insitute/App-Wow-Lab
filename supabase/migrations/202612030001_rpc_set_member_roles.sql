-- 202612030001_rpc_set_member_roles.sql
--
-- Role assignment through ONE SECURITY DEFINER function, called with the
-- caller's own session (OPEN_ITEMS item 210, Mihai 2026-12-03: variant (c)).
--
-- WHAT IT REPLACES. /admin/users wrote roles through the service-role client
-- in three separate requests: DELETE every row of the person in the
-- organization, INSERT the new set, then an audit_log row whose error was
-- never checked. Measured 2026-11-27:
--   * the actor was in audit_log (7 of 7 saves), written by the
--     application, but row_history had NULL for every role change: the
--     service-role client carries no auth.uid();
--   * a failure between the DELETE and the INSERT stripped the person of
--     every role and of the membership itself, with nothing to undo it.
--
-- WHAT IT GIVES, all three at once:
--   1. ATOMICITY. DELETE, INSERT and the audit_log row run in one
--      transaction (one PostgREST call). Any failure rolls back all three.
--   2. THE AUTHOR VERIFIED BY THE DATABASE. The actor is
--      app.current_user_id() -- the subject of the JWT PostgREST verified --
--      never a parameter. It goes into assigned_by, into audit_log, and,
--      through the existing trigger, into row_history. This is why a
--      header read by the trigger (variant (b)) was not enough: it would
--      record an actor the application ASSERTS.
--   3. ITS OWN GATE. A DEFINER function bypasses RLS (postgres has
--      BYPASSRLS), so it checks the INSERT policy's own predicate itself:
--      is_platform_owner() or org.members.manage in THAT organization.
--
-- The audit payload is read from the database, not sent by the client: for
-- 'user.invited', the member's email and is_test_account; for both events,
-- the role ids actually written.
--
-- Returns a code, like the other app.rpc_* functions: 'ok', 'not_signed_in',
-- 'not_permitted', 'invalid_event', 'user_not_found'. A database error
-- (an unknown role id, for instance) raises, and the whole call rolls back.
--
-- NOT changed here, named:
--   * authenticated keeps its direct INSERT on user_org_roles (pinned to the
--     caller by 202611270001). Making this function the only path is a
--     separate decision.
--   * inviteUser still uses service-role to create the account
--     (auth.admin.inviteUserByEmail) and to write the new person's profile
--     fields; the database cannot do the first. Account creation and the
--     role assignment are therefore still two steps: an invite whose role
--     call fails leaves an account with no membership, visible as an error
--     on the form.
--   * Nothing stops removing the last Organization Owner (as before).
--
-- Test: db/tests/member_roles_rpc.sql (written first, run failing against
-- the live schema: the function did not exist).

create or replace function app.rpc_set_member_roles(
  p_organization_id uuid,
  p_user_id uuid,
  p_role_ids uuid[],
  p_event text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := app.current_user_id();
  v_roles uuid[];
  v_payload jsonb;
begin
  if v_actor is null then
    return 'not_signed_in';
  end if;

  -- GATE: the INSERT policy's own predicate (this function bypasses RLS).
  if not (app.is_platform_owner() or app.has_capability('org.members.manage', p_organization_id)) then
    return 'not_permitted';
  end if;

  if p_event is null or p_event not in ('user.roles_updated', 'user.invited') then
    return 'invalid_event';
  end if;

  if not exists (select 1 from public.users where id = p_user_id) then
    return 'user_not_found';
  end if;

  select coalesce(array_agg(distinct r order by r), '{}') into v_roles
  from unnest(coalesce(p_role_ids, '{}')) r
  where r is not null;

  delete from public.user_org_roles
  where organization_id = p_organization_id and user_id = p_user_id;

  if cardinality(v_roles) > 0 then
    insert into public.user_org_roles (organization_id, user_id, role_id, assigned_by)
    select p_organization_id, p_user_id, r, v_actor from unnest(v_roles) r;
  else
    -- An empty set keeps the person a member: the role-less row
    -- (202609040003), exactly what editRoles did.
    insert into public.user_org_roles (organization_id, user_id, role_id, assigned_by)
    values (p_organization_id, p_user_id, null, v_actor);
  end if;

  v_payload := jsonb_build_object('roleIds', to_jsonb(v_roles));
  if p_event = 'user.invited' then
    select v_payload || jsonb_build_object('email', u.email, 'isTestAccount', u.is_test_account)
    into v_payload from public.users u where u.id = p_user_id;
  end if;

  insert into public.audit_log (organization_id, actor_user_id, event_type, target_table, target_id, payload)
  values (p_organization_id, v_actor, p_event, 'users', p_user_id, v_payload);

  return 'ok';
end;
$$;

comment on function app.rpc_set_member_roles(uuid, uuid, uuid[], text) is
  'Replaces a member''s roles in one organization: DELETE, INSERT and the audit_log row in one transaction. Actor = app.current_user_id() (the verified JWT subject), never a parameter: it lands in assigned_by, audit_log.actor_user_id and row_history. Gate: is_platform_owner() OR org.members.manage in that organization. An empty set leaves one role-less membership row. Events: user.roles_updated, user.invited (payload read from the database). Item 210, 202612030001.';

revoke all on function app.rpc_set_member_roles(uuid, uuid, uuid[], text) from public;
grant execute on function app.rpc_set_member_roles(uuid, uuid, uuid[], text) to authenticated;

-- PostgREST-exposed wrapper, same shape as public.rpc_cancel_session:
-- SECURITY INVOKER, forwarding only.
create or replace function public.rpc_set_member_roles(
  p_organization_id uuid, p_user_id uuid, p_role_ids uuid[], p_event text
)
returns text
language sql
security invoker
set search_path to ''
as $$
  select app.rpc_set_member_roles(p_organization_id, p_user_id, p_role_ids, p_event);
$$;

comment on function public.rpc_set_member_roles(uuid, uuid, uuid[], text) is
  'PostgREST-exposed wrapper around app.rpc_set_member_roles(). SECURITY INVOKER, forwarding only.';

revoke all on function public.rpc_set_member_roles(uuid, uuid, uuid[], text) from public;
grant execute on function public.rpc_set_member_roles(uuid, uuid, uuid[], text) to authenticated;
