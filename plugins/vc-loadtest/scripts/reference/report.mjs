// scripts/reference/report.mjs — the /loadtest-report reference cases of spec §11a, offline (decision D-002).
//
// cases() runs the plugin's REAL modules (lib/legacy.mjs, lib/signatures.mjs, lib/summary.mjs, lib/verdict.mjs,
// lib/history.mjs, report.mjs) on the fixtures under fixtures/reference/report-*/ and returns one row per case:
// { id, item, title, expected, actual, pass }. Nothing here re-implements a rule; it only feeds inputs and reads
// verdicts. Fixtures: synthetic ES documents carrying the spec §10 q1 numbers exactly (everything else marked
// `"synthetic": true`), and verdict parameters marked `"_fixture": "synthetic, not VCST-6058 values"`.
// Item 2a / 7 prove the judge on synthetic ES-shaped data; the re-run on the real 26-18 / 26-19 export is pending
// acceptance. Item 3 is the offline half: a k6 exit-99 run is complete, gets a verdict, and lands in the history
// (a temporary git repository on loadtest/sprint-26-20 with a bare "remote", created and removed inside the case).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { History, LEGACY_LINE } from "../lib/history.mjs";
import { migrateIndexDir, readExport } from "../lib/legacy.mjs";
import { loadClassTable, signaturesFromLog } from "../lib/signatures.mjs";
import { extractSummary } from "../lib/summary.mjs";
import { judge } from "../lib/verdict.mjs";
import { buildReport, recordRun, writeRunFiles } from "../report.mjs";
import { derive } from "../derive-thresholds.mjs";

const FIX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const codes = (v) => v.reasons.map((r) => r.code);

/** The legacy line as migrated: every exported run before `runId`, oldest first. */
function legacyHistory(table, before) {
  const { runs, skipped } = readExport(join(FIX, "report-legacy", "export"), { table });
  const entries = runs.filter((r) => r.run.line === LEGACY_LINE).map((r) => ({ run: r.run, summary: r.judged, signatures: r.signatures }));
  return { history: entries.filter((e) => e.run.startedAt < before.run.startedAt), skipped };
}

function judgeLegacy(dir, table) {
  const model = json(join(FIX, "report-legacy", "model.json"));
  const m = migrateIndexDir(dir, { table });
  const { history, skipped } = legacyHistory(table, m);
  const v = judge({ run: m.run, summary: m.judged, signatures: m.signatures, thresholds: model.thresholds["sprint-closed"], params: model.verdict, history });
  return { m, v, skipped };
}

function case2a(table) {
  const rows = [];
  const { m, v, skipped } = judgeLegacy(join(FIX, "report-legacy", "export", "platform__3.1071.0__2026-09-22__21-14-52"), table);
  const env = m.signatures.byClass["environment-data"];
  const ok = v.verdict === "INCONCLUSIVE" && codes(v).includes("ENV_DATA_SHARE") && env === 18 && m.signatures.total === 30 && m.judged.requests === 467578;
  rows.push({
    id: "report-2a", item: "2a", title: "migrated 26-18 ⇒ INCONCLUSIVE because of environment-data errors (classes from the ES error documents) (synthetic; real export pending acceptance)",
    expected: "INCONCLUSIVE with ENV_DATA_SHARE; 18 environment-data of 30 errors in 467,578 requests; the interrupted run skipped",
    actual: `${v.verdict} [${codes(v).join(", ")}]; byClass ${JSON.stringify(m.signatures.byClass)}; ${m.signatures.total} errors in ${m.judged.requests} requests; skipped ${skipped.length}`,
    pass: ok && skipped.length === 1,
  });
  const c = judgeLegacy(join(FIX, "report-legacy", "control-26-18", "platform__3.1071.0__2026-09-22__21-14-52"), table);
  rows.push({
    id: "report-2a-control", item: "2a", title: "control: the same 26-18 run without the 18 environment-data errors is not INCONCLUSIVE (synthetic; real export pending acceptance)",
    expected: "not INCONCLUSIVE, 0 environment-data errors",
    actual: `${c.v.verdict} [${codes(c.v).join(", ")}]; environment-data ${c.m.signatures.byClass["environment-data"]}`,
    pass: c.v.verdict !== "INCONCLUSIVE" && c.m.signatures.byClass["environment-data"] === 0,
  });
  return rows;
}

