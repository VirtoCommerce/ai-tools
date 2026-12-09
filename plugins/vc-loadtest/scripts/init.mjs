#!/usr/bin/env node
// scripts/init.mjs — /loadtest-init, the technical part (spec §2.4, §3, §8). Run from the harness clone.
//
//   node init.mjs propose                       what the pins and the profile block would be, read from the clone
//   node init.mjs apply --repo <owner/name> --run-workflow <f.yml> --export-workflow <f.yml> --host <stand host>
//                       [--ref <branch>]   test mode: runs dispatch from this harness branch, not main (never official)
//                       [--shim <path>]    test mode: the vc-init bridge the tasks start (default: the installed shim) —
//                                          e.g. <ai-tools checkout>/plugins/vc-init/bridge/run.mjs before vc-init is released
//                       --jira-project <KEY> [--env <name>]
//                       writes the profile block through vc-init's profile-set.mjs and the three vc-secrets tasks
//                       through vc-init's write-secrets-decl.mjs --loadtest (the operator confirmed the values first)
//   node init.mjs golden-secret                 after /loadtest-stand golden: bind the golden ZIP's password secret to the
//                                               stand task (vc-init write-secrets-decl --loadtest-golden on)
//   node init.mjs check                         model.json, declarations, the history branch, what is still missing
//
// The pins never go into project-profile.json (§2.4): only the harness path, the env name and the Jira project do.
// The operator approves the pins at `vc-secrets trust`, which prints the task args. Passwords are stored by the
// operator in a terminal (`vc-secrets set loadtest-admin-password`, `… loadtest-account-password`) — never here.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Stop, cli, emit, loadModel, outputRoot, parseFlags, readJson, vcRun } from "./lib/core.mjs";
import { harnessRepo } from "./run.mjs";

/** vc-init's install root, as the bridge resolves it (never derived from this plugin's path). */
function vcInitRoot(root) {
  const r = vcRun(["--where"], { cwd: root });
  const where = r.code === 0 ? JSON.parse(r.stdout) : null;
  if (!where?.vcInit) throw new Stop("cannot locate vc-init through node \"$VC_RUN\" --where — install vc-init and run /project-init", 2);
  return where.vcInit;
}

/** The run workflow (inputs profile + runId) and the ES export workflow (run-name es-export …) in the clone. */
/** The clone's checked-out branch (the test-mode base proposal); null when detached or unreadable. */
function currentBranch(root) {
  const r = spawnSync("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" });
  const b = r.status === 0 ? r.stdout.trim() : "";
  return b && b !== "HEAD" ? b : null;
}

export function proposeWorkflows(root) {
  const dir = join(root, ".github", "workflows");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)) : [];
  const text = (f) => readFileSync(join(dir, f), "utf8");
  return {
    run: files.find((f) => /^\s+profile:/m.test(text(f)) && /^\s+runId:/m.test(text(f)) && /run-name:\s*loadtest /.test(text(f))) || null,
    "export-es": files.find((f) => /run-name:\s*es-export /.test(text(f))) || null,
  };
}

/** The stand host from the env's BACK_URL (the loader's layers for the model's environment name). */
async function standHost(root, envName) {
  const { loadLayeredEnv } = await import("./lib/load-layered-env.mjs");
  process.env.TEST_ENV = envName;
  const prev = process.cwd();
  process.chdir(root);
  try {
    loadLayeredEnv(envName);
  } finally {
    process.chdir(prev);
  }
  const url = process.env.BACK_URL;
  return url ? new URL(url).hostname : null;
}

async function propose() {
  const root = outputRoot();
  const { model } = await loadModel(root);
  const envName = model.environment?.name?.replace(/-/g, "_") || null;
  let host = null;
  try {
    host = envName ? await standHost(root, envName) : null;
  } catch (e) {
    host = null;
  }
  emit({
    status: "proposal",
    pins: { repo: harnessRepo(root), workflows: proposeWorkflows(root), host, ref: currentBranch(root) },
    profileBlock: { harnessPath: root, env: envName, jiraProject: null },
    notes: [
      host ? null : `no BACK_URL for env ${envName} — run /project-init --add-env ${envName} in this clone first (the stand's env and the walk account)`,
      "confirm each value with the operator before apply; the pins are approved again at `vc-secrets trust`",
      "ref: the clone's branch. Anything but main is TEST MODE — runs dispatch from that branch, are never official and stay out of the trend; apply without --ref (or --ref main) for real runs",
    ].filter(Boolean),
  });
}

