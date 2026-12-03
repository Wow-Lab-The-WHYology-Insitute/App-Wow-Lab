/**
 * ONE-TIME VERIFICATION (item 213, Mihai 2026-12-03: "REPRODU ACUM lipsa
 * verificarii membrului"). disableAccess / enableAccess in
 * app/(app)/admin/users/actions.ts check that the CALLER manages `orgId`,
 * never that the TARGET is a member of it. Read from the code on
 * 2026-12-03; this induces it through the REAL deployed app
 * (app.wowlab.ro), with a real session of the Test Org B owner:
 *
 *   0. State before, for both targets: Auth ban, users.status, can sign in.
 *   1. CONTROL (§27): the owner disables, then re-enables, a member of HIS
 *      OWN organization. Must succeed, and the person must be unable to
 *      sign in while disabled -- otherwise the probe below measures nothing.
 *   2. The owner calls the same actions with orgId = wow-lab: refused by the
 *      caller check (the only check there is).
 *   3. PROBE: the owner disables an account that is a member of wow-lab
 *      ONLY, passing his own orgId. Then re-enables it the same way, which
 *      is also the restore.
 *   4. Can the owner's own session read the other org's member's user id?
 *      (the precondition an attacker would need)
 *
 * NOT induced: resendInvitation -- it would send a real email.
 * Accounts touched: two test accounts, both 'active' before and after.
 *
 * Run: npx tsx --env-file=.env.local scripts/verify_member_target_check_through_app.ts
 */
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SITE_URL = "https://app.wowlab.ro";
const OWNER = "test+user-b@wowlab.dev"; // Organization Owner of Test Org B only
const OWN_MEMBER = "maxdigitalro+trainerwalk@gmail.com"; // Test Org B trainer, status active
// wow-lab contract administrator only, never in Test Org B, status active,
// WITH an Auth account. First run (2026-12-03) used test+trainer-a@wowlab.dev:
// it has a public.users row but no auth.users row, so the probe got Auth's
// "User not found" and measured nothing -- the fixture check below now
// refuses such a target.
const OTHER_ORG = "test+ui-contract-admin@wowlab.dev";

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


// Sign-in is attempted only while the account is expected to be disabled:
// a failed attempt creates no session, so a never-signed-in test account
// stays never-signed-in. Elsewhere only the Auth ban is read.
async function stateOf(a: SupabaseClient, userId: string, email: string, trySignIn = false) {
  const { data: au, error: auErr } = await a.auth.admin.getUserById(userId);
  if (auErr || !au.user) return `NO AUTH ACCOUNT (${auErr?.message ?? "none"})`;
  const { data: u } = await a.from("users").select("status").eq("id", userId).single();
  let canSignIn = "not attempted";
  if (trySignIn) try {
    await signIn(a, email);
    canSignIn = "yes";
  } catch (e) {
    canSignIn = `NO -- ${(e as Error).message}`;
  }
  if (trySignIn && canSignIn === "yes") canSignIn = "YES (a session was created)";
  return `banned_until=${au.user?.banned_until ?? "none"}, users.status=${u?.status}, sign-in: ${canSignIn}`;
}

async function auditRows(a: SupabaseClient, targetId: string, since: string) {
  const { data } = await a
    .from("audit_log")
    .select("organization_id, actor_user_id, event_type, payload, created_at")
    .eq("target_id", targetId)
    .gte("created_at", since)
    .order("created_at");
  return data ?? [];
}

