#!/usr/bin/env node
// scripts/report.mjs — /loadtest-report: judge one finished run and write its page (docs: stage-report.md, D-087…D-089).
//
//   node "$pluginRoot/scripts/report.mjs" [<runId>] [--dry-run]
//
// Run from the harness clone. Reads test-results/<runId>/ (run.json, summary.json, log.txt — /loadtest-run downloaded
// them), computes the error signatures (lib/signatures.mjs) and the verdict (lib/verdict.mjs) against the run's
// history line — the earlier reports/<NN-NN>/ folders whose verdict.json names the same line — and writes
// signatures.json, verdict.json and report.html into the run folder. A judged run on the sprint branch is then
// recorded: reports/<NN-NN>/ gets run.json, summary.json, signatures.json, verdict.json and report.html, committed and
// pushed on loadtest/sprint-<NN-NN> (script-check/fix.mjs commitAndPush, the same checks as the script update), so the
// sprint's pull request carries it. --dry-run, a smoke, a debug run, or a run not on a sprint branch: the run folder only.
// Prints one JSON report.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MODEL_JSON, SPRINT_RE, changePaths, sprintBranch, sprintOfBranch } from "./lib/branch-rules.mjs";
import { Stop, cli, emit, harness, harnessModelLib, loadInput, outputRoot, parseFlags, readJson, readState, updateState, writeJson } from "./lib/core.mjs";
import { readDecisions } from "./lib/decisions.mjs";
import { PAGE_GENERATOR, renderRunPage } from "./lib/report-page.mjs";
import { signaturesFromLog } from "./lib/signatures.mjs";
import { extractSummary } from "./lib/summary.mjs";
import { isJudgedProfile, judge } from "./lib/verdict.mjs";

const TREND_RUNS = 8;
export const RECORDED = Object.freeze(["run.json", "summary.json", "stand.json", "signatures.json", "verdict.json", "report.html"]);

/** The history line of a run (D-088): environment, profile, profile version and the load's own version. Pure. */
export const lineOf = ({ environment, profile, profileVersion, loadVersion }) => [environment || "unknown", profile || "unknown", `pv-${profileVersion || "unknown"}`, `lv-${loadVersion || "unknown"}`].join("__");

/** summary.json → the judged shape, or the error that stops it being judged. */
function judgedSummary(raw, opts) {
  if (!raw) return { summary: null, error: null };
  try {
    return { summary: extractSummary(raw, opts), error: null };
  } catch (e) {
    return { summary: null, error: e };
  }
}

/** The earlier runs of one line: reports/<NN-NN>/ folders up to this sprint, oldest first. */
export function historyOf(loadTests, { line, sprint, runId }) {
  const dir = join(loadTests, "reports");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).filter((n) => SPRINT_RE.test(n)).sort()) {
    if (sprint && name > sprint) continue;
    const f = (n) => readJson(join(dir, name, n));
    const verdict = f("verdict.json");
    const run = f("run.json");
    if (!verdict || !run || verdict.line !== line || run.runId === runId) continue;
    out.push({ sprint: name, run, summary: judgedSummary(f("summary.json"), { plateauMs: verdict.plateauMs ?? null }).summary, signatures: f("signatures.json"), stand: f("stand.json"), verdict });
  }
  return out.sort((a, b) => String(a.run.startedAt || "").localeCompare(String(b.run.startedAt || "")));
}

/** The operations whose request the sprint changed (the journal's followed, applied differences). Pure. */
export const requestChangedOps = (decisions) => [...new Set((decisions?.entries || []).filter((e) => e.comparability === "request-changed" && e.applied !== false && e.op).map((e) => e.op))].sort();

/**
 * Everything the report is, computed; nothing written. `model` is model.json at the run's sha, `lib` the harness's
 * lib/model.js (canonical, durationMs).
 */
