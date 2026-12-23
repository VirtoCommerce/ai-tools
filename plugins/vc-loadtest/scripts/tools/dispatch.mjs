#!/usr/bin/env node
// scripts/tools/dispatch.mjs — the `loadtest-dispatch` bridge tool.
//
//   node "$VC_RUN" loadtest-dispatch run --profile <p> --run-id <id> --ref <base|loadtest/sprint-NN-NN> --sha <40 hex>
//        [--threshold-factor <0..1>] [--debug] [--json]
//
// workflow_dispatch of the PINNED workflow in the PINNED repository only (VC_LOADTEST_PINS = { repo, workflow, base },
// written by /loadtest-init into the trusted vc-secrets task). Before a run it checks, at one sha:
//   - the ref is the pinned base (the harness's default branch) or a sprint branch loadtest/sprint-NN-NN (the bridge
//     checked that already; checked again here, the tool being the boundary);
//   - the ref's head IS the sha the caller checked (the bridge cannot see the repository, F-42);
//   - a sprint branch's diff since its merge-base with the base passes knowledge/harness-rules.md (harness v2, D-071):
//     classifyBranchDiff over the changed files read through the contents API (model.json and the files of the
//     script, pages and journeys zones, at the merge-base and at the sha; a base whose model.json has no methodology is
//     "harness is not v2"), and checkOracle over operations/*.ts (lib/branch-rules.mjs, D-063). No code of the
//     repository runs here, so the versions are not computed (fix computes them before the push);
//   - the profile exists in model.json AT THAT SHA ("sprint" = model.sprint);
//   - the run executes THAT sha (harness-rules.md §The run executes the checked commit): the workflow at the sha must
//     declare the input `sha` — it stops a run whose dispatched ref is at another commit before any secret is read —
//     and the dispatch sends `-f sha=<sha>`. A workflow without the input is refused, never dispatched without it. After
//     the dispatch the started run (found by its run-name) must report that head_sha; another one is reported as refused;
//   - debug (harness-rules.md §Debug mode): `--debug` → `-f debugMode=true`. A run without it only from a sprint
//     branch and only for a profile without `debug: true`. A workflow that does not declare the input `debugMode` at
//     that sha: a debug profile (smoke) goes as before, a debug run of a full profile is refused.
// The GitHub token arrives as GH_TOKEN from the bridge; this script runs `gh` with it and prints one JSON line.
import { spawnSync } from "node:child_process";
import { checkOracle, classifyBranchDiff, MODEL_JSON, oracleSources, sprintOfBranch, zoneOf } from "../lib/branch-rules.mjs";
import { declaresInput, dispatchDebug, startedRun } from "../lib/debug-mode.mjs";
import { EX, fail, out, parseArgs, requirePins } from "./guard.mjs";

const pins = requirePins("loadtest-dispatch");
const { verb, flags } = parseArgs(process.argv.slice(2), ["--json", "--debug"]);
const { repo, workflow, base } = pins;
if (!repo || !workflow || !base) fail("the trusted task lacks a pin (repo, workflow, base) — this declaration is from an older vc-loadtest: run /loadtest-init again, then vc-secrets trust", EX.SETUP);

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) fail(`gh ${args.slice(0, 2).join(" ")} failed: ${(r.stderr || "").trim().split("\n").pop()}`);
  return r.stdout;
}
const ghJson = (path) => JSON.parse(gh(["api", path]));
const refPath = (ref) => encodeURIComponent(ref).replace(/%2F/g, "/");
const filePath = (p) => p.split("/").map(encodeURIComponent).join("/");

