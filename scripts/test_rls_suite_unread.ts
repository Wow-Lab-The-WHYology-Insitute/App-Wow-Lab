/**
 * test_rls_suite_unread.ts — the unread-assertion rule's own test (item 214),
 * no database. The probes run against a simulator of the CLI's measured
 * behaviour: a block's result is the LAST result set that has rows.
 * It starts with the sabotage: a rule that cannot see a hidden failing
 * assertion must fail its own self-check.
 *   npx tsx scripts/test_rls_suite_unread.ts
 */
import {
  canReturnRows,
  checkBlock,
  judgeProbe,
  MARKER_COLUMN,
  probeKey,
  probeSql,
  runSelfCheck,
  splitStatements,
  stripComments,
  type Cache,
  type ProbeRows,
  type RunProbe,
} from "./rls_suite_unread";

let failed = 0;
function expect(name: string, cond: boolean) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failed++;
}

// The simulator: a statement's rows come from a tiny evaluator of the
// shapes used below; the block returns the last non-empty result set.
function rowsOf(stmt: string): ProbeRows {
  const t = stripComments(stmt).trim();
  if (/^(begin|rollback|set\b|create|insert(?![\s\S]*returning))/i.test(t)) return [];
  if (/\bwhere false\b/i.test(t)) return [];
  const row: Record<string, unknown> = {};
  for (const m of t.matchAll(/('[^']*'|true|false|\d+)\s+as\s+([A-Za-z_]+)/gi)) {
    row[m[2]] = m[1] === "true" ? true : m[1] === "false" ? false : m[1].replace(/'/g, "");
  }
  if (/set_config/.test(t)) row.set_config = "1";
  return Object.keys(row).length ? [row] : [{ "?column?": 1 }];
}
function simulator(): { run: RunProbe; calls: () => number } {
  let calls = 0;
  return {
    run: (sql) => {
      calls++;
      let last: ProbeRows = [];
      for (const s of splitStatements(sql)) {
        const r = rowsOf(s);
        if (r.length) last = r;
      }
      return { kind: "rows", rows: last };
    },
    calls: () => calls,
  };
}

// --- SABOTAGE first: rules that cannot see must fail their own self-check.
{
  const blind: RunProbe = (sql) => {
    // "Probe" the whole block instead of the truncated one: always the
    // block's last result, which is what the suite already reads.
    const stmts = splitStatements(sql).filter((s) => !s.includes(MARKER_COLUMN));
    return simulator().run(stmts.join(";"));
  };
  expect("SABOTAGE: a probe that reads only what the suite reads fails the self-check", !runSelfCheck(blind).ok);
  const empty: RunProbe = () => ({ kind: "rows", rows: [] });
  expect("SABOTAGE: a probe that returns nothing fails the self-check", !runSelfCheck(empty).ok);
  expect("the simulator itself passes the self-check", runSelfCheck(simulator().run).ok);
}

// --- Splitting: a ';' inside a quote, a body or a comment is not a boundary.
{
  const sql = [
    "begin",
    "do $$ begin perform 1; perform 2; end $$",
    "do $body$ select ';' ; $body$",
    "select 'it''s; fine' as a",
    "select E'back\\'; slash' as b",
    'select 1 as "x;y"',
    "-- a comment; with a semicolon\nselect 2 as c",
    "/* nested /* ; */ still ; comment */ select 3 as d",
    "select $1::int",
    "rollback",
  ].join(";\n") + ";\n";
  const st = splitStatements(sql);
  expect(`splits into 10 statements (got ${st.length})`, st.length === 10);
  expect("a dollar-quoted body stays whole", st[1].includes("perform 2"));
  expect("a tagged body stays whole", st[2].includes("$body$ select ';' ; $body$"));
  expect("an E-string with an escaped quote stays whole", st[4].includes("slash'"));
  expect("$1 is a parameter, not a quote", /select \$1::int/.test(st[8]));
}

// --- What counts as "cannot return rows": only the closed list.
{
  const yes = ["select 1", "/* c */ select 1", "(select 1)", "with x as (select 1) select * from x", "values (1)", "table t", "show x", "explain select 1", "call p()", "insert into t values (1) returning id", "update t set a = 1 returning a"];
  yes.push("with x as (delete from t returning *) insert into u select * from x returning a", "with recursive r(n) as (select 1 union all select n + 1 from r) select n from r");
  const no = [
    "with ins as (\n  insert into s values (1) returning id, notes)\n  insert into s select right(notes, 2), id from ins",
    "with d as (delete from t returning *) update u set a = 1 where a in (select a from d)",
    "begin", "set local role authenticated", "create temp table t (a int)", "do $$ begin end $$", "insert into t values (1)", "delete from t", "grant select on t to x", "rollback"];
  for (const s of yes) expect(`can return rows: ${s}`, canReturnRows(s));
  for (const s of no) expect(`cannot return rows: ${s}`, !canReturnRows(s));
}

// --- Judging one probe.
{
  expect("an error is undetermined", judgeProbe({ kind: "error", message: "x" }, false).kind === "undetermined");
  expect("no rows is undetermined", judgeProbe({ kind: "rows", rows: [] }, false).kind === "undetermined");
  expect("the marker is undetermined", judgeProbe({ kind: "rows", rows: [{ [MARKER_COLUMN]: true }] }, true).kind === "undetermined");
  expect("pass rows, not last: unread", judgeProbe({ kind: "rows", rows: [{ pass: true }] }, false).kind === "unread-assertion");
  expect("pass rows, last: fine", judgeProbe({ kind: "rows", rows: [{ pass: true }] }, true).kind === "fine");
  expect("rows without pass: fine", judgeProbe({ kind: "rows", rows: [{ set_config: "1" }] }, false).kind === "fine");
}

// --- Shapes the 2026-12-03 text scan could not see.
{
  const sim = simulator();
  const noName = "begin;\nselect false as pass;\nselect 'read' as check_name, true as pass;\nrollback;\n";
  expect("an assertion with no check_name is found", checkBlock(noName, sim.run, null).some((f) => f.kind === "unread-assertion" && f.statement === 2));
  const returning = "begin;\ninsert into t values (1) returning false as pass;\nselect 'read' as check_name, true as pass;\nrollback;\n";
  expect("an insert ... returning assertion is found", checkBlock(returning, sim.run, null).some((f) => f.kind === "unread-assertion" && f.statement === 2));
  const commented = "begin;\n/* lead */ select 'x' as check_name, false as pass;\nselect 'read' as check_name, true as pass;\nrollback;\n";
  expect("an assertion behind a block comment is found", checkBlock(commented, sim.run, null).some((f) => f.kind === "unread-assertion" && f.statement === 2));
}

// --- The cache: re-used for the same SQL, never for "is it last".
{
  const sim = simulator();
  const cache: Cache = { entries: {}, used: new Set(), hits: 0, runs: 0 };
  const block = "begin;\nselect set_config('a', '1', true);\nselect 'read' as check_name, true as pass;\nrollback;\n";
  expect("first run: no findings", checkBlock(block, sim.run, cache).length === 0);
  const callsAfterFirst = sim.calls();
  expect("second run: no findings", checkBlock(block, sim.run, cache).length === 0);
  expect("second run: zero probes, all from cache", sim.calls() === callsAfterFirst && cache.hits === 2);
  const appended = block.replace("rollback;", "select 'new last' as check_name, true as pass;\nrollback;");
  const f = checkBlock(appended, sim.run, cache);
  expect("a cached last assertion becomes unread when a statement is added after it", f.some((x) => x.kind === "unread-assertion" && x.statement === 3));
  const stmts = splitStatements(block);
  expect("the key is the exact probe SQL", probeKey(probeSql(stmts, 2)) !== probeKey(probeSql(splitStatements(block.replace("'1'", "'2'")), 2)));
}

console.log(failed === 0 ? "\nAll unread-check tests passed." : `\n${failed} unread-check test(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