export function buildReport({ dir, model, lib, loadTests, decisions = null, stand = null }) {
  const run = readJson(join(dir, "run.json"));
  if (!run) throw new Stop(`${dir}/run.json is missing — download the run first (/loadtest-run --resume)`, 2);
  const logFile = join(dir, "log.txt");
  const log = existsSync(logFile) ? readFileSync(logFile, "utf8") : null;
  const short = (v) => createHash("sha256").update(lib.canonical(v), "utf8").digest("hex").slice(0, 8);
  const profileDef = model?.profiles?.[run.profile] || null;
  const plateauMs = profileDef?.plateau ? lib.durationMs(profileDef.plateau) : null;
  const { summary, error } = judgedSummary(readJson(join(dir, "summary.json")), { plateauMs });
  const loadVersion = model ? short(loadInput(model)) : null;
  const line = lineOf({ environment: run.environment, profile: run.profile, profileVersion: run.profileVersion, loadVersion });
  const sprint = sprintOfBranch(run.github?.ref) || (SPRINT_RE.test(String(run.sprint || "")) ? run.sprint : null);
  const history = historyOf(loadTests, { line, sprint, runId: run.runId });
  const signatures = log === null ? null : signaturesFromLog(log);
  const verdict = judge({ run, summary, summaryError: error, signatures, stand, thresholds: model?.thresholds?.[run.profile], params: model?.verdict, history, requestChanged: requestChangedOps(decisions) });
  Object.assign(verdict, { line, loadVersion, plateauMs, headSha: run.github?.sha ?? null });
  const baseline = history.find((e) => e.run.runId === verdict.comparedWith.baseline) || null;
  const scriptPage = sprint && existsSync(join(loadTests, "reports", sprint, "script-update.html")) ? "script-update.html" : null;
  const stepOrder = Object.fromEntries(Object.entries(model?.groups || {}).map(([g, d]) => [g, d.steps || []]));
  const html = renderRunPage({ sprint, run, summary, signatures, verdict, baseline, trend: history.slice(-TREND_RUNS), line, scriptPage, stepOrder });
  return { run, sprint, line, summary, signatures, verdict, html };
}

/** Whether a run goes into reports/<NN-NN>/: judged, not debug, on its sprint branch. Pure. */
export function recordable(r) {
  if (!r.sprint) return "the run is not a sprint branch's";
  if (!isJudgedProfile(r.run.profile)) return `profile ${r.run.profile} is not judged`;
  if (r.run.debug) return "a debug run";
  return null;
}

/** The run's files into reports/<NN-NN>/. One run per folder: a file this run does not have (no log ⇒ no
 * signatures.json, an aborted run ⇒ no summary.json) must not stay behind from an earlier run of the sprint. */
export function copyRecorded(dir, folder) {
  mkdirSync(folder, { recursive: true });
  for (const n of RECORDED) {
    const src = join(dir, n);
    if (existsSync(src)) writeFileSync(join(folder, n), readFileSync(src));
    else rmSync(join(folder, n), { force: true });
  }
}

export const K6_DASHBOARD = "k6-dashboard.html";

/**
 * The harness's artifact carries k6's own web dashboard as report.html: before this page takes the name, the
 * dashboard moves to k6-dashboard.html in the run folder (never overwritten). Returns the name it was kept under.
 */
export function keepDashboard(dir) {
  const page = join(dir, "report.html");
  if (!existsSync(page) || readFileSync(page, "utf8").includes(`<meta name="generator" content="${PAGE_GENERATOR}">`)) return null;
  if (!existsSync(join(dir, K6_DASHBOARD))) renameSync(page, join(dir, K6_DASHBOARD));
  return K6_DASHBOARD;
}

const git = (root) => (args) => {
  const x = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: x.status ?? 1, stdout: x.stdout || "", stderr: x.stderr || "" };
};

/** model.json at a sha (the run's own model); the working tree's when the sha is not in the clone. */
function modelAt(root, sha) {
  if (sha) {
    const r = git(root)(["show", `${sha}:${MODEL_JSON}`]);
    if (r.code === 0) try { return { model: JSON.parse(r.stdout), from: sha }; } catch { /* fall through */ }
  }
  return { model: readJson(harness.model(root)), from: "working tree" };
}

