#!/usr/bin/env node
// scripts/tools/dispatch.mjs — the `loadtest-dispatch` bridge tool (spec §2.4, §3, §6).
//
//   node "$VC_RUN" loadtest-dispatch run --profile <p> --run-id <id> --ref <main|loadtest/sprint-NN-NN> --sha <40 hex>
//   (`main` = the harness BASE branch: main, or the trusted pin `ref` — test mode before the harness PR is merged)
//        [--threshold-factor <0..1>] [--dump-requests]
//   node "$VC_RUN" loadtest-dispatch export-es --run-id <id>
//
// workflow_dispatch to the PINNED repository and the PINNED workflow of the verb only (VC_LOADTEST_PINS: repo,
// workflows.run, workflows["export-es"]). Before a run it checks, at one sha:
//   - the ref's head IS the sha the caller checked (the plugin discards a smoke whose head_sha differs, §3);
//   - a sprint branch changes only load-tests/graphql/, requests/, reports/<its NN-NN>/ and reports/epochs.json,
//     never .github/, pipeline/, Dockerfile*, docker-compose.yml or model.json (lib/branch-rules.mjs), and keeps
//     every check()/assertions() of requests/*.js at its merge-base with main (the script's oracle, §3a);
//   - the profile exists in model.json AT THAT SHA ("sprint" = model.sprint); an unknown one is refused.
// The GitHub token arrives as GH_TOKEN from the bridge; this script runs `gh` with it and prints one JSON line.
import { spawnSync } from "node:child_process";
import { checkBranchDiff, checkOracle, requestSources, REQUESTS_DIR, sprintOfBranch } from "../lib/branch-rules.mjs";
import { EX, fail, out, parseArgs, requirePins } from "./guard.mjs";

const pins = requirePins("loadtest-dispatch");
const { verb, flags } = parseArgs(process.argv.slice(2), ["--dump-requests", "--json"]);
const repo = pins.repo;
// The base branch: main, unless the operator trusted another (`--pin ref=`). Runs from it are never official (§3).
const base = pins.ref || "main";

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) fail(`gh ${args.slice(0, 2).join(" ")} failed: ${(r.stderr || "").trim().split("\n").pop()}`);
  return r.stdout;
}
const ghJson = (path) => JSON.parse(gh(["api", path]));

/** requests/*.js at a commit, path → text (the contents API; one listing, one call per file). */
function requestsAt(sha) {
  const dir = REQUESTS_DIR.replace(/\/$/, "");
  const list = ghJson(`repos/${repo}/contents/${dir}?ref=${sha}`);
  const out = {};
  for (const f of requestSources((Array.isArray(list) ? list : []).map((x) => x.path))) {
    const file = ghJson(`repos/${repo}/contents/${f}?ref=${sha}`);
    out[f] = Buffer.from(file.content || "", "base64").toString("utf8");
  }
  return out;
}

function dispatch(workflow, ref, inputs) {
  const args = ["workflow", "run", workflow, "-R", repo, "--ref", ref];
  for (const [k, v] of Object.entries(inputs)) if (v !== undefined && v !== null && v !== "") args.push("-f", `${k}=${v}`);
  gh(args);
}

if (verb === "run") {
  const workflow = pins.workflows?.run;
  if (!workflow) fail("the trusted task pins no run workflow (workflow.run) — re-run /loadtest-init", EX.SETUP);
  const ref = flags["--ref"] === "main" ? base : flags["--ref"];
  const sha = flags["--sha"];
  // The bridge checked the shape already; checked again here, the tool being the boundary (spec §2.4).
  const sprint = sprintOfBranch(ref);
  if (ref !== base && !sprint) fail(`--ref must be main or loadtest/sprint-NN-NN, got ${JSON.stringify(ref)}`, EX.REFUSED);
  if (!/^[0-9a-f]{40}$/.test(String(sha))) fail("--sha must be a full commit sha", EX.REFUSED);
  const head = ghJson(`repos/${repo}/commits/${ref}`).sha;
  if (head !== sha) fail(`${ref} is at ${head}, not at the checked ${sha} — check the branch again and dispatch that sha`, EX.REFUSED, { head });
  if (ref !== base) {
    const cmp = ghJson(`repos/${repo}/compare/${base}...${sha}`);
    // The compare API lists at most 300 files: a diff that large cannot be fully checked, so it is refused.
    if ((cmp.files || []).length >= 300) fail("the branch changes 300 files or more — too large to check; a sprint branch touches only graphql/, requests/ and its reports", EX.REFUSED);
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
  if (flags["--dump-requests"] && wanted !== "smoke") fail("--dump-requests is allowed only for the smoke profile (a full run logs only errors, spec §6)", EX.REFUSED);
  dispatch(workflow, ref, {
    profile: wanted,
    runId: flags["--run-id"],
    thresholdFactor: flags["--threshold-factor"],
    dumpRequests: flags["--dump-requests"] ? "true" : undefined,
  });
  out({ status: "dispatched", repo, workflow, ref, sha, profile: wanted, runId: flags["--run-id"], runName: `loadtest ${flags["--run-id"]}` });
} else if (verb === "export-es") {
  const workflow = pins.workflows?.["export-es"];
  if (!workflow) fail("the trusted task pins no export workflow (workflow.export-es) — re-run /loadtest-init", EX.SETUP);
  dispatch(workflow, base, { runId: flags["--run-id"], indexPrefix: flags["--index-prefix"] });
  out({ status: "dispatched", repo, workflow, ref: base, runId: flags["--run-id"], runName: `es-export ${flags["--run-id"]}` });
} else {
  fail(`unknown verb ${JSON.stringify(verb)}`, EX.REFUSED);
}
