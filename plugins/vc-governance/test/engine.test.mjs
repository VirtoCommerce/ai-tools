// The engine under the guards (spec G17, G23, G26; §15 Fail-closed for hook I/O): the `when` DSL, the strictness
// order, report → would-*, the person's way back, and that a policy can never lower a mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_ROOT, rules, validateRules } from "../hooks/lib/catalogue.mjs";
import { decide, matchWhen } from "../hooks/lib/decide.mjs";
import { effectiveMode, explainMode } from "../hooks/lib/modes.mjs";
import { failClosedReason, readInput } from "../hooks/lib/hook-io.mjs";
import { loadOverride, pinnedRuleIds } from "../hooks/lib/override.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const row = (id, intent, when, decision, mode = "enforce", extra = {}) => ({ id, intent, when, decision, mode, floor: false, level: "Base", message: `m-${id}`, detail: "rules/details/git.md#x", enforcedMark: "G5", ...extra });

test("the catalogue is valid against the contract", () => {
  assert.deepEqual(validateRules(), []);
});

test("when DSL: equality, membership, not, nonEmpty, some, includes, pattern, empty", () => {
  assert.equal(matchWhen({ a: 1 }, { a: 1 }), true);
  assert.equal(matchWhen({ a: 1 }, { a: "1" }), false);
  assert.equal(matchWhen({ a: ["x", "y"] }, { a: "y" }), true);
  assert.equal(matchWhen({ a: ["x", "y"] }, { a: "z" }), false);
  assert.equal(matchWhen({ a: { not: ["x", "y"] } }, { a: "z" }), true);
  assert.equal(matchWhen({ a: { not: true } }, {}), true, "not matches an absent field");
  assert.equal(matchWhen({ a: { nonEmpty: true } }, { a: [] }), false);
  assert.equal(matchWhen({ a: { nonEmpty: true } }, { a: ["k"] }), true);
  assert.equal(matchWhen({ a: { nonEmpty: false } }, {}), true);
  assert.equal(matchWhen({ r: { some: { k: "b", c: ["p", "o"] } } }, { r: [{ k: "t" }, { k: "b", c: "o" }] }), true);
  assert.equal(matchWhen({ r: { some: { k: "b", c: "p" } } }, { r: [{ k: "b", c: "o" }] }), false);
  assert.equal(matchWhen({ r: { some: { k: "b" } } }, { r: "b" }), false);
  assert.equal(matchWhen({ f: { includes: "--approve" } }, { f: ["-R", "--approve"] }), true);
  assert.equal(matchWhen({ p: { pattern: "(^|/)rest/(api/(2|3|latest)|agile)/" } }, { p: "/rest/api/3/issue/X-1/comment/9" }), true);
  assert.equal(matchWhen({ p: { pattern: "(^|/)rest/(api/(2|3|latest)|agile)/" } }, { p: "/repos/o/r" }), false);
  assert.equal(matchWhen({ p: { pattern: "x" } }, { p: 5 }), false);
  assert.equal(matchWhen({}, { anything: 1 }), true);
  assert.throws(() => matchWhen({ a: { bogus: 1 } }, { a: 1 }), /unknown when operator/);
});

test("strictest wins: deny > ask > log; ties go to the earlier row", () => {
  const rows = [row("l", "t", {}, "log"), row("a1", "t", {}, "ask"), row("d", "t", { x: 1 }, "deny"), row("a2", "t", {}, "ask")];
  assert.equal(decide([{ type: "t" }], { rules: rows }).emit, "ask");
  assert.equal(decide([{ type: "t" }], { rules: rows }).reason, "m-a1 [vc-governance a1]");
  const v = decide([{ type: "t" }, { type: "t", x: 1 }], { rules: rows });
  assert.equal(v.emit, "deny");
  assert.equal(v.reason, "m-d [vc-governance d]");
  assert.deepEqual(v.matches.map((m) => m.id), ["l", "a1", "a2", "l", "a1", "d", "a2"]);
  assert.equal(decide([{ type: "t" }], { rules: [row("l", "t", {}, "log")] }).emit, null);
  assert.equal(decide([], { rules: rows }).emit, null);
  assert.equal(decide([{ type: "other" }], { rules: rows }).matches.length, 0);
});

test("report rows become would-deny / would-ask and never win over an enforced ask", () => {
  const rows = [row("d", "t", {}, "deny", "report"), row("a", "t", {}, "ask", "report"), row("l", "t", {}, "log", "report")];
  const v = decide([{ type: "t" }], { rules: rows });
  assert.equal(v.emit, null);
  assert.equal(v.reason, "");
  assert.deepEqual(v.matches.map((m) => m.effective), ["would-deny", "would-ask", "log"]);
  const w = decide([{ type: "t" }], { rules: [...rows, row("e", "t", {}, "ask")] });
  assert.equal(w.emit, "ask");
  assert.match(w.reason, /vc-governance e\]$/);
});

