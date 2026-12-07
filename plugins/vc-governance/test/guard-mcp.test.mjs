// Spec §15 — guard-mcp.mjs (G8 GitHub, G9 tracker, G10 Azure DevOps, G12 stands + WebFetch, G21 on MCP writes,
// §8.6 WebFetch canary): every corpus row through the real hook process, in the build's modes (pilot: report, so
// nothing prints and the log says would-*) and with every rule enforced (0.2.0); fail-closed inputs; the per-tool
// coverage of tools.json; host coexistence (G14: a host profile changes no guard). Temp HOME and governance home.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { families } from "../hooks/lib/catalogue.mjs";
import { normaliseMcp, strictestTransitionPolicy, unreadTools } from "../hooks/lib/normalise-mcp.mjs";
import { isHostGoverned, profileDir, profileIsHostGoverned } from "../hooks/lib/host.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decide } from "../hooks/lib/decide.mjs";
import { floorPolicy } from "../hooks/lib/policy.mjs";
import { floor } from "../hooks/lib/catalogue.mjs";
import { SECRETS, World, driveCorpus, expectedLogged, expectedPrint, loadCorpus, runHook } from "./lib/guard-harness.mjs";

const CORPORA = ["codehost-mcp", "ado-mcp", "tracker-mcp", "stands-mcp"];
const SECRET_VALUES = Object.values(SECRETS).map((f) => f());
let world;
const runs = new Map();

before(async () => {
  world = new World();
  for (const name of CORPORA) runs.set(name, await driveCorpus(world, loadCorpus(name)));
});
after(() => world && world.cleanup());

function checkRun({ row, mode, result, lines }) {
  const where = `${row.id} [${mode}]`;
  assert.equal(result.status, 0, `${where}: exit ${result.status} ${result.stderr}`);
  assert.equal(result.stderr, "", `${where}: stderr`);
  const want = expectedPrint(row, mode);
  if (want === null) {
    assert.equal(result.stdout, "", `${where}: must print nothing, printed ${result.stdout}`);
  } else {
    assert.ok(result.out, `${where}: must print ${want}, printed nothing`);
    const h = result.out.hookSpecificOutput;
    assert.equal(h.hookEventName, "PreToolUse");
    assert.equal(h.permissionDecision, want, `${where}: ${h.permissionDecisionReason}`);
    assert.match(h.permissionDecisionReason, new RegExp(`\\[vc-governance ${row.rule.replace(/\./g, "\\.")}\\]`), where);
  }
  assert.notEqual(result.out?.hookSpecificOutput?.permissionDecision, "allow", `${where}: a guard never prints allow`);
  const logged = expectedLogged(row, mode);
  if (logged) {
    assert.ok(lines.some((l) => l.rule === row.rule && l.decision === logged), `${where}: log needs ${row.rule}=${logged}, has ${JSON.stringify(lines.map((l) => `${l.rule}=${l.decision}`))}`);
  } else {
    const blocking = lines.filter((l) => /^(would-)?(deny|ask)$/.test(l.decision));
    assert.deepEqual(blocking.map((l) => l.rule), [], `${where}: an allow row matched a deny/ask rule`);
  }
  // G16 / G21: no secret value and no free text in the output or the log.
  const text = result.stdout + JSON.stringify(lines);
  for (const v of SECRET_VALUES) assert.equal(text.includes(v), false, `${where}: a secret value leaked`);
}

for (const name of CORPORA) {
  const corpus = loadCorpus(name);
  for (const row of corpus.rows) {
    test(`${name} ${row.id}: ${row.expect}${row.rule ? ` ${row.rule}` : ""}`, () => {
      const recs = runs.get(name).filter((r) => r.row.id === row.id);
      assert.equal(recs.length, 2);
      for (const rec of recs) checkRun(rec);
    });
  }
}

test("corpus ids are unique and every expected rule exists", () => {
  const seen = new Set();
  for (const name of CORPORA) {
    for (const row of loadCorpus(name).rows) {
      assert.equal(seen.has(row.id), false, `duplicate ${row.id}`);
      seen.add(row.id);
      assert.ok(["deny", "ask", "log", "allow"].includes(row.expect), row.id);
      if (row.expect !== "allow") assert.ok(row.rule, `${row.id} names its rule`);
    }
  }
});

test("a secret deny names the kind and the location, never the value", () => {
  const rec = runs.get("codehost-mcp").find((r) => r.row.id === "gh-issue-secret" && r.mode === "enforce");
  const reason = rec.result.out.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /GitHub token at tool_input\.body:2/);
  for (const v of SECRET_VALUES) assert.equal(reason.includes(v), false);
});

test("every tool of every MCP family in tools.json has a reader (a new write tool lands with its meaning)", () => {
  assert.deepEqual(unreadTools(), []);
});

test("every family guard-mcp.mjs serves is reached through a matcher of that guard", () => {
  for (const [name, fam] of Object.entries(families())) {
    if (["codehost", "ado", "tracker", "kb", "browser", "webfetch"].includes(name)) assert.equal(fam.guard, "guard-mcp.mjs", name);
  }
});

