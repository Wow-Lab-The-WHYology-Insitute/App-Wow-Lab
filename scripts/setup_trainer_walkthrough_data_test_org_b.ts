/**
 * ONE-TIME SETUP (OPEN_ITEMS item 212, 2026-12-07): the data Mihai's phone
 * walkthrough of the trainer path needs, in WOW LAB Test Org B, on his
 * walkthrough account maxdigitalro+trainerwalk@gmail.com.
 *
 * What already existed (measured 2026-12-07): three workshops on the
 * "doctor" group at client MAX -- 20.10 and 28.10 confirmed (by Mihai,
 * 29.10), 10.11 past and unconfirmed. Nothing cancelled, nothing future.
 *
 * What this adds, on the same group, the walkthrough account as principal:
 *   A  2026-12-01  planned, 60 min  -- a past workshop THIS month, to confirm
 *                                       and withdraw (steps 3-4)
 *   B  2026-11-24  CANCELLED         -- the Confirm button on a cancelled
 *                                       workshop (step 5, item 199) and the
 *                                       banner that counts it (item 184);
 *                                       inserted planned, then cancelled
 *                                       through app.rpc_cancel_session
 *   C  2027-01-19  planned, 60 min  -- a future workshop (step 6)
 *
 * Written with a REAL session of Test Org B's Organization Owner
 * (test+user-b@wowlab.dev), through PostgREST and RLS, the same INSERT
 * addSession() makes: the author in row_history and cancelled_by is a
 * person, not a NULL (§19/§23). Nothing in wow-lab is written; asserted at
 * the end against a count taken first. Refuses to run twice.
 *
 * Run: npx tsx --env-file=.env.local scripts/setup_trainer_walkthrough_data_test_org_b.ts
 */
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const TEST_B_ORG_ID = "09098278-4abc-4de6-a21f-5dc044d15ec4";
const WOW_LAB_ORG_ID = "8e0dcc53-062f-4664-907d-826b9f45bec0";
const GROUP_ID = "c4e3ba3d-c634-4414-b65d-0edc4ff41c91"; // "doctor", client MAX
const OWNER = "test+user-b@wowlab.dev";
const TRAINER = "maxdigitalro+trainerwalk@gmail.com";
const MARK = "WALKTHROUGH item 212 (2026-12-07), test data";

const admin = createSupabaseClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function ownerClient() {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: OWNER });
  if (error || !link) throw new Error(`generateLink: ${error?.message}`);
  const jar = new Map<string, string>();
  const c = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cs: { name: string; value: string }[]) => cs.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { data, error: e2 } = await c.auth.verifyOtp({ token_hash: link.properties!.hashed_token!, type: "magiclink" });
  if (e2 || !data.session) throw new Error(`verifyOtp: ${e2?.message}`);
  return {
    id: data.session.user.id,
    db: createSupabaseClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
    }),
  };
}

async function count(org: string) {
  const { count: n } = await admin.from("sessions").select("id", { count: "exact", head: true }).eq("organization_id", org);
  return n ?? -1;
}

async function main() {
  const { data: existing } = await admin.from("sessions").select("id").eq("group_id", GROUP_ID).eq("notes", MARK);
  if ((existing ?? []).length > 0) throw new Error(`already run: ${existing!.length} row(s) carry the mark`);

  const { data: trainer } = await admin.from("users").select("id").eq("email", TRAINER).single();
  const wowLabBefore = await count(WOW_LAB_ORG_ID);
  const owner = await ownerClient();

  const base = {
    organization_id: TEST_B_ORG_ID,
    group_id: GROUP_ID,
    trainer_principal_id: trainer!.id,
    location_tier: "bucuresti",
    duration_minutes: 60,
    notes: MARK,
  };
  const rows = [
    { ...base, session_date: "2026-12-01", status: "planned" },
    { ...base, session_date: "2026-11-24", status: "planned" },
    { ...base, session_date: "2027-01-19", status: "planned" },
  ];
  const { data, error } = await owner.db.from("sessions").insert(rows).select("id, session_date, status");
  if (error) throw new Error(`insert as the Test Org B owner: ${error.message}`);
  for (const r of data ?? []) console.log(`created ${r.session_date} ${r.status} ${r.id}`);

  // B is cancelled the way the app cancels: app.rpc_cancel_session, gated on
  // sessions.create, cancelled_by = the caller's verified session. App users
  // hold no INSERT grant on the cancellation columns (measured 2026-12-07),
  // so a row cannot be born cancelled outside a migration.
  const b = (data ?? []).find((r) => r.session_date === "2026-11-24")!;
  const { data: cancel, error: cancelErr } = await owner.db.rpc("rpc_cancel_session", {
    p_session_id: b.id,
    p_category: "scoala_a_anulat_anuntat",
    p_note: null,
  });
  if (cancelErr || cancel !== "ok") throw new Error(`rpc_cancel_session: ${cancelErr?.message ?? cancel}`);
  const { data: bNow } = await admin.from("sessions").select("status, cancelled_by").eq("id", b.id).single();
  console.log(`cancelled 2026-11-24: status=${bNow?.status}, cancelled_by = ${bNow?.cancelled_by === owner.id ? "the Test Org B owner" : bNow?.cancelled_by}`);

  const { data: hist } = await admin
    .from("row_history")
    .select("row_id, actor_user_id")
    .eq("table_name", "sessions")
    .in("row_id", (data ?? []).map((r) => r.id));
  for (const h of hist ?? []) console.log(`row_history ${h.row_id}: actor = ${h.actor_user_id === owner.id ? "the Test Org B owner" : h.actor_user_id}`);

  const wowLabAfter = await count(WOW_LAB_ORG_ID);
  if (wowLabAfter !== wowLabBefore) throw new Error(`wow-lab sessions moved: ${wowLabBefore} -> ${wowLabAfter}`);
  console.log(`wow-lab sessions unchanged: ${wowLabAfter}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
