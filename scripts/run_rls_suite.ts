/**
 * run_rls_suite.ts — the one command that runs every db/tests/*.sql file
 * against the live linked database and prints pass/fail per assertion.
 *
 * Built 2026-09-22 (OPEN_ITEMS.md item 86/88) because the suite had no
 * runner at all before this -- every file's own header said "run
 * block-by-block in the SQL Editor," which is exactly why
 * rls_clients_contracts.sql (broken since 2026-08-18) and
 * rls_ws_d_write.sql (silently giving false-positive passes since
 * 2026-08-21, including on its own sabotage self-check) went unnoticed
 * for a month: nothing ever ran them, so nothing could fail loudly.
 *
 * What it does: for every db/tests/*.sql file, splits on the file's own
 * `begin;` / `rollback;` block convention (every block already rolls
 * back on its own -- this script never commits anything), runs each
 * block through `supabase db query --linked --file`, and parses the
 * result. A block can fail two different ways, both reported distinctly:
 *   - HARD ERROR: the block itself didn't run (a broken column
 *     reference, a missing fixture, a syntax error) -- this is what
 *     rls_clients_contracts.sql did for a month.
 *   - ASSERTION FAILURE: the block ran fine but returned one or more
 *     rows with pass = false.
 * Both count as a suite failure. Exit code is 1 if EITHER kind of
 * failure occurred anywhere, 0 only if every block ran AND every
 * assertion passed -- a broken suite cannot read as passing.
 *
 * Run after any migration that touches CREATE POLICY / DROP POLICY /
 * ALTER POLICY, or any migration that renames/drops a column a policy or
 * a test reads (that's what broke it twice already):
 *   npx tsx scripts/run_rls_suite.ts
 *
 * Two invocations against the same linked project at once are refused at
 * startup (rls_suite_lock.ts, exit 2, holder's pid in the message): every
 * block spawns its own
 * `supabase db query --linked` subprocess, which negotiates a fresh
 * ad-hoc login role per call (confirmed by reading the CLI binary itself,
 * 2026-11-10) -- two full suites at once roughly doubles the rate of
 * those role-creation/connect attempts in the same short window, which
 * is exactly the shape of the transient "failed to connect as temp role"
 * block errors seen that day on two unrelated files, gone on the next,
 * non-concurrent run.
 *
 * Three outcomes besides pass/fail, since 2026-12-03 (item 210):
 *   - TIMED OUT: every block has a hard timeout (RLS_SUITE_BLOCK_TIMEOUT_S,
 *     default 180). A failure, never retried.
 *   - DID NOT RUN (infrastructure): the CLI failed before any SQL (login
 *     role / temp-role connect). Retried; if it still did not run, it is
 *     neither passed nor failed, and the suite ends INCOMPLETE (exit 3).
 *   - The last two lines are the counts and the verdict; "did not run" is
 *     on both. Rules and their test: rls_suite_block.ts,
 *     test_rls_suite_block.ts.
 *
 * UNREAD ASSERTIONS, since 2026-12-03 (item 214): the CLI returns only the
 * last result set that has rows, so an assertion anywhere else in a block
 * can never fail. Every statement that can return rows is also run as the
 * last statement of a truncated copy of its block, and the suite FAILS on
 * an assertion that is not the one read, or on a probe that cannot show
 * what it returns. A live self-check (a hidden failing assertion must be
 * named, a clean block must not) runs first, every time. Probes that
 * returned rows are cached by their exact SQL in
 * scripts/rls_suite_unread_cache.json; RLS_SUITE_UNREAD_FULL=1 ignores the
 * cache. Rules and their test: rls_suite_unread.ts, test_rls_suite_unread.ts.
 */

import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { acquireSuiteLock } from "./rls_suite_lock";
import { checkControls, againstBaseline, type CheckedBlock } from "./test_controls_check";
import {
  execWithTimeout,
  resolveCliBinary,
  runWithRetry,
  sleepSync,
  verdict,
  type BlockResult,
} from "./rls_suite_block";
import { checkBlock, runSelfCheck, type Cache, type RunProbe } from "./rls_suite_unread";

