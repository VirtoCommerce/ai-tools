#!/usr/bin/env node
// scripts/script-check.mjs — the /loadtest-script CLI: bring the k6 script in step with the live storefront
// (D-046, D-052, D-053, D-063 — what the branch may change: knowledge/harness-rules.md). Run from the harness clone. Every verb prints one JSON report; a Stop becomes
// { status: "stopped" } and its exit code.
//
//   begin --sprint NN-NN [--new]                 make or continue loadtest/sprint-<NN-NN> (on origin); continue the
//                                                sprint's open check where it stopped (D-085), or open a new one
//   walk-plan [--group <G>]                      per group: the steps and request classes to walk (twice), the lane,
//                                                the walk account (a pool login + the password NAME), the HAR to save
//   mark --group <G> --walk <N> --step <s> [--missing]   the user action that starts now in walk N (before each step)
//   save-har --group <G> --walk <N>              copy the lane's session.har to the check's <G>.walk<N>.har
//   triage                                       the walks vs the script's files → triage.json, compare.json,
//                                                reports/<NN-NN>/decisions.json
//   schema                                       the script's documents vs the stand's introspection (diagnostic)
//   fix [--commit-only] [--message <m>]          followed changes → the sprint branch, journaled, classified, pushed
//   dry-run                                      every group once in Node on this sprint's HAR — before every smoke
//   smoke [--once] [--again]                     the short CI smoke of the branch (≤ 3): passed | smoking | blocked-*;
//                                                --again: a new attempt although one passed at this head
//   report                                       the colour before/after page → reports/<NN-NN>/script-update.html
//   pr                                           the sprint's ONE pull request into the default branch (open or update)
//   decide --id <D#> (--wired --files <a,b> | --reason "<why>")   journal a followed change by hand (D-019)
//   decide --finding --message "<what>" [--group <G>] [--step <s>] [--op <name>]   a finding no detector names (M1)
//   grammar [--load-tests <dir>]                 every code file of the sprint zone on disk against the allowlist the
//                                                bridge reads a branch with (after a harness change: the base must pass)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { baseBranch, cli, emit, harness, loadModel, outputRoot, parseFlags, readJson, readSettings, readState, Stop, updateState, vcRun } from "./lib/core.mjs";
import { addManualFinding, decideEntry, pendingFollows, sprintDir, readDecisions, writeDecisions } from "./lib/decisions.mjs";
import { changePaths, LOAD_TESTS, zoneGrammarRefusals } from "./lib/branch-rules.mjs";
import { journalStepMapOnly, runDryRun, stepMapOnly } from "./script-check/dry-run.mjs";
import { openOrUpdatePr, prBody } from "./script-check/pr.mjs";
import { markStep, runTriage } from "./script-check/cycle.mjs";
import { beginSprint, classifyAt, defaultFixDeps, runFix } from "./script-check/fix.mjs";
import { renderReport } from "./script-check/report-html.mjs";
import { readFlow } from "./script-check/report-flow.mjs";
import { fetchIntrospection, validateDocuments } from "./script-check/schema.mjs";
import { readScriptDocuments } from "./script-check/script-files.mjs";
import { MAX_ATTEMPTS, runSmoke } from "./script-check/smoke.mjs";
import { openCheck } from "./script-check/resume.mjs";
import { walkAccount } from "./lib/pool.mjs";
import { COVERAGE_GROUP, COVERAGE_HINTS, COVERAGE_STEPS } from "./script-check/coverage.mjs";

/** The lane the walk runs on (vc-loadtest D-060: vc-init's playwright-chrome.loadtest), its HAR and the password NAME. */
export const LANE = Object.freeze({ name: "playwright-chrome", har: join("test-results", "chrome", "har", "session.har"), passwordName: "LOADTEST_ACCOUNT_PASSWORD" });

function check(root) {
  const s = readState(root).script;
  if (!s || !s.checkId) throw new Stop("no script check is open — run `script-check.mjs begin --sprint NN-NN` first", 2);
  return s;
}
const harDir = (root, s) => join(harness.runs(root), s.checkId, "har");

