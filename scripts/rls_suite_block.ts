/**
 * rls_suite_block.ts — how run_rls_suite.ts runs ONE block, and what the
 * result is allowed to mean (OPEN_ITEMS item 210, Mihai 2026-12-03).
 *
 * Measured 2026-11-27: for about 15 minutes, `supabase db query --linked`
 * calls hung 90-600 s and ended in a CLI error raised BEFORE any SQL ran
 * (the temporary login role could not be created, or not connected with).
 * Seven blocks were reported as ERROR, then passed when rerun alone. Two
 * defects, fixed separately:
 *
 * 1. NO TIMEOUT. One block held the run for 10 minutes. Every block now
 *    has a timeout (RLS_SUITE_BLOCK_TIMEOUT_S, default 180 s; normal blocks
 *    take 4-17 s). The CLI binary is run directly, not through npx, so the
 *    kill reaches the process that holds the connection. A timed-out block
 *    is a FAILURE: it may have been half-way through its SQL, so it is not
 *    known to have not run, and it is never retried.
 *
 * 2. A NETWORK FAILURE REPORTED AS A TEST FAILURE. A block whose CLI error
 *    is one of INFRA_CODES never ran: those errors come before the first
 *    statement, so the BEGIN/ROLLBACK block was never reached. Such a
 *    block is retried (RLS_SUITE_INFRA_ATTEMPTS, default 3, with waits
 *    from RLS_SUITE_INFRA_BACKOFF_S, default "60,180"). If it still did not
 *    run, its verdict is INFRA: "did not run" -- never FAILED and never
 *    passed. Every retry is counted on the final line.
 *
 * What is NEVER retried: an assertion that failed, a SQL error, a P0001
 * report, an empty result, a timeout. A retry of any of those would be
 * "run it again until it is green", which is how a real failure hides. The
 * test starts with exactly that sabotage: scripts/test_rls_suite_block.ts.
 */
import { spawnSync } from "child_process";
import { createRequire } from "module";
import os from "os";
import path from "path";

export type Row = { check_name?: string; pass?: boolean; actual?: unknown; expected?: unknown };
export type BlockResult =
  | { kind: "rows"; rows: Row[] }
  | { kind: "error"; message: string }
  | { kind: "infra"; code: string; message: string }
  | { kind: "timeout"; seconds: number };

export type ExecOutcome = { stdout: string; timedOut: boolean };
export type Exec = () => ExecOutcome;

// CLI error codes that are raised before the block's SQL is sent. Read from
// the CLI binary (2.109.1) on 2026-11-27: the login-role request failing
// at the network level or with an HTTP status (a 429 would land here), and
// the temporary role failing to connect.
export const INFRA_CODES = [
  "LegacyDbConfigLoginRoleNetworkError",
  "LegacyDbConfigLoginRoleStatusError",
  "LegacyDbConfigConnectTempRoleError",
] as const;

export function classify(outcome: ExecOutcome, timeoutSeconds: number): BlockResult {
  if (outcome.timedOut) return { kind: "timeout", seconds: timeoutSeconds };
  const stdout = outcome.stdout;
  const m = stdout.match(/\{[\s\S]*\}/);
  if (!m) return { kind: "error", message: stdout.trim().slice(0, 500) };
  let parsed: unknown;
  try {
    parsed = JSON.parse(m[0]);
  } catch {
    return { kind: "error", message: `Could not parse response JSON: ${stdout.trim().slice(0, 500)}` };
  }
  const obj = parsed as { rows?: Row[]; error?: { code?: string; message?: string } };
  if (obj.error) {
    const code = obj.error.code ?? "";
    const msg = obj.error.message ?? "";
    if ((INFRA_CODES as readonly string[]).includes(code)) return { kind: "infra", code, message: msg.slice(0, 300) };
    // A block that ends in `raise exception '%', report;` as its own
    // reporting convention surfaces here as a P0001 error whose message
    // IS the report -- extract embedded PASS/FAIL lines rather than
    // treating this as a hard failure.
    const passFailLines = msg.match(/\d+[a-z]?\.\s*(PASS|FAIL)[^\n]*/g);
    if (passFailLines && passFailLines.length > 0) {
      const rows: Row[] = passFailLines.map((line) => ({
        check_name: line.replace(/^\d+[a-z]?\.\s*(PASS|FAIL)\s*-\s*/, ""),
        pass: /^\d+[a-z]?\.\s*PASS/.test(line),
      }));
      return { kind: "rows", rows };
    }
    return { kind: "error", message: msg.slice(0, 500) };
  }
  return { kind: "rows", rows: obj.rows ?? [] };
}

