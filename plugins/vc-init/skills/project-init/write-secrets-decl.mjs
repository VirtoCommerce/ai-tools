#!/usr/bin/env node
/**
 * skills/project-init/write-secrets-decl.mjs — write this project's vc-secrets declarations.
 *
 * Every PAT /project-init used to leave in `.env.local` (GITHUB_FIX_BUGS_TOKEN, ADO_PAT,
 * JIRA_API_TOKEN) is a vc-secrets `local`-backend secret now (VCST-6402). This script writes the
 * declarations that make it so, into `<project>/.claude/vc-secrets.local.json` — gitignored, because
 * the bridge's shim path is per machine:
 *
 *   secrets   github-pat / ado-pat / jira-token    { backend: "local" }, one per axis the operator
 *                                                   chose a PAT for (the auth preference, §2d)
 *   tasks     vc-init-github / -ado / -jira        node <vc-run shim> --inner <group>, env binding the
 *             vc-init-onboard                      group's secret(s); the bridge dispatches on these
 *   servers   github                               the GitHub MCP server, when github is a PAT axis
 *                                                   (gen-mcp.mjs points .mcp.json at `vc-secrets run github`)
 *
 * and, when the test-user passwords are kept in vc-secrets too (option B, lib/passwords.mjs), per env:
 *
 *   secrets   admin-password-<env> / user-password-<env> / …   { backend: "local" }
 *   tasks     vc-init-onboard.<env>                 the onboard task plus that env's passwords (API logins)
 *             vc-init-runner.<env>                  that env's passwords and NO token: vc-test's .spec and
 *                                                   check scripts (bridge/runner.mjs)
 *   servers   playwright-<lane>.<env>               each Playwright lane, run in-process with that env's
 *                                                   passwords (bridge/playwright-mcp.mjs; .mcp.json says
 *                                                   `node ${VC_RUN} playwright <lane>`)
 *   projectId vcqa-<project dir>-<4 hex>           stable: reused on every re-run (it namespaces the
 *                                                   keystore entries, so a new id would orphan them)
 *
 * and, for vc-loadtest (VCST-6073, `--loadtest <json>` from /loadtest-init), three tasks whose args carry the
 * operator-confirmed PINS (bridge/allowlist.mjs parsePins) — the caller can never change them, and `vc-secrets
 * trust` shows them:
 *
 *   secrets   loadtest-admin-password / loadtest-account-password / loadtest-golden-password   { backend: "local" } — the stand's
 *   tasks     vc-init-loadtest-dispatch   github-pat again + --pin repo=… --pin workflow=… --pin base=… (github PAT axis only)
 *             vc-init-loadtest            the stand passwords (admin, accounts, golden ZIP) + --pin host=…
 *             vc-init-loadtest-publish    jira-token again (jira PAT axis only; Jira's host is the profile's)
 *   servers   playwright-chrome.loadtest  the browser lane of vc-loadtest's script update: the template's chrome lane run
 *                                         in-process with `--vc-env loadtest` and ONE password, the pool's own
 *                                         loadtest-account-password as LOADTEST_ACCOUNT_PASSWORD (vc-loadtest D-032,
 *                                         D-060: one pool password, no copy per env); the harness clone's .mcp.json
 *                                         runs it with `vc-secrets run playwright-chrome.loadtest`
 *
 * Kept as they are on every re-run that does not pass --loadtest; `--loadtest none` removes them.
 *
 * and the project's own launchables from `config/vc-secrets-uses/*.json` (lib/secret-uses.mjs) — e.g.
 * this repo's kb `kb` server and `kb-push` task — each env name bound to its axis secret, while that
 * axis is a PAT.
 *
 * The human review is `vc-secrets trust` — it prints exactly these commands and env names, and a
 * launch is refused until the operator types `y` at a terminal. So this writer is careful to produce
 * a file that only CHANGES when something the operator must re-approve changed:
 *   - it owns only the keys above and preserves everything else in the file (a person's own entries);
 *   - it writes keys in a canonical order and does NOT write when the result is unchanged, so a re-run
 *     of /project-init or a plugin update never asks for trust again. Only a change in which axes
 *     use a PAT (or a moved shim) does.
 *
 * Usage:
 *   node write-secrets-decl.mjs --github-auth pat --ado-auth az-login --tracker jira --client-vcs github
 *   node write-secrets-decl.mjs --from-profile            # the axes from project-profile.json auth.*
 *   [--shim <path to vc-run.mjs>]  default: the installed shim (scripts/install-bridge.mjs)
 *   [--password-envs <env,…>|none] keep these envs' test-user passwords in vc-secrets (option B); added to
 *                                  the envs already declared. "none" returns every env to .env.local (A)
 *   [--password-roles admin,user]  which roles' built-in passwords a NEW env keeps here (§2d asks per role);
 *                                  default: the roles the declaration already keeps here, else both
 *   [--password-names <NAME,…>]    passwords beyond the built-ins, for the envs above (or every declared
 *                                  env when --password-envs is not given)
 *   [--github-mcp <json>|none]     override the `servers.github` declaration (default: lib/github-mcp.mjs
 *                                  GITHUB_MCP_DECL, written only when github is a PAT axis); "none" removes it
 *   [--loadtest <json>|none]       vc-loadtest's three tasks with their pins: '{"repo":"owner/name","workflow":"main.yml",
 *                                  "base":"main","host":"stand.example.com"}' (base = the harness's default branch);
 *                                  "none" removes them; absent keeps them
 *   [--loadtest-golden on|off]     bind (or unbind) the golden ZIP's password to vc-init-loadtest — only once the ZIP
 *                                  exists (/loadtest-data golden); absent keeps what the file declares
 *   [--out <path>]                 default <project>/.claude/vc-secrets.local.json
 *
 * Prints one JSON report: { status: "written"|"unchanged", path, projectId, secrets, tasks, servers,
 * passwords, trustNeeded, setCommands }. trustNeeded is true when a launchable (task/server) changed — the
 * operator has to run `vc-secrets trust` again. Exit 1 on a bad flag or an unparsable existing file.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { authAxes, readProjectProfile } from "../../scripts/lib/project-profile.mjs";
import { defaultShimPath } from "../../scripts/install-bridge.mjs";
import { ensureProjectIgnores, ignoreFile } from "./lib/gitignore.mjs";
import { outputRoot } from "./lib/paths.mjs";
import { GITHUB_MCP_DECL } from "./lib/github-mcp.mjs";
import { standDownIfHostGoverned } from "./lib/governance.mjs";
import { ENV_NAME_RE, ROLES, ROLE_PASSWORD, declaredLanes, declaredPasswords, isPasswordName, laneArgsAllEnvs, laneArgsForEnv, laneServer, laneServerAllEnvs, onboardTask, passwordSecret, passwordSecretNames, runnerTask, vcSecretsRoles } from "./lib/passwords.mjs";
import { laneCommands, readTemplateServers } from "./lib/playwright-lanes.mjs";
import { readSecretUses, useEntries } from "./lib/secret-uses.mjs";
import { PIN_SHAPES, parsePins } from "../../bridge/allowlist.mjs";

/**
 * Secret name and the env vars it is bound to, per axis. The env names are the runtime contract.
 * GitHub's one secret goes out under two names: GITHUB_FIX_BUGS_TOKEN for what reads it today, and
 * GITHUB_TOKEN, the name every skill and agent is moving to — same value, so a caller can switch first.
 */
