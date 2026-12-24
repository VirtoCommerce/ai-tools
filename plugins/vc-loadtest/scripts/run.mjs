#!/usr/bin/env node
// scripts/run.mjs — /loadtest-run: launch the harness in CI, wait, register the run.
//
//   node run.mjs start --profile <sprint|smoke|…> [--on base|sprint] [--threshold-factor f] [--debug]
//                                                   preflight + dispatch + find the launch
//   node run.mjs wait [--run-id <id>] [--once]      poll every 5 min (or once) until it ends
//   node run.mjs register [--run-id <id>]           download the artifact + log into test-results/<runId>/
//   node run.mjs resume [--run-id <id>] [--once]    continue a run wherever it stopped
//
// Run from the harness clone. Every token-holding call goes through `node "$VC_RUN"`: the launch through the pinned
// loadtest-dispatch tool, reading runs through the bridge's `gh` (run list / view / download, api GET). A running run
// cannot be cancelled from here — a person does that in GitHub.
//
// Where a run starts (D-043): the harness's default branch, or the sprint branch the script update made
// (state.script.branch). An official run (any profile but smoke) starts only from the sprint branch, at the sha where
// the update's smoke passed (state.script.passedSha): it measures exactly the script that was checked. A smoke starts
// from the sprint branch when there is one, else from the default branch (`--on` chooses). The stand check that
// /loadtest-data took before the run (.vc-loadtest/stand.json) goes into the run folder and names the run's resetId;
// a run on a stand prepared by hand carries resetId "unknown".
//
// Debug (knowledge/harness-rules.md §Debug mode): every run but the official one is dispatched with --debug and lands
// in the `debug__` index, without statistics; `--debug` makes any profile's run a debug run, which then needs no
// passed smoke (it is not official).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { reportsPrefix, sprintBranch } from "./lib/branch-rules.mjs";
import { parseErrorLines } from "./lib/log-lines.mjs";
import { Stop, baseBranch, branchHead, cli, emit, ghJson, harness, loadModel, newRunId, outputRoot, parseFlags, readJson, readSettings, readState, updateState, vcRun, writeJson } from "./lib/core.mjs";

export const POLL_MS = 5 * 60 * 1000; // every 5 minutes, never `gh run watch`
const RUN_SCHEMA = 1;
const BUSY = new Set(["in_progress", "queued", "pending", "waiting", "requested"]);

/** The sprint branch the script update made, and the sha its smoke passed at. Pure. */
export function sprintScript(state) {
  const sc = state?.script || {};
  if (!sc.sprint) return null;
  return { sprint: sc.sprint, branch: sc.branch || sprintBranch(sc.sprint), phase: sc.phase || null, passedSha: sc.passedSha || null };
}

/** The runs of the harness, newest first, with the fields the chain needs. */
export function listRuns(repo, root, limit = 100) {
  return ghJson(["run", "list", "-R", repo, "--limit", String(limit), "--json", "databaseId,displayTitle,status,conclusion,headSha,headBranch,createdAt,workflowName,url"], root);
}

/** The launch of a run id, found by its run-name (`gh workflow run` returns no id). */
export function findLaunch(runs, runId) {
  return (runs || []).find((r) => r.displayTitle === `loadtest ${runId}`) || null;
}

/** Whether a profile's thresholds are all set (a judged profile with a null threshold refuses to start in k6). Pure. */
export function thresholdsSet(model, profile) {
  const t = model?.thresholds?.[profile];
  if (!t) return false;
  const text = JSON.stringify(t, (k, v) => (k.startsWith("_") ? undefined : v));
  return !text.includes("null") && t.overall?.p95Ms != null;
}

/**
 * Where a run starts and whether it may start. Pure over its inputs.
 * @returns {{ go: boolean, reasons: string[], ref: string|null }}
 */
