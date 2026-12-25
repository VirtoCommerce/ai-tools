// Persistent store shared by the vc-buddy guard hook and skills: environments the operator uses,
// branches and worktrees the flow created, each task's own test environment. A missing or damaged file
// reads as empty and never throws, so the guard fails closed (nothing is known to be a flow branch) instead of crashing.
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const emptyState = () => ({ environments: [], branches: [], worktrees: [], deployEnvironments: [], deployMerges: [], taskEnvironments: [], gates: {} });

// One fixed folder: Claude Code gives CLAUDE_PLUGIN_DATA only to the plugin's hooks, and a command run by the session
// sees none, or another plugin's, so the guard and the commands would keep two different states.
export function statePath(env = process.env) {
  return join(env.VC_BUDDY_DATA || join(homedir(), ".claude", "plugins", "data", "vc-buddy"), "state.json");
}

const strings = (v) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : []);
const bindings = (v) => (Array.isArray(v) ? v.filter((b) => b && typeof b.key === "string" && typeof b.env === "string") : []);

export function readState(file = statePath()) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return emptyState();
    return {
      environments: strings(raw.environments),
      branches: strings(raw.branches),
      worktrees: strings(raw.worktrees),
      deployEnvironments: strings(raw.deployEnvironments),
      deployMerges: strings(raw.deployMerges),
      taskEnvironments: bindings(raw.taskEnvironments),
      gates: raw.gates && typeof raw.gates === "object" && !Array.isArray(raw.gates) ? raw.gates : {},
    };
  } catch {
    return emptyState();
  }
}

export function writeState(state, file) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, file);
}

