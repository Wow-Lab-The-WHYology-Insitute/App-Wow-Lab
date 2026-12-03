-- 202612030002_user_org_roles_rpc_only_write_path.sql
--
-- app.rpc_set_member_roles becomes the ONLY write path to user_org_roles for
-- app users (OPEN_ITEMS item 210, Mihai 2026-12-03: "RPC-ul ca singur drum
-- spre user_org_roles: DA, dar masoara intii").
--
-- Why: two write paths to one table mean the RPC's guarantees (one
-- transaction, the author taken from the verified session, the audit_log
-- row) can be walked around by anyone who holds org.members.manage. A
-- protection counts only if it is the only door.
--
-- Measured before revoking (2026-12-03):
--   * App code: no direct INSERT as an app user, ever. Every write in
--     /admin/users went through service_role from 2026-07-13 (11ad93d) until
--     9e2dfbb, and through the RPC since.
--   * Scripts (account creation, Test Org B seeding): service_role, which
--     keeps its grant.
--   * Migrations and seed.sql: run as postgres, unaffected.
--   * Tests: three blocks wrote as authenticated, all three reworked in the
--     same commit -- rls_ws_d_write.sql block 1 (the owner's positive path,
--     now the RPC) and block 6 (the sabotage now removes both layers), and
--     actor_pinned_to_caller.sql point 14's control (now the RPC). Two
--     more (capability_liveness.sql, grid_correction.sql) insert as
--     postgres and are unaffected.
--   * Other verbs: authenticated already held no UPDATE (202611270002) and
--     never held DELETE. After this, it holds SELECT only.
--
-- The INSERT policy stays, commented as inert, like the UPDATE policy in
-- 202611270002: dropping it was not asked, and it still states the predicate
-- the RPC's own gate copies.
--
-- Test: db/tests/member_roles_rpc.sql points 10 and 11 (written first and
-- run failing against the live schema: the direct insert was accepted and
-- the grant read INSERT,SELECT).

revoke insert on public.user_org_roles from authenticated;

comment on policy "authenticated insert user_org_roles" on public.user_org_roles is
  'INERT since 202612030002: authenticated holds no INSERT on this table. Role assignments are written only by app.rpc_set_member_roles (one transaction, actor from the verified session, audit_log in the same transaction), whose own gate is this predicate. Kept, not dropped, by decision; not a live write path.';

-- Self-test.
do $$
begin
  if has_table_privilege('authenticated', 'public.user_org_roles', 'INSERT')
     or has_table_privilege('authenticated', 'public.user_org_roles', 'UPDATE')
     or has_table_privilege('authenticated', 'public.user_org_roles', 'DELETE')
     or exists (select 1 from information_schema.column_privileges
                where table_schema = 'public' and table_name = 'user_org_roles'
                  and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE')) then
    raise exception 'self-test: authenticated can still write user_org_roles directly';
  end if;
  if not has_function_privilege('authenticated', 'public.rpc_set_member_roles(uuid, uuid, uuid[], text)', 'EXECUTE') then
    raise exception 'self-test: authenticated lost the one write path';
  end if;
end $$;