export const AXIS_SECRETS = Object.freeze({
  github: { secret: "github-pat", env: ["GITHUB_FIX_BUGS_TOKEN", "GITHUB_TOKEN"] },
  ado: { secret: "ado-pat", env: ["ADO_PAT"] },
  jira: { secret: "jira-token", env: ["JIRA_API_TOKEN"] },
});

/** vc-loadtest's stand secrets: env name → vc-secrets name (only the `loadtest` task binds them). */
export const LOADTEST_SECRETS = Object.freeze({ LOADTEST_ADMIN_PASSWORD: "loadtest-admin-password", LOADTEST_ACCOUNT_PASSWORD: "loadtest-account-password" });
/**
 * The golden Inventory ZIP's one-time password (spec §5). Bound only after the ZIP exists (`--loadtest-golden on`):
 * vc-secrets refuses a task whose secret is not stored, and the stand task itself makes the golden ZIP.
 */
export const LOADTEST_GOLDEN_SECRET = Object.freeze({ env: "LOADTEST_GOLDEN_PASSWORD", secret: "loadtest-golden-password" });
/** vc-loadtest's browser lane: a vc-secrets server with the pool password only (vc-loadtest D-060). */
export const LOADTEST_LANE = Object.freeze({ server: "playwright-chrome.loadtest", lane: "chrome", env: "loadtest" });
/** vc-loadtest's tasks, in their canonical order. */
export const LOADTEST_TASKS = Object.freeze(["vc-init-loadtest-dispatch", "vc-init-loadtest", "vc-init-loadtest-publish"]);

