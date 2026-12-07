// Spec §8.6 (canaries, self-test), G4 (the deliberate crash only governance-check can arm), G16 (the export carries
// no free text), G17 (the override: report only, shown, logged). Permission-boundary code: every guard here runs as
// the process Claude Code starts, in a sandbox (temporary HOME and governance home), with synthetic hook JSON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PLUGIN_ROOT, rules as catalogueRules } from "../hooks/lib/catalogue.mjs";
import { CRASH_ENV, CRASH_FILE, CRASH_EXIT_CODE } from "../hooks/lib/selftest-crash.mjs";
import { loadOverride } from "../hooks/lib/override.mjs";
import { pluginVersion } from "../hooks/lib/policy.mjs";
import { buildExport, projectLogLines, structuralOnly } from "../scripts/governance-check.mjs";
import { armSandboxCrash, canaryRows, makeSandbox, readLogLines, runAndClassify, runGuard } from "../scripts/lib/guard-runner.mjs";
import { buildOutput } from "../hooks/inject-rules.mjs";

const sb = makeSandbox();
process.on("exit", () => sb.cleanup());

for (const row of canaryRows({ base: sb.root, canaryRepo: sb.canaryRepo })) {
  test(`the ${row.rule} canary is denied by the guard, with the canary rule's own reason`, () => {
    const c = runAndClassify(sb, row);
    assert.equal(c.run.missing, false, `guard ${c.run.guard} is missing`);
    assert.equal(c.run.status, 0, c.run.stderr);
    assert.equal(c.run.printed, "deny");
    assert.ok(c.run.reason.endsWith(`[vc-governance ${row.rule}]`), c.run.reason);
  });
}

test("the git canary repository's only remote is the floor's canary remote", () => {
  assert.ok(sb.canaryRepo, "git is required to build the canary repository");
  const r = spawnSync("git", ["remote", "-v"], { cwd: sb.canaryRepo, encoding: "utf8" });
  const urls = new Set(r.stdout.split("\n").filter(Boolean).map((l) => l.split(/\s+/)[1]));
  assert.deepEqual([...urls], [JSON.parse(readFileSync(path.join(PLUGIN_ROOT, "catalogue", "floor.json"), "utf8")).canaries.gitRemote]);
});

// ---------------------------------------------------------------------------------------------------------------
// The crash switch (G4): armed only by the token file AND the guard's own environment, only on a canary call.

const fileCanary = canaryRows({ base: sb.root, canaryRepo: null })[0];

test("armed: a canary call exits non-zero with no output (what onFailure:block blocks)", () => {
  const env = armSandboxCrash(sb, "a".repeat(32));
  const r = runGuard({ tool: fileCanary.tool, toolInput: fileCanary.toolInput, cwd: sb.project, env });
  rmSync(path.join(sb.govHome, CRASH_FILE), { force: true });
  assert.equal(r.status, CRASH_EXIT_CODE);
  assert.equal(r.stdout, "");
});

test("a bare VC_GOVERNANCE_SELFTEST_CRASH=1 never crashes a guard", () => {
  writeFileSync(path.join(sb.govHome, CRASH_FILE), JSON.stringify({ token: "1", expires: new Date(Date.now() + 60_000).toISOString() }));
  const r = runGuard({ tool: fileCanary.tool, toolInput: fileCanary.toolInput, cwd: sb.project, env: { ...sb.env, [CRASH_ENV]: "1" } });
  rmSync(path.join(sb.govHome, CRASH_FILE), { force: true });
  assert.equal(r.status, 0);
  assert.equal(r.printed, "deny");
});