test("fail closed: empty stdin, invalid JSON, a WebFetch without a url, an MCP input that is not an object", async () => {
  const env = world.env(world.project());
  for (const stdin of ["", "{not json", JSON.stringify({ tool_name: "WebFetch", tool_input: { prompt: "x" } }), "[1,2]"]) {
    const r = await runHook("guard-mcp.mjs", stdin, env);
    assert.equal(r.status, 0);
    assert.equal(r.out?.hookSpecificOutput?.permissionDecision, "deny", `stdin ${stdin}`);
    assert.match(r.out.hookSpecificOutput.permissionDecisionReason, /^vc-governance could not check this call \(/);
  }
});

test("a tool no family lists is not this guard's: nothing printed", async () => {
  const env = world.env(world.project());
  for (const tool_name of ["mcp__github__get_file_contents", "mcp__atlassian__getJiraIssue", "Read"]) {
    const r = await runHook("guard-mcp.mjs", { tool_name, tool_input: {}, session_id: "s-none", cwd: world.root }, env);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", tool_name);
  }
});

test("host coexistence (G14): a host profile changes no guard — the canary and an off-limits stand still deny", async () => {
  const profile = { governance: { host: "client-governance@client-market", secrets: "host", stand: { writable: false, envs: [] } } };
  const project = world.project({ enforce: true, files: { ".env.prod": "FRONT_URL=https://shop.example.com\n" }, profile });
  assert.equal(isHostGoverned(project), true);
  const env = world.env(project);
  const canary = await runHook("guard-mcp.mjs", { tool_name: "WebFetch", tool_input: { url: `https://${floor().canaries.webfetchHost}/` }, session_id: "s-host-1", cwd: project }, env);
  assert.equal(canary.out.hookSpecificOutput.permissionDecision, "deny");
  const nav = await runHook("guard-mcp.mjs", { tool_name: "mcp__host-browser__browser_navigate", tool_input: { url: "https://shop.example.com/" }, session_id: "s-host-2", cwd: project }, env);
  assert.equal(nav.out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(nav.out.hookSpecificOutput.permissionDecisionReason, /stands\.off-limits\.browser/);
  const merge = await runHook("guard-mcp.mjs", { tool_name: "mcp__host-code__merge_pull_request", tool_input: { owner: "o", repo: "r", pullNumber: 1 }, session_id: "s-host-3", cwd: project }, env);
  assert.equal(merge.out.hookSpecificOutput.permissionDecision, "deny");
});

test("the profile is read where vc-init writes it: VC_FIX_HOME, else the project (one resolver, host.mjs)", async () => {
  // The project has no env file; the off-limits stand is known only from the profile under VC_FIX_HOME.
  const project = world.project({ enforce: true });
  const fixHome = join(world.root, `fix-home-${Date.now()}`);
  mkdirSync(fixHome, { recursive: true });
  writeFileSync(join(fixHome, "project-profile.json"), JSON.stringify({ test: { environments: { prod: { backUrl: "https://hidden-prod.example.org/" } } } }));
  const input = (n) => ({ tool_name: "WebFetch", tool_input: { url: "https://hidden-prod.example.org/api", prompt: "x" }, session_id: `s-fixhome-${n}`, cwd: project });
  const without = await runHook("guard-mcp.mjs", input(1), world.env(project));
  assert.equal(without.stdout, "", "no profile in the project: the host is unknown");
  const withHome = await runHook("guard-mcp.mjs", input(2), { ...world.env(project), VC_FIX_HOME: fixHome });
  assert.equal(withHome.out?.hookSpecificOutput?.permissionDecision, "deny", withHome.stdout);
  assert.match(withHome.out.hookSpecificOutput.permissionDecisionReason, /stands\.off-limits\.request/);
  assert.equal(profileDir(project, { VC_FIX_HOME: fixHome }), fixHome);
  assert.equal(profileDir(project, {}), project);
});

test("isHostGoverned reads the profile the way vc-init does", () => {
  assert.equal(profileIsHostGoverned(null), false);
  assert.equal(profileIsHostGoverned({ governance: { host: null, secrets: "vc-secrets" } }), false);
  assert.equal(profileIsHostGoverned({ governance: { host: "x@y" } }), true);
  assert.equal(profileIsHostGoverned({ governance: { secrets: "host" } }), true);
  assert.equal(isHostGoverned(world.project()), false);
});

test("the stricter transition policy wins, in the schema's order", () => {
  assert.equal(strictestTransitionPolicy(undefined, undefined), null);
  assert.equal(strictestTransitionPolicy("auto", "ask"), "ask");
  assert.equal(strictestTransitionPolicy("confirm-once", "auto"), "confirm-once");
  assert.equal(strictestTransitionPolicy("bogus", "auto"), "auto");
});

test("intents carry structural fields only — no body, title or file content", () => {
  const ctx = { policy: floorPolicy(floor()), projectDir: world.root, hostTable: new Map(), profile: null };
  const { intents } = normaliseMcp("mcp__github__create_or_update_file", { owner: "o", repo: "r", branch: "claude/x", path: "a.md", content: "free text body", message: "commit message text" }, ctx);
  const text = JSON.stringify(intents);
  assert.equal(text.includes("free text body"), false);
  assert.equal(text.includes("commit message text"), false);
  const w = intents.find((i) => i.type === "codehost.write");
  assert.deepEqual({ action: w.action, branch: w.branch, branchClass: w.branchClass, repo: w.repo, repoAccess: w.repoAccess }, { action: "file-write", branch: "claude/x", branchClass: "agent", repo: "o/r", repoAccess: null });
  assert.equal(decide(intents, ctx).emit, null);
});