async function apply(f) {
  const root = outputRoot();
  for (const k of ["repo", "runWorkflow", "exportWorkflow", "host", "jiraProject"]) if (!f[k]) throw new Stop(`--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)} is required`, 3);
  if (!/^[A-Z][A-Z0-9]{0,15}$/.test(f.jiraProject)) throw new Stop("--jira-project must be a Jira project key (e.g. VCST)", 3);
  const { model } = await loadModel(root);
  const vcInit = vcInitRoot(root);
  const node = process.execPath;
  const baseRef = f.ref && f.ref !== "main" ? f.ref : null;
  const block = { harnessPath: root, env: f.env || model.environment?.name?.replace(/-/g, "_") || null, jiraProject: f.jiraProject, baseRef };
  const set = spawnSync(node, [join(vcInit, "skills", "project-init", "profile-set.mjs"), "--merge", `loadtest=${JSON.stringify(block)}`], { cwd: root, encoding: "utf8", env: { ...process.env, VC_FIX_HOME: root } });
  if (set.status !== 0) throw new Stop(`profile-set refused: ${set.stdout || set.stderr}`, set.status === 2 ? 2 : 1);
  const pins = { repo: f.repo, workflows: { run: f.runWorkflow, "export-es": f.exportWorkflow }, host: f.host, ...(baseRef ? { ref: baseRef } : {}) };
  const shimArgs = f.shim ? ["--shim", f.shim] : [];
  const decl = spawnSync(node, [join(vcInit, "skills", "project-init", "write-secrets-decl.mjs"), "--from-profile", "--loadtest", JSON.stringify(pins), ...shimArgs], { cwd: root, encoding: "utf8", env: { ...process.env, VC_FIX_HOME: root } });
  if (decl.status !== 0) throw new Stop(`write-secrets-decl refused: ${decl.stderr || decl.stdout}`);
  const report = JSON.parse(decl.stdout);
  emit({
    status: "written",
    profileBlock: block,
    declarations: report.path,
    tasks: report.tasks.filter((t) => t.startsWith("vc-init-loadtest")),
    trustNeeded: report.trustNeeded,
    operatorSteps: [
      "in a terminal: node \"$VC_SECRETS\" set loadtest-admin-password   (the stand's admin password)",
      "in a terminal: node \"$VC_SECRETS\" set loadtest-account-password (the JmeterAccount pool's password)",
      report.trustNeeded ? `in a terminal: node "$VC_SECRETS" trust   (it prints the tasks with their --pin args: check repo, workflows and host${baseRef ? `, and ref=${baseRef} — TEST MODE` : ""})` : null,
    ].filter(Boolean),
    shim: f.shim ? `TEST MODE: the tasks start ${f.shim}, not the installed shim — whatever that file is when a tool runs is what gets the tokens; re-apply without --shim once vc-init is released` : null,
    testMode: baseRef ? `runs dispatch from ${baseRef}, not main: never official, out of the trend; /loadtest-script needs main. Re-apply without --ref once the harness PR is merged.` : null,
    warnings: (decl.stderr || "").split("\n").filter((l) => l.includes("vc-loadtest")),
  });
}