async function begin(root, flags) {
  if (!flags.sprint) throw new Stop("begin needs --sprint NN-NN (the branch is loadtest/sprint-<NN-NN>)", 3);
  const prev = readState(root).script || {};
  const b = beginSprint(flags.sprint, defaultFixDeps(root));
  // D-085 (0.5.7): the sprint's open check goes on where it stopped — a new session does not walk again, nor get new
  // smoke attempts; `--new` opens a new check.
  const dir = prev.checkId ? harDir(root, prev) : null;
  let groups = [];
  if (prev.checkId && prev.phase === "walking" && !flags.new) {
    const { model } = await loadModel(root);
    groups = Object.entries(model.groups || {}).filter(([, g]) => g.share > 0).map(([name]) => name);
  }
  const open = openCheck({
    prev, sprint: flags.sprint, branch: b, fresh: !!flags.new,
    harDir: Boolean(dir && existsSync(dir)), saved: dir && existsSync(dir) ? readdirSync(dir) : [], groups, extraWalks: groups.length ? [`${COVERAGE_GROUP}.walk1`] : [], maxAttempts: MAX_ATTEMPTS,
  });
  if (open.resume) {
    // A resumed walk writes its marks and HARs into the check's folder: it is there, without the marks of a cut-off walk.
    if (open.phase === "walking") {
      mkdirSync(harDir(root, prev), { recursive: true });
      for (const f of open.staleRemoved || []) rmSync(join(harDir(root, prev), f), { force: true });
    }
    const { resume, ...rest } = open;
    return { status: "resumed", sprint: flags.sprint, branch: b.branch, sha: b.sha, checkId: prev.checkId, ...rest };
  }
  const checkId = `chk-${flags.sprint}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
  updateState((s) => {
    const was = s.script || {};
    const same = was.branch === b.branch;
    // A new check on the same branch keeps its pushed sha; its attempts and its passed sha belong to the old check.
    s.script = { sprint: flags.sprint, branch: b.branch, sha: b.sha, checkId, phase: "walking", returnTo: same ? was.returnTo ?? b.returnTo : b.returnTo, openedAt: new Date().toISOString() };
  }, root);
  mkdirSync(join(harness.runs(root), checkId, "har"), { recursive: true });
  return { status: "ok", sprint: flags.sprint, branch: b.branch, sha: b.sha, created: b.created, checkId, ...(open.reason ? { newCheckBecause: open.reason } : {}), next: "walk-plan" };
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
    account: acc ? { login: acc.login, pool: acc.pool, passwordName: LANE.passwordName, rule: "type the login as plain text and the password NAME into the password field — the lane types the value; never the value, never {{…}} or $…; one refused sign-in ⇒ stop" } : { missing: "model.json names no account pool (accounts, or groups.*.accounts in an older harness)" },
    afterEachWalk: "browser_close (the lane writes session.har only when the context closes), then save-har --group <G> --walk <N>",
    sideEffect: "the walk of the order-creating group places an order on the stand",
    groups,
    // §1a: the coverage walk — one, after the groups' walks; data only, no group's path (coverage.mjs).
    ...(flags.group ? {} : { coverage: {
      group: COVERAGE_GROUP,
      steps: COVERAGE_STEPS.map((step) => ({ step, ...(COVERAGE_HINTS[step] ? { what: COVERAGE_HINTS[step] } : {}) })),
      saveAs: s.checkId ? [`test-results/${s.checkId}/har/${COVERAGE_GROUP}.walk1.har`] : null,
      rule: "one walk; mark a product kind the catalogue does not have --missing; it feeds the forms and the hard-coded values only, never a group's steps",
    } }),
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
    // F1 seen in two walks: a new variant to name (Rule 5) and wire on the branch — commands/loadtest-script.md §3a.
    newVariants: d.entries.filter((e) => e.detector === "F1" && e.proposal).map((e) => ({ id: e.id, group: e.group, step: e.step, operationName: e.op, walks: e.evidence.walks, wire: e.evidence.walks.length >= 2 || e.group === COVERAGE_GROUP, ...e.proposal })),
    coverageWalk: r.coverageWalk,
    next: r.triage.stops ? "no run: a finding stops a user action the run needs — write the report (report) and stop"
      : r.coverageWalk ? "fix, then smoke"
      : `no coverage walk was read (${COVERAGE_GROUP}.walk1.har, walk-plan → coverage): walk it, then triage again — without it the forms and values only other products send stay unseen`,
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

async function fixVerb(root, flags) {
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
  const deps = defaultFixDeps(root);
  const base = deps.base();
  const f = vcRun(["git-gh", "fetch", "origin", base], { cwd: root });
  let diff = "";
  let classes = null;
  if (f.code === 0) {
    const mb = spawnSync("git", ["merge-base", "FETCH_HEAD", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
    // Every zone but the report folder itself, which is not "the change" (knowledge/harness-rules.md).
    diff = spawnSync("git", ["diff", mb, "HEAD", "--", ...changePaths()], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout || "";
    classes = (await classifyAt(deps, mb, "HEAD", s.sprint)).result;
  }
  const cls = classes || d.branchDiff || null;
  let flow = null;
  let flowNote = null;
  try {
    flow = readFlow(loadTests, cls, d.entries || []);
  } catch (e) {
    flowNote = `the user-path map could not be built (${e.message}); the page has the details only`;
  }
  const html = renderReport({ decisions: d, diff, classes: cls, base, repoUrl: settings.repo.url ? settings.repo.url.replace(/\.git$/, "") : null, flow });
  const out = join(sprintDir(loadTests, s.sprint), "script-update.html");
  writeFileSync(out, html);
  const notes = [f.code === 0 ? null : "the base branch could not be fetched — the page has no before/after diff and takes the classes from the journal", flowNote, ...(flow ? flow.groups.filter((g) => g.note).map((g) => `${g.id}: ${g.note}`) : [])].filter(Boolean);
  return { status: "ok", out, outcome: d.outcome, note: notes.join("; ") || null, next: "commit it with fix --commit-only --message \"report\", then pr" };
}

async function dryRunVerb(root) {
  const s = check(root);
  const dir = harDir(root, s);
  // The coverage walk is no group's path: the dry-run answers each group from the groups' walks only.
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.har$/i.test(f) && !f.startsWith(`${COVERAGE_GROUP}.`)) : [];
  if (!files.length) throw new Stop(`no HAR in ${dir} — the dry-run answers from this check's walks: walk first`, 2);
  const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  const sha = git(["rev-parse", "HEAD"]).stdout.trim();
  // Uncommitted changes anywhere in load-tests/ (core/, main.ts and the tooling run too): the dry-run would not judge the
  // sha smoke runs at (the report folder aside).
  const dirty = Boolean(git(["status", "--porcelain", "--", LOAD_TESTS, `:(exclude)${LOAD_TESTS}reports/`]).stdout.trim());
  const r = runDryRun({ loadTests: harness.loadTests(root), hars: files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))) });
  const d = readDecisions(harness.loadTests(root), s.sprint);
  const only = stepMapOnly(r.groups, d && d.entries);
  const record = { sha, dirty, pass: r.pass, at: new Date().toISOString(), groups: r.groups.map((g) => ({ group: g.group, ok: g.ok, requests: g.requests, problems: g.problems, journeys: g.journeys, steps: g.steps })), stepMapOnly: only };
  updateState((st) => { st.script.dryRun = record; }, root);
  if (d) {
    d.dryRun = record;
    // The journal says it where the PR and the page read it: a removal that is only a step-map entry.
    journalStepMapOnly(d.entries, only);
    writeDecisions(harness.loadTests(root), s.sprint, d);
  }
  return { status: r.pass && !dirty ? "passed" : "failed", sha, dirty, hars: files.length, groups: r.groups, ...(only.length ? { stepMapOnly: only } : {}), next: r.pass && !dirty ? "smoke" : dirty ? "commit the change (fix --commit-only), then dry-run again" : "fix what the groups report in graphql/, operations/, pages/ (or the step map, a new pause in methodology.think — harness-rules.md), fix --commit-only, then dry-run again" };
}

