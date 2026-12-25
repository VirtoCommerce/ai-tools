#!/usr/bin/env node
// Builds the workspace of one self-review case: `repo/` (the public repository at the reviewed commit), `review/` (what
// the reviewers read, for the files in slice.json), `plugin/` and `code-review/` (the instructions under test).
// Commits are fetched once into a cache folder: VC_BUDDY_EVAL_CACHE, or ~/.cache/vc-buddy-evals.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { codeReviewDir } from "../../../lib/code-review.mjs";

const caseDir = resolve(process.argv[2]);
const skill = join(dirname(fileURLToPath(import.meta.url)), "..");
const plugin = join(skill, "..", "..");
const { repo, base, commit, change, files } = JSON.parse(readFileSync(join(caseDir, "slice.json"), "utf8"));

const cache = join(process.env.VC_BUDDY_EVAL_CACHE || join(homedir(), ".cache", "vc-buddy-evals"), `${repo.replace("/", "-")}.git`);
const git = (...args) => execFileSync("git", ["--git-dir", cache, ...args], { maxBuffer: 2 ** 30 });
const has = (ref) => spawnSync("git", ["--git-dir", cache, "cat-file", "-e", ref]).status === 0;

if (!existsSync(cache)) {
  mkdirSync(cache, { recursive: true });
  git("init", "--bare", "-q");
}
for (const id of [base, commit]) {
  if (!has(`${id}^{commit}`)) git("fetch", "-q", "--depth", "1", `https://github.com/${repo}`, id);
}

const write = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

mkdirSync("repo");
execFileSync("tar", ["-x", "-C", "repo"], { input: git("archive", commit) });

const codeReview = codeReviewDir(plugin);
if (repo.endsWith("/vc-frontend")) {
  // Two commits, the slice's files before and after, so the skill's script sees exactly the slice.
  const local = (...args) => execFileSync("git", ["-C", "repo", "-c", "user.name=eval", "-c", "user.email=eval@localhost", ...args], { maxBuffer: 2 ** 30 });
  local("init", "-q");
  for (const file of files) {
    if (has(`${base}:${file}`)) write(join("repo", file), git("show", `${base}:${file}`));
    else rmSync(join("repo", file), { force: true });
  }
  local("add", "-A", "-f");
  local("commit", "-q", "-m", "base");
  local("update-ref", "refs/remotes/origin/dev", "HEAD");
  for (const file of files) {
    if (has(`${commit}:${file}`)) write(join("repo", file), git("show", `${commit}:${file}`));
    else rmSync(join("repo", file), { force: true });
  }
  local("add", "-A", "-f");
  local("commit", "-q", "-m", change);
  mkdirSync("review");
  const out = resolve("review");
  execFileSync("node", [join(codeReview, "classify.mjs"), "--base", "origin/dev", "--no-graph", "--out", join(out, "classification.json"), "--units-dir", out], { cwd: "repo" });
} else {
  write("review/full.diff", git("diff", base, commit, "--", ...files));
  for (const file of files) if (has(`${base}:${file}`)) write(join("review/base", file), git("show", `${base}:${file}`));
}

const rules = git("ls-tree", "-r", "--name-only", base).toString().split("\n")
  .filter((path) => /^(CLAUDE|AGENTS)\.md$|^\.claude\/rules\/|^\.claude\/skills\/implement\/SKILL\.md$|^client-app\/(ui-kit\/DEPRECATION|assets\/styles\/README)\.md$/.test(path));
for (const path of rules) write(join("review/rules", path), git("show", `${base}:${path}`));

const review = readFileSync(join(skill, "review.md"), "utf8").split("\n");
const start = review.findIndex((line) => line.includes("> **Comments.**"));
const length = review.slice(start).findIndex((line) => !line.trim().startsWith(">"));
write("review/rules/comments.md", `${review.slice(start, start + length).map((line) => line.trim().slice(2)).join("\n")}\n`);
write("review/context.md", `The change under review is a part of: ${change}.\n`);

cpSync(skill, "plugin/skills/task", { recursive: true, filter: (path) => path !== join(skill, "evals") });
cpSync(join(plugin, "agents"), "plugin/agents", { recursive: true });
if (existsSync("review/classification.json")) cpSync(codeReview, "code-review", { recursive: true });
