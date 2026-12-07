/**
 * fetch-launch.mjs — SessionStart's policy fetch (spec G22): check the vc-secrets task, launch it, bound it, and
 * accept what it fetched only if the plugin accepts the policy (G23).
 *
 * Steps, each with the status it can end in:
 *   1. a pointer is needed (policy.mjs findPointer)                                        → no-pointer
 *   2. the pointer names a GitHub or Azure Repos repository                                → misconfigured
 *   3. the vc-secrets launcher is found — this module's own copy of the resolver vc-init uses
 *      (plugins/vc-init/bridge/vc-secrets-path.mjs), so no VC_SECRETS variable is needed     → no-vc-secrets
 *   4. `<govHome>/bin/fetch-policy.mjs` equals the plugin's scripts/fetch-policy.mjs (sha256); the hook copies it
 *      there when they differ — the hook may write ~/.vc-governance/bin/, the agent may not (G11)  → misconfigured
 *   5. the person's USER declaration file declares the task `vc-governance-policy` with the command exactly
 *      `node <govHome>/bin/fetch-policy.mjs` and the token secret                          → misconfigured
 *   6. the launcher runs the task, bounded by POLICY_FETCH_TIMEOUT_MS; on timeout the launcher gets SIGTERM (its
 *      handler ends the task's own process group, plugins/vc-secrets/lib/launch.mjs:698 spawns the task detached)
 *      and then its group gets SIGKILL                                                      → offline
 *   7. the task's one status line: fetched | no-token | no-access | offline | invalid | misconfigured; a launcher
 *      refusal without a status line is mapped from its stderr (a missing secret → no-token)
 *   8. a fetched policy is validated (policy.mjs validatePolicy) and only then replaces the cache; a refused one
 *      leaves the cache as it was                                                           → invalid
 *
 * Where vc-secrets keeps the user declaration and how a task is declared — read, not guessed:
 *   - user file: plugins/vc-secrets/lib/config.mjs:139 `user: path.join(home, ".claude", CONFIG_NAME)` with
 *     CONFIG_NAME = "vc-secrets.json" (config.mjs:13); README §Declarations, table row `user`.
 *   - a task is `tasks.<name> = { command, args, env }` with env values `secret:<name>` / `oauth:<name>` /
 *     `literal:…` (config.mjs validateLaunchables, :366-418; README §Tasks), run with `vc-secrets task <name>`
 *     (lib/cli.mjs:355), which passes no extra arguments — so the request travels in the environment, which the
 *     task inherits (README: "The child also keeps your ambient environment").
 *   - a project or local declaration of the same name wins the merge (README §Trusting, "A project or local file that
 *     declares a name your user file also declares wins"), and the launcher finds those walking up from its working
 *     directory (config.mjs configPaths :98-143). So the task is launched with its cwd in `<govHome>`, outside any
 *     checkout, and without VC_SECRETS_CONFIG_DIR — the user file's declaration is the one that runs.
 *
 * ACCEPTANCE RUNBOOK (macOS) — cannot be tested here: on macOS vc-secrets reads the token from the login Keychain,
 * an item it wrote itself (`security -i`). Check on a real Mac that the SessionStart fetch raises NO Keychain
 * dialog inside the hook (first run after `vc-secrets set vc-governance-policy-token`, after a plugin update that
 * re-copies fetch-policy.mjs, and after a node upgrade, which changes the binary the Keychain ACL names). If a dialog
 * appears, the hook must still end within its bound: the status is `offline` ("timed out"), the cache stays in force,
 * and nothing is left running (`ps -A | grep fetch-policy` empty). Same check on Linux with the gpg backend and a
 * locked agent (pinentry), where a prompt is equally possible.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { POLICY_FETCH_TIMEOUT_MS } from "./budgets.mjs";
import {
  PLUGIN_ROOT, cacheDir, cacheKey, floor, governanceHome, loadRules, loadSchema, parsePointer, pluginVersion, readCache,
  validatePolicy, writeAtomic, writeCache,
} from "./policy.mjs";
import { REQUEST_ENV, SECRET_NAME, STATUS, TASK_NAME, TOKEN_ENV, parseRepoUrl } from "../../scripts/fetch-policy.mjs";

/** Every status launchFetch() returns. */
export const LAUNCH_STATUS = Object.freeze({
  ...STATUS,
  noVcSecrets: "no-vc-secrets",
  noPointer: "no-pointer",
});

