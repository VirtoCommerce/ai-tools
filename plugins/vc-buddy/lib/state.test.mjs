// The state store shared by the vc-buddy guard hook and skills. Committed on purpose: the guard
// decides what is allowed from this file, so a store that throws or misreads it breaks the permission
// boundary. The CLI is driven as a subprocess; nothing is mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addBranch, addWorktree, bindTaskEnvironment, isFlowBranch, isInWorktree, readState, releaseTaskEnvironment, statePath, taskEnvironmentOf, useDeployEnvironment, useDeployMerge, useEnvironment } from "./state.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "state.mjs");
const EMPTY = { environments: [], branches: [], worktrees: [], deployEnvironments: [], deployMerges: [], taskEnvironments: [], gates: {} };

const dirs = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "vc-buddy-state-"));
  dirs.push(dir);
  return { dir, file: statePath({ VC_BUDDY_DATA: dir }) };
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

test("useDeployEnvironment remembers the chosen environments, newest first, and keeps the rest of the state", () => {
  const { file } = fresh();
  useEnvironment("https://a.example", file);
  useDeployEnvironment("vcst-qa", file);
  useDeployEnvironment("vcptcore-qa1", file);
  const state = useDeployEnvironment("vcst-qa", file);
  assert.deepEqual(state.deployEnvironments, ["vcst-qa", "vcptcore-qa1"]);
  assert.deepEqual(readState(file).environments, ["https://a.example"]);
  assert.throws(() => useDeployEnvironment("a b", file));
});

test("useDeployMerge remembers each environment once and keeps the rest of the state", () => {
  const { file } = fresh();
  useDeployEnvironment("vcst-qa", file);
  useDeployMerge("vcst-qa", file);
  const state = useDeployMerge("vcst-qa", file);
  assert.deepEqual(state.deployMerges, ["vcst-qa"]);
  assert.deepEqual(readState(file).deployEnvironments, ["vcst-qa"]);
  assert.throws(() => useDeployMerge("a b", file));
});

const ENV = { env: "vcptcore-key1", url: "https://vcptcore-key1.example/", storefront: "https://front-vcptcore-key1.example/" };

test("a task has one environment of its own, and an environment one task", () => {
  const { file } = fresh();
  useDeployEnvironment("vcst-qa", file);
  const made = bindTaskEnvironment({ key: "key-1", ...ENV }, file, new Date("2026-01-02T03:04:05Z"));
  assert.deepEqual(made, { key: "KEY-1", env: "vcptcore-key1", url: "https://vcptcore-key1.example", storefront: "https://front-vcptcore-key1.example", created: "2026-01-02T03:04:05.000Z" });
  assert.equal(bindTaskEnvironment({ key: "KEY-1", ...ENV }, file).created, made.created, "binding again keeps the created time");
  assert.deepEqual(readState(file).taskEnvironments, [made]);
  assert.deepEqual(readState(file).deployEnvironments, ["vcst-qa"]);
  assert.throws(() => bindTaskEnvironment({ key: "KEY-2", ...ENV }, file), /belongs to KEY-1/);
  assert.throws(() => bindTaskEnvironment({ key: "KEY-1", ...ENV, env: "other" }, file), /already has its environment vcptcore-key1/);
  assert.throws(() => bindTaskEnvironment({ key: "KEY-3", ...ENV, env: "a b" }, file), /not an environment branch/);
  assert.throws(() => bindTaskEnvironment({ key: "KEY-3", ...ENV, env: "c", url: "ftp://x" }, file), /not an http\(s\) URL/);
  assert.throws(() => bindTaskEnvironment({ key: "nokey", ...ENV, env: "c" }, file), /not a ticket key/);
});

test("releasing a task's environment forgets it everywhere and leaves the rest", () => {
  const { file } = fresh();
  bindTaskEnvironment({ key: "KEY-1", ...ENV }, file);
  bindTaskEnvironment({ key: "KEY-2", ...ENV, env: "vcptcore-key2" }, file);
  for (const url of ["https://a.example", ENV.url]) useEnvironment(url, file);
  for (const env of ["vcst-qa", ENV.env]) {
    useDeployEnvironment(env, file);
    useDeployMerge(env, file);
  }
  assert.equal(releaseTaskEnvironment("key-1", file).env, ENV.env);
  const state = readState(file);
  assert.equal(taskEnvironmentOf("KEY-1", state), null);
  assert.equal(taskEnvironmentOf("KEY-2", state).env, "vcptcore-key2");
  assert.deepEqual([state.environments, state.deployEnvironments, state.deployMerges], [["https://a.example"], ["vcst-qa"], ["vcst-qa"]]);
  assert.equal(releaseTaskEnvironment("KEY-1", file), null);
});

test("a state file without task environments, or with damaged ones, still reads", () => {
  const { file } = fresh();
  writeFileSync(file, JSON.stringify({ branches: ["feat/a"] }));
  assert.deepEqual(readState(file), { ...EMPTY, branches: ["feat/a"] });
  writeFileSync(file, JSON.stringify({ taskEnvironments: [null, "x", { key: "KEY-1" }, { key: "KEY-2", env: "e" }] }));
  assert.deepEqual(readState(file).taskEnvironments, [{ key: "KEY-2", env: "e" }]);
  writeFileSync(file, JSON.stringify({ taskEnvironments: "x" }));
  assert.deepEqual(readState(file), EMPTY);
});

