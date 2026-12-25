// Option B — test-user passwords in vc-secrets (skills/project-init/lib/passwords.mjs): the Playwright
// lane that takes them from memory (bridge/playwright-mcp.mjs), the bridge routes that pick the current
// env's declaration (bridge/run.mjs), and the declarations write-secrets-decl.mjs builds for them.
// The property that matters: a password reaches only the declared process of its own env, and the
// declaration changes only when an env or a lane changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPackage, laneNameFromArgs, pinnedVersion, refusal, suffixedEnv, takePasswords, withEnvNames, writeLaneManifest } from "./playwright-mcp.mjs";
import { buildInnerEnv, onboardRoute, passwordEnvs } from "./run.mjs";
import { checkPlaywright } from "./allowlist.mjs";
import { currentEnv, declaredLanes, declaredPasswords, envFilePasswords, passwordSecret, splitSuffixedKey, vcSecretsRoles } from "../skills/project-init/lib/passwords.mjs";
import { laneCommands } from "../skills/project-init/lib/playwright-lanes.mjs";
import { buildDeclarations, nextPasswords } from "../skills/project-init/write-secrets-decl.mjs";

const RUN = fileURLToPath(new URL("./run.mjs", import.meta.url));
const SHIM = "/data/vc-init-ai-tools/vc-run.mjs";
const SPEC = "@playwright/mcp@0.0.77";
const LANES = { edge: { command: "npx", args: ["-y", "-p", SPEC, "node", SHIM, "--playwright", SPEC, "--browser", "msedge"] } };

test("the lane takes only bare password names, and every PASSWORD key leaves the environment", () => {
  const { secrets, env, dropped } = takePasswords({
    ADMIN_PASSWORD: "a", USER_PASSWORD: "", ADMIN_PASSWORD_VCST: "other-env", PLAYWRIGHT_MCP_SECRETS_FILE: "f", API_KEY_PASSWORD: "k", PATH: "p",
  });
  assert.deepEqual(secrets, { ADMIN_PASSWORD: "a" });
  assert.deepEqual(env, { PATH: "p" });
  assert.deepEqual(dropped.sort(), ["ADMIN_PASSWORD", "ADMIN_PASSWORD_VCST", "API_KEY_PASSWORD", "PLAYWRIGHT_MCP_SECRETS_FILE", "USER_PASSWORD"]);
});

test("a password file or an HTTP listener is refused on the lane's command line", () => {
  assert.match(refusal(["--secrets", "x.env"]), /password file/);
  assert.match(refusal(["--secrets=x.env"]), /password file/);
  assert.match(refusal(["--port", "8931"]), /stdio only/);
  assert.equal(refusal(["--browser", "msedge", "--isolated"]), null);
  assert.equal(pinnedVersion(SPEC), "0.0.77");
  assert.equal(pinnedVersion("@playwright/mcp@latest"), null);
  assert.equal(pinnedVersion("@playwright/mcp"), null);
});

test("the package is found through npx's .bin on PATH, and only at the pinned version", () => {
  const manifests = {
    [join("/old/node_modules/.bin", "..", "@playwright", "mcp", "package.json")]: JSON.stringify({ version: "0.0.70" }),
    [join("/npx/node_modules/.bin", "..", "@playwright", "mcp", "package.json")]: JSON.stringify({ version: "0.0.77" }),
  };
  const fs = { exists: (p) => p in manifests, read: (p) => manifests[p] };
  const path = ["/usr/bin", "/old/node_modules/.bin", "/npx/node_modules/.bin"].join(delimiter);
  assert.equal(findPackage(path, "0.0.77", fs), join("/npx/node_modules/.bin", "..", "@playwright", "mcp"));
  assert.equal(findPackage(path, "0.0.78", fs), null);
});

test("the lane's outer side takes one lane name and nothing else", () => {
  assert.equal(checkPlaywright(["chrome"]).ok, true);
  assert.equal(checkPlaywright([]).ok, false);
  assert.equal(checkPlaywright(["chrome", "--secrets", "x"]).ok, false);
  assert.equal(checkPlaywright(["../evil"]).ok, false);
});

