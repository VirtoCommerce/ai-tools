#!/usr/bin/env node
// scripts/run.mjs — /loadtest-run: launch the harness in CI, wait, register the run (spec §3, §6, §7.1).
//
//   node run.mjs start --profile <sprint|smoke|…> [--threshold-factor f]  preflight + dispatch + find the launch
//                                                                        (factor: smoke only, 0<f<=1 — §11a item 3)
//   node run.mjs wait [--run-id <id>] [--once]                           poll every 5 min (or once) until it ends
//   node run.mjs register [--run-id <id>]                                download the artifact + log, label the run
//   node run.mjs resume                                                  continue the run in state.json, wherever it stopped
//   node run.mjs reconcile                                               register harness runs launched without Claude
//
// Run from the harness clone. Every token-holding call goes through `node "$VC_RUN"`: the launch through the pinned
// loadtest-dispatch tool, reading runs through the shared allowlist (`gh run list/view/download`). A running run
// cannot be cancelled from here (no `gh run cancel` in the bridge) — a person does that in GitHub.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sprintBranch } from "./lib/branch-rules.mjs";
import { Stop, cli, emit, harness, harnessBaseRef, loadModel, newRunId, outputRoot, parseFlags, readJson, readState, updateState, vcRun, writeJson } from "./lib/core.mjs";
import { History, lineKey } from "./lib/history.mjs";

export const POLL_MS = 5 * 60 * 1000; // §6: every 5 minutes, never `gh run watch`
const RUN_SCHEMA = 1;
const BUSY = new Set(["in_progress", "queued", "pending", "waiting", "requested"]);

/** The sprint branch the official run is dispatched on, and the sha its debug smoke passed at (debug-gate). Pure. */
export function sprintScript(state) {
  const sc = state.script || {};
  if (!sc.sprint) return null;
  return { sprint: sc.sprint, branch: sc.branch || sprintBranch(sc.sprint), phase: sc.phase || null, passedSha: sc.passedSha || null };
}

/** When the last run touched the stand: registered or reported runs, aborted ones included (§6.1 constraints). Pure. */
export function lastRunEnd(state, historyEnds = []) {
  const fromState = Object.values(state.runs || {}).filter((r) => r.profile !== "smoke").flatMap((r) => [r.completedAt, r.registeredAt]).filter(Boolean);
  return [...historyEnds, ...fromState].sort().pop() || null;
}

/** The harness repository (owner/name) from the clone's origin — for reading runs; the launch is pinned in the tool. */
export function harnessRepo(root = outputRoot()) {
  const r = spawnSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" });
  const m = /github\.com[/:]([^/]+\/[^/.]+?)(?:\.git)?\s*$/.exec(r.stdout || "");
  if (!m) throw new Stop(`cannot tell the harness repository from ${root}'s origin remote — run from the vc-loadtests clone`, 2);
  return m[1];
}

function ghJson(args, root) {
  const r = vcRun(["gh", ...args], { cwd: root });
  if (r.code !== 0) throw new Stop(`gh ${args.slice(0, 2).join(" ")} failed: ${r.stderr.trim().split("\n").pop()}`);
  return JSON.parse(r.stdout || "null");
}

/** The runs of the harness, newest first, with the fields the chain needs. */
export function listRuns(repo, root, limit = 100) {
  return ghJson(["run", "list", "-R", repo, "--limit", String(limit), "--json", "databaseId,displayTitle,status,conclusion,headSha,headBranch,createdAt,workflowName,url"], root);
}

/** The launch of a run id, found by its run-name (`gh workflow run` returns no id, §6). */
export function findLaunch(runs, runId, prefix = "loadtest") {
  return runs.find((r) => r.displayTitle === `${prefix} ${runId}`) || null;
}

/**
 * run.json as the report may judge it (§2.4, §6.2, §11a item 8). Returns the problems: an unknown schemaVersion is
 * refused outright; missing engine fields are caveats the report shows.
 */
