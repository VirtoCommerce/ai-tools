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

test("a rule the POLICY enforced and the person's override set back to report prints nothing", () => {
  // Pinned rows (the G11 file rows, bash-local-write, the canaries) never reach decide() with an override:
  // override.mjs drops those entries (engine.test.mjs, and the pilot derivation below).
  const policy = { modes: { "git.push.force": "enforce" } };
  assert.match(runEmit([forcePush], { policy }).stdout, /"deny"/);
  const r = runEmit([forcePush], { policy, override: { rules: { "git.push.force": "report" } } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("no match prints nothing", () => {
  const r = runEmit([{ type: "git.push", refs: [{ dst: "claude/x", kind: "branch", branch: "claude/x", branchClass: "agent" }] }]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

// Derivation (G17 pilot, review finding): with no policy — the pilot build as shipped — and an override.json that
// tries to set every pinned row to report, drive every corpus row through the four real guard entries (shell, files,
// WebFetch, MCP). Only the G11 file-tool rows, the shell write onto a local file and the canaries may print, and each
// of them must print at least once.
test("pilot build: only the pinned rows print, through every guard, whatever override.json says", async () => {
  const { World, loadCorpus, pool, runHook } = await import("./lib/guard-harness.mjs");
  const { rules } = await import("../hooks/lib/catalogue.mjs");
  const { pinnedRuleIds } = await import("../hooks/lib/override.mjs");
  const { readFileSync, writeFileSync } = await import("node:fs");
  const pinned = pinnedRuleIds();
  assert.deepEqual([...pinned].sort(), rules().filter((r) => r.floor && r.mode === "enforce").map((r) => r.id).sort());
  const world = new World();
  try {
    writeFileSync(join(world.govHome, "override.json"), JSON.stringify({ rules: Object.fromEntries([...pinned].map((id) => [id, "report"])) }));
    const calls = [];
    for (const name of ["files", "codehost-mcp", "ado-mcp", "tracker-mcp", "stands-mcp"]) {
      const c = loadCorpus(name);
      for (const row of c.rows) calls.push({ guard: c.guard, tool: row.tool, input: row.input, cwd: row.cwd, files: { ...(c.files || {}), ...(row.files || {}) }, id: row.id });
    }
    for (const f of ["git", "github", "tracker-shell", "stands-shell"]) {
      for (const row of JSON.parse(readFileSync(join(PLUGIN_ROOT, "test", "corpus", `${f}.json`), "utf8")).rows) {
        calls.push({ guard: "guard-bash.mjs", tool: row.shell === "pwsh" ? "PowerShell" : "Bash", input: { command: String(row.command).split("{{SECRET}}").join("x") }, files: {}, id: row.id });
      }
    }
    const results = await pool(
      calls.map((c) => async () => {
        const project = world.project({ files: c.files });
        const cwd = c.cwd ? join(project, c.cwd) : project;
        const { mkdirSync } = await import("node:fs");
        mkdirSync(cwd, { recursive: true });
        const fillIn = (v) => JSON.parse(JSON.stringify(v).split("{{PROJECT}}").join(project.replace(/\\/g, "\\\\")).split("{{HOME}}").join(world.home.replace(/\\/g, "\\\\")).replace(/\{\{SECRET:[a-z0-9-]+\}\}/g, "x"));
        const r = await runHook(c.guard, { session_id: `pilot-${c.id}`, hook_event_name: "PreToolUse", cwd, tool_name: c.tool, tool_input: fillIn(c.input) }, world.env(project));
        return { c, r };
      }),
    );
    const printed = new Set();
    for (const { c, r } of results) {
      if (!r.stdout.trim()) continue;
      const reason = r.out?.hookSpecificOutput?.permissionDecisionReason || "";
      const id = /\[vc-governance ([^\]]+)\]$/.exec(reason)?.[1];
      assert.ok(id && pinned.has(id), `${c.id} (${c.guard}) printed ${r.stdout}`);
      printed.add(id);
    }
    assert.deepEqual([...printed].sort(), [...pinned].sort(), "every pinned row prints somewhere in the corpus");
  } finally {
    world.cleanup();
  }
});