/** The one rule about retries. Exported so the test can sabotage it. */
export const isRetryable = (r: BlockResult) => r.kind === "infra";

export type RunOptions = {
  timeoutSeconds: number;
  attempts: number;
  backoffSeconds: number[];
  sleep: (seconds: number) => void;
  retryable?: (r: BlockResult) => boolean;
  onRetry?: (r: Extract<BlockResult, { kind: "infra" }>, attempt: number, waitSeconds: number) => void;
};

export function runWithRetry(exec: Exec, opts: RunOptions): { result: BlockResult; attempts: number } {
  const retryable = opts.retryable ?? isRetryable;
  let attempt = 0;
  for (;;) {
    attempt++;
    const result = classify(exec(), opts.timeoutSeconds);
    if (!retryable(result) || attempt >= opts.attempts) return { result, attempts: attempt };
    const wait = opts.backoffSeconds[Math.min(attempt - 1, opts.backoffSeconds.length - 1)] ?? 0;
    if (result.kind === "infra") opts.onRetry?.(result, attempt, wait);
    opts.sleep(wait);
  }
}

export function sleepSync(seconds: number) {
  if (seconds > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

/**
 * The CLI binary itself, resolved the same way node_modules/supabase/dist/
 * supabase.js resolves it. Running it directly (not `npx supabase`) matters
 * for the timeout: npx and the wrapper are parents, and killing a parent
 * leaves the binary -- the process holding the stuck connection -- alive.
 */
export function resolveCliBinary(): string {
  const override = process.env.SUPABASE_CLI_BINARY_OVERRIDE;
  if (override) return override;
  const platforms: Record<string, Record<string, string[]>> = {
    darwin: { arm64: ["darwin-arm64"], x64: ["darwin-x64"] },
    linux: { arm64: ["linux-arm64", "linux-arm64-musl"], x64: ["linux-x64", "linux-x64-musl"] },
    win32: { arm64: ["windows-arm64"], x64: ["windows-x64"] },
  };
  const req = createRequire(path.join(process.cwd(), "package.json"));
  for (const suffix of platforms[process.platform]?.[os.arch()] ?? []) {
    try {
      const pkg = path.dirname(req.resolve(`@supabase/cli-${suffix}/package.json`));
      return path.join(pkg, "bin", process.platform === "win32" ? "supabase.exe" : "supabase");
    } catch {
      /* next candidate */
    }
  }
  throw new Error(`No Supabase CLI binary package found for ${process.platform}-${os.arch()}`);
}

/** Runs a command with a hard timeout; SIGKILL on expiry. */
export function execWithTimeout(command: string, args: string[], timeoutSeconds: number): ExecOutcome {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutSeconds * 1000,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT" || r.signal === "SIGKILL";
  return { stdout: (r.stdout || r.stderr || (r.error ? String(r.error) : "")) as string, timedOut };
}

export type Counts = {
  passed: number;
  failed: number;
  errors: number;
  timedOut: number;
  infra: number;
  retried: number;
  files: number;
};

/**
 * The final line. A suite with blocks that did not run is NOT a pass, and
 * says so on the last line, in words, not only in the exit code: "662
 * passed, 7 INFRA" read in a hurry turns green (Mihai). Exit codes: 0
 * passed; 1 failed (failures, errors or timeouts, with or without INFRA);
 * 3 incomplete (no failure, but some block did not run). 2 is the lock's.
 */
export function verdict(c: Counts, otherFailures = 0): { summary: string; final: string; exitCode: 0 | 1 | 3 } {
  const summary =
    `${c.passed} passed, ${c.failed} failed, ${c.errors} block error(s), ${c.timedOut} timed out, ` +
    `${c.infra} DID NOT RUN (infrastructure), ${c.retried} retried, across ${c.files} files.`;
  const failing = c.failed + c.errors + c.timedOut + otherFailures > 0;
  const retriedNote = c.retried > 0 ? ` ${c.retried} block attempt(s) were retried after an infrastructure error.` : "";
  if (failing) {
    const notRun = c.infra > 0 ? ` AND ${c.infra} block(s) DID NOT RUN (infrastructure).` : "";
    return { summary, final: `Suite FAILED.${notRun}${retriedNote}`, exitCode: 1 };
  }
  if (c.infra > 0) {
    return {
      summary,
      final: `Suite INCOMPLETE: ${c.infra} block(s) DID NOT RUN (infrastructure). This is NOT a pass.${retriedNote}`,
      exitCode: 3,
    };
  }
  return { summary, final: `Suite PASSED.${retriedNote}`, exitCode: 0 };
}