export function checkRunJson(run) {
  if (!run || run.kind !== "vc-loadtest-run") return { ok: false, refused: "not a vc-loadtest run.json" };
  if (run.schemaVersion !== RUN_SCHEMA) return { ok: false, refused: `run.json schemaVersion ${run.schemaVersion} is not one this plugin knows (${RUN_SCHEMA}) — update vc-loadtest` };
  const missing = [];
  if (!run.k6?.version) missing.push("k6.version");
  if (!run.k6?.imageSha256) missing.push("k6.imageSha256");
  if (!run.k6?.httpProtocols || !Object.keys(run.k6.httpProtocols).length) missing.push("k6.httpProtocols");
  // Item 8 needs the golden snapshot's reset id: "unknown" (no /loadtest-stand before the run) is a caveat too.
  if (!run.resetId || run.resetId === "unknown") missing.push("resetId");
  if (!run.profile || !run.profileVersion || !run.modelVersion) missing.push("comparison key (profile / profileVersion / modelVersion)");
  return { ok: missing.length === 0, missing };
}

/** The run.json the history keeps: the harness's, plus the stand label the plugin knows (§6.1, §7.1). */
export function labelRun(run, stand) {
  const good = stand && stand.kind === "vc-loadtest-stand" && stand.decision === "GO";
  return {
    ...run,
    resetId: good ? stand.resetId : "unknown",
    stand: stand ? { decision: stand.decision, checkedAt: stand.checkedAt, resetId: stand.resetId ?? null } : null,
    // A run with a threshold factor (a smoke made to fail on purpose) is never official and never clean.
    official: run.profile !== "smoke" && (run.k6?.thresholdFactor ?? 1) === 1,
  };
}

/**
 * The preflight of an official run (not a smoke): the stand was prepared (GO) since the last run ended — the second
 * run must not start on data the first one changed (§6.1 constraints) — and the sprint branch passed its debug smoke
 * at the sha it is still at (§3a: the run measures exactly the script that walked the journey). Pure over its inputs.
 */
export function preflight({ profile, stand, lastRunEndedAt, script, branchHead, busyRuns, model }) {
  const reasons = [];
  // k6 would refuse a judged profile with null thresholds only after the dispatch — an aborted run that costs the
  // chain its one retry and a stand preparation. Refuse here first (the GOLDEN RULE: never a guessed number).
  const t = model?.thresholds?.[profile];
  if (profile !== "smoke" && model && (!t || JSON.stringify(t, (k, v) => (k.startsWith("_") ? undefined : v)).includes("null") || t.overall?.p95Ms == null)) {
    reasons.push(`model.json thresholds.${profile} are not derived yet — derive-thresholds.mjs, then the owner approves them in a harness PR`);
  }
  if (busyRuns.length) reasons.push(`the stand is busy: harness run ${busyRuns.map((r) => `${r.databaseId} (${r.status})`).join(", ")} — one run at a time (§5.1)`);
  if (profile !== "smoke") {
    if (!stand) reasons.push("no /loadtest-stand result — prepare the stand first (/loadtest-stand)");
    else if (stand.decision !== "GO") reasons.push(`the stand check said ${stand.decision}: ${(stand.reasons || []).map((r) => r.message).join("; ")}`);
    else if (lastRunEndedAt && !(String(stand.checkedAt) > String(lastRunEndedAt))) reasons.push(`the stand was checked at ${stand.checkedAt}, before the last run ended (${lastRunEndedAt}) — run /loadtest-stand again`);
    if (!script) reasons.push("no sprint branch — the official run starts from /loadtest (chain begin --sprint NN-NN) and its debug smoke");
    else if (script.phase !== "passed" || !script.passedSha) reasons.push(`${script.branch} has not passed its debug smoke (phase ${script.phase || "none"}) — /loadtest-script gate first (§3a)`);
    else if (branchHead && branchHead !== script.passedSha) reasons.push(`${script.branch} is at ${branchHead}, not at ${script.passedSha} where its debug smoke passed — a new commit needs a new debug smoke (§3a)`);
  }
  return { go: reasons.length === 0, reasons };
}

