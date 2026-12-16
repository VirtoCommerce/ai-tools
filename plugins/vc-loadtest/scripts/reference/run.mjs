// scripts/reference/run.mjs — /loadtest-run, offline: where a run starts and whether it may (preflight), what a
// registered run.json must carry, and the LOADTEST_ERROR lines a job log holds.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRunJson, errorLines, labelRun, preflight } from "../run.mjs";
import { checkBranchDiff, checkOracle } from "../lib/branch-rules.mjs";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference");
const MODEL = { thresholds: { "sprint-closed": { overall: { p95Ms: 1000, errorRate: 0.01 } } } };
const SCRIPT = { sprint: "26-25", branch: "loadtest/sprint-26-25", phase: "passed", passedSha: "a".repeat(40) };
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const pf = (o) => preflight({ profile: "sprint-closed", on: null, script: SCRIPT, base: "main", sprintHead: "a".repeat(40), busyRuns: [], model: MODEL, ...o });

export function cases() {
  const out = [];
  out.push(row("r1", "an official run at the sha its smoke passed goes, from the sprint branch", { go: true, ref: "loadtest/sprint-26-25" }, (({ go, ref }) => ({ go, ref }))(pf({}))));
  out.push(row("r2", "the sprint branch moved since its smoke ⇒ refused", false, pf({ sprintHead: "b".repeat(40) }).go));
  out.push(row("r2b", "a commit since the smoke that touches only reports/<NN-NN>/ keeps the run going", true, pf({ sprintHead: "b".repeat(40), reportsOnlySince: true }).go));
  out.push(row("r3", "no smoke passed ⇒ refused", false, pf({ script: { ...SCRIPT, phase: "smoking", passedSha: null } }).go));
  out.push(row("r4", "no sprint branch ⇒ an official run is refused", false, pf({ script: null }).go));
  out.push(row("r5", "an official run never starts from the default branch", false, pf({ on: "base" }).go));
  out.push(row("r6", "thresholds not set ⇒ refused", false, pf({ model: { thresholds: { "sprint-closed": { overall: { p95Ms: null } } } } }).go));
  out.push(row("r7", "a run already on the stand ⇒ refused", false, pf({ busyRuns: [{ databaseId: 1, status: "in_progress" }] }).go));
  out.push(row("r8", "a smoke with no sprint branch starts from the default branch", { go: true, ref: "main" }, (({ go, ref }) => ({ go, ref }))(preflight({ profile: "smoke", on: null, script: null, base: "main", busyRuns: [], model: MODEL }))));
  out.push(row("r9", "a smoke with a sprint branch starts from it", "loadtest/sprint-26-25", preflight({ profile: "smoke", on: null, script: SCRIPT, base: "main", busyRuns: [], model: MODEL }).ref));
  const run = JSON.parse(readFileSync(join(FX, "run", "run.json"), "utf8"));
  const labelled = labelRun(run, { sprint: "26-25" });
  out.push(row("r10", "a registered run: resetId unknown (the stand is prepared by hand), a smoke is never official", { resetId: "unknown", official: false, sprint: "26-25" }, { resetId: labelled.resetId, official: labelled.official, sprint: labelled.sprint }));
  out.push(row("r11", "run.json of another schema is refused", true, Boolean(checkRunJson({ ...run, schemaVersion: 2 }).refused)));
  const log = readFileSync(join(FX, "script-check", "smoke-fail.log"), "utf8");
  out.push(row("r12", "a k6-quoted, colour-coded LOADTEST_ERROR line is read", [["GetProduct", ["GRAPHQL_VALIDATION_FAILED"]]], errorLines(log).map((e) => [e.op, e.codes])));
  // D-051: what a sprint branch may change.
  out.push(row("r13", "a sprint branch may change graphql/, requests/, scenarios/ and its reports", null, checkBranchDiff(["K6_Platform/load-tests/graphql/A.graphql", "K6_Platform/load-tests/requests/A.js", "K6_Platform/load-tests/scenarios/cart/checkout.js", "K6_Platform/load-tests/reports/26-25/decisions.json"], "26-25")));
  for (const [id, f] of [["r14", "K6_Platform/load-tests/model.json"], ["r15", ".github/workflows/main.yml"], ["r16", "K6_Platform/Dockerfile.k6"], ["r17", "K6_Platform/pipeline/write-run-json.mjs"], ["r18", "K6_Platform/load-tests/reports/26-24/decisions.json"], ["r19", "K6_Platform/load-tests/k6.config.js"]]) {
    out.push(row(id, `a sprint branch changing ${f} is refused`, true, typeof checkBranchDiff([f], "26-25") === "string"));
  }
  const base = { "K6_Platform/load-tests/requests/A.js": "class A { assertions(ctx) { this.checkStatusCode200(ctx); } }" };
  out.push(row("r20", "a loosened assertions() is refused", true, typeof checkOracle(base, { "K6_Platform/load-tests/requests/A.js": "class A { assertions(ctx) { } }" }) === "string"));
  out.push(row("r21", "a comment-only change of assertions() is not", null, checkOracle(base, { "K6_Platform/load-tests/requests/A.js": "class A { assertions(ctx) { /* ok */ this.checkStatusCode200(ctx); } }" })));
  return out;
}
