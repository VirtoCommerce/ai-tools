// scripts/reference/run.mjs — /loadtest-run, offline: where a run starts and whether it may (preflight), what a
// registered run.json must carry, and the LOADTEST_ERROR lines a job log holds.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRunJson, DOWNLOAD_RETRY_S, downloadArtifact, errorLines, labelRun, preflight } from "../run.mjs";
import { declaresDebugInput, declaresInput, dispatchDebug, startedRun } from "../lib/debug-mode.mjs";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference");
const MODEL = { thresholds: { "sprint-closed": { overall: { p95Ms: 1000, errorRate: 0.01 } } } };
const SCRIPT = { sprint: "26-25", branch: "loadtest/sprint-26-25", phase: "passed", passedSha: "a".repeat(40) };
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const pf = (o) => preflight({ profile: "sprint-closed", on: null, script: SCRIPT, base: "main", sprintHead: "a".repeat(40), busyRuns: [], model: MODEL, ...o });

export async function cases() {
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
  // Debug mode (knowledge/harness-rules.md §Debug mode).
  out.push(row("r13", "a debug run is never official, even a judged profile at factor 1", { debug: true, official: false }, (({ debug, official }) => ({ debug, official }))(labelRun({ ...run, profile: "sprint-closed", debug: true, k6: { thresholdFactor: 1 } }, { sprint: "26-25" }))));
  out.push(row("r14", "an official run: not debug, a judged profile, factor 1", true, labelRun({ ...run, profile: "sprint-closed", debug: false, k6: { thresholdFactor: 1 } }, {}).official));
  out.push(row("r15", "before the harness writes run.json debug, the index name tells it", true, labelRun({ ...run, profile: "sprint-closed", debug: undefined, esIndex: "debug__platform__3.1__2026", k6: { thresholdFactor: 1 } }, {}).debug));
  out.push(row("r16", "a debug run whose esIndex lacks debug__ is refused", true, Boolean(checkRunJson({ ...run, debug: true, esIndex: "platform__3.1__2026" }).refused)));
  out.push(row("r17", "a debug run of a full profile needs no passed smoke", true, pf({ debug: true, script: { ...SCRIPT, phase: "smoking", passedSha: null } }).go));
  const WF_NEW = "on:\n  workflow_dispatch:\n    inputs:\n      profile:\n        type: string\n      debugMode:\n        type: boolean\njobs:\n  x: {}\n";
  const WF_OLD = "on:\n  workflow_dispatch:\n    inputs:\n      profile:\n        type: string\njobs:\n  x:\n    env:\n      debugMode: 1\n";
  out.push(row("r18", "the workflow declares debugMode (an env key under jobs does not count)", [true, false], [declaresDebugInput(WF_NEW), declaresDebugInput(WF_OLD)]));
  // The run executes the checked commit: the workflow must declare the input sha (one level under inputs:, before the
  // jobs), and the run that started must be at that sha.
  const WF_SHA = "on:\n  workflow_dispatch:\n    inputs:\n      profile:\n        type: string\n      sha:\n        type: string\n        default: ''\njobs:\n  x: {}\n";
  const WF_DEEP = "on:\n  workflow_dispatch:\n    inputs:\n      profile:\n        type: string\n        sha: 1\njobs:\n  x:\n    env:\n      sha: 1\n";
  out.push(row("r18b", "the input sha: declared under inputs counts; a deeper key or a key under jobs does not", [true, false, false], [declaresInput(WF_SHA, "sha"), declaresInput(WF_DEEP, "sha"), declaresInput(WF_NEW, "sha")]));
  // Review nits #23, #46 (0.5.4): the index the run wrote to decides over the launch record, and a disagreement is
  // refused; a workflow_call: block's inputs are not workflow_dispatch's.
  const WF_CALL = "on:\n  workflow_call:\n    inputs:\n      sha:\n        type: string\n  workflow_dispatch:\n    inputs:\n      profile:\n        type: string\njobs:\n  x: {}\n";
  const offIdx = { ...run, profile: "sprint-closed", debug: undefined, esIndex: "debug__platform__3.1__2026", k6: { ...run.k6, thresholdFactor: 1 } };
  out.push(row("r25", "a launch record that disagrees with the index the run wrote to: the index decides the label and the run is refused; a workflow_call input is not a dispatch input", [true, true, false, true], [
    labelRun(offIdx, { debug: false }).debug,
    Boolean(checkRunJson(labelRun(offIdx, { debug: false }), { debug: false }).refused),
    declaresInput(WF_CALL, "sha"),
    declaresInput(WF_CALL, "profile"),
  ]));
  const SHA = "a".repeat(40);
  const runs = [{ id: 2, display_title: "loadtest other", head_sha: SHA, html_url: "u2" }, { id: 1, display_title: "loadtest run-1", head_sha: "b".repeat(40), html_url: "u1" }];
  out.push(row("r18c", "the started run, found by its run-name: at another head_sha it is not ok; not listed, it is not found", [{ found: true, id: 1, url: "u1", headSha: "b".repeat(40), ok: false }, { found: true, id: 2, url: "u2", headSha: SHA, ok: true }, { found: false }], [startedRun(runs, "run-1", SHA), startedRun([{ ...runs[0], display_title: "loadtest run-1" }], "run-1", SHA), startedRun(runs, "run-9", SHA)]));
  const dd = (o) => dispatchDebug({ debug: true, sprint: "26-25", profile: "sprint-closed", profileDebug: false, workflowText: WF_NEW, ...o });
  out.push(row("r19", "--debug with the input declared ⇒ -f debugMode=true", { input: true, debug: true }, dd({})));
  out.push(row("r20", "the input not declared yet: a smoke goes on its profile flag, a full profile is refused", { smoke: { input: false, debug: true }, full: true }, { smoke: dd({ workflowText: WF_OLD, profile: "smoke", profileDebug: true }), full: Boolean(dd({ workflowText: WF_OLD }).refused) }));
  out.push(row("r21", "no --debug: only from a sprint branch and only for a profile without debug: true", { base: true, smoke: true, official: { input: false, debug: false } }, { base: Boolean(dd({ debug: false, sprint: null }).refused), smoke: Boolean(dd({ debug: false, profile: "smoke", profileDebug: true }).refused), official: dd({ debug: false }) }));
  // 0.4.4: a TLS handshake timeout while downloading the artifact ate the smoke attempt.
  const slept = [];
  let calls = 0;
  const flaky = (args) => (args[1] === "run" ? (++calls < 3 ? { code: 1, stderr: "net/http: TLS handshake timeout" } : { code: 0, stderr: "" }) : { code: 0, stdout: JSON.stringify({ artifacts: [{ name: "loadtest-r1", expired: false }] }) });
  const dl = await downloadArtifact({ runId: "r1", githubRunId: 1, repo: "o/r", dir: ".", run: flaky, sleep: async (s) => { slept.push(s); } });
  out.push(row("r22", "a transient download failure is retried with 15/30 s pauses, inside the same register", { ok: true, tries: 3, slept: [15, 30] }, { ok: dl.ok, tries: dl.tries, slept }));
  const gone = await downloadArtifact({ runId: "r2", githubRunId: 1, repo: "o/r", dir: ".", run: (args) => (args[1] === "run" ? { code: 1, stderr: "no artifact" } : { code: 0, stdout: JSON.stringify({ artifacts: [] }) }), sleep: async () => {} });
  out.push(row("r23", "a run that really has no artifact is not retried (aborted)", { ok: false, missing: true }, { ok: gone.ok, missing: gone.missing }));
  let stopped = null;
  try { await downloadArtifact({ runId: "r1", githubRunId: 1, repo: "o/r", dir: ".", run: (args) => (args[1] === "run" ? { code: 1, stderr: "timeout" } : { code: 1, stderr: "timeout" }), sleep: async () => {} }); } catch (e) { stopped = e.message; }
  out.push(row("r24", `after ${DOWNLOAD_RETRY_S.length} retries the Stop says to register again`, true, /failed 5 times .* register again/.test(String(stopped))));
  return out;
}
