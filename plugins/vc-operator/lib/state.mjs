// Persistent store shared by the vc-operator guard hook and skills: environments the operator uses,
// branches and worktrees the flow created. A missing or damaged file reads as empty and never throws,
// so the guard fails closed (nothing is known to be a flow branch) instead of crashing.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const emptyState = () => ({ environments: [], branches: [], worktrees: [] });

export function statePath(env = process.env) {
  return join(env.CLAUDE_PLUGIN_DATA || join(homedir(), ".claude", "plugins", "data", "vc-operator"), "state.json");
}

const strings = (v) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : []);

export function readState(file = statePath()) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return emptyState();
    return { environments: strings(raw.environments), branches: strings(raw.branches), worktrees: strings(raw.worktrees) };
  } catch {
    return emptyState();
  }
}

function writeState(state, file) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, file);
}

const normalizePath = (p) => {
  const s = p.replace(/\\/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
};

export function useEnvironment(url, file = statePath()) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`not an http(s) URL: ${url}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`not an http(s) URL: ${url}`);
  const normalized = u.href.replace(/\/+$/, "");
  const state = readState(file);
  state.environments = [normalized, ...state.environments.filter((e) => e !== normalized)];
  writeState(state, file);
  return state;
}

export function addBranch(name, file = statePath()) {
  const state = readState(file);
  if (!state.branches.includes(name)) state.branches.push(name);
  writeState(state, file);
  return state;
}

export function addWorktree(absPath, file = statePath()) {
  const p = normalizePath(absPath);
  const state = readState(file);
  if (!state.worktrees.includes(p)) state.worktrees.push(p);
  writeState(state, file);
  return state;
}

export const isFlowBranch = (name, state) => state.branches.includes(name);

export function isInWorktree(cwd, state, platform = process.platform) {
  const fold = platform === "win32" || platform === "darwin" ? (s) => s.toLowerCase() : (s) => s;
  const dir = fold(normalizePath(cwd));
  return state.worktrees.some((w) => {
    const root = fold(normalizePath(w));
    return dir === root || dir.startsWith(`${root}/`);
  });
}