test("names: one vc-secrets entry per password per env, and a suffixed key maps back to it", () => {
  assert.equal(passwordSecret("ADMIN_PASSWORD", "vcptcore_qa1"), "admin-password-vcptcore-qa1");
  assert.throws(() => passwordSecret("GITHUB_TOKEN", "vcst"));
  assert.throws(() => passwordSecret("ADMIN_PASSWORD", "Bad-Env"));
  assert.deepEqual(splitSuffixedKey("USER_PASSWORD_VCPTCORE_QA1", ["vcst", "vcptcore_qa1"]), { name: "USER_PASSWORD", env: "vcptcore_qa1" });
  assert.equal(splitSuffixedKey("ADMIN_PASSWORD_OTHER", ["vcst"]), null);
});

test("the current env: TEST_ENV, else .env.test-env, else the only declared env, else vcst", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-env-"));
  assert.equal(currentEnv(dir, ["a", "b"], { env: { TEST_ENV: "b" } }), "b");
  assert.equal(currentEnv(dir, ["staging"], { env: {} }), "staging");
  assert.equal(currentEnv(dir, ["a", "b"], { env: {} }), "vcst");
  writeFileSync(join(dir, ".env.test-env"), "# chosen once\nTEST_ENV=a\n");
  assert.equal(currentEnv(dir, ["a", "b"], { env: {} }), "a");
});

test("declarations: per env its secrets, an onboard task with the tokens + its passwords, and its lanes", () => {
  const passwords = nextPasswords({}, { addEnvs: ["vcst", "staging"] });
  const d = buildDeclarations(null, { pat: { github: false, ado: false, jira: true }, shim: SHIM, projectId: "p", passwords, lanes: LANES });
  assert.deepEqual(d.tasks["vc-init-onboard.vcst"], {
    command: "node", args: [SHIM, "--inner", "onboard"],
    env: { JIRA_API_TOKEN: "secret:jira-token", ADMIN_PASSWORD: "secret:admin-password-vcst", USER_PASSWORD: "secret:user-password-vcst" },
  });
  assert.deepEqual(d.servers["playwright-edge.staging"].env, {
    ADMIN_PASSWORD: "secret:admin-password-staging", USER_PASSWORD: "secret:user-password-staging", npm_config_prefer_offline: "literal:true",
  });
  assert.deepEqual(declaredPasswords(d), passwords);
  // A lane server names its env, so it can read that env's .env.local roles; read back, the lane is env-free.
  assert.deepEqual(d.servers["playwright-edge.vcst"].args.slice(5, 9), ["--playwright", SPEC, "--vc-env", "vcst"]);
  assert.deepEqual(declaredLanes(d), LANES);
  // Kept as is when nothing changes; an env removed leaves nothing of it behind.
  const again = buildDeclarations(d, { pat: { jira: true }, shim: SHIM, projectId: "p" });
  assert.equal(JSON.stringify(again), JSON.stringify(d));
  const back = buildDeclarations(d, { pat: { jira: true }, shim: SHIM, projectId: "p", passwords: nextPasswords(declaredPasswords(d), { addEnvs: "none" }), lanes: {} });
  assert.deepEqual(Object.keys(back.secrets), ["jira-token"]);
  assert.deepEqual(Object.keys(back.tasks), ["vc-init-jira", "vc-init-onboard"]);
  assert.equal(back.servers, undefined);
});

test("an extra password name joins the given envs only, and a bad name or env is refused", () => {
  const p = nextPasswords({ vcst: ["ADMIN_PASSWORD", "USER_PASSWORD"], qa: ["ADMIN_PASSWORD", "USER_PASSWORD"] }, { addEnvs: ["qa"], addNames: ["EUR_USER_PASSWORD"] });
  assert.deepEqual(p, { vcst: ["ADMIN_PASSWORD", "USER_PASSWORD"], qa: ["ADMIN_PASSWORD", "EUR_USER_PASSWORD", "USER_PASSWORD"] });
  assert.throws(() => nextPasswords({}, { addEnvs: ["Staging-2"] }));
  assert.throws(() => nextPasswords({}, { addEnvs: ["qa"], addNames: ["ADO_PAT"] }));
});

