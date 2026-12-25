import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { outcome, withAccounts } from "./test-stand.mjs";

const BIN = fileURLToPath(new URL("../bin/test-stand.mjs", import.meta.url));
const CREDS = { admin: { login: "admin", password: "admin-secret" }, buyer: { login: "b@test.com", password: "buyer-secret" } };

test("a task's logins are added next to everybody else's", () => {
  const team = { version: 2, master: "m", shared: { A: "1" }, accounts: { X: { login: "x" } }, envs: { vcst: { accounts: { USER: { login: "u", password: "p" } } } } };
  const result = withAccounts(team, "vcptcore_vcst1", CREDS);
  assert.deepEqual({ ...result, envs: { vcst: result.envs.vcst } }, team);
  assert.equal(result.envs.vcptcore_vcst1.accounts.USER.login, "b@test.com");
  assert.equal(withAccounts(null, "e", CREDS).version, 2);
  assert.throws(() => withAccounts({ version: 1 }, "e", CREDS), /creds:migrate/);
});

test("an outcome is one of four plain results", () => {
  const of = (verdict) => outcome({ verdict }).result;
  assert.deepEqual(["PASS", "PASS WITH NOTES", "PASS_WITH_NOTES", "FAIL", "BLOCKED", "", "soon"].map(of), ["works", "works", "works", "problems", "could-not-check", "unknown", "unknown"]);
  assert.equal(outcome({ verdict: "FAIL", to_fix: [{ id: "F-1", what: "x", ref: "R-1" }] }).toFix[0].ref, undefined);
});

test("prepare writes the environment and its logins, hidden from git and never printed; forget removes both", (t) => {
  const root = mkdtempSync(join(tmpdir(), "buddy-stand-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const clone = join(root, "ai-tools");
  const data = join(root, "data");
  mkdirSync(join(clone, ".claude", "commands"), { recursive: true });
  mkdirSync(join(data, "environments"), { recursive: true });
  writeFileSync(join(clone, ".claude", "commands", "qa-test.md"), "x");
  writeFileSync(join(clone, "test-accounts.local.json"), JSON.stringify({ version: 2, envs: { vcst: { accounts: {} } } }));
  execFileSync("git", ["init", "-q", clone]);
  writeFileSync(join(data, "state.json"), JSON.stringify({ taskEnvironments: [{ key: "VCST-1", env: "vcptcore-vcst1", url: "https://vcptcore-vcst1.govirto.com", storefront: "https://front-vcptcore-vcst1.govirto.com" }] }));
  writeFileSync(join(data, "environments", "vcptcore-vcst1.md"), `# x\n\n\`\`\`json\n${JSON.stringify(CREDS)}\n\`\`\`\n`);
  const run = (cmd, key = "VCST-1") => {
    const r = spawnSync(process.execPath, [BIN, cmd, key, "--qa", clone], { encoding: "utf8", env: { ...process.env, VC_BUDDY_DATA: data } });
    assert.doesNotMatch(r.stdout + r.stderr, /secret/);
    return JSON.parse(r.stdout);
  };
  const accounts = () => JSON.parse(readFileSync(join(clone, "test-accounts.local.json"), "utf8")).envs;

  assert.deepEqual(run("prepare"), { ok: true, env: "vcptcore_vcst1" });
  assert.match(readFileSync(join(clone, ".env.vcptcore_vcst1"), "utf8"), /^FRONT_URL=https:\/\/front-vcptcore-vcst1\.govirto\.com$/m);
  assert.equal(accounts().vcptcore_vcst1.accounts.ADMIN.password, "admin-secret");
  assert.doesNotMatch(execFileSync("git", ["-C", clone, "status", "--porcelain", "-uall"], { encoding: "utf8" }), /\.env/);
  assert.equal(run("forget").ok, true);
  assert.ok(!existsSync(join(clone, ".env.vcptcore_vcst1")));
  assert.deepEqual(Object.keys(accounts()), ["vcst"]);
  assert.equal(run("prepare", "VCST-2").ok, false);
});
