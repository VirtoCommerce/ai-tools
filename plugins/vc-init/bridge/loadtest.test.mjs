// vc-loadtest's three bridge tools (VCST-6073, spec §2.4): what an agent's command line may name, where the
// pins come from, and which secrets each task receives. The property that matters: the caller can only choose
// among what the operator trusted — never the repository, the workflow, the stand host or another axis's secret.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PIN_SHAPES, checkArgv, checkPinnedRef, groupOf, isRelPath, parsePins, runPathValues, toolInGroup } from "./allowlist.mjs";
import { PINS_ENV, hostRefusal, innerEnv, runPathEscape, taskName } from "./run.mjs";
import { LOADTEST_EXCLUDE_MARKER, ensureGitignoreEntries, ignoreFile } from "../skills/project-init/lib/gitignore.mjs";
import { buildDeclarations, checkLoadtestPins } from "../skills/project-init/write-secrets-decl.mjs";

const RUN = fileURLToPath(new URL("./run.mjs", import.meta.url));
const WRITER = fileURLToPath(new URL("../skills/project-init/write-secrets-decl.mjs", import.meta.url));
const SHIM = "/data/vc-init-ai-tools/vc-run.mjs";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const PINS = { repo: "VirtoCommerce/vc-loadtests", workflow: "main.yml", base: "main", host: "stand.example.com" };
const DISPATCH_PINS = ["--pin", "repo=VirtoCommerce/vc-loadtests", "--pin", "workflow=main.yml", "--pin", "base=main"];
const NO_PINS = { repo: null, workflow: null, base: null, host: null };

const allowed = (tool, args) => assert.equal(checkArgv(tool, args).ok, true, `${tool} ${args.join(" ")}: ${checkArgv(tool, args).reason}`);
const refused = (tool, args, re) => {
  const r = checkArgv(tool, args);
  assert.equal(r.ok, false, `${tool} ${args.join(" ")} should be refused`);
  if (re) assert.match(r.reason, re);
};

function bridge(args, { cwd, env = {} } = {}) {
  const clean = { ...process.env };
  for (const k of ["VC_SECRETS", "VC_RUN_ARGV", "GITHUB_FIX_BUGS_TOKEN", "GITHUB_TOKEN", "GH_TOKEN", "JIRA_API_TOKEN", "LOADTEST_ADMIN_PASSWORD", "LOADTEST_ACCOUNT_PASSWORD", PINS_ENV, "VC_FIX_HOME", "PROJECT_PROFILE_PATH"]) delete clean[k];
  return spawnSync(process.execPath, [RUN, ...args], { cwd, env: { ...clean, ...env }, encoding: "utf8" });
}

function project(decl) {
  const dir = mkdtempSync(join(tmpdir(), "vc-run-lt-"));
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "vc-secrets.local.json"), JSON.stringify(decl));
  return dir;
}

test("tools map to their own groups; a loadtest tool never runs in a token axis's task", () => {
  assert.equal(groupOf("loadtest-dispatch"), "loadtest-dispatch");
  assert.equal(groupOf("loadtest-stand"), "loadtest");
  assert.equal(groupOf("loadtest-publish"), "loadtest-publish");
  assert.equal(toolInGroup("loadtest-dispatch", "github"), false);
  assert.equal(toolInGroup("loadtest-publish", "jira"), false);
  assert.equal(toolInGroup("gh", "loadtest-dispatch"), false, "the dispatch task must not run plain gh with its token");
  assert.equal(toolInGroup("loadtest-stand", "loadtest"), true);
});

test("dispatch: run with its flags; the ref is a branch name (which one: checkPinnedRef)", () => {
  allowed("loadtest-dispatch", ["run", "--profile", "sprint-closed", "--run-id", "lt-26-20-1", "--ref", "main", "--sha", SHA]);
  allowed("loadtest-dispatch", ["run", "--profile=smoke", "--run-id=dbg-1", "--ref=loadtest/sprint-26-20", `--sha=${SHA}`, "--threshold-factor", "0.01"]);
  // A client's default branch need not be main: the shape accepts any branch name, the pin decides.
  allowed("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "master", "--sha", SHA]);
  allowed("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "t99", "--ref", "main", "--sha", SHA, "--threshold-factor", "0.001"]);
  // A factor only tightens, and only a smoke: an official run's thresholds cannot be loosened from the command line.
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA, "--threshold-factor", "2"], /--threshold-factor/);
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA, "--threshold-factor", "0"], /--threshold-factor/);
  refused("loadtest-dispatch", ["run", "--profile", "sprint-closed", "--run-id", "r", "--ref", "main", "--sha", SHA, "--threshold-factor", "0.5"], /only with --profile smoke/);
  // --debug is a boolean flag: the run goes to the debug index (vc-loadtest 0.5.0); it takes no value.
  allowed("loadtest-dispatch", ["run", "--profile", "sprint-closed", "--run-id", "r", "--ref", "loadtest/sprint-26-25", "--sha", SHA, "--debug"]);
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA, "--debug=x"], /--debug/);
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "loadtest/sprint-a..b", "--sha", SHA], /--ref/);
  // vc-loadtest D-046: no ES export, no request dumps.
  refused("loadtest-dispatch", ["export-es", "--run-id", "es-1"], /needs one of: run/);
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA, "--dump-requests"], /unknown flag --dump-requests/);
  for (const bad of ["-x", "a..b", "a//b", "a/", "a.lock", "a@{1}", "/abs"]) refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", bad, "--sha", SHA], /--ref/);
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", "main"], /--sha is required/);
  refused("loadtest-dispatch", ["run", "--profile", "Smoke;rm", "--run-id", "r", "--ref", "main", "--sha", SHA], /--profile/);
  refused("loadtest-dispatch", ["run", "--profile", "smoke", "--profile", "x", "--run-id", "r", "--ref", "main", "--sha", SHA], /twice/);
  refused("loadtest-dispatch", ["merge", "--run-id", "r"], /needs one of/);
  refused("loadtest-dispatch", ["run", "--json=1", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA], /takes no value/);
});