// Own copy of plugins/vc-init/bridge/vc-secrets-path.mjs, which mirrors vc-secrets' scripts/shim-path.mjs
// (CANONICAL_DATA_ID + SHIM). Plugins are self-contained (plugins/CLAUDE.md), so it is copied, not imported.
const DATA_ID = "vc-secrets-ai-tools";
const SHIM = "vc-secrets-shim.mjs";

/** How long the launcher has to end its task after SIGTERM before its group is SIGKILLed. Not a spec number. */
const KILL_GRACE_MS = 500;
/** Output kept from the launcher, per stream — the status line is one short line. */
const OUTPUT_CAP = 64 * 1024;

/** The documented default location of the vc-secrets shim (Claude Code's data directory). */
export function defaultVcSecretsShim(env = process.env) {
  return path.join(env.HOME || os.homedir(), ".claude", "plugins", "data", DATA_ID, SHIM);
}

/**
 * The launcher to use: VC_SECRETS when set (used as is, even when it names a missing file — someone chose it),
 * else the default path when a shim is there.
 * @returns {{ path: string, present: boolean, source: "VC_SECRETS" | "default" | "none" }}
 */
export function vcSecretsShim(env = process.env) {
  if (env.VC_SECRETS) return { path: env.VC_SECRETS, present: existsSync(env.VC_SECRETS), source: "VC_SECRETS" };
  const fallback = defaultVcSecretsShim(env);
  return existsSync(fallback) ? { path: fallback, present: true, source: "default" } : { path: "", present: false, source: "none" };
}

/** The vc-secrets user declaration file (plugins/vc-secrets/lib/config.mjs:139). */
export function userDeclarationFile(home) {
  return path.join(home, ".claude", "vc-secrets.json");
}

/** Where the hook keeps the stable copy of fetch-policy.mjs the task runs. */
export function binPath(govHome) {
  return path.join(govHome, "bin", "fetch-policy.mjs");
}