test("useEnvironment rejects ftp://x", () => {
  const { file } = fresh();
  assert.throws(() => useEnvironment("ftp://x", file), /not an http\(s\) URL/);
  assert.throws(() => useEnvironment("nonsense", file), /not an http\(s\) URL: nonsense/);
});

// A main checkout with one linked worktree at `<main>/.claude/worktrees/KEY-1`.
function checkout() {
  const main = realpathSync.native(fresh().dir);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(main, "none"), GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-C", main, ...args], { env, stdio: "ignore" });
  git("init", "-q", "--initial-branch=dev");
  git("commit", "-q", "--allow-empty", "-m", "init");
  const wt = join(main, ".claude", "worktrees", "KEY-1");
  git("worktree", "add", "-q", "-b", "feat/key-1", wt);
  return { main, wt };
}

test("addBranch and addWorktree append once", () => {
  const { file } = fresh();
  const { wt } = checkout();
  addBranch("feat/x", file);
  addBranch("feat/x", file);
  addWorktree(`${wt}/`, file);
  const state = addWorktree(wt, file);
  assert.deepEqual(state.branches, ["feat/x"]);
  assert.deepEqual(state.worktrees, [wt.replace(/\\/g, "/")]);
  assert.equal(isFlowBranch("feat/x", state), true);
  assert.equal(isFlowBranch("dev", state), false);
});

test("addBranch refuses a protected branch or a pattern", () => {
  const { file } = fresh();
  for (const name of ["dev", "Main", "master", "release/1.0", "support/2.x", "feat/*", ""])
    assert.throws(() => addBranch(name, file), /not a task branch/, name);
  assert.deepEqual(readState(file), EMPTY);
  assert.equal(isFlowBranch("dev", { ...EMPTY, branches: ["dev"] }), false, "a protected name in the file never counts");
});

test("addWorktree takes only a linked worktree of the main checkout under .claude/worktrees", () => {
  const { file } = fresh();
  const { main, wt } = checkout();
  const other = fresh().dir;
  mkdirSync(join(main, ".claude", "worktrees", "plain"));
  symlinkSync(other, join(main, ".claude", "worktrees", "link"));
  for (const path of [other, main, join(main, ".claude", "worktrees", "missing"), join(main, ".claude", "worktrees", "plain"),
    join(main, ".claude", "worktrees", "link"), `${wt}/../KEY-1`, join(main, ".claude", "worktrees"), "x/.claude/worktrees/KEY-1"])
    assert.throws(() => addWorktree(path, file), /not a task worktree/, path);
  assert.deepEqual(readState(file), EMPTY);
});

test("isInWorktree matches a child path and Windows separators", () => {
  const state = { ...EMPTY, worktrees: ["C:/r/.claude/worktrees/VCST-1"] };
  assert.equal(isInWorktree("C:\\r\\.claude\\worktrees\\VCST-1\\client-app", state, "win32"), true);
  assert.equal(isInWorktree("c:\\r\\.claude\\worktrees\\vcst-1", state, "win32"), true);
  assert.equal(isInWorktree("C:\\r\\.claude\\worktrees\\VCST-10", state, "win32"), false, "a sibling prefix is not a child");
  assert.equal(isInWorktree("/r/.claude/worktrees/vcst-1", { ...EMPTY, worktrees: ["/r/.claude/worktrees/VCST-1"] }, "linux"), false);
  assert.equal(isInWorktree("/r", EMPTY, "linux"), false);
});

test("CLI flow prints the remembered branches and worktrees", () => {
  const { dir } = fresh();
  const { wt } = checkout();
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, VC_BUDDY_DATA: dir }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run("flow").stdout), { branches: [], worktrees: [] });
  assert.equal(run("branch-add", "feat/key-1").status, 0);
  assert.equal(run("worktree-add", wt).status, 0);
  const bad = run("worktree-add", dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not a task worktree/);
  assert.deepEqual(JSON.parse(run("flow").stdout), { branches: ["feat/key-1"], worktrees: [wt.replace(/\\/g, "/")] });
});

test("CLI env-use then env prints the list", () => {
  const { dir } = fresh();
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, VC_BUDDY_DATA: dir }, encoding: "utf8",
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

test("CLI task-env-use, task-env and task-env-release", () => {
  const { dir } = fresh();
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, VC_BUDDY_DATA: dir }, encoding: "utf8" });
  assert.equal(JSON.parse(run("task-env", "KEY-1").stdout), null);
  assert.equal(run("task-env-use", "KEY-1", ENV.env, ENV.url).status, 1, "the storefront address is required");
  assert.equal(run("task-env-use", "KEY-1", ENV.env, ENV.url, ENV.storefront).status, 0);
  assert.equal(JSON.parse(run("task-env", "KEY-1").stdout).env, ENV.env);
  assert.equal(JSON.parse(run("task-env").stdout).length, 1);
  assert.match(run("task-env-use", "KEY-2", ENV.env, ENV.url, ENV.storefront).stderr, /belongs to KEY-1/);
  assert.equal(JSON.parse(run("task-env-release", "KEY-1").stdout).env, ENV.env);
  assert.deepEqual(JSON.parse(run("task-env").stdout), []);
});