/**
 * Journal by hand what no detector decides (D-019): a followed change wired (`--wired --files a,b`) or not applied with
 * the agent's reason (`--reason "<why>"`), or a finding the agent saw itself (`--finding --message "<what>" [--group
 * <G>] [--step <s>] [--op <name>]`). The journal is written only here, never edited as a file.
 */
function decideVerb(root, flags) {
  const s = check(root);
  const loadTests = harness.loadTests(root);
  const d = readDecisions(loadTests, s.sprint);
  if (!d) throw new Stop(`no reports/${s.sprint}/decisions.json — run triage first`, 2);
  let e;
  try {
    e = flags.finding
      ? addManualFinding(d, { group: flags.group || null, step: flags.step || null, op: flags.op || null, message: flags.message })
      : decideEntry(d, { id: flags.id, wired: !!flags.wired, reason: flags.reason, files: String(flags.files || "").split(",").map((x) => x.trim()).filter(Boolean) });
  } catch (err) {
    throw new Stop(err.message, 3);
  }
  writeDecisions(loadTests, s.sprint, d);
  const left = pendingFollows(d);
  return { status: "ok", entry: { id: e.id, bin: e.bin, applied: e.applied, change: e.change, message: e.message }, pending: left.map((x) => x.id), next: left.length ? `decide the other ${left.length} followed change(s)` : "every followed change is decided — fix --commit-only if files changed, dry-run, then smoke" };
}