export function preflight({ profile, on, script, base, sprintHead, busyRuns, model, reportsOnlySince = false, debug = false }) {
  const reasons = [];
  if (busyRuns.length) reasons.push(`the stand is busy: harness run ${busyRuns.map((r) => `${r.databaseId} (${r.status})`).join(", ")} — one run at a time`);
  // A judged profile with a null threshold refuses to start in k6, debug or not.
  if (profile !== "smoke" && debug && model && !thresholdsSet(model, profile)) reasons.push(`model.json thresholds.${profile} are not set — a person sets them in a harness PR`);
  if (profile !== "smoke" && !debug) {
    if (on === "base") reasons.push(`an official ${profile} run starts only from the sprint branch the script update checked, never from ${base}`);
    if (model && !thresholdsSet(model, profile)) reasons.push(`model.json thresholds.${profile} are not set — a person sets them in a harness PR`);
    if (!script) reasons.push("no sprint branch — run the script update first (/loadtest-script or /loadtest)");
    else if (script.phase !== "passed" || !script.passedSha) reasons.push(`${script.branch} has not passed the script update's smoke (phase ${script.phase || "none"}) — /loadtest-script first`);
    // A commit since the smoke that touches only reports/<NN-NN>/ (the journal, the before/after page) leaves the
    // script as it was smoked: the run goes at the head.
    else if (sprintHead && sprintHead !== script.passedSha && !reportsOnlySince) reasons.push(`${script.branch} is at ${sprintHead}, not at ${script.passedSha} where its smoke passed — a new commit needs a new smoke (/loadtest-script)`);
    return { go: reasons.length === 0, reasons, ref: script ? script.branch : null };
  }
  if (on === "sprint" && !script) reasons.push("--on sprint: there is no sprint branch yet");
  const ref = on === "base" || !script ? base : script.branch;
  return { go: reasons.length === 0, reasons, ref };
}

/**
 * run.json as later stages may judge it. An unknown schemaVersion is refused outright; missing engine fields are
 * caveats a report shows. Pure.
 */
export function checkRunJson(run, entry = null) {
  if (!run || run.kind !== "vc-loadtest-run") return { ok: false, refused: "not a vc-loadtest run.json" };
  if (run.schemaVersion !== RUN_SCHEMA) return { ok: false, refused: `run.json schemaVersion ${run.schemaVersion} is not one this plugin knows (${RUN_SCHEMA}) — update vc-loadtest` };
  // A debug run must never land in the shared statistics (harness-rules.md §Debug mode).
  if (run.debug === true && run.esIndex && !String(run.esIndex).startsWith("debug__")) return { ok: false, refused: `a debug run wrote to ${run.esIndex}, not to a debug__ index — its results are in the shared statistics; tell the harness's owner` };
  // The launch record and the index the run wrote to must agree: either way round, the run is not what it was started as.
  if (typeof entry?.debug === "boolean" && typeof run.esIndex === "string" && run.esIndex && entry.debug !== run.esIndex.startsWith("debug__")) return { ok: false, refused: `the run was launched ${entry.debug ? "in debug mode" : "as an official run"} but wrote to ${run.esIndex} — tell the harness's owner` };
  const missing = [];
  if (!run.k6?.version) missing.push("k6.version");
  if (!run.k6?.imageSha256) missing.push("k6.imageSha256");
  if (!run.k6?.httpProtocols || !Object.keys(run.k6.httpProtocols).length) missing.push("k6.httpProtocols");
  if (!run.profile || !run.profileVersion || !run.modelVersion) missing.push("comparison key (profile / profileVersion / modelVersion)");
  return { ok: missing.length === 0, missing };
}

/**
 * Whether a run went to the debug index: run.json says so (the harness's `debug`), else its index name, else what the
 * launch recorded; a smoke is a debug run. Pure.
 */
export function isDebugRun(run, entry) {
  if (typeof run?.debug === "boolean") return run.debug;
  // The index the run actually wrote to before what the launch recorded (checkRunJson refuses a disagreement).
  if (typeof run?.esIndex === "string" && run.esIndex) return run.esIndex.startsWith("debug__");
  if (typeof entry?.debug === "boolean") return entry.debug;
  return run?.profile === "smoke";
}

