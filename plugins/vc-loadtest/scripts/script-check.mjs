#!/usr/bin/env node
// scripts/script-check.mjs — the /loadtest-script CLI: bring the k6 script in step with the live storefront
// (D-046, D-051…D-053). Run from the harness clone. Every verb prints one JSON report; a Stop becomes
// { status: "stopped" } and its exit code.
//
//   begin --sprint NN-NN                         make or continue loadtest/sprint-<NN-NN> (on origin) and open a check
//   walk-plan [--group <G>]                      per group: the steps and request classes to walk (twice), the lane,
//                                                the walk account (a pool login + the password NAME), the HAR to save
//   mark --group <G> --walk <N> --step <s> [--missing]   the user action that starts now in walk N (before each step)
//   save-har --group <G> --walk <N>              copy the lane's session.har to the check's <G>.walk<N>.har
//   triage                                       the walks vs the script's files → triage.json, compare.json,
//                                                reports/<NN-NN>/decisions.json
//   schema                                       the script's documents vs the stand's introspection (diagnostic)
//   fix [--commit-only] [--message <m>]          followed changes → the sprint branch, journaled, diff-checked, pushed
//   smoke [--once]                               the short CI smoke of the branch (≤ 3): passed | smoking | blocked-*
//   report                                       the before/after HTML page → reports/<NN-NN>/script-update.html
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { baseBranch, cli, emit, harness, loadModel, outputRoot, parseFlags, readJson, readSettings, readState, Stop, updateState, vcRun } from "./lib/core.mjs";
import { sprintDir, readDecisions } from "./lib/decisions.mjs";
import { allowedPaths } from "./lib/branch-rules.mjs";
import { markStep, runTriage } from "./script-check/cycle.mjs";
import { beginSprint, defaultFixDeps, runFix } from "./script-check/fix.mjs";
import { renderReport } from "./script-check/report-html.mjs";
import { fetchIntrospection, validateDocuments } from "./script-check/schema.mjs";
import { readScriptDocuments } from "./script-check/script-files.mjs";
import { runSmoke } from "./script-check/smoke.mjs";

/** The lane the walk runs on (vc-loadtest D-060: vc-init's playwright-chrome.loadtest), its HAR and the password NAME. */
export const LANE = Object.freeze({ name: "playwright-chrome", har: join("test-results", "chrome", "har", "session.har"), passwordName: "LOADTEST_ACCOUNT_PASSWORD" });

function check(root) {
  const s = readState(root).script;
  if (!s || !s.checkId) throw new Stop("no script check is open — run `script-check.mjs begin --sprint NN-NN` first", 2);
  return s;
}
const harDir = (root, s) => join(harness.runs(root), s.checkId, "har");

/** The walk account: the first account of the order-creating group's pool (D-032: one of the pool, nowhere else). Pure. */
export function walkAccount(model) {
  const entry = Object.entries((model && model.groups) || {}).find(([, g]) => g.orders === "creates") || Object.entries((model && model.groups) || {})[0];
  if (!entry) return null;
  const a = entry[1].accounts || {};
  if (!a.prefix || !a.domain || !Number.isInteger(a.from)) return null;
  return { group: entry[0], login: `${a.prefix}${a.from}@${a.domain}`, pool: `${a.prefix}${a.from}–${a.to}@${a.domain}` };
}