test("a lane's command comes from the template entry: the pin twice, the project's own config, no --secrets", () => {
  const root = mkdtempSync(join(tmpdir(), "vc-lanes-"));
  mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config", "mcp-playwright-firefox.config.json"), "{}");
  writeFileSync(join(root, ".env.playwright.local"), "ADMIN_PASSWORD=x\n");
  const servers = {
    "playwright-firefox": { command: "cmd", args: ["/c", "npx", SPEC, "--browser", "firefox", "--isolated", "--output-dir", "reports/bugs/screenshots/_incoming/firefox"] },
    "playwright-chrome": { command: "cmd", args: ["/c", "npx", SPEC, "--browser", "chrome", "--output-dir", "x/chrome"] },
    "Chrome DevTools": { command: "cmd", args: ["/c", "npx", "chrome-devtools-mcp@1.6.0"] },
  };
  const lanes = laneCommands({ servers, root, shim: SHIM });
  assert.deepEqual(Object.keys(lanes).sort(), ["chrome", "firefox"]);
  assert.deepEqual(lanes.firefox.args, ["-y", "-p", SPEC, "node", SHIM, "--playwright", SPEC, "--config", join(root, "config", "mcp-playwright-firefox.config.json")]);
  assert.deepEqual(lanes.chrome.args.slice(7), ["--browser", "chrome", "--output-dir", join(root, "reports", "bugs", "screenshots", "_incoming", "chrome")]);
});

test("onboard runs the current env's password task when declared, else the token task, else directly", () => {
  const decls = { local: { tasks: { "vc-init-onboard": {}, "vc-init-onboard.vcst": { env: { ADMIN_PASSWORD: "secret:admin-password-vcst" } } } } };
  assert.deepEqual(passwordEnvs(decls), ["vcst"]);
  assert.deepEqual(onboardRoute(decls, "vcst"), { task: "vc-init-onboard.vcst", env: "vcst" });
  assert.deepEqual(onboardRoute(decls, "staging"), { task: "vc-init-onboard", env: null });
  assert.deepEqual(onboardRoute({ local: {} }, "vcst"), { task: null, env: null });
});

test("the onboard child gets the injected passwords (masked in its output); another group's child does not", () => {
  const source = { PATH: "p", ADMIN_PASSWORD: "pw-1", JIRA_API_TOKEN: "t" };
  assert.deepEqual(buildInnerEnv(source, "onboard").secrets, { JIRA_API_TOKEN: "t", ADMIN_PASSWORD: "pw-1" });
  assert.equal(buildInnerEnv(source, "jira").env.ADMIN_PASSWORD, undefined);
});

test("a lane of an env with no declaration starts nothing and answers with lane_unavailable naming the declared envs", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-lane-"));
  mkdirSync(join(dir, ".claude"));
  writeFileSync(join(dir, ".claude", "vc-secrets.local.json"), JSON.stringify({
    tasks: { "vc-init-onboard.vcst": { env: { ADMIN_PASSWORD: "secret:admin-password-vcst" } } },
    servers: { "playwright-chrome.vcst": { command: "npx", args: [] } },
  }));
  const env = { ...process.env, TEST_ENV: "staging", VC_SECRETS: join(dir, "no-such-shim.mjs") };
  const input = '{"jsonrpc":"2.0","id":1,"method":"initialize"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n';
  const r = spawnSync(process.execPath, [RUN, "playwright", "chrome"], { cwd: dir, encoding: "utf8", env, input });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /playwright-chrome\.staging: not declared .*declared for vcst/);
  const tool = JSON.parse(r.stdout.trim().split("\n")[1]).result.tools[0];
  assert.equal(tool.name, "lane_unavailable");
  assert.match(tool.description, /playwright-chrome\.staging: not declared .*declared for vcst/);
  const refused = spawnSync(process.execPath, [RUN, "playwright", "chrome", "--secrets"], { cwd: dir, encoding: "utf8", env });
  assert.equal(refused.status, 64);
});

test("per role: a new env takes the roles the project keeps in vc-secrets, or the ones asked for", () => {
  const adminsOnly = nextPasswords({}, { addEnvs: ["vcst"], roles: ["admin"] });
  assert.deepEqual(adminsOnly, { vcst: ["ADMIN_PASSWORD"] });
  assert.deepEqual(vcSecretsRoles(adminsOnly), ["admin"]);
  assert.deepEqual(nextPasswords(adminsOnly, { addEnvs: ["staging"] }), { vcst: ["ADMIN_PASSWORD"], staging: ["ADMIN_PASSWORD"] });
  assert.deepEqual(nextPasswords({}, { addEnvs: ["qa"] }), { qa: ["ADMIN_PASSWORD", "USER_PASSWORD"] });
  assert.throws(() => nextPasswords({}, { addEnvs: ["qa"], roles: ["root"] }));
});