/** What the person adds to their user declaration file (§10 step 3); governance-check prints it. */
export function expectedDeclaration(govHome) {
  return {
    secrets: { [SECRET_NAME]: { backend: "local" } },
    tasks: { [TASK_NAME]: { command: "node", args: [binPath(govHome)], env: { [TOKEN_ENV]: `secret:${SECRET_NAME}` } } },
  };
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const samePath = (a, b) => {
  const x = path.resolve(a);
  const y = path.resolve(b);
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/**
 * Check the user declaration for the task. `ok: false` carries what is wrong, never a value (the file holds no
 * secret values anyway — only references).
 */
export function checkDeclaration(text, govHome) {
  const want = binPath(govHome);
  const fix = `add to ~/.claude/vc-secrets.json: ${JSON.stringify(expectedDeclaration(govHome))}`;
  let cfg;
  try {
    cfg = JSON.parse(text);
  } catch {
    return { ok: false, message: `the vc-secrets user file is missing or not JSON — ${fix}` };
  }
  const task = cfg?.tasks?.[TASK_NAME];
  if (!task || typeof task !== "object") return { ok: false, message: `the vc-secrets user file declares no task "${TASK_NAME}" — ${fix}` };
  if (task.command !== "node" || !Array.isArray(task.args) || task.args.length !== 1 || typeof task.args[0] !== "string" || !samePath(task.args[0], want)) {
    return { ok: false, message: `task "${TASK_NAME}" must run exactly: node ${want} — it was not run` };
  }
  const env = task.env && typeof task.env === "object" ? task.env : {};
  const keys = Object.keys(env);
  const ref = env[TOKEN_ENV];
  if (keys.length !== 1 || (ref !== `secret:${SECRET_NAME}` && ref !== `oauth:${SECRET_NAME}`)) {
    return { ok: false, message: `task "${TASK_NAME}" must pass only ${TOKEN_ENV}=secret:${SECRET_NAME} (or oauth:${SECRET_NAME}) — it was not run` };
  }
  const kind = ref.startsWith("secret:") ? "secrets" : "oauth";
  if (!cfg?.[kind]?.[SECRET_NAME]) return { ok: false, message: `the vc-secrets user file declares no ${kind === "secrets" ? "secret" : "oauth entry"} "${SECRET_NAME}" — ${fix}` };
  return { ok: true };
}

/** Make `<govHome>/bin/fetch-policy.mjs` byte-equal to the plugin's copy. Returns `{ ok, copied, message? }`. */
export function ensureBin(govHome, root = PLUGIN_ROOT, { write } = {}) {
  const src = readFileSync(path.join(root, "scripts", "fetch-policy.mjs"));
  const want = sha256(src);
  const dst = binPath(govHome);
  let have = null;
  try {
    have = sha256(readFileSync(dst));
  } catch {
    /* absent */
  }
  let copied = false;
  if (have !== want) {
    try {
      (write || writeBin)(dst, src);
      copied = true;
    } catch (e) {
      return { ok: false, copied, message: `cannot write ${dst} (${e.code || "error"})` };
    }
    try {
      have = sha256(readFileSync(dst));
    } catch {
      have = null;
    }
  }
  if (have !== want) return { ok: false, copied, message: `${dst} differs from the plugin's fetch-policy.mjs — the fetch was not run` };
  return { ok: true, copied };
}

function writeBin(dst, buf) {
  writeAtomic(dst, buf);
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
  setTimeout(() => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }, KILL_GRACE_MS).unref();
}

/** Run `node <launcher> task vc-governance-policy` with a bound. Resolves `{ code, stdout, stderr, timedOut }`. */
export function runTask({ launcher, env, cwd, timeoutMs, nodePath = process.execPath }) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const done = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    };
    let child;
    try {
      child = spawn(nodePath, [launcher, "task", TASK_NAME], { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    } catch (e) {
      stderr = String(e?.message || e);
      resolve({ code: null, stdout, stderr, timedOut });
      return;
    }
    child.stdout.on("data", (d) => {
      if (stdout.length < OUTPUT_CAP) stdout += d;
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < OUTPUT_CAP) stderr += d;
    });
    child.stdout.on("error", () => {});
    child.stderr.on("error", () => {});
    child.on("error", (e) => {
      stderr += String(e?.message || e);
      done(null);
    });
    child.on("close", (code) => done(code));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // Never wait on the pipes past the grace: a grandchild holding them must not hold the session.
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        done(null);
      }, KILL_GRACE_MS * 2).unref();
    }, timeoutMs);
  });
}

function lastJsonLine(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).reverse();
  for (const l of lines) {
    try {
      const o = JSON.parse(l);
      if (o && typeof o.status === "string") return o;
    } catch {
      /* not ours */
    }
  }
  return null;
}

const firstLine = (s) => String(s || "").split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.slice(0, 200) || "";

/** Map a launcher that printed no status line to a status, from its stderr. */
function fromLauncherError(stderr) {
  const esc = SECRET_NAME.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  if (new RegExp(`(secret|oauth[^"]*)\\s+"${esc}"[^\\n]*(not found|not set|not signed in|no token|login)`, "i").test(stderr)) {
    return { status: LAUNCH_STATUS.noToken, message: `no token — store it with: vc-secrets set ${SECRET_NAME}` };
  }
  return { status: LAUNCH_STATUS.misconfigured, message: `vc-secrets refused the task: ${firstLine(stderr) || "no output"}` };
}

/**
 * The SessionStart fetch. Never throws; always returns `{ status, message }` (plus `commit` when fetched).
 *
 * @param {object} o
 * @param {{url, ref, path}|null} o.pointer  from findPointer(); null ⇒ no-pointer
 * @param {string} [o.home]       the user's home (default $HOME)
 * @param {string} [o.govHome]    default $VC_GOVERNANCE_HOME or <home>/.vc-governance
 * @param {object} [o.env]        the environment (default process.env)
 * @param {string} [o.root]       the plugin root
 * @param {number} [o.timeoutMs]  default POLICY_FETCH_TIMEOUT_MS
 * @param {Function} [o.writeBin] tests only: replaces the writer of the stable copy
 */
