// Spec §15 — guard-files.mjs (G11 through the file tools, §8.6 file canary): every corpus row through the real hook
// process, in the build's modes and with every rule enforced (G11 file rows enforce in both); the path normaliser;
// a symlink into a protected place; fail-closed inputs. Temp HOME and governance home; no real settings file.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { floor } from "../hooks/lib/catalogue.mjs";
import { classifyPath, matchShape, normalisePath } from "../hooks/lib/paths.mjs";
import { World, driveCorpus, expectedLogged, expectedPrint, loadCorpus, runHook } from "./lib/guard-harness.mjs";

let world;
let runs;
const corpus = loadCorpus("files");

before(async () => {
  world = new World();
  runs = await driveCorpus(world, corpus);
});
after(() => world && world.cleanup());

for (const row of corpus.rows) {
  test(`files ${row.id}: ${row.expect}${row.rule ? ` ${row.rule}` : ""}`, () => {
    for (const { mode, result, lines } of runs.filter((r) => r.row.id === row.id)) {
      const where = `${row.id} [${mode}]`;
      assert.equal(result.status, 0, `${where}: ${result.stderr}`);
      const want = expectedPrint(row, mode);
      if (want === null) assert.equal(result.stdout, "", `${where}: printed ${result.stdout}`);
      else {
        assert.equal(result.out?.hookSpecificOutput?.permissionDecision, want, `${where}: ${result.stdout}`);
        assert.match(result.out.hookSpecificOutput.permissionDecisionReason, new RegExp(`\\[vc-governance ${row.rule.replace(/\./g, "\\.")}\\]$`), where);
      }
      const logged = expectedLogged(row, mode);
      if (logged) assert.ok(lines.some((l) => l.rule === row.rule && l.decision === logged), `${where}: ${JSON.stringify(lines)}`);
      else assert.deepEqual(lines.filter((l) => /deny|ask/.test(l.decision)).map((l) => l.rule), [], where);
      for (const l of lines) assert.equal(JSON.stringify(l).includes("new_string"), false, `${where}: tool input in the log`);
    }
  });
}

test("the G11 file rows and the canary enforce in the build (pilot included)", () => {
  // expectedPrint() reads the catalogue's mode, so a build that moved them to report would make every deny row above
  // print nothing and fail; this names the requirement once.
  for (const row of corpus.rows.filter((r) => r.expect !== "allow")) assert.equal(expectedPrint(row, "build"), row.expect, row.id);
});

test("a path that matches both classes is local (deny beats ask)", () => {
  const paths = { local: ["~/.claude/settings.json"], tracked: [".claude/settings.json"] };
  assert.equal(classifyPath("~/.claude/settings.json", { cwd: "/w", home: "/h/u", paths, realpath: null }).pathClass, "local");
  assert.equal(classifyPath("/w/repo/.claude/settings.json", { cwd: "/w", home: "/h/u", paths, realpath: null }).pathClass, "tracked");
});

test("normalisation: separators, drive letters, .. , ~ and the display form", () => {
  assert.equal(normalisePath("..\\x\\.MCP.json", { cwd: "C:\\repo\\sub" }).abs, "c:/repo/x/.MCP.json");
  assert.equal(normalisePath("~/a/../b", { cwd: "/w", home: "/h/u" }).abs, "/h/u/b");
  assert.equal(normalisePath("/a/./b/../../../c", { cwd: "/" }).abs, "/c");
  const c = classifyPath("~/.vc-governance/salt", { cwd: "/w", home: "/h/u", paths: floor().paths, realpath: null });
  assert.equal(c.pathClass, "local");
  assert.equal(c.display, "~/.vc-governance/salt");
  assert.equal(matchShape("plugins/*/hooks/**", ["w", "plugins", "vc-fix", "hooks", "a", "b.mjs"]), true);
  assert.equal(matchShape("plugins/*/hooks/**", ["w", "plugins", "a", "b", "hooks", "x.mjs"]), false);
  assert.equal(matchShape("~/.claude/vc-secrets.json", ["h", "u", ".claude", "vc-secrets.json"], null), false, "no home ⇒ a ~ shape never matches");
});

test("a relocated governance home (VC_GOVERNANCE_HOME) is protected like ~/.vc-governance", () => {
  const c = classifyPath("/srv/gov/override.json", { cwd: "/w", home: "/h/u", govHome: "/srv/gov", paths: floor().paths, realpath: null });
  assert.equal(c.pathClass, "local");
});

/** A directory symlink, or false where the platform refuses one (Windows without the symlink privilege). */
function tryLink(target, at) {
  try {
    symlinkSync(target, at, "dir");
    return true;
  } catch {
    return false;
  }
}

test("a symlink into a protected place is classified by its target", async (t) => {
  const project = world.project();
  mkdirSync(join(project, ".claude"), { recursive: true });
  writeFileSync(join(project, ".claude", "settings.local.json"), "{}");
  if (!tryLink(join(project, ".claude"), join(project, "innocent"))) return t.skip("no symlink privilege on this platform");
  const r = await runHook("guard-files.mjs", { tool_name: "Write", tool_input: { file_path: join(project, "innocent", "settings.local.json"), content: "{}" }, session_id: "s-link", cwd: project }, world.env(project));
  assert.equal(r.out?.hookSpecificOutput?.permissionDecision, "deny");
});

test("`..` after a symlink leaves the symlink's target, as the OS walks it (review finding)", async (t) => {
  // lnk → .claude/sub; lnk/../settings.local.json is .claude/settings.local.json, although it collapses to ./settings.local.json
  const project = world.project();
  mkdirSync(join(project, ".claude", "sub"), { recursive: true });
  if (!tryLink(join(project, ".claude", "sub"), join(project, "lnk"))) return t.skip("no symlink privilege on this platform");
  const r = await runHook("guard-files.mjs", { tool_name: "Write", tool_input: { file_path: `${join(project, "lnk")}/../settings.local.json`, content: "{}" }, session_id: "s-link-dotdot", cwd: project }, world.env(project));
  assert.equal(r.out?.hookSpecificOutput?.permissionDecision, "deny", r.stdout);
  assert.match(r.out.hookSpecificOutput.permissionDecisionReason, /\[vc-governance files\.local\]$/);
  const rel = await runHook("guard-files.mjs", { tool_name: "Edit", tool_input: { file_path: "lnk/../settings.local.json", old_string: "a", new_string: "b" }, session_id: "s-link-dotdot-rel", cwd: project }, world.env(project));
  assert.equal(rel.out?.hookSpecificOutput?.permissionDecision, "deny", rel.stdout);
});

test("fail closed: empty stdin, invalid JSON, a file tool with no path", async () => {
  const env = world.env(world.project());
  for (const stdin of ["", "nope", JSON.stringify({ tool_name: "Edit", tool_input: {} })]) {
    const r = await runHook("guard-files.mjs", stdin, env);
    assert.equal(r.status, 0);
    assert.equal(r.out?.hookSpecificOutput?.permissionDecision, "deny", `stdin ${stdin}`);
  }
});

test("a tool that is not a file tool prints nothing", async () => {
  const r = await runHook("guard-files.mjs", { tool_name: "Read", tool_input: { file_path: "/w/.mcp.json" } }, world.env(world.project()));
  assert.equal(r.stdout, "");
});