async function start(flags) {
  const root = outputRoot();
  const repo = harnessRepo(root);
  const { resolveProfile, model } = await loadModel(root);
  const profile = resolveProfile(flags.profile || "sprint");
  const state = readState(root);
  const runs = listRuns(repo, root, 50);
  const busyRuns = runs.filter((r) => BUSY.has(r.status) && /^loadtest /.test(r.displayTitle));
  const stand = readJson(join(harness.stateDir(root), "stand.json"));
  const history = new History({ root });
  const lastRunEndedAt = profile === "smoke" ? null : lastRunEnd(state, history.lines().flatMap((l) => history.runs(l)).filter((r) => r.run.profile !== "smoke").map((r) => r.run.endedAt).filter(Boolean));
  // An official run is dispatched on the sprint branch at the sha its debug smoke passed; a smoke on the base.
  const script = sprintScript(state);
  const official = profile !== "smoke";
  const ref = official && script ? script.branch : harnessBaseRef(root);
  const head = ghJson(["api", `repos/${repo}/commits/${encodeURIComponent(ref).replace(/%2F/g, "/")}`], root).sha;
  const check = preflight({ profile, stand, lastRunEndedAt, script, branchHead: head, busyRuns, model });
  if (!check.go) emit({ status: "refused", profile, reasons: check.reasons }, 3);
  if (flags.thresholdFactor && profile !== "smoke") emit({ status: "refused", profile, reasons: ["--threshold-factor is for a smoke only (§11a item 3)"] }, 3);
  const runId = newRunId(profile);
  const extra = flags.thresholdFactor ? ["--threshold-factor", String(flags.thresholdFactor)] : [];
  const dispatched = vcRun(["loadtest-dispatch", "run", "--profile", profile, "--run-id", runId, "--ref", official && script ? script.branch : "main", "--sha", head, ...extra, "--json"], { cwd: root });
  if (dispatched.code !== 0) throw new Stop(`loadtest-dispatch refused or failed: ${(dispatched.stdout || dispatched.stderr).trim().split("\n").pop()}`, dispatched.code === 3 || dispatched.code === 64 ? 3 : 1);
  // Recorded at once: the run is in CI now, whatever happens to the listing below (resume finds it by run-name).
  updateState((s) => {
    s.runs[runId] = { runId, profile, repo, sha: head, ref, sprint: script ? script.sprint : null, dispatchedAt: new Date().toISOString(), githubRunId: null, url: null, status: "dispatched", stand };
    // The retry of an aborted run of this chain: the report amends the aborted attempt's comment (§7.2), noting it in one line.
    if (s.chain?.retryOf && s.chain.retryOf !== runId) { s.runs[runId].retryOf = s.chain.retryOf; delete s.chain.retryOf; }
    if (s.chain) s.chain.run = { runId, status: "running", at: new Date().toISOString() };
    s.lastRunId = runId;
  }, root);
  // The launch appears in the list a few seconds after the dispatch.
  let launch = null;
  for (let i = 0; i < 12 && !launch; i++) {
    if (i) await new Promise((r) => setTimeout(r, 5000));
    try {
      launch = findLaunch(listRuns(repo, root, 30), runId);
    } catch {
      launch = null; // a listing failure is retried; the run is already recorded
    }
  }
  if (launch) updateState((s) => Object.assign(s.runs[runId], { githubRunId: launch.databaseId, url: launch.url }), root);
  emit({ status: "dispatched", runId, profile, githubRunId: launch?.databaseId ?? null, url: launch?.url ?? null, note: launch ? "waiting: node run.mjs wait (polls every 5 min)" : "the launch is not listed yet — node run.mjs resume finds it by run-name" });
}

function current(flags, root) {
  const state = readState(root);
  const runId = flags.runId || state.chain?.run?.runId || state.lastRunId;
  let entry = runId && state.runs[runId];
  if (!entry && flags.runId) {
    // Not in this folder's state (another machine, a lost state file): find the launch by its run-name (§6).
    const repo = harnessRepo(root);
    const launch = findLaunch(listRuns(repo, root, 100), flags.runId);
    if (launch) {
      entry = { runId: flags.runId, repo, githubRunId: launch.databaseId, url: launch.url, sha: launch.headSha, status: launch.status === "completed" ? "completed" : "dispatched", stand: null, foundByName: true };
      updateState((s) => { s.runs[flags.runId] = entry; }, root);
    }
  }
  if (!entry) throw new Stop(runId ? `run ${runId} is neither in .vc-loadtest/state.json nor in the harness's recent runs` : "no run to continue — start one with /loadtest-run", 2);
  return { state, runId, entry };
}

