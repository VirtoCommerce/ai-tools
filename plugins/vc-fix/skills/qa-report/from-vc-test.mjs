#!/usr/bin/env node
// /vc-test:qa-ticket round → the run folder's summary.json, so the `test` kind of /qa-report reads a vc-test run
// (VCST-7005). vc-test writes verdict.json (+ testing-checklist.md, test-strategy.md); /qa-report reads summary.json.
// Every field is derived from those files; a field the round cannot supply (the regression block, business rules,
// suggested tickets, the release note) is left ABSENT, never invented. reference.md §Sources lists both shapes.
//
//   node from-vc-test.mjs <run folder> [--operator-verdict <V> --reason "<why>" [--by <who>]] [--dry-run]
//
// The round: <run folder>/verdict.json, else (a closed round) the newest rounds/round-<N>/verdict.json; the
// checklist beside it. Kept from an existing summary.json: `tracker`, `status_transitions`, `report`, and an
// `operator_verdict` set after this verdict.json was written. render.mjs calls adaptIfNewer() itself when the
// round's verdict.json is newer than summary.json, so the CLI is for the operator override and for a look.
// Exit: 0 written (or printed with --dry-run) · 2 no vc-test round / bad input.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, VERDICTS, SourceError } from "./lib/model.mjs";

const KEEP = ["tracker", "status_transitions", "report"];
const RESULT = r => String(r ?? "").trim().toUpperCase();

/** The vc-test round of a run folder, or null: { verdictFile, checklistFile, dir }. */
export function vcTestRound(runDir) {
  const live = join(runDir, "verdict.json");
  if (existsSync(live)) return { verdictFile: live, checklistFile: join(runDir, "testing-checklist.md") };
  const rounds = join(runDir, "rounds");
  if (!existsSync(rounds)) return null;
  const n = readdirSync(rounds).map(d => /^round-(\d+)$/.exec(d)?.[1]).filter(Boolean).map(Number)
    .filter(k => existsSync(join(rounds, `round-${k}`, "verdict.json"))).sort((a, b) => b - a)[0];
  if (n == null) return null;
  const arc = join(rounds, `round-${n}`);
  return { verdictFile: join(arc, "verdict.json"), checklistFile: join(arc, "testing-checklist.md") };
}

/** Every table row of the checklist keyed by its first cell: { id, ref, item, result }. */
export function checklistRows(text) {
  const rows = [];
  let cols = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!/^\s*\|/.test(line)) { cols = null; continue; }
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map(s => s.trim());
    if (/^[\s:|-]+$/.test(line.replace(/\|/g, ""))) continue;               // the divider
    if (!cols) { cols = cells.map(c => c.toLowerCase()); continue; }       // the header
    const at = name => cols.indexOf(name);
    if (!/^[A-Z]+-\d+(?:\.\d+)?$/.test(cells[0] ?? "")) continue;
    rows.push({ id: cells[0], ref: cells[at("ref")] ?? "", item: cells[at("item")] ?? "", result: cells[at("result")] ?? "" });
  }
  return rows;
}

