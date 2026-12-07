// Spec §15 "Report mode" (G17): a rule in report produces no output at all — never `allow` — and exits 0.
// Proven through a real process that uses hook-io.emit, so a stray write anywhere on the path would show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { PLUGIN_ROOT } from "../hooks/lib/catalogue.mjs";

const lib = (f) => pathToFileURL(join(PLUGIN_ROOT, "hooks", "lib", f)).href;

function runEmit(intents, ctx = {}) {
  const code = `
    import { decide } from ${JSON.stringify(lib("decide.mjs"))};
    import { emit } from ${JSON.stringify(lib("hook-io.mjs"))};
    emit(decide(${JSON.stringify(intents)}, ${JSON.stringify(ctx)}));
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
}

const forcePush = { type: "git.push", force: true, refs: [{ dst: "fix/x", kind: "branch", branch: "fix/x", branchClass: "agent" }] };

test("a report-mode deny prints nothing and exits 0", () => {
  const r = runEmit([forcePush]); // git.push.force ships in report in 0.1.x
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
});

test("a report-mode ask prints nothing and exits 0", () => {
  const r = runEmit([{ type: "git.unclassified", reason: "expansion" }]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});

test("the same rule moved to enforce by the policy prints a deny, never allow", () => {
  const r = runEmit([forcePush], { policy: { modes: { "git.push.force": "enforce" } } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /\[vc-governance git\.push\.force\]$/);
});

test("an enforced rule set to report by the person's override prints nothing", () => {
  const canary = { type: "canary", target: "git" };
  assert.match(runEmit([canary]).stdout, /"deny"/);
  const r = runEmit([canary], { override: { rules: { "canary.git": "report" } } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("no match prints nothing", () => {
  const r = runEmit([{ type: "git.push", refs: [{ dst: "claude/x", kind: "branch", branch: "claude/x", branchClass: "agent" }] }]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});
