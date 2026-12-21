// scripts/reference/report.mjs — /loadtest-report, offline: the error classes, the verdict, the history line (D-088),
// the history, the page. Every input is built here (a summary.json in the harness's shape, LOADTEST_ERROR lines, run
// folders in a temporary directory); no git, no network.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyBranchDiff } from "../lib/branch-rules.mjs";
import { loadInput } from "../lib/core.mjs";
import { signaturesFromLog } from "../lib/signatures.mjs";
import { extractSummary } from "../lib/summary.mjs";
import { cleanCheck, judge } from "../lib/verdict.mjs";
import { renderRunPage } from "../lib/report-page.mjs";
import { copyRecorded, historyOf, keepDashboard, lineOf, recordable, requestChangedOps } from "../report.mjs";
import { classifyError } from "../script-check/smoke.mjs";
import { nextStep } from "../chain.mjs";

const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const PARAMS = { minEffectPct: 50, minEffectMs: 100, minSamples: 10, standErrorLimit: 0, cleanErrorLimit: 0.001, minOrdersPct: 80 };
const THRESHOLDS = { overall: { p95Ms: 5000, errorRate: 0.01 }, operations: { GetProduct: { p95Ms: 2000, errorRate: 0.01 }, AddItem: { errorRate: 0.01 } } };

/** A harness summary.json: per operation [p95, count, failed]; orders on the plateau. */
function summaryJson(ops, { orders = 100, profile = "sprint-closed" } = {}) {
  const trend = (p95, count) => ({ type: "trend", values: { count, med: p95 / 2, "p(90)": p95 * 0.9, "p(95)": p95, "p(99)": p95 * 1.2, avg: p95 / 2, min: 1, max: p95 * 2 } });
  const rate = (fails, count) => ({ type: "rate", values: { passes: fails, fails: count - fails, rate: count ? fails / count : 0 } });
  const metrics = {};
  let all = 0;
  let bad = 0;
  for (const [op, [p95, count, failed = 0]] of Object.entries(ops)) {
    metrics[`http_req_duration{name:${op},phase:plateau}`] = trend(p95, count);
    metrics[`op_errors{name:${op},phase:plateau}`] = rate(failed, count);
    all += count;
    bad += failed;
  }
  metrics["http_req_duration{phase:plateau}"] = trend(Math.max(...Object.values(ops).map((o) => o[0])), all);
  metrics["op_errors{phase:plateau}"] = rate(bad, all);
  metrics["orders_completed{phase:plateau}"] = { type: "counter", values: { count: orders } };
  metrics["step_duration{scenario:Group1,step:product page,phase:plateau}"] = trend(900, 50);
  metrics["step_duration{scenario:Group1,step:home,phase:plateau}"] = trend(300, 50);
  return { schemaVersion: 1, kind: "vc-loadtest-summary", profile, thresholdFactor: 1, metrics };
}
const run = (o = {}) => ({ schemaVersion: 1, kind: "vc-loadtest-run", runId: "r-now", status: "complete", profile: "sprint-closed", profileVersion: "p1", environment: "stand", debug: false, github: { ref: "loadtest/sprint-26-27", sha: "a".repeat(40) }, k6: { exitCode: 0, thresholdFactor: 1 }, startedAt: "2026-12-20T00:00:00Z", ...o });
const sig = (lines) => signaturesFromLog(lines.map((l) => `2026-12-20T00:00:00Z ##[error]     LOADTEST_ERROR ${JSON.stringify({ kind: "graphql", group: "Group1", phase: "plateau", payload: "", body: "", ...l })}`).join("\n"));
const NO_ERRORS = sig([]);
const BASE_OPS = { GetProduct: [400, 500], AddItem: [300, 100], GetMenu: [100, 500] };
/** A /loadtest-data check that gave GO before the run (D-096: a judged run without one is INCONCLUSIVE). */
const STAND_GO = { kind: "vc-loadtest-stand", checkedAt: "2026-12-09T00:00:00Z", decision: "GO" };
const baseEntry = { run: run({ runId: "r-base", startedAt: "2026-12-10T00:00:00Z" }), summary: extractSummary(summaryJson(BASE_OPS)), signatures: NO_ERRORS, stand: STAND_GO };
const judgeNow = (ops, o = {}) => judge({ run: run(o.run), summary: extractSummary(summaryJson(ops, o.summary)), signatures: o.signatures ?? NO_ERRORS, stand: o.stand === undefined ? STAND_GO : o.stand, thresholds: o.thresholds ?? THRESHOLDS, params: PARAMS, history: o.history ?? [baseEntry], requestChanged: o.requestChanged ?? [] });

