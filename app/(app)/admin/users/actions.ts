"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase-admin";
import { checkCapability } from "@/lib/capabilities";

// A refusal this file writes itself carries `errorKey`, and the screen shows
// it in the reader's language (adminUsersDict). `error` stays as the English
// fallback. A message passed through from Auth or the database has no key:
// it is shown as it came, untranslated.
export type AdminUsersErrorKey =
  | "error_not_signed_in"
  | "error_no_permission"
  | "error_email_and_role_required"
  | "error_invite_failed"
  | "error_user_not_found"
  | "error_roles_not_saved";
export type ActionError = { error: string; errorKey?: AdminUsersErrorKey; errorVars?: Record<string, string> };
export type ActionResult = { ok: true } | ({ ok: false } & ActionError);

const NO_PERMISSION: ActionError = {
  error: "You don't have the right to manage this organization's members.",
  errorKey: "error_no_permission",
};

const MEMBERS_MANAGE = "org.members.manage";

/**
 * Every admin action's FIRST step: check the caller's own session-scoped
 * capability using the normal anon-key + user-session client — exactly
 * like any other RLS-protected query. Nothing privileged happens before
 * this passes.
 */
async function assertCanManageOrg(
  orgId: string,
): Promise<{ actorUserId: string } | ActionError> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Not signed in.", errorKey: "error_not_signed_in" };
  }

  const allowed = await checkCapability(supabase, MEMBERS_MANAGE, orgId);

  if (!allowed) {
    return NO_PERMISSION;
  }

  return { actorUserId: user.id };
}

async function writeAuditLog(params: {
  organizationId: string;
  actorUserId: string;
  eventType: string;
  targetId: string;
  payload: Record<string, unknown>;
}) {
  // SERVICE_ROLE — privileged, dev-review-required, only reached after the
  // capability check in assertCanManageOrg() above.
  const admin = createServiceRoleClient();
  await admin.from("audit_log").insert({
    organization_id: params.organizationId,
    actor_user_id: params.actorUserId,
    event_type: params.eventType,
    target_table: "users",
    target_id: params.targetId,
    payload: params.payload,
  });
}

export async function inviteUser(
  orgId: string,
  email: string,
  roleIds: string[],
  firstName: string,
  lastName: string,
  phone: string,
  isTestAccount: boolean,
): Promise<ActionResult> {
  const check = await assertCanManageOrg(orgId);
  if ("error" in check) return { ok: false, ...check };

  if (!email || roleIds.length === 0) {
    return { ok: false, error: "Email and at least one role are required.", errorKey: "error_email_and_role_required" };
  }

  // SERVICE_ROLE — privileged, dev-review-required, only reached after the
  // capability check above. inviteUserByEmail creates the auth.users row;
  // public.handle_new_auth_user() (202607130004) creates the matching
  // public.users row synchronously via an AFTER INSERT trigger, so it
  // already exists by the time this call returns — confirmed live
  // (information_schema.triggers) before relying on this, see
  // 202608120001's own header comment. That's what makes the follow-up
  // UPDATE below safe to run immediately, no deferral to first login.
  //
  // data.full_name, when supplied, is what the trigger reads
  // (raw_user_meta_data ->> 'full_name', as of 202608200003) — this is the
  // ONLY way full_name lands correctly on the first write; the first_name/
  // last_name UPDATE below happens after the trigger has already run, so it
  // can never retroactively fix full_name. Left out of the metadata
  // entirely when neither name field is given, so the trigger's own column
  // reference resolves to NULL, not a key with an empty-string value.
  const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");
  const admin = createServiceRoleClient();
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
    data: fullName ? { full_name: fullName } : undefined,
  });

  if (error || !data.user) {
    return error ? { ok: false, error: error.message } : { ok: false, error: "Invite failed.", errorKey: "error_invite_failed" };
  }

  // is_test_account: an explicit choice on the form, not inferred from the
  // address — the person creating the account is the only one who
  // actually knows intent at this moment (see OPEN_ITEMS.md item 22's
  // 2026-09-04 addendum: every attempt to infer this after the fact, from
  // scripts or from seed.sql, drifted). Defaults false to match the
  // column's own default; included here unconditionally (not only when
  // true) so an admin un-checking it on an existing false-by-default row
  // is still a real, explicit write, not a silent no-op.
  if (firstName.trim() || lastName.trim() || phone.trim() || isTestAccount) {
    const { error: profileError } = await admin
      .from("users")
      .update({
        first_name: firstName.trim() || null,
        last_name: lastName.trim() || null,
        phone: phone.trim() || null,
        is_test_account: isTestAccount,
      })
      .eq("id", data.user.id);

    if (profileError) {
      return { ok: false, error: profileError.message };
    }
  }

  // The roles and the "user.invited" audit row go through the caller's OWN
  // session, not service-role: one transaction, author verified by the
  // database (app.rpc_set_member_roles, 202612030001, item 210). The
  // account itself already exists at this point, so a failure here leaves
  // an account with no membership -- reported on the form, not hidden.
  const rolesError = await setMemberRoles(orgId, data.user.id, roleIds, "user.invited");
  if (rolesError) {
    return { ok: false, ...rolesError };
  }

  revalidatePath("/admin/users");
  return { ok: true };
}