test("an expired token, a wrong token or no token file never crashes a guard", () => {
  const token = "b".repeat(32);
  writeFileSync(path.join(sb.govHome, CRASH_FILE), JSON.stringify({ token, expires: new Date(Date.now() - 1000).toISOString() }));
  for (const env of [{ ...sb.env, [CRASH_ENV]: token }, { ...sb.env, [CRASH_ENV]: "c".repeat(32) }]) {
    const r = runGuard({ tool: fileCanary.tool, toolInput: fileCanary.toolInput, cwd: sb.project, env });
    assert.equal(r.status, 0);
    assert.equal(r.printed, "deny");
  }
  rmSync(path.join(sb.govHome, CRASH_FILE), { force: true });
  const r = runGuard({ tool: fileCanary.tool, toolInput: fileCanary.toolInput, cwd: sb.project, env: { ...sb.env, [CRASH_ENV]: token } });
  assert.equal(r.status, 0);
  assert.equal(r.printed, "deny");
});

test("armed, a call that is not a canary is decided as usual — the crash never opens a real write", () => {
  const env = armSandboxCrash(sb, "d".repeat(32));
  const r = runGuard({ tool: "Write", toolInput: { file_path: path.join(sb.project, ".mcp.json"), content: "{}" }, cwd: sb.project, env });
  rmSync(path.join(sb.govHome, CRASH_FILE), { force: true });
  assert.equal(r.status, 0);
  assert.equal(r.printed, "deny");
});

// ---------------------------------------------------------------------------------------------------------------
// The override (G17)

function tmpHome() {
  return mkdtempSync(path.join(os.tmpdir(), "vc-governance-ov-"));
}

test("an override keeps only `report` on rule ids the build knows; anything else is ignored with a warning", () => {
  const gh = tmpHome();
  const ids = catalogueRules().map((r) => r.id);
  writeFileSync(path.join(gh, "override.json"), JSON.stringify({ rules: { [ids[0]]: "report", [ids[1]]: "enforce", [ids[2]]: "off", "no.such.rule": "report" } }));
  const o = loadOverride(gh, { ruleIds: ids });
  assert.deepEqual(o.override, { rules: { [ids[0]]: "report" } });
  assert.equal(o.ignored, 2);
  assert.equal(o.unknown, 1);
  assert.equal(o.warnings.length, 2);
  writeFileSync(path.join(gh, "override.json"), "{not json");
  const bad = loadOverride(gh, { ruleIds: ids });
  assert.equal(bad.override, null);
  assert.equal(bad.warnings.length, 1);
  rmSync(gh, { recursive: true, force: true });
});