test("a lane reads its own env's .env.local passwords: suffixed first, then bare, never another env's or a token", () => {
  const text = [
    "USER_PASSWORD=bare-for-every-env",
    "USER_PASSWORD_VCST=\"with space # and hash\"",
    "BUYER2_PASSWORD_VCST=b2 # a note",
    "ADMIN_PASSWORD_STAGING=other-env",
    "GITHUB_TOKEN_VCST=never",
    "EMPTY_PASSWORD_VCST=",
  ].join("\n");
  assert.deepEqual(envFilePasswords(text, "vcst"), { USER_PASSWORD: "with space # and hash", BUYER2_PASSWORD: "b2" });
  assert.deepEqual(envFilePasswords(text, "qa"), { USER_PASSWORD: "bare-for-every-env" });
});

// The test-account store (test-accounts.local.json, vc-init 0.8.0): every env's passwords as NAME_<ENV>, the lane's
// env's as the bare NAME, the master password — and never a login or a personal tool account.
test("a lane takes the store's passwords: every env as NAME_<ENV>, its own env bare, the master, no login", async () => {
  const { storeLaneSecrets } = await import("./playwright-mcp.mjs");
  const { writeStore } = await import("../scripts/lib/test-accounts.mjs");
  const root = mkdtempSync(join(tmpdir(), "lane-store-"));
  writeFileSync(join(root, ".env.qa"), "BACK_URL=https://qa.test\n");
  writeFileSync(join(root, ".env.stage"), "BACK_URL=https://stage.test\n");
  writeStore(root, {
    master: "Master-1aA!",
    shared: { DEFAULT_TEST_PASSWORD: "Shared-1aA!" },
    accounts: {},
    envs: {
      qa: { shared: {}, accounts: { ADMIN: { login: "admin", password: "Qa-admin-1aA!", vars: { login: ["ADMIN"] } }, USER: { login: "u@qa.test", password: "Qa-user-1aA!" } } },
      stage: { shared: {}, accounts: { USER: { login: "u@stage.test", password: "Stage-user-1aA!" } } },
    },
  });
  const s = storeLaneSecrets(root, "qa");
  assert.equal(s.ADMIN_PASSWORD, "Qa-admin-1aA!");
  assert.equal(s.USER_PASSWORD, "Qa-user-1aA!");
  assert.equal(s.USER_PASSWORD_QA, "Qa-user-1aA!");
  assert.equal(s.USER_PASSWORD_STAGE, "Stage-user-1aA!");
  assert.equal(s.DEFAULT_TEST_PASSWORD_STAGE, "Shared-1aA!", "a shared password reaches every env the project names");
  assert.equal(s.MASTER_PASSWORD, "Master-1aA!");
  assert.ok(!Object.values(s).includes("u@qa.test") && !("USER_EMAIL" in s) && !("ADMIN" in s), "a login is no secret");
  assert.deepEqual(storeLaneSecrets(mkdtempSync(join(tmpdir(), "lane-nostore-")), "qa"), {}, "no store: nothing");
  // A production stand's password is never held (ENV_RISK=production), not even bare for the lane's own env; and a
  // lane whose env may change under it gets no bare names at all.
  writeFileSync(join(root, ".env.prod"), "ENV_RISK=production\n");
  writeStore(root, { master: null, shared: {}, accounts: {}, envs: { qa: { accounts: { USER: { login: "u@qa.test", password: "Qa-user-1aA!" } } }, prod: { accounts: { ADMIN: { login: "admin", password: "Prod-admin-1aA!", vars: { login: ["ADMIN"] } } } } } });
  const p = storeLaneSecrets(root, "prod");
  assert.ok(!Object.values(p).includes("Prod-admin-1aA!"), "no production password, bare or NAME_<ENV>");
  assert.equal(p.USER_PASSWORD_QA, "Qa-user-1aA!");
  assert.ok(!("USER_PASSWORD" in storeLaneSecrets(root, "qa", { bare: false })), "bare: false holds no bare name");
});

test("a --vc-env lane holds its vc-secrets passwords as NAME and NAME_<ENV>; MASTER_PASSWORD stays bare", () => {
  assert.deepEqual(withEnvNames({ ADMIN_PASSWORD: "a", USER_PASSWORD_QA: "u", MASTER_PASSWORD: "m" }, "qa"), {
    ADMIN_PASSWORD: "a", ADMIN_PASSWORD_QA: "a", USER_PASSWORD_QA: "u", MASTER_PASSWORD: "m",
  });
  assert.deepEqual(withEnvNames({ ADMIN_PASSWORD: "a" }, null), { ADMIN_PASSWORD: "a" });
});