/**
 * Replaces a member's roles in one organization through
 * app.rpc_set_member_roles (202612030001), called with the CALLER's session:
 * DELETE + INSERT + audit_log in one transaction, and the author is the
 * verified JWT subject -- in assigned_by, audit_log and row_history alike.
 * Returns null on success, or the error.
 */
async function setMemberRoles(
  orgId: string,
  targetUserId: string,
  roleIds: string[],
  event: "user.roles_updated" | "user.invited",
): Promise<ActionError | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("rpc_set_member_roles", {
    p_organization_id: orgId,
    p_user_id: targetUserId,
    p_role_ids: roleIds,
    p_event: event,
  });
  if (error) return { error: error.message };
  if (data !== "ok") {
    return data === "not_permitted"
      ? NO_PERMISSION
      : { error: `Could not save roles (${String(data)}).`, errorKey: "error_roles_not_saved", errorVars: { code: String(data) } };
  }
  return null;
}

export async function resendInvitation(
  orgId: string,
  targetUserId: string,
): Promise<ActionResult> {
  const check = await assertCanManageOrg(orgId);
  if ("error" in check) return { ok: false, ...check };

  // SERVICE_ROLE — privileged, dev-review-required, only reached after the
  // capability check above.
  //
  // Why this exists: inviteUser() above can only ever be used once per
  // email — a second call (e.g. the eight accounts created directly via
  // admin.auth.admin.createUser(), 2026-09-03) hits inviteUserByEmail's
  // "already registered" error, confirmed live, because invite-type link
  // generation is fundamentally a create-user operation. This is the
  // resend path for an account that already exists but has never signed
  // in: signInWithOtp with shouldCreateUser:false, same mechanism
  // app/login/actions.ts uses for a returning user's magic link, and the
  // SAME email template/redirect (magic_link.html -> /auth/callback ->
  // verifyOtp) — confirmed live to handle token_hash+type generically,
  // with no invite-specific branch anywhere in that path.
  //
  // No captchaToken: confirmed live that a service_role-authenticated
  // call to this endpoint bypasses the Turnstile check the public /login
  // form requires (an anon-key call without one is rejected; this one
  // reached "Signups not allowed for otp" instead of a captcha error) —
  // there is no captcha widget on this admin screen to produce a token.
  const admin = createServiceRoleClient();

  const { data: target, error: targetError } = await admin
    .from("users")
    .select("email")
    .eq("id", targetUserId)
    .single();

  if (targetError || !target) {
    return targetError ? { ok: false, error: targetError.message } : { ok: false, error: "User not found.", errorKey: "error_user_not_found" };
  }

  const { error } = await admin.auth.signInWithOtp({
    email: target.email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
    },
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId: check.actorUserId,
    eventType: "user.invitation_resent",
    targetId: targetUserId,
    payload: { email: target.email },
  });

  revalidatePath("/admin/users");
  return { ok: true };
}

