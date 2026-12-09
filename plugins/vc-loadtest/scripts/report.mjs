#!/usr/bin/env node
// scripts/report.mjs — /loadtest-report (spec §7.1, §7.2, §7.4, §7.4a).
//
//   node "$pluginRoot/scripts/report.mjs" [--run-id] <id> [--issue KEY] [--sprint NN-NN] [--dry-run | --no-publish]
//   node "$pluginRoot/scripts/report.mjs" --blocked --sprint NN-NN [--issue KEY] [--no-publish]   a sprint with no run
//   node "$pluginRoot/scripts/report.mjs" --pin <runId>                 on main only: reports/pins.json, a person's PR
//   --no-publish: judge and write the run into the history, but post nothing to Jira (a smoke, e.g. the §11a item 3 proof)
//
// Run from the harness clone, on the sprint branch. Reads test-results/<runId>/ (run.json, summary.json, stand.json,
// log.txt), computes the error signatures (lib/signatures.mjs) and the verdict against the run's history line
// (lib/history.mjs, lib/verdict.mjs), builds report.md and report.html from the folder (lib/report-html.mjs, §7.4)
// and writes the sprint's folder reports/<NN-NN>/ (run, summary, stand, signatures, verdict with runId and headSha,
// report.md, report.html; decisions.json and reports/epochs.json are already there) — one commit, then the push of
// the sprint branch through the bridge. The harness's loadtest-gate merges it when the verdict is PASS / DEGRADED /
// FAIL; INCONCLUSIVE stays unmerged (§3a). Without --dry-run / --no-publish it publishes through the bridge
// (`node "$VC_RUN" loadtest-publish …`): finds the sprint task by its title unless --issue, amends the run's ONE
// comment (its body = report.md; its id kept in .vc-loadtest/state.json runs[runId].commentId), attaches report.html
// and the k6 dashboard once. A sprint the cycle could not find exactly one task for is not an error: the report says so.
// Prints one JSON report; a DEGRADED / FAIL verdict with vc-perf installed adds one hand-off line for /perf-loop —
// suggested, never run.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, cli, emit, harness, loadModel, outputRoot, parseFlags, readJson, readLoadtestProfile, readState, updateState, vcRunJson, writeJson } from "./lib/core.mjs";
import { History, LEGACY_LINE, lineKey, sprintOfRun } from "./lib/history.mjs";
import { SPRINT_RE } from "./lib/branch-rules.mjs";
import { readEpochs } from "./lib/epochs.mjs";
import { readFolderFiles, renderReport } from "./lib/report-html.mjs";
import { commitAndPush as pushSprint, defaultFixDeps } from "./script-check/fix.mjs";
import { runMarker } from "./lib/jira.mjs";
import { loadClassTable, signaturesFromLog } from "./lib/signatures.mjs";
import { extractAny } from "./lib/summary.mjs";
import { judge } from "./lib/verdict.mjs";

const TREND_RUNS = 5;
// The trend's sanity column (spec §7.6): GetMenu, the lightest operation, sits at ~20 or ~100 ms from run to run and
// every operation shifts with it — a run-wide offset (most likely the generator's location), not a product change.
const SANITY_OP = "GetMenu";

/** The files of one run folder, as they are. */
export function readRunFolder(dir) {
  const run = readJson(join(dir, "run.json"));
  if (!run) throw new Stop(`${dir}/run.json is missing — download the run first (/loadtest-run --resume)`, 2);
  return {
    run,
    rawSummary: readJson(join(dir, "summary.json")),
    stand: readJson(join(dir, "stand.json")),
    log: existsSync(join(dir, "log.txt")) ? readFileSync(join(dir, "log.txt"), "utf8") : null,
    hasReport: existsSync(join(dir, "report.html")),
  };
}

function judgedSummary(raw, opts) {
  if (!raw) return { summary: null, error: null };
  try {
    return { summary: extractAny(raw, opts), error: null };
  } catch (e) {
    return { summary: null, error: e };
  }
}

/** A history folder → the entry shape verdict.mjs takes. */
const toEntry = (f) => ({ run: f.run, summary: judgedSummary(f.summary).summary, signatures: f.signatures, stand: f.stand, verdict: f.verdict });