/**
 * Validate the `--loadtest` input: { repo: "owner/name", workflow: "main.yml", base: "main", host: "stand.example.com" }.
 * Same shapes as the bridge's parsePins, so a declaration the writer accepts is one the inner side accepts. Pure.
 */
export function checkLoadtestPins(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("--loadtest expects a JSON object { repo, workflow, base, host } or none");
  const extra = Object.keys(v).filter((k) => !["repo", "workflow", "base", "host"].includes(k));
  if (extra.length) throw new Error(`--loadtest: unknown key(s) ${extra.join(", ")}`);
  if (!PIN_SHAPES.repo.test(String(v.repo ?? ""))) throw new Error(`--loadtest: repo must be owner/name, got ${JSON.stringify(v.repo)}`);
  if (!PIN_SHAPES.workflow.test(String(v.workflow ?? ""))) throw new Error(`--loadtest: workflow must be a workflow file name (*.yml), got ${JSON.stringify(v.workflow)}`);
  if (!PIN_SHAPES.base.test(String(v.base ?? ""))) throw new Error(`--loadtest: base must be the harness's default branch (not loadtest/…), got ${JSON.stringify(v.base)}`);
  if (!PIN_SHAPES.host.test(String(v.host ?? ""))) throw new Error(`--loadtest: host must be a bare lowercase hostname or localhost:<port>, got ${JSON.stringify(v.host)}`);
  return { repo: v.repo, workflow: v.workflow, base: v.base, host: v.host };
}

/** Task names this writer owns. */
export const OWNED_TASKS = ["vc-init-github", "vc-init-ado", "vc-init-jira", "vc-init-onboard"];