async function prVerb(root) {
  const s = check(root);
  const loadTests = harness.loadTests(root);
  const d = readDecisions(loadTests, s.sprint);
  if (!d) throw new Stop(`no reports/${s.sprint}/decisions.json — run triage first`, 2);
  const settings = readSettings(root);
  const deps = defaultFixDeps(root);
  const base = deps.base();
  let classes = d.branchDiff || null;
  const f = vcRun(["git-gh", "fetch", "origin", base], { cwd: root });
  if (f.code === 0) {
    const mb = spawnSync("git", ["merge-base", "FETCH_HEAD", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
    classes = (await classifyAt(deps, mb, "HEAD", s.sprint)).result;
  }
  const body = prBody({ decisions: d, classes, sprint: s.sprint, repoUrl: settings.repo.url ? settings.repo.url.replace(/\.git$/, "") : null, phase: s.phase });
  const r = openOrUpdatePr({ root, repo: settings.repo.name, base, sprint: s.sprint, body, run: (args) => vcRun(args, { cwd: root }) });
  updateState((st) => { st.script.pr = { number: r.number, url: r.url, at: new Date().toISOString() }; }, root);
  return { ...r, critical: (classes?.changes || []).filter((c) => c.class === "critical").length, next: "the harness's owner reviews and merges it; the plugin never merges" };
}

/** The sprint zone's code on disk against the allowlist (lib/sprint-grammar.mjs): { status: ok | refused }. */
function grammarVerb(root, flags) {
  const dir = resolve(flags.loadTests || harness.loadTests(root));
  if (!existsSync(join(dir, "model.json"))) throw new Stop(`${dir} holds no model.json — give the harness's load-tests folder with --load-tests`, 2);
  const files = {};
  const walk = (rel) => {
    const abs = join(dir, rel);
    if (!existsSync(abs)) return;
    for (const n of readdirSync(abs)) {
      const r = `${rel}/${n}`;
      if (statSync(join(dir, r)).isDirectory()) walk(r);
      else files[`${LOAD_TESTS}${r}`] = readFileSync(join(dir, r), "utf8");
    }
  };
  for (const z of ["operations", "domain", "pages", "journeys"]) walk(z);
  let think = null;
  try { think = Object.keys(JSON.parse(readFileSync(join(dir, "model.json"), "utf8")).methodology?.think || {}).filter((k) => !k.startsWith("_")); } catch { think = null; }
  const r = zoneGrammarRefusals(files, { think });
  return { status: r.refusals.length ? "refused" : "ok", loadTests: dir, checked: r.checked.length, refusals: r.refusals };
}

cli(async () => {
  const [verb, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest, { bool: ["once", "commit-only", "missing", "again", "new", "wired", "finding"] });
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
    case "fix": return emit(await fixVerb(root, flags));
    case "smoke": {
      const { model } = await loadModel(root);
      const r = await runSmoke({ root, once: !!flags.once, again: !!flags.again, model });
      return emit(r, ["blocked-smoke", "blocked-product", "blocked-secret"].includes(r.status) ? 1 : r.status === "refused" ? 3 : 0);
    }
    case "report": return emit(await reportVerb(root));
    case "dry-run": {
      const r = await dryRunVerb(root);
      return emit(r, r.status === "passed" ? 0 : 1);
    }
    case "pr": return emit(await prVerb(root));
    case "decide": return emit(decideVerb(root, flags));
    case "grammar": {
      const r = grammarVerb(root, flags);
      return emit(r, r.status === "ok" ? 0 : 3);
    }
    default:
      throw new Stop(`unknown verb ${JSON.stringify(verb)} — begin | walk-plan | mark | save-har | triage | schema | fix | dry-run | smoke | report | pr | grammar`, 3);
  }
});
