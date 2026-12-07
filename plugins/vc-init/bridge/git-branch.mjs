/**
 * bridge/git-branch.mjs — which branch a push updates, asked of the local clone, read-only (VCST-7135).
 *
 * The push floor (allowlist.mjs checkPushFloor) refuses a push to a protected branch. A bare `git push`
 * or a `HEAD` refspec names no branch on the command line, so the bridge asks git, before anything holds
 * a token on the outer side and with the secrets stripped from the environment on the inner side. Only
 * `rev-parse`, `config --get[-regexp]` and `remote` run: none reads the index or runs a hook, filter or helper.
 * Any doubt returns null, and the floor refuses what it cannot attribute.
 */
import { execFileSync } from "node:child_process";

/**
 * The environment for the read: no token, but the SAME git configuration the push will use — the bridge's
 * GIT_CONFIG_GLOBAL and GIT_CONFIG_COUNT pairs and the system config — so a push.default or a remote push
 * refspec cannot be seen by the push and missed by the read. The inner side's check, run with the inner
 * environment, is the authoritative one.
 */
function readEnv(env) {
  const keep = ["PATH", "Path", "PATHEXT", "SystemRoot", "HOME", "USERPROFILE", "LANG", "LC_ALL", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_COUNT"];
  const out = { GIT_TERMINAL_PROMPT: "0" };
  for (const [k, v] of Object.entries(env)) if (keep.includes(k) || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) out[k] = v;
  return out;
}

function git(dir, args, env) {
  try {
    return execFileSync("git", ["-C", dir, ...args], { env: readEnv(env), encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
  } catch {
    return null;
  }
}

/**
 * The branch HEAD is on (`which: "head"`), or the remote branch a bare `git push` updates (`which: "push"`),
 * without the remote's name. Null when it cannot tell — a detached HEAD, a `push.default` of `matching`
 * (a bare push then updates every branch both sides have), or git missing.
 * @param {string} dir
 * @param {"head"|"push"} which
 */
export function currentBranch(dir, which, env = process.env) {
  const head = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"], env);
  if (!head || head === "HEAD") return null;
  if (which === "head") return head;
  const mode = git(dir, ["config", "--get", "push.default"], env);
  if (mode === "matching") return null;
  const full = git(dir, ["rev-parse", "--symbolic-full-name", "@{push}"], env);
  if (!full) {
    // A configured push refspec (remote.<name>.push) decides a bare push by itself — `HEAD:refs/heads/main`
    // makes @{push} fail here while the push goes to main. With one set, the branch cannot be named.
    if (git(dir, ["config", "--get-regexp", "^remote\\..*\\.push$"], env)) return null;
    return head; // no upstream: `simple` + autoSetupRemote / `current` push to the same name
  }
  if (!full.startsWith("refs/remotes/")) return null;
  const rest = full.slice("refs/remotes/".length);
  const remotes = (git(dir, ["remote"], env) || "").split(/\r?\n/).filter(Boolean).sort((a, b) => b.length - a.length);
  const remote = remotes.find((r) => rest.startsWith(`${r}/`));
  return remote ? rest.slice(remote.length + 1) : null;
}