const TESTS_DIR = "db/tests";
const UNREAD_CACHE = "scripts/rls_suite_unread_cache.json";

// The comment lines between one block's `rollback;` and the next `begin;`
// are that block's header: where it says which point it is and, for §27,
// which point is its control (test_controls_check.ts).
function splitBlocks(sql: string): { sql: string; header: string }[] {
  const lines = sql.split("\n");
  const blocks: { sql: string; header: string }[] = [];
  let current: string[] | null = null;
  let header: string[] = [];
  for (const line of lines) {
    if (/^begin;\s*$/.test(line)) {
      current = [line];
    } else if (current) {
      current.push(line);
      if (/^rollback;\s*$/.test(line)) {
        blocks.push({ sql: current.join("\n"), header: header.join("\n") });
        current = null;
        header = [];
      }
    } else if (/^\s*--/.test(line)) {
      header.push(line);
    }
  }
  return blocks;
}

const BLOCK_TIMEOUT_S = Number(process.env.RLS_SUITE_BLOCK_TIMEOUT_S ?? 180);
const INFRA_ATTEMPTS = Number(process.env.RLS_SUITE_INFRA_ATTEMPTS ?? 3);
const INFRA_BACKOFF_S = (process.env.RLS_SUITE_INFRA_BACKOFF_S ?? "60,180").split(",").map(Number);

// One block: the CLI binary run directly with a hard timeout, an INFRA error
// (raised before any SQL) retried, nothing else retried. rls_suite_block.ts
// holds the rules and their test.
function runBlock(cli: string, blockSql: string, tmpDir: string, index: number): { result: BlockResult; attempts: number } {
  const path = join(tmpDir, `block_${index}.sql`);
  writeFileSync(path, blockSql);
  return runSql(cli, path);
}

function runSql(cli: string, path: string): { result: BlockResult; attempts: number } {
  return runWithRetry(() => execWithTimeout(cli, ["db", "query", "--linked", "--file", path], BLOCK_TIMEOUT_S), {
    timeoutSeconds: BLOCK_TIMEOUT_S,
    attempts: INFRA_ATTEMPTS,
    backoffSeconds: INFRA_BACKOFF_S,
    sleep: sleepSync,
    onRetry: (r, attempt, wait) =>
      console.log(`  INFRA (${r.code}) on attempt ${attempt}, the SQL did not run -- retrying in ${wait} s`),
  });
}

// One probe of the unread-assertion check: the same CLI call as a block.
function probeRunner(cli: string, tmpDir: string, counter: { n: number; retried: number }): RunProbe {
  return (sql: string) => {
    const path = join(tmpDir, `probe_${counter.n++}.sql`);
    writeFileSync(path, sql);
    const { result, attempts } = runSql(cli, path);
    counter.retried += attempts - 1;
    if (result.kind === "rows") return { kind: "rows", rows: result.rows as Record<string, unknown>[] };
    if (result.kind === "infra") return { kind: "infra", message: `${result.code}: ${result.message}` };
    if (result.kind === "timeout") return { kind: "error", message: `timed out after ${result.seconds} s` };
    return { kind: "error", message: result.message };
  };
}