async function wait(flags) {
  const root = outputRoot();
  const { runId, entry } = current(flags, root);
  const repo = entry.repo || harnessRepo(root);
  for (;;) {
    let id = readState(root).runs[runId]?.githubRunId || entry.githubRunId; // found on an earlier poll ⇒ not listed again
    if (!id) {
      const launch = findLaunch(listRuns(repo, root, 100), runId);
      if (launch) {
        id = launch.databaseId;
        updateState((s) => Object.assign(s.runs[runId], { githubRunId: id, url: launch.url }), root);
      }
    }
    if (id) {
      const v = ghJson(["run", "view", String(id), "-R", repo, "--json", "status,conclusion,headSha,url"], root);
      if (entry.sha && v.headSha && v.headSha !== entry.sha) {
        updateState((s) => {
          Object.assign(s.runs[runId], { status: "discarded" });
          if (s.chain?.run?.runId === runId) Object.assign(s.chain.run, { status: "failed", note: "discarded: head_sha differs from the dispatched sha" });
        }, root);
        emit({ status: "discarded", runId, reason: `the run's head_sha ${v.headSha} is not the checked ${entry.sha} (§3)` }, 3);
      }
      if (v.status === "completed") {
        updateState((s) => {
          Object.assign(s.runs[runId], { status: "completed", conclusion: v.conclusion, completedAt: new Date().toISOString() });
          if (s.chain?.run?.runId === runId) s.chain.run.note = "completed in CI — register next";
        }, root);
        emit({ status: "completed", runId, githubRunId: id, conclusion: v.conclusion, next: "node run.mjs register" });
      }
      if (flags.once) emit({ status: "running", runId, githubRunId: id, githubStatus: v.status });
    } else if (flags.once) emit({ status: "not-listed", runId });
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** Download the run folder and label it; aborted runs are recorded too (§6: "aborted", retry only via /loadtest-stand). */
export async function registerRun(runId, entry, root = outputRoot()) {
  const repo = entry.repo || harnessRepo(root);
  const dir = join(harness.runs(root), runId);
  mkdirSync(dir, { recursive: true });
  const dl = vcRun(["gh", "run", "download", String(entry.githubRunId), "-R", repo, "-n", `loadtest-${runId}`, "-D", dir], { cwd: root });
  if (dl.code !== 0) {
    // Only a run that really has no artifact is aborted; a transient failure is retried, never filed as a lost run.
    const v = vcRun(["gh", "api", `repos/${repo}/actions/runs/${entry.githubRunId}/artifacts`], { cwd: root });
    const names = v.code === 0 ? (JSON.parse(v.stdout || "{}").artifacts || []).filter((a) => !a.expired).map((a) => a.name) : null;
    if (names === null || names.includes(`loadtest-${runId}`)) throw new Stop(`downloading the artifact of ${runId} failed and may be transient — run node run.mjs register again (${dl.stderr.trim().split("\n").pop()})`);
  }
  const log = vcRun(["gh", "run", "view", String(entry.githubRunId), "-R", repo, "--log"], { cwd: root });
  if (log.code === 0) writeFileSync(join(dir, "log.txt"), log.stdout);
  let run = readJson(join(dir, "run.json"));
  if (!run) {
    // The job died before it could write run.json (a runner failure): an aborted run with what is known.
    run = { schemaVersion: RUN_SCHEMA, kind: "vc-loadtest-run", runId, status: "aborted", profile: entry.profile, github: { runId: String(entry.githubRunId), sha: entry.sha }, k6: {}, note: `no artifact (${dl.stderr.trim().split("\n").pop() || "download failed"})` };
  }
  const labelled = labelRun(run, entry.stand);
  writeJson(join(dir, "run.json"), labelled);
  if (entry.stand) writeJson(join(dir, "stand.json"), entry.stand);
  const check = checkRunJson(labelled);
  updateState((s) => {
    Object.assign(s.runs[runId], { status: labelled.status === "aborted" ? "aborted" : "registered", registeredAt: new Date().toISOString(), line: lineKey(labelled) });
    if (s.chain?.run?.runId === runId) Object.assign(s.chain.run, { status: labelled.status === "aborted" ? "failed" : "done", note: labelled.status === "aborted" ? "aborted — retry only through a new /loadtest-stand (§6)" : "registered" });
  }, root);
  return { runId, dir, status: labelled.status, line: lineKey(labelled), runJson: check };
}

async function register(flags) {
  const root = outputRoot();
  const { runId, entry } = current(flags, root);
  if (!entry.githubRunId) throw new Stop(`run ${runId} has no GitHub run id yet — node run.mjs wait`, 2);
  const r = await registerRun(runId, entry, root);
  // The run's own status (complete / aborted) is runStatus; status is this step's outcome.
  emit({ ...r, status: "registered", runStatus: r.status, next: r.status === "aborted" ? "the run was aborted: retry only through a new /loadtest-stand, at most once per chain without asking (§6)" : `/loadtest-report ${runId}` });
}

async function resume(flags) {
  const root = outputRoot();
  const { runId, entry } = current(flags, root);
  if (["registered", "aborted", "reported", "discarded"].includes(entry.status)) emit({ status: entry.status, runId, next: entry.status === "registered" ? `/loadtest-report ${runId}` : "nothing to resume" });
  if (entry.status === "completed") return register({ runId });
  return wait({ runId, once: flags.once });
}

/** Harness runs launched without Claude (`loadtest gh-<id>`) or never registered: download and file them (§7.1). */
async function reconcile(flags = {}) {
  const root = outputRoot();
  const repo = harnessRepo(root);
  const state = readState(root);
  const history = new History({ root });
  // Only the CURRENT sprint branch's runs: the history is that branch's reports/<NN-NN>/ (one run per sprint), and the
  // script check's smokes (state.script.scriptSmoke, the debug attempts) share the run-name prefix but never enter it.
  const here = history.branch();
  if (!here.sprint) throw new Stop("reconcile runs on the sprint branch: the history is reports/<NN-NN>/ of the sprint the run belongs to", 3);
  const scriptSmokes = new Set([state.script?.scriptSmoke?.runId, ...(state.script?.attempts || []).map((a) => a.runId)].filter(Boolean));
  const done = listRuns(repo, root, 100).filter((r) => r.status === "completed" && /^loadtest /.test(r.displayTitle) && r.headBranch === here.branch && !scriptSmokes.has(r.displayTitle.slice("loadtest ".length)));
  const added = [];
  for (const r of done) {
    const runId = r.displayTitle.slice("loadtest ".length);
    if (state.runs[runId]?.registeredAt || history.find(runId)) continue;
    // --dry-run (a /loadtest-report --dry-run): name what would be added; nothing registered, written or pushed.
    if (flags.dryRun) { added.push(runId); continue; }
    // A run Claude dispatched keeps what it knew (the stand at the launch, the dispatched sha); only the gaps are filled.
    updateState((s) => { s.runs[runId] = { runId, repo, githubRunId: r.databaseId, sha: r.headSha, stand: null, ...(s.runs[runId] || {}), status: "completed", reconciled: true }; }, root);
    const reg = await registerRun(runId, readState(root).runs[runId], root);
    const folder = readJson(join(reg.dir, "run.json"));
    if (folder) history.write(folder, { "run.json": folder, "summary.json": readJson(join(reg.dir, "summary.json")), "stand.json": readJson(join(reg.dir, "stand.json")) }, { sprint: here.sprint });
    added.push(runId);
  }
  if (flags.dryRun) return emit({ status: "dry-run", wouldAdd: added, pushed: false });
  // Also pushes a commit an earlier push left behind.
  // No push here: /loadtest-report writes the folder whole (verdict, report) and pushes it in one commit.
  const pushed = { committed: false, pushed: false, note: `/loadtest-report ${added.at(-1) || "<runId>"} judges and pushes reports/${here.sprint}/` };
  emit({ status: "reconciled", added, pushed });
}

const COMMANDS = { start, wait, register, resume, reconcile };
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  cli(async () => {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest, { bool: ["once", "dry-run"] });
    if (!COMMANDS[cmd]) throw new Stop(`usage: run.mjs <${Object.keys(COMMANDS).join("|")}> …`, 3);
    await COMMANDS[cmd](flags);
  });
}