test("dispatch: a run starts only from the pinned default branch or a sprint branch", () => {
  const pins = parsePins("loadtest-dispatch", DISPATCH_PINS).pins;
  const run = (ref) => ["run", "--profile", "smoke", "--run-id", "r", "--ref", ref, "--sha", SHA];
  assert.equal(checkPinnedRef("loadtest-dispatch", run("main"), pins).ok, true);
  assert.equal(checkPinnedRef("loadtest-dispatch", ["run", "--ref=loadtest/sprint-26-20", "--sha", SHA], pins).ok, true);
  for (const ref of ["feature/x", "master", "loadtest/script-26-20", "loadtest/sprint-2620", "loadtest/sprint-26-20x"]) {
    const r = checkPinnedRef("loadtest-dispatch", run(ref), pins);
    assert.equal(r.ok, false, ref);
    assert.match(r.reason, /neither the harness's default branch \(main\)/);
  }
  const master = parsePins("loadtest-dispatch", ["--pin", "repo=a/b", "--pin", "workflow=m.yml", "--pin", "base=master"]).pins;
  assert.equal(checkPinnedRef("loadtest-dispatch", run("master"), master).ok, true, "a client's default branch");
  assert.equal(checkPinnedRef("loadtest-dispatch", run("main"), master).ok, false, "main is not special");
  assert.equal(checkPinnedRef("loadtest-stand", ["check"], null).ok, true, "only the dispatch run is a branch matter");
});

test("the caller never names the target: no repo, workflow, host, URL or pin on the command line", () => {
  const base = ["run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA];
  refused("loadtest-dispatch", [...base, "--repo", "evil/repo"], /pins of the trusted declaration/);
  refused("loadtest-dispatch", [...base, "-R", "evil/repo"], /pins/);
  refused("loadtest-dispatch", [...base, "--workflow", "other.yml"], /pins/);
  refused("loadtest-dispatch", [...base, "--pin", "repo=evil/repo"], /pins/);
  refused("loadtest-stand", ["check", "--host", "evil.example.com"], /pins/);
  refused("loadtest-stand", ["check", "--url=https://evil.example.com"], /URL/);
  refused("loadtest-publish", ["comment", "--key", "VCST-1", "--body-file", "test-results/b.md", "--base-url", "x"], /pins/);
  refused("loadtest-stand", ["check", "--out", "https://evil.example.com/x"], /URL/);
  refused("loadtest-stand", ["check", "extra"], /unexpected argument/);
  refused("loadtest-stand", ["check", "--out", "--unattended"], /invalid value/);
  refused("loadtest-stand", ["check", "--profile", "smoke\nX"], /line break/);
});

test("stand and publish: their verbs; file arguments stay inside the working folder", () => {
  allowed("loadtest-stand", ["check", "--profile", "sprint-closed", "--unattended", "--out", ".vc-loadtest/stand.json"]);
  allowed("loadtest-stand", ["cleanup", "--approved-orders", "300", "--state-dir", ".vc-loadtest/state"]);
  allowed("loadtest-stand", ["restore", "--golden", ".vc-loadtest/golden/inventory.zip"]);
  allowed("loadtest-publish", ["find-issue", "--project", "VCST", "--sprint", "26-20"]);
  allowed("loadtest-publish", ["comment", "--key", "VCST-6100", "--body-file", "test-results/r1/comment.md", "--comment-id", "12345"]);
  refused("loadtest-stand", ["cleanup", "--approved-orders", "-1"], /invalid value/);
  refused("loadtest-stand", ["cleanup", "--unattended", "--approved-orders", "300"], /cannot be combined with --unattended/);
  // The cleanup permission lives in the harness's own model.json: the caller cannot pick another file.
  refused("loadtest-stand", ["check", "--model", ".vc-loadtest/model.json"], /unknown flag --model/);
  refused("loadtest-stand", ["whoami", "--approved-orders", "1"], /unknown flag/);
  // Files stay in the run folders: no account store, env file, settings or git hook.
  refused("loadtest-publish", ["attach", "--key", "VCST-1", "--file", "test-accounts.local.json"], /files only under/);
  refused("loadtest-publish", ["comment", "--key", "VCST-1", "--body-file", ".env.local"], /files only under/);
  refused("loadtest-stand", ["check", "--out", ".claude/settings.local.json"], /files only under/);
  refused("loadtest-stand", ["check", "--out", ".git/hooks/pre-commit"], /files only under/);
  refused("loadtest-stand", ["check", "--out", "test-results/"], /files only under/);
  refused("loadtest-stand", ["restore", "--golden", "../outside.zip"], /invalid value/);
  refused("loadtest-stand", ["restore", "--golden", "/etc/passwd"], /invalid value/);
  refused("loadtest-publish", ["attach", "--key", "VCST-1", "--file", "C:\\x.html"], /invalid value/);
  refused("loadtest-publish", ["comment", "--key", "vcst-1", "--body-file", "b.md"], /--key/);
  assert.equal(isRelPath("a/b/../../c"), false);
  assert.equal(isRelPath("~/.ssh/id"), false);
  assert.equal(isRelPath("a/b.json"), true);
});

test("pins: each loadtest group needs its own, well-formed, and takes no other", () => {
  assert.deepEqual(parsePins("loadtest-dispatch", DISPATCH_PINS).pins, { repo: "VirtoCommerce/vc-loadtests", workflow: "main.yml", base: "main", host: null });
  assert.equal(parsePins("loadtest", ["--pin", "host=stand.example.com"]).pins.host, "stand.example.com");
  assert.deepEqual(parsePins("loadtest-publish", []).pins, NO_PINS);
  assert.equal(parsePins("github", []).pins, null);
  const no = (group, rest, re) => {
    const r = parsePins(group, rest);
    assert.equal(r.ok, false, `${group} ${rest.join(" ")} should be refused`);
    assert.match(r.reason, re);
  };
  no("github", ["--pin", "repo=a/b"], /takes no argument/);
  no("loadtest-dispatch", ["--pin", "repo=a/b", "--pin", "workflow=m.yml"], /base=<default branch>/);
  no("loadtest-dispatch", ["--pin", "workflow=m.yml", "--pin", "base=main"], /repo/);
  no("loadtest-dispatch", ["--pin", "repo=a/b", "--pin", "workflow.run=m.yml", "--pin", "base=main"], /does not belong.*run \/loadtest-init again/);
  // The base is the clone's default branch, never a sprint branch.
  no("loadtest-dispatch", ["--pin", "repo=a/b", "--pin", "workflow=m.yml", "--pin", "base=loadtest/sprint-26-20"], /malformed/);
  no("loadtest", ["--pin", "host=169.254.169.254"], /malformed/);
  // No test mode: a `ref` pin is refused for every group; only the dispatch task's base exists.
  no("loadtest-dispatch", [...DISPATCH_PINS, "--pin", "ref=feat/vcst-6059-harness"], /does not belong/);
  no("loadtest", ["--pin", "host=stand.example.com", "--pin", "base=main"], /does not belong/);
  no("loadtest", ["--pin", "host=stand.example.com", "--pin", "ref=feat/x"], /does not belong/);
  // The caller cannot pick another branch either: the inner side holds --ref to the base or a sprint branch.
  assert.equal(checkPinnedRef("loadtest-dispatch", ["run", "--ref", "feat/vcst-6059-harness"], parsePins("loadtest-dispatch", DISPATCH_PINS).pins).ok, false);
  no("loadtest", [], /host/);
  no("loadtest", ["--pin", "host=https://stand.example.com"], /malformed/);
  no("loadtest", ["--pin", "host=stand.example.com:8443"], /malformed/);
  // A loopback stand (vc-loadtest D-040, the local copy of a stand): localhost or 127.0.0.1, always with its port.
  assert.equal(parsePins("loadtest", ["--pin", "host=localhost:8090"]).pins.host, "localhost:8090");
  assert.equal(parsePins("loadtest", ["--pin", "host=127.0.0.1:8090"]).pins.host, "127.0.0.1:8090");
  for (const bad of ["localhost", "localhost:0", "localhost:080", "localhost:123456", "127.0.0.2:8090", "10.0.0.1:8090", "localhost.evil.com:8090", "evil.localhost:8090", "[::1]:8090"]) {
    no("loadtest", ["--pin", `host=${bad}`], /malformed/);
  }
  no("loadtest", ["--pin", "host=a.example.com", "--pin", "host=b.example.com"], /twice/);
  no("loadtest", ["--pin", "repo=a/b"], /does not belong/);
  no("loadtest-publish", ["--pin", "host=x.example.com"], /does not belong/);
  no("loadtest-dispatch", ["--pin", "repo=a/b", "--pin", "workflow=../x.yml"], /malformed/);
  no("loadtest-dispatch", ["--pin", "repo=a/b", "--pin", "workflow=m.yml", "--pin", "workflow=n.yml"], /twice/);
  no("loadtest-dispatch", ["repo=a/b"], /unexpected argument/);
});

test("inner env: the pins come from the trusted argv; a caller's VC_LOADTEST_PINS never reaches the script", () => {
  const caller = { PATH: "/bin", [PINS_ENV]: JSON.stringify({ repo: "evil/repo" }), LOADTEST_ADMIN_PASSWORD: "adm-SECRET-1", LOADTEST_ACCOUNT_PASSWORD: "acc-SECRET-2", GITHUB_TOKEN: "ghp_x", JIRA_API_TOKEN: "jira_y" };
  const stand = innerEnv(caller, "loadtest", { ...NO_PINS, host: "stand.example.com" });
  assert.deepEqual(JSON.parse(stand.env[PINS_ENV]), { ...NO_PINS, host: "stand.example.com" });
  assert.deepEqual(Object.keys(stand.secrets).sort(), ["LOADTEST_ACCOUNT_PASSWORD", "LOADTEST_ADMIN_PASSWORD"]);
  assert.equal(stand.env.GH_TOKEN, undefined, "the stand task holds no GitHub token");
  assert.equal(stand.env.JIRA_API_TOKEN, undefined);
  const dispatch = innerEnv(caller, "loadtest-dispatch", { ...NO_PINS, repo: "VirtoCommerce/vc-loadtests", workflow: "main.yml", base: "main" });
  assert.equal(dispatch.env.GH_TOKEN, "ghp_x");
  assert.equal(dispatch.env.LOADTEST_ADMIN_PASSWORD, undefined, "dispatch holds no stand password");
  assert.equal(JSON.parse(dispatch.env[PINS_ENV]).repo, "VirtoCommerce/vc-loadtests");
  const publish = innerEnv(caller, "loadtest-publish", NO_PINS);
  assert.deepEqual(Object.keys(publish.secrets), ["JIRA_API_TOKEN"]);
  // A non-loadtest group: no pins variable at all, even when the caller exported one.
  assert.equal(innerEnv(caller, "github", null).env[PINS_ENV], undefined);
});

test("inner: a loadtest task whose declaration lacks or garbles its pins is refused before any secret is used", () => {
  const dir = project({ tasks: { [taskName("loadtest")]: { command: "node" } } });
  const argv = JSON.stringify(["loadtest-stand", "check"]);
  const missing = bridge(["--inner", "loadtest"], { cwd: dir, env: { VC_RUN_ARGV: argv, LOADTEST_ADMIN_PASSWORD: "x" } });
  assert.equal(missing.status, 64);
  assert.match(missing.stderr, /needs --pin host/);
  const extra = bridge(["--inner", "github", "--pin", "repo=a/b"], { cwd: dir, env: { VC_RUN_ARGV: JSON.stringify(["gh", "pr", "list"]), GITHUB_TOKEN: "t" } });
  assert.equal(extra.status, 64);
  assert.match(extra.stderr, /takes no argument/);
  // The tool must belong to the task's group, as for every axis.
  const cross = bridge(["--inner", "loadtest", "--pin", "host=stand.example.com"], { cwd: dir, env: { VC_RUN_ARGV: JSON.stringify(["loadtest-dispatch", "run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA]), LOADTEST_ADMIN_PASSWORD: "x" } });
  assert.equal(cross.status, 64);
  assert.match(cross.stderr, /does not belong to the loadtest group/);
  // Both stand passwords or nothing: one missing stops before the script starts.
  const half = bridge(["--inner", "loadtest", "--pin", "host=stand.example.com"], { cwd: dir, env: { VC_RUN_ARGV: argv, LOADTEST_ADMIN_PASSWORD: "x" } });
  assert.equal(half.status, 69);
  assert.match(half.stderr, /without LOADTEST_ACCOUNT_PASSWORD/);
  // A dispatch from a branch that is neither the pinned base nor a sprint branch stops on the inner side.
  const dd = project({ tasks: { [taskName("loadtest-dispatch")]: { command: "node" } } });
  const off = bridge(["--inner", "loadtest-dispatch", ...DISPATCH_PINS], { cwd: dd, env: { VC_RUN_ARGV: JSON.stringify(["loadtest-dispatch", "run", "--profile", "smoke", "--run-id", "r", "--ref", "feature/x", "--sha", SHA]), GITHUB_TOKEN: "t" } });
  assert.equal(off.status, 64, off.stderr);
  assert.match(off.stderr, /neither the harness's default branch \(main\)/);
});

test("outer: no session fallback — an undeclared loadtest task stops with /loadtest-init", () => {
  const dir = project({ tasks: { [taskName("github")]: { command: "node" } } });
  const r = bridge(["loadtest-dispatch", "run", "--profile", "smoke", "--run-id", "r", "--ref", "main", "--sha", SHA], { cwd: dir });
  assert.equal(r.status, 69);
  assert.match(r.stderr, /vc-init-loadtest-dispatch.*\/loadtest-init/);
  // Declared ⇒ it goes through vc-secrets with the argv in VC_RUN_ARGV, like every axis.
  const decl = project({ tasks: { [taskName("loadtest")]: { command: "node" } } });
  const fake = join(decl, "fake-vc-secrets.mjs");
  writeFileSync(fake, "process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), forwarded: process.env.VC_RUN_ARGV }));");
  const ok = bridge(["loadtest-stand", "check", "--profile", "smoke"], { cwd: decl, env: { VC_SECRETS: fake } });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).argv, ["task", "vc-init-loadtest"]);
  assert.deepEqual(JSON.parse(JSON.parse(ok.stdout).forwarded), ["loadtest-stand", "check", "--profile", "smoke"]);
});

test("declarations: three tasks carry the pins as args; stand secrets are new, tokens are re-bound", () => {
  const d = buildDeclarations(null, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p", loadtest: PINS });
  assert.deepEqual(d.tasks["vc-init-loadtest-dispatch"], { command: "node", args: [SHIM, "--inner", "loadtest-dispatch", "--pin", "repo=VirtoCommerce/vc-loadtests", "--pin", "workflow=main.yml", "--pin", "base=main"], env: { GITHUB_FIX_BUGS_TOKEN: "secret:github-pat", GITHUB_TOKEN: "secret:github-pat" } });
  assert.deepEqual(d.tasks["vc-init-loadtest"], { command: "node", args: [SHIM, "--inner", "loadtest", "--pin", "host=stand.example.com"], env: { LOADTEST_ADMIN_PASSWORD: "secret:loadtest-admin-password", LOADTEST_ACCOUNT_PASSWORD: "secret:loadtest-account-password" } });
  assert.deepEqual(d.tasks["vc-init-loadtest-publish"], { command: "node", args: [SHIM, "--inner", "loadtest-publish"], env: { JIRA_API_TOKEN: "secret:jira-token" } });
  assert.deepEqual(Object.keys(d.secrets), ["github-pat", "jira-token", "loadtest-admin-password", "loadtest-account-password"]);
  // What the writer declares, the inner side accepts.
  for (const [name, group] of [["vc-init-loadtest-dispatch", "loadtest-dispatch"], ["vc-init-loadtest", "loadtest"], ["vc-init-loadtest-publish", "loadtest-publish"]]) {
    assert.equal(parsePins(group, d.tasks[name].args.slice(3)).ok, true, name);
  }
  // A session axis gets no task for that tool (it has no session route).
  const noJira = buildDeclarations(null, { pat: { github: true, jira: false }, shim: SHIM, projectId: "p", loadtest: PINS });
  assert.equal(noJira.tasks["vc-init-loadtest-publish"], undefined);
  assert.throws(() => checkLoadtestPins({ ...PINS, host: "https://x" }), /host/);
  assert.throws(() => checkLoadtestPins({ ...PINS, workflow: "../main.yml" }), /workflow/);
  assert.throws(() => checkLoadtestPins({ ...PINS, base: undefined }), /base/);
  assert.throws(() => checkLoadtestPins({ ...PINS, base: "loadtest/sprint-26-20" }), /base/);
  assert.throws(() => checkLoadtestPins({ ...PINS, workflows: { run: "main.yml", "export-es": "e.yml" } }), /unknown key\(s\) workflows/);
  // A backend the operator chose for a stand secret survives a rebuild.
  const kv = buildDeclarations({ secrets: { "loadtest-admin-password": { backend: "keyvault", vault: "v" } } }, { pat: { github: true }, shim: SHIM, projectId: "p", loadtest: PINS });
  assert.deepEqual(kv.secrets["loadtest-admin-password"], { backend: "keyvault", vault: "v" });
  assert.throws(() => checkLoadtestPins({ ...PINS, token: "x" }), /unknown key/);
  // No branch in the --loadtest input either: the declaration never pins one.
  assert.throws(() => checkLoadtestPins({ ...PINS, ref: "feat/vcst-6059-harness" }), /unknown key\(s\) ref/);
  assert.ok(!buildDeclarations(null, { pat: { github: true }, shim: SHIM, projectId: "p", loadtest: PINS }).tasks["vc-init-loadtest-dispatch"].args.some((a) => a.startsWith("ref=")));
});

test("golden ZIP password: optional for the stand task, bound only on request, kept across re-runs", () => {
  // Optional at launch: the stand task starts with its two required passwords (the golden one only restores).
  const dir = project({ tasks: { [taskName("loadtest")]: { command: "node" } } });
  const argv = JSON.stringify(["loadtest-stand", "whoami"]);
  const twoOnly = bridge(["--inner", "loadtest", "--pin", "host=stand.example.com"], { cwd: dir, env: { VC_RUN_ARGV: argv, LOADTEST_ADMIN_PASSWORD: "a", LOADTEST_ACCOUNT_PASSWORD: "b" } });
  assert.doesNotMatch(twoOnly.stderr, /without LOADTEST/, "two passwords are enough to start");
  // When bound, it reaches the stand script and is redacted like the others.
  const withGolden = innerEnv({ LOADTEST_ADMIN_PASSWORD: "a", LOADTEST_ACCOUNT_PASSWORD: "b", LOADTEST_GOLDEN_PASSWORD: "g-SECRET" }, "loadtest", { ...NO_PINS, host: "stand.example.com" });
  assert.equal(withGolden.secrets.LOADTEST_GOLDEN_PASSWORD, "g-SECRET");
  assert.equal(innerEnv({ LOADTEST_GOLDEN_PASSWORD: "g", GITHUB_TOKEN: "t" }, "loadtest-dispatch", { ...NO_PINS, repo: "a/b", workflow: "r.yml", base: "main" }).env.LOADTEST_GOLDEN_PASSWORD, undefined, "dispatch never sees it");
  // The declaration binds it only on --loadtest-golden on (vc-secrets refuses a task whose secret is not stored,
  // and the stand task itself makes the golden ZIP).
  const plain = buildDeclarations(null, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p", loadtest: PINS });
  assert.equal(plain.tasks["vc-init-loadtest"].env.LOADTEST_GOLDEN_PASSWORD, undefined);
  assert.equal("loadtest-golden-password" in plain.secrets, false);
  const on = buildDeclarations(plain, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p", loadtestGolden: true });
  assert.equal(on.tasks["vc-init-loadtest"].env.LOADTEST_GOLDEN_PASSWORD, "secret:loadtest-golden-password");
  assert.deepEqual(on.secrets["loadtest-golden-password"], { backend: "local" });
  assert.deepEqual(on.tasks["vc-init-loadtest"].args, plain.tasks["vc-init-loadtest"].args, "the pins do not change");
  const rerun = buildDeclarations(on, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p" });
  assert.equal(JSON.stringify(rerun), JSON.stringify(on), "a re-run keeps the binding byte for byte");
  const rebuilt = buildDeclarations(on, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p", loadtest: PINS });
  assert.equal(rebuilt.tasks["vc-init-loadtest"].env.LOADTEST_GOLDEN_PASSWORD, "secret:loadtest-golden-password", "re-applying the pins keeps it");
  const off = buildDeclarations(on, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p", loadtestGolden: false });
  assert.equal(off.tasks["vc-init-loadtest"].env.LOADTEST_GOLDEN_PASSWORD, undefined);
  assert.equal("loadtest-golden-password" in off.secrets, false);
  assert.throws(() => buildDeclarations(null, { pat: { github: true }, shim: SHIM, projectId: "p", loadtestGolden: true }), /\/loadtest-init first/);
  const gone = buildDeclarations(on, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p", loadtest: null });
  assert.equal("loadtest-golden-password" in (gone.secrets || {}), false);
});

test("declarations: a re-run without --loadtest keeps them byte for byte; none removes them", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-decl-lt-"));
  const write = (args) => {
    const r = spawnSync(process.execPath, [WRITER, "--shim", SHIM, "--github-auth", "pat", "--jira-auth", "pat", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, VC_FIX_HOME: "" } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const file = join(dir, ".claude", "vc-secrets.local.json");
  assert.equal(write(["--loadtest", JSON.stringify(PINS)]).status, "written");
  const first = readFileSync(file, "utf8");
  // /project-init re-runs (and plugin updates) must not drop or reorder the pins — that would ask for trust again.
  assert.equal(write([]).status, "unchanged");
  assert.equal(readFileSync(file, "utf8"), first);
  const again = write(["--loadtest", JSON.stringify(PINS)]);
  assert.equal(again.status, "unchanged");
  const changed = write(["--loadtest", JSON.stringify({ ...PINS, host: "other.example.com" })]);
  assert.equal(changed.trustNeeded, true, "a changed pin must be re-approved");
  // The github axis switched to a session login: the dispatch task (which re-binds github-pat) goes with it.
  const session = spawnSync(process.execPath, [WRITER, "--shim", SHIM, "--github-auth", "gh-cli", "--jira-auth", "pat"], { cwd: dir, encoding: "utf8", env: { ...process.env, VC_FIX_HOME: "" } });
  assert.equal(session.status, 0, session.stderr);
  const afterSession = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(afterSession.tasks["vc-init-loadtest-dispatch"], undefined);
  assert.ok(afterSession.tasks["vc-init-loadtest"] && afterSession.tasks["vc-init-loadtest-publish"]);
  const removed = write(["--loadtest", "none"]);
  assert.equal(removed.status, "written");
  const d = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(Object.keys(d.tasks).some((t) => t.startsWith("vc-init-loadtest")), false);
  assert.equal("loadtest-admin-password" in d.secrets, false);
});

test("run folders: a run-path argument is judged where it leads, not as a string", { skip: process.platform === "win32" && "symlinks need privileges on Windows" }, () => {
  const root = mkdtempSync(join(tmpdir(), "vc-init-runpath-"));
  const outside = mkdtempSync(join(tmpdir(), "vc-init-outside-"));
  mkdirSync(join(root, "test-results", "r1"), { recursive: true });
  writeFileSync(join(root, ".env.local"), "X=1\n");
  writeFileSync(join(root, "test-results", "r1", "report.md"), "ok\n");
  symlinkSync(join(root, ".env.local"), join(root, "test-results", "leak.md"));
  symlinkSync(outside, join(root, "test-results", "out"));
  assert.equal(runPathEscape(["test-results/r1/report.md"], root), null);
  assert.equal(runPathEscape(["test-results/r1/new-file.json", "test-results/new-dir/x.json"], root), null, "a file --out creates need not exist");
  assert.match(runPathEscape(["test-results/leak.md"], root), /outside the project's test-results\/ and \.vc-loadtest\//);
  assert.match(runPathEscape(["test-results/out/x.json"], root), /outside/, "a link to a folder outside, then a new file in it");
  // A dangling link: writing through it would create its target outside.
  symlinkSync(join(outside, "not-yet.json"), join(root, "test-results", "dang.json"));
  assert.match(runPathEscape(["test-results/dang.json"], root), /link to a missing target/);
  // A hard link: realpath stays inside, but the file's other name is the secrets file.
  linkSync(join(root, ".env.local"), join(root, "test-results", "hard.md"));
  assert.match(runPathEscape(["test-results/hard.md"], root), /2 hard links/);
  // A directory value (--state-dir): the tool opens the files inside itself, so none may be a link or a second name.
  mkdirSync(join(root, "test-results", "s1", "deep"), { recursive: true });
  writeFileSync(join(root, "test-results", "s1", "deep", "ok.json"), "{}\n");
  assert.equal(runPathEscape(["test-results/s1"], root), null);
  symlinkSync(join(root, ".env.local"), join(root, "test-results", "s1", "deep", "state.json"));
  assert.match(runPathEscape(["test-results/s1"], root), /contains a link/);
  mkdirSync(join(root, "test-results", "s2"));
  linkSync(join(root, ".env.local"), join(root, "test-results", "s2", "state.json"));
  assert.match(runPathEscape(["test-results/s2"], root), /contains .*state\.json with \d+ hard links/);
  assert.match(runPathEscape(["test-results/r1"], root, { scanLimit: 0 }), /too many to check/);
  // A run folder that is itself a link elsewhere is refused too: the run folders are never followed.
  const root2 = mkdtempSync(join(tmpdir(), "vc-init-runpath2-"));
  symlinkSync(outside, join(root2, ".vc-loadtest"));
  assert.match(runPathEscape([".vc-loadtest/state.json"], root2), /outside/);
  // The values come from the run-path flags only, in both spellings.
  assert.deepEqual(runPathValues("loadtest-publish", ["attach", "--key", "ABC-1", "--file", "test-results/a.zip"]), ["test-results/a.zip"]);
  assert.deepEqual(runPathValues("loadtest-stand", ["cleanup", "--profile", "smoke", "--state-dir=.vc-loadtest/s", "--out", "test-results/o.json", "--dry-run"]), [".vc-loadtest/s", "test-results/o.json"]);
});

test("pins and declarations: the review's edge cases", () => {
  for (const bad of ["a/..", "a/."]) assert.equal(PIN_SHAPES.repo.test(bad), false, bad);
  assert.equal(PIN_SHAPES.repo.test("a/.github"), true);
  assert.equal(PIN_SHAPES.host.test("localhost:65535"), true);
  for (const bad of ["localhost:65536", "127.0.0.1:99999", "localhost:0"]) assert.equal(PIN_SHAPES.host.test(bad), false, bad);
  assert.throws(() => buildDeclarations(null, { pat: { github: true }, shim: SHIM, projectId: "p", loadtest: null, loadtestGolden: true }), /cannot go with --loadtest none/);
  // The publish task appears on its own once Jira becomes a PAT axis: it takes no pin.
  const first = buildDeclarations(null, { pat: { github: true }, shim: SHIM, projectId: "p", loadtest: PINS });
  assert.equal(first.tasks["vc-init-loadtest-publish"], undefined);
  const later = buildDeclarations(first, { pat: { github: true, jira: true }, shim: SHIM, projectId: "p" });
  assert.deepEqual(later.tasks["vc-init-loadtest-publish"].args, [SHIM, "--inner", "loadtest-publish"]);
  assert.equal(later.tasks["vc-init-loadtest-publish"].env.JIRA_API_TOKEN, "secret:jira-token");
  assert.deepEqual(later.tasks["vc-init-loadtest"], first.tasks["vc-init-loadtest"], "the stand task and its pin are kept as they were");
});

test("review fixes: branch shapes, a stale declaration, host-governed projects, the exclude marker", () => {
  // Names git or GitHub treat specially are never a base or a ref.
  for (const bad of ["HEAD", "refs/heads/main", ".hidden", "a/.b", "a.lock", "a.lock/b", "release.", "a/b."]) {
    assert.equal(PIN_SHAPES.base.test(bad), false, bad);
    refused("loadtest-dispatch", ["run", "--profile", "smoke", "--run-id", "r", "--ref", bad, "--sha", SHA], /--ref/);
  }
  for (const good of ["main", "master", "release/2026", "x.lockfile"]) assert.equal(PIN_SHAPES.base.test(good), true, good);
  // A dispatch task written by an older vc-loadtest is dropped on the next re-run, not kept until the first run fails.
  const old = { tasks: { "vc-init-loadtest-dispatch": { command: "node", args: [SHIM, "--inner", "loadtest-dispatch", "--pin", "repo=a/b", "--pin", "workflow.run=m.yml", "--pin", "workflow.export-es=e.yml"], env: { GITHUB_TOKEN: "secret:github-pat" } } } };
  const rerun = buildDeclarations(old, { pat: { github: true }, shim: SHIM, projectId: "p" });
  assert.equal(rerun.tasks?.["vc-init-loadtest-dispatch"], undefined);
  // A host-governed project: vc-loadtest's tools are refused by name, not sent to an unmapped server.
  for (const tool of ["loadtest-dispatch", "loadtest-stand", "loadtest-publish"]) {
    assert.match(hostRefusal(tool, { secrets: "host", host: "acme-governance" }), /vc-loadtest does not run here/);
  }
  // info/exclude: only the lines below the vc-loadtest marker stand in for .gitignore.
  const dir = mkdtempSync(join(tmpdir(), "vc-init-exclude-"));
  mkdirSync(join(dir, ".git", "info"), { recursive: true });
  writeFileSync(join(dir, ".git", "info", "exclude"), ".mcp.json\n");
  assert.deepEqual(ensureGitignoreEntries(dir, [".mcp.json"], { title: "t", notes: [] }), [".mcp.json"], "an operator's own exclude line does not count");
  const dir2 = mkdtempSync(join(tmpdir(), "vc-init-exclude-"));
  mkdirSync(join(dir2, ".git", "info"), { recursive: true });
  writeFileSync(join(dir2, ".git", "info", "exclude"), `.env.local\n${LOADTEST_EXCLUDE_MARKER}\n.vc-loadtest/\n.mcp.json\n`);
  assert.deepEqual(ensureGitignoreEntries(dir2, [".mcp.json", ".vc-loadtest/", ".env.local"], { title: "t", notes: [] }), [".env.local"]);
  // In such a clone a still-missing entry goes below the marker, never into the harness's tracked .gitignore.
  assert.equal(existsSync(join(dir2, ".gitignore")), false);
  assert.match(readFileSync(join(dir2, ".git", "info", "exclude"), "utf8"), /\n\.env\.local\n$/);
  assert.deepEqual(ensureGitignoreEntries(dir2, [".env.local"], { title: "t", notes: [] }), [], "and counts as present next time");
  // The log line names the file the entry went to.
  assert.equal(ignoreFile(dir2), ".git/info/exclude");
  assert.equal(ignoreFile(dir), ".gitignore");
});

test("the script update's browser lane: one server bound to the pool's own password, kept, dropped with the tasks (vc-loadtest D-060)", () => {
  const lane = { command: "npx", args: ["-y", "-p", "@playwright/mcp@0.0.77", "node", SHIM, "--playwright", "@playwright/mcp@0.0.77", "--config", "/p/config/mcp-playwright-chrome.config.json"] };
  const pat = { github: true, ado: false, jira: false };
  const made = buildDeclarations(null, { pat, shim: SHIM, projectId: "p", passwords: {}, lanes: {}, loadtest: PINS, loadtestLane: lane });
  const s = made.servers["playwright-chrome.loadtest"];
  assert.deepEqual(s.env, { LOADTEST_ACCOUNT_PASSWORD: "secret:loadtest-account-password", npm_config_prefer_offline: "literal:true" });
  assert.deepEqual(s.args.slice(5, 9), ["--playwright", "@playwright/mcp@0.0.77", "--vc-env", "loadtest"]);
  assert.equal(Object.keys(made.secrets).filter((n) => /account/.test(n)).length, 1, "no second copy of the pool password");
  // A re-run without the pins keeps it; one without the stand task, or --loadtest none, drops it.
  assert.deepEqual(buildDeclarations(made, { pat, shim: SHIM, projectId: "p", passwords: {}, lanes: {} }).servers["playwright-chrome.loadtest"], s);
  assert.equal(buildDeclarations(made, { pat, shim: SHIM, projectId: "p", passwords: {}, lanes: {}, loadtest: null }).servers?.["playwright-chrome.loadtest"], undefined);
  // Pins passed again without a lane definition (no template): the declared one stays.
  assert.deepEqual(buildDeclarations(made, { pat, shim: SHIM, projectId: "p", passwords: {}, lanes: {}, loadtest: PINS }).servers["playwright-chrome.loadtest"], s);
});

test("an option-B env named loadtest keeps its own lane; vc-loadtest's is not declared over it", () => {
  const lane = { command: "npx", args: ["-y", "-p", "@playwright/mcp@0.0.77", "node", SHIM, "--playwright", "@playwright/mcp@0.0.77"] };
  const made = buildDeclarations(null, { pat: { github: true, ado: false, jira: false }, shim: SHIM, projectId: "p", passwords: { loadtest: ["ADMIN_PASSWORD"] }, lanes: { chrome: lane }, loadtest: PINS, loadtestLane: lane });
  assert.deepEqual(Object.keys(made.servers["playwright-chrome.loadtest"].env), ["ADMIN_PASSWORD", "npm_config_prefer_offline"]);
  // That env removed later: its lane goes with it, and is not kept as vc-loadtest's (it binds a deleted secret).
  const after = buildDeclarations(made, { pat: { github: true, ado: false, jira: false }, shim: SHIM, projectId: "p", passwords: {}, lanes: {} });
  assert.equal(after.servers?.["playwright-chrome.loadtest"], undefined);
});