function case7(table) {
  const { m, v } = judgeLegacy(join(FIX, "report-legacy", "export", "platform__3.1076.0__2026-10-09__10-58-30"), table);
  const orderErrors = m.judged.operations.CreateOrderFromCart.errors;
  const c = judgeLegacy(join(FIX, "report-legacy", "control-26-19", "platform__3.1076.0__2026-10-09__10-58-30"), table);
  const idx = "platform__3.1076.0__2026-10-09__10-58-30";
  const fv = judgeLegacy(join(FIX, "report-legacy", "variant-26-19-few-network", idx), table);
  const fc = judgeLegacy(join(FIX, "report-legacy", "variant-26-19-few-network-control", idx), table);
  const ordersReason = (v) => v.cleanReasons.some((x) => /completed orders/.test(x));
  return [
    {
      id: "report-7-clean-orders", item: "7", title: "26-19 variant with only 3 network errors: the completed-orders clause alone makes it unclean (synthetic; real export pending acceptance)",
      expected: "clean false, the only clean reason is the orders clause; the actual 26-19 also lists it",
      actual: `clean ${fv.v.clean} [${fv.v.cleanReasons.join("; ")}]; 26-19 orders reason ${ordersReason(v)}`,
      pass: fv.v.clean === false && fv.v.cleanReasons.length === 1 && ordersReason(fv.v) && ordersReason(v),
    },
    {
      id: "report-7-clean-orders-control", item: "7", title: "control: the same variant with 160 orders is clean, no orders reason (synthetic; real export pending acceptance)",
      expected: "clean true; no orders reason (also absent from the 160-order control with 127 network errors)",
      actual: `clean ${fc.v.clean} [${fc.v.cleanReasons.join("; ")}]; 127-network control orders reason ${ordersReason(c.v)}`,
      pass: fc.v.clean === true && !ordersReason(fc.v) && !ordersReason(c.v),
    },
    {
      id: "report-7", item: "7", title: "migrated 26-19 (114 orders, no order errors) ⇒ INCONCLUSIVE by the completed-orders rule, not clean (synthetic; real export pending acceptance)",
      expected: "INCONCLUSIVE with ORDERS_LOW; clean false; 114 orders, 0 order errors, 127 network errors",
      actual: `${v.verdict} [${codes(v).join(", ")}]; clean ${v.clean}; ${m.judged.orders.completed} orders (baseline ${v.orders.baseline}), ${orderErrors} order errors, network ${m.signatures.byClass.network}`,
      pass: v.verdict === "INCONCLUSIVE" && codes(v).includes("ORDERS_LOW") && v.clean === false && m.judged.orders.completed === 114 && orderErrors === 0 && m.signatures.byClass.network === 127,
    },
    {
      id: "report-7-control", item: "7", title: "control: 26-19 with an order count above minOrdersPct is not INCONCLUSIVE for that reason (synthetic; real export pending acceptance)",
      expected: "no ORDERS_LOW reason",
      actual: `${c.v.verdict} [${codes(c.v).join(", ")}]; ${c.m.judged.orders.completed} orders`,
      pass: !codes(c.v).includes("ORDERS_LOW"),
    },
  ];
}