/**
 * The stand check that prepared this run (/loadtest-data, .vc-loadtest/stand.json): taken before the run started
 * (its dispatch when the run never wrote a start), with no other run dispatched in between — a run in between (the
 * script step's smoke, an earlier sprint's run) used the stand after the check, so the check no longer describes it.
 * null otherwise: the stand counts as prepared by hand and the report says so. `runs` = state.json runs. Pure.
 */
export function standForRun(stand, run, { runId = run?.runId, entry = null, runs = {} } = {}) {
  if (!stand || stand.kind !== "vc-loadtest-stand" || !stand.checkedAt || !stand.decision) return null;
  const checked = Date.parse(stand.checkedAt);
  const start = Date.parse(run?.startedAt || entry?.dispatchedAt || "");
  if (Number.isNaN(checked) || Number.isNaN(start) || checked > start) return null;
  const mine = Date.parse(entry?.dispatchedAt || run?.startedAt);
  const between = Object.values(runs || {}).some((r) => r && r.runId !== runId && r.status !== "discarded" && Date.parse(r.dispatchedAt) > checked && Date.parse(r.dispatchedAt) < mine);
  return between ? null : stand;
}

/** The run.json the plugin keeps: the harness's, plus what the plugin knows. Pure. */
export function labelRun(run, entry, stand = null) {
  const debug = isDebugRun(run, entry);
  return {
    ...run,
    debug,
    // How the stand was brought to its state (/loadtest-data's reset id); "unknown" when it was prepared by hand.
    resetId: stand?.resetId || (run.resetId && run.resetId !== "unknown" ? run.resetId : "unknown"),
    ...(stand ? { stand: { decision: stand.decision, checkedAt: stand.checkedAt } } : {}),
    sprint: entry?.sprint ?? null,
    // A debug run, a smoke, or a run with a threshold factor is never official and never a baseline.
    official: !debug && run.profile !== "smoke" && (run.k6?.thresholdFactor ?? 1) === 1,
  };
}

/** The LOADTEST_ERROR lines of a job log, parsed (lib/log-lines.mjs). Pure. */
export const errorLines = (log) => parseErrorLines(log);

/**
 * Preflight + dispatch + find the launch. Returns { status: "refused", reasons } or { status: "dispatched", runId, … };
 * a failed dispatch is a Stop. Used by `start` and by the script update's smoke (script-check/smoke.mjs).
 */