/** A projectId vc-secrets accepts (^[a-z0-9-]+$), derived from the project directory's name. */
export function newProjectId(projectRoot, rand = () => randomBytes(2).toString("hex")) {
  const slug = basename(resolve(projectRoot)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "project";
  return `vcqa-${slug}-${rand()}`;
}

/**
 * The password map after a change: the declared one, plus `addEnvs` (each with its roles' built-in
 * passwords — `roles`, else the roles the map already keeps here, else both), plus `addNames` on the
 * given envs (or on every env when none is given). `addEnvs === "none"` clears it. Pure; throws on a bad name.
 */
export function nextPasswords(declaredMap, { addEnvs = [], addNames = [], roles } = {}) {
  if (addEnvs === "none") return {};
  for (const e of addEnvs) if (!ENV_NAME_RE.test(e)) throw new Error(`not an environment name: ${JSON.stringify(e)} ([a-z0-9_]+)`);
  for (const n of addNames) if (!isPasswordName(n)) throw new Error(`not a password name: ${JSON.stringify(n)} (upper snake case ending in PASSWORD)`);
  for (const r of roles || []) if (!ROLES.includes(r)) throw new Error(`not a role: ${JSON.stringify(r)} (${ROLES.join(" | ")})`);
  const kept = vcSecretsRoles(declaredMap);
  const builtIns = (roles || (kept.length ? kept : ROLES)).map((r) => ROLE_PASSWORD[r]);
  const out = Object.fromEntries(Object.entries(declaredMap || {}).map(([e, names]) => [e, [...names]]));
  for (const e of addEnvs) out[e] = [...new Set([...(out[e] || []), ...builtIns])];
  for (const e of addEnvs.length ? addEnvs : Object.keys(out)) out[e] = [...new Set([...(out[e] || []), ...addNames])];
  for (const e of Object.keys(out)) out[e].sort();
  return out;
}

/**
 * Compute the declaration file from the axes. Pure: (existing file object, inputs) → new object.
 * @param {object|null} existing  the current local file, parsed (null when absent)
 * @param {{ pat: {github:boolean, ado:boolean, jira:boolean}, shim: string, projectId: string, githubServer?: object|null|undefined,
 *   passwords?: Record<string,string[]>, lanes?: Record<string,{command:string,args:string[]}> }} inputs
 *   passwords / lanes: undefined keeps what the file declares (lib/passwords.mjs)
 *   uses: the project's own launchables bound to an axis secret (lib/secret-uses.mjs); declared while the
 *   axis is a PAT, removed when it is not (only as this writer declared them)
 */
export function buildDeclarations(existing, { pat, shim, projectId, githubServer, passwords, lanes, uses = [], loadtest, loadtestGolden, loadtestLane }) {
  const base = existing && typeof existing === "object" ? existing : {};
  const secrets = { ...(base.secrets || {}) };
  const tasks = { ...(base.tasks || {}) };
  const servers = { ...(base.servers || {}) };
  for (const { secret } of Object.values(AXIS_SECRETS)) delete secrets[secret];
  for (const t of OWNED_TASKS) delete tasks[t];
  // Option B: what the file declared is replaced as a whole, so a removed env leaves nothing behind.
  const priorPasswords = declaredPasswords(base);
  const pw = passwords === undefined ? priorPasswords : passwords;
  const laneDefs = lanes === undefined ? declaredLanes(base) : lanes;
  for (const n of passwordSecretNames(priorPasswords)) delete secrets[n];
  for (const e of Object.keys(priorPasswords)) delete tasks[onboardTask(e)];
  for (const name of Object.keys(tasks)) if (/^vc-init-runner\.[a-z0-9_]+$/.test(name)) delete tasks[name];
  for (const name of Object.keys(servers)) if (/^playwright-[a-z0-9]+\.(?:[a-z0-9_]+|all-envs)$/.test(name)) delete servers[name];

  const axes = Object.keys(AXIS_SECRETS).filter((a) => pat[a]);
  const env = (list) => Object.fromEntries(list.flatMap((a) => AXIS_SECRETS[a].env.map((name) => [name, `secret:${AXIS_SECRETS[a].secret}`])));
  const task = (group, list) => ({ command: "node", args: [shim, "--inner", group], env: env(list) });
  const owned = {};
  for (const a of axes) {
    secrets[AXIS_SECRETS[a].secret] = { backend: "local" };
    owned[`vc-init-${a}`] = task(a, [a]);
  }
  if (axes.length) owned["vc-init-onboard"] = task("onboard", axes);
  // Per env (option B): its password secrets, its onboard task (the tokens + its passwords), its lanes.
  const envTasks = {};
  const laneServers = {};
  for (const e of Object.keys(pw).sort()) {
    const bind = Object.fromEntries(pw[e].map((n) => [n, `secret:${passwordSecret(n, e)}`]));
    for (const n of pw[e]) secrets[passwordSecret(n, e)] = { backend: "local" };
    envTasks[onboardTask(e)] = { ...task("onboard", axes), env: { ...env(axes), ...bind } };
    // vc-test's runner (bridge/runner.mjs): that env's passwords and no token axis, whatever axes exist.
    // TEST_ENV is pinned, so a caller-set TEST_ENV cannot pass another env's check with these passwords.
    envTasks[runnerTask(e)] = { ...task("runner", []), env: { ...bind, TEST_ENV: `literal:${e}` } };
    for (const lane of Object.keys(laneDefs).sort()) {
      laneServers[laneServer(lane, e)] = { command: laneDefs[lane].command, args: laneArgsForEnv(laneDefs[lane].args, e), env: { ...bind, npm_config_prefer_offline: "literal:true" } };
    }
  }
  // Every env's passwords in one lane, as NAME_<ENV>: a session that switches env (env:use, a command's env argument)
  // signs in on the new stand without a restart. The per-env servers above stay as its fallback — vc-secrets starts a
  // server only when all its secrets are set, so one env's unset password must not take the others' lanes down.
  if (Object.keys(pw).length > 1) {
    const all = Object.fromEntries(Object.keys(pw).sort().flatMap((e) => pw[e].map((n) => [`${n}_${e.toUpperCase()}`, `secret:${passwordSecret(n, e)}`])));
    for (const lane of Object.keys(laneDefs).sort()) {
      laneServers[laneServerAllEnvs(lane)] = { command: laneDefs[lane].command, args: laneArgsAllEnvs(laneDefs[lane].args), env: { ...all, npm_config_prefer_offline: "literal:true" } };
    }
  }
  // vc-loadtest: undefined keeps what the file declares, null removes it, an object rebuilds it. Either way its
  // secrets and tasks are re-appended in one canonical place, so a re-run never reorders an unchanged file.
  const loadtestSecrets = {};
  const loadtestTasks = {};
  if (loadtest === undefined) {
    for (const n of Object.values(LOADTEST_SECRETS)) if (n in secrets) loadtestSecrets[n] = secrets[n];
    // Kept only while the axis whose secret it re-binds is still a PAT: an axis switched to a session login
    // deletes its secret above, and a task left binding it would make vc-secrets refuse the task.
    const axisOf = { "vc-init-loadtest-dispatch": "github", "vc-init-loadtest-publish": "jira" };
    // A task whose pins the bridge would refuse (one written by an older vc-loadtest) is dropped, not kept: it could
    // never run, and the operator learns it now rather than at the first run.
    const groupOfTask = { "vc-init-loadtest-dispatch": "loadtest-dispatch", "vc-init-loadtest": "loadtest", "vc-init-loadtest-publish": "loadtest-publish" };
    for (const t of LOADTEST_TASKS) {
      if (!(t in tasks) || (axisOf[t] && !pat[axisOf[t]])) continue;
      const pinned = parsePins(groupOfTask[t], (tasks[t].args || []).slice(3));
      if (pinned.ok) loadtestTasks[t] = tasks[t];
      else console.error(`[write-secrets-decl] vc-loadtest: ${t} is from an older vc-loadtest (${pinned.reason}) — removed; run /loadtest-init again`);
    }
    // The publish task takes no pin, so it can appear on its own: once the stand task exists and Jira became a PAT
    // axis (/loadtest-report sets it up later), it is added without /loadtest-init passing the pins again.
    if (loadtestTasks["vc-init-loadtest"] && pat.jira && !loadtestTasks["vc-init-loadtest-publish"]) {
      loadtestTasks["vc-init-loadtest-publish"] = { command: "node", args: [shim, "--inner", "loadtest-publish"], env: env(["jira"]) };
    }
  } else if (loadtest !== null) {
    const pins = checkLoadtestPins(loadtest);
    const pinArgs = (group, list) => [shim, "--inner", group, ...list.flatMap((p) => ["--pin", p])];
    if (pat.github) loadtestTasks["vc-init-loadtest-dispatch"] = { command: "node", args: pinArgs("loadtest-dispatch", [`repo=${pins.repo}`, `workflow=${pins.workflow}`, `base=${pins.base}`]), env: env(["github"]) };
    // A backend the operator already chose for a stand secret is kept; a new one is local.
    for (const n of Object.values(LOADTEST_SECRETS)) loadtestSecrets[n] = secrets[n] && typeof secrets[n] === "object" ? secrets[n] : { backend: "local" };
    loadtestTasks["vc-init-loadtest"] = { command: "node", args: pinArgs("loadtest", [`host=${pins.host}`]), env: Object.fromEntries(Object.entries(LOADTEST_SECRETS).map(([e, n]) => [e, `secret:${n}`])) };
    if (pat.jira) loadtestTasks["vc-init-loadtest-publish"] = { command: "node", args: pinArgs("loadtest-publish", []), env: env(["jira"]) };
  }
  // vc-loadtest's browser lane (D-060): rebuilt from the template's chrome lane when the pins are passed, kept as declared
  // when they are not (the generic lane servers are deleted above and only option B's are re-added), dropped with
  // `--loadtest none` or when the stand task that owns the same secret is gone.
  // Kept only when it is vc-loadtest's own lane: under the same name the file may hold an option-B lane of an env named
  // `loadtest` (see below), which must not outlive that env as "vc-loadtest's lane".
  const declaredLane = base.servers?.[LOADTEST_LANE.server];
  const keptLane = declaredLane?.env?.LOADTEST_ACCOUNT_PASSWORD === `secret:${LOADTEST_SECRETS.LOADTEST_ACCOUNT_PASSWORD}` ? declaredLane : null;
  let loadtestLaneServer = null;
  if (loadtest === undefined) loadtestLaneServer = loadtestTasks["vc-init-loadtest"] ? keptLane : null;
  else if (loadtest !== null) {
    const def = loadtestLane || null;
    loadtestLaneServer = def
      ? { command: def.command, args: laneArgsForEnv(def.args, LOADTEST_LANE.env), env: { LOADTEST_ACCOUNT_PASSWORD: `secret:${LOADTEST_SECRETS.LOADTEST_ACCOUNT_PASSWORD}`, npm_config_prefer_offline: "literal:true" } }
      : keptLane;
  }
  // The golden password: undefined keeps whether the stand task binds it, true binds it, false unbinds it.
  const stand = loadtestTasks["vc-init-loadtest"];
  const goldenWas = existing?.tasks?.["vc-init-loadtest"]?.env?.[LOADTEST_GOLDEN_SECRET.env] !== undefined;
  if (loadtest === null && loadtestGolden === true) throw new Error("--loadtest-golden on cannot go with --loadtest none — the stand task it binds to is being removed");
  const golden = loadtest === null ? false : loadtestGolden === undefined ? goldenWas : loadtestGolden;
  if (golden && !stand) throw new Error("--loadtest-golden on needs the vc-loadtest tasks — run /loadtest-init first");
  if (stand) {
    const env = { ...stand.env };
    delete env[LOADTEST_GOLDEN_SECRET.env];
    if (golden) {
      env[LOADTEST_GOLDEN_SECRET.env] = `secret:${LOADTEST_GOLDEN_SECRET.secret}`;
      loadtestSecrets[LOADTEST_GOLDEN_SECRET.secret] = secrets[LOADTEST_GOLDEN_SECRET.secret] && typeof secrets[LOADTEST_GOLDEN_SECRET.secret] === "object" ? secrets[LOADTEST_GOLDEN_SECRET.secret] : { backend: "local" };
    }
    loadtestTasks["vc-init-loadtest"] = { ...stand, env };
  }
  for (const n of [...Object.values(LOADTEST_SECRETS), LOADTEST_GOLDEN_SECRET.secret]) delete secrets[n];
  for (const t of LOADTEST_TASKS) delete tasks[t];
  Object.assign(secrets, loadtestSecrets);

  // Owned tasks first, in a fixed order; a person's own tasks after them, in their order.
  const orderedTasks = {};
  for (const t of OWNED_TASKS) if (owned[t]) orderedTasks[t] = owned[t];
  Object.assign(orderedTasks, envTasks, loadtestTasks, tasks);

  if (githubServer === null || !pat.github) delete servers.github;
  else if (githubServer !== undefined) servers.github = githubServer;
  // Before the lanes, which are deleted and re-appended on every run: after them, a re-run would move the
  // lanes in front of a use server and rewrite an unchanged file (and ask for trust again).
  for (const use of uses) {
    const entries = useEntries(use, AXIS_SECRETS[use.axis].secret);
    for (const [kind, target] of [["servers", servers], ["tasks", orderedTasks]]) {
      for (const [name, entry] of Object.entries(entries[kind])) {
        if (pat[use.axis]) target[name] = entry;
        // No secret to bind: drop what an earlier run declared, never an entry a person wrote by hand.
        else if (JSON.stringify(target[name]) === JSON.stringify(entry)) delete target[name];
      }
    }
  }
  Object.assign(servers, laneServers);
  // An option-B env named `loadtest` owns the same server name (laneServer("chrome", "loadtest")): its lane wins, so
  // that env keeps its passwords, and the operator learns why vc-loadtest has no lane of its own.
  if (loadtestLaneServer && laneServers[LOADTEST_LANE.server]) {
    console.error(`[write-secrets-decl] vc-loadtest: ${LOADTEST_LANE.server} is the lane of the env "${LOADTEST_LANE.env}" this project keeps passwords for — vc-loadtest's browser lane is not declared (keep that stand's passwords under another env name to give the script update its lane)`);
  } else if (loadtestLaneServer) servers[LOADTEST_LANE.server] = loadtestLaneServer;

  const out = { schemaVersion: 1, projectId };
  // Canonical key order: what this writer owns first, then anything else the file carried.
  if (Object.keys(secrets).length) out.secrets = secrets;
  if (Object.keys(orderedTasks).length) out.tasks = orderedTasks;
  if (Object.keys(servers).length) out.servers = servers;
  for (const [k, v] of Object.entries(base)) if (!(k in out) && !["secrets", "tasks", "servers"].includes(k)) out[k] = v;
  return out;
}

/** The launchables (tasks + servers) of a declaration, for the "does trust have to be re-run" check. */
const launchables = (d) => JSON.stringify({ tasks: d?.tasks || {}, servers: d?.servers || {} });

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith("--")) throw new Error(`unexpected argument ${JSON.stringify(k)}`);
    const name = k.slice(2);
    if (name === "from-profile") {
      a[name] = true;
      continue;
    }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`--${name} needs a value`);
    a[name] = v;
    i++;
  }
  return a;
}