export async function cases() {
  const out = [];

  // ── error classes: one table for the report and the smoke ──
  const s = sig([
    { op: "GetProduct", status: 200, codes: ["GRAPHQL_VALIDATION_FAILED"], messages: ["Cannot query field \"x\" on type \"Product\"."] },
    { op: "AddItem", status: 200, codes: ["ValidationError", "PRODUCT_FFC_QTY"], messages: ["wrapped", "Changed quantity is unavailable"] },
    { op: "Token", status: 400, body: "{\"error\":\"invalid_grant\"}" },
    { op: "GetMenu", status: 0, transportError: "request timeout" },
    { op: "GetMenu", status: 502, body: "<html>Bad gateway</html>" },
    { op: "GetSlugInfo", status: 503, body: "Service Unavailable" },
    { op: "GetSlugInfo", status: 500, body: "boom at https://host.example.com/x 3f2a0b1c-1111-2222-3333-444455556666" },
  ]);
  out.push(row("p1", "LOADTEST_ERROR lines get their classes from the table: script, stand stock, refused sign-in, network (no answer, 502), a 503 page is product (a body never matches a message rule)",
    { "environment-data": 2, network: 2, product: 2, script: 1 },
    Object.fromEntries(Object.entries(s.byClass).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b)))));
  out.push(row("p2", "a signature carries no host, URL, GUID or number of the body", true, s.signatures.every((x) => !/example\.com|3f2a0b1c|https?:/.test(x.signature))));
  out.push(row("p3", "the smoke classifies with the same table (one source)", ["script", "environment-data", "network", "product"],
    [{ op: "X", status: 200, codes: ["GRAPHQL_PARSE_FAILED"] }, { op: "X", status: 200, codes: ["CART_QTY_LIMIT"] }, { op: "X", status: 504 }, { op: "X", status: 503, body: "Service Unavailable" }].map((l) => classifyError(l).class)));

  // ── the verdict ──
  const fresh = judgeNow(BASE_OPS, { history: [] });
  out.push(row("p4", "the first clean run of a line, after a stand check that gave GO: PASS, a new baseline, clean",
    { verdict: "PASS", code: "NEW_BASELINE", clean: true }, { verdict: fresh.verdict, code: fresh.reasons[0]?.code, clean: fresh.clean }));
  const byHand = judgeNow(BASE_OPS, { history: [], stand: null });
  out.push(row("p4b", "a judged run without a stand check (the stand prepared by hand): INCONCLUSIVE, not clean, never a base (D-096)",
    { verdict: "INCONCLUSIVE", code: "STAND_NOT_CHECKED", clean: false }, { verdict: byHand.verdict, code: byHand.reasons[0]?.code, clean: byHand.clean }));
  const slower = judgeNow({ ...BASE_OPS, GetProduct: [700, 500] });
  out.push(row("p5", "an operation slower than the base by more than both minimum effects ⇒ DEGRADED, against the base", { verdict: "DEGRADED", baseline: "r-base", op: "GetProduct" },
    { verdict: slower.verdict, baseline: slower.comparedWith.baseline, op: slower.operations.find((o) => o.degraded)?.op }));
  const small = judgeNow({ ...BASE_OPS, GetMenu: [180, 500] });
  const fewMs = judgeNow({ ...BASE_OPS, GetProduct: [580, 500] });
  out.push(row("p6", "slower by 80 % but only 80 ms, or by 180 ms but only 45 % ⇒ PASS (both minimum effects are needed)", ["PASS", "PASS"], [small.verdict, fewMs.verdict]));
  const breach = judgeNow({ ...BASE_OPS, GetProduct: [2500, 500] });
  out.push(row("p7", "a p95 above its threshold ⇒ FAIL", { verdict: "FAIL", key: "p95 GetProduct" }, { verdict: breach.verdict, key: breach.thresholds.find((t) => t.met === false)?.key }));
  const envOnly = judgeNow({ ...BASE_OPS, AddItem: [300, 100, 5] }, { signatures: sig(Array.from({ length: 5 }, () => ({ op: "AddItem", status: 200, codes: ["PRODUCT_FFC_QTY"] }))) });
  out.push(row("p8", "an error rate breached only by stand stock errors ⇒ INCONCLUSIVE, not FAIL", { verdict: "INCONCLUSIVE", codes: ["ENV_DATA_SHARE", "BREACH_ONLY_ENV"].sort() },
    { verdict: envOnly.verdict, codes: [...new Set(envOnly.reasons.map((r) => r.code))].filter((c) => c !== "DEGRADED").sort() }));
  const nogo = judgeNow(BASE_OPS, { stand: { decision: "NO-GO", checkedAt: "2026-12-21T09:00:00Z" } });
  out.push(row("p9", "a stand check that gave NO-GO ⇒ INCONCLUSIVE", "INCONCLUSIVE", nogo.verdict));
  const smoke = judge({ run: run({ profile: "smoke", debug: true }), summary: extractSummary(summaryJson(BASE_OPS, { profile: "smoke" })), signatures: sig([{ op: "GetSlugInfo", status: 500 }]), stand: null, thresholds: undefined, params: PARAMS, history: [] });
  out.push(row("p10", "a smoke: not judged on performance, no «new baseline», an unknown product error ⇒ FAIL, never official", { verdict: "FAIL", newBaseline: false, official: false, clean: false },
    { verdict: smoke.verdict, newBaseline: smoke.reasons.some((r) => r.code === "NEW_BASELINE"), official: smoke.official, clean: smoke.clean }));
  const changed = judgeNow({ ...BASE_OPS, GetProduct: [700, 500] }, { requestChanged: requestChangedOps({ entries: [{ op: "GetProduct", comparability: "request-changed", applied: true }, { op: "AddItem", comparability: "request-changed", applied: false }, { op: "GetMenu", comparability: "unchanged" }] }) });
  out.push(row("p11", "an operation whose request the sprint changed is still judged and marked (D-088); a not-applied change is not", { degraded: true, marked: ["GetProduct"], says: true },
    { degraded: changed.verdict === "DEGRADED", marked: changed.operations.filter((o) => o.requestChanged).map((o) => o.op), says: changed.reasons.some((r) => r.message.includes("request changed")) }));

  // ── the history line (D-088) ──
  const model = { methodology: { think: { a: [1, 2] } }, data: { cartLineItems: 3 }, accounts: { prefix: "A" }, groups: { G1: { share: 50, steps: ["home"], requestMap: { home: ["GetMenu"] } } } };
  const h = (m) => createHash("sha256").update(JSON.stringify(loadInput(m))).digest("hex").slice(0, 8);
  const stepsMoved = { ...model, groups: { G1: { share: 50, steps: ["home", "search"], requestMap: { home: ["GetMenu", "GetPage"], search: ["X"] } } } };
  const shareMoved = { ...model, groups: { G1: { ...model.groups.G1, share: 60 } } };
  const thinkMoved = { ...model, methodology: { think: { a: [1, 3] } } };
  out.push(row("p12", "the load version ignores steps and requests, follows a share, a pause, data and accounts", { steps: true, share: false, think: false },
    { steps: h(stepsMoved) === h(model), share: h(shareMoved) === h(model), think: h(thinkMoved) === h(model) }));
  out.push(row("p13", "a line is environment, profile, profile version and load version", "stand__sprint-closed__pv-p1__lv-abc", lineOf({ environment: "stand", profile: "sprint-closed", profileVersion: "p1", loadVersion: "abc" })));
  const MODEL_PATH = "K6_Platform/load-tests/model.json";
  const versionsOf = (m) => ({ modelVersion: createHash("sha256").update(JSON.stringify({ g: m.groups, x: m.methodology })).digest("hex").slice(0, 8), loadVersion: h(m), profiles: {} });
  const diff = (after) => classifyBranchDiff({ [MODEL_PATH]: JSON.stringify(model) }, { [MODEL_PATH]: JSON.stringify(after) }, { sprint: "26-27", versionsOf }).versions;
  out.push(row("p14", "the script update says «new history line» on a load change, not on a step or request change", { steps: false, share: true },
    { steps: diff(stepsMoved)?.newHistoryLine, share: diff(shareMoved)?.newHistoryLine }));

  // ── the history ──
  const tmp = mkdtempSync(join(tmpdir(), "lt-report-"));
  try {
    const put = (sprint, runId, line, startedAt) => {
      const d = join(tmp, "reports", sprint);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "run.json"), JSON.stringify(run({ runId, startedAt })));
      writeFileSync(join(d, "summary.json"), JSON.stringify(summaryJson(BASE_OPS)));
      writeFileSync(join(d, "verdict.json"), JSON.stringify({ line, verdict: "PASS" }));
    };
    put("26-24", "r24", "L", "2026-11-01T00:00:00Z");
    put("26-25", "r25", "other", "2026-11-15T00:00:00Z");
    put("26-26", "r26", "L", "2026-12-01T00:00:00Z");
    put("26-28", "r28", "L", "2027-01-01T00:00:00Z");
    mkdirSync(join(tmp, "reports", "legacy"), { recursive: true });
    const hist = historyOf(tmp, { line: "L", sprint: "26-27", runId: "r-now" });
    out.push(row("p15", "the history: earlier sprint folders of the same line, oldest first; another line and a later sprint are left out", ["r24", "r26"], hist.map((e) => e.run.runId)));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // ── the page ──
  const v = judgeNow({ GetProduct: [700, 500], AddItem: [0, 0] });
  const input = { sprint: "26-27", run: run({ runId: "r<b>" }), summary: extractSummary(summaryJson({ GetProduct: [700, 500], AddItem: [0, 0] })), signatures: NO_ERRORS, verdict: v, baseline: baseEntry, trend: [{ sprint: "26-26", ...baseEntry, verdict: { verdict: "PASS" } }], line: "L", stepOrder: { Group1: ["home", "product page"] } };
  const page = renderRunPage(input);
  out.push(row("p16", "the page: the same input gives the same bytes, no script, no outside asset, text escaped", { same: true, script: false, outside: false, escaped: true },
    { same: page === renderRunPage(input), script: /<script/i.test(page), outside: /(src|href)="https?:/i.test(page), escaped: page.includes("r&lt;b&gt;") && !page.includes("r<b>") }));
  out.push(row("p17", "an operation with no measurement shows «—», never «0 ms»; user actions follow the group's path", { zero: false, order: true },
    { zero: />0 ms</.test(page), order: page.indexOf(">home<") < page.indexOf(">product page<") }));
  out.push(row("p18", "the met thresholds are folded under the breached ones", true, /<details><summary>\d+ threshold\(s\) met<\/summary>/.test(page)));

  // ── the page's order (D-090): verdict first, charts against the earlier runs, details folded ──
  const earlier = ["26-24", "26-25", "26-26"].map((sp, i) => ({ sprint: sp, run: run({ runId: `r${i}` }), summary: extractSummary(summaryJson(BASE_OPS)), verdict: { verdict: i === 1 ? "INCONCLUSIVE" : "PASS", clean: i !== 1, plateauMs: 7200000 } }));
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Op${String(i).padStart(2, "0")}`, [300 + i, 500]]));
  const vMany = judgeNow({ ...BASE_OPS, ...many, GetProduct: [700, 500] }, { history: [{ ...baseEntry, summary: extractSummary(summaryJson({ ...BASE_OPS, ...many })) }] });
  const pageH = renderRunPage({ ...input, verdict: vMany, summary: extractSummary(summaryJson({ ...BASE_OPS, ...many, GetProduct: [700, 500] })), baseline: { ...baseEntry, sprint: "26-23", summary: extractSummary(summaryJson({ ...BASE_OPS, ...many })) }, trend: earlier });
  const at = (t) => pageH.indexOf(t);
  out.push(row("p21", "the page reads top-down: verdict and headline, key numbers, operations, every run at once, history, user actions, folded details", true,
    [at("chip s-warn big"), at("GetProduct got slower"), at("<h2>Key numbers"), at("<h2>Operations"), at("<h2>Every run at once"), at("<h2>History"), at("<h2>User actions"), at("<h2>Details")].every((x, i, a) => x > -1 && (i === 0 || x > a[i - 1]))));
  out.push(row("p22", "the heat table has a column per run with its verdict, the base's sprint named", { cols: 4, inconclusive: true, base: true },
    { cols: (pageH.slice(at("<h2>Every run at once"), at("<h2>History")).match(/<th class="num">/g) || []).length / 2, inconclusive: pageH.includes("INCONCLUSIVE"), base: pageH.includes("against the base 26-23") }));
  out.push(row("p23", "a run with many operations shows the flagged one and the biggest moves, the rest folded", true, /<details><summary>\d+ more operations, none flagged<\/summary>/.test(pageH) && at("GetProduct") < at("more operations, none flagged")));

  // ── recording and the chain ──
  out.push(row("p19", "only a judged, non-debug run of a sprint branch is recorded in reports/<NN-NN>/", [null, "profile smoke is not judged", "a debug run", "the run is not a sprint branch's"],
    [recordable({ sprint: "26-27", run: run() }), recordable({ sprint: "26-27", run: run({ profile: "smoke" }) }), recordable({ sprint: "26-27", run: run({ debug: true }) }), recordable({ sprint: null, run: run() })]));
  out.push(row("p20", "the chain asks for the report after the run", { step: "report", skill: "/loadtest-report" },
    (({ step, skill }) => ({ step, skill }))(nextStep({ script: { status: "done" }, data: { status: "done" }, run: { status: "done" } }))));
  // ── the clean run: the infrastructure/network rate is a plateau rate ──
  const rampDown = sig(Array.from({ length: 50 }, () => ({ op: "GetMenu", status: 0, transportError: "request canceled", phase: "ramp-down" })));
  const onPlateau = sig(Array.from({ length: 50 }, () => ({ op: "GetMenu", status: 0, transportError: "request canceled" })));
  const cleanOf = (signatures) => cleanCheck({ run: run(), summary: extractSummary(summaryJson(BASE_OPS)), signatures, stand: STAND_GO }, PARAMS).clean;
  out.push(row("p24", "network errors outside the plateau do not make a run unclean; the same number on the plateau does (both sides of the rate are the plateau's)", { rampDown: true, plateau: false },
    { rampDown: cleanOf(rampDown), plateau: cleanOf(onPlateau) }));

  // ── recording: one run per sprint folder, nothing left from an earlier one ──
  const tmp2 = mkdtempSync(join(tmpdir(), "vc-lt-rec-"));
  try {
    const [a, b, folder] = ["a", "b", "rep"].map((n) => join(tmp2, n));
    for (const d of [a, b]) mkdirSync(d);
    for (const n of ["run.json", "summary.json", "signatures.json", "verdict.json", "report.html"]) writeFileSync(join(a, n), `A ${n}`);
    for (const n of ["run.json", "verdict.json", "report.html"]) writeFileSync(join(b, n), `B ${n}`);
    copyRecorded(a, folder);
    copyRecorded(b, folder);
    // k6's web dashboard comes as report.html in the artifact: kept as k6-dashboard.html, this page never overwrites it.
    const run1 = join(tmp2, "run1");
    mkdirSync(run1);
    writeFileSync(join(run1, "report.html"), "<html>k6 dashboard</html>");
    const kept = keepDashboard(run1);
    writeFileSync(join(run1, "report.html"), page);
    out.push(row("p26", "k6's own dashboard (report.html in the artifact) is kept as k6-dashboard.html; a second report leaves it alone", { kept: "k6-dashboard.html", dashboard: "<html>k6 dashboard</html>", again: null },
      { kept, dashboard: readFileSync(join(run1, "k6-dashboard.html"), "utf8"), again: keepDashboard(run1) }));
    out.push(row("p25", "a second run of the sprint replaces the first whole: a file it does not have (no log, no summary) is removed, never left from the first", { run: "B run.json", signatures: false, summary: false },
      { run: readFileSync(join(folder, "run.json"), "utf8"), signatures: existsSync(join(folder, "signatures.json")), summary: existsSync(join(folder, "summary.json")) }));
  } finally {
    rmSync(tmp2, { recursive: true, force: true });
  }
  return out;
}