export async function launchFetch({ pointer, home, govHome, env = process.env, root = PLUGIN_ROOT, timeoutMs = POLICY_FETCH_TIMEOUT_MS, floor: fl, rules, pluginVersion: pv, writeBin: writer } = {}) {
  try {
    if (!pointer) return { status: LAUNCH_STATUS.noPointer, message: "no .claude/vc-governance.json — the built-in floor is in force" };
    let ptr;
    try {
      ptr = parsePointer({ policy: pointer });
    } catch (e) {
      return { status: LAUNCH_STATUS.misconfigured, message: `the policy pointer is not valid (${e.message})` };
    }
    if (!parseRepoUrl(ptr.url)) return { status: LAUNCH_STATUS.misconfigured, message: "the policy URL is not a GitHub or Azure Repos repository URL" };
    const userHome = home || env.HOME || env.USERPROFILE || os.homedir();
    const gHome = govHome || governanceHome({ ...env, HOME: userHome });

    const launcher = vcSecretsShim({ ...env, HOME: userHome });
    if (!launcher.present) {
      return { status: LAUNCH_STATUS.noVcSecrets, message: launcher.source === "VC_SECRETS" ? `VC_SECRETS names ${launcher.path}, which does not exist` : "the vc-secrets launcher was not found — install vc-secrets and run its install skill" };
    }
    const bin = ensureBin(gHome, root, { write: writer });
    if (!bin.ok) return { status: LAUNCH_STATUS.misconfigured, message: bin.message };
    let declText = "";
    try {
      declText = readFileSync(userDeclarationFile(userHome), "utf8");
    } catch {
      declText = "";
    }
    const decl = checkDeclaration(declText, gHome);
    if (!decl.ok) return { status: LAUNCH_STATUS.misconfigured, message: decl.message };

    const key = cacheKey(ptr.url, ptr.ref, ptr.path);
    const staging = path.join(cacheDir(gHome, key), "incoming.json");
    rmSync(staging, { force: true });
    const childEnv = { ...env, HOME: userHome, VC_GOVERNANCE_HOME: gHome, [REQUEST_ENV]: JSON.stringify({ ...ptr, out: staging, timeoutMs }) };
    delete childEnv.VC_SECRETS_CONFIG_DIR;
    delete childEnv[TOKEN_ENV];
    const r = await runTask({ launcher: launcher.path, env: childEnv, cwd: gHome, timeoutMs });
    if (r.timedOut) {
      rmSync(staging, { force: true });
      return { status: LAUNCH_STATUS.offline, message: `the fetch timed out after ${timeoutMs} ms — the cache stays in force` };
    }
    const line = lastJsonLine(r.stdout);
    if (!line) return fromLauncherError(r.stderr);
    if (line.status !== STATUS.fetched) {
      const known = Object.values(LAUNCH_STATUS).includes(line.status) ? line.status : LAUNCH_STATUS.misconfigured;
      return { status: known, message: String(line.message || known).slice(0, 300) };
    }
    return promote({ gHome, key, staging, root, fl, rules, pv });
  } catch (e) {
    return { status: LAUNCH_STATUS.misconfigured, message: `the policy fetch failed (${e?.code || e?.name || "error"})` };
  }
}

/** Validate the staged policy (G23) and, only if it is accepted, make it the cache. The staging file is removed. */
export function promote({ gHome, key, staging, root = PLUGIN_ROOT, fl, rules, pv }) {
  let staged;
  try {
    staged = JSON.parse(readFileSync(staging, "utf8"));
  } catch {
    return { status: LAUNCH_STATUS.invalid, message: "the fetch reported success but left no readable policy — the cache was not changed" };
  } finally {
    rmSync(staging, { force: true });
  }
  const v = validatePolicy(staged?.policy, fl || floor(root), {
    pluginVersion: pv === undefined ? pluginVersion(root) : pv,
    rules: rules === undefined ? loadRules(root) : rules,
    schema: loadSchema(root),
  });
  if (!v.ok) {
    const kept = readCache(gHome, key) ? "the last fetched policy stays in force" : "the built-in floor stays in force";
    return { status: LAUNCH_STATUS.invalid, message: `the fetched policy is refused (${v.refused}: ${v.reason}) — ${kept}` };
  }
  writeCache(gHome, key, staged.policy, staged.meta || {});
  return { status: LAUNCH_STATUS.fetched, message: `policy fetched${staged.meta?.commit ? ` at ${String(staged.meta.commit).slice(0, 12)}` : ""}`, commit: staged.meta?.commit ?? null, warnings: v.warnings };
}
