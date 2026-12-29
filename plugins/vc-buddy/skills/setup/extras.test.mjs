import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { extras } from "./extras.mjs";

function machine(t) {
  const home = mkdtempSync(join(tmpdir(), "buddy-extras-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const write = (path, value) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), typeof value === "string" ? value : JSON.stringify(value));
  };
  const plugins = (list) => write(".claude/plugins/installed_plugins.json", { plugins: Object.fromEntries(list.map(([name, version, projectPath]) => [`${name}@ai-tools`, [{ scope: projectPath ? "project" : "user", version, projectPath }]])) });
  const look = () => Object.fromEntries(extras({ home, repo: join(home, "vc", "vc-frontend") }).map((x) => [x.id, x]));
  return { home, write, plugins, look };
}

test("a bare computer lacks every extra and says why", (t) => {
  const found = machine(t).look();
  assert.deepEqual(Object.values(found).map((x) => x.ok), [false, false, false, false]);
  assert.equal(found["full-testing"].detail, "no ai-tools clone");
});

test("a complete computer has them all", (t) => {
  const { home, write, plugins, look } = machine(t);
  const clone = join(home, "vc", "ai-tools");
  plugins([["vc-frontend", "0.5.0"], ["vc-start", "0.2.0"], ["vc-secrets", "0.4.0-21d4f0c8"], ["vc-test", "0.22.1", clone], ["vc-fix", "0.21.2-a2a6", clone], ["vc-init", "0.15.0", clone]]);
  write(".claude/skills/review-pr-virto/SKILL.md", "x");
  write("vc/ai-tools/.claude/commands/qa-test.md", "x");
  write("vc/ai-tools/node_modules/x", "x");
  write("vc/ai-tools/.mcp.json", { mcpServers: { "playwright-chrome": {}, "playwright-edge": {}, "playwright-firefox": {} } });
  assert.deepEqual(Object.values(look()).filter((x) => !x.ok), []);
  assert.match(look()["full-testing"].detail, /no team test accounts/);
});

test("an old plugin and one installed for another folder do not count", (t) => {
  const { home, plugins, look } = machine(t);
  plugins([["vc-frontend", "0.3.2"], ["vc-start", "0.2.0", join(home, "elsewhere")], ["vc-secrets", "0.4.0"]]);
  assert.match(look()["storefront-review"].detail, /0\.3\.2 is older than 0\.5\.0/);
  assert.match(look()["own-environment"].detail, /vc-start is not installed/);
});