/** Bind loadtest-golden-password to vc-init-loadtest once the golden ZIP exists (decision D-004). */
async function goldenSecret(f = {}) {
  const root = outputRoot();
  const vcInit = vcInitRoot(root);
  const decl = spawnSync(process.execPath, [join(vcInit, "skills", "project-init", "write-secrets-decl.mjs"), "--from-profile", "--loadtest-golden", "on", ...(f.shim ? ["--shim", f.shim] : [])], { cwd: root, encoding: "utf8", env: { ...process.env, VC_FIX_HOME: root } });
  if (decl.status !== 0) throw new Stop(`write-secrets-decl refused: ${decl.stderr || decl.stdout}`);
  const report = JSON.parse(decl.stdout);
  emit({
    status: report.status,
    operatorSteps: [
      "in a terminal: node \"$VC_SECRETS\" set loadtest-golden-password — paste the one-time password from the golden ZIP's .password file (never in chat)",
      report.trustNeeded ? "in a terminal: node \"$VC_SECRETS\" trust — the stand task now also reads loadtest-golden-password" : null,
      "then delete the .password file next to the golden ZIP",
    ].filter(Boolean),
  });
}

async function check() {
  const root = outputRoot();
  const problems = [];
  const ok = [];
  try {
    const m = await loadModel(root);
    ok.push(`model.json valid (settings-file version ${m.modelVersion}; sprint = ${m.model.sprint})`);
    if (m.model.thresholds?.[m.model.sprint] && JSON.stringify(m.model.thresholds[m.model.sprint]).includes("null")) problems.push("model.json thresholds are not derived yet — sprint runs refuse to start (derive-thresholds.mjs, owner approval)");
    if (!m.model.cleanup?.allow) problems.push("model.json cleanup.allow is not written — every order cleanup will be asked in chat; an unattended chain stops at the stand (a person writes it, §5.1)");
  } catch (e) {
    problems.push(e.message);
  }
  const profile = readJson(join(root, "project-profile.json"));
  if (!profile?.loadtest?.jiraProject) problems.push("no loadtest block in project-profile.json — node init.mjs apply …");
  if (profile?.loadtest?.baseRef) ok.push(`TEST MODE: runs dispatch from ${profile.loadtest.baseRef}, not main — never official; re-apply without --ref after the harness PR merges`);
  const decl = readJson(join(root, ".claude", "vc-secrets.local.json"));
  for (const t of ["vc-init-loadtest-dispatch", "vc-init-loadtest", "vc-init-loadtest-publish"]) {
    if (decl?.tasks?.[t]) ok.push(`${t} declared (${(Array.isArray(decl.tasks[t].args) ? decl.tasks[t].args.slice(3) : []).join(" ") || "no pins"})`);
    else problems.push(`${t} is not declared — node init.mjs apply … (the github and jira axes must be PATs in /project-init)`);
  }
  let repo = null;
  try {
    repo = harnessRepo(root);
    const perm = vcRun(["gh", "api", `repos/${repo}`, "--jq", ".permissions.push"], { cwd: root });
    if (perm.code === 0 && perm.stdout.trim() === "true") ok.push(`the GitHub token can push to ${repo} (the loadtest/sprint-NN-NN branches)`);
    else problems.push(`the GitHub token cannot push to ${repo} — the sprint cycle pushes loadtest/sprint-NN-NN (§3a, §8)`);
    // main is changed only by a person's PR or by the harness's loadtest-gate (squash-merge): its ruleset (§3a).
    const rules = vcRun(["gh", "api", `repos/${repo}/rules/branches/main`], { cwd: root });
    const types = rules.code === 0 ? JSON.parse(rules.stdout || "[]").map((r) => r.type) : [];
    if (types.includes("pull_request") && types.includes("non_fast_forward")) ok.push("main: changes only through a pull request, no force-push");
    else problems.push("main has no ruleset yet (pull request required, no force-push) — a person imports .github/rulesets/main.json (§3a)");
  } catch (e) {
    problems.push(e.message);
  }
  emit({ status: problems.length ? "incomplete" : "ready", ok, problems }, problems.length ? 1 : 0);
}

cli(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (cmd === "propose") return propose();
  if (cmd === "apply") return apply(flags);
  if (cmd === "check") return check();
  if (cmd === "golden-secret") return goldenSecret(flags);
  throw new Stop("usage: init.mjs <propose|apply|golden-secret|check> …", 3);
});