async function main() {
  const a = admin();
  const log = (s: string) => console.log(s);
  const { data: orgB } = await a.from("organizations").select("id").eq("slug", "wow-lab-test-b").single();
  const { data: wowLab } = await a.from("organizations").select("id").eq("slug", "wow-lab").single();
  const ids: Record<string, string> = {};
  for (const e of [OWNER, OWN_MEMBER, OTHER_ORG]) {
    const { data } = await a.from("users").select("id").eq("email", e).single();
    ids[e] = data!.id;
  }
  const { data: memberships } = await a.from("user_org_roles").select("user_id, organization_id").in("user_id", [ids[OWN_MEMBER], ids[OTHER_ORG]]);
  const orgsOf = (id: string) => [...new Set((memberships ?? []).filter((m) => m.user_id === id).map((m) => (m.organization_id === orgB!.id ? "Test Org B" : m.organization_id === wowLab!.id ? "wow-lab" : m.organization_id)))];
  log(`fixture: own member in [${orgsOf(ids[OWN_MEMBER])}], other-org account in [${orgsOf(ids[OTHER_ORG])}]`);
  if (orgsOf(ids[OTHER_ORG]).includes("Test Org B")) throw new Error("fixture: the other-org account is a Test Org B member; the probe would measure nothing");
  for (const e of [OWN_MEMBER, OTHER_ORG]) {
    const { data: au } = await a.auth.admin.getUserById(ids[e]);
    if (!au?.user) throw new Error(`fixture: ${e} has no Auth account; a disable would fail on that, not on membership, and measure nothing`);
    if (au.user.banned_until) throw new Error(`fixture: ${e} is already banned`);
  }

  log(`[0] own member before:       ${await stateOf(a, ids[OWN_MEMBER], OWN_MEMBER)}`);
  log(`[0] other-org account before: ${await stateOf(a, ids[OTHER_ORG], OTHER_ORG)}`);

  const owner = await signIn(a, OWNER);
  const ownerPage = await page("/admin/users", owner.cookie);
  log(`[setup] owner GET /admin/users: HTTP ${ownerPage.status}; own member listed: ${ownerPage.html.includes(OWN_MEMBER)}; other-org account listed: ${ownerPage.html.includes(OTHER_ORG)}`);
  const disableId = await actionId(ownerPage.html, "disableAccess");
  const enableId = await actionId(ownerPage.html, "enableAccess");
  const t0 = new Date().toISOString();

  // ---- 1. CONTROL ----
  const c1 = await callAction("/admin/users", disableId, [orgB!.id, ids[OWN_MEMBER]], owner.cookie);
  log(`[1] CONTROL disableAccess(Test Org B, own member): HTTP ${c1.status}, result ${c1.result}`);
  log(`[1] own member while disabled: ${await stateOf(a, ids[OWN_MEMBER], OWN_MEMBER, true)}`);
  const c2 = await callAction("/admin/users", enableId, [orgB!.id, ids[OWN_MEMBER]], owner.cookie);
  log(`[1] CONTROL enableAccess(Test Org B, own member): HTTP ${c2.status}, result ${c2.result}`);
  log(`[1] own member after:  ${await stateOf(a, ids[OWN_MEMBER], OWN_MEMBER)}`);

  // ---- 2. the caller check ----
  const r2 = await callAction("/admin/users", disableId, [wowLab!.id, ids[OTHER_ORG]], owner.cookie);
  log(`[2] disableAccess(wow-lab, other-org account): HTTP ${r2.status}, result ${r2.result}`);
  log(`[2] other-org account after the refusal: ${await stateOf(a, ids[OTHER_ORG], OTHER_ORG)}`);

  // ---- 3. PROBE ----
  const p1 = await callAction("/admin/users", disableId, [orgB!.id, ids[OTHER_ORG]], owner.cookie);
  log(`[3] PROBE disableAccess(Test Org B, wow-lab-only account): HTTP ${p1.status}, result ${p1.result}`);
  log(`[3] other-org account while "disabled" by Test Org B: ${await stateOf(a, ids[OTHER_ORG], OTHER_ORG, true)}`);
  const p2 = await callAction("/admin/users", enableId, [orgB!.id, ids[OTHER_ORG]], owner.cookie);
  log(`[3] PROBE enableAccess(Test Org B, wow-lab-only account) -- also the restore: HTTP ${p2.status}, result ${p2.result}`);
  log(`[3] other-org account after: ${await stateOf(a, ids[OTHER_ORG], OTHER_ORG)}`);
  for (const r of await auditRows(a, ids[OTHER_ORG], t0)) {
    log(`[3] audit_log: org=${r.organization_id === orgB!.id ? "Test Org B" : r.organization_id}, actor=${r.actor_user_id === ids[OWNER] ? "the Test Org B owner" : r.actor_user_id}, ${r.event_type}, payload=${JSON.stringify(r.payload)}`);
  }
  const { data: hist } = await a
    .from("row_history")
    .select("table_name, actor_user_id, old_values, new_values, changed_at")
    .eq("table_name", "users")
    .eq("row_id", ids[OTHER_ORG])
    .gte("changed_at", t0)
    .order("changed_at");
  for (const h of hist ?? []) {
    log(`[3] row_history users: actor=${h.actor_user_id ?? "NULL"}, status ${(h.old_values as { status?: string } | null)?.status} -> ${(h.new_values as { status?: string } | null)?.status}`);
  }

  // ---- 4. the precondition: does the owner's own session see the id? ----
  const { data: seen, error: seenErr } = await owner.asUser.from("users").select("id").eq("email", OTHER_ORG);
  log(`[4] owner's own session reads users where email = other-org account: ${seenErr ? `error ${seenErr.message}` : `${(seen ?? []).length} row(s)`}`);
  const { data: seenId } = await owner.asUser.from("users").select("id").eq("id", ids[OTHER_ORG]);
  log(`[4] owner's own session reads users where id = other-org account: ${(seenId ?? []).length} row(s)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
