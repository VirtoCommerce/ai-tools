// git-branch.mjs tells the push floor which branch HEAD is on, for a `HEAD` source written without a
// destination. A wrong answer either lets a push to a protected branch through the bridge or blocks an agent
// branch; these run against a real temporary repository whose only remote is a fake https URL (nothing is
// fetched or pushed) and with the user's own git configuration switched off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { currentBranch } from "./git-branch.mjs";

const isolated = { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" };

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "vc-init-git-branch-"));
  const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "pipe", env: isolated });
  git("init", "-q", "-b", "fix/x");
  git("commit", "-q", "--allow-empty", "-m", "init");
  git("remote", "add", "origin", "https://canary.invalid/repo.git");
  return { dir, git, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("head: the checked-out branch; null when detached or asked anything else", () => {
  const r = repo();
  try {
    assert.equal(currentBranch(r.dir, "head", isolated), "fix/x");
    assert.equal(currentBranch(r.dir, "push", isolated), null);
    r.git("checkout", "-q", "--detach");
    assert.equal(currentBranch(r.dir, "head", isolated), null);
  } finally {
    r.done();
  }
});

test("not a repository: null, never a throw", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-init-git-branch-none-"));
  try {
    assert.equal(currentBranch(dir, "head", isolated), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