export async function editRoles(
  orgId: string,
  targetUserId: string,
  roleIds: string[],
): Promise<ActionResult> {
  const check = await assertCanManageOrg(orgId);
  if ("error" in check) return { ok: false, ...check };

  // No service-role here any more (item 210, 202612030001). The function
  // does delete-then-reinsert in ONE transaction: an empty set keeps the
  // person a member (the role-less row), a failure leaves the old roles
  // untouched, and the actor in assigned_by, audit_log and row_history is
  // the caller's verified session, not a value this code passes.
  const rolesError = await setMemberRoles(orgId, targetUserId, roleIds, "user.roles_updated");
  if (rolesError) {
    return { ok: false, ...rolesError };
  }

  revalidatePath("/admin/users");
  return { ok: true };
}

export async function disableAccess(
  orgId: string,
  targetUserId: string,
): Promise<ActionResult> {
  const check = await assertCanManageOrg(orgId);
  if ("error" in check) return { ok: false, ...check };

  // SERVICE_ROLE — privileged, dev-review-required, only reached after the
  // capability check above.
  //
  // Honest note on "force sign-out of any active session": the admin API's
  // signOut(jwt, scope) takes a session's JWT, not a user id — there is no
  // "kill this user id's sessions" method in this SDK. ban_duration ('none'
  // to lift, per the SDK's own type) blocks new logins/token refreshes
  // immediately. For an ALREADY-issued access token, our middleware uses
  // supabase.auth.getUser() rather than getSession() specifically because
  // getUser() revalidates against the Auth server on every request — so a
  // banned user's very next request (anywhere in this app) is rejected,
  // rather than waiting out the JWT's own expiry. That is the actual
  // enforcement mechanism here.
  const admin = createServiceRoleClient();
  const { error: banError } = await admin.auth.admin.updateUserById(
    targetUserId,
    { ban_duration: "876000h" }, // ~100 years — the SDK's own documented convention for an effectively permanent ban
  );

  if (banError) {
    return { ok: false, error: banError.message };
  }

  const { error: statusError } = await admin
    .from("users")
    .update({ status: "disabled" })
    .eq("id", targetUserId);

  if (statusError) {
    return { ok: false, error: statusError.message };
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId: check.actorUserId,
    eventType: "user.disabled",
    targetId: targetUserId,
    payload: {},
  });

  revalidatePath("/admin/users");
  return { ok: true };
}

export async function enableAccess(
  orgId: string,
  targetUserId: string,
): Promise<ActionResult> {
  const check = await assertCanManageOrg(orgId);
  if ("error" in check) return { ok: false, ...check };

  // SERVICE_ROLE — privileged, dev-review-required, only reached after the
  // capability check above. Deliberately does NOT touch user_org_roles —
  // re-enabling lifts the ban only; roles must be explicitly re-assigned,
  // so stale permissions are never silently reinstated.
  const admin = createServiceRoleClient();
  const { error: unbanError } = await admin.auth.admin.updateUserById(
    targetUserId,
    { ban_duration: "none" },
  );

  if (unbanError) {
    return { ok: false, error: unbanError.message };
  }

  const { error: statusError } = await admin
    .from("users")
    .update({ status: "active" })
    .eq("id", targetUserId);

  if (statusError) {
    return { ok: false, error: statusError.message };
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId: check.actorUserId,
    eventType: "user.enabled",
    targetId: targetUserId,
    payload: {},
  });

  revalidatePath("/admin/users");
  return { ok: true };
}
