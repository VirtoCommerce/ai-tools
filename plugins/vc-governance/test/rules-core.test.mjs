/**
 * rules-core.test.mjs — spec §15 "Injection tests" (G3, G14, G17, §16 L2).
 *
 * - the rendered core is ≤ CORE_MAX_CHARS for every fixture policy, every build configuration and both variants;
 * - a rule marked [enforced] is in enforce mode, and no mark is written by hand in the template;
 * - the subagent copy keeps every enforced rule;
 * - inject-rules prints valid JSON with additionalContext; fails open on garbage and on an event mismatch;
 * - a host profile injects nothing;
 * - the output is complete when stdout is a slow pipe.
 *
 * Every run uses a temporary HOME and VC_GOVERNANCE_HOME and a minimal environment (no VC_SECRETS), so nothing reads
 * or writes the real ~/.claude, ~/.vc-governance or a vc-secrets store, and no fetch leaves the machine.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTEXT_CAP_CHARS, CORE_MAX_CHARS } from "../hooks/lib/budgets.mjs";
import { explainMode } from "../hooks/lib/modes.mjs";
import { cacheKey, writeCache } from "../hooks/lib/policy.mjs";
import {
  TEMPLATE, buildConfigurations, check, effectiveFixture, fixturePolicies, renderCoreDetailed,
} from "../scripts/render-core.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "..", "hooks", "inject-rules.mjs");
const MARK_RE = /\[(enforced|partly enforced|report|rule)\]/g;

function sandbox() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vcg-core-"));
  const home = path.join(dir, "home");
  const proj = path.join(dir, "proj");
  mkdirSync(home, { recursive: true });
  mkdirSync(proj, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, VC_GOVERNANCE_HOME: path.join(home, ".vc-governance"), CLAUDE_PROJECT_DIR: proj };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return { dir, home, proj, env, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Run the hook; `readDelayMs` holds stdout unread for a while (a slow pipe). */
function runHook(mode, stdin, env, { readDelayMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK, mode], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    if (readDelayMs) {
      child.stdout.pause();
      setTimeout(() => child.stdout.resume(), readDelayMs);
    }
    child.stdout.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
    child.stdin.end(stdin);
  });
}

const input = (event, cwd) => JSON.stringify({ hook_event_name: event, cwd, session_id: "test-session" });

test("every fixture policy renders within the core budget (render-core --check)", () => {
  const r = check();
  assert.ok(r.ok, r.lines.join("\n"));
  assert.ok(fixturePolicies().length >= 4, "floor, template policy and the three fixtures");
});

test("each fixture, build configuration and variant renders ≤ CORE_MAX_CHARS with no marker left", () => {
  for (const cfg of buildConfigurations()) {
    for (const { name, policy } of fixturePolicies()) {
      const eff = effectiveFixture(policy, cfg.rules);
      for (const variant of ["session", "subagent"]) {
        const { text } = renderCoreDetailed(eff, { variant, rules: cfg.rules });
        assert.ok(text.length <= CORE_MAX_CHARS, `${name} ${cfg.name}/${variant}: ${text.length}`);
        assert.doesNotMatch(text, /\{\{|\}\}|<!--/, `${name}: an unrendered marker or comment`);
      }
    }
  }
});

