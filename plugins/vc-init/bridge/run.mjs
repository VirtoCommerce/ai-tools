/**
 * bridge/run.mjs — the $VC_RUN dispatcher: how a process gets a GitHub / Azure DevOps / Jira token.
 *
 * No token sits in a project file (VCST-6402). A PAT is stored by vc-secrets, and a process receives
 * it only by being launched through here:
 *
 *   node "$VC_RUN" gh pr create --title …            # GitHub CLI
 *   node "$VC_RUN" git-gh -C .fix-workspace/repo push origin HEAD
 *   node "$VC_RUN" git-ado clone https://dev.azure.com/org/proj/_git/repo
 *   node "$VC_RUN" ado comment --id 967 --text-file body.txt     # vc-fix qa-fix-routing/ado.mjs
 *   node "$VC_RUN" jira comment --key ABC-1 --text-file body.md  # vc-fix qa-fix-routing/jira.mjs
 *   node "$VC_RUN" deliver --confirm < struct.json              # vc-fix vc-self-check/deliver.mjs
 *   node "$VC_RUN" onboard verify-access                         # vc-init's own onboarding scripts
 *   node "$VC_RUN" playwright chrome                             # a Playwright MCP lane (.mcp.json, option B)
 *   node "$VC_RUN" loadtest-dispatch run --profile smoke …       # vc-loadtest scripts/tools/*.mjs, with the
 *   node "$VC_RUN" loadtest-stand check --profile sprint-closed  #   pins of their trusted task (VCST-6073) and
 *   node "$VC_RUN" loadtest-publish comment --key ABC-1 …        #   no session fallback
 *
 * Two sides, one file:
 *
 * OUTER (what the caller runs; holds no secret). Checks the command line against allowlist.mjs, then
 *   decides the route from the project's vc-secrets declaration: when the task `vc-init-<group>` is
 *   declared — written by write-secrets-decl.mjs for every axis the operator chose a PAT for — it runs
 *   `node "$VC_SECRETS" task vc-init-<group>` with the command line in VC_RUN_ARGV. vc-secrets
 *   resolves the secret and starts the INNER side. With no such task the axis uses a session login
 *   (`gh auth login`, `az login`, Atlassian OAuth) and the tool runs directly, with nothing injected.
 *   The prompt idiom is the same either way, so a prompt never has to know which one it is on.
 *
 * INNER (`--inner <group>`, started only by the trusted declaration). Re-checks the command line —
 *   the authoritative check, since the caller wrote VC_RUN_ARGV — refuses a tool from another group,
 *   builds the child's environment from an allowlist of keys plus the group's secrets, configures git
 *   with a host-pinned credential helper and no hooks, and passes the child's stdout and stderr
 *   through a redactor that masks every spelling of the secrets.
 *
 * PASSWORDS (option B, skills/project-init/lib/passwords.mjs). Test-user passwords live in vc-secrets
 *   per environment. `onboard` routes to the task `vc-init-onboard.<env>` of the current env (TEST_ENV)
 *   when it is declared, so the onboarding scripts' API logins get that env's passwords; `playwright
 *   <lane>` — the command .mcp.json gives a lane — runs the vc-secrets server `playwright-<lane>.<env>`,
 *   whose inner side is `--playwright` (bridge/playwright-mcp.mjs, the passwords in memory only).
 *
 * Exit codes: the child's own, or 64 refused by the allowlist, 69 the bridge's prerequisites are
 * missing (vc-secrets, vc-fix, a declared secret), 70 an internal error, 78 a host-governed project
 * (project-profile.json governance — the host plugin's MCP servers do this job; nothing runs here).
 */
import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { GROUPS, LOADTEST_GROUPS, RUN_DIRS, checkArgv, checkPinnedRef, checkPlaywright, groupOf, parsePins, runPathValues, toolInGroup } from "./allowlist.mjs";
import { createRedactor } from "./redact.mjs";
import { resolvePluginFile, resolvePluginRoot, selfRoot } from "./resolve-plugin.mjs";
import { vcSecretsShim } from "./vc-secrets-path.mjs";
import { checkRunnerFiles, findPlaywright, runnerCommand, runnerEnvAllowed } from "./runner.mjs";
import { currentEnv, declaredPasswords, envFilePasswordValues, isPasswordName, laneServer, laneServerAllEnvs, onboardTask, runnerTask, storePasswordValues } from "../skills/project-init/lib/passwords.mjs";
import { launchFirst } from "./lane-launch.mjs";

export const EX_REFUSED = 64;
export const EX_UNAVAILABLE = 69;
export const EX_SOFTWARE = 70;
export const EX_CONFIG = 78;

/** Which host server role a bridge tool's job belongs to on a host-governed project. */
const HOST_ROLE = Object.freeze({ gh: "github", "git-gh": "github", deliver: "github", ado: "tracker", "git-ado": "codeHost", jira: "tracker", onboard: "tracker", playwright: "browsers", runner: "browsers" });

/**
 * The nearest project-profile.json's `governance` block (PROJECT_PROFILE_PATH, VC_FIX_HOME, then the cwd
 * and its parents), or null. Read-only; an unreadable profile reads as not governed — the scripts the
 * bridge launches stop on it themselves.
 */
export function findGovernance(start = process.cwd(), { useEnv = true } = {}) {
  const found = findProfile(start, { useEnv });
  return found ? found.profile.governance || null : null;
}

/**
 * The nearest project-profile.json, found as findGovernance finds it: { path, profile }, or null when
 * there is none or it does not parse. `walk: false` reads `start` itself only (the runner's inner side:
 * the declared project's own profile, never a parent folder's).
 */
