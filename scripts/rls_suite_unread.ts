/**
 * rls_suite_unread.ts — finds, BY EXECUTION, every assertion in a test block
 * that the suite never reads (OPEN_ITEMS item 214, Mihai 2026-12-03).
 *
 * Why it exists: `supabase db query --linked` returns ONLY the last result
 * set of a block (measured 2026-12-03 with a two-SELECT block, false then
 * true: the CLI returned only the true row, in text, json and stream-json
 * alike). An assertion in any earlier statement can never fail the suite.
 * A test that cannot fail is not a test.
 *
 * Why by execution and not by reading the SQL: the first count of these (19)
 * came from a text scan that looked for `check_name` in statements starting
 * with SELECT or WITH. That scan cannot know what it misses -- an assertion
 * without `check_name`, an `insert ... returning`, a VALUES list, a leading
 * comment -- the same shape as the item 198 audit that missed an
 * unfiltered subquery. Here, the only text decision is a conservative one:
 * which statements the GRAMMAR guarantees never return rows (BEGIN, SET,
 * CREATE, DO, a DML statement with no RETURNING anywhere in it...). Every
 * other statement is RUN as the last statement of a truncated copy of the
 * block (everything before it, a marker row, the statement, ROLLBACK), and
 * what it returns is read. It is an unread assertion if its rows have a
 * `pass` column -- the runner's own definition of an assertion -- and it is
 * not the block's last row-returning statement. A false "can return rows"
 * costs one extra probe; a false "cannot" is the only way to miss, and it
 * is limited to the closed list below, which test_rls_suite_unread.ts
 * checks.
 *
 * The CLI returns the last result set that HAS ROWS, not the last
 * statement's (measured the same day). So the block's last assertion is
 * read only if it returns rows; if it returns none, the suite silently
 * reads an earlier one. The marker row placed before each probed statement
 * makes that visible instead of crediting the statement with earlier rows.
 *
 * A probe that returns NO rows cannot show its columns, so it is not known
 * to be harmless: it is UNDETERMINED, and the suite fails on it like on an
 * unread assertion. A probe that errors is a failure too: the block's own
 * prefix failing means the probe measured nothing.
 */
import { createHash } from "crypto";

/** Splits a block into its top-level statements, without the `;`. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "-" && next === "-") {
      const j = sql.indexOf("\n", i);
      i = j < 0 ? n : j;
      continue;
    }
    if (c === "/" && next === "*") {
      // Block comments nest in PostgreSQL.
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") { depth++; i += 2; }
        else if (sql[i] === "*" && sql[i + 1] === "/") { depth--; i += 2; }
        else i++;
      }
      continue;
    }
    if (c === "'") {
      // E'..' strings take backslash escapes; standard strings only ''.
      const escaped = i > 0 && /[eE]/.test(sql[i - 1]) && (i < 2 || !/[A-Za-z0-9_]/.test(sql[i - 2]));
      i++;
      while (i < n) {
        if (escaped && sql[i] === "\\") { i += 2; continue; }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === '"') {
      i++;
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      // `$1` is a parameter, not a quote; a tag cannot follow an identifier char.
      if (m && !(i > 0 && /[A-Za-z0-9_]/.test(sql[i - 1]))) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        i = end < 0 ? n : end + tag.length;
        continue;
      }
    }
    if (c === ";") {
      out.push(sql.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  if (stripComments(sql.slice(start)).trim()) out.push(sql.slice(start));
  return out.filter((s) => stripComments(s).trim() !== "");
}

/** The statement with comments removed (strings left intact). */
export function stripComments(stmt: string): string {
  return stmt.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

// Statements the grammar guarantees return no result set, by first keyword.
// Closed list: anything not on it is probed. SHOW, EXPLAIN, FETCH, EXECUTE,
// CALL, VALUES, TABLE, SELECT, WITH are deliberately absent.
export const NEVER_ROWS = [
  "begin", "start", "commit", "end", "rollback", "abort", "savepoint", "release",
  "set", "reset", "create", "alter", "drop", "grant", "revoke", "comment",
  "do", "lock", "truncate", "analyze", "vacuum", "refresh", "notify", "listen",
  "unlisten", "discard", "prepare", "deallocate", "declare", "close", "security",
  "reindex", "cluster", "checkpoint", "load",
] as const;
// Row-returning only with RETURNING, which a probe then catches.
export const DML = ["insert", "update", "delete", "merge"] as const;

export function leadingKeyword(stmt: string): string {
  const m = /^[\s(]*([A-Za-z_]+)/.exec(stripComments(stmt));
  return m ? m[1].toLowerCase() : "";
}

/**
 * The statement with every string, quoted identifier, dollar body and
 * parenthesised part blanked out: what is left is its top level. Used to
 * find the main statement of a WITH and a top-level RETURNING.
 */
export function topLevel(stmt: string): string {
  const t = stripComments(stmt);
  let out = "";
  let depth = 0;
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === "'" || c === '"') {
      const q = c;
      i++;
      while (i < t.length && !(t[i] === q && t[i + 1] !== q)) i += t[i] === q ? 2 : 1;
      i++;
      out += " ";
      continue;
    }
    const m = c === "$" ? /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(t.slice(i)) : null;
    if (m) {
      const end = t.indexOf(m[0], i + m[0].length);
      i = end < 0 ? t.length : end + m[0].length;
      out += " ";
      continue;
    }
    if (c === "(") depth++;
    if (depth === 0) out += c;
    else out += " ";
    if (c === ")") depth = Math.max(0, depth - 1);
    i++;
  }
  return out;
}