const ENUMS = { "github-auth": ["pat", "gh-cli"], "ado-auth": ["pat", "az-login", ""], "jira-auth": ["pat", "token", "oauth", ""], tracker: ["jira", "azure"], "client-vcs": ["github", "azure-repos"] };

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    for (const [k, allowed] of Object.entries(ENUMS)) {
      if (args[k] !== undefined && !allowed.includes(args[k])) throw new Error(`--${k} must be one of ${allowed.filter(Boolean).join("|")}`);
    }
  } catch (e) {
    console.error(`[write-secrets-decl] ${e.message}`);
    process.exit(1);
  }
  const root = outputRoot();
  standDownIfHostGoverned(root, "write-secrets-decl skipped: the host's secret wrapper owns every credential — no vc-secrets declaration", { json: true });
  let pat;
  if (args["from-profile"]) {
    const { raw, error, path } = readProjectProfile(root);
    if (!raw) {
      console.error(`[write-secrets-decl] ${error ? `cannot parse ${path}: ${error}` : `no ${path} — pass the axes as flags`}`);
      process.exit(1);
    }
    pat = patAxesFromProfile(raw);
  } else {
    const tracker = args.tracker || "jira";
    const host = args["client-vcs"] || "github";
    const adoApplies = tracker === "azure" || host === "azure-repos";
    pat = {
      github: args["github-auth"] === "pat",
      ado: adoApplies && args["ado-auth"] === "pat",
      jira: tracker === "jira" && (args["jira-auth"] === "pat" || args["jira-auth"] === "token"),
    };
  }

  let githubServer = GITHUB_MCP_DECL;
  if (args["github-mcp"] === "none") githubServer = null;
  else if (args["github-mcp"]) {
    try {
      githubServer = JSON.parse(args["github-mcp"]);
    } catch (e) {
      console.error(`[write-secrets-decl] --github-mcp is not valid JSON (${e.message})`);
      process.exit(1);
    }
  }
  const list = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (args["password-roles"] !== undefined && args["password-envs"] === undefined) {
    console.error("[write-secrets-decl] --password-roles needs --password-envs: it chooses the built-in passwords of the envs being added");
    process.exit(1);
  }
  const passwordChange = args["password-envs"] === undefined && args["password-names"] === undefined
    ? undefined
    : {
      addEnvs: args["password-envs"] === "none" ? "none" : list(args["password-envs"]),
      addNames: list(args["password-names"]),
      ...(args["password-roles"] !== undefined ? { roles: list(args["password-roles"]) } : {}),
    };
  let loadtestGolden;
  if (args["loadtest-golden"] !== undefined) {
    if (!["on", "off"].includes(args["loadtest-golden"])) {
      console.error("[write-secrets-decl] --loadtest-golden must be on or off");
      process.exit(1);
    }
    loadtestGolden = args["loadtest-golden"] === "on";
  }
  let loadtest;
  if (args.loadtest === "none") loadtest = null;
  else if (args.loadtest !== undefined) {
    try {
      loadtest = checkLoadtestPins(JSON.parse(args.loadtest));
    } catch (e) {
      console.error(`[write-secrets-decl] ${e instanceof SyntaxError ? `--loadtest is not valid JSON (${e.message})` : e.message}`);
      process.exit(1);
    }
  }
  try {
    const report = writeSecretsDecl({ root, pat, shim: args.shim || defaultShimPath(), githubServer, out: args.out, passwordChange, loadtest, loadtestGolden });
    console.log(JSON.stringify(report, null, 2));
  } catch (e) {
    console.error(`[write-secrets-decl] ${e.message}`);
    process.exit(1);
  }
}