/** The `## Round <n>` section of test-strategy.md: its date, build (the PR part) and stand. */
export function roundFacts(strategyText, n) {
  const text = String(strategyText ?? "");
  const starts = [...text.matchAll(/^## Round (\d+)\b[^\n]*$/gm)];
  const i = starts.findIndex(m => Number(m[1]) === n);
  const s = i < 0 ? starts.at(-1) : starts[i];
  if (!s) return {};
  const sec = text.slice(s.index, starts[starts.indexOf(s) + 1]?.index ?? text.length);
  const line = /^Build:[ \t]*(.*)$/m.exec(sec)?.[1] ?? "";
  const parts = line.split(/\s+·\s+/);
  const build = (parts[0] ?? "").replace(/\s*\([^()]*\)/g, "").trim();
  const stand = /^Stand:\s*(\S+)/.exec(parts.find(p => /^Stand:/.test(p)) ?? "")?.[1] ?? "";
  return { date: /(\d{4}-\d{2}-\d{2})/.exec(s[0])?.[1] ?? "", build: /^none$/i.test(build) ? "" : build, stand };
}

// A check is named by what it checks, never by its id (reference.md §Sources): the Item's first clause.
const checkTitle = item => {
  const s = String(item ?? "").replace(/\s*\([^()]*\)/g, "").replace(/`/g, "").replace(/\s+/g, " ").trim();
  const first = s.split(/(?<=[a-z0-9])[.;](?:\s|$)|\s+—\s+/)[0].trim();
  return first.length > 140 ? `${first.slice(0, 139).trimEnd()}…` : first;
};

/** One operator override, validated: { value, reason, by, at }. */
export function operatorVerdict(value, reason, by, at = new Date().toISOString()) {
  const v = String(value ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!VERDICTS.test.includes(v)) throw new SourceError(`--operator-verdict "${value}" is not one of ${VERDICTS.test.join(" | ")}`);
  if (!String(reason ?? "").trim()) throw new SourceError("--operator-verdict needs --reason: an override no one can explain is not a verdict");
  return { value: v, reason: String(reason).replace(/\s+/g, " ").trim(), by: String(by ?? "operator").trim() || "operator", at };
}

/** Build summary.json from a vc-test run folder. `prev` is the existing summary.json (or null). */
export function fromVcTest(runDir, { prev = null, operator = null } = {}) {
  const round = vcTestRound(runDir);
  if (!round) throw new SourceError(`no vc-test round in ${runDir}: no verdict.json there or under rounds/round-<N>/`);
  const v = readJson(round.verdictFile);
  if (!Array.isArray(v.bugs)) throw new SourceError(`${round.verdictFile}: no bugs[] — not a vc-test verdict.json`);
  const strategyFile = join(runDir, "test-strategy.md");
  const strategy = existsSync(strategyFile) ? readFileSync(strategyFile, "utf8") : "";
  const checklist = existsSync(round.checklistFile) ? readFileSync(round.checklistFile, "utf8") : "";
  const facts = roundFacts(strategy, v.round);
  const rows = checklistRows(checklist);
  const byId = new Map(rows.map(r => [r.id, r]));
  const ticket = /^#[^\n]*?\b([A-Z][A-Z0-9]+-\d+)\b/m.exec(strategy || checklist)?.[1] ?? null;
  const resulted = rows.filter(r => r.result);
  const count = p => resulted.filter(r => RESULT(r.result).startsWith(p)).length;
  const acs = Array.isArray(v.acs) ? v.acs : [];
  const decided = acs.filter(a => ["PASS", "FAIL"].includes(RESULT(a.result))).length;
  const rel = p => (p ? relative(runDir, resolve(p)).replace(/\\/g, "/") : p);
  const foundBy = ids => ids.map(id => byId.get(id)).filter(Boolean).map(r => checkTitle(r.item)).filter(Boolean);
  const cite = ids => (ids.length ? `found by checklist rows (${ids.join(", ")})` : "");

  const out = {
    ticket,
    verdict: String(v.verdict).trim().toUpperCase().replace(/\s+/g, "_"),
    verdict_source: `vc-test round ${v.round} — ${rel(round.verdictFile)}`,
    ...(facts.stand ? { environment: facts.stand } : {}),
    ...(facts.date ? { date: facts.date } : {}),
    ...(facts.build ? { build: { pr_build: facts.build } } : {}),
    total_cases: rows.length, passed: count("PASS"), failed: count("FAIL"), blocked: count("BLOCKED"),
    ...(acs.length ? { ac_analysis: { ac_dod_estimate: { ac_coverage_pct: Math.round((decided / acs.length) * 100) } } } : {}),
    // The page's Conditions table: the AC in plain words, its id only as a citation (reference.md §Sources).
    ...(acs.length ? { ac_rows: acs.map(a => ({ id: a.id, title: a.title, result: RESULT(a.result),
      ...(a.reason ? { reason: a.reason } : {}), ...(a.excludedPr ? { excluded_pr: a.excludedPr } : {}), rows: a.rows ?? [] })) } : {}),
    // In scope, not filed: the ticket's own unfinished work. Filed (a key): a separate ticket. Out of scope, unfiled: not filed.
    to_fix: v.bugs.filter(b => b.scope === "in" && !b.key).map((b, i) => ({
      id: `F-${i + 1}`, what: b.title, severity: b.severity, ref: cite(b.rows ?? []),
      ...(foundBy(b.rows ?? []).length ? { repro: { found_by: foundBy(b.rows ?? []) } } : {}),
    })),
    bugs_filed: v.bugs.filter(b => b.key).map(b => ({ key: b.key, title: b.title, severity: b.severity,
      relationship: b.priorBug ? "still not fixed (a prior round's bug)" : b.scope === "out" ? "found while testing, outside this ticket" : "in this ticket's scope" })),
    bugs_not_filed: v.bugs.filter(b => b.scope === "out" && !b.key).map(b => ({ severity: b.severity, summary: b.title,
      ...(b.package ? { report: b.package } : {}) })),
    ...(existsSync(join(runDir, "screenshots")) ? { screenshots: "screenshots/" } : {}),
  };
  for (const k of KEEP) if (prev?.[k] !== undefined) out[k] = prev[k];
  // An override made before this verdict.json was written answered another verdict: it does not carry over.
  const keptOp = prev?.operator_verdict?.at && Date.parse(prev.operator_verdict.at) >= statSync(round.verdictFile).mtimeMs ? prev.operator_verdict : null;
  const op = operator ?? keptOp;
  if (op) out.operator_verdict = op;
  return out;
}

/** render.mjs's auto-pick: (re)build <dir>/summary.json when the round's verdict.json is newer. Returns the note or null. */
export function adaptIfNewer(summaryPath) {
  const dir = dirname(summaryPath);
  const round = vcTestRound(dir);
  if (!round) return null;
  if (existsSync(summaryPath) && statSync(summaryPath).mtimeMs >= statSync(round.verdictFile).mtimeMs) return null;
  const prev = existsSync(summaryPath) ? readJson(summaryPath) : null;
  writeFileSync(summaryPath, JSON.stringify(fromVcTest(dir, { prev }), null, 2) + "\n");
  return `built ${summaryPath} from the vc-test round (${relative(dir, round.verdictFile)} is newer)`;
}

function main(argv) {
  const a = { dir: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], val = () => { const x = argv[++i]; if (x === undefined) throw new SourceError(`${k} needs a value`); return x; };
    if (k === "--operator-verdict") a.value = val();
    else if (k === "--reason") a.reason = val();
    else if (k === "--by") a.by = val();
    else if (k === "--dry-run") a.dry = true;
    else if (k.startsWith("--")) throw new SourceError(`unknown argument ${k}`);
    else a.dir = k;
  }
  if (!a.dir) throw new SourceError("usage: from-vc-test.mjs <run folder> [--operator-verdict V --reason R [--by B]] [--dry-run]");
  if ((a.reason || a.by) && !a.value) throw new SourceError("--reason / --by belong to --operator-verdict");
  const dir = resolve(a.dir);
  const summaryPath = join(dir, "summary.json");
  const prev = existsSync(summaryPath) ? readJson(summaryPath) : null;
  const operator = a.value ? operatorVerdict(a.value, a.reason, a.by) : null;
  const s = fromVcTest(dir, { prev, operator });
  if (a.dry) { console.log(JSON.stringify(s, null, 2)); return; }
  writeFileSync(summaryPath, JSON.stringify(s, null, 2) + "\n");
  console.log(`summary ${summaryPath}  (verdict ${s.verdict}${s.operator_verdict ? `, operator ${s.operator_verdict.value}` : ""})`);
}

const same = (x, y) => process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
if (same(resolve(process.argv[1] ?? ""), fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (e) { console.error(`from-vc-test: ${e instanceof SourceError ? e.message : (e.stack ?? e.message)}`); process.exitCode = 2; }
}
