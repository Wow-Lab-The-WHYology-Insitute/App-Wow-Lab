/**
 * test_rls_suite_block.ts — the block runner's own test (item 210), no
 * database. It starts with the sabotage: a retry rule that retries
 * EVERYTHING must be caught, because that rule is "run it again until it
 * is green" and the whole point of the INFRA class is that it never is.
 *   npx tsx scripts/test_rls_suite_block.ts
 */
import {
  classify,
  execWithTimeout,
  runWithRetry,
  verdict,
  type BlockResult,
  type Exec,
  type RunOptions,
} from "./rls_suite_block";

let failed = 0;
function expect(name: string, cond: boolean) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failed++;
}

const rows = (pass: boolean) => JSON.stringify({ rows: [{ check_name: "x is refused", pass }] });
const cliError = (code: string, message = "boom") => JSON.stringify({ _tag: "Error", error: { code, message } });
/** An executor that answers from a script, and counts its calls. */
function scripted(outputs: { stdout: string; timedOut?: boolean }[]) {
  let calls = 0;
  const exec: Exec = () => {
    const o = outputs[Math.min(calls, outputs.length - 1)];
    calls++;
    return { stdout: o.stdout, timedOut: o.timedOut ?? false };
  };
  return { exec, calls: () => calls };
}
const opts = (extra: Partial<RunOptions> = {}): RunOptions => ({
  timeoutSeconds: 180,
  attempts: 3,
  backoffSeconds: [0],
  sleep: () => {},
  ...extra,
});

// The property every retry rule must have: a failed assertion is reported
// as it came, from ONE attempt.
function neverRetriesAssertions(o: RunOptions): boolean {
  const s = scripted([{ stdout: rows(false) }, { stdout: rows(true) }]);
  const { result, attempts } = runWithRetry(s.exec, o);
  return attempts === 1 && s.calls() === 1 && result.kind === "rows" && result.rows[0].pass === false;
}

// 1. SABOTAGE first: a rule that retries everything is caught by the
//    property; the real rule satisfies it.
expect("SABOTAGE: a retry-everything rule is caught (a failed assertion would turn green on attempt 2)",
  neverRetriesAssertions(opts({ retryable: () => true })) === false);
expect("the real rule never retries a failed assertion", neverRetriesAssertions(opts()) === true);

// 2-4. Nothing that ran, or may have run, is retried.
{
  const s = scripted([{ stdout: cliError("LegacyDbQueryUnexpectedStatusError", "ERROR: 42883 ...") }, { stdout: rows(true) }]);
  const r = runWithRetry(s.exec, opts());
  expect("a SQL error is not retried and stays an error", s.calls() === 1 && r.result.kind === "error");
}
{
  const s = scripted([{ stdout: cliError("P0001", "1. FAIL - a report line") }, { stdout: rows(true) }]);
  const r = runWithRetry(s.exec, opts());
  expect("a P0001 report with a FAIL line is not retried", s.calls() === 1 && r.result.kind === "rows" && r.result.rows[0].pass === false);
}
{
  const s = scripted([{ stdout: "", timedOut: true }, { stdout: rows(true) }]);
  const r = runWithRetry(s.exec, opts());
  expect("a timed-out block is not retried and is a timeout (it may have been mid-SQL)", s.calls() === 1 && r.result.kind === "timeout");
}

// 5-7. The three INFRA codes, and only them, are retried.
for (const code of ["LegacyDbConfigLoginRoleNetworkError", "LegacyDbConfigLoginRoleStatusError", "LegacyDbConfigConnectTempRoleError"]) {
  const s = scripted([{ stdout: cliError(code, "failed to initialise login role: TransportError") }, { stdout: rows(true) }]);
  const r = runWithRetry(s.exec, opts());
  expect(`${code} is retried, and the block's real result is the one reported`,
    s.calls() === 2 && r.attempts === 2 && r.result.kind === "rows" && r.result.rows[0].pass === true);
}

// 8. INFRA that persists ends as INFRA after exactly `attempts` calls, with
//    the waits between them.
{
  const waits: number[] = [];
  const s = scripted([{ stdout: cliError("LegacyDbConfigLoginRoleNetworkError") }]);
  const r = runWithRetry(s.exec, opts({ attempts: 3, backoffSeconds: [60, 180], sleep: (w) => waits.push(w) }));
  expect("persistent INFRA ends as INFRA after 3 attempts, waiting 60 then 180 s",
    r.result.kind === "infra" && s.calls() === 3 && waits.join(",") === "60,180");
}

// 9. classify reads the code, not the message.
{
  const r: BlockResult = classify({ stdout: cliError("SomethingElse", "failed to initialise login role: TransportError"), timedOut: false }, 180);
  expect("a message that merely mentions the login role is not INFRA (the code decides)", r.kind === "error");
}

// 10-13. The final line.
{
  const base = { passed: 662, failed: 0, errors: 0, timedOut: 0, infra: 0, retried: 0, files: 37 };
  const v1 = verdict({ ...base, infra: 7 });
  expect("blocks that did not run: exit 3, and the LAST line says DID NOT RUN and not PASSED",
    v1.exitCode === 3 && /DID NOT RUN/.test(v1.final) && !/PASSED/.test(v1.final) && /7 DID NOT RUN/.test(v1.summary));
  const v2 = verdict({ ...base, retried: 2 });
  expect("all blocks ran after retries: PASSED, and the retries are on the last line",
    v2.exitCode === 0 && /PASSED/.test(v2.final) && /2 block attempt\(s\) were retried/.test(v2.final));
  const v3 = verdict({ ...base, failed: 1, infra: 2 });
  expect("a failure plus blocks that did not run: exit 1, both on the last line",
    v3.exitCode === 1 && /FAILED/.test(v3.final) && /2 block\(s\) DID NOT RUN/.test(v3.final));
  const v4 = verdict({ ...base, timedOut: 1 });
  expect("a timeout alone fails the suite", v4.exitCode === 1 && /FAILED/.test(v4.final));
}

// 14. The per-block timeout is real: a process that would run 30 s is
//     killed at 1 s, and the call returns promptly.
{
  const t0 = Date.now();
  const o = execWithTimeout("/bin/sleep", ["30"], 1);
  const ms = Date.now() - t0;
  expect(`a 30 s process is killed by a 1 s timeout (returned after ${ms} ms)`, o.timedOut && ms < 5000);
  const ok = execWithTimeout("/bin/echo", ["{\"rows\":[]}"], 5);
  expect("CONTROL: a fast process is not reported as timed out", !ok.timedOut && ok.stdout.includes("rows"));
}

console.log(failed === 0 ? "\nall passed" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