test("the policy moves report → enforce only; it can never lower a mode, floor row or not", () => {
  const floorEnforced = row("f", "t", {}, "deny", "enforce", { floor: true });
  const plainEnforced = row("p", "t", {}, "deny", "enforce");
  const reported = row("r", "t", {}, "deny", "report");
  const policy = { modes: { f: "report", p: "report", r: "enforce" } };
  assert.equal(effectiveMode(floorEnforced, { policy }), "enforce");
  assert.equal(effectiveMode(plainEnforced, { policy }), "enforce");
  assert.deepEqual(explainMode(reported, { policy }), { mode: "enforce", source: "policy" });
  assert.equal(effectiveMode(reported, { policyModes: { r: "bogus" } }), "report");
  const v = decide([{ type: "t" }], { rules: [floorEnforced], policy });
  assert.equal(v.emit, "deny");
});

test("the person's override is the way back: enforce → report, recorded as its source", () => {
  const r = row("x", "t", {}, "deny", "enforce", { floor: true });
  assert.deepEqual(explainMode(r, { override: { rules: { x: "report" } } }), { mode: "report", source: "override" });
  assert.deepEqual(explainMode(r, { policy: { modes: { x: "enforce" } }, override: { rules: { x: "report" } } }), { mode: "report", source: "override" });
  assert.equal(effectiveMode(r, { override: { rules: { x: "enforce" } } }), "enforce");
  const reported = row("y", "t", {}, "deny", "report");
  assert.equal(effectiveMode(reported, { override: { rules: { y: "enforce" } } }), "report", "the override only lowers");
  const v = decide([{ type: "t" }], { rules: [r], override: { rules: { x: "report" } } });
  assert.equal(v.emit, null);
  assert.equal(v.matches[0].effective, "would-deny");
  assert.equal(v.matches[0].modeSource, "override");
});

test("pilot 0.1.x modes: report everywhere except the G11 file-tool rows, the shell write onto a local file and the canaries", () => {
  const enforced = rules().filter((r) => r.mode === "enforce").map((r) => r.id).sort();
  assert.deepEqual(enforced, ["bash-local-write", "canary.browser", "canary.file", "canary.git", "canary.webfetch", "files.local", "files.tracked"]);
  for (const id of enforced) assert.equal(rules().find((r) => r.id === id).floor, true, id);
});

test("the pinned set an override cannot touch is derived from the catalogue: floor rows this build enforces", () => {
  const pinned = [...pinnedRuleIds()].sort();
  assert.deepEqual(pinned, rules().filter((r) => r.floor && r.mode === "enforce").map((r) => r.id).sort());
  assert.deepEqual(pinned, ["bash-local-write", "canary.browser", "canary.file", "canary.git", "canary.webfetch", "files.local", "files.tracked"]);
  const synthetic = [row("a", "t", {}, "deny", "enforce", { floor: true }), row("b", "t", {}, "deny", "enforce"), row("c", "t", {}, "deny", "report", { floor: true })];
  assert.deepEqual([...pinnedRuleIds(synthetic)], ["a"], "a floor row in report, or an enforced non-floor row, is not pinned");
});

test("loadOverride ignores, with a warning, every entry for a pinned row and keeps the rest", () => {
  const gh = mkdtempSync(join(tmpdir(), "vcg-ov-"));
  try {
    writeFileSync(join(gh, "override.json"), JSON.stringify({ rules: { "files.local": "report", "canary.git": "report", "bash-local-write": "report", "git.push.force": "report" } }));
    const o = loadOverride(gh, { ruleIds: rules().map((r) => r.id) });
    assert.deepEqual(o.override, { rules: { "git.push.force": "report" } });
    assert.equal(o.pinned, 3);
    assert.ok(o.warnings.some((w) => /3 entries ignored/.test(w) && /pinned/.test(w)), o.warnings.join("; "));
  } finally {
    rmSync(gh, { recursive: true, force: true });
  }
});

