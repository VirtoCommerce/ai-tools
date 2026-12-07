/**
 * git-read.mjs — the read-only git lookups the shell guard needs (spec G5, G7, G16, G21). Stubbable: every guard
 * function takes the object this module builds as `ctx.git`, and a test passes a plain object with the same methods.
 *
 *   currentBranch(cwd)            → "fix/x" | null (detached, not a repository, git missing)
 *   pushTarget(cwd)               → { remote, branch } of `@{push}` | null
 *   upstream(cwd)                 → { remote, branch } of `@{upstream}` | null
 *   defaultRemote(cwd)            → the remote a bare `git push` uses (branch.<b>.pushRemote, remote.pushDefault,
 *                                   branch.<b>.remote, then "origin")
 *   remoteUrl(cwd, remote)        → the PUSH url of a remote (insteadOf / pushInsteadOf applied) | null
 *   remotePushConfig(cwd, remote) → { refspecs: string[], mirror: boolean } from remote.<r>.push / remote.<r>.mirror
 *   refType(cwd, name)            → "branch" | "tag" | "both" | null for a local ref name
 *   alias(cwd, name)              → the value of alias.<name> | null
 *   commonDir(cwd)                → `git rev-parse --git-common-dir` resolved | null (log.mjs project id)
 *   runner()                      → (args, {cwd, maxBytes, timeoutMs}) => stdout, for secrets.mjs scanCommit; it runs
 *                                   only `diff` and `ls-files`
 *
 * Every call is a read: `rev-parse`, `config --get`, `remote get-url`, `show-ref`, `diff`, `ls-files`. None of them
 * runs a repository hook. A repository's config can still name programs git would start (`core.fsmonitor`,
 * `diff.external`, textconv drivers); each call turns those off on its command line, so reading an untrusted
 * checkout does not run its code. Every call has a short timeout and returns null on any failure — an unknown answer
 * makes the rule ask (G5), never allow.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

/** Configuration that keeps a read from starting a program the repository names. */
export const SAFE_CONFIG = Object.freeze(["-c", "core.fsmonitor=false", "-c", "diff.external=", "-c", "core.pager=cat"]);

const READ_ONLY = new Set(["rev-parse", "config", "remote", "show-ref", "diff", "ls-files", "symbolic-ref"]);

/**
 * @param {{spawn?: typeof spawnSync, timeoutMs?: number, env?: object, gitDir?: string|null}} [opts]
 */