function main() {
  const lock = acquireSuiteLock();
  if (!lock.ok) {
    console.error(
      `Refusing to start: an RLS suite is already running against this project ` +
        `(pid ${lock.holderPid ?? "unknown"}${lock.holderStartedAt ? `, started ${lock.holderStartedAt}` : ""}). ` +
        `Concurrent runs make RLS blocks fail to connect. Lock: ${lock.lockPath}`,
    );
    process.exit(2);
  }

  const { readdirSync } = require("fs") as typeof import("fs");
  const files = readdirSync(TESTS_DIR)
    .filter((f: string) => f.endsWith(".sql"))
    .sort();

  const cli = resolveCliBinary();
  const tmpDir = mkdtempSync(join(tmpdir(), "rls-suite-"));
  let totalPass = 0;
  let totalFail = 0;
  let totalErrors = 0;
  let totalTimedOut = 0;
  let totalInfra = 0;
  let totalRetried = 0;
  const notRun: string[] = [];
  const failures: string[] = [];
  const checked: CheckedBlock[] = [];
  const unreadFailures: string[] = [];
  const probeCounter = { n: 0, retried: 0 };
  const cache: Cache = {
    entries: !process.env.RLS_SUITE_UNREAD_FULL && existsSync(UNREAD_CACHE) ? JSON.parse(readFileSync(UNREAD_CACHE, "utf8")).entries ?? {} : {},
    used: new Set(),
    hits: 0,
    runs: 0,
  };

  try {
    const runProbe = probeRunner(cli, tmpDir, probeCounter);
    // The rule's own control first: if it cannot see a hidden failing
    // assertion here, it cannot see one anywhere.
    console.log("\nunread-assertion check, self-check (live, never cached)");
    const self = runSelfCheck(runProbe);
    for (const l of self.lines) console.log(l);
    if (!self.ok) unreadFailures.push("unread-assertion check: its own self-check failed -- the rule has no teeth, so nothing below it means anything");

    for (const file of files) {
      const fullPath = join(TESTS_DIR, file);
      const sql = readFileSync(fullPath, "utf8");
      const blocks = splitBlocks(sql);
      console.log(`\n${file} (${blocks.length} block${blocks.length === 1 ? "" : "s"})`);

      blocks.forEach(({ sql: block, header }, i) => {
        const t0 = Date.now();
        const { result, attempts } = runBlock(cli, block, tmpDir, i);
        totalRetried += attempts - 1;
        const secs = Math.round((Date.now() - t0) / 1000);
        if (secs >= 60) console.log(`  block ${i + 1}: slow, ${secs} s over ${attempts} attempt(s)`);
        if (result.kind === "infra") {
          totalInfra++;
          console.log(`  block ${i + 1}: DID NOT RUN (infrastructure, ${result.code}) after ${attempts} attempt(s) -- neither passed nor failed`);
          notRun.push(`${file} block ${i + 1}: ${result.code} -- ${result.message.split("\n")[0]}`);
          return;
        }
        if (result.kind === "timeout") {
          totalTimedOut++;
          console.log(`  block ${i + 1}: TIMED OUT after ${result.seconds} s (killed; may have been mid-SQL, so it counts as a failure)`);
          failures.push(`${file} block ${i + 1}: TIMED OUT after ${result.seconds} s`);
          return;
        }
        if (result.kind === "error") {
          totalErrors++;
          const msg = `  block ${i + 1}: ERROR — ${result.message}`;
          console.log(msg);
          failures.push(`${file} block ${i + 1}: ERROR — ${result.message.split("\n")[0]}`);
          return;
        }
        if (result.rows.length === 0) {
          const msg = `  block ${i + 1}: ERROR — no rows returned (block produced no assertions)`;
          console.log(msg);
          totalErrors++;
          failures.push(`${file} block ${i + 1}: no rows returned`);
          return;
        }
        checked.push({ file, index: i + 1, header, rows: result.rows });
        for (const f of checkBlock(block, runProbe, cache)) {
          if (f.kind === "infra") {
            totalInfra++;
            console.log(`  block ${i + 1}: unread-check probe of statement ${f.statement} DID NOT RUN (infrastructure) -- ${f.message.split("\n")[0]}`);
            notRun.push(`${file} block ${i + 1} statement ${f.statement} (unread-check probe): ${f.message.split("\n")[0]}`);
          } else {
            const what = f.kind === "unread-assertion"
              ? `UNREAD ASSERTION (never read by the suite: ${f.rows.map((r) => `${r.check_name ?? "(unnamed)"}=${r.pass}`).join(", ")})`
              : `UNDETERMINED (${f.why})`;
            console.log(`  UNREAD-CHECK FAIL  block ${i + 1} statement ${f.statement}: ${what} -- ${f.label}`);
            unreadFailures.push(`${file} block ${i + 1} statement ${f.statement}: ${f.kind} -- ${f.label}`);
          }
        }
        for (const row of result.rows) {
          const name = row.check_name ?? "(unnamed check)";
          // SABOTAGE checks deliberately break a policy and assert the
          // suite's OWN assertion then fails (pass: false in the raw
          // row) -- that's the suite having teeth, a runner-level PASS.
          // A sabotage row reading pass: true means the suite did NOT
          // notice the policy was broken -- exactly the rls_ws_d_write.sql
          // bug this runner exists to catch -- a runner-level FAIL.
          const isSabotage = name.startsWith("SABOTAGE");
          const suitePassed = isSabotage ? row.pass !== true : row.pass === true;
          if (suitePassed) {
            totalPass++;
            console.log(`  PASS  ${name}${isSabotage ? "  (correctly flipped to false under a broken policy)" : ""}`);
          } else {
            totalFail++;
            const detail = isSabotage
              ? `  (sabotage did NOT flip to false — this check has no teeth: actual=${JSON.stringify(row.actual)}, expected=${JSON.stringify(row.expected)})`
              : `  (actual=${JSON.stringify(row.actual)}, expected=${JSON.stringify(row.expected)})`;
            console.log(`  FAIL  ${name}${detail}`);
            failures.push(`${file}: ${name}`);
          }
        }
      });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  // §27, executable: every block that asserts a refusal has a control.
  const { violations, declaredNone } = checkControls(checked);
  const baselineFailures = againstBaseline(violations);
  console.log(`\n§27 controls: ${violations.length} probe block(s) without a control (baseline-checked), ${declaredNone.length} declared none.`);
  for (const v of violations) console.log(`  ${v.file} block ${v.index}${v.point ? ` (point ${v.point})` : ""}: ${v.why} -- ${v.probes[0]}`);
  for (const d of declaredNone) console.log(`  declared none: ${d.file} block ${d.index}${d.point ? ` (point ${d.point})` : ""}: ${d.reason}`);
  for (const f of baselineFailures) failures.push(`§27 controls: ${f}`);
  // The unread-assertion check's count. Probes that returned rows are kept
  // for the next run; entries this run did not use are dropped.
  console.log(`\nunread-assertion check: ${cache.runs} probe(s) run, ${cache.hits} from cache, ${probeCounter.retried} retried; ${unreadFailures.length} finding(s).`);
  for (const f of unreadFailures) failures.push(`unread-check: ${f}`);
  totalRetried += probeCounter.retried;
  writeFileSync(
    UNREAD_CACHE,
    JSON.stringify({ note: "rls_suite_unread.ts: column names each probe returned, keyed by sha256 of the exact SQL run. Safe to delete; the next run re-probes.", entries: Object.fromEntries([...cache.used].sort().map((k) => [k, cache.entries[k]])) }, null, 1) + "\n",
  );
  if (process.env.RLS_SUITE_DUMP) writeFileSync(process.env.RLS_SUITE_DUMP, JSON.stringify(checked, null, 1));

  console.log(`\n${"=".repeat(70)}`);
  if (notRun.length > 0) {
    console.log("\nDid NOT run (infrastructure, before any SQL; neither passed nor failed):");
    for (const n of notRun) console.log(`  - ${n}`);
  }
  if (failures.length > 0) {
    console.log("\nFailures:");
    for (const f of failures) console.log(`  - ${f}`);
  }
  // The counts and the verdict are the LAST two lines, together: blocks
  // that did not run are named on the same line as the passes, and the
  // final word is never PASSED while any did not run.
  const otherFailures = failures.length - totalFail - totalErrors - totalTimedOut;
  const v = verdict(
    { passed: totalPass, failed: totalFail, errors: totalErrors, timedOut: totalTimedOut, infra: totalInfra, retried: totalRetried, files: files.length },
    otherFailures,
  );
  console.log(`\n${v.summary}`);
  console.log(v.final);
  process.exit(v.exitCode);
}

main();