/**
 * False only when the statement certainly returns no rows. Conservative:
 * the word RETURNING anywhere (even inside a string) keeps a plain DML
 * statement a candidate. A WITH is judged by its MAIN statement, the first
 * SELECT/VALUES/TABLE/INSERT/UPDATE/DELETE/MERGE at the top level after the
 * CTE list (found on the first run, 2026-12-03: `with ins as (insert ...
 * returning ...) insert into s select ...` returns nothing, and was probed
 * as if it could). A WITH whose main statement cannot be found stays a
 * candidate.
 */
export function canReturnRows(stmt: string): boolean {
  const kw = leadingKeyword(stmt);
  if ((NEVER_ROWS as readonly string[]).includes(kw)) return false;
  if ((DML as readonly string[]).includes(kw)) return /\breturning\b/i.test(stmt);
  if (kw === "with") {
    const top = topLevel(stmt);
    const main = /\b(select|values|table|insert|update|delete|merge)\b/i.exec(top);
    if (!main) return true;
    const mk = main[1].toLowerCase();
    if ((DML as readonly string[]).includes(mk)) return /\breturning\b/i.test(top.slice(main.index));
    return true;
  }
  return true;
}

// Put right before the probed statement. The CLI returns the last result
// set that HAS ROWS (measured 2026-12-03: a block whose last SELECT returned
// nothing came back with the previous SELECT's rows). Without the marker, a
// probed statement that returns nothing would be credited with an earlier
// statement's rows. With it, an empty statement shows up as the marker.
export const MARKER_COLUMN = "__unread_probe_marker";
const MARKER = `select true as ${MARKER_COLUMN}`;

/**
 * The indexes to probe: EVERY statement that can return rows, the last one
 * included -- the last one is read only if it returns rows itself.
 */
export function probeIndexes(stmts: string[]): number[] {
  return stmts.map((s, k) => (canReturnRows(s) ? k : -1)).filter((k) => k >= 0);
}

/** The block truncated right after statement k, the marker before it, then rolled back. */
export function probeSql(stmts: string[], k: number): string {
  return [...stmts.slice(0, k), "\n" + MARKER, stmts[k]].join(";") + ";\nrollback;\n";
}

export type ProbeRows = Record<string, unknown>[];
export type ProbeResult = { kind: "rows"; rows: ProbeRows } | { kind: "error"; message: string };
export type ProbeVerdict =
  | { kind: "fine"; columns: string[] }
  | { kind: "unread-assertion"; rows: ProbeRows }
  | { kind: "undetermined"; why: string };

/**
 * What one probe means. `isLast`: the block's last row-returning statement,
 * the one the runner reads -- its assertion rows are fine, but returning
 * nothing is not (the runner would then read an EARLIER statement's rows
 * in its place). An error or an empty result is never "fine".
 */
export function judgeProbe(result: ProbeResult, isLast: boolean): ProbeVerdict {
  if (result.kind === "error") return { kind: "undetermined", why: `the truncated block errored: ${result.message.split("\n")[0]}` };
  const rows = result.rows;
  if (rows.length === 0 || rows.some((r) => Object.prototype.hasOwnProperty.call(r, MARKER_COLUMN))) {
    return {
      kind: "undetermined",
      why: isLast
        ? "the block's last row-returning statement returned no rows, so the suite read an earlier statement's rows in its place"
        : "returned no rows, so its columns are unknown",
    };
  }
  const isAssertion = rows.some((r) => Object.prototype.hasOwnProperty.call(r, "pass"));
  if (isAssertion && !isLast) return { kind: "unread-assertion", rows };
  return { kind: "fine", columns: Object.keys(rows[0]) };
}

