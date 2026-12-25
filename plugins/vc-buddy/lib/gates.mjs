// Two marks per task branch, read by the guard: the operator said yes to the result, and the commit the self-review
// ended on. Kept in the plugin's state, by repository and branch: a storefront and a module part may share a name.
import { execFileSync } from "node:child_process";
import { isFlowBranch, readState, statePath, writeState } from "./state.mjs";

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();

function here(cwd) {
  const branch = git(cwd, "symbolic-ref", "--short", "HEAD");
  let repo;
  try {
    repo = git(cwd, "remote", "get-url", "origin").replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/").toLowerCase();
  } catch {
    repo = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  }
  return { branch, key: `${repo}#${branch}` };
}

export function mark(cwd, what, file = statePath()) {
  const state = readState(file);
  const { branch, key } = here(cwd);
  if (!isFlowBranch(branch, state)) throw new Error(`not a task branch: ${branch}; run this in the task's worktree`);
  state.gates[key] = { ...state.gates[key], ...(what === "shown" ? { shown: true } : { reviewed: git(cwd, "rev-parse", "HEAD") }) };
  writeState(state, file);
  return state.gates[key];
}

// null outside a task branch. `reviewed` holds while nothing but merges of the base came after the reviewed commit.
export function gates(cwd, state) {
  const { branch, key } = here(cwd);
  if (!isFlowBranch(branch, state)) return null;
  const { shown = false, reviewed } = state.gates[key] ?? {};
  let current = false;
  try {
    current = Boolean(reviewed) && git(cwd, "rev-list", "--count", "--no-merges", "--first-parent", `${reviewed}..HEAD`) === "0";
  } catch {
    // The reviewed commit is gone, after a rewrite: the code was not reviewed as it is.
  }
  return { shown, reviewed: current };
}
