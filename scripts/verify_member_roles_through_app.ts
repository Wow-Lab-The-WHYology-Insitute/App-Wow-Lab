/**
 * ONE-TIME VERIFICATION (item 210, round 16; §25). Role assignment through
 * the REAL deployed app (app.wowlab.ro), with real sessions of real test
 * accounts in WOW LAB Test Org B -- not the database test, the path a
 * person takes: the /admin/users page, the editRoles server action, and the
 * RPC and table through PostgREST with the account's own JWT.
 *
 *   1. CONTROL: the Test Org B owner adds a role to a trainer through
 *      editRoles; the screen re-renders with it; assigned_by, audit_log and
 *      row_history all name the owner. Then the original roles are restored
 *      the same way.
 *   2. A Trainer opening /admin/users: what the page says.
 *   3. A Trainer calling editRoles anyway: the message the form would show;
 *      nothing written.
 *   4. A Trainer calling rpc_set_member_roles directly (PostgREST, own JWT):
 *      not_permitted.
 *   5. The Test Org B owner calling the RPC for ANOTHER organization:
 *      not_permitted.
 *   6. The Test Org B owner inserting into user_org_roles directly through
 *      PostgREST: refused (202612030002).
 *
 * Run: npx tsx --env-file=.env.local scripts/verify_member_roles_through_app.ts
 */
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SITE_URL = "https://app.wowlab.ro";
const OWNER = "test+user-b@wowlab.dev";
const TRAINER = "maxdigitalro+trainerb1@gmail.com";
const TARGET_FOR_TRAINER = "maxdigitalro+trainerb2@gmail.com";

function admin() {
  return createSupabaseClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
}

/** A real session, as /auth/callback creates it: a magic link verified. Returns the cookie header and the access token. */
async function signIn(a: SupabaseClient, email: string) {
  const { data: link, error } = await a.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !link) throw new Error(`generateLink failed for ${email}: ${error?.message}`);
  const jar = new Map<string, string>();
  const c = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cs: { name: string; value: string }[]) => {
        for (const { name, value } of cs) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
      },
    },
  });
  const { data, error: verifyErr } = await c.auth.verifyOtp({ token_hash: link.properties!.hashed_token!, type: "magiclink" });
  if (verifyErr || !data.session) throw new Error(`verifyOtp failed for ${email}: ${verifyErr?.message}`);
  return {
    cookie: [...jar.entries()].map(([n, v]) => `${n}=${v}`).join("; "),
    asUser: createSupabaseClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
    }),
  };
}

async function page(path: string, cookie: string) {
  const res = await fetch(`${SITE_URL}${path}`, { headers: { Cookie: cookie } });
  return { status: res.status, html: await res.text() };
}