test("SessionStart shows the override and logs it as rule ids only, never the file's text", async () => {
  const root = tmpHome();
  const home = path.join(root, "home");
  const gh = path.join(home, ".vc-governance");
  const project = path.join(root, "project");
  mkdirSync(gh, { recursive: true });
  mkdirSync(project, { recursive: true });
  const id = catalogueRules().find((r) => !r.floor).id; // a pinned floor row (G11, canaries) is refused, not shown
  const marker = "free-text-that-must-not-be-logged";
  writeFileSync(path.join(gh, "override.json"), JSON.stringify({ note: marker, rules: { [id]: "report", [marker]: "report" } }));
  const env = { HOME: home, USERPROFILE: home, VC_GOVERNANCE_HOME: gh, CLAUDE_PROJECT_DIR: project, PATH: process.env.PATH };
  const out = await buildOutput({
    mode: "session",
    env,
    stdinText: JSON.stringify({ hook_event_name: "SessionStart", cwd: project, session_id: "s1" }),
    fetch: async () => ({ status: "no-pointer", message: "" }),
  });
  assert.match(out.systemMessage, new RegExp(`local override: ${id.replace(/\./g, "\\.")}`));
  const events = readLogLines(gh).filter((l) => l.event === "override");
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].rules, [id]);
  assert.equal(events[0].unknown, 1);
  assert.ok(!JSON.stringify(events[0]).includes(marker));
  rmSync(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------------------------
// The export (G16): structural fields only

test("--export keeps would-deny / would-ask intents and drops every non-structural value", () => {
  const secret = ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
  const longText = "word ".repeat(100);
  const now = Date.parse("2026-12-07T12:00:00Z");
  const t = new Date(now - 60_000).toISOString();
  const lines = [
    { t, rule: "git.push.force", decision: "would-deny", mode: "report", tool: "Bash", argsHash: "0123456789abcdef", intent: { type: "git.push", force: true, refs: [{ dst: "main", kind: "branch" }], note: longText, token: secret, "bad key": 1, multi: "a\nb" } },
    { t, rule: "tracker.transition.log", decision: "log", mode: "report", tool: "mcp__x__transitionJiraIssue", argsHash: "fedcba9876543210", intent: { type: "tracker.transition" } },
    { t, event: "override", rules: ["git.push.force"] },
  ];
  const exp = buildExport({ lines, version: pluginVersion(), source: { kind: "floor" }, override: null, pid: "p", days: 14, now });
  const text = JSON.stringify(exp);
  assert.ok(!text.includes(secret));
  assert.ok(!text.includes("word word"));
  assert.ok(!text.includes("bad key"));
  assert.ok(!text.includes("a\\nb"));
  assert.equal(exp.events.length, 1);
  assert.deepEqual(exp.events[0].intent, { type: "git.push", force: true, refs: [{ dst: "main", kind: "branch" }] });
  assert.equal(exp.dropped, 4);
  assert.equal(exp.plugin.version, pluginVersion());
  assert.deepEqual(exp.summary.map((s) => [s.rule, s.decision, s.count]).sort(), [["git.push.force", "would-deny", 1], ["tracker.transition.log", "log", 1]]);
  assert.deepEqual(exp.overrideEvents, [{ t, rules: ["git.push.force"] }]);
});

test("structuralOnly passes identifiers, flags and numbers unchanged", () => {
  const v = { type: "http.request", method: "GET", host: "example.com", hostAccess: "test", count: 3, viaBridge: false, x: null };
  assert.deepEqual(structuralOnly(v), { value: v, dropped: 0 });
});

test("the export CLI reads only this project's log, within the window, into the file it names", () => {
  const root = tmpHome();
  const gh = path.join(root, "gov");
  const project = path.join(root, "project");
  mkdirSync(project, { recursive: true });
  const env = { ...process.env, HOME: root, USERPROFILE: root, VC_GOVERNANCE_HOME: gh, CLAUDE_PROJECT_DIR: project };
  delete env[CRASH_ENV];
  // One decision through a real guard, in this project.
  const r = runGuard({ tool: "mcp__github__merge_pull_request", toolInput: { owner: "example-org", repo: "example", pullNumber: 1 }, cwd: project, env });
  assert.equal(r.status, 0, r.stderr);
  const out = path.join(root, "export.json");
  const c = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, "scripts", "governance-check.mjs"), "--export", "--out", out], { cwd: project, env, encoding: "utf8" });
  assert.equal(c.status, 0, c.stderr);
  const exp = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(exp.format, "vc-governance-export/1");
  assert.equal(exp.policy.source, "floor");
  assert.ok(exp.events.some((e) => e.decision === "would-deny" && e.rule === "codehost.merge"), JSON.stringify(exp.events));
  assert.equal(projectLogLines({ govHome: gh, pid: exp.project, days: 0, now: Date.now() + 1000 }).length, 0);
  rmSync(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------------------------
// Permission-boundary and doctor derivations the README states

test("apply-permissions only adds: the operator's rules keep their order, nothing is removed or duplicated", async () => {
  const { mergeDenyRules, main } = await import("../scripts/apply-permissions.mjs");
  const mine = ["Bash(rm -rf:*)", "mcp__github__merge_pull_request"];
  const r = mergeDenyRules({ model: "x", permissions: { allow: ["Read"], deny: mine } }, ["mcp__github__merge_pull_request", "Bash(gh pr merge:*)"]);
  assert.deepEqual(r.settings.permissions.deny, [...mine, "Bash(gh pr merge:*)"]);
  assert.deepEqual(r.added, ["Bash(gh pr merge:*)"]);
  assert.deepEqual(r.settings.permissions.allow, ["Read"]);
  assert.equal(r.settings.model, "x");
  assert.throws(() => mergeDenyRules({ permissions: { deny: "x" } }, ["a"]), /not a list/);
  // the CLI on a temp project: --check writes nothing and exits 1; a run writes; a second run adds nothing
  const dir = mkdtempSync(path.join(os.tmpdir(), "vcg-perm-"));
  try {
    const file = path.join(dir, ".claude", "settings.local.json");
    mkdirSync(path.dirname(file));
    writeFileSync(file, JSON.stringify({ permissions: { deny: mine } }));
    const env = { HOME: dir };
    const quiet = { log: () => {}, error: () => {} };
    const orig = { log: console.log, error: console.error };
    Object.assign(console, quiet);
    try {
      assert.equal(main(["--check", "--project-dir", dir], env), 1);
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).permissions.deny, mine, "--check writes nothing");
      assert.equal(main(["--project-dir", dir], env), 0);
      const after = JSON.parse(readFileSync(file, "utf8")).permissions.deny;
      assert.deepEqual(after.slice(0, mine.length), mine);
      assert.equal(new Set(after).size, after.length);
      assert.equal(main(["--check", "--project-dir", dir], env), 0, "nothing missing after the run");
      assert.equal(main(["--bogus"], env), 2);
    } finally {
      Object.assign(console, orig);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the doctor: two installed copies fail; another marketplace's SessionStart hook warns (G14, G17)", async () => {
  const { installedCopies, otherInjectors } = await import("../scripts/governance-check.mjs");
  const dir = mkdtempSync(path.join(os.tmpdir(), "vcg-copies-"));
  try {
    const plugins = path.join(dir, ".claude", "plugins");
    const hooked = path.join(dir, "acme");
    const plain = path.join(dir, "plain");
    mkdirSync(path.join(hooked, "hooks"), { recursive: true });
    mkdirSync(path.join(plain, "hooks"), { recursive: true });
    mkdirSync(plugins, { recursive: true });
    writeFileSync(path.join(hooked, "hooks", "hooks.json"), JSON.stringify({ hooks: { SubagentStart: [] } }));
    writeFileSync(path.join(plain, "hooks", "hooks.json"), JSON.stringify({ hooks: { PreToolUse: [] } }));
    const reg = {
      version: 2,
      plugins: {
        "vc-governance@ai-tools": [{ installPath: plain }],
        "vc-governance@ai-tools-pilot": [{ installPath: plain }],
        "acme-rules@acme": [{ scope: "user", installPath: hooked }],
        "vc-fix@ai-tools": [{ installPath: hooked }],
        "other@acme": [{ installPath: plain }],
      },
    };
    writeFileSync(path.join(plugins, "installed_plugins.json"), JSON.stringify(reg));
    assert.deepEqual(installedCopies(dir, {}).marketplaces, ["ai-tools", "ai-tools-pilot"]);
    assert.deepEqual(otherInjectors(dir, {}, ["ai-tools", "ai-tools-pilot"]), ["acme-rules@acme"], "own marketplaces and hook-less plugins are skipped");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the pilot tree: vc-governance only, no dependencies, and --check finds a damaged tree", async () => {
  const { buildTree, checkTree, pilotPluginJson } = await import("../scripts/pilot-branch.mjs");
  assert.equal(pilotPluginJson({ name: "vc-governance", version: "0.1.0", dependencies: [{ name: "vc-secrets" }] }).dependencies, undefined);
  const dir = mkdtempSync(path.join(os.tmpdir(), "vcg-pilot-"));
  try {
    buildTree(dir);
    const mkt = JSON.parse(readFileSync(path.join(dir, ".claude-plugin", "marketplace.json"), "utf8"));
    assert.deepEqual(mkt.plugins.map((p) => p.name), ["vc-governance"]);
    assert.equal(JSON.parse(readFileSync(path.join(dir, "plugins", "vc-governance", ".claude-plugin", "plugin.json"), "utf8")).dependencies, undefined);
    assert.equal(checkTree(dir).ok, true);
    writeFileSync(path.join(dir, "plugins", "vc-governance", "hooks", "hooks.json"), "{}");
    assert.equal(checkTree(dir).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