/** A one-line label for a statement in a report. */
export function label(stmt: string): string {
  return stripComments(stmt).replace(/\s+/g, " ").trim().slice(0, 110);
}

// ---------------------------------------------------------------------------
// Running the probes (the suite calls this once per block).

export type RunProbe = (sql: string) => ProbeResult | { kind: "infra"; message: string };
export type Cache = { entries: Record<string, string[]>; used: Set<string>; hits: number; runs: number };
export type Finding =
  | { kind: "unread-assertion"; statement: number; label: string; rows: ProbeRows }
  | { kind: "undetermined"; statement: number; label: string; why: string }
  | { kind: "infra"; statement: number; label: string; message: string };

export const probeKey = (sql: string) => createHash("sha256").update(sql).digest("hex");

/**
 * Probes one block. Only a probe that returned rows is cached, as its column
 * names, keyed by the exact SQL that was run: change any statement up to and
 * including the probed one and it is run again. Whether a statement is the
 * last row-returning one is NOT cached -- it is judged from the block as it
 * is now. Never cached: errors, empty results, the self-check.
 */
export function checkBlock(blockSql: string, runProbe: RunProbe, cache: Cache | null): Finding[] {
  const stmts = splitStatements(blockSql);
  const idx = probeIndexes(stmts);
  const findings: Finding[] = [];
  idx.forEach((k, j) => {
    const isLast = j === idx.length - 1;
    const sql = probeSql(stmts, k);
    const key = probeKey(sql);
    let result: ProbeResult;
    const cached = cache?.entries[key];
    if (cache && cached) {
      cache.hits++;
      cache.used.add(key);
      result = { kind: "rows", rows: [Object.fromEntries(cached.map((c) => [c, null]))] };
    } else {
      const r = runProbe(sql);
      if (cache) cache.runs++;
      if (r.kind === "infra") {
        findings.push({ kind: "infra", statement: k + 1, label: label(stmts[k]), message: r.message });
        return;
      }
      result = r;
    }
    const v = judgeProbe(result, isLast);
    if (v.kind === "fine") {
      if (cache) { cache.entries[key] = v.columns; cache.used.add(key); }
      return;
    }
    if (v.kind === "unread-assertion") findings.push({ kind: "unread-assertion", statement: k + 1, label: label(stmts[k]), rows: v.rows });
    else findings.push({ kind: "undetermined", statement: k + 1, label: label(stmts[k]), why: v.why });
  });
  return findings;
}

/**
 * The rule's own control, run live against the database on every suite run
 * (§27 one level up: it is not enough that the probe has a control, the
 * control has to be listened to). Never cached.
 *   - SABOTAGE: a failing assertion followed by a passing one. The suite
 *     reads only the passing one; the rule must name statement 2.
 *   - CONTROL: one assertion, read. The rule must say nothing.
 *   - EMPTY LAST: the last assertion returns no rows, so the CLI hands back
 *     the earlier one. The rule must name both.
 */
export const SELF_CHECK: { name: string; sql: string; expect: string[] }[] = [
  {
    name: "SABOTAGE: an earlier failing assertion is hidden behind a passing one",
    sql: "begin;\nselect 'hidden' as check_name, false as pass;\nselect 'read' as check_name, true as pass;\nrollback;\n",
    expect: ["unread-assertion@2"],
  },
  {
    name: "control: a block whose only assertion is the last statement",
    sql: "begin;\nselect set_config('app.x', '1', true);\nselect 'read' as check_name, true as pass;\nrollback;\n",
    expect: [],
  },
  {
    name: "an empty last assertion makes the CLI return the earlier one",
    sql: "begin;\nselect 'earlier' as check_name, true as pass;\nselect 'empty' as check_name, true as pass where false;\nrollback;\n",
    expect: ["unread-assertion@2", "undetermined@3"],
  },
];

export function runSelfCheck(runProbe: RunProbe): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  for (const c of SELF_CHECK) {
    const got = checkBlock(c.sql, runProbe, null).map((f) => `${f.kind}@${f.statement}`);
    const pass = JSON.stringify(got) === JSON.stringify(c.expect);
    if (!pass) ok = false;
    lines.push(`  ${pass ? "PASS" : "FAIL"}  unread-check self-check -- ${c.name} (expected [${c.expect.join(", ")}], got [${got.join(", ")}])`);
  }
  return { ok, lines };
}
