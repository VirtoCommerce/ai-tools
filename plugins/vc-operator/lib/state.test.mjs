// The state store shared by the vc-operator guard hook and skills. Committed on purpose: the guard
// decides what is allowed from this file, so a store that throws or misreads it breaks the permission
// boundary. The CLI is driven as a subprocess; nothing is mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addBranch, addWorktree, isFlowBranch, isInWorktree, readState, statePath, useEnvironment } from "./state.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "state.mjs");
const EMPTY = { environments: [], branches: [], worktrees: [] };

const dirs = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "vc-operator-state-"));
  dirs.push(dir);
  return { dir, file: statePath({ CLAUDE_PLUGIN_DATA: dir }) };
}

test("readState on a missing file returns empty state", () => {
  assert.deepEqual(readState(fresh().file), EMPTY);
});

test('readState on "not json" returns empty state', () => {
  const { file } = fresh();
  writeFileSync(file, "not json");
  assert.deepEqual(readState(file), EMPTY);
  writeFileSync(file, "");
  assert.deepEqual(readState(file), EMPTY);
});

test('readState on {"environments": "x"} returns empty environments', () => {
  const { file } = fresh();
  writeFileSync(file, JSON.stringify({ environments: "x", branches: ["feat/a"] }));
  const state = readState(file);
  assert.deepEqual(state.environments, []);
  assert.deepEqual(state.branches, ["feat/a"]);
  assert.deepEqual(state.worktrees, []);
});

test("useEnvironment puts the newest first and de-duplicates", () => {
  const { file } = fresh();
  useEnvironment("https://a.example/", file);
  useEnvironment("https://b.example", file);
  const state = useEnvironment("https://A.example", file);
  assert.deepEqual(state.environments, ["https://a.example", "https://b.example"]);
  assert.deepEqual(readState(file).environments, ["https://a.example", "https://b.example"]);
  assert.equal(existsSync(`${file}.tmp`), false, "the temp file is renamed away");
});

test("useEnvironment rejects ftp://x", () => {
  const { file } = fresh();
  assert.throws(() => useEnvironment("ftp://x", file), /not an http\(s\) URL/);
  assert.throws(() => useEnvironment("nonsense", file), /not an http\(s\) URL: nonsense/);
});

test("addBranch and addWorktree append once", () => {
  const { file } = fresh();
  addBranch("feat/x", file);
  addBranch("feat/x", file);
  addWorktree("C:\\r\\wt\\one\\", file);
  const state = addWorktree("C:/r/wt/one", file);
  assert.deepEqual(state.branches, ["feat/x"]);
  assert.deepEqual(state.worktrees, ["C:/r/wt/one"]);
  assert.equal(isFlowBranch("feat/x", state), true);
  assert.equal(isFlowBranch("dev", state), false);
});

test("isInWorktree matches a child path and Windows separators", () => {
  const state = { ...EMPTY, worktrees: ["C:/r/.claude/worktrees/VCST-1"] };
  assert.equal(isInWorktree("C:\\r\\.claude\\worktrees\\VCST-1\\client-app", state, "win32"), true);
  assert.equal(isInWorktree("c:\\r\\.claude\\worktrees\\vcst-1", state, "win32"), true);
  assert.equal(isInWorktree("C:\\r\\.claude\\worktrees\\VCST-10", state, "win32"), false, "a sibling prefix is not a child");
  assert.equal(isInWorktree("/r/.claude/worktrees/vcst-1", { ...EMPTY, worktrees: ["/r/.claude/worktrees/VCST-1"] }, "linux"), false);
  assert.equal(isInWorktree("/r", EMPTY, "linux"), false);
});

test("CLI env-use then env prints the list", () => {
  const { dir } = fresh();
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, CLAUDE_PLUGIN_DATA: dir }, encoding: "utf8",
  });
  assert.equal(run("env-use", "https://a.example/").status, 0);
  assert.equal(run("env-use", "https://b.example").status, 0);
  const r = run("env");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ["https://b.example", "https://a.example"]);
  const bad = run("env-use", "ftp://x");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not an http\(s\) URL/);
  assert.equal(bad.stderr.trim().split("\n").length, 1);
});