async function begin(root, flags) {
  if (!flags.sprint) throw new Stop("begin needs --sprint NN-NN (the branch is loadtest/sprint-<NN-NN>)", 3);
  const b = beginSprint(flags.sprint, defaultFixDeps(root));
  const checkId = `chk-${flags.sprint}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
  updateState((s) => {
    const prev = s.script || {};
    const same = prev.branch === b.branch;
    // A new check on the same branch keeps its pushed sha; its attempts and its passed sha belong to the old check.
    s.script = { sprint: flags.sprint, branch: b.branch, sha: b.sha, checkId, phase: "walking", returnTo: same ? prev.returnTo ?? b.returnTo : b.returnTo, openedAt: new Date().toISOString() };
  }, root);
  mkdirSync(join(harness.runs(root), checkId, "har"), { recursive: true });
  return { status: "ok", sprint: flags.sprint, branch: b.branch, sha: b.sha, created: b.created, checkId, next: "walk-plan" };
}

async function walkPlan(root, flags) {
  const { model } = await loadModel(root);
  const s = readState(root).script || {};
  const acc = walkAccount(model);
  const groups = Object.entries(model.groups)
    .filter(([name, g]) => g.share > 0 && (!flags.group || name === flags.group))
    .map(([name, g]) => ({
      group: name,
      title: g.title || null,
      steps: (g.steps || []).map((step) => ({ step, requests: (g.requestMap || {})[step] || [] })),
      saveAs: s.checkId ? [1, 2].map((n) => `test-results/${s.checkId}/har/${name}.walk${n}.har`) : null,
    }));
  if (!groups.length) throw new Stop(`no group ${flags.group} with a share in model.json`, 3);
  return {
    status: "ok",
    checkId: s.checkId || null,
    storefrontUrl: model.environment && model.environment.storefrontUrl,
    lane: LANE.name,
    laneHar: LANE.har.replace(/\\/g, "/"),
    account: acc ? { login: acc.login, pool: acc.pool, passwordName: LANE.passwordName, rule: "type the login as plain text and the password NAME into the password field — the lane types the value; never the value, never {{…}} or $…; one refused sign-in ⇒ stop" } : { missing: "model.json has no group with an account range" },
    afterEachWalk: "browser_close (the lane writes session.har only when the context closes), then save-har --group <G> --walk <N>",
    sideEffect: "the walk of the order-creating group places an order on the stand",
    groups,
  };
}

function saveHar(root, flags) {
  const s = check(root);
  if (!flags.group || !flags.walk) throw new Stop("save-har needs --group <G> --walk <N>", 3);
  const src = join(root, LANE.har);
  if (!existsSync(src)) throw new Stop(`${LANE.har} does not exist — close the browser (browser_close) so the lane writes it; is the lane's config recording a HAR (/loadtest-init)?`, 2);
  const age = Date.now() - statSync(src).mtimeMs;
  if (age > 30 * 60 * 1000) throw new Stop(`${LANE.har} is ${Math.round(age / 60000)} minutes old — it is not this walk's; walk again and close the browser`, 2);
  const dst = join(harDir(root, s), `${flags.group}.walk${flags.walk}.har`);
  // A walk saved without closing the browser would copy the previous walk's HAR again — of this group or of another:
  // the source must be newer than every HAR this check has saved.
  const dir = harDir(root, s);
  const saved = existsSync(dir) ? readdirSync(dir).filter((f) => /\.walk[0-9]+\.har$/i.test(f)).map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs })) : [];
  const last = saved.sort((a, b) => b.t - a.t)[0];
  if (last && statSync(src).mtimeMs <= last.t) throw new Stop(`${LANE.har} is not newer than ${last.f}, the last HAR saved — close the browser (browser_close) after this walk, then save-har again`, 2);
  mkdirSync(harDir(root, s), { recursive: true });
  copyFileSync(src, dst);
  return { status: "ok", saved: dst };
}

async function triageVerb(root) {
  const s = check(root);
  const { model } = await loadModel(root);
  let introspection = null;
  try { introspection = await fetchIntrospection(model.environment && model.environment.storefrontUrl); } catch (e) { introspection = { skipped: true, note: `introspection failed: ${e.message}` }; }
  const r = runTriage({ root, checkId: s.checkId, sprint: s.sprint, model, harDir: harDir(root, s), introspection });
  updateState((st) => {
    st.script.phase = r.triage.stops ? "blocked-product" : "triaged";
    st.script.change = r.compare.summary;
    if (r.triage.stops) st.script.blocked = r.decisions.entries.filter((e) => e.bin === "finding" && e.stopsJourney).map((e) => `${e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}: ${e.message}`);
  }, root);
  const d = r.decisions;
  return {
    status: r.triage.stops ? "blocked-product" : "ok",
    files: r.files,
    summary: d.summary,
    stopping: d.entries.filter((e) => e.bin === "finding" && e.stopsJourney).map((e) => `${e.id} ${e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}: ${e.message}`),
    follow: d.entries.filter((e) => e.bin === "follow").map((e) => `${e.id} ${e.kind || e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}`),
    findings: d.entries.filter((e) => e.bin === "finding" && !e.stopsJourney).map((e) => `${e.id} ${e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}`),
    next: r.triage.stops ? "no run: a finding stops a user action the run needs — write the report (report) and stop" : "fix, then smoke",
  };
}