export async function launch({ profile: wantedProfile = "sprint", on = null, thresholdFactor = null, scriptSmoke = false, debug: wantDebug = false }, root = outputRoot()) {
  const { repo } = readSettings(root);
  const { resolveProfile, model } = await loadModel(root);
  const profile = resolveProfile(wantedProfile);
  if (on && !["base", "sprint"].includes(on)) throw new Stop("--on is base or sprint", 3);
  if (thresholdFactor && profile !== "smoke") throw new Stop("--threshold-factor is for a smoke only", 3);
  const state = readState(root);
  const script = sprintScript(state);
  const base = baseBranch(repo.name, root);
  const busyRuns = listRuns(repo.name, root, 50).filter((r) => BUSY.has(r.status) && /^loadtest /.test(r.displayTitle));
  const sprintHead = script ? branchHead(repo.name, script.branch, root) : null;
  let reportsOnlySince = false;
  if (script?.passedSha && sprintHead && sprintHead !== script.passedSha) {
    const cmp = ghJson(["api", `repos/${repo.name}/compare/${script.passedSha}...${sprintHead}`], root);
    const files = (cmp.files || []).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
    reportsOnlySince = cmp.status === "ahead" && files.length > 0 && files.length < 300 && files.every((f) => f.startsWith(reportsPrefix(script.sprint)));
  }
  // Only the official run goes without --debug: a judged profile, no factor, no --debug asked (harness-rules.md).
  const debug = Boolean(wantDebug) || profile === "smoke" || Boolean(thresholdFactor) || model.profiles[profile]?.debug === true;
  const check = preflight({ profile, on, script, base, sprintHead, busyRuns, model, reportsOnlySince, debug });
  if (!check.go) return { status: "refused", profile, reasons: check.reasons };
  const ref = check.ref;
  const head = ref === script?.branch ? sprintHead : branchHead(repo.name, ref, root);
  const runId = newRunId(profile);
  const extra = [...(thresholdFactor ? ["--threshold-factor", String(thresholdFactor)] : []), ...(debug ? ["--debug"] : [])];
  const dispatched = vcRun(["loadtest-dispatch", "run", "--profile", profile, "--run-id", runId, "--ref", ref, "--sha", head, ...extra, "--json"], { cwd: root });
  if (dispatched.code !== 0) throw new Stop(`loadtest-dispatch refused or failed: ${(dispatched.stdout || dispatched.stderr).trim().split("\n").pop()}`, dispatched.code === 3 || dispatched.code === 64 ? 3 : 1);
  // Recorded at once: the run is in CI now, whatever happens to the listing below (resume finds it by run-name).
  updateState((s) => {
    s.runs[runId] = { runId, profile, repo: repo.name, sha: head, ref, debug, sprint: ref === script?.branch ? script.sprint : null, dispatchedAt: new Date().toISOString(), githubRunId: null, url: null, status: "dispatched" };
    if (s.chain && profile !== "smoke" && !debug) s.chain.run = { runId, status: "running", at: new Date().toISOString() };
    // The script update's own smokes are followed by smoke.mjs; `wait` / `register` without an id keep the operator's run.
    if (!scriptSmoke) s.lastRunId = runId;
  }, root);
  let found = null;
  for (let i = 0; i < 12 && !found; i++) {
    if (i) await new Promise((r) => setTimeout(r, 5000));
    try {
      found = findLaunch(listRuns(repo.name, root, 30), runId);
    } catch {
      found = null; // a listing failure is retried; the run is already recorded
    }
  }
  if (found) updateState((s) => Object.assign(s.runs[runId], { githubRunId: found.databaseId, url: found.url }), root);
  return { status: "dispatched", runId, profile, ref, sha: head, debug, githubRunId: found?.databaseId ?? null, url: found?.url ?? null };
}

async function start(flags) {
  const r = await launch({ profile: flags.profile || "sprint", on: flags.on || null, thresholdFactor: flags.thresholdFactor || null, debug: !!flags.debug });
  if (r.status === "refused") emit(r, 3);
  emit({ ...r, note: r.githubRunId ? "waiting: node run.mjs wait (polls every 5 min)" : "the launch is not listed yet — node run.mjs resume finds it by run-name" });
}

function current(flags, root) {
  const state = readState(root);
  const runId = flags.runId || state.chain?.run?.runId || state.lastRunId;
  let entry = runId && state.runs?.[runId];
  if (!entry && flags.runId) {
    // Not in this folder's state (another machine, a lost state file): find the launch by its run-name.
    const { repo } = readSettings(root);
    const launch = findLaunch(listRuns(repo.name, root, 100), flags.runId);
    if (launch) {
      entry = { runId: flags.runId, repo: repo.name, githubRunId: launch.databaseId, url: launch.url, sha: launch.headSha, ref: launch.headBranch, status: launch.status === "completed" ? "completed" : "dispatched", foundByName: true };
      updateState((s) => { s.runs[flags.runId] = entry; }, root);
    }
  }
  if (!entry) throw new Stop(runId ? `run ${runId} is neither in .vc-loadtest/state.json nor in the harness's recent runs` : "no run to continue — start one with /loadtest-run", 2);
  return { runId, entry };
}

/**
 * One look at a run: { status: "running" | "not-listed" | "completed" | "discarded", … }. Writes what it learns into
 * the state (the GitHub run id, completed, discarded).
 */
