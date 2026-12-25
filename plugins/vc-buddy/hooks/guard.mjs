#!/usr/bin/env node
// PreToolUse hook of vc-buddy: reads the tool call from stdin, prints the guard's decision or nothing.
// Always exits 0 and never writes to stderr: malformed input means no decision (the normal permission
// flow), never a stack trace in the operator's chat. Everything the rules need from the machine is here.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { readState, statePath } from "../lib/state.mjs";
import { reviewScript } from "../lib/code-review.mjs";
import { gates } from "../lib/gates.mjs";
import { logBlocked } from "../lib/journal.mjs";
import { decide } from "./guard-rules.mjs";

function gitBranch(cwd) {
  try {
    const out = execFileSync("git", ["-C", cwd, "branch", "--show-current"], {
      encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

const orNull = (fn) => (path) => {
  try {
    return fn(path);
  } catch {
    return null;
  }
};

const slash = (p) => p.replace(/\\/g, "/");

// The checkout a directory belongs to: `top` holds its `.git`; `main` is the main checkout, the same
// folder unless `.git` is a file naming `<main>/.git/worktrees/<name>` (a linked worktree).
function repoRoot(dir) {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const dotGit = statSync(join(d, ".git"), { throwIfNoEntry: false });
    if (dotGit?.isDirectory()) return { top: slash(d), main: slash(d) };
    if (dotGit?.isFile()) {
      const gitdir = readFileSync(join(d, ".git"), "utf8").match(/^gitdir:\s*(.+?)\s*$/m)?.[1];
      const main = gitdir ? slash(resolve(d, gitdir)).match(/^(.*)\/\.git\/worktrees\/[^/]+$/)?.[1] : undefined;
      return { top: slash(d), main: main ?? null };
    }
    if (dirname(d) === d) return null;
  }
}

// Env files `git add -A` would stage in the checkout at `top`: untracked and not ignored, or modified.
function stageableEnvFiles(top) {
  const out = execFileSync("git", ["-C", top, "ls-files", "-z", "--others", "--modified", "--exclude-standard", "--",
    ":(glob,icase)**/.env", ":(glob,icase)**/.env.*"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
  return out.split("\0").filter(Boolean);
}

// Whether origin has a copy of the branch: git exits 1 when the ref is missing; anything else (not a
// repository, a timeout) is unknown.
function remoteBranch(cwd, branch) {
  const r = spawnSync("git", ["-C", cwd, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], {
    timeout: 3000, stdio: "ignore",
  });
  return r.status === 0 ? true : r.status === 1 ? false : null;
}

const host = {
  cwd: process.cwd(),
  home: homedir(),
  platform: process.platform,
  pluginRoot: process.env.CLAUDE_PLUGIN_ROOT || null,
  reviewScript: orNull(reviewScript)(process.env.CLAUDE_PLUGIN_ROOT),
  stateDir: slash(dirname(statePath())),
  // Only regular files: a FIFO or a device could block or stand for stdin.
  readText: orNull((path) => (statSync(path).isFile() ? readFileSync(path, "utf8") : null)),
  realpath: orNull((path) => realpathSync.native(path)),
  repoRoot: orNull(repoRoot),
  stageableEnvFiles: orNull(stageableEnvFiles),
  gates: (cwd, state) => orNull((c) => gates(c, state))(cwd),
  isDirectory: (path) => orNull((p) => statSync(p).isDirectory())(path) === true,
  remoteBranch: (cwd, branch) => orNull((c) => remoteBranch(c, branch))(cwd),
};

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const verdict = decide(input, readState(), gitBranch, host);
  if (verdict?.rule) logBlocked(input.session_id, verdict.rule);
  if (verdict) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: verdict.decision, permissionDecisionReason: verdict.reason },
    }));
  }
} catch {
  // no decision
}