/** A file's text at a commit; null when the commit does not have it. Any other failure stops the tool. */
function contentAt(path, sha) {
  const r = spawnSync("gh", ["api", `repos/${repo}/contents/${filePath(path)}?ref=${sha}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    if (/HTTP 404|Not Found/i.test(`${r.stderr}${r.stdout}`)) return null;
    fail(`gh api contents ${path}@${sha} failed: ${(r.stderr || "").trim().split("\n").pop()}`);
  }
  const f = JSON.parse(r.stdout);
  if (Array.isArray(f) || f.type !== "file") fail(`${path} at ${sha} is not a file — refused, not skipped`, EX.REFUSED);
  if (f.encoding !== "base64") fail(`${path} at ${sha} is too large for the contents API — it cannot be checked, so it is refused`, EX.REFUSED);
  return Buffer.from(f.content || "", "base64").toString("utf8");
}

/** The zones whose texts are judged; a refused zone or a report file is judged by its name alone. */
const TEXT_ZONES = new Set(["script", "pages", "journeys", "model"]);

/** Every .ts under operations/ at a commit, path → text (the recursive tree, as fix.mjs reads it with ls-tree -r; one call per file). */
function operationsAt(sha) {
  const tree = ghJson(`repos/${repo}/git/trees/${sha}?recursive=1`);
  // A truncated tree would hide files whose checks must be compared: refused, never half-checked.
  if (tree.truncated) fail(`the tree at ${sha} is too large to list in one call — the script's oracle cannot be checked`, EX.REFUSED);
  const files = {};
  // contentAt: the path URL-encoded, and a file the contents API cannot return whole is refused, never read as empty.
  for (const f of oracleSources((tree.tree || []).filter((x) => x.type === "blob").map((x) => x.path))) {
    const text = contentAt(f, sha);
    if (text === null) fail(`${f} is listed in the tree at ${sha} but cannot be read — the script's oracle cannot be checked`, EX.REFUSED);
    files[f] = text;
  }
  return files;
}

if (verb !== "run") fail(`unknown verb ${JSON.stringify(verb)} — loadtest-dispatch has one verb, run`, EX.REFUSED);

const ref = flags["--ref"];
const sha = flags["--sha"];
const sprint = sprintOfBranch(ref);
if (ref !== base && !sprint) fail(`--ref must be the harness's default branch (${base}) or loadtest/sprint-NN-NN, got ${JSON.stringify(ref)}`, EX.REFUSED);
if (!/^[0-9a-f]{40}$/.test(String(sha))) fail("--sha must be a full commit sha", EX.REFUSED);
const head = ghJson(`repos/${repo}/commits/${refPath(ref)}`).sha;
if (head !== sha) fail(`${ref} is at ${head}, not at the checked ${sha} — check the branch again and dispatch that sha`, EX.REFUSED, { head });
if (sprint) {
  const cmp = ghJson(`repos/${repo}/compare/${refPath(base)}...${sha}`);
  // The compare API lists at most 300 files: a diff that large cannot be fully checked, so it is refused.
  if ((cmp.files || []).length >= 300) fail("the branch changes 300 files or more — too large to check", EX.REFUSED);
  const mb = cmp.merge_base_commit && cmp.merge_base_commit.sha;
  if (!mb) fail("the compare API gave no merge-base — the branch cannot be checked", EX.REFUSED);
  const baseFiles = {};
  const branchFiles = {};
  // A name whose text is not needed gets a marker: "" where the file is, a different marker where it changed.
  const mark = (name, there, side) => (there ? (side === "base" ? "" : "\u0000changed") : null);
  for (const f of cmp.files || []) {
    const entries = f.status === "renamed" && f.previous_filename ? [[f.previous_filename, true, false], [f.filename, false, true]] : [[f.filename, f.status !== "added", f.status !== "removed"]];
    for (const [name, inBase, inHead] of entries) {
      if (TEXT_ZONES.has(zoneOf(name, sprint))) { baseFiles[name] = inBase ? contentAt(name, mb) : null; branchFiles[name] = inHead ? contentAt(name, sha) : null; }
      else { baseFiles[name] = mark(name, inBase, "base"); branchFiles[name] = mark(name, inHead, "head"); }
    }
  }
  if (!(MODEL_JSON in baseFiles)) baseFiles[MODEL_JSON] = branchFiles[MODEL_JSON] = contentAt(MODEL_JSON, mb);
  const classes = classifyBranchDiff(baseFiles, branchFiles, { sprint });
  if (classes.refusals.length) fail(classes.refusals.join(" | "), EX.REFUSED);
  const touched = (cmp.files || []).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  if (oracleSources(touched).length) {
    // D-081: the variants this sprint's walks reached and no longer send (journal forms.replaceable at the checked sha);
    // none ⇒ nothing moves.
    let unseen = [];
    const journal = contentAt(`K6_Platform/load-tests/reports/${sprint}/decisions.json`, sha);
    if (journal) { try { unseen = JSON.parse(journal)?.forms?.replaceable || []; } catch { unseen = []; } }
    const loosened = checkOracle(operationsAt(mb), operationsAt(sha), { replaced: unseen });
    if (loosened) fail(loosened, EX.REFUSED);
  }
}
let model;
try {
  const file = ghJson(`repos/${repo}/contents/K6_Platform/load-tests/model.json?ref=${sha}`);
  model = JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));
} catch (e) {
  fail(`cannot read model.json at ${sha}: ${e.message}`, EX.REFUSED);
}
const wanted = flags["--profile"] === "sprint" ? model.sprint : flags["--profile"];
if (!wanted || !Object.prototype.hasOwnProperty.call(model.profiles || {}, wanted)) {
  fail(`profile ${JSON.stringify(flags["--profile"])} is not in model.json at ${sha} (known: ${Object.keys(model.profiles || {}).join(", ")})`, EX.REFUSED);
}
if (flags["--threshold-factor"] && wanted !== "smoke") fail("--threshold-factor is allowed only for the smoke profile", EX.REFUSED);
// Debug (harness-rules.md §Debug mode): only an official run goes without it, and only from a sprint branch.
const debug = flags["--debug"] === true;
const profileDebug = model.profiles[wanted].debug === true;
const workflowText = contentAt(`.github/workflows/${workflow}`, sha);
if (workflowText === null) fail(`.github/workflows/${workflow} is not in ${repo} at ${sha}`, EX.REFUSED);
// Fail closed: a workflow that cannot refuse another commit is never dispatched — the ref could move after this check.
if (!declaresInput(workflowText, "sha")) fail(`the run workflow does not declare the input sha at ${sha} (the harness change that makes a run execute exactly the checked commit is not merged yet) — no run is dispatched`, EX.REFUSED);
const decision = dispatchDebug({ debug, sprint, profile: wanted, profileDebug, workflowText });
if (decision.refused) fail(decision.refused, EX.REFUSED);
const debugInput = decision.input;
const args = ["workflow", "run", workflow, "-R", repo, "--ref", ref, "-f", `profile=${wanted}`, "-f", `runId=${flags["--run-id"]}`, "-f", `sha=${sha}`];
if (flags["--threshold-factor"]) args.push("-f", `thresholdFactor=${flags["--threshold-factor"]}`);
if (debugInput) args.push("-f", "debugMode=true");
gh(args);
// The run that started must be at the checked sha (the workflow stops one that is not before any secret is read; this
// says so here, at once). Found by its run-name; one that is not listed within a minute is left to `run.mjs`, whose
// poll discards a run at another head_sha.
let started = { found: false };
for (let i = 0; i < 12 && !started.found; i++) {
  if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  const r = spawnSync("gh", ["api", `repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?event=workflow_dispatch&per_page=30`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status === 0) { try { started = startedRun(JSON.parse(r.stdout).workflow_runs, flags["--run-id"], sha); } catch { started = { found: false }; } }
}
const report = { repo, workflow, ref, sha, profile: wanted, runId: flags["--run-id"], debug: decision.debug, debugInput, runName: `loadtest ${flags["--run-id"]}`, githubRunId: started.found ? started.id : null, headConfirmed: started.found ? started.ok : null };
if (started.found && !started.ok) fail(`the run that started (${started.url}) is at ${started.headSha}, not at the checked ${sha} — ${ref} moved after the check; the workflow stops it before any secret is read. Check the branch again and dispatch its new head`, EX.REFUSED, report);
out({ status: "dispatched", ...report });