export function findProfile(start = process.cwd(), { useEnv = true, walk = true } = {}) {
  const candidates = [];
  // The inner side passes useEnv:false and the declarations root: the caller sets those variables.
  if (useEnv && process.env.PROJECT_PROFILE_PATH) candidates.push(process.env.PROJECT_PROFILE_PATH);
  if (useEnv && process.env.VC_FIX_HOME) candidates.push(join(resolve(process.env.VC_FIX_HOME), "project-profile.json"));
  let dir = resolve(start);
  for (let i = 0; i < (walk ? 12 : 1); i++) {
    candidates.push(join(dir, "project-profile.json"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const profile = JSON.parse(readFileSync(p, "utf8"));
      return profile && typeof profile === "object" ? { path: p, profile } : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The refusal for a host-governed project (VCST-6402 step 8), or null when the project is not one.
 * There, the client's governance plugin owns every MCP server and secret: no tool of ours may carry a
 * token, and nothing falls back to .env.local, a PAT or `az login`. Pure.
 */
export function hostRefusal(tool, governance) {
  if (!governance || (governance.secrets !== "host" && !governance.host)) return null;
  // vc-loadtest needs its own bridge tools (pinned dispatch, the stand's passwords): no host server stands in for them.
  if (LOADTEST_GROUPS.includes(groupOf(tool))) return `host-governed project: vc-loadtest does not run here — its ${tool} tool needs vc-init's own bridge task, and the host plugin's servers replace that bridge`;
  const role = HOST_ROLE[tool] || "tracker";
  const server = governance.servers?.[role] || "(none mapped)";
  return `host-governed project: use the ${server} MCP server from ${governance.host || "the host plugin"} (see project-profile.json governance.servers) — ${tool} does not run through $VC_RUN here`;
}

/**
 * The env vars each group's secret arrives in (the task declaration binds them to `secret:<name>`).
 * GitHub's token has two names, both bound to github-pat: a declaration written before GITHUB_TOKEN
 * existed carries only GITHUB_FIX_BUGS_TOKEN, one written after the old name is dropped will carry
 * only GITHUB_TOKEN — either alone is the whole secret.
 */
export const GROUP_SECRETS = Object.freeze({
  github: ["GITHUB_FIX_BUGS_TOKEN", "GITHUB_TOKEN"],
  ado: ["ADO_PAT"],
  jira: ["JIRA_API_TOKEN"],
  onboard: ["GITHUB_FIX_BUGS_TOKEN", "GITHUB_TOKEN", "ADO_PAT", "JIRA_API_TOKEN"],
  // Test-user passwords only, never a token (B10): buildInnerEnv takes them by name.
  runner: [],
  // vc-loadtest (VCST-6073): dispatch and publish re-bind the stored github-pat / jira-token; the stand task
  // holds the stand's admin password, the load accounts' password and the golden Inventory ZIP's password
  // (optional: only a restore of an encrypted golden needs it), and nothing else.
  "loadtest-dispatch": ["GITHUB_FIX_BUGS_TOKEN", "GITHUB_TOKEN"],
  loadtest: ["LOADTEST_ADMIN_PASSWORD", "LOADTEST_ACCOUNT_PASSWORD", "LOADTEST_GOLDEN_PASSWORD"],
  "loadtest-publish": ["JIRA_API_TOKEN"],
});

/** The stand task's secrets it cannot start without; the golden password is needed only by a restore. */
export const LOADTEST_REQUIRED = Object.freeze(["LOADTEST_ADMIN_PASSWORD", "LOADTEST_ACCOUNT_PASSWORD"]);

/** The env var through which the inner side hands a loadtest script the pins of its trusted task. */
export const PINS_ENV = "VC_LOADTEST_PINS";

/** The vc-loadtest script each loadtest tool runs (resolved from the vc-loadtest install). */
export const LOADTEST_SCRIPTS = Object.freeze({
  "loadtest-dispatch": "scripts/tools/dispatch.mjs",
  "loadtest-stand": "scripts/tools/stand.mjs",
  "loadtest-publish": "scripts/tools/publish.mjs",
});

/** The vc-secrets task name for a group. */
export const taskName = (group) => `vc-init-${group}`;

/**
 * Environment keys the inner side passes to its child. Everything else the caller had — including any
 * credential exported in the shell — is dropped. Names are matched case-insensitively (Windows keeps
 * `Path`, `SystemRoot`, … in mixed case).
 */
// Not kept, on purpose: the custom-CA variables (a caller-chosen CA would let it read the TLS traffic
// that carries the token — the proxy variables stay, a proxy cannot read TLS without a trusted CA);
// GH_CONFIG_DIR / GIT_CONFIG_* (the bridge gives gh and git its own empty configuration, below);
// VC_FIX_HOME / PROJECT_PROFILE_PATH (the bridge sets them to the declarations' project, so the caller
// cannot choose the profile a token-holding script takes its host from).
const ENV_KEEP = [
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "OS", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS",
  "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "COMMONPROGRAMFILES",
  "USERNAME", "USER", "LOGNAME", "SHELL", "TEMP", "TMP", "TMPDIR", "LANG", "LANGUAGE", "TERM", "TZ", "NO_COLOR", "FORCE_COLOR",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY",
  "XDG_CACHE_HOME", "XDG_DATA_HOME", "AZURE_CONFIG_DIR", "GIT_EXEC_PATH",
  "TEST_ENV", "CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "HOST_SESSION_ID",
  // Identifiers only. Anything that names a HOST (JIRA_BASE_URL, ADO_ORG, …) is deliberately not
  // passed: the child reads those from the profile and the .env files, so a caller cannot point a
  // token-holding script at another server by exporting a variable.
  "JIRA_EMAIL", "JIRA_USER",
];
const ENV_KEEP_PREFIX = ["LC_"];

/**
 * Build the inner child's environment: kept keys + this group's secrets + the bridge's own settings.
 * `projectRoot` — the declarations' directory: the profile and the env files the child reads come from
 * there, whatever the caller exported. `ghConfigDir` / `gitGlobalConfig` — an empty gh config directory
 * and an empty global git config the bridge owns, so neither tool reads configuration the caller chose.
 */
export function buildInnerEnv(source, group, { nodePath = process.execPath, helperPath = join(selfRoot(), "bridge", "git-credential.mjs"), projectRoot, ghConfigDir, gitGlobalConfig } = {}) {
  const keep = new Set(ENV_KEEP);
  const env = {};
  for (const [k, v] of Object.entries(source)) {
    const up = k.toUpperCase();
    if (keep.has(up) || ENV_KEEP_PREFIX.some((p) => up.startsWith(p))) env[k] = v;
  }
  const secrets = {};
  for (const name of GROUP_SECRETS[group] || []) {
    if (typeof source[name] === "string" && source[name].length) secrets[name] = source[name];
  }
  // onboard also logs in over the API: the `vc-init-onboard.<env>` task injects that env's passwords;
  // the runner's `vc-init-runner.<env>` task injects nothing else.
  if (group === "onboard" || group === "runner") {
    for (const [name, v] of Object.entries(source)) if (isPasswordName(name) && typeof v === "string" && v.length) secrets[name] = v;
  }
  // Playwright's own browser location: not a credential, and `runner playwright` fails without it.
  if (group === "runner") {
    for (const [k, v] of Object.entries(source)) if (k.toUpperCase() === "PLAYWRIGHT_BROWSERS_PATH") env[k] = v;
  }
  Object.assign(env, secrets);
  const githubToken = secrets.GITHUB_FIX_BUGS_TOKEN || secrets.GITHUB_TOKEN;
  if (githubToken) env.GH_TOKEN = githubToken;
  if (secrets.ADO_PAT) env.ADO_AUTH = "pat";
  Object.assign(env, {
    VC_BRIDGE: "1",
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    // An empty askpass is "none": git then neither prompts nor runs a repository's core.askPass.
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
  }, gitConfigEnv({ nodePath, helperPath }));
  // What came from vc-secrets, and for which env: the env loader puts back exactly these, and a password only for
  // that env (scripts/lib/load-layered-env.mjs) — a child that switches env inherits them too.
  env.VC_BRIDGE_SECRETS = Object.keys(secrets).sort().join(",");
  if (source.TEST_ENV) env.VC_BRIDGE_ENV = source.TEST_ENV;
  if (projectRoot) Object.assign(env, { VC_FIX_HOME: projectRoot, PROJECT_PROFILE_PATH: join(projectRoot, "project-profile.json") });
  if (ghConfigDir) env.GH_CONFIG_DIR = ghConfigDir;
  if (gitGlobalConfig) env.GIT_CONFIG_GLOBAL = gitGlobalConfig;
  return { env, secrets };
}

/**
 * Whether a run-folder argument of a loadtest command leaves the project's run folders: null when every one stays
 * inside, else the refusal. isRunPath judged the strings; this judges where they lead. Each value is resolved against
 * the project root — the tool runs there too (inner side), so the file checked is the file the tool opens. The deepest
 * existing ancestor goes through realpath (a file `--out` is about to create need not exist), and the result must lie
 * under `<root>/test-results` or `<root>/.vc-loadtest`, the run folders themselves taken as they are, never followed.
 * Refused as well: a symlink whose target is missing (writing through it would create the target outside), an
 * existing file with more than one hard link (its other name may be `.env.local`), and — for a value that is an
 * existing directory (`--state-dir`), whose files the tool opens itself — any symlink or such file inside it.
 *
 * Not closed: a link swapped in between this check and the tool's open by a process running alongside (a loop of
 * `ln -sfn`). The check stops a link planted by one command before the call; a concurrent swap is the race README
 * §Scope leaves to the operating system's own boundary.
 */
export const RUN_DIR_SCAN_LIMIT = 5000;

export function runPathEscape(values, root, { realpath = realpathSync.native, lstat = lstatSync, readdir = readdirSync, scanLimit = RUN_DIR_SCAN_LIMIT } = {}) {
  const missing = (e) => e?.code === "ENOENT" || e?.code === "ENOTDIR";
  const real = (p) => {
    try {
      return realpath(p);
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  };
  const linkHere = (p) => {
    try {
      return lstat(p).isSymbolicLink();
    } catch (e) {
      if (missing(e)) return false;
      throw e;
    }
  };
  const rootReal = realpath(root);
  const allowed = RUN_DIRS.map((d) => join(rootReal, d.replace(/[\\/]+$/, "")));
  for (const value of values) {
    let probe = resolve(rootReal, value);
    const tail = [];
    let found = real(probe);
    while (found === null) {
      if (linkHere(probe)) return `${value}: ${probe} is a link to a missing target — writing through it would create the target elsewhere`;
      tail.unshift(basename(probe));
      const up = dirname(probe);
      if (up === probe) return `${value}: no part of the path exists`;
      probe = up;
      found = real(probe);
    }
    const full = join(found, ...tail);
    if (!allowed.some((d) => full.startsWith(d + sep))) return `${value} leads to ${full}, outside the project's ${RUN_DIRS.join(" and ")} — a link out of a run folder is refused`;
    if (tail.length === 0) {
      const st = lstat(full);
      if (st.isFile() && st.nlink > 1) return `${value} has ${st.nlink} hard links — another name of the same file may be outside the run folders`;
      if (st.isDirectory()) {
        // The tool opens the files inside by itself: none may be a link, nor a file with another name.
        const stack = [full];
        let seen = 0;
        while (stack.length) {
          const dir = stack.pop();
          for (const name of readdir(dir)) {
            if (++seen > scanLimit) return `${value} holds more than ${scanLimit} entries — too many to check; use a fresh run folder`;
            const p = join(dir, name);
            const e = lstat(p);
            if (e.isSymbolicLink()) return `${value} contains a link, ${p} — a run folder a tool reads or writes holds no links`;
            if (e.isFile() && e.nlink > 1) return `${value} contains ${p} with ${e.nlink} hard links — another name of the same file may be outside the run folders`;
            if (e.isDirectory()) stack.push(p);
          }
        }
      }
    }
  }
  return null;
}

/**
 * The inner child's environment for a group whose trusted task gave `pins` (parsePins; null for a non-loadtest
 * group): buildInnerEnv, then the pins as VC_LOADTEST_PINS — set by the bridge AFTER buildInnerEnv dropped every
 * caller key outside ENV_KEEP, so a pin the caller exported never reaches the script.
 */
export function innerEnv(source, group, pins, opts = {}) {
  const built = buildInnerEnv(source, group, opts);
  delete built.env[PINS_ENV];
  if (pins) built.env[PINS_ENV] = JSON.stringify(pins);
  return built;
}

/**
 * git configuration for every git the inner child starts — the bridge's own `git-gh`/`git-ado` and any
 * git a plugin script spawns. GIT_CONFIG_COUNT entries sit at command-line precedence, above the user's
 * and the repository's config:
 *   - credential.helper reset, then ours: only the host-pinned helper answers, with the token from env;
 *   - core.hooksPath at a directory that does not exist: no repository hook runs with a token in its
 *     environment (a checked-out repository's hooks are whatever its last writer left there);
 *   - protocol.allow=never + protocol.https.allow=always: no ext::, file:// or ssh transport;
 *   - core.fsmonitor=false: a repository config cannot name a command for git to run.
 * The SYSTEM config is still read, on purpose: it is admin-owned (GIT_CONFIG_SYSTEM is not passed from
 * the caller), and on Git for Windows it carries the TLS backend and CA bundle git needs to reach
 * https at all; its credential.helper is reset by the first pair above.
 * With GIT_CONFIG_GLOBAL at an empty file (buildInnerEnv) and only clone / fetch / push / ls-remote
 * allowed (allowlist.mjs — no pull, so no merge), a token-holding git runs no filter or merge driver:
 * a fresh clone's config defines none, and fetch / push / ls-remote never run one.
 */
export function gitConfigEnv({ nodePath = process.execPath, helperPath } = {}) {
  const fwd = (p) => String(p).replace(/\\/g, "/");
  const pairs = [
    ["credential.helper", ""],
    ["credential.helper", `!"${fwd(nodePath)}" "${fwd(helperPath)}"`],
    ["core.hooksPath", fwd(join(selfRoot(), "bridge", "no-hooks"))],
    ["protocol.allow", "never"],
    ["protocol.https.allow", "always"],
    ["core.fsmonitor", "false"],
  ];
  const env = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
}

/**
 * The nearest vc-secrets declaration files, walking up from `start` the way vc-secrets does: the first
 * directory holding `.claude/vc-secrets.local.json` or `.claude/vc-secrets.json`. Returns the parsed
 * files (local and project) found there, or null.
 *
 * `~/.claude` is skipped, as vc-secrets' configPaths skips it: it is the USER scope's home, and the walk
 * passes through it for any cwd under $HOME. Taking it for a project made the home directory the
 * project root, so a call from an undeclared folder ran against the user's own declaration.
 */
export function findDeclarations(start = process.cwd(), env = process.env) {
  const canonical = (p) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  const userClaude = canonical(join(env.HOME || os.homedir(), ".claude"));
  let dir = resolve(start);
  for (;;) {
    const local = join(dir, ".claude", "vc-secrets.local.json");
    const project = join(dir, ".claude", "vc-secrets.json");
    if ((existsSync(local) || existsSync(project)) && canonical(join(dir, ".claude")) !== userClaude) {
      const read = (f) => {
        if (!existsSync(f)) return null;
        try {
          return JSON.parse(readFileSync(f, "utf8"));
        } catch {
          return { _unparsable: true };
        }
      };
      return { root: dir, local: read(local), project: read(project), localPath: local };
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Is the vc-secrets task (or, with kind "servers", the server) `name` declared in the nearest declaration? */
export function declared(decls, name, kind = "tasks") {
  if (!decls) return false;
  return [decls.local, decls.project].some((d) => d && d[kind] && typeof d[kind] === "object" && name in d[kind]);
}

/** Is the vc-secrets task for this group declared in the nearest declaration? */
export function taskDeclared(decls, group) {
  return declared(decls, taskName(group));
}

/** The environments whose passwords the nearest declaration keeps in vc-secrets. */
export function passwordEnvs(decls) {
  return [...new Set([decls?.local, decls?.project].flatMap((d) => Object.keys(declaredPasswords(d))))];
}

/**
 * The task an `onboard` call runs: the current env's `vc-init-onboard.<env>` when its passwords are in
 * vc-secrets, else `vc-init-onboard` when a token axis declared it, else none (run directly). Pure.
 * @returns {{ task: string|null, env: string|null }}
 */
export function onboardRoute(decls, env) {
  if (declared(decls, onboardTask(env))) return { task: onboardTask(env), env };
  return { task: taskDeclared(decls, "onboard") ? taskName("onboard") : null, env: null };
}

/**
 * The command to run for a bridge tool.
 * @param {string} tool
 * @param {string[]} args
 * @param {{ trustedOnly?: boolean }} opts  inner side: plugin files only from this install's own location
 * @returns {{ command: string, args: string[] } | { error: string }}
 */
export function commandFor(tool, args, { trustedOnly = false } = {}) {
  const node = process.execPath;
  const vcFix = (rel) => {
    const file = resolvePluginFile("vc-fix", rel, { trustedOnly });
    return file ? { command: node, args: [file, ...args] } : { error: `vc-fix is not installed (looked for ${rel}) — /plugin install vc-fix@ai-tools` };
  };
  switch (tool) {
    case "gh": return { command: "gh", args };
    case "git-gh":
    case "git-ado": return { command: "git", args };
    case "ado": return vcFix("skills/qa-fix-routing/ado.mjs");
    case "jira": return vcFix("skills/qa-fix-routing/jira.mjs");
    case "deliver": return vcFix("skills/vc-self-check/deliver.mjs");
    case "loadtest-dispatch":
    case "loadtest-stand":
    case "loadtest-publish": {
      const file = resolvePluginFile("vc-loadtest", LOADTEST_SCRIPTS[tool], { trustedOnly });
      return file ? { command: node, args: [file, ...args] } : { error: `no vc-loadtest install has ${LOADTEST_SCRIPTS[tool]} — install vc-loadtest (/plugin install vc-loadtest@ai-tools) or update it to a version that ships ${tool}` };
    }
    case "onboard": {
      const [script, ...rest] = args;
      const file = join(selfRoot(), "skills", "project-init", `${script}.mjs`);
      return existsSync(file) ? { command: node, args: [file, ...rest] } : { error: `onboarding script ${script}.mjs is missing from ${selfRoot()}` };
    }
    default: return { error: `unknown tool ${tool}` };
  }
}

function say(message) {
  process.stderr.write(`vc-run: ${message}\n`);
}

/** Run a child, optionally piping its output through redactors; resolves to its exit code. */
export function runChild(command, args, { env = process.env, secrets = [], emails = [], cwd } = {}) {
  return new Promise((done) => {
    const redact = secrets.length > 0;
    let child;
    try {
      child = spawn(command, args, { env, ...(cwd ? { cwd } : {}), stdio: ["inherit", redact ? "pipe" : "inherit", redact ? "pipe" : "inherit"], windowsHide: true });
    } catch (e) {
      say(`cannot start ${command}: ${e.message}`);
      done(EX_UNAVAILABLE);
      return;
    }
    const forward = (sig) => () => {
      try {
        child.kill(sig);
      } catch {
        /* already gone */
      }
    };
    const onInt = forward("SIGINT");
    const onTerm = forward("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    const sinks = [];
    if (redact) {
      for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
        const r = createRedactor(secrets, { emails });
        sinks.push(new Promise((ended) => {
          stream.on("data", (c) => {
            const text = r.push(c);
            if (text) out.write(text);
          });
          stream.on("end", () => {
            const tail = r.end();
            if (tail) out.write(tail);
            ended();
          });
          stream.on("error", () => ended());
        }));
      }
    }
    child.on("error", (e) => {
      say(e.code === "ENOENT" ? `${command} is not installed or not on PATH` : `${command} failed to start: ${e.message}`);
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      done(EX_UNAVAILABLE);
    });
    child.on("close", async (code, signal) => {
      await Promise.all(sinks);
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      done(signal ? 1 : (code ?? 1));
    });
  });
}

const USAGE = `usage: node "$VC_RUN" <tool> [args…]
  gh <pr|issue|run|repo|release|search|workflow|label|api> …   GitHub CLI
  git-gh  [-C <dir>] <clone|fetch|push|ls-remote> …               git on github.com (merge locally after fetch)
  git-ado [-C <dir>] <clone|fetch|push|ls-remote> …               git on Azure Repos
  ado <command> …        vc-fix qa-fix-routing/ado.mjs
  jira <command> …       vc-fix qa-fix-routing/jira.mjs
  deliver …              vc-fix vc-self-check/deliver.mjs
  onboard <script> …     vc-init /project-init scripts (verify-access, discover-repos, discover-tracker, derive-context)
  playwright <lane>      a Playwright MCP lane with the current env's passwords from vc-secrets (.mcp.json runs this)
  loadtest-dispatch run …               vc-loadtest: workflow_dispatch to the pinned repository and workflow
  loadtest-stand <check|cleanup|…> …    vc-loadtest: the pinned stand's platform API
  loadtest-publish <find-issue|comment|attach> …   vc-loadtest: the Jira comment and attachment
  runner playwright <spec…> | runner node <script> [args…] | runner plugin <name> [args…]
                         vc-test's checks with the env's test-user passwords, never a token (profile test block)
  --where                print what the bridge resolves (plugins, vc-secrets, the project's declared tasks)`;

/** OUTER side. */
async function outer(argv) {
  const [tool, ...args] = argv;
  if (!tool || tool === "--help" || tool === "-h") {
    process.stdout.write(`${USAGE}\n`);
    return tool ? 0 : EX_REFUSED;
  }
  if (tool === "--where") {
    const decls = findDeclarations(process.cwd());
    const report = {
      vcInit: selfRoot(),
      vcFix: resolvePluginRoot("vc-fix"),
      vcSecrets: vcSecretsShim().path || null,
      vcSecretsPresent: vcSecretsShim().present,
      declarations: decls ? decls.root : null,
      tasks: Object.fromEntries(GROUPS.map((g) => [taskName(g), taskDeclared(decls, g)])),
      passwordEnvs: passwordEnvs(decls),
      runnerTasks: passwordEnvs(decls).map(runnerTask).filter((t) => declared(decls, t)),
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  }
  const refusal = hostRefusal(tool, findGovernance(process.cwd()));
  if (refusal) {
    say(refusal);
    return EX_CONFIG;
  }
  if (tool === "playwright") return playwrightLane(args);
  const check = checkArgv(tool, args);
  if (!check.ok) {
    say(`refused — ${check.reason}`);
    return EX_REFUSED;
  }
  if (tool === "runner") return runnerOuter(args);
  const group = groupOf(tool);
  // From the cwd, exactly as vc-secrets finds its declarations: the route decided here and the task
  // vc-secrets then launches must come from the same file.
  const decls = findDeclarations(process.cwd());
  const route = group === "onboard"
    ? onboardRoute(decls, currentEnv(decls ? decls.root : process.cwd(), passwordEnvs(decls)))
    : { task: taskDeclared(decls, group) ? taskName(group) : null, env: null };
  // A loadtest tool has no session route: its pins exist only in its trusted task declaration.
  if (!route.task && LOADTEST_GROUPS.includes(group)) {
    say(`${tool} runs only through its vc-secrets task ${taskName(group)}, which this project does not declare — run /loadtest-init (it writes the task with its pins through vc-init), then "vc-secrets trust"`);
    return EX_UNAVAILABLE;
  }
  if (route.task) {
    const { path: shim, present, source } = vcSecretsShim();
    if (!present) {
      say(`the ${group} axis keeps its secrets in vc-secrets, but ${source === "VC_SECRETS" ? `VC_SECRETS points at a missing file (${shim})` : "the vc-secrets shim is not installed"} — run /project-init --check (its §0d installs the shim and writes VC_SECRETS into this project's .claude/settings.local.json), then restart Claude Code`);
      return EX_UNAVAILABLE;
    }
    // TEST_ENV goes along, so the scripts load the env files of the env whose passwords they received.
    return runChild(process.execPath, [shim, "task", route.task], {
      env: { ...process.env, ...(route.env ? { TEST_ENV: route.env } : {}), VC_RUN_ARGV: JSON.stringify([tool, ...args]) },
    });
  }
  // A session axis (gh auth login / az login / Atlassian OAuth): no secret to inject, so no inner side.
  const cmd = commandFor(tool, args);
  if (cmd.error) {
    say(cmd.error);
    return EX_UNAVAILABLE;
  }
  return runChild(cmd.command, cmd.args);
}

/**
 * OUTER side of a Playwright lane. Tries, in order (bridge/lane-launch.mjs): the every-env server
 * `playwright-<lane>.all-envs` (each declared env's passwords as NAME_<ENV>, so a session may switch env with no
 * restart), then the current env's `playwright-<lane>.<env>`. The first that answers is the lane; when none does —
 * a password not set in vc-secrets, a declaration not trusted, none declared — the lane serves one tool,
 * `lane_unavailable`, that says so, instead of a connection that just closes. Nothing here holds a secret.
 */
async function playwrightLane(args) {
  const check = checkPlaywright(args);
  if (!check.ok) {
    say(`refused — ${check.reason}`);
    return EX_REFUSED;
  }
  const decls = findDeclarations(process.cwd());
  const envs = passwordEnvs(decls);
  const env = currentEnv(decls ? decls.root : process.cwd(), envs);
  const { path: shim, present } = vcSecretsShim();
  const candidates = [];
  const all = laneServerAllEnvs(args[0]);
  if (declared(decls, all, "servers")) candidates.push({ label: all, command: process.execPath, args: [shim, "run", all] });
  const server = laneServer(args[0], env);
  if (declared(decls, server, "servers")) candidates.push({ label: server, command: process.execPath, args: [shim, "run", server] });
  else {
    candidates.push({ label: server, refused: envs.length
      ? `not declared — passwords are declared for ${envs.join(", ")} only; set TEST_ENV (or .env.test-env) to one of them, or add this env with /project-init --add-env, then restart Claude Code`
      : "not declared — this project keeps its passwords in .env.local; re-run gen-mcp.mjs (/project-init --check) to rewrite .mcp.json" });
  }
  if (!present) {
    for (const c of candidates) if (!c.refused) c.refused = "the vc-secrets shim is not installed — run /project-init --check, then restart Claude Code";
  }
  return launchFirst(candidates, {
    say,
    hint: "Fix it in a terminal (vc-secrets set <name> for a password not set; vc-secrets trust for a changed declaration; vc-secrets doctor to see all), then reconnect the lane in /mcp.",
  });
}

/**
 * The runner's checks against one profile (bridge/runner.mjs): the env is one `test.environments` lists, every
 * file lies inside `test.scriptRoots`, Playwright and its pinned config resolve. Returns
 * { code, message } to refuse, or { cmd, projectRoot, env } to run. The project root is the profile's folder;
 * file arguments resolve from the cwd.
 */
export function prepareRunner(args, decls, found, { trustedOnly = false, resolvePlugin = resolvePluginFile } = {}) {
  if (!found) return { code: EX_REFUSED, message: "refused — no project-profile.json — run /project-init, then /vc-test:init" };
  const projectRoot = dirname(found.path);
  const testBlock = found.profile.test;
  const env = currentEnv(decls ? decls.root : projectRoot, passwordEnvs(decls));
  const envOk = runnerEnvAllowed(testBlock, env);
  if (!envOk.ok) return { code: EX_REFUSED, message: `refused — ${envOk.reason}` };
  // An allowlisted vc-test script (RUNNER_PLUGIN_SCRIPTS): the file comes from the vc-test install — the trusted
  // one on the inner side — never from the caller, so it needs no scriptRoots.
  if (args[0] === "plugin") {
    const rel = `lib/${args[1]}.mjs`;
    const file = resolvePlugin("vc-test", rel, { trustedOnly });
    if (!file) return { code: EX_UNAVAILABLE, message: `vc-test is not installed (looked for ${rel}) — /plugin install vc-test@ai-tools` };
    return { cmd: { command: process.execPath, args: [file, ...args.slice(2)] }, projectRoot, env };
  }
  // File arguments are the caller's: relative to its cwd, not to the project root.
  const files = checkRunnerFiles(args, { projectRoot, scriptRoots: testBlock?.scriptRoots, base: process.cwd() });
  if (!files.ok) return { code: EX_REFUSED, message: `refused — ${files.reason}` };
  let pw = {};
  if (args[0] === "playwright") {
    pw = findPlaywright(projectRoot, resolvePluginFile, { trustedOnly });
    if (pw.error) return { code: EX_UNAVAILABLE, message: pw.error };
  }
  return { cmd: runnerCommand(args, { node: process.execPath, ...pw, files: files.files, given: files.given }), projectRoot, env };
}

/**
 * Passwords kept in the env files reach the runner's child only through its own loader, but its output is
 * redacted for them too (B10): only the values, never into the child's environment. Every env's, because
 * the loader reads the whole of `.env.local` and the test-account store; `.env.playwright.local` is a legacy lanes file.
 */
export function runnerFilePasswords(projectRoot) {
  const fromFiles = [".env.local", ".env.playwright.local"].flatMap((name) => {
    try {
      return envFilePasswordValues(readFileSync(join(projectRoot, name), "utf8"));
    } catch {
      return [];
    }
  });
  return [...fromFiles, ...storePasswordValues(projectRoot)];
}

/**
 * OUTER side of `runner`: refuse before anything starts unless prepareRunner passes; then the env's
 * `vc-init-runner.<env>` task when its passwords are in vc-secrets, else run it here (passwords in
 * .env.local: nothing to inject) — with the same allowlisted environment, so no NODE_OPTIONS and no token.
 */
async function runnerOuter(args) {
  const decls = findDeclarations(process.cwd());
  // The profile the inner side will check: the declared project's own (no PROJECT_PROFILE_PATH /
  // VC_FIX_HOME, no parent folder's) — without a declaration, the nearest one above the cwd.
  const runner = prepareRunner(args, decls, findProfile(decls ? decls.root : process.cwd(), { useEnv: false, walk: !decls }));
  if (runner.code) {
    say(runner.message);
    return runner.code;
  }
  if (declared(decls, runnerTask(runner.env))) {
    const { path: shim, present } = vcSecretsShim();
    if (!present) {
      say("the runner keeps its passwords in vc-secrets, but the vc-secrets shim is not installed — run /project-init --check, then restart Claude Code");
      return EX_UNAVAILABLE;
    }
    return runChild(process.execPath, [shim, "task", runnerTask(runner.env)], {
      env: { ...process.env, TEST_ENV: runner.env, VC_RUN_ARGV: JSON.stringify(["runner", ...args]) },
    });
  }
  const { env, secrets } = buildInnerEnv(process.env, "runner", { projectRoot: runner.projectRoot });
  env.TEST_ENV = env.VC_BRIDGE_ENV = runner.env; // the env just checked, not whatever the child's loader would fall back to
  return runChild(runner.cmd.command, runner.cmd.args, { env, secrets: [...Object.values(secrets), ...runnerFilePasswords(runner.projectRoot)], cwd: runner.projectRoot });
}

/**
 * INNER side — runs inside `vc-secrets task vc-init-<group>`, with that group's secrets in its env.
 * `taskArgs` is the rest of the TRUSTED declaration's argv after `--inner <group>`: the loadtest groups' pins
 * (allowlist.mjs parsePins), nothing for any other group. The caller cannot reach it.
 */
async function inner(group, taskArgs = []) {
  if (!GROUPS.includes(group)) {
    say(`refused — unknown group ${JSON.stringify(group)}`);
    return EX_REFUSED;
  }
  const pinned = parsePins(group, taskArgs);
  if (!pinned.ok) {
    say(`refused — ${pinned.reason}`);
    return EX_REFUSED;
  }
  // A loadtest task must carry its pins (parsePins refuses one without); any other task carries none.
  let argv;
  try {
    argv = JSON.parse(process.env.VC_RUN_ARGV || "null");
  } catch {
    argv = null;
  }
  if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== "string")) {
    say("refused — VC_RUN_ARGV must be a JSON array of strings (the bridge's outer side sets it)");
    return EX_REFUSED;
  }
  const [tool, ...args] = argv;
  // The project is the one whose declarations vc-secrets trusted for this launch — found from the cwd,
  // exactly as vc-secrets found them. Its profile and env files are the ones the child reads, and its
  // profile alone says whether the project is host-governed.
  const decls = findDeclarations(process.cwd());
  if (!decls) {
    say("refused — no vc-secrets declaration above the working directory; the inner side runs only inside a declared project");
    return EX_REFUSED;
  }
  const refusal = hostRefusal(tool, findGovernance(decls.root, { useEnv: false }));
  if (refusal) {
    say(refusal);
    return EX_CONFIG;
  }
  if (!toolInGroup(tool, group)) {
    say(`refused — ${JSON.stringify(tool)} does not belong to the ${group} group; a task never runs another axis's tool`);
    return EX_REFUSED;
  }
  const check = checkArgv(tool, args);
  if (!check.ok) {
    say(`refused — ${check.reason}`);
    return EX_REFUSED;
  }
  // A run-folder argument must stay in the project's run folders after symlinks are followed (runPathEscape).
  if (LOADTEST_GROUPS.includes(group)) {
    // A run starts only from the harness's default branch (the task's base pin) or a sprint branch.
    const refCheck = checkPinnedRef(tool, args, pinned.pins);
    if (!refCheck.ok) {
      say(`refused — ${refCheck.reason}`);
      return EX_REFUSED;
    }
    const escape = runPathEscape(runPathValues(tool, args), decls.root);
    if (escape) {
      say(`refused — ${escape}`);
      return EX_REFUSED;
    }
  }
  // The runner's checks are repeated here against the declared project's own profile (useEnv:false).
  const runner = tool === "runner" ? prepareRunner(args, decls, findProfile(decls.root, { useEnv: false, walk: false }), { trustedOnly: true }) : null;
  if (runner?.code) {
    say(runner.message);
    return runner.code;
  }
  const { env, secrets } = innerEnv(process.env, group, pinned.pins, { projectRoot: decls.root });
  // The stand task needs both of its passwords: one missing would surface only mid-cleanup as a failed sign-in.
  const missing = group === "loadtest" ? LOADTEST_REQUIRED.filter((n) => !secrets[n]) : [];
  if (missing.length) {
    say(`vc-secrets started the loadtest task without ${missing.join(", ")} — store it in a terminal with vc-secrets set (${missing.map((n) => n.toLowerCase().replace(/_/g, "-")).join(", ")})`);
    return EX_UNAVAILABLE;
  }
  if (group !== "onboard" && Object.keys(secrets).length === 0) {
    const expected = GROUP_SECRETS[group].length ? GROUP_SECRETS[group].join(", ") : "the env's test-user passwords, *_PASSWORD";
    say(`vc-secrets started the ${group} task without its secret (${expected}) — check the declaration with "node \\"$VC_SECRETS\\" doctor"`);
    return EX_UNAVAILABLE;
  }
  const cmd = runner ? runner.cmd : commandFor(tool, args, { trustedOnly: true });
  if (cmd.error) {
    say(cmd.error);
    return EX_UNAVAILABLE;
  }
  // Created only now that the child will run, and removed whatever way it ends.
  const own = bridgeConfig();
  try {
    return await runChild(cmd.command, cmd.args, {
      env: { ...env, GH_CONFIG_DIR: own.ghConfigDir, GIT_CONFIG_GLOBAL: own.gitGlobalConfig },
      secrets: [...Object.values(secrets), ...(runner ? runnerFilePasswords(runner.projectRoot) : [])],
      emails: [process.env.JIRA_EMAIL, process.env.JIRA_USER].filter(Boolean),
      ...(runner ? { cwd: runner.projectRoot } : {}),
      // A loadtest tool runs in the project root: its run-folder paths were checked against the root (runPathEscape).
      ...(LOADTEST_GROUPS.includes(group) ? { cwd: decls.root } : {}),
    });
  } finally {
    own.cleanup();
  }
}

/**
 * The bridge's own, empty configuration for one inner launch: a fresh gh config directory and an empty
 * global git config, under the user's own data directory. The home comes from the OS account
 * (os.userInfo), not HOME / USERPROFILE, which the caller sets.
 */
function bridgeConfig() {
  let home;
  try {
    home = os.userInfo().homedir;
  } catch {
    home = os.homedir();
  }
  const base = join(home, ".claude", "plugins", "data", "vc-init-ai-tools", "bridge");
  mkdirSync(base, { recursive: true });
  const gitGlobalConfig = join(base, "gitconfig-empty");
  writeFileSync(gitGlobalConfig, "");
  const ghConfigDir = mkdtempSync(join(base, "gh-"));
  return {
    ghConfigDir,
    gitGlobalConfig,
    cleanup: () => {
      try {
        rmSync(ghConfigDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    },
  };
}

/**
 * Entry point, called by the stable shim (vc-run-shim.mjs → <data>/vc-run.mjs).
 * @param {string[]} argv
 * @param {{ shimContract?: number }} [opts]
 */
export async function runBridge(argv, { shimContract } = {}) {
  void shimContract;
  let code;
  try {
    if (argv[0] === "--playwright") {
      // Started by the vc-secrets server playwright-<lane>.<env>: the lane runs in THIS process, and
      // a started server keeps it alive on stdin — no exit code to set.
      const { runPlaywrightMcp } = await import("./playwright-mcp.mjs");
      code = await runPlaywrightMcp(argv.slice(1));
      if (code === undefined) return undefined;
    } else {
      code = argv[0] === "--inner" ? await inner(argv[1], argv.slice(2)) : await outer(argv);
    }
  } catch (e) {
    say(`internal error: ${e?.message || e}`);
    code = EX_SOFTWARE;
  }
  process.exitCode = code;
  return code;
}

// Also runnable directly (development, tests): node bridge/run.mjs <tool> …
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBridge(process.argv.slice(2));
}
