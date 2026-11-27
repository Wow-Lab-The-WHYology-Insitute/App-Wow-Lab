-- 202611270002_user_org_roles_immutable.sql
--
-- §19 applied to user_org_roles (OPEN_ITEMS item 210, Mihai 2026-11-27:
-- "assigned_by: IMUABIL, cu UPDATE retras").
--
-- A role assignment records ONE ACT: who gave whom which role, when. By the
-- rule written into §19, its author is immutable and a new act is a NEW ROW.
-- Measured before deciding (item 210, 2026-11-27):
--   * the app already re-assigns by DELETE plus INSERT (/admin/users,
--     editRoles), never in place;
--   * row_history holds ONE update of this table ever: 2026-08-12,
--     public.handle_deleted_auth_user nulling assigned_by when the assigning
--     account was deleted. That function is SECURITY DEFINER and is not
--     affected by this grant;
--   * the authenticated UPDATE grant was used by nothing.
--
-- So the whole UPDATE grant goes, not only the one column: changing role_id
-- in place would be a new assignment hidden inside the old act, exactly
-- what the rule forbids. The UPDATE policy stays (dropping it is not what
-- was asked) and is commented as inert, so a reader does not take it for a
-- live path.
--
-- RLS and grants only: migrations and service_role are unaffected (§23).
-- /admin/users writes through service_role; who that path records is item
-- 210's open question, not this migration's.
--
-- Test: db/tests/actor_pinned_to_caller.sql points 8, 14 and 15 (written
-- first and run failing against the live schema).

revoke update on public.user_org_roles from authenticated;

comment on policy "authenticated update user_org_roles" on public.user_org_roles is
  'INERT since 202611270002: authenticated holds no UPDATE on this table. An assignment is an act (§19); a change is a DELETE plus a new row. Kept, not dropped, by decision; not a live write path.';

-- Self-test.
do $$
begin
  if has_table_privilege('authenticated', 'public.user_org_roles', 'UPDATE')
     or exists (select 1 from information_schema.column_privileges
                where table_schema = 'public' and table_name = 'user_org_roles'
                  and grantee = 'authenticated' and privilege_type = 'UPDATE') then
    raise exception 'self-test: authenticated can still UPDATE user_org_roles';
  end if;
end $$;