const normalizePath = (p) => {
  const s = p.replace(/\\/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
};

function httpUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`not an http(s) URL: ${url}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`not an http(s) URL: ${url}`);
  return u.href.replace(/\/+$/, "");
}

export function useEnvironment(url, file = statePath()) {
  const normalized = httpUrl(url);
  const state = readState(file);
  state.environments = [normalized, ...state.environments.filter((e) => e !== normalized)];
  writeState(state, file);
  return state;
}

// The test environments (vc-deploy-dev branches) the operator chose to deploy to, newest first: the next
// deployment suggests the first one, and the operator still picks.
export function useDeployEnvironment(name, file = statePath()) {
  if (!/^[\w.-]+$/.test(String(name ?? ""))) throw new Error(`not an environment branch name: ${name}`);
  const state = readState(file);
  state.deployEnvironments = [name, ...state.deployEnvironments.filter((e) => e !== name)];
  writeState(state, file);
  return state;
}

// The environments where the operator once merged a deployment themselves: they have the rights there, so the next
// deployment's request carries no message for the developers.
export function useDeployMerge(name, file = statePath()) {
  if (!/^[\w.-]+$/.test(String(name ?? ""))) throw new Error(`not an environment branch name: ${name}`);
  const state = readState(file);
  if (!state.deployMerges.includes(name)) state.deployMerges.push(name);
  writeState(state, file);
  return state;
}

const sameKey = (a, b) => a.toUpperCase() === b.toUpperCase();

export const taskEnvironmentOf = (key, state) => state.taskEnvironments.find((b) => sameKey(b.key, key)) ?? null;

// The test environment created for one task: `env` is its vc-deploy-dev branch. One per task and one task per
// environment; a second one is refused, because a forgotten environment keeps using the project's scale units.
export function bindTaskEnvironment({ key, env, url, storefront }, file = statePath(), now = new Date()) {
  if (!/^[A-Z][A-Z0-9]*-\d+$/i.test(String(key ?? ""))) throw new Error(`not a ticket key: ${key}`);
  if (!/^[\w.-]+$/.test(String(env ?? ""))) throw new Error(`not an environment branch name: ${env}`);
  const state = readState(file);
  const mine = taskEnvironmentOf(key, state);
  if (mine && mine.env !== env) throw new Error(`${mine.key} already has its environment ${mine.env}: release it first`);
  const owner = state.taskEnvironments.find((b) => b.env === env && !sameKey(b.key, key));
  if (owner) throw new Error(`${env} belongs to ${owner.key}`);
  const binding = { key: key.toUpperCase(), env, url: httpUrl(url), storefront: httpUrl(storefront), created: mine?.created ?? now.toISOString() };
  state.taskEnvironments = [...state.taskEnvironments.filter((b) => b !== mine), binding];
  writeState(state, file);
  return binding;
}

// The task's environment is deleted: forgotten everywhere, so nothing suggests it again.
export function releaseTaskEnvironment(key, file = statePath()) {
  const state = readState(file);
  const mine = taskEnvironmentOf(key, state);
  if (!mine) return null;
  state.taskEnvironments = state.taskEnvironments.filter((b) => b !== mine);
  state.environments = state.environments.filter((e) => e !== mine.url && e !== mine.storefront);
  state.deployEnvironments = state.deployEnvironments.filter((e) => e !== mine.env);
  state.deployMerges = state.deployMerges.filter((e) => e !== mine.env);
  writeState(state, file);
  return mine;
}

// Branches no flow may push to, force or delete; `*` would match them.
export const isProtected = (ref) => /^(dev|master|main|(support|release)\/.+)$/i.test(ref) || ref.includes("*");

export function addBranch(name, file = statePath()) {
  if (!name || isProtected(name)) throw new Error(`not a task branch: ${name}`);
  const state = readState(file);
  if (!state.branches.includes(name)) state.branches.push(name);
  writeState(state, file);
  return state;
}

// The shape of a flow worktree: `<main checkout>/.claude/worktrees/<KEY>`.
export const isFlowWorktree = (p) => /\/\.claude\/worktrees\/(?!\.\.?$)[^/]+$/.test(normalizePath(p));

// Why `p` is not an existing linked worktree of the main checkout at `<main>/.claude/worktrees/<KEY>`,
// reached without a link, or null: the guard trusts what is listed here with destructive git.
function worktreeProblem(p, platform) {
  const fold = platform === "win32" || platform === "darwin" ? (s) => s.toLowerCase() : (s) => s;
  const main = p.match(/^(.+)\/\.claude\/worktrees\/[^/]+$/)?.[1];
  if (!isFlowWorktree(p) || !main || resolve(p).replace(/\\/g, "/") !== p) return "not <checkout>/.claude/worktrees/<KEY>";
  try {
    if (fold(normalizePath(realpathSync.native(p))) !== fold(p)) return "reached through a link";
    if (!statSync(join(main, ".git"), { throwIfNoEntry: false })?.isDirectory()) return "not inside a main checkout";
    const gitdir = readFileSync(join(p, ".git"), "utf8").match(/^gitdir:\s*(.+?)\s*$/m)?.[1];
    const target = gitdir ? normalizePath(resolve(p, gitdir)) : "";
    return fold(target).startsWith(fold(`${main}/.git/worktrees/`)) ? null : "not a worktree of that checkout";
  } catch {
    return "no such worktree";
  }
}

export function addWorktree(absPath, file = statePath(), platform = process.platform) {
  const p = normalizePath(absPath);
  const problem = worktreeProblem(p, platform);
  if (problem) throw new Error(`not a task worktree (${problem}): ${p}`);
  const state = readState(file);
  if (!state.worktrees.includes(p)) state.worktrees.push(p);
  writeState(state, file);
  return state;
}

export const isFlowBranch = (name, state) => !isProtected(name) && state.branches.includes(name);

export function isInWorktree(cwd, state, platform = process.platform) {
  const fold = platform === "win32" || platform === "darwin" ? (s) => s.toLowerCase() : (s) => s;
  const dir = fold(normalizePath(cwd));
  return state.worktrees.some((w) => {
    const root = fold(normalizePath(w));
    return dir === root || dir.startsWith(`${root}/`);
  });
}