/** The PAT axes a profile records (auth.*), as the { github, ado, jira } booleans writeSecretsDecl takes. */
export function patAxesFromProfile(raw) {
  const ax = authAxes(raw);
  return { github: ax.github.mode === "pat", ado: ax.ado.applies && ax.ado.mode === "pat", jira: ax.jira.applies && ax.jira.mode === "pat" };
}

/**
 * Write (or leave unchanged) the declaration file. Shared by this CLI and gen-mcp.mjs, which makes sure
 * the GitHub MCP server it points .mcp.json at is declared.
 * Option B (lib/passwords.mjs): `passwordChange` ({ addEnvs, addNames }, see nextPasswords) changes which
 * envs keep their passwords here; without it the file's own set is kept. Whenever any env does, the lane
 * servers are rebuilt from the template (lib/playwright-lanes.mjs) — `templateServers` overrides it in tests.
 * @param {{ root: string, pat: {github:boolean, ado:boolean, jira:boolean}, shim: string, githubServer?: object|null, out?: string,
 *   passwordChange?: { addEnvs: string[]|"none", addNames: string[] }, templateServers?: object }} opts
 * @returns {{ status: "written"|"unchanged", path: string, projectId: string, secrets: string[], tasks: string[], servers: string[], uses: string[], passwords: Record<string,string[]>, trustNeeded: boolean, shim: string, shimInstalled: boolean }}
 */