/** The run to report: the one named, else the newest registered one. */
function pickRun(flags, root) {
  const id = flags.runId || flags._[0];
  if (id) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) throw new Stop(`run id ${JSON.stringify(id)} is not a run id`, 3);
    return id;
  }
  const runs = Object.entries(readState(root).runs || {}).filter(([, r]) => r.status === "registered" || r.status === "aborted");
  runs.sort(([, a], [, b]) => String(b.registeredAt || "").localeCompare(String(a.registeredAt || "")));
  if (!runs.length) throw new Stop("no downloaded run — /loadtest-run (or /loadtest-run --resume) first", 2);
  return runs[0][0];
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), { bool: ["dry-run"] });
  const root = outputRoot();
  const runId = pickRun(flags, root);
  const dir = join(harness.runs(root), runId);
  const run = readJson(join(dir, "run.json"));
  if (!run) throw new Stop(`${dir}/run.json is missing — download the run first (/loadtest-run --resume)`, 2);
  const lib = await harnessModelLib(root);
  const { model, from } = modelAt(root, run.github?.sha);
  const loadTests = harness.loadTests(root);
  const sprint0 = sprintOfBranch(run.github?.ref);
  const r = buildReport({ dir, model, lib, loadTests, decisions: sprint0 ? readDecisions(loadTests, sprint0) : null, stand: readJson(join(dir, "stand.json")) });
  if (r.signatures) writeJson(join(dir, "signatures.json"), r.signatures);
  writeJson(join(dir, "verdict.json"), r.verdict);
  const dashboard = keepDashboard(dir);
  writeFileSync(join(dir, "report.html"), r.html);
  const out = {
    status: "ok", runId, sprint: r.sprint, line: r.line, modelFrom: from, verdict: r.verdict.verdict,
    reasons: r.verdict.reasons.map((x) => x.message), clean: r.verdict.clean, official: r.verdict.official,
    page: join("test-results", runId, "report.html"),
    ...(dashboard ? { k6Dashboard: join("test-results", runId, dashboard) } : {}),
  };
  const skip = flags.dryRun ? "--dry-run" : recordable(r);
  if (skip) {
    out.recorded = `not recorded: ${skip}`;
  } else {
    const branch = sprintBranch(r.sprint);
    const head = git(root)(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
    if (head !== branch) throw new Stop(`the clone is on ${head || "?"}, not ${branch} — check it out, then run /loadtest-report ${runId} again`, 3);
    // The commit carries the report only: commitAndPush stages every zone, so a local edit to the script or the model
    // would go out under the verdict's message, never smoked.
    const dirty = git(root)(["status", "--porcelain", "--", ...changePaths()]).stdout.trim();
    if (dirty) throw new Stop(`the clone has uncommitted changes outside reports/${r.sprint}/ (${dirty.split("\n").map((l) => l.slice(3)).join(", ")}) — commit them through /loadtest-script, or set them aside, then run /loadtest-report ${runId} again`, 3);
    copyRecorded(dir, join(loadTests, "reports", r.sprint));
    const { commitAndPush, defaultFixDeps } = await import("./script-check/fix.mjs");
    const pushed = await commitAndPush(r.sprint, `loadtest ${r.sprint}: ${runId} ${r.verdict.verdict} (${r.line})`, defaultFixDeps(root), { allowEmpty: true });
    out.recorded = { folder: `K6_Platform/load-tests/reports/${r.sprint}/`, branch: pushed.branch, sha: pushed.sha };
    out.page = `K6_Platform/load-tests/reports/${r.sprint}/report.html`;
  }
  updateState((s) => {
    s.runs ||= {};
    s.runs[runId] = { ...(s.runs[runId] || {}), verdict: r.verdict.verdict, reportedAt: new Date().toISOString() };
    if (s.chain && !s.chain.endedAt && s.chain.run?.runId === runId && !flags.dryRun) s.chain.report = { status: "done", note: r.verdict.verdict, at: new Date().toISOString() };
  }, root);
  emit(out);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) cli(main);