test("catalogue decisions on representative intents (floor, enforced as in 0.2.0)", () => {
  const all = Object.fromEntries(rules().map((r) => [r.id, "enforce"]));
  const ctx = { policy: { modes: all } };
  const ref = (branchClass, kind = "branch") => ({ dst: "x", kind, branch: "x", branchClass });
  const cases = [
    [{ type: "git.push", force: true, refs: [ref("agent")] }, "deny"],
    [{ type: "git.push", refs: [ref("agent")] }, null],
    [{ type: "git.push", refs: [ref("agent"), ref("protected")] }, "deny"],
    [{ type: "git.push", refs: [ref("other")] }, "deny"],
    [{ type: "git.push", refs: [ref("release")] }, "ask"],
    [{ type: "git.push", refs: [ref("unknown")] }, "ask"],
    [{ type: "git.push", refs: [ref(undefined, "tag")] }, "ask"],
    [{ type: "git.push", tagsFlag: true, refs: [ref("agent")] }, "ask"],
    [{ type: "git.config-flag", key: "user.name" }, null],
    [{ type: "git.config-flag", key: "user.email" }, null],
    [{ type: "git.config-flag", key: "alias.p" }, "deny"],
    [{ type: "git.local", op: "reset-hard" }, null],
    [{ type: "git.unclassified", reason: "expansion" }, "ask"],
    [{ type: "gh.op", cmd: "pr", sub: "merge" }, "deny"],
    [{ type: "gh.op", cmd: "pr", sub: "review", event: "COMMENT" }, null],
    [{ type: "gh.op", cmd: "api", apiMethod: "POST", event: "APPROVE" }, "deny"],
    [{ type: "repo.admin", action: "fork", viaBridge: true }, null],
    [{ type: "repo.admin", action: "fork" }, "deny"],
    [{ type: "ci.run", action: "rerun" }, "ask"],
    [{ type: "codehost.write", tool: "create_or_update_file", action: "file-write", branchClass: "agent" }, null],
    [{ type: "codehost.write", tool: "create_or_update_file", action: "file-write", branchClass: "protected" }, "deny"],
    [{ type: "codehost.write", tool: "push_files", action: "push-files", branchClass: "release" }, "ask"],
    [{ type: "codehost.write", tool: "repo_file_write", action: "api-commit", branchClass: "agent" }, "deny"],
    [{ type: "tracker.write", tool: "executeDestructive", action: "destructive" }, "deny"],
    [{ type: "tracker.write", tool: "addCommentToJiraIssue", action: "comment" }, null],
    [{ type: "tracker.transition", tool: "transitionJiraIssue", tracker: "jira", transitionPolicy: "none" }, null],
    [{ type: "tracker.transition", tool: "transitionJiraIssue", tracker: "jira", transitionPolicy: "ask" }, "ask"],
    [{ type: "http.request", client: "curl", method: "DELETE", host: "example.atlassian.net", path: "/rest/api/2/issue/X-1/comment/7", hostAccess: "unknown" }, "deny"],
    [{ type: "http.request", client: "curl", method: "PUT", host: "example.atlassian.net", path: "/rest/api/2/issue/X-1/comment/7", hostAccess: "unknown" }, null],
    [{ type: "http.request", client: "webfetch", method: "GET", host: "www.example.com", hostAccess: "off-limits" }, "deny"],
    [{ type: "browser.open", tool: "browser_navigate", host: "qa.example.com", hostAccess: "test" }, null],
    [{ type: "file.write", tool: "Edit", path: ".mcp.json", pathClass: "local", via: "tool" }, "deny"],
    [{ type: "file.write", tool: "Edit", path: ".claude/settings.json", pathClass: "tracked", via: "tool" }, "ask"],
    [{ type: "file.write", tool: "Edit", path: "src/a.ts", pathClass: "none", via: "tool" }, null],
    [{ type: "publish", destination: "github", secretKinds: ["github-pat"] }, "deny"],
    [{ type: "publish", destination: "github", secretKinds: [] }, null],
    [{ type: "command.listed", script: "scripts/hotfix/hotfix-release.ts", decisionFromPolicy: "ask" }, "ask"],
    [{ type: "canary", target: "webfetch" }, "deny"],
  ];
  for (const [intent, want] of cases) assert.equal(decide([intent], ctx).emit, want, JSON.stringify(intent));
});

test("readInput: empty, invalid, non-object and oversize input are errors with a class", () => {
  assert.deepEqual(readInput({ text: "" }), { ok: false, error: "stdin-empty" });
  assert.deepEqual(readInput({ text: "{nope" }), { ok: false, error: "invalid-json" });
  assert.deepEqual(readInput({ text: "[1]" }), { ok: false, error: "not-an-object" });
  assert.deepEqual(readInput({ text: '{"a":1}', maxBytes: 3 }), { ok: false, error: "stdin-too-large" });
  assert.deepEqual(readInput({ text: '{"tool_name":"Bash"}' }), { ok: true, input: { tool_name: "Bash" } });
});

test("readInput from a real stdin, and failClosed prints a deny with the contract's reason", () => {
  const io = pathToFileURL(join(PLUGIN_ROOT, "hooks", "lib", "hook-io.mjs")).href;
  const code = `import { readInput, failClosed } from ${JSON.stringify(io)};
    const r = readInput(); if (r.ok) process.stdout.write(JSON.stringify(r.input), () => process.exit(0)); else failClosed(r.error);`;
  const ok = spawnSync(process.execPath, ["--input-type=module", "-e", code], { input: '{"tool_name":"Bash","tool_input":{"command":"ls"}}', encoding: "utf8" });
  assert.deepEqual(JSON.parse(ok.stdout), { tool_name: "Bash", tool_input: { command: "ls" } });
  for (const [input, cls] of [["", "stdin-empty"], ["{x", "invalid-json"]]) {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { input, encoding: "utf8" });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
    assert.equal(out.permissionDecisionReason, failClosedReason(cls));
  }
});