async function schemaVerb(root) {
  const s = check(root);
  const { model } = await loadModel(root);
  const intro = await fetchIntrospection(model.environment && model.environment.storefrontUrl);
  const result = validateDocuments(intro, readScriptDocuments(harness.loadTests(root)));
  const out = join(harness.runs(root), s.checkId, "schema.json");
  writeFileSync(out, `${JSON.stringify({ schemaVersion: 1, kind: "vc-loadtest-script-schema", ...result }, null, 2)}\n`);
  return { status: result.skipped ? "skipped" : result.valid ? "valid" : "invalid", out, note: result.note || null, invalid: (result.documents || []).filter((d) => !d.valid) };
}

function fixVerb(root, flags) {
  const s = check(root);
  const compare = flags.commitOnly ? null : readJson(join(harness.runs(root), s.checkId, "compare.json"));
  if (!flags.commitOnly && !compare) throw new Stop("no compare.json — run triage first", 2);
  return runFix({ sprint: s.sprint, compare, commitOnly: !!flags.commitOnly, message: flags.message || null, root });
}

async function reportVerb(root) {
  const s = check(root);
  const loadTests = harness.loadTests(root);
  const d = readDecisions(loadTests, s.sprint);
  if (!d) throw new Stop(`no reports/${s.sprint}/decisions.json — run triage first`, 2);
  const settings = readSettings(root);
  const base = baseBranch(settings.repo.name, root);
  const f = vcRun(["git-gh", "fetch", "origin", base], { cwd: root });
  let diff = "";
  if (f.code === 0) {
    const mb = spawnSync("git", ["merge-base", "FETCH_HEAD", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
    const script = allowedPaths(null); // the script's three folders; the report folder itself is not "the change"
    diff = spawnSync("git", ["diff", mb, "HEAD", "--", ...script], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout || "";
  }
  const html = renderReport({ decisions: d, diff, base, repoUrl: settings.repo.url ? settings.repo.url.replace(/\.git$/, "") : null });
  const out = join(sprintDir(loadTests, s.sprint), "script-update.html");
  writeFileSync(out, html);
  return { status: "ok", out, outcome: d.outcome, note: f.code === 0 ? null : "the base branch could not be fetched — the page has no before/after diff", next: "commit it with fix --commit-only --message \"report\" so the branch's PR carries it" };
}

cli(async () => {
  const [verb, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest, { bool: ["once", "commit-only", "missing"] });
  const root = outputRoot();
  switch (verb) {
    case "begin": return emit(await begin(root, flags));
    case "walk-plan": return emit(await walkPlan(root, flags));
    case "mark": {
      const s = check(root);
      return emit(markStep(harDir(root, s), { group: flags.group, walk: Number(flags.walk), step: flags.step, missing: !!flags.missing }));
    }
    case "save-har": return emit(saveHar(root, flags));
    case "triage": {
      const r = await triageVerb(root);
      return emit(r, r.status === "blocked-product" ? 1 : 0);
    }
    case "schema": return emit(await schemaVerb(root));
    case "fix": return emit(fixVerb(root, flags));
    case "smoke": {
      const { model } = await loadModel(root);
      const r = await runSmoke({ root, once: !!flags.once, model });
      return emit(r, ["blocked-smoke", "blocked-product"].includes(r.status) ? 1 : r.status === "refused" ? 3 : 0);
    }
    case "report": return emit(await reportVerb(root));
    default:
      throw new Stop(`unknown verb ${JSON.stringify(verb)} — begin | walk-plan | mark | save-har | triage | schema | fix | smoke | report`, 3);
  }
});