export function createGitReader({ spawn = spawnSync, timeoutMs = 1500, env = process.env } = {}) {
  const baseEnv = { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
  delete baseEnv.GIT_CONFIG_PARAMETERS;
  delete baseEnv.GIT_CONFIG_COUNT;

  function run(cwd, args, { maxBytes = 1024 * 1024, timeout = timeoutMs, gitDir = null } = {}) {
    if (!READ_ONLY.has(args[0])) throw new Error(`git-read: ${args[0]} is not a read`);
    const pre = gitDir ? [`--git-dir=${gitDir}`] : [];
    const extra = args[0] === "diff" ? ["--no-textconv", "--no-ext-diff"] : [];
    const full = [...SAFE_CONFIG, ...pre, args[0], ...extra, ...args.slice(1)];
    let r;
    try {
      r = spawn("git", full, { cwd: cwd || process.cwd(), encoding: "buffer", timeout, maxBuffer: maxBytes, windowsHide: true, env: baseEnv });
    } catch (e) {
      return { ok: false, error: e };
    }
    if (r.error) return { ok: false, error: r.error };
    if (r.status !== 0) return { ok: false, status: r.status };
    return { ok: true, stdout: r.stdout };
  }
  const text = (cwd, args, o) => {
    const r = run(cwd, args, o);
    return r.ok ? r.stdout.toString("utf8").replace(/\r?\n$/, "") : null;
  };

  const reader = {
    currentBranch(cwd, o = {}) {
      const v = text(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"], o);
      return v || null;
    },
    _tracking(cwd, which, o = {}) {
      const v = text(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `@{${which}}`], o);
      if (!v) return null;
      const full = text(cwd, ["rev-parse", "--symbolic-full-name", `@{${which}}`], o);
      // refs/remotes/<remote>/<branch>; the remote name may contain "/": resolve it from the config
      const m = /^refs\/remotes\/(.+)$/.exec(full || "");
      if (!m) return null;
      const branchName = this.currentBranch(cwd, o);
      let remote = branchName ? text(cwd, ["config", "--get", `branch.${branchName}.${which === "push" ? "pushRemote" : "remote"}`], o) : null;
      if (which === "push" && !remote) remote = text(cwd, ["config", "--get", "remote.pushDefault"], o) || (branchName ? text(cwd, ["config", "--get", `branch.${branchName}.remote`], o) : null);
      if (remote && m[1].startsWith(`${remote}/`)) return { remote, branch: m[1].slice(remote.length + 1) };
      const slash = m[1].indexOf("/");
      return slash > 0 ? { remote: m[1].slice(0, slash), branch: m[1].slice(slash + 1) } : null;
    },
    pushTarget(cwd, o) {
      return this._tracking(cwd, "push", o);
    },
    upstream(cwd, o) {
      return this._tracking(cwd, "upstream", o);
    },
    defaultRemote(cwd, o = {}) {
      const b = this.currentBranch(cwd, o);
      return (
        (b && text(cwd, ["config", "--get", `branch.${b}.pushRemote`], o)) ||
        text(cwd, ["config", "--get", "remote.pushDefault"], o) ||
        (b && text(cwd, ["config", "--get", `branch.${b}.remote`], o)) ||
        "origin"
      );
    },
    remoteUrl(cwd, remote, o = {}) {
      if (!remote) return null;
      return text(cwd, ["remote", "get-url", "--push", remote], o);
    },
    remotePushConfig(cwd, remote, o = {}) {
      const refs = text(cwd, ["config", "--get-all", `remote.${remote}.push`], o);
      const mirror = text(cwd, ["config", "--bool", "--get", `remote.${remote}.mirror`], o);
      return { refspecs: refs ? refs.split(/\r?\n/).filter(Boolean) : [], mirror: mirror === "true" };
    },
    pushDefault(cwd, o = {}) {
      return text(cwd, ["config", "--get", "push.default"], o);
    },
    refType(cwd, name, o = {}) {
      if (!name) return null;
      const b = run(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`], o).ok;
      const t = run(cwd, ["show-ref", "--verify", "--quiet", `refs/tags/${name}`], o).ok;
      if (b && t) return "both";
      if (b) return "branch";
      if (t) return "tag";
      return null;
    },
    alias(cwd, name, o = {}) {
      return text(cwd, ["config", "--get", `alias.${name}`], o);
    },
    commonDir(cwd, o = {}) {
      const v = text(cwd, ["rev-parse", "--git-common-dir"], o);
      return v ? resolve(cwd || process.cwd(), v) : null;
    },
    /** The runner secrets.mjs scanCommit takes: throws on failure, ETIMEDOUT/ENOBUFS over budget. */
    runner(gitDir = null) {
      return (args, { cwd, maxBytes, timeoutMs: t }) => {
        const r = run(cwd, args, { maxBytes: Math.max(1, maxBytes), timeout: t, gitDir });
        if (!r.ok) {
          const e = new Error("git read failed");
          if (r.error) e.code = r.error.code;
          throw e;
        }
        return r.stdout;
      };
    },
  };
  return reader;
}

/** A reader that knows nothing: every lookup is null (a test, or git missing). */
export const NULL_GIT = Object.freeze({
  currentBranch: () => null,
  pushTarget: () => null,
  upstream: () => null,
  defaultRemote: () => "origin",
  remoteUrl: () => null,
  remotePushConfig: () => ({ refspecs: [], mirror: false }),
  pushDefault: () => null,
  refType: () => null,
  alias: () => null,
  commonDir: () => null,
  runner: () => () => {
    throw new Error("no git");
  },
});

/**
 * owner/name of a remote URL: `https://host/owner/name(.git)`, `git@host:owner/name.git`, `ssh://git@host/owner/name`;
 * Azure Repos `https://dev.azure.com/<org>/<project>/_git/<repo>` and `<org>.visualstudio.com/<project>/_git/<repo>`
 * → `<project>/<repo>` (branches.mjs repoAccess keys). null when the URL has no such path.
 */
export function repoFromUrl(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  let s = url.trim();
  const scp = /^[^/@\s]+@([^:/\s]+):(.+)$/.exec(s);
  let pathPart;
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) pathPart = scp[2];
  else {
    try {
      pathPart = new URL(s).pathname;
    } catch {
      return null;
    }
  }
  const segs = decodeURIComponent(pathPart).split("/").filter(Boolean);
  const gi = segs.indexOf("_git");
  if (gi >= 1 && segs[gi + 1]) return `${segs[gi - 1]}/${segs[gi + 1].replace(/\.git$/i, "")}`;
  if (/^v\d+$/.test(segs[0] || "") && segs.length >= 4) return `${segs[2]}/${segs[3].replace(/\.git$/i, "")}`; // ssh.dev.azure.com:v3/org/project/repo
  if (segs.length < 2) return null;
  return `${segs[segs.length - 2]}/${segs[segs.length - 1].replace(/\.git$/i, "")}`;
}