export function writeSecretsDecl({ root, pat, shim, githubServer = GITHUB_MCP_DECL, out: outFlag, passwordChange, templateServers, loadtest, loadtestGolden }) {
  const out = resolve(root, outFlag || join(".claude", "vc-secrets.local.json"));
  let existing = null;
  if (existsSync(out)) {
    try {
      existing = JSON.parse(readFileSync(out, "utf8"));
    } catch (e) {
      throw new Error(`${out} is not valid JSON (${e.message}) — fix or delete it; nothing was written`);
    }
  }
  // projectId: the local file's, else the committed project file's (vc-secrets refuses the two
  // disagreeing), else a new stable one.
  let projectId = existing?.projectId;
  if (!projectId) {
    const projectFile = join(root, ".claude", "vc-secrets.json");
    try {
      projectId = existsSync(projectFile) ? JSON.parse(readFileSync(projectFile, "utf8")).projectId : undefined;
    } catch {
      /* an unreadable project file — vc-secrets itself will say so */
    }
  }
  if (!projectId) projectId = newProjectId(root);

  const passwords = passwordChange ? nextPasswords(declaredPasswords(existing), passwordChange) : declaredPasswords(existing);
  const lanes = Object.keys(passwords).length ? laneCommands({ servers: templateServers || readTemplateServers(), root, shim }) : {};
  const { uses, skipped } = readSecretUses(root, AXIS_SECRETS);
  for (const { file, why } of skipped) console.error(`[write-secrets-decl] skipped ${join("config", "vc-secrets-uses", file)}: ${why}`);
  // vc-loadtest's lane is built from the template's chrome lane, with the project's own lane config when it has one
  // (vc-loadtest writes config/mcp-playwright-chrome.config.json with recordHar before it calls this).
  const loadtestLane = loadtest ? laneCommands({ servers: templateServers || readTemplateServers(), root, shim })[LOADTEST_LANE.lane] : undefined;
  if (loadtest && !loadtestLane) console.error(`[write-secrets-decl] vc-loadtest: the .mcp.json template has no playwright-${LOADTEST_LANE.lane} lane — ${LOADTEST_LANE.server} is not (re)built, and the script update will find no browser lane`);
  const next = buildDeclarations(existing, { pat, shim, projectId, githubServer, passwords, lanes, uses, loadtest, loadtestGolden, loadtestLane });
  if (loadtest && !pat.github) console.error("[write-secrets-decl] vc-loadtest: no vc-init-loadtest-dispatch task — the github axis is not a PAT, and loadtest-dispatch has no session route (its pins go with it: re-run /loadtest-init after switching back to a PAT)");
  // No word when Jira is not a PAT: publishing is set up later, by /loadtest-report, and a line here on every
  // /loadtest-init read as an error (vc-loadtest followup F-27).
  const usedNames = (kind) => new Set(uses.filter((u) => pat[u.axis]).flatMap((u) => Object.keys(u[kind])));
  const text = `${JSON.stringify(next, null, 2)}
`;
  const changed = !existing || `${JSON.stringify(existing, null, 2)}
` !== text;
  const trustNeeded = changed && launchables(existing) !== launchables(next);
  if (changed) {
    const added = ensureProjectIgnores(root);
    if (added.length) console.error(`[write-secrets-decl] ${ignoreFile(root)} += ${added.join(", ")}`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
  }
  return {
    status: changed ? "written" : "unchanged",
    path: out,
    projectId,
    secrets: [...Object.keys(AXIS_SECRETS).filter((a) => pat[a]).map((a) => AXIS_SECRETS[a].secret), ...passwordSecretNames(passwords), ...[...Object.values(LOADTEST_SECRETS), LOADTEST_GOLDEN_SECRET.secret].filter((n) => n in (next.secrets || {}))],
    tasks: Object.keys(next.tasks || {}).filter((t) => OWNED_TASKS.includes(t) || LOADTEST_TASKS.includes(t) || Object.keys(passwords).some((e) => t === onboardTask(e) || t === runnerTask(e)) || usedNames("tasks").has(t)),
    servers: Object.keys(next.servers || {}).filter((n) => n === "github" || /^playwright-[a-z0-9]+\./.test(n) || usedNames("servers").has(n)),
    uses: uses.map((u) => u.file),
    passwords,
    trustNeeded,
    shim,
    shimInstalled: existsSync(shim),
  };
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