export function pollOnce(runId, root = outputRoot()) {
  const entry = readState(root).runs?.[runId];
  if (!entry) throw new Stop(`run ${runId} is not in .vc-loadtest/state.json`, 2);
  if (["completed", "registered", "aborted"].includes(entry.status)) return { status: "completed", runId, githubRunId: entry.githubRunId, conclusion: entry.conclusion ?? null };
  if (entry.status === "discarded") return { status: "discarded", runId };
  const repo = entry.repo || readSettings(root).repo.name;
  let id = entry.githubRunId;
  if (!id) {
    const found = findLaunch(listRuns(repo, root, 100), runId);
    if (!found) return { status: "not-listed", runId };
    id = found.databaseId;
    updateState((s) => Object.assign(s.runs[runId], { githubRunId: id, url: found.url }), root);
  }
  const v = ghJson(["run", "view", String(id), "-R", repo, "--json", "status,conclusion,headSha,url"], root);
  if (entry.sha && v.headSha && v.headSha !== entry.sha) {
    updateState((s) => {
      Object.assign(s.runs[runId], { status: "discarded" });
      if (s.chain?.run?.runId === runId) Object.assign(s.chain.run, { status: "failed", note: "discarded: head_sha differs from the dispatched sha" });
    }, root);
    return { status: "discarded", runId, reason: `the run's head_sha ${v.headSha} is not the checked ${entry.sha}` };
  }
  if (v.status !== "completed") return { status: "running", runId, githubRunId: id, githubStatus: v.status };
  updateState((s) => {
    Object.assign(s.runs[runId], { status: "completed", conclusion: v.conclusion, completedAt: new Date().toISOString() });
    if (s.chain?.run?.runId === runId) s.chain.run.note = "completed in CI — register next";
  }, root);
  return { status: "completed", runId, githubRunId: id, conclusion: v.conclusion };
}

async function wait(flags) {
  const root = outputRoot();
  const { runId } = current(flags, root);
  for (;;) {
    const r = pollOnce(runId, root);
    if (r.status === "discarded") emit(r, 3);
    if (r.status === "completed") emit({ ...r, next: "node run.mjs register" });
    if (flags.once) emit(r);
    await new Promise((res) => setTimeout(res, POLL_MS));
  }
}

/** The pauses between the tries of a download that may be transient (a TLS handshake timeout, a reset): 4 retries. */
export const DOWNLOAD_RETRY_S = Object.freeze([15, 30, 60, 60]);

/**
 * Download a run's artifact, retrying a failure that may be transient (the artifact exists, or its listing failed)
 * up to DOWNLOAD_RETRY_S.length times inside the same call. Returns { ok: true } | { ok: false, missing: true } (the
 * run really has no artifact); a failure that outlives the retries is a Stop. The runner and the sleep are injected.
 */
export async function downloadArtifact({ runId, githubRunId, repo, dir, run = (args) => vcRun(args, { cwd: outputRoot() }), sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)) }) {
  let last = "";
  for (let attempt = 0; ; attempt++) {
    const dl = run(["gh", "run", "download", String(githubRunId), "-R", repo, "-n", `loadtest-${runId}`, "-D", dir]);
    if (dl.code === 0) return { ok: true, tries: attempt + 1 };
    last = (dl.stderr || "").trim().split("\n").pop();
    // Only a run that really has no artifact is aborted; a transient failure is retried, never filed as a lost run.
    const v = run(["gh", "api", `repos/${repo}/actions/runs/${githubRunId}/artifacts`]);
    let names = null;
    try { names = v.code === 0 ? (JSON.parse(v.stdout || "{}").artifacts || []).filter((a) => !a.expired).map((a) => a.name) : null; } catch { names = null; }
    if (names !== null && !names.includes(`loadtest-${runId}`)) return { ok: false, missing: true, error: last };
    if (attempt >= DOWNLOAD_RETRY_S.length) throw new Stop(`downloading the artifact of ${runId} failed ${attempt + 1} times (${last}) — run node run.mjs register again`);
    await sleep(DOWNLOAD_RETRY_S[attempt]);
  }
}