async function actionId(html: string, name: string) {
  const chunks = [...new Set([...html.matchAll(/"(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]))];
  for (const p of chunks) {
    const t = await (await fetch(`${SITE_URL}${p}`)).text();
    const m = t.match(new RegExp(`createServerReference\\)\\("([0-9a-f]{20,})"[^)]*?,\\s*"${name}"`));
    if (m) return m[1];
  }
  throw new Error(`server action ${name} not found in the page's chunks`);
}

async function callAction(path: string, id: string, args: unknown[], cookie: string) {
  const res = await fetch(`${SITE_URL}${path}`, {
    method: "POST",
    headers: { Cookie: cookie, "Next-Action": id, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const result = text.match(/\{"ok":(true|false)[^}]*\}/)?.[0] ?? `(no result object) ${text.slice(0, 200)}`;
  return { status: res.status, result };
}

/** The visible text of the page, tags stripped, around a needle. */
function visible(html: string, needle: string, span = 300) {
  const text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const i = text.indexOf(needle);
  return i === -1 ? `NOT FOUND in visible text: "${needle}"` : text.slice(Math.max(0, i - 40), i + span);
}

async function rolesOf(a: SupabaseClient, orgId: string, userId: string) {
  const { data } = await a
    .from("user_org_roles")
    .select("id, role_id, assigned_by, roles(display_name)")
    .eq("organization_id", orgId)
    .eq("user_id", userId);
  return (data ?? []) as unknown as { id: string; role_id: string | null; assigned_by: string | null; roles: { display_name: string } | null }[];
}

async function main() {
  const a = admin();
  const out: string[] = [];
  const log = (s: string) => {
    out.push(s);
    console.log(s);
  };

  const { data: orgB } = await a.from("organizations").select("id, name").eq("slug", "wow-lab-test-b").single();
  const { data: wowLab } = await a.from("organizations").select("id").eq("slug", "wow-lab").single();
  const ids: Record<string, string> = {};
  for (const e of [OWNER, TRAINER, TARGET_FOR_TRAINER]) {
    const { data } = await a.from("users").select("id").eq("email", e).single();
    ids[e] = data!.id;
  }
  const { data: evaluator } = await a.from("roles").select("id").eq("key", "evaluator").single();
  const { data: orgOwnerRole } = await a.from("roles").select("id").eq("key", "organization_owner").single();

  // ---- 1. CONTROL through the screen's own action ----
  const owner = await signIn(a, OWNER);
  const ownerPage = await page("/admin/users", owner.cookie);
  log(`[1] owner GET /admin/users: HTTP ${ownerPage.status}; trainer listed: ${ownerPage.html.includes(TRAINER)}`);
  const editRolesId = await actionId(ownerPage.html, "editRoles");

  const before = await rolesOf(a, orgB!.id, ids[TRAINER]);
  const beforeRoleIds = before.map((r) => r.role_id).filter((x): x is string => !!x);
  log(`[1] trainer's roles before: ${before.map((r) => r.roles?.display_name ?? "(none)").join(", ")}`);
  if (beforeRoleIds.includes(evaluator!.id)) throw new Error("fixture: trainer already holds Evaluator; pick another role");

  const t0 = new Date().toISOString();
  const add = await callAction("/admin/users", editRolesId, [orgB!.id, ids[TRAINER], [...beforeRoleIds, evaluator!.id]], owner.cookie);
  log(`[1] owner editRoles (+Evaluator): HTTP ${add.status}, result ${add.result}`);
  const after = await rolesOf(a, orgB!.id, ids[TRAINER]);
  log(`[1] roles after: ${after.map((r) => `${r.roles?.display_name}/assigned_by=owner:${r.assigned_by === ids[OWNER]}`).join(", ")}`);
  const { data: audit } = await a
    .from("audit_log")
    .select("event_type, actor_user_id, payload, created_at")
    .eq("target_id", ids[TRAINER])
    .gte("created_at", t0);
  log(`[1] audit_log since: ${JSON.stringify((audit ?? []).map((x) => ({ e: x.event_type, actorIsOwner: x.actor_user_id === ids[OWNER], payload: x.payload })))}`);
  const { data: hist } = await a
    .from("row_history")
    .select("actor_user_id, row_id, new_values")
    .eq("table_name", "user_org_roles")
    .in("row_id", before.map((r) => r.id));
  log(`[1] row_history for the replaced rows: ${JSON.stringify((hist ?? []).map((h) => ({ op: h.new_values === null ? "DELETE" : "UPDATE", actorIsOwner: h.actor_user_id === ids[OWNER], actorNull: h.actor_user_id === null })))}`);
  const rendered = await page("/admin/users", owner.cookie);
  log(`[1] the page after the save, trainer's row (visible text): ${visible(rendered.html, TRAINER, 220)}`);

  const restore = await callAction("/admin/users", editRolesId, [orgB!.id, ids[TRAINER], beforeRoleIds], owner.cookie);
  const restored = await rolesOf(a, orgB!.id, ids[TRAINER]);
  log(`[1] restore: HTTP ${restore.status}, result ${restore.result}; roles now: ${restored.map((r) => r.roles?.display_name ?? "(none)").join(", ")}; same set as before: ${
    JSON.stringify(restored.map((r) => r.role_id).sort()) === JSON.stringify(before.map((r) => r.role_id).sort())
  }`);

  // ---- 2-4. A Trainer ----
  const trainer = await signIn(a, TRAINER);
  const trainerPage = await page("/admin/users", trainer.cookie);
  log(`[2] trainer GET /admin/users: HTTP ${trainerPage.status}; visible: ${visible(trainerPage.html, "Acces interzis", 120).startsWith("NOT FOUND") ? visible(trainerPage.html, "Access denied", 120) : visible(trainerPage.html, "Acces interzis", 120)}`);

  const targetBefore = await rolesOf(a, orgB!.id, ids[TARGET_FOR_TRAINER]);
  const t1 = new Date().toISOString();
  const trainerAction = await callAction("/admin/users", editRolesId, [orgB!.id, ids[TARGET_FOR_TRAINER], [orgOwnerRole!.id]], trainer.cookie);
  const targetAfter = await rolesOf(a, orgB!.id, ids[TARGET_FOR_TRAINER]);
  const { count: auditAfterRefusal } = await a.from("audit_log").select("id", { count: "exact", head: true }).eq("target_id", ids[TARGET_FOR_TRAINER]).gte("created_at", t1);
  log(`[3] trainer editRoles (make trainerb2 an Organization Owner): HTTP ${trainerAction.status}, result ${trainerAction.result}; target's rows unchanged: ${
    JSON.stringify(targetAfter.map((r) => r.id).sort()) === JSON.stringify(targetBefore.map((r) => r.id).sort())
  }; audit rows written: ${auditAfterRefusal}`);

  const { data: rpcAsTrainer, error: rpcTrainerErr } = await trainer.asUser.rpc("rpc_set_member_roles", {
    p_organization_id: orgB!.id,
    p_user_id: ids[TARGET_FOR_TRAINER],
    p_role_ids: [orgOwnerRole!.id],
    p_event: "user.roles_updated",
  });
  log(`[4] trainer calls rpc_set_member_roles directly (PostgREST, own JWT): ${rpcAsTrainer ?? `error ${rpcTrainerErr?.code} ${rpcTrainerErr?.message}`}`);

  // ---- 5-6. The owner, outside their door ----
  const { data: rpcCross, error: rpcCrossErr } = await owner.asUser.rpc("rpc_set_member_roles", {
    p_organization_id: wowLab!.id,
    p_user_id: ids[TRAINER],
    p_role_ids: [orgOwnerRole!.id],
    p_event: "user.roles_updated",
  });
  log(`[5] Test Org B owner calls the RPC for wow-lab: ${rpcCross ?? `error ${rpcCrossErr?.code} ${rpcCrossErr?.message}`}`);

  const { error: directErr, data: directData } = await owner.asUser
    .from("user_org_roles")
    .insert({ organization_id: orgB!.id, user_id: ids[TRAINER], role_id: evaluator!.id, assigned_by: ids[OWNER] })
    .select("id");
  log(`[6] Test Org B owner inserts into user_org_roles directly (PostgREST): ${directErr ? `refused ${directErr.code} ${directErr.message}` : `ACCEPTED ${JSON.stringify(directData)}`}`);
  const final = await rolesOf(a, orgB!.id, ids[TRAINER]);
  log(`[6] trainer's roles at the end: ${final.map((r) => r.roles?.display_name ?? "(none)").join(", ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