/**
 * Everything a report is, computed, nothing published or committed. `history` must already be synced.
 * `model` — model.json; `durationMs` — the harness's duration parser (lib/model.js), for RPS; optional.
 */
export function buildReport({ root = outputRoot(), runId, model, history, durationMs = null, table = loadClassTable(), state = { runs: {} } }) {
  const dir = join(harness.runs(root), runId);
  const f = readRunFolder(dir);
  const run = { ...f.run, resetId: f.run.resetId ?? f.stand?.resetId ?? "unknown" };
  if (f.stand && !run.stand) run.stand = { decision: f.stand.decision, checkedAt: f.stand.checkedAt };
  const profile = model?.profiles?.[run.profile];
  const plateauMs = profile?.plateau && durationMs ? durationMs(profile.plateau) : null;
  const { summary, error } = judgedSummary(f.rawSummary, { plateauMs });
  const signatures = f.log === null ? null : signaturesFromLog(f.log, table);
  const line = lineKey(run);
  // Only runs that started before this one: re-publishing an older run must not compare it with its successors.
  const before = (e) => !run.startedAt || !e.run.startedAt || String(e.run.startedAt) < String(run.startedAt);
  const entries = history.runs(line).filter((e) => e.run.runId !== runId && before(e)).map(toEntry);
  const legacy = run.profile === (model?.sprint ?? "sprint-closed") ? history.runs(LEGACY_LINE).filter(before).map(toEntry).at(-1) || null : null;
  const verdict = judge({
    run: { ...run, line },
    summary,
    summaryError: error,
    signatures,
    stand: f.stand,
    thresholds: model?.thresholds?.[run.profile],
    params: model?.verdict,
    history: entries,
    pinnedRunId: history.pinned(line),
    legacyReference: legacy,
  });
  // The harness's gate checks that verdict.json judges THIS run at THIS sha (D-022); the page reads the params.
  Object.assign(verdict, { runId: run.runId, headSha: run.github?.sha ?? null, params: model?.verdict ?? null, plateauMs });
  const sprint = sprintOfRun(run) || state.script?.sprint || state.chain?.sprint || null;
  const prev = state.runs?.[runId] || {};
  const detail = renderComment({ run, line, summary, signatures, verdict, entries, stand: f.stand, retryOf: prev.retryOf || null, hasReport: f.hasReport });
  const r = { dir, run, line, sprint, retryOf: prev.retryOf || null, rawSummary: f.rawSummary, summary, signatures, stand: f.stand, verdict, detail, hasReport: f.hasReport };
  Object.assign(r, pagesFor(r, history, root));
  return r;
}

/** report.md / report.html of a sprint: the folder as it will be written, plus the earlier sprints and epochs. */
export function pagesFor(r, history, root = outputRoot()) {
  if (!r.sprint) return { md: null, html: null, comment: r.detail };
  const lt = harness.loadTests(root);
  const own = readFolderFiles(join(lt, "reports", r.sprint));
  const folder = { ...own, run: r.run, summary: r.rawSummary, stand: r.stand, verdict: r.verdict, signatures: r.signatures };
  const earlier = history.folders().filter((d) => SPRINT_RE.test(d.split(/[\\/]/).pop()) && d.split(/[\\/]/).pop() < r.sprint).sort().map((d) => ({ sprint: d.split(/[\\/]/).pop(), ...readFolderFiles(d) }));
  const { html, md } = renderReport({ sprint: r.sprint, folder, epochs: readEpochs(lt), earlier });
  const comment = `${md}
${r.retryOf ? `Attempt ${r.retryOf} was interrupted (infrastructure); this run replaces it.\n\n` : ""}${runMarker(r.run.runId)} · line ${r.line}
`;
  return { md, html, comment };
}

/** Write the report's own files into the run folder. */
export function writeRunFiles(r) {
  if (r.signatures) writeJson(join(r.dir, "signatures.json"), r.signatures);
  writeJson(join(r.dir, "verdict.json"), r.verdict);
  writeFileSync(join(r.dir, "comment.md"), r.comment);
  if (r.html) writeFileSync(join(r.dir, "report-page.html"), r.html);
}

