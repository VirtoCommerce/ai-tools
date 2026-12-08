// scripts/lib/core.mjs — where things are, the profile block, the load model, the chain state, the bridge call.
//
// The plugin's working folder is the HARNESS CLONE (spec §2.4): outputRoot() = VC_FIX_HOME || cwd, as in every
// vc-* plugin (plugins/CLAUDE.md), so model.json, the scripts and the run folders are at hand. pluginRoot() is the
// plugin's own read-only install. Node built-ins only; nothing here holds a secret.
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

/**
 * The `loadtest` block of project-profile.json (vc-init writes it through profile-set.mjs; spec §2.4). No profile
 * ⇒ STOP with "run /project-init", as every plugin that depends on vc-init does (VCST-6402).
 */
export function readLoadtestProfile(root = outputRoot()) {
  const p = process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json");
  const profile = readJson(p);
  if (!profile) throw new Stop(`no project-profile.json in ${root} — run /project-init (vc-init) in the harness clone, then /loadtest-init`, 2);
  if (!profile.loadtest || !Object.keys(profile.loadtest).length) throw new Stop("project-profile.json has no loadtest block — run /loadtest-init", 2);
  return { profile, loadtest: profile.loadtest };
}

/**
 * The harness base branch runs are dispatched from: `main`, or the profile's `loadtest.baseRef` (test mode — the
 * harness PR not merged yet). Only a name: the dispatch tool runs from its trusted pin and refuses a sha that is not
 * that branch's head, so a profile edited by hand cannot move a run to another branch. Never official (§3).
 */
export function harnessBaseRef(root = outputRoot()) {
  const profile = readJson(process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json"));
  return profile?.loadtest?.baseRef || "main";
}

/** The harness's own model helpers (canonical form, profile resolution) — one implementation, k6's. */
export async function harnessModelLib(root = outputRoot()) {
  const lib = harness.modelLib(root);
  if (!existsSync(lib)) throw new Stop(`${lib} is missing — is ${root} the vc-loadtests harness clone on a branch with VCST-6059?`, 2);
  return import(pathToFileURL(lib).href);
}

/** model.json, validated by the harness's own rules, plus its two version hashes (spec §2.4). */
export async function loadModel(root = outputRoot(), file = harness.model(root)) {
  const model = readJson(file);
  if (!model) throw new Stop(`${file} is missing — the load model lives in the harness (spec §2.4)`, 2);
  const lib = await harnessModelLib(root);
  const errors = lib.validateModel(model);
  if (errors.length) throw new Stop(`model.json is invalid:\n  - ${errors.join("\n  - ")}`, 3);
  const short = (v) => createHash("sha256").update(lib.canonical(v), "utf8").digest("hex").slice(0, 8);
  return {
    model,
    lib,
    modelVersion: short(model.groups),
    profileVersion: (name) => short(model.profiles[lib.resolveProfileName(model, name)]),
    resolveProfile: (name) => lib.resolveProfileName(model, name),
  };
}

// ── chain state (.vc-loadtest/state.json, spec §3: a repeated /loadtest continues from the first unfinished step) ──

export const CHAIN_STEPS = Object.freeze(["script", "stand", "run", "report"]);

export function readState(root = outputRoot()) {
  return readJson(harness.state(root), { schemaVersion: 1, chain: null, runs: {} });
}

export function updateState(mutate, root = outputRoot()) {
  const state = readState(root);
  mutate(state);
  state.updatedAt = new Date().toISOString();
  writeJson(harness.state(root), state);
  return state;
}

// ── the bridge ──

/** `node "$VC_RUN" <tool> …`, capturing output. VC_RUN is set by vc-init (/project-init writes it into settings). */
export function vcRun(args, { input, cwd = outputRoot(), env = process.env, timeoutMs = 600000 } = {}) {
  const shim = env.VC_RUN;
  if (!shim) throw new Stop("VC_RUN is not set — run /project-init --check (vc-init installs the $VC_RUN bridge), then restart Claude Code", 2);
  const r = spawnSync(process.execPath, [shim, ...args], { cwd, env, input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs });
  return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
}

/** The same, parsing the last JSON object a `--json` tool printed; a non-zero exit becomes a Stop. */
export function vcRunJson(args, opts) {
  const r = vcRun(args, opts);
  const text = r.stdout.trim();
  // A tool's stdout is one JSON document (its emit()); anything else is a fault reported with stderr.
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (r.code !== 0) throw new Stop(`${args[0]} ${args[1] ?? ""} failed (exit ${r.code}): ${(parsed && parsed.error) || r.stderr.trim().split("\n").pop() || "no output"}`, r.code === 64 ? 3 : 1);
  return parsed;
}

/** A run id the plugin generates (spec §6): sortable, unique per launch. */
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
