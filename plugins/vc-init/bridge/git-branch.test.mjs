// git-branch.mjs tells the push floor which branch a bare push updates. A wrong answer either lets a
// push to a protected branch through the bridge or blocks an agent branch; these run against a real
// temporary repository whose only remote is a fake https URL (nothing is fetched or pushed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentBranch } from "./git-branch.mjs";

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "vc-init-git-branch-"));
  const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "fix/x");
  git("commit", "-q", "--allow-empty", "-m", "init");
  git("remote", "add", "origin", "https://canary.invalid/repo.git");
  git("remote", "add", "up/stream", "https://canary.invalid/up.git");
  return { dir, git, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("head: the checked-out branch; null when detached", () => {
  const r = repo();
  try {
    assert.equal(currentBranch(r.dir, "head"), "fix/x");
    r.git("checkout", "-q", "--detach");
    assert.equal(currentBranch(r.dir, "head"), null);
    assert.equal(currentBranch(r.dir, "push"), null);
  } finally {
    r.done();
  }
});

test("push: the upstream branch without its remote (also a remote whose name holds a slash)", () => {
  const r = repo();
  try {
    assert.equal(currentBranch(r.dir, "push"), "fix/x", "no upstream: a bare push goes to the same name");
    r.git("update-ref", "refs/remotes/origin/dev", "HEAD");
    r.git("branch", "-q", "--set-upstream-to=origin/dev");
    r.git("config", "push.default", "upstream");
    assert.equal(currentBranch(r.dir, "push"), "dev");
    r.git("update-ref", "refs/remotes/up/stream/main", "HEAD");
    r.git("branch", "-q", "--set-upstream-to=up/stream/main");
    assert.equal(currentBranch(r.dir, "push"), "main");
  } finally {
    r.done();
  }
});

test("push: push.default=matching cannot be attributed (it updates every matching branch)", () => {
  const r = repo();
  try {
    r.git("config", "push.default", "matching");
    assert.equal(currentBranch(r.dir, "push"), null);
  } finally {
    r.done();
  }
});

test("push: a configured remote push refspec cannot be attributed (it decides the destination itself)", () => {
  const r = repo();
  try {
    r.git("config", "remote.origin.push", "HEAD:refs/heads/main");
    assert.equal(currentBranch(r.dir, "push"), null);
  } finally {
    r.done();
  }
});

test("push: the read uses the push's git configuration (GIT_CONFIG_COUNT pairs), not a different one", () => {
  const r = repo();
  try {
    const env = { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "push.default", GIT_CONFIG_VALUE_0: "matching" };
    assert.equal(currentBranch(r.dir, "push", env), null);
  } finally {
    r.done();
  }
});

test("not a repository: null, never a throw", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-init-git-branch-none-"));
  try {
    assert.equal(currentBranch(dir, "head"), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