/** Put the run folder into reports/<NN-NN>/ and push the sprint branch — one commit (§7.1, §7.2). */
export function recordRun(history, r) {
  history.write(r.run, { "run.json": r.run, "summary.json": r.rawSummary, "stand.json": r.stand, "signatures.json": r.signatures, "verdict.json": r.verdict, "report.md": r.md, "report.html": r.html }, { sprint: r.sprint });
  return history.commitAndPush(`loadtest ${r.sprint}: ${r.run.runId} ${r.verdict.verdict} (${r.line})`, { sprint: r.sprint });
}

/** A blocked sprint (no run): report.md / report.html from decisions.json alone, committed and pushed (§3a). */
export function blockedReport({ root = outputRoot(), sprint, history }) {
  const lt = harness.loadTests(root);
  const own = readFolderFiles(join(lt, "reports", sprint));
  if (!own.decisions) throw new Stop(`reports/${sprint}/decisions.json is missing — the triage writes it (script-check.mjs triage)`, 2);
  const { html, md } = renderReport({ sprint, folder: own, epochs: readEpochs(lt), earlier: [] });
  history.write({ runId: `blocked-${sprint}`, sprint }, { "report.md": md, "report.html": html }, { sprint });
  return { md, html, outcome: own.decisions.outcome, history: history.commitAndPush(`loadtest ${sprint}: ${own.decisions.outcome} — no run`, { sprint }) };
}

// ── the comment (§7.4) ──