/** Download the run folder and label it; aborted runs are recorded too. */
export async function registerRun(runId, entry, root = outputRoot(), { sleep } = {}) {
  const repo = entry.repo || readSettings(root).repo.name;
  const dir = join(harness.runs(root), runId);
  mkdirSync(dir, { recursive: true });
  const dl = await downloadArtifact({ runId, githubRunId: entry.githubRunId, repo, dir, run: (args) => vcRun(args, { cwd: root }), ...(sleep ? { sleep } : {}) });
  const log = vcRun(["gh", "run", "view", String(entry.githubRunId), "-R", repo, "--log"], { cwd: root });
  if (log.code === 0) writeFileSync(join(dir, "log.txt"), log.stdout);
  const errors = log.code === 0 ? errorLines(log.stdout) : null;
  let run = readJson(join(dir, "run.json"));
  if (!run) {
    // The job died before it could write run.json (a runner failure): an aborted run with what is known.
    run = { schemaVersion: RUN_SCHEMA, kind: "vc-loadtest-run", runId, status: "aborted", profile: entry.profile, github: { runId: String(entry.githubRunId), sha: entry.sha }, k6: {}, note: dl.ok ? "artifact without run.json" : `no artifact (${dl.error || "download failed"})` };
  }
  // The stand check before the run goes into the run folder: the report judges it (a NO-GO ⇒ INCONCLUSIVE).
  const stand = standForRun(readJson(join(harness.stateDir(root), "stand.json")), run, { runId, entry, runs: readState(root).runs });
  if (stand) writeJson(join(dir, "stand.json"), stand);
  const labelled = labelRun(run, entry, stand);
  writeJson(join(dir, "run.json"), labelled);
  const check = checkRunJson(labelled, entry);
  const status = labelled.status === "aborted" ? "aborted" : "registered";
  updateState((s) => {
    Object.assign(s.runs[runId], { status, registeredAt: new Date().toISOString(), k6Exit: labelled.k6?.exitCode ?? null, errorLines: errors ? errors.length : null });
    if (s.chain?.run?.runId === runId) Object.assign(s.chain.run, { status: status === "aborted" ? "failed" : "done", note: status === "aborted" ? "aborted — prepare the stand again before a retry" : "registered" });
  }, root);
  return { runId, dir, runStatus: labelled.status, k6Exit: labelled.k6?.exitCode ?? null, errorLines: errors ? errors.length : null, runJson: check, files: { summary: Boolean(readJson(join(dir, "summary.json"))), runJson: true } };
}

async function register(flags) {
  const root = outputRoot();
  const { runId, entry } = current(flags, root);
  if (!entry.githubRunId) throw new Stop(`run ${runId} has no GitHub run id yet — node run.mjs wait`, 2);
  const r = await registerRun(runId, entry, root);
  emit({ ...r, status: "registered", next: r.runStatus === "aborted" ? "the run was aborted: prepare the stand again before a retry; never gh run rerun" : `/loadtest-report ${runId}: the verdict and its page; the run folder is ${r.dir}` });
}

async function resume(flags) {
  const root = outputRoot();
  const { runId, entry } = current(flags, root);
  if (["registered", "aborted", "discarded"].includes(entry.status)) emit({ status: entry.status, runId, next: "nothing to resume" });
  if (entry.status === "completed") return register({ runId });
  return wait({ runId, once: flags.once });
}

const COMMANDS = { start, wait, register, resume };
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  cli(async () => {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest, { bool: ["once", "debug"] });
    if (!COMMANDS[cmd]) throw new Stop(`usage: run.mjs <${Object.keys(COMMANDS).join("|")}> …`, 3);
    await COMMANDS[cmd](flags);
  });
}
