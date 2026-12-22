import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureReviewSkill, SKILL_PATH } from "./review-skill.mjs";

const git = (args, cwd) => execFileSync("git", args, { cwd, stdio: "ignore" });

function source(dir) {
  const repo = join(dir, "src");
  mkdirSync(join(repo, SKILL_PATH), { recursive: true });
  mkdirSync(join(repo, "other"), { recursive: true });
  writeFileSync(join(repo, SKILL_PATH, "SKILL.md"), "v1\n");
  writeFileSync(join(repo, "other", "big.txt"), "not needed\n");
  writeFileSync(join(repo, ".gitattributes"), "* -text\n"); // git on Windows may be set to check out CRLF
  git(["init", "--quiet", "-b", "main"], repo);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], repo);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--quiet", "-m", "one"], repo);
  return repo;
}

test("clones only the skill, links it, pulls updates, and keeps an existing install", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-buddy-review-"));
  try {
    const repo = source(dir);
    const env = { CLAUDE_PLUGIN_DATA: join(dir, "data"), CLAUDE_CONFIG_DIR: join(dir, "claude") };
    const url = repo;
    const first = ensureReviewSkill({ env, url });
    assert.equal(first.ok, true);
    assert.equal(first.state, "cloned, linked");
    assert.ok(lstatSync(first.link).isSymbolicLink());
    assert.equal(readFileSync(join(first.link, "SKILL.md"), "utf8"), "v1\n");
    assert.equal(existsSync(join(dir, "data", "ai-tools", "other", "big.txt")), false);

    writeFileSync(join(repo, SKILL_PATH, "SKILL.md"), "v2\n");
    git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--quiet", "-am", "two"], repo);
    const second = ensureReviewSkill({ env, url });
    assert.equal(second.state, "updated");
    assert.equal(readFileSync(join(second.link, "SKILL.md"), "utf8"), "v2\n");

    rmSync(second.link);
    mkdirSync(second.link);
    writeFileSync(join(second.link, "SKILL.md"), "own copy\n");
    const third = ensureReviewSkill({ env, url });
    assert.equal(third.state, "kept");
    assert.equal(readFileSync(join(third.link, "SKILL.md"), "utf8"), "own copy\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a source that cannot be reached and no earlier copy is a failure; an earlier copy is kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-buddy-review-"));
  try {
    const env = { CLAUDE_PLUGIN_DATA: join(dir, "data"), CLAUDE_CONFIG_DIR: join(dir, "claude") };
    const none = ensureReviewSkill({ env, url: join(dir, "missing") });
    assert.equal(none.ok, false);
    assert.equal(none.state, "clone-failed");

    const repo = source(dir);
    assert.equal(ensureReviewSkill({ env, url: repo }).ok, true);
    rmSync(repo, { recursive: true, force: true });
    const stale = ensureReviewSkill({ env, url: repo });
    assert.equal(stale.ok, true);
    assert.equal(stale.state, "stale");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
