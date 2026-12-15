#!/usr/bin/env node
// scripts/tools/dispatch.mjs — the `loadtest-dispatch` bridge tool.
//
//   node "$VC_RUN" loadtest-dispatch run --profile <p> --run-id <id> --ref <base|loadtest/sprint-NN-NN> --sha <40 hex>
//        [--threshold-factor <0..1>] [--json]
//
// workflow_dispatch of the PINNED workflow in the PINNED repository only (VC_LOADTEST_PINS = { repo, workflow, base },
// written by /loadtest-init into the trusted vc-secrets task). Before a run it checks, at one sha:
//   - the ref is the pinned base (the harness's default branch) or a sprint branch loadtest/sprint-NN-NN (the bridge
//     checked that already; checked again here, the tool being the boundary);
//   - the ref's head IS the sha the caller checked (the bridge cannot see the repository, F-42);
//   - a sprint branch changes only load-tests/graphql/, requests/, scenarios/ and reports/<its NN-NN>/, never .github/,
//     pipeline/, Dockerfile*, docker-compose* or model.json, and keeps every check()/assertions() of requests/*.js
//     at its merge-base with the base (lib/branch-rules.mjs, D-051);
//   - the profile exists in model.json AT THAT SHA ("sprint" = model.sprint).
// The GitHub token arrives as GH_TOKEN from the bridge; this script runs `gh` with it and prints one JSON line.
import { spawnSync } from "node:child_process";
import { checkBranchDiff, checkOracle, requestSources, sprintOfBranch } from "../lib/branch-rules.mjs";
import { EX, fail, out, parseArgs, requirePins } from "./guard.mjs";

const pins = requirePins("loadtest-dispatch");
const { verb, flags } = parseArgs(process.argv.slice(2), ["--json"]);
const { repo, workflow, base } = pins;
if (!repo || !workflow || !base) fail("the trusted task lacks a pin (repo, workflow, base) — this declaration is from an older vc-loadtest: run /loadtest-init again, then vc-secrets trust", EX.SETUP);

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) fail(`gh ${args.slice(0, 2).join(" ")} failed: ${(r.stderr || "").trim().split("\n").pop()}`);
  return r.stdout;
}
const ghJson = (path) => JSON.parse(gh(["api", path]));
const refPath = (ref) => encodeURIComponent(ref).replace(/%2F/g, "/");

/** Every .js under requests/ at a commit, path → text (the recursive tree, as fix.mjs reads it with ls-tree -r; one call per file). */
function requestsAt(sha) {
  const tree = ghJson(`repos/${repo}/git/trees/${sha}?recursive=1`);
  // A truncated tree would hide files whose checks must be compared: refused, never half-checked.
  if (tree.truncated) fail(`the tree at ${sha} is too large to list in one call — the script's oracle cannot be checked`, EX.REFUSED);
  const files = {};
  for (const f of requestSources((tree.tree || []).filter((x) => x.type === "blob").map((x) => x.path))) {
    const file = ghJson(`repos/${repo}/contents/${f}?ref=${sha}`);
    files[f] = Buffer.from(file.content || "", "base64").toString("utf8");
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
  if ((cmp.files || []).length >= 300) fail("the branch changes 300 files or more — too large to check; a sprint branch touches only graphql/, requests/, scenarios/ and its reports", EX.REFUSED);
  const refusal = checkBranchDiff(cmp.files || [], sprint);
  if (refusal) fail(refusal, EX.REFUSED);
  const touched = (cmp.files || []).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  if (requestSources(touched).length) {
    const mb = cmp.merge_base_commit && cmp.merge_base_commit.sha;
    if (!mb) fail("the compare API gave no merge-base — the script's oracle cannot be checked", EX.REFUSED);
    const loosened = checkOracle(requestsAt(mb), requestsAt(sha));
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
const args = ["workflow", "run", workflow, "-R", repo, "--ref", ref, "-f", `profile=${wanted}`, "-f", `runId=${flags["--run-id"]}`];
if (flags["--threshold-factor"]) args.push("-f", `thresholdFactor=${flags["--threshold-factor"]}`);
gh(args);
out({ status: "dispatched", repo, workflow, ref, sha, profile: wanted, runId: flags["--run-id"], runName: `loadtest ${flags["--run-id"]}` });