function case2b(table) {
  const base = join(FIX, "report-2b");
  const model = json(join(base, "model.json"));
  const variants = json(join(base, "variants.json"));
  const plateauMs = 120 * 60 * 1000;
  const history = ["b1", "b2", "b3"].map((id) => ({
    run: json(join(base, "history", id, "run.json")),
    summary: extractSummary(json(join(base, "history", id, "summary.json")), { plateauMs }),
    signatures: signaturesFromLog("", table),
    stand: json(join(base, "history", id, "stand.json")),
  }));
  const run = json(join(base, "run", "run.json"));
  const stand = json(join(base, "run", "stand.json"));
  const signatures = signaturesFromLog(readFileSync(join(base, "run", "log.txt"), "utf8"), table);
  const verdictWith = (p95) => {
    const raw = json(join(base, "run", "summary.json"));
    raw.metrics[`http_req_duration{name:${variants.op},phase:plateau}`].values["p(95)"] = p95;
    return judge({ run, summary: extractSummary(raw, { plateauMs }), signatures, stand, thresholds: model.thresholds["sprint-closed"], params: model.verdict, history, pinnedRunId: history[0].run.runId });
  };
  const d = verdictWith(variants.degraded);
  const f = verdictWith(variants.fail);
  const c = verdictWith(variants.control);
  const bo = verdictWith(variants.baselineOnly);
  const known = signatures.signatures.every((s) => s.known) && signatures.total === 2;
  return [
    { id: "report-2b-degraded", item: "2b", title: `substituted summary.json: ${variants.op} p95 ${variants.degraded} ms, worse than minEffect vs the baseline and the median of 3 clean runs ⇒ DEGRADED`, expected: "DEGRADED", actual: `${d.verdict} [${codes(d).join(", ")}]; baseline ${d.comparedWith.baseline}, median of ${d.comparedWith.recentClean.length}`, pass: d.verdict === "DEGRADED" && d.comparedWith.recentClean.length === 3 },
    { id: "report-2b-fail", item: "2b", title: `substituted summary.json: ${variants.op} p95 ${variants.fail} ms breaches its threshold ⇒ FAIL`, expected: "FAIL", actual: `${f.verdict} [${codes(f).join(", ")}]`, pass: f.verdict === "FAIL" },
    { id: "report-2b-baseline-only", item: "2b", title: `${variants.op} p95 ${variants.baselineOnly} ms: worse than the baseline by the minimum effect but not than the median of 3 clean runs ⇒ not DEGRADED (worse than BOTH is required)`, expected: "PASS, delta vs baseline > 20 %", actual: `${bo.verdict} [${codes(bo).join(", ")}]; Δ baseline ${bo.operations.find((o) => o.op === variants.op).deltaBaselinePct} %, Δ median ${bo.operations.find((o) => o.op === variants.op).deltaMedianPct} %`, pass: bo.verdict === "PASS" && bo.operations.find((o) => o.op === variants.op).deltaBaselinePct > model.verdict.minEffectPct },
    { id: "report-2b-control", item: "2b", title: `control: ${variants.op} p95 ${variants.control} ms, worse but under minEffect ⇒ PASS (2 known GetMe errors from the log, raw and logfmt lines)`, expected: "PASS; 2 known product signatures parsed", actual: `${c.verdict} [${codes(c).join(", ")}]; log errors ${signatures.total}, all known ${known}`, pass: c.verdict === "PASS" && known },
  ];
}

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function case3(table) {
  const tmp = mkdtempSync(join(tmpdir(), "vc-loadtest-ref3-"));
  try {
    const remote = join(tmp, "remote.git");
    const root = join(tmp, "harness");
    git(tmp, ["init", "-q", "--bare", remote]);
    git(tmp, ["init", "-q", root]);
    git(root, ["-c", "user.name=ref", "-c", "user.email=ref@example.invalid", "commit", "-q", "--allow-empty", "-m", "harness"]);
    git(root, ["remote", "add", "origin", remote]);
    git(root, ["checkout", "-q", "-b", "loadtest/sprint-26-20"]);
    cpSync(join(FIX, "report-3", "test-results"), join(root, "test-results"), { recursive: true });
    const runId = "lt-smoke-20261201-000000Z-ab12";
    // The item-3 smoke ran on the sprint branch (its github.ref): only a sprint branch's run goes into the history.
    const runFile = join(root, "test-results", runId, "run.json");
    const runJson = json(runFile);
    writeFileSync(runFile, JSON.stringify({ ...runJson, github: { ...(runJson.github || {}), ref: "loadtest/sprint-26-20" } }));
    // The bridge's push, as a plain local git: commit the reports folder and push the sprint branch to the bare remote.
    const push = (sprint, message) => {
      git(root, ["add", "--", "K6_Platform/load-tests/reports"]);
      git(root, ["-c", "user.name=ref", "-c", "user.email=ref@example.invalid", "commit", "-q", "-m", message]);
      git(root, ["push", "-q", "origin", `loadtest/sprint-${sprint}`]);
      return { branch: `loadtest/sprint-${sprint}`, sha: git(root, ["rev-parse", "HEAD"]) };
    };
    const history = new History({ root, push });
    const model = json(join(FIX, "report-3", "model.json"));
    const r = buildReport({ root, runId, model, history, table });
    writeRunFiles(r);
    const pushed = recordRun(history, r);
    const files = git(tmp, ["--git-dir", remote, "ls-tree", "-r", "--name-only", "loadtest/sprint-26-20"]).split("\n");
    const inHistory = ["run.json", "summary.json", "verdict.json", "report.md", "report.html"].every((n) => files.includes(`K6_Platform/load-tests/reports/26-20/${n}`));
    const verdictFile = json(join(root, "K6_Platform", "load-tests", "reports", "26-20", "verdict.json"));
    const localFiles = ["verdict.json", "comment.md"].every((n) => existsSync(join(root, "test-results", runId, n))) && verdictFile.runId === runId && verdictFile.headSha === (runJson.github?.sha ?? null);
    return [{
      id: "report-3-offline", item: "3", title: "a k6 exit-99 run (smoke, threshold factor 0.0001) is complete, gets a verdict, and is written into the history",
      expected: "status complete; a verdict (FAIL by exit 99), not clean, not official; run/summary/verdict/report pushed in reports/26-20/ of the sprint branch, verdict.json names the run and its sha",
      actual: `${r.run.status}; ${r.verdict.verdict} [${codes(r.verdict).join(", ")}]; clean ${r.verdict.clean}; official ${r.verdict.official}; pushed ${pushed.pushed}; in remote ${inHistory}`,
      pass: r.run.status === "complete" && r.verdict.verdict === "FAIL" && !r.verdict.clean && !r.verdict.official && pushed.pushed === true && inHistory && localFiles,
    }];
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Review item 1: one text, several statuses — every record is classified and a 500 never merges into a 502 / 401.
function caseSignatureClasses(table) {
  const dir = join(FIX, "report-signatures");
  const exp = json(join(dir, "expected.json"));
  const pick = (sig) => ({ product: sig.byClass.product, network: sig.byClass.network, "environment-data": sig.byClass["environment-data"], signatures: sig.signatures.length });
  const m = pick(signaturesFromLog(readFileSync(join(dir, "mixed.log"), "utf8"), table));
  const c = pick(signaturesFromLog(readFileSync(join(dir, "control.log"), "utf8"), table));
  return [
    { id: "report-sig-mixed", item: "review-1", title: "GetMenu 500 + 502 and Token 401 + 500 with the same empty-body text stay separate signatures, each with its own class", expected: JSON.stringify(exp.mixed), actual: JSON.stringify(m), pass: JSON.stringify(m) === JSON.stringify(exp.mixed) },
    { id: "report-sig-control", item: "review-1", title: "control: without the 500s the same lines are network and environment-data only", expected: JSON.stringify(exp.control), actual: JSON.stringify(c), pass: JSON.stringify(c) === JSON.stringify(exp.control) },
  ];
}

// Review item 6: a status-0 line caused by the generator's own resources is infrastructure, not network.
function caseInfrastructure(table) {
  const dir = join(FIX, "report-signatures");
  const exp = json(join(dir, "expected.json"));
  const pick = (sig) => ({ infrastructure: sig.byClass.infrastructure, network: sig.byClass.network });
  const i = pick(signaturesFromLog(readFileSync(join(dir, "infra.log"), "utf8"), table));
  const c = pick(signaturesFromLog(readFileSync(join(dir, "infra-control.log"), "utf8"), table));
  return [
    { id: "report-sig-infra", item: "review-6", title: "status 0 with \"too many open files\" on the generator ⇒ infrastructure (the rule precedes the transport rule)", expected: JSON.stringify(exp.infra), actual: JSON.stringify(i), pass: JSON.stringify(i) === JSON.stringify(exp.infra) },
    { id: "report-sig-infra-control", item: "review-6", title: "control: status 0 with \"connection reset by peer\" ⇒ network", expected: JSON.stringify(exp.infraControl), actual: JSON.stringify(c), pass: JSON.stringify(c) === JSON.stringify(exp.infraControl) },
  ];
}

// Review item 2: a judged (sprint) profile whose thresholds entry is missing is INCONCLUSIVE, never PASS.
function caseJudgedWithoutThresholds(table) {
  const base = join(FIX, "report-2b");
  const model = json(join(base, "model.json"));
  const plateauMs = 120 * 60 * 1000;
  const history = ["b1", "b2", "b3"].map((id) => ({ run: json(join(base, "history", id, "run.json")), summary: extractSummary(json(join(base, "history", id, "summary.json")), { plateauMs }), signatures: signaturesFromLog("", table), stand: json(join(base, "history", id, "stand.json")) }));
  const input = { run: json(join(base, "run", "run.json")), summary: extractSummary(json(join(base, "run", "summary.json")), { plateauMs }), signatures: signaturesFromLog("", table), stand: json(join(base, "run", "stand.json")), params: model.verdict, history };
  const missing = judge({ ...input, thresholds: undefined });
  const present = judge({ ...input, thresholds: model.thresholds["sprint-closed"] });
  return [
    { id: "report-judged-no-thresholds", item: "review-2", title: "sprint-closed with no thresholds entry ⇒ INCONCLUSIVE \"verdict parameters not derived\"", expected: "INCONCLUSIVE with PARAMS_NOT_DERIVED, judged true", actual: `${missing.verdict} [${codes(missing).join(", ")}]; judged ${missing.judged}`, pass: missing.verdict === "INCONCLUSIVE" && codes(missing).includes("PARAMS_NOT_DERIVED") && missing.judged === true },
    { id: "report-judged-no-thresholds-control", item: "review-2", title: "control: the same run with its thresholds ⇒ PASS", expected: "PASS", actual: `${present.verdict} [${codes(present).join(", ")}]`, pass: present.verdict === "PASS" },
  ];
}

// Review item 4: no positive deviation ⇒ minEffect* null (not derived), never 0.
function caseMinEffectNotDerived(table) {
  const model = json(join(FIX, "report-legacy", "model-requestmap.json"));
  const runs = readExport(join(FIX, "report-legacy", "export"), { table }).runs.map((r) => ({ run: r.run, summary: r.judged, signatures: r.signatures }));
  const clean3 = runs.filter((e) => /3\.10(61|64|67)\.0/.test(e.run.runId));
  // A fourth clean run built from the third: every p95 scaled (0.5 = all lower ⇒ no rise; 1.5 = all higher).
  const fourth = (factor) => {
    const e = structuredClone(clean3[2]);
    e.run.runId = `fourth-${factor}`;
    e.run.startedAt = "2026-09-16T21:10:00Z";
    for (const o of Object.values(e.summary.operations)) o.p95 = Math.round(o.p95 * factor);
    return e;
  };
  const low = derive([...clean3, fourth(0.5)], model).patch.verdict;
  const high = derive([...clean3, fourth(1.5)], model).patch.verdict;
  return [
    { id: "report-mineffect-null", item: "review-4", title: "a fourth clean run faster everywhere ⇒ minEffectPct / minEffectMs null (not derived)", expected: "null / null", actual: `${low.minEffectPct} / ${low.minEffectMs}`, pass: low.minEffectPct === null && low.minEffectMs === null },
    { id: "report-mineffect-null-control", item: "review-4", title: "control: a fourth clean run slower everywhere ⇒ both derived, above 0", expected: "> 0 / > 0", actual: `${high.minEffectPct} / ${high.minEffectMs}`, pass: high.minEffectPct > 0 && high.minEffectMs > 0 },
  ];
}

export async function cases() {
  const table = loadClassTable();
  const out = [];
  for (const fn of [case2a, case2b, case3, case7, caseSignatureClasses, caseInfrastructure, caseJudgedWithoutThresholds, caseMinEffectNotDerived]) {
    try {
      out.push(...fn(table));
    } catch (e) {
      out.push({ id: `report-${fn.name}`, item: fn.name.replace("case", ""), title: "the case could not run", expected: "no exception", actual: String(e?.stack || e).split("\n").slice(0, 3).join(" | "), pass: false });
    }
  }
  return out;
}
