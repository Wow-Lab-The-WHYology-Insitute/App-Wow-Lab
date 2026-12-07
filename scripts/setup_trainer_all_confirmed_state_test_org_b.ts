/**
 * ONE-TIME SETUP (OPEN_ITEMS item 212, 2026-12-07): the SECOND empty state of
 * /my-work for Mihai's phone walkthrough -- "everything confirmed, nothing
 * ahead". That is Teodora's real screen today, and the screen every trainer
 * reaches between two modules. State (a), "nothing, ever", is
 * maxdigitalro+trainerb5@gmail.com and needs no data.
 *
 * Account: maxdigitalro+trainerb3@gmail.com (Trainer, Test Org B, grade 3 --
 * Teodora's grade). Measured before: 0 sessions.
 *
 * What this adds, on the "green_energy" group at client MAX (NOT the
 * walkthrough account's "doctor" group, so steps 1-9's numbers do not move):
 *   2026-11-03  planned, 60 min, b3 principal -- confirmed by b3
 *   2026-11-17  planned, 60 min, b3 principal -- confirmed by b3
 * Both past, both in November (open in Test Org B, and not the current month
 * -- like Teodora, "confirmed this month" reads 0), nothing in the future.
 *
 * Authorship:
 *   - the sessions are inserted by Test Org B's Organization Owner
 *     (test+user-b@wowlab.dev) through PostgREST and RLS, as addSession() does;
 *   - the confirmations are made through app.rpc_confirm_session_attendance
 *     under b3's OWN session, so row_history names b3. They were made by this
 *     script, not by a person tapping the button -- written here so that no
 *     one reads them later as a human act.
 * Nothing in wow-lab is written; asserted at the end against a count taken
 * first. Refuses to run twice.
 *
 * Run: npx tsx --env-file=.env.local scripts/setup_trainer_all_confirmed_state_test_org_b.ts
 */
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const TEST_B_ORG_ID = "09098278-4abc-4de6-a21f-5dc044d15ec4";
const WOW_LAB_ORG_ID = "8e0dcc53-062f-4664-907d-826b9f45bec0";
const GROUP_ID = "bda1f577-f381-4ced-a7f4-4d3399175e95"; // "green_energy", client MAX
const OWNER = "test+user-b@wowlab.dev";
const TRAINER = "maxdigitalro+trainerb3@gmail.com";
const MARK = "WALKTHROUGH item 212 state (b) (2026-12-07), test data";

const admin = createSupabaseClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function sessionFor(email: string) {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !link) throw new Error(`generateLink ${email}: ${error?.message}`);
  const jar = new Map<string, string>();
  const c = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cs: { name: string; value: string }[]) => cs.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { data, error: e2 } = await c.auth.verifyOtp({ token_hash: link.properties!.hashed_token!, type: "magiclink" });
  if (e2 || !data.session) throw new Error(`verifyOtp ${email}: ${e2?.message}`);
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
  const { data: existing } = await admin.from("sessions").select("id").eq("notes", MARK);
  if ((existing ?? []).length > 0) throw new Error(`already run: ${existing!.length} row(s) carry the mark`);

  const { data: trainer } = await admin.from("users").select("id").eq("email", TRAINER).single();
  const { count: before } = await admin
    .from("sessions")
    .select("id", { count: "exact", head: true })
    .or(`trainer_principal_id.eq.${trainer!.id},trainer_secundar_id.eq.${trainer!.id}`);
  if (before !== 0) throw new Error(`${TRAINER} already has ${before} session(s); this state needs exactly the two below`);

  const wowLabBefore = await count(WOW_LAB_ORG_ID);
  const owner = await sessionFor(OWNER);

  const base = {
    organization_id: TEST_B_ORG_ID,
    group_id: GROUP_ID,
    trainer_principal_id: trainer!.id,
    location_tier: "bucuresti",
    duration_minutes: 60,
    notes: MARK,
    status: "planned",
  };
  const { data, error } = await owner.db
    .from("sessions")
    .insert([
      { ...base, session_date: "2026-11-03" },
      { ...base, session_date: "2026-11-17" },
    ])
    .select("id, session_date");
  if (error) throw new Error(`insert as the Test Org B owner: ${error.message}`);
  for (const r of data ?? []) console.log(`created ${r.session_date} ${r.id}`);

  const b3 = await sessionFor(TRAINER);
  for (const r of data ?? []) {
    const { data: res, error: e } = await b3.db.rpc("rpc_confirm_session_attendance", { p_session_id: r.id, p_confirmed: true });
    if (e || res !== "ok") throw new Error(`confirm ${r.session_date} as b3: ${e?.message ?? res}`);
  }

  const { data: after } = await admin
    .from("sessions")
    .select("session_date, status, trainer_principal_confirmed_at")
    .eq("trainer_principal_id", trainer!.id)
    .order("session_date");
  for (const r of after ?? []) console.log(`b3: ${r.session_date} ${r.status} confirmed_at=${r.trainer_principal_confirmed_at}`);
  const future = (after ?? []).filter((r) => r.session_date >= new Date().toISOString().slice(0, 10)).length;
  const unconfirmed = (after ?? []).filter((r) => r.trainer_principal_confirmed_at === null).length;
  if ((after ?? []).length !== 2 || future !== 0 || unconfirmed !== 0) throw new Error(`state (b) not reached: ${JSON.stringify(after)}`);

  const { data: hist } = await admin
    .from("row_history")
    .select("row_id, actor_user_id, changed_at")
    .eq("table_name", "sessions")
    .in("row_id", (data ?? []).map((r) => r.id));
  for (const h of hist ?? []) console.log(`row_history ${h.row_id}: actor = ${h.actor_user_id === b3.id ? "b3 (own session)" : h.actor_user_id === owner.id ? "the owner" : h.actor_user_id}`);

  const wowLabAfter = await count(WOW_LAB_ORG_ID);
  if (wowLabAfter !== wowLabBefore) throw new Error(`wow-lab sessions moved: ${wowLabBefore} -> ${wowLabAfter}`);
  console.log(`wow-lab sessions unchanged: ${wowLabAfter}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
