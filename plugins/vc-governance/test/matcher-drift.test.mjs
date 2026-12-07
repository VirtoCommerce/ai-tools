// Spec §15 "Matcher drift": hooks.json and every guard's tool list come from catalogue/tools.json and agree;
// every MCP matcher is ^mcp__.+__(…)$; every PreToolUse guard fails closed with a timeout; inject fails open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GUARD_TIMEOUT_S, INJECT_TIMEOUT_S } from "../hooks/lib/budgets.mjs";
import { PLUGIN_ROOT, families, familyForTool, knownIntentTypes, matcherFor, rules } from "../hooks/lib/catalogue.mjs";
import { HOOKS_JSON, INJECT_EVENTS, renderHooks } from "../scripts/gen-hooks.mjs";

const hooksText = readFileSync(HOOKS_JSON, "utf8");
const hooks = JSON.parse(hooksText).hooks;

/** How Claude Code reads a matcher: plain characters = an exact list split on |, anything else = a JS regex. */
function claudeMatches(matcher, toolName) {
  if (matcher === undefined || matcher === "" || matcher === "*") return true;
  if (/^[A-Za-z0-9_\- ,|]+$/.test(matcher)) return matcher.split(/[|,]/).map((s) => s.trim()).includes(toolName);
  return new RegExp(matcher).test(toolName);
}

function registrationsFor(toolName) {
  return hooks.PreToolUse.filter((e) => claudeMatches(e.matcher, toolName));
}

test("hooks.json is exactly the generator's output", () => {
  assert.equal(hooksText, renderHooks());
});

test("every MCP matcher is anchored as ^mcp__.+__(…)$", () => {
  const mcp = hooks.PreToolUse.filter((e) => e.matcher.startsWith("^mcp"));
  const mcpFamilies = Object.values(families()).filter((f) => f.kind === "mcp");
  assert.equal(mcp.length, mcpFamilies.length);
  for (const e of mcp) {
    assert.match(e.matcher, /^\^mcp__\.\+__\([A-Za-z0-9_|]+\)\$$/, e.matcher);
  }
  for (const e of hooks.PreToolUse) {
    if (!e.matcher.startsWith("^mcp")) assert.doesNotMatch(e.matcher, /mcp__/, `an MCP matcher without the anchored form: ${e.matcher}`);
  }
});

test("every PreToolUse guard registration fails closed with the guard timeout", () => {
  for (const e of hooks.PreToolUse) {
    assert.equal(e.hooks.length, 1);
    const h = e.hooks[0];
    assert.equal(h.type, "command");
    assert.equal(h.onFailure, "block", e.matcher);
    assert.equal(h.timeout, GUARD_TIMEOUT_S, e.matcher);
    assert.match(h.command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/guard-(bash|files|mcp)\.mjs"$/);
  }
});

test("the inject registrations carry no onFailure, a timeout, and the event argument", () => {
  for (const [event, arg] of Object.entries(INJECT_EVENTS)) {
    const regs = hooks[event];
    assert.equal(regs.length, 1, event);
    assert.equal(regs[0].matcher, undefined);
    const h = regs[0].hooks[0];
    assert.equal("onFailure" in h, false, event);
    assert.equal(h.timeout, INJECT_TIMEOUT_S);
    assert.equal(h.command, `node "\${CLAUDE_PLUGIN_ROOT}/hooks/inject-rules.mjs" ${arg}`);
  }
  assert.deepEqual(Object.keys(hooks).sort(), ["PreToolUse", ...Object.keys(INJECT_EVENTS)].sort());
});

test("every catalogue tool reaches exactly one registration, its family's guard, on any server", () => {
  const servers = ["github", "plugin_x_github", "0df66f06-8af6-408c-bc92-e360e9721bec", "a__b"];
  for (const [name, fam] of Object.entries(families())) {
    for (const tool of fam.tools) {
      const names = fam.kind === "mcp" ? servers.map((s) => `mcp__${s}__${tool}`) : [tool];
      for (const full of names) {
        const regs = registrationsFor(full);
        assert.equal(regs.length, 1, `${full} matched ${regs.length} registrations`);
        assert.equal(regs[0].hooks[0].command, `node "\${CLAUDE_PLUGIN_ROOT}/hooks/${fam.guard}"`, full);
        assert.equal(familyForTool(full), name, full);
      }
    }
  }
});

test("matchers do not over-match: near-miss names and bare MCP names reach no guard", () => {
  for (const fam of Object.values(families())) {
    for (const tool of fam.tools) {
      if (fam.kind === "mcp") {
        assert.equal(registrationsFor(tool).length, 0, `bare ${tool}`);
        assert.equal(registrationsFor(`mcp__github__${tool}_x`).length, 0, `${tool}_x`);
        assert.equal(registrationsFor(`mcp__github__x${tool}`).length, 0, `x${tool}`);
      } else {
        assert.equal(registrationsFor(`${tool}x`).length, 0, `${tool}x`);
      }
    }
  }
  for (const read of ["Read", "Grep", "Glob", "mcp__github__get_file_contents", "mcp__atlassian__getJiraIssue", "mcp__kb__kb_ask"]) {
    assert.equal(registrationsFor(read).length, 0, read);
  }
});

test("every guard script a registration names is a hooks/ file of this plugin", () => {
  for (const fam of Object.values(families())) assert.match(fam.guard, /^guard-(bash|files|mcp)\.mjs$/);
  assert.equal(matcherFor(families().bash), "Bash|PowerShell");
  assert.equal(join(PLUGIN_ROOT, "hooks", "hooks.json"), HOOKS_JSON);
});

test("every intent a rule names is produced by some tools.json family", () => {
  const known = new Set(knownIntentTypes());
  for (const r of rules()) assert.ok(known.has(r.intent), `${r.id}: ${r.intent}`);
});

test("uncertain names are listed in their family's tools", () => {
  for (const [name, fam] of Object.entries(families())) {
    for (const u of fam.uncertain ?? []) assert.ok(fam.tools.includes(u), `${name}: ${u}`);
  }
});
