// scripts/lib/core.mjs — where things are, the settings, the load model, the chain state, the bridge call.
//
// The plugin's working folder is the HARNESS CLONE that /loadtest-init made (the project folder): outputRoot() =
// VC_FIX_HOME || cwd, as in every vc-* plugin (plugins/CLAUDE.md). pluginRoot() is the plugin's own read-only
// install. Every token-holding call goes through vc-init's $VC_RUN bridge. Node built-ins only; nothing here holds
// a secret.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const pluginRoot = () => process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const outputRoot = () => resolve(process.env.VC_FIX_HOME || process.cwd());

/** Paths inside the harness clone. */
export const harness = {
  model: (root = outputRoot()) => join(root, "K6_Platform", "load-tests", "model.json"),
  modelLib: (root = outputRoot()) => join(root, "K6_Platform", "load-tests", "lib", "model.js"),
  loadTests: (root = outputRoot()) => join(root, "K6_Platform", "load-tests"),
  state: (root = outputRoot()) => join(root, ".vc-loadtest", "state.json"),
  stateDir: (root = outputRoot()) => join(root, ".vc-loadtest"),
  runs: (root = outputRoot()) => join(root, "test-results"),
};

/** A stop the caller turns into one line and an exit code (2 = setup missing, 3 = refused, 1 = failed). */
export class Stop extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const readJson = (p, fallback = null) => {
  try {
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback;
  } catch (e) {
    throw new Stop(`${p} is not valid JSON (${e.message})`);
  }
};
/** Write JSON atomically (temp + rename): a crash mid-write never leaves half a state file. */
export function writeJson(p, value) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, p);
}

/** Where the deployment profile is: PROJECT_PROFILE_PATH, else <root>/project-profile.json. */
export const profilePath = (root = outputRoot()) => process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json");

/**
 * vc-loadtest's settings: the `loadtest` block of project-profile.json, written by /loadtest-init through vc-init's
 * profile-set.mjs — { repo: { host, url, name }, stand: { url, adminLogin, name } }. A short profile made for another
 * plugin, or no block, is a STOP with "run /loadtest-init".
 */
export function readSettings(root = outputRoot()) {
  const p = profilePath(root);
  const raw = readJson(p);
  if (!raw) throw new Stop(`no project-profile.json in ${root} — run /loadtest-init`, 2);
  if (raw.onboarding?.complete === false && raw.onboarding.by !== "loadtest") throw new Stop(`${p} is a short profile set up for ${raw.onboarding.by || "another plugin"} — run /project-init (vc-init) to complete it, then /loadtest-init`, 2);
  const lt = raw.loadtest;
  if (!lt?.repo?.name) throw new Stop("project-profile.json has no loadtest block (or no repository in it) — run /loadtest-init", 2);
  if (lt.repo.host && lt.repo.host !== "github") throw new Stop(`the harness is on ${lt.repo.host}: running the load there is not built yet (GitHub Actions only)`, 2);
  return lt;
}

/** The harness's own model helpers (canonical form, modelVersionInput, profile resolution) — one implementation, k6's. */
export async function harnessModelLib(root = outputRoot()) {
  const lib = harness.modelLib(root);
  if (!existsSync(lib)) throw new Stop(`${lib} is missing — this folder is not a harness clone with the vc-loadtest contract (model.json + lib/model.js); run /loadtest-init`, 2);
  return import(pathToFileURL(lib).href);
}

/**
 * What modelVersion hashes, by the harness's own lib/model.js: `modelVersionInput(model)` (harness v2, D-069: groups,
 * methodology and data together); a lib/model.js without it is the old harness, which hashed the groups alone.
 */
export const versionInput = (lib, model) => (typeof lib.modelVersionInput === "function" ? lib.modelVersionInput(model) : model.groups);

/**
 * What the history line's loadVersion hashes (D-088): the load itself — methodology, data, the account pool and each
 * group's share — and not the steps or the requests, which a script update changes almost every sprint.
 */
export const loadInput = (model) => ({
  methodology: model.methodology ?? null,
  data: model.data ?? null,
  accounts: model.accounts ?? null,
  shares: Object.fromEntries(Object.entries(model.groups || {}).map(([g, v]) => [g, v?.share ?? null])),
});

/** model.json, validated by the harness's own rules, plus its version hashes. */
export async function loadModel(root = outputRoot(), file = harness.model(root)) {
  const model = readJson(file);
  if (!model) throw new Stop(`${file} is missing — the load model lives in the harness`, 2);
  const lib = await harnessModelLib(root);
  const errors = lib.validateModel(model);
  if (errors.length) throw new Stop(`model.json is invalid:\n  - ${errors.join("\n  - ")}`, 3);
  const short = (v) => createHash("sha256").update(lib.canonical(v), "utf8").digest("hex").slice(0, 8);
  return {
    model,
    lib,
    modelVersion: short(versionInput(lib, model)),
    loadVersion: short(loadInput(model)),
    profileVersion: (name) => short(model.profiles[lib.resolveProfileName(model, name)]),
    resolveProfile: (name) => lib.resolveProfileName(model, name),
  };
}