const ms = (v) => (typeof v === "number" && Number.isFinite(v) ? `${Math.round(v).toLocaleString("en-US")}` : "—");
const pctTxt = (v) => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v} %` : "—");
const rate = (v) => (typeof v === "number" && Number.isFinite(v) ? `${(v * 100).toFixed(2)} %` : "—");
const cell = (s) => String(s ?? "—").replace(/\|/g, "/").replace(/\n/g, " ");

export function renderComment({ run, line, summary, signatures, verdict, entries, stand, retryOf, hasReport }) {
  const v = verdict;
  const L = [];
  const phase = summary?.wholeRun ? "whole run, legacy ES percentiles" : "plateau";
  const compared = v.comparedWith.baseline
    ? `compared with ${v.comparedWith.historyRuns} run(s) of this line — baseline ${v.comparedWith.baseline}${v.comparedWith.pinned ? " (pinned)" : ""}${v.comparedWith.recentClean.length ? `, median of the last 3 clean runs` : ", fewer than 3 clean runs: the baseline only"}`
    : "nothing to compare with, this is a new baseline";
  L.push(`## Load test: ${cell(run.profile)} · ${cell(run.platform?.version ?? "build unknown")}`);
  L.push("");
  L.push(`**${v.verdict}** — ${v.reasons.filter((r) => r.code !== "NEW_BASELINE").map((r) => r.message).join("; ") || "see below"}`);
  L.push("");
  L.push(`**Profile: ${cell(run.profile)} · ${compared}**${v.official ? "" : " · not an official run"}${v.clean ? " · clean run" : ""}`);
  if (retryOf) L.push("", `Attempt ${retryOf} was interrupted (infrastructure); this run replaces it — ${runMarker(retryOf)}`);
  L.push("", "### 1. Conditions", "");
  L.push("| Build | Reset id | Profile (version) | Settings version | Generator | k6 | Window (UTC) |", "|---|---|---|---|---|---|---|");
  L.push(`| ${cell(run.platform?.version)} | ${cell(run.resetId)} | ${cell(run.profile)} (${cell(run.profileVersion)}) | ${cell(run.modelVersion)} | ${cell(run.generator?.location)}${run.generator?.runner ? ` / ${cell(run.generator.runner)}` : ""} | ${cell(run.k6?.version)} exit ${cell(run.k6?.exitCode)} | ${cell(run.startedAt)} – ${cell(run.endedAt)} |`);
  L.push("", `Stand check: ${stand ? `${stand.decision}${stand.reasons?.length ? ` (${stand.reasons.map((r) => r.code).join(", ")})` : ""}` : "none"} · Harness ${cell(run.github?.sha?.slice(0, 8))} on ${cell(run.github?.ref)} · Pods, restarts, CPU (App Insights): not in the MVP.`);
  L.push("", `### 2. Thresholds (SLO), ${phase}`, "");
  if (v.thresholds.length) {
    L.push("| Threshold | Limit | Observed | Met |", "|---|---|---|---|");
    for (const t of v.thresholds) {
      const isRate = t.key.startsWith("error rate");
      const obs = isRate ? rate(t.observed) : t.observed === null ? "—" : `${ms(t.observed)} ms`;
      const adj = t.adjustedObserved !== undefined ? ` (${rate(t.adjustedObserved)} without environment-data/infrastructure)` : "";
      L.push(`| ${cell(t.key)} | ${isRate ? rate(t.limit) : `${ms(t.limit)} ms`} | ${obs}${adj} | ${t.met === null ? cell(t.note || "not judged") : t.met ? "yes" : t.adjustedMet ? "no — environment only" : "**no**"} |`);
    }
  } else L.push(v.judged ? "Thresholds not derived (model.json) — nothing judged." : "This profile has no thresholds: performance is not judged.");
  L.push("", `### 3. Operations (${phase})`, "");
  L.push("| Operation | Samples | p50 | p95 | p99 | RPS | Errors | Δ baseline | Δ median 3 clean | Note |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const o of v.operations) {
    const note = [o.degraded ? "**DEGRADED**" : "", o.fewSamples ? "few measurements" : ""].filter(Boolean).join(", ") || (o.degradedJudged ? "within the minimum effect" : "not judged");
    L.push(`| \`${cell(o.op)}\` | ${ms(o.samples)} | ${ms(o.p50)} | ${ms(o.p95)} | ${ms(o.p99)} | ${o.rps ?? "—"} | ${rate(o.errorRate)} | ${pctTxt(o.deltaBaselinePct)} | ${pctTxt(o.deltaMedianPct)} | ${note} |`);
  }
  L.push("", `Orders completed (${phase}): ${ms(v.orders.completed)}${v.orders.baseline !== null ? ` (baseline ${ms(v.orders.baseline)}, ${v.orders.pct} %)` : ""}.`);
  if (v.reference?.operations?.length) {
    L.push("", `Reference — the last legacy run ${cell(v.reference.runId)} (**${v.reference.note}**: whole-run ES percentiles, no versions; never affects the verdict):`);
    L.push("", v.reference.operations.slice(0, 8).map((r) => `\`${cell(r.op)}\` ${ms(r.p95)} vs ${ms(r.legacyP95)} ms (${pctTxt(r.deltaPct)})`).join(" · "));
  }
  L.push("", "### 4. Why (DEGRADED / FAIL operations)", "", "Dependency breakdown, exceptions and Profiler against the baseline run come from App Insights — not in the MVP (§7.3).");
  L.push("", "### 5. Errors by signature", "");
  if (!signatures) L.push("No job log: error texts and classes are unknown for this run.");
  else if (!signatures.signatures.length) L.push("No errors.");
  else {
    L.push("| Signature | Class | Count | Statuses |", "|---|---|---|---|");
    for (const s of signatures.signatures.slice(0, 25)) {
      const cls = `${s.class}${s.known ? " (known)" : ""}${s.classDetermined ? "" : " (class not determined)"}`;
      L.push(`| ${cell(s.signature)} | ${cls} | ${s.count} | ${Object.entries(s.statuses).map(([k, n]) => `${k}: ${n}`).join(", ")} |`);
    }
    if (signatures.signatures.length > 25) L.push("", `…and ${signatures.signatures.length - 25} more in signatures.json.`);
    L.push("", `By class: ${Object.entries(signatures.byClass).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  }
  L.push("", `### 6. Trend — the last ${TREND_RUNS} runs of this line`, "");
  const trend = [...entries.slice(-TREND_RUNS), { run, summary, verdict: v }];
  L.push(`| Run | Build | Verdict | Orders | ${SANITY_OP} p50 | p95 overall |`, "|---|---|---|---|---|---|");
  for (const e of trend) {
    L.push(`| ${cell(e.run.runId)} | ${cell(e.run.platform?.version)} | ${cell(e.verdict?.verdict)} | ${ms(e.summary?.orders?.completed)} | ${ms(e.summary?.operations?.[SANITY_OP]?.p50)} | ${ms(e.summary?.overall?.p95)} |`);
  }
  L.push("", "The chart and the noise band are Post-MVP (VCST-6069); the dashboards stay in Grafana.");
  L.push("", "### 7. Caveats", "");
  for (const c of v.caveats) L.push(`- ${c}`);
  if (!v.caveats.length) L.push("- none");
  if (!v.clean) L.push(`- not a clean run: ${v.cleanReasons.join("; ")}`);
  if (hasReport) L.push("- the k6 dashboard is attached as report.html");
  L.push("", `${runMarker(run.runId)} · line ${line}`);
  return `${L.join("\n")}\n`;
}

// ── publishing (through the bridge) ──

function findIssue({ profile, loadtest, flags, state }) {
  const project = loadtest.jiraProject || loadtest.project || profile.tracker?.projectKey || profile.tracker?.project;
  const sprint = flags.sprint || state.script?.sprint || state.chain?.sprint;
  if (!project) throw new Stop("no Jira project in the profile's loadtest block — give --issue KEY or re-run /loadtest-init", 2);
  if (!sprint) throw new Stop("no sprint known — give --issue KEY or --sprint NN-NN", 3);
  const found = vcRunJson(["loadtest-publish", "find-issue", "--project", project, "--sprint", sprint]);
  if (found?.count !== 1) {
    throw new Stop(`expected exactly one "${found?.title}" task in the open sprint, found ${found?.count ?? 0}${found?.issues?.length ? ` (${found.issues.map((i) => i.key).join(", ")})` : ""} — ask a person, then give --issue KEY`, 3);
  }
  return found.issues[0].key;
}

/** One comment per run: amend it on every republish and on a retry after an infrastructure failure. */
export function publish(r, { key, state, root = outputRoot() }) {
  const runId = r.run.runId;
  const prev = state.runs?.[runId] || {};
  const owner = prev.retryOf && state.runs?.[prev.retryOf]?.commentId ? prev.retryOf : runId;
  const commentId = owner === runId ? prev.commentId : state.runs[owner].commentId;
  const rel = `test-results/${runId}/comment.md`;
  const args = ["loadtest-publish", "comment", "--key", key, "--body-file", rel, "--run-id", owner];
  if (commentId) args.push("--comment-id", String(commentId));
  const c = vcRunJson(args, { cwd: root });
  let attached = prev.reportAttached === true;
  if (!attached) {
    // The plugin's report.html (§7.4) and the k6 dashboard export, when k6 wrote one — once per run.
    if (r.html) vcRunJson(["loadtest-publish", "attach", "--key", key, "--file", `test-results/${runId}/report-page.html`], { cwd: root });
    if (r.hasReport) vcRunJson(["loadtest-publish", "attach", "--key", key, "--file", `test-results/${runId}/report.html`], { cwd: root });
    attached = !!(r.html || r.hasReport);
  }
  return { key, commentId: c?.id ?? commentId ?? null, action: c?.action ?? null, reportAttached: attached };
}

/** vc-perf installed? `claude plugin list --json` (the hand-off is one suggested line, never a call). */
function vcPerfInstalled() {
  const r = spawnSync("claude", ["plugin", "list", "--json"], { encoding: "utf8", timeout: 30000, shell: process.platform === "win32" });
  try {
    return (JSON.parse(r.stdout || "[]") || []).some((p) => String(p.id || "").startsWith("vc-perf@"));
  } catch {
    return false;
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), { bool: ["dry-run", "no-publish", "blocked"] });
  flags.runId ||= flags._[0]; // /loadtest-report <runId>, as the chain calls it
  if (flags.runId && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(flags.runId)) throw new Stop(`run id ${JSON.stringify(flags.runId)} is not a run id`, 3);
  if (flags.pin && (flags.dryRun || flags.runId)) throw new Stop("--pin is a person's step of its own on main: no --run-id, no --dry-run (D-024)", 3);
  if (!flags.runId && !flags.pin && !flags.blocked) throw new Stop("usage: report.mjs --run-id <id> [--issue KEY] [--sprint NN-NN] [--dry-run] | --blocked --sprint NN-NN | --pin <runId>", 3);
  const root = outputRoot();
  const history = new History({ root, push: (sprint, message) => pushSprint(sprint, message, defaultFixDeps(root), { allowEmpty: true }) });
  const out = { status: "ok" };
  if (flags.pin) {
    const found = history.find(flags.pin);
    if (!found) throw new Stop(`run ${flags.pin} is not in the history — report it first`, 3);
    const file = history.pin(found.line, flags.pin);
    emit({ ...out, pinned: { runId: flags.pin, line: found.line, file, next: "a person opens the PR to main with reports/pins.json (D-024)" } });
  }
  const state = readState(root);
  if (flags.blocked) {
    const sprint = flags.sprint || state.script?.sprint || state.chain?.sprint;
    if (!SPRINT_RE.test(String(sprint || ""))) throw new Stop("--blocked needs --sprint NN-NN", 2);
    const b = blockedReport({ root, sprint, history });
    Object.assign(out, { sprint, outcome: b.outcome, history: b.history, files: [`K6_Platform/load-tests/reports/${sprint}/report.md`, `K6_Platform/load-tests/reports/${sprint}/report.html`] });
    if (!flags.noPublish) {
      try {
        const { profile, loadtest } = readLoadtestProfile(root);
        const key = flags.issue || findIssue({ profile, loadtest, flags: { ...flags, sprint }, state });
        const rel = join("K6_Platform", "load-tests", "reports", sprint, "report.md");
        const c = vcRunJson(["loadtest-publish", "comment", "--key", key, "--body-file", rel, "--run-id", `blocked-${sprint}`], { cwd: root });
        out.published = { key, commentId: c?.id ?? null };
      } catch (e) {
        out.published = `not published: ${e.message}`; // the cycle does not stop for Jira (§7.2)
      }
    }
    emit(out);
  }
  const { model, lib } = await loadModel(root);
  const r = buildReport({ root, runId: flags.runId, model, history, durationMs: lib.durationMs, state });
  writeRunFiles(r);
  Object.assign(out, { runId: r.run.runId, sprint: r.sprint, line: r.line, verdict: r.verdict.verdict, reasons: r.verdict.reasons, clean: r.verdict.clean, official: r.verdict.official, files: ["signatures.json", "verdict.json", "comment.md"].map((n) => join("test-results", r.run.runId, n)) });
  if (flags.dryRun) {
    out.published = false;
    out.history = "not written (--dry-run)";
  } else if (flags.noPublish) {
    out.published = "not published (--no-publish)";
    out.history = r.sprint ? recordRun(history, r) : "not written: the run is not a sprint branch's (a smoke of main)";
  } else {
    out.history = r.sprint ? recordRun(history, r) : "not written: the run is not a sprint branch's (a smoke of main)";
    try {
      const { profile, loadtest } = readLoadtestProfile(root);
      const key = flags.issue || state.runs?.[r.run.runId]?.issue || findIssue({ profile, loadtest, flags, state });
      const p = publish(r, { key, state, root });
      updateState((s) => {
        s.runs ||= {};
        s.runs[r.run.runId] = { ...(s.runs[r.run.runId] || {}), issue: p.key, commentId: p.commentId, reportAttached: p.reportAttached, verdict: r.verdict.verdict, publishedAt: new Date().toISOString() };
      }, root);
      out.published = p;
    } catch (e) {
      // §7.2: a Jira problem is said in the report and never stops the cycle; the history is already pushed.
      out.published = `not published: ${e.message}`;
    }
  }
  if (["DEGRADED", "FAIL"].includes(r.verdict.verdict) && vcPerfInstalled()) {
    const ops = r.verdict.operations.filter((o) => o.degraded).map((o) => o.op);
    out.handoff = `Regression hand-off (suggested, not run): /perf-loop — ${ops.length ? ops.join(", ") : "the operations breaching a threshold"} in run ${r.run.runId}, baseline ${r.verdict.comparedWith.baseline ?? "none"}`;
  }
  emit(out);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) cli(main);
