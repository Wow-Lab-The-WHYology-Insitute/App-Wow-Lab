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
 */

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "fs";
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

const TESTS_DIR = "db/tests";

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
  return runWithRetry(() => execWithTimeout(cli, ["db", "query", "--linked", "--file", path], BLOCK_TIMEOUT_S), {
    timeoutSeconds: BLOCK_TIMEOUT_S,
    attempts: INFRA_ATTEMPTS,
    backoffSeconds: INFRA_BACKOFF_S,
    sleep: sleepSync,
    onRetry: (r, attempt, wait) =>
      console.log(`  block ${index + 1}: INFRA (${r.code}) on attempt ${attempt}, the block did not run -- retrying in ${wait} s`),
  });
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

  try {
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