test("no mark is written by hand in the template", () => {
  const tpl = readFileSync(TEMPLATE, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  // The legend names the marks once each; every other mark must come from a {{mark}} marker.
  const legend = tpl.split("\n").filter((l) => !/\{\{mark/.test(l)).join("\n");
  const handwritten = (legend.match(MARK_RE) || []).length;
  assert.equal(handwritten, 3, "only the legend's [enforced], [report] and [rule]");
});

test("a rule marked [enforced] is in enforce mode, in every build configuration", () => {
  for (const cfg of buildConfigurations()) {
    for (const { name, policy } of fixturePolicies()) {
      const eff = effectiveFixture(policy, cfg.rules);
      const { text, marks } = renderCoreDetailed(eff, { rules: cfg.rules });
      const byId = new Map(cfg.rules.map((r) => [r.id, r]));
      for (const m of marks) {
        const guarding = m.ids.map((id) => byId.get(id)).filter((r) => r && r.decision !== "log");
        const modes = guarding.map((r) => explainMode(r, { policy: eff }).mode);
        if (m.mark === "[enforced]") assert.ok(modes.length && modes.every((x) => x === "enforce"), `${name} ${cfg.name}: ${m.ids}`);
        if (m.mark === "[report]") assert.ok(modes.length && modes.every((x) => x === "report"), `${name} ${cfg.name}: ${m.ids}`);
        if (m.mark === "[rule]") assert.equal(modes.length, 0, `${name} ${cfg.name}: ${m.ids}`);
      }
      // Every mark in the text beyond the legend's three is a computed one.
      assert.equal((text.match(MARK_RE) || []).length - 3, marks.length, `${name} ${cfg.name}`);
    }
  }
  // The pilot build enforces the file-tool rows: their marks must read [enforced] there.
  const pilot = renderCoreDetailed(null, {});
  assert.ok(pilot.marks.some((m) => m.ids.includes("files.local") && m.mark === "[enforced]"));
});

test("an override to report takes a rule out of [enforced] and is named in the core", () => {
  const override = { rules: { "files.local": "report" } };
  const { text, marks } = renderCoreDetailed(null, { override });
  assert.ok(marks.some((m) => m.ids.includes("files.local") && m.mark === "[report]"));
  assert.match(text, /override sets `files\.local` to report/);
});

test("the subagent copy keeps every enforced rule and drops the setup section", () => {
  for (const cfg of buildConfigurations()) {
    for (const { name, policy } of fixturePolicies()) {
      const eff = effectiveFixture(policy, cfg.rules);
      const s = renderCoreDetailed(eff, { variant: "session", rules: cfg.rules });
      const a = renderCoreDetailed(eff, { variant: "subagent", rules: cfg.rules });
      const key = (m) => m.ids.join(",");
      const sub = new Set(a.marks.filter((m) => m.mark === "[enforced]").map(key));
      for (const m of s.marks.filter((x) => x.mark === "[enforced]")) assert.ok(sub.has(key(m)), `${name} ${cfg.name}: ${key(m)}`);
      assert.match(s.text, /## Setup/);
      assert.doesNotMatch(a.text, /## Setup/);
    }
  }
});

test("inject-rules prints valid JSON with additionalContext for both events", async () => {
  const sb = sandbox();
  try {
    for (const [mode, event] of [["session", "SessionStart"], ["subagent", "SubagentStart"]]) {
      const r = await runHook(mode, input(event, sb.proj), sb.env);
      assert.equal(r.code, 0, r.err);
      const o = JSON.parse(r.out);
      assert.equal(o.hookSpecificOutput.hookEventName, event);
      const ctx = o.hookSpecificOutput.additionalContext;
      assert.ok(ctx.length > 0 && ctx.length <= CORE_MAX_CHARS && ctx.length <= CONTEXT_CAP_CHARS);
      assert.match(ctx, /built-in floor/);
      if (event === "SessionStart") assert.match(o.systemMessage, /built-in floor/);
      else assert.equal(o.systemMessage, undefined);
    }
  } finally {
    sb.cleanup();
  }
});

test("inject-rules applies the cached policy, names a failed fetch and the override", async () => {
  const sb = sandbox();
  try {
    const pointer = { url: "https://github.com/example-org/agent-governance", ref: "main", path: "policy.json" };
    mkdirSync(path.join(sb.proj, ".claude"), { recursive: true });
    writeFileSync(path.join(sb.proj, ".claude", "vc-governance.json"), JSON.stringify({ policy: pointer }));
    const policy = JSON.parse(readFileSync(path.join(HERE, "fixtures", "policies", "virto-draft.json"), "utf8"));
    policy.git.protectedBranches = ["release-candidate/*"];
    writeCache(sb.env.VC_GOVERNANCE_HOME, cacheKey(pointer.url, pointer.ref, pointer.path), policy, { commit: "a".repeat(40), fetchedAt: new Date().toISOString() });
    writeFileSync(path.join(sb.env.VC_GOVERNANCE_HOME, "override.json"), JSON.stringify({ rules: { "git.push.other-branch": "report" } }));
    const r = await runHook("session", input("SessionStart", sb.proj), sb.env);
    assert.equal(r.code, 0, r.err);
    const o = JSON.parse(r.out);
    const ctx = o.hookSpecificOutput.additionalContext;
    assert.match(ctx, /`release-candidate\/\*`/);
    assert.match(ctx, /`judge\/\*`/);
    assert.match(ctx, /policy fetch: no-vc-secrets/, "no launcher in the sandbox: the fetch status is stated");
    assert.match(ctx, /override sets `git\.push\.other-branch` to report/);
    assert.match(o.systemMessage, /local override: git\.push\.other-branch/);
    assert.match(o.systemMessage, /no-vc-secrets/);
  } finally {
    sb.cleanup();
  }
});

test("inject-rules fails open: garbage stdin, empty stdin, an event mismatch, an unknown registration", async () => {
  const sb = sandbox();
  try {
    const cases = [
      ["session", "{not json"],
      ["subagent", ""],
      ["subagent", input("SessionStart", sb.proj)],
      ["bogus", input("SessionStart", sb.proj)],
    ];
    for (const [mode, stdin] of cases) {
      const r = await runHook(mode, stdin, sb.env);
      assert.equal(r.code, 0, `${mode}: ${r.err}`);
      const o = JSON.parse(r.out);
      assert.equal(o.hookSpecificOutput, undefined, `${mode}: no context, no decision`);
      assert.match(o.systemMessage, /rules were not injected/);
    }
  } finally {
    sb.cleanup();
  }
});

test("a host-governed profile injects nothing", async () => {
  const sb = sandbox();
  try {
    for (const governance of [{ host: "client-governance@client-marketplace" }, { secrets: "host" }]) {
      writeFileSync(path.join(sb.proj, "project-profile.json"), JSON.stringify({ governance }));
      for (const [mode, event] of [["session", "SessionStart"], ["subagent", "SubagentStart"]]) {
        const r = await runHook(mode, input(event, sb.proj), sb.env);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.out, "", `${JSON.stringify(governance)} ${mode}`);
      }
    }
  } finally {
    sb.cleanup();
  }
});

test("the output is complete when stdout is a slow pipe", async () => {
  const sb = sandbox();
  try {
    const r = await runHook("session", input("SessionStart", sb.proj), sb.env, { readDelayMs: 300 });
    assert.equal(r.code, 0, r.err);
    assert.ok(r.out.endsWith("\n"));
    assert.ok(JSON.parse(r.out).hookSpecificOutput.additionalContext.length > 0);
  } finally {
    sb.cleanup();
  }
});
