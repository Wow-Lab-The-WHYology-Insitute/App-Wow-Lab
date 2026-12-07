/**
 * MEASUREMENT (OPEN_ITEMS item 212, 2026-12-07): what the deployed app
 * (app.wowlab.ro) actually renders for the trainer walkthrough accounts in
 * Test Org B, so the walkthrough's expected results are read off the real
 * page, not derived from the code.
 *
 * LIMIT, named: the locale lives in the browser (localStorage, then
 * navigator.language), so the server-rendered HTML read here is ENGLISH. The
 * counts, the order and the English text are measured; the Romanian text
 * the phone shows is the same key's `ro` value in the dictionary.
 *
 * Run: npx tsx --env-file=.env.local scripts/measure_trainer_walkthrough_screens.ts
 */
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SITE = "https://app.wowlab.ro";
const GROUP = "c4e3ba3d-c634-4414-b65d-0edc4ff41c91";
const admin = createSupabaseClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

async function cookieFor(email: string) {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !link) throw new Error(`generateLink ${email}: ${error?.message}`);
  const jar = new Map<string, string>();
  const c = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cs: { name: string; value: string }[]) => cs.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error: e2 } = await c.auth.verifyOtp({ token_hash: link.properties!.hashed_token!, type: "magiclink" });
  if (e2) throw new Error(`verifyOtp ${email}: ${e2.message}`);
  return [...jar.entries()].map(([n, v]) => `${n}=${v}`).join("; ");
}

function visibleText(html: string) {
  const main = html.match(/<main[\s\S]*?<\/main>/)?.[0] ?? html;
  return main
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<(br|\/p|\/li|\/h1|\/h2|\/h3|\/tr|\/section|\/button|\/a)[^>]*>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

async function show(label: string, cookie: string, path: string) {
  const res = await fetch(`${SITE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" });
  console.log(`\n===== ${label}: GET ${path} -> HTTP ${res.status}${res.headers.get("location") ? ` -> ${res.headers.get("location")}` : ""}`);
  if (res.status === 200) console.log(visibleText(await res.text()));
}

async function main() {
  const walk = await cookieFor("maxdigitalro+trainerwalk@gmail.com");
  await show("trainerwalk", walk, "/my-work");
  await show("trainerwalk", walk, `/groups/${GROUP}`);
  await show("trainerwalk", walk, "/admin/users");
  await show("trainerwalk", walk, "/payroll");
  await show("trainerwalk", walk, "/groups"); // where the group page's "<- Groups" link leads
  await show("signed out", "", "/login");
  await show("signed out", "", "/my-work");
  const empty = await cookieFor("maxdigitalro+trainerb5@gmail.com");
  await show("trainerb5 (no workshops)", empty, "/my-work");
  // State (b): everything confirmed, nothing ahead -- Teodora's real screen
  // (setup_trainer_all_confirmed_state_test_org_b.ts).
  const allDone = await cookieFor("maxdigitalro+trainerb3@gmail.com");
  await show("trainerb3 (all confirmed, nothing ahead)", allDone, "/my-work");
  await show("trainerb3 (all confirmed, nothing ahead)", allDone, "/groups");
}
if (!process.argv.includes("--guard") && !process.argv.includes("--only-b3")) main().catch((e) => { console.error(e); process.exit(1); });

// ---- The future-date guard, which no screen lets a trainer reach --------
// The group page shows a sentence, not a button, on a future workshop, so the
// walkthrough cannot test the database's refusal from the phone. Induced here
// with the walkthrough account's own JWT on the RPC the button calls.
// §27 control: the same call on a PAST workshop (A, 01.12) must be accepted,
// then withdrawn the same way, so the account and the RPC are shown able to
// write and only the date can refuse C.
export async function guardProbe() {
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: "maxdigitalro+trainerwalk@gmail.com" });
  const jar = new Map<string, string>();
  const c = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cs: { name: string; value: string }[]) => cs.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { data } = await c.auth.verifyOtp({ token_hash: link!.properties!.hashed_token!, type: "magiclink" });
  const db = createSupabaseClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${data.session!.access_token}` } },
  });
  const A = "e4c6d1e5-3aba-45a8-a93f-59e132d8ded0"; // 2026-12-01
  const C = "52532f57-dfcc-44b9-a868-5ee795331920"; // 2027-01-19
  const B = "7bc0bcd9-1af4-4d9e-be83-6046d8cfd4b0"; // 2026-11-24, CANCELLED
  const call = async (id: string, v: boolean) => {
    const r = await db.rpc("rpc_confirm_session_attendance", { p_session_id: id, p_confirmed: v });
    return r.error ? `error ${r.error.message}` : String(r.data);
  };
  console.log(`\n===== future-date guard (RPC, walkthrough account's own JWT)`);
  console.log(`CONTROL confirm A (01.12, past): ${await call(A, true)}`);
  console.log(`CONTROL withdraw A:              ${await call(A, false)}`);
  console.log(`PROBE   confirm C (19.01.2027):  ${await call(C, true)}`);
  // Step 5 (item 199 / item 184): does the database accept a confirmation on
  // a CANCELLED workshop? Same account, same RPC; A above is the control
  // (a planned past workshop, accepted). Withdrawn at once.
  console.log(`PROBE   confirm B (24.11, CANCELLED): ${await call(B, true)}`);
  const { data: bMid } = await admin.from("sessions").select("status, trainer_principal_confirmed_at").eq("id", B).single();
  console.log(`        B now: status=${bMid?.status}, confirmed_at=${bMid?.trainer_principal_confirmed_at ?? "null"}`);
  console.log(`RESTORE withdraw B:              ${await call(B, false)}`);
  const { data: rows } = await admin.from("sessions").select("session_date, status, trainer_principal_confirmed_at").in("id", [A, B, C]);
  for (const r of rows ?? []) console.log(`after: ${r.session_date} ${r.status} confirmed_at = ${r.trainer_principal_confirmed_at ?? "null"}`);
}
if (process.argv.includes("--guard")) guardProbe().catch((e) => { console.error(e); process.exit(1); });

// Only the state-(b) screens, without re-signing-in every walkthrough account.
if (process.argv.includes("--only-b3")) {
  (async () => {
    const allDone = await cookieFor("maxdigitalro+trainerb3@gmail.com");
    await show("trainerb3 (all confirmed, nothing ahead)", allDone, "/my-work");
    await show("trainerb3 (all confirmed, nothing ahead)", allDone, "/groups");
    const walk = await cookieFor("maxdigitalro+trainerwalk@gmail.com");
    await show("trainerwalk", walk, "/admin/users");
    await show("trainerwalk", walk, "/payroll");
  })().catch((e) => { console.error(e); process.exit(1); });
}