test("the lane's server name comes from its --config file", () => {
  assert.equal(laneNameFromArgs(["--config", "/p/config/mcp-playwright-chrome.config.json"]), "playwright-chrome");
  assert.equal(laneNameFromArgs(["--config=/p/mcp-playwright-edge.config.json"]), "playwright-edge");
  assert.equal(laneNameFromArgs(["--isolated"]), null);
  assert.equal(laneNameFromArgs(["--config", "/p/other.json"]), null);
});

test("the lane manifest names what the lane holds and carries no value", () => {
  const root = mkdtempSync(join(tmpdir(), "lane-manifest-"));
  const file = writeLaneManifest(root, "playwright-chrome", { ADMIN_PASSWORD: "s3cret-value", ADMIN_PASSWORD_QA: "s3cret-value" }, { envs: ["qa"], vcSecrets: ["ADMIN_PASSWORD"], pid: 4242 });
  assert.deepEqual(readdirSync(join(root, ".vc-fix", "lanes")), ["playwright-chrome-4242.json"]);
  const text = readFileSync(file, "utf8");
  assert.ok(!text.includes("s3cret-value"));
  const m = JSON.parse(text);
  assert.equal(m.lane, "playwright-chrome");
  assert.equal(m.pid, 4242);
  assert.deepEqual(m.envs, ["qa"]);
  assert.deepEqual(Object.keys(m.names), ["ADMIN_PASSWORD", "ADMIN_PASSWORD_QA"]);
  assert.equal(m.names.ADMIN_PASSWORD, m.names.ADMIN_PASSWORD_QA);
  assert.ok(m.salt);
});

test("declarations: with more than one env, an every-env lane holds each env's passwords as NAME_<ENV>", () => {
  const LANES2 = { chrome: { command: "npx", args: ["-y", "-p", "@playwright/mcp@0.0.83", "node", SHIM, "--playwright", "@playwright/mcp@0.0.83", "--config", "c.json"] } };
  const d = buildDeclarations(null, { pat: {}, shim: SHIM, projectId: "p", passwords: { qa: ["ADMIN_PASSWORD"], vcst: ["ADMIN_PASSWORD", "USER_PASSWORD"] }, lanes: LANES2 });
  const all = d.servers["playwright-chrome.all-envs"];
  assert.deepEqual(all.env, {
    ADMIN_PASSWORD_QA: "secret:admin-password-qa", ADMIN_PASSWORD_VCST: "secret:admin-password-vcst", USER_PASSWORD_VCST: "secret:user-password-vcst", npm_config_prefer_offline: "literal:true",
  });
  assert.deepEqual(all.args.slice(5, 8), ["--playwright", "@playwright/mcp@0.0.83", "--vc-all-envs"]);
  assert.ok(d.servers["playwright-chrome.qa"] && d.servers["playwright-chrome.vcst"], "the per-env lanes stay as the fallback");
  // Rebuilt from itself: unchanged (no trust asked again); one env: no every-env lane.
  assert.equal(JSON.stringify(buildDeclarations(d, { pat: {}, shim: SHIM, projectId: "p" })), JSON.stringify(d));
  const one = buildDeclarations(d, { pat: {}, shim: SHIM, projectId: "p", passwords: { qa: ["ADMIN_PASSWORD"] }, lanes: LANES2 });
  assert.equal(one.servers["playwright-chrome.all-envs"], undefined);
});

test("an every-env lane keeps NAME_<ENV> passwords; a per-env one only bare names", () => {
  const src = { ADMIN_PASSWORD_QA: "a", ADMIN_PASSWORD: "b", GITHUB_TOKEN_PASSWORD_X: "t", PATH: "/bin" };
  assert.deepEqual(takePasswords(src, { suffixed: true }).secrets, { ADMIN_PASSWORD_QA: "a", ADMIN_PASSWORD: "b" });
  assert.deepEqual(takePasswords(src).secrets, { ADMIN_PASSWORD: "b" });
  assert.deepEqual(takePasswords(src, { suffixed: true }).env, { PATH: "/bin" });
});

test("the env of a NAME_<ENV> key, so an every-env lane can leave a production env's passwords out", () => {
  assert.equal(suffixedEnv("ADMIN_PASSWORD_VCPTCORE_DEV"), "vcptcore_dev");
  assert.equal(suffixedEnv("ADMIN_PASSWORD"), null);
  assert.equal(suffixedEnv("GITHUB_TOKEN_PASSWORD_X"), null);
});
