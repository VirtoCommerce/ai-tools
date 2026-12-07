/**
 * bridge/git-branch.mjs — the branch HEAD is on, asked of the local clone, read-only (VCST-7135).
 *
 * The push floor (allowlist.mjs canonicalPushArgs) rewrites every refspec to an explicit destination. A
 * `HEAD` (or `@`) source written without a destination is the one case where the destination comes from the
 * clone, so the bridge asks git which branch HEAD is on — before anything holds a token on the outer side, and
 * with the secrets stripped from the environment on the inner side. Only `rev-parse` runs: it reads no index
 * and runs no hook, filter or helper. Any doubt returns null, and the floor refuses what it cannot attribute.
 */
import { execFileSync } from "node:child_process";

/** The environment for the read: the process basics, no token, no git configuration redirect. */
function readEnv(env) {
  const keep = ["PATH", "Path", "PATHEXT", "SystemRoot", "HOME", "USERPROFILE", "LANG", "LC_ALL"];
  const out = { GIT_TERMINAL_PROMPT: "0" };
  for (const [k, v] of Object.entries(env)) if (keep.includes(k)) out[k] = v;
  return out;
}

/**
 * The branch HEAD is on, or null — a detached HEAD, not a repository, git missing, or any `which` other than
 * "head".
 * @param {string} dir
 * @param {"head"} which
 */
export function currentBranch(dir, which = "head", env = process.env) {
  if (which !== "head") return null;
  try {
    const head = execFileSync("git", ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"], { env: readEnv(env), encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
    return head && head !== "HEAD" ? head : null;
  } catch {
    return null;
  }
}