/**
 * The two version hashes of ANY model object, by the harness's own canonical form — what classifyBranchDiff needs to
 * say whether a branch opens a new history line: model → { modelVersion, loadVersion, profiles: { name: profileVersion } }.
 */
export async function harnessVersions(root = outputRoot()) {
  const lib = await harnessModelLib(root);
  const short = (v) => createHash("sha256").update(lib.canonical(v), "utf8").digest("hex").slice(0, 8);
  return (model) => ({ modelVersion: short(versionInput(lib, model)), loadVersion: short(loadInput(model)), profiles: Object.fromEntries(Object.entries(model.profiles || {}).map(([k, v]) => [k, short(v)])) });
}

// ── chain state (.vc-loadtest/state.json: a repeated /loadtest continues from the first unfinished step) ──

export const CHAIN_STEPS = Object.freeze(["script", "data", "run", "report"]); // D-033: the stand is prepared after the script, before the run

export function readState(root = outputRoot()) {
  return readJson(harness.state(root), { schemaVersion: 1, chain: null, script: null, runs: {} });
}

export function updateState(mutate, root = outputRoot()) {
  const state = readState(root);
  state.runs ||= {};
  mutate(state);
  state.updatedAt = new Date().toISOString();
  writeJson(harness.state(root), state);
  return state;
}

// ── the bridge ──

/** vc-init's installed $VC_RUN shim (its scripts/install-bridge.mjs puts it there). */
export const defaultVcRun = (env = process.env) => join(env.HOME || env.USERPROFILE || "", ".claude", "plugins", "data", "vc-init-ai-tools", "vc-run.mjs");

/** `node "$VC_RUN" <tool> …`, capturing output. */
export function vcRun(args, { input, cwd = outputRoot(), env = process.env, timeoutMs = 600000 } = {}) {
  const shim = env.VC_RUN || (existsSync(defaultVcRun(env)) ? defaultVcRun(env) : "");
  if (!shim) throw new Stop("the $VC_RUN bridge is not installed — install the vc-init plugin, restart Claude Code, then /loadtest-init", 2);
  const r = spawnSync(process.execPath, [shim, ...args], { cwd, env, input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs });
  return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
}

/** The same, parsing the one JSON document a tool printed; a non-zero exit becomes a Stop (64 = the bridge refused). */
export function vcRunJson(args, opts) {
  const r = vcRun(args, opts);
  const text = r.stdout.trim();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (r.code !== 0) throw new Stop(`${args[0]} ${args[1] ?? ""} failed (exit ${r.code}): ${(parsed && parsed.error) || r.stderr.trim().split("\n").pop() || "no output"}`, r.code === 64 || r.code === 3 ? 3 : 1);
  return parsed;
}

/** `gh` through the bridge, JSON out. */
export function ghJson(args, root = outputRoot()) {
  const r = vcRun(["gh", ...args], { cwd: root });
  if (r.code !== 0) throw new Stop(`gh ${args.slice(0, 2).join(" ")} failed: ${r.stderr.trim().split("\n").pop()}`);
  return JSON.parse(r.stdout || "null");
}

/** The harness repository's default branch — the only base a run starts from (D-043: no test mode). */
export function baseBranch(repo, root = outputRoot()) {
  const b = ghJson(["api", `repos/${repo}`], root)?.default_branch;
  if (!b) throw new Stop(`cannot read the default branch of ${repo}`, 2);
  return b;
}

/** The head sha of a branch of the harness repository, read on GitHub (what CI will check out). */
export function branchHead(repo, branch, root = outputRoot()) {
  return ghJson(["api", `repos/${repo}/commits/${encodeURIComponent(branch).replace(/%2F/g, "/")}`], root).sha;
}

/** A run id the plugin generates: sortable, unique per launch. */
export function newRunId(profile, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
  return `lt-${profile}-${stamp}-${Math.random().toString(16).slice(2, 6)}`;
}

/** Print one JSON report and exit — the shape every plugin CLI uses. */
export function emit(report, code = 0) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(code);
}

/** Run a CLI main(), turning a Stop into one JSON line and its exit code. */
export async function cli(main) {
  try {
    await main();
  } catch (e) {
    if (e instanceof Stop) emit({ status: "stopped", error: e.message }, e.code);
    emit({ status: "error", error: e?.stack || String(e) }, 1);
  }
}

/** Minimal --flag value / --flag parser for the plugin's CLIs. */
export function parseFlags(argv, { bool = [] } = {}) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const eq = a.indexOf("=");
    const name = (eq === -1 ? a.slice(2) : a.slice(2, eq)).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (eq !== -1) out[name] = a.slice(eq + 1);
    else if (bool.includes(a.slice(2))) out[name] = true;
    else {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Stop(`${a} needs a value`, 3);
      out[name] = v;
      i++;
    }
  }
  return out;
}
