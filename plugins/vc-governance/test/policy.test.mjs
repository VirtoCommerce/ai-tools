// Policy tests (spec §15 "Policy tests"; G22 fetch, cache and pointer walk; G23 tighten-only; G12 stands).
// Nothing here touches a network beyond a stub server on 127.0.0.1, a real vc-secrets, ~/.claude or ~/.vc-governance:
// every test gets its own HOME and VC_GOVERNANCE_HOME under a temp dir, and the launcher is a FAKE script there.
// The token is assembled at run time and matches no secret pattern.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cacheDir, cacheKey, effectiveContext, findPointer, floor, loadRules, prefixCanMatch, readCache, validatePolicy, writeCache,
} from "../hooks/lib/policy.mjs";
import { classifyHost, deriveEnvironments, environmentTable } from "../hooks/lib/hosts.mjs";
import { binPath, checkDeclaration, expectedDeclaration, launchFetch } from "../hooks/lib/fetch-launch.mjs";
import { REQUEST_ENV, SECRET_NAME, TASK_NAME, TEST_API_BASE_ENV, TOKEN_ENV, fetchPolicy, run } from "../scripts/fetch-policy.mjs";
import { POLICY_CACHE_STALE_DAYS } from "../hooks/lib/budgets.mjs";

const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FETCH_SCRIPT = path.join(PLUGIN, "scripts", "fetch-policy.mjs");
const TEMPLATE = JSON.parse(readFileSync(path.join(PLUGIN, "templates", "agent-governance", "policy.json"), "utf8"));
const FLOOR = floor();
const RULES = loadRules();
const FLOOR_RULE = RULES.find((r) => r.floor === true);
const NON_FLOOR_RULE = RULES.find((r) => r.floor !== true);
const TOKEN = ["stub", "token", "for", "tests"].join("-");
const GH_URL = "https://github.com/example-org/agent-governance";
const AZ_URL = "https://dev.azure.com/example-org/example-project/_git/agent-governance";
const DAY = 24 * 60 * 60 * 1000;
const sha40 = (s) => createHash("sha1").update(s).digest("hex");
const clone = (o) => JSON.parse(JSON.stringify(o));
const opts = { pluginVersion: "0.1.0", rules: RULES };

function sandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), "vcg-policy-"));
  const home = path.join(root, "home");
  const gov = path.join(root, "gov");
  mkdirSync(home, { recursive: true });
  return { root, home, gov, env: { HOME: home, VC_GOVERNANCE_HOME: gov, PATH: process.env.PATH }, done: () => rmSync(root, { recursive: true, force: true }) };
}

function checkout(dir, pointer) {
  mkdirSync(path.join(dir, ".claude"), { recursive: true });
  if (pointer) writeFileSync(path.join(dir, ".claude", "vc-governance.json"), JSON.stringify({ policy: pointer }));
  return dir;
}

function seedCache(gov, ptr, policy, fetchedAt = new Date().toISOString()) {
  writeCache(gov, cacheKey(ptr.url, ptr.ref ?? null, ptr.path), policy, { url: ptr.url, ref: ptr.ref, path: ptr.path, commit: sha40("c"), blob: sha40("b"), fetchedAt });
}

const PTR = { url: GH_URL, ref: "main", path: "policy.json" };

// ---------------------------------------------------------------------------------------------------- G23

test("the template policy is accepted and merged on top of the floor", () => {
  const v = validatePolicy(TEMPLATE, FLOOR, opts);
  assert.equal(v.ok, true, v.reason);
  for (const b of FLOOR.protectedBranches) assert.ok(v.policy.git.protectedBranches.includes(b));
  assert.ok(v.policy.git.protectedBranches.includes("release-candidate/*"));
  assert.deepEqual(v.policy.git.agentBranchPrefixes, TEMPLATE.git.agentBranchPrefixes);
  assert.ok(v.warnings.some((w) => /0\.2\.0 or later.*plugin older than policy/.test(w)), "minPluginVersion above the build warns");
});

test("a policy that sets a floor rule to report (or off) is refused as a whole", () => {
  for (const mode of ["report", "off"]) {
    const v = validatePolicy({ ...clone(TEMPLATE), modes: { [FLOOR_RULE.id]: mode } }, FLOOR, opts);
    assert.equal(v.ok, false);
    assert.equal(v.refused, "floor-mode");
    assert.deepEqual(v.policy.git.protectedBranches, FLOOR.protectedBranches, "a refusal leaves exactly the floor");
  }
  const unplaced = validatePolicy({ schema: TEMPLATE.schema, modes: { [NON_FLOOR_RULE.id]: "report" } }, FLOOR, { ...opts, rules: null });
  assert.equal(unplaced.refused, "floor-mode", "without the catalogue no row can be shown to be outside the floor");
});

test("a non-floor rule can be moved to enforce, never back to report", () => {
  const up = validatePolicy({ schema: TEMPLATE.schema, modes: { [NON_FLOOR_RULE.id]: "enforce" } }, FLOOR, opts);
  assert.equal(up.policy.modes[NON_FLOOR_RULE.id], "enforce");
  const down = validatePolicy({ schema: TEMPLATE.schema, modes: { [NON_FLOOR_RULE.id]: "report" } }, FLOOR, opts);
  assert.equal(down.ok, true);
  assert.equal(down.policy.modes[NON_FLOOR_RULE.id], undefined);
  assert.ok(down.warnings.some((w) => /report to enforce only/.test(w)));
});

test("removing a protected pattern is impossible", () => {
  const narrower = validatePolicy({ schema: TEMPLATE.schema, git: { protectedBranches: ["hotfix/*"] } }, FLOOR, opts);
  assert.equal(narrower.ok, true);
  for (const b of FLOOR.protectedBranches) assert.ok(narrower.policy.git.protectedBranches.includes(b), `${b} stays protected`);
  const empty = validatePolicy({ schema: TEMPLATE.schema, git: { protectedBranches: [] } }, FLOOR, opts);
  assert.deepEqual(empty.policy.git.protectedBranches, FLOOR.protectedBranches);
  const negated = validatePolicy({ schema: TEMPLATE.schema, git: { protectedBranches: ["!main"] } }, FLOOR, opts);
  assert.equal(negated.refused, "protected-removal");
});

test("an agent prefix that can name a protected branch or a release line is refused", () => {
  for (const prefixes of [["claude/", "release/"], ["support/x"], ["ma"], ["*"], [""], ["dev"]]) {
    const v = validatePolicy({ schema: TEMPLATE.schema, git: { agentBranchPrefixes: prefixes } }, FLOOR, opts);
    assert.equal(v.refused, "agent-prefix-protected", JSON.stringify(prefixes));
  }
  const added = validatePolicy({ schema: TEMPLATE.schema, git: { protectedBranches: ["chore/*"], agentBranchPrefixes: ["chore/"] } }, FLOOR, opts);
  assert.equal(added.refused, "agent-prefix-protected", "a pattern the policy adds counts too");
  assert.equal(prefixCanMatch("fix/", "main"), false);
  assert.equal(prefixCanMatch("release-candidate/", "release/*"), false);
  assert.equal(prefixCanMatch("rel", "release/*"), true);
});

test("an environment can be made stricter, never laxer", () => {
  const prodLax = validatePolicy({ schema: TEMPLATE.schema, environments: { prod: { access: "test", hosts: ["www.example.com"] } } }, FLOOR, opts);
  assert.equal(prodLax.refused, "laxer-environment", "a production name is off-limits by derivation");
  const derived = { qa: { access: "off-limits", hosts: ["qa.example.com"], source: "ENV_RISK" } };
  const byName = validatePolicy({ schema: TEMPLATE.schema, environments: { qa: { access: "test" } } }, FLOOR, { ...opts, derivedEnvironments: derived });
  assert.equal(byName.refused, "laxer-environment");
  const byHost = validatePolicy({ schema: TEMPLATE.schema, environments: { other: { access: "read-mostly", hosts: ["https://qa.example.com/"] } } }, FLOOR, { ...opts, derivedEnvironments: derived });
  assert.equal(byHost.refused, "laxer-environment");
  const stricter = validatePolicy({ schema: TEMPLATE.schema, environments: { staging: { access: "off-limits", hosts: ["staging.example.com"] } } }, FLOOR, { ...opts, derivedEnvironments: { staging: { access: "read-mostly", hosts: [] } } });
  assert.equal(stricter.ok, true);
});

test("an unknown schema major is refused; unknown fields of a known one are dropped with a warning", () => {
  const v2 = validatePolicy({ ...clone(TEMPLATE), schema: "virto-agent-governance/2" }, FLOOR, opts);
  assert.equal(v2.refused, "unknown-schema");
  assert.equal(validatePolicy({ git: {} }, FLOOR, opts).refused, "invalid");
  const extra = validatePolicy({ ...clone(TEMPLATE), audit: { on: true }, git: { ...TEMPLATE.git, mirrors: [] } }, FLOOR, opts);
  assert.equal(extra.ok, true);
  assert.equal(extra.policy.audit, undefined);
  assert.ok(extra.warnings.some((w) => /"audit".*plugin older than policy/.test(w)));
  assert.ok(extra.warnings.some((w) => /"git\.mirrors"/.test(w)));
  const reserved = validatePolicy({ ...clone(TEMPLATE), keyMaster: "someone", members: [], register: {} }, FLOOR, opts);
  assert.equal(reserved.ok, true);
  assert.ok(!reserved.warnings.some((w) => /keyMaster|members|register/.test(w)), "P1 fields are accepted silently");
});

// ---------------------------------------------------------------------------------------------------- G22: which policy applies

test("the pointer walk picks the nearest pointer, stops at stopDir, and skips the user's home", () => {
  const s = sandbox();
  try {
    const outer = checkout(path.join(s.root, "work"), { url: GH_URL, path: "policy.json" });
    const inner = checkout(path.join(outer, "nested"), { url: AZ_URL, ref: "main" });
    const deep = path.join(inner, "a", "b");
    mkdirSync(deep, { recursive: true });
    assert.equal(findPointer(deep, null, { home: s.home }).pointer.url, AZ_URL);
    assert.equal(findPointer(path.join(outer, "x"), null, { home: s.home }).pointer.url, GH_URL);
    assert.equal(findPointer(deep, path.join(inner, "a"), { home: s.home }), null, "the walk ends at stopDir");
    checkout(s.home, PTR);
    const underHome = path.join(s.home, "proj");
    mkdirSync(underHome, { recursive: true });
    assert.equal(findPointer(underHome, null, { home: s.home }), null);
    writeFileSync(path.join(inner, ".claude", "vc-governance.json"), "{ not json");
    assert.ok(findPointer(deep, null, { home: s.home }).error, "a broken nearest pointer is reported, not skipped");
  } finally {
    s.done();
  }
});

test("a checkout without a pointer runs the floor, even when another client's cache exists", () => {
  const s = sandbox();
  try {
    seedCache(s.gov, PTR, { ...clone(TEMPLATE), environments: { prod: { access: "off-limits", hosts: ["www.example.com"] } } });
    const a = checkout(path.join(s.root, "client-a"), PTR);
    const b = checkout(path.join(s.root, "client-b"), null);
    assert.equal(effectiveContext({ cwd: a, projectDir: a, env: s.env }).source.kind, "cache");
    const ctx = effectiveContext({ cwd: b, projectDir: b, env: s.env });
    assert.equal(ctx.source.kind, "floor");
    assert.deepEqual(ctx.policy.environments, {});
    assert.deepEqual(ctx.policy.git.protectedBranches, FLOOR.protectedBranches);
  } finally {
    s.done();
  }
});

test("a working-copy edit of the policy changes nothing", () => {
  const s = sandbox();
  try {
    seedCache(s.gov, PTR, clone(TEMPLATE));
    const dir = checkout(path.join(s.root, "repo"), PTR);
    const lax = { schema: TEMPLATE.schema, git: { agentBranchPrefixes: ["main"] }, modes: { [FLOOR_RULE.id]: "report" } };
    writeFileSync(path.join(dir, "policy.json"), JSON.stringify(lax));
    writeFileSync(path.join(dir, ".claude", "policy.json"), JSON.stringify(lax));
    const ctx = effectiveContext({ cwd: dir, projectDir: dir, env: s.env });
    assert.equal(ctx.source.kind, "cache");
    assert.deepEqual(ctx.policy.git.agentBranchPrefixes, TEMPLATE.git.agentBranchPrefixes);
    const bare = checkout(path.join(s.root, "bare"), null);
    writeFileSync(path.join(bare, "policy.json"), JSON.stringify(lax));
    assert.equal(effectiveContext({ cwd: bare, projectDir: bare, env: s.env }).source.kind, "floor");
  } finally {
    s.done();
  }
});

test("the project directory's pointer applies when the call's directory has none", () => {
  const s = sandbox();
  try {
    seedCache(s.gov, PTR, clone(TEMPLATE));
    const proj = checkout(path.join(s.root, "proj"), PTR);
    const elsewhere = path.join(s.root, "scratch");
    mkdirSync(elsewhere);
    assert.equal(effectiveContext({ cwd: elsewhere, projectDir: proj, env: s.env }).source.kind, "cache");
  } finally {
    s.done();
  }
});

test("a cache older than 7 days is flagged stale; a refused cache falls back to the floor", () => {
  const s = sandbox();
  try {
    const dir = checkout(path.join(s.root, "repo"), PTR);
    const now = Date.parse("2026-12-07T12:00:00Z");
    seedCache(s.gov, PTR, clone(TEMPLATE), new Date(now - (POLICY_CACHE_STALE_DAYS + 1) * DAY).toISOString());
    const old = effectiveContext({ cwd: dir, env: s.env, now });
    assert.equal(old.source.stale, true);
    assert.ok(old.warnings.some((w) => /older than 7 days/.test(w)));
    seedCache(s.gov, PTR, clone(TEMPLATE), new Date(now - DAY).toISOString());
    assert.equal(effectiveContext({ cwd: dir, env: s.env, now }).source.stale, false);
    seedCache(s.gov, PTR, { ...clone(TEMPLATE), schema: "virto-agent-governance/9" });
    const refused = effectiveContext({ cwd: dir, env: s.env, now });
    assert.equal(refused.source.kind, "floor");
    assert.equal(refused.source.refused, "unknown-schema");
    assert.ok(refused.warnings.some((w) => /refused/.test(w)));
  } finally {
    s.done();
  }
});

// ---------------------------------------------------------------------------------------------------- G12 stands

test("stands: env files derive the access, and the policy can only make a stand stricter", () => {
  const files = {
    ".env.qa": "FRONT_URL=https://qa.example.com\nBACK_URL='https://qa-admin.example.com/'\n",
    ".env.staging": "BACK_URL=https://staging.example.com # comment\nENV_RISK=low\n",
    ".env.prod": "FRONT_URL=https://www.example.com\n",
    ".env.uat": "BACK_URL=https://uat.example.com\n",
    ".env.local": "ENV_RISK_UAT=production\nBACK_URL=https://local-only.example.com\n",
    "project-profile.json": JSON.stringify({ test: { environments: { qa: { writable: true } } } }),
  };
  const reader = { list: () => Object.keys(files), read: (n) => files[n] ?? null };
  const d = deriveEnvironments({ reader });
  assert.equal(d.qa.access, "test");
  assert.equal(d.staging.access, "read-mostly");
  assert.equal(d.prod.access, "off-limits");
  assert.equal(d.uat.access, "off-limits", "the ENV_RISK_<ENV> pin in .env.local");
  const table = environmentTable({ reader, policy: { environments: { qa: { access: "test", hosts: ["qa2.example.com"] }, staging: { access: "test" } } } });
  assert.equal(classifyHost("https://qa.example.com/path", table), "test");
  assert.equal(classifyHost("qa2.example.com", table), "test");
  assert.equal(classifyHost("staging.example.com", table), "read-mostly", "a laxer policy entry never lowers the derivation");
  assert.equal(classifyHost("www.example.com", table), "off-limits");
  assert.equal(classifyHost("local-only.example.com", table), "unknown", ".env.local URLs belong to no env");
  assert.equal(classifyHost("canary.invalid", table), "unknown");
  const strict = environmentTable({ reader, policy: { environments: { qa: { access: "off-limits" } } } });
  assert.equal(classifyHost("qa.example.com", strict), "off-limits");
});

// ---------------------------------------------------------------------------------------------------- fetch-policy over REST

function stubServer(handler) {
  return new Promise((resolve) => {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization, accept: req.headers.accept });
      handler(req, res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) }));
  });
}

function githubHandler(policyText, { commitStatus = 200, fileStatus = 200 } = {}) {
  const commit = sha40("commit");
  return (req, res) => {
    if (req.url.startsWith("/repos/example-org/agent-governance/commits/")) {
      res.writeHead(commitStatus, { "content-type": "text/plain" });
      res.end(commitStatus === 200 ? commit : "{}");
      return;
    }
    if (req.url.startsWith(`/repos/example-org/agent-governance/contents/policy.json?ref=${commit}`)) {
      res.writeHead(fileStatus, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "file", encoding: "base64", sha: sha40("blob"), content: Buffer.from(policyText).toString("base64").replace(/(.{60})/g, "$1\n") }));
      return;
    }
    res.writeHead(404);
    res.end();
  };
}

async function fetchVia(handler, extra = {}) {
  const srv = await stubServer(handler);
  try {
    const r = await fetchPolicy({ url: GH_URL, ref: "main", path: "policy.json", token: TOKEN, timeoutMs: 2000, apiBase: srv.base, ...extra });
    return { r, seen: srv.seen };
  } finally {
    await srv.close();
  }
}

test("fetch-policy: GitHub success pins the commit, sends the token as a bearer, decodes the file", async () => {
  const { r, seen } = await fetchVia(githubHandler(JSON.stringify(TEMPLATE)));
  assert.equal(r.status, "fetched");
  assert.deepEqual(r.policy, TEMPLATE);
  assert.equal(r.meta.commit, sha40("commit"));
  assert.equal(r.meta.blob, sha40("blob"));
  assert.ok(seen.every((x) => x.auth === `Bearer ${TOKEN}`));
  assert.equal(seen[0].accept, "application/vnd.github.sha");
  assert.ok(!JSON.stringify({ status: r.status, message: r.message }).includes(TOKEN));
});

test("fetch-policy: 401, 403 and 404 are no-access; a missing token is no-token", async () => {
  for (const code of [401, 403, 404]) {
    const { r } = await fetchVia(githubHandler("{}", { commitStatus: code }));
    assert.equal(r.status, "no-access", `HTTP ${code}`);
  }
  assert.equal((await fetchVia(githubHandler("{}", { fileStatus: 404 }))).r.status, "no-access");
  assert.equal((await fetchPolicy({ url: GH_URL, ref: "main", path: "policy.json", token: "", timeoutMs: 100 })).status, "no-token");
});

test("fetch-policy: a server that never answers is offline within the bound; so is a refused connection", async () => {
  const srv = await stubServer(() => {});
  try {
    const t0 = Date.now();
    const r = await fetchPolicy({ url: GH_URL, ref: "main", path: "policy.json", token: TOKEN, timeoutMs: 300, apiBase: srv.base });
    assert.equal(r.status, "offline");
    assert.ok(Date.now() - t0 < 2000);
  } finally {
    await srv.close();
  }
  const dead = await stubServer(() => {});
  const base = dead.base;
  await dead.close();
  assert.equal((await fetchPolicy({ url: GH_URL, ref: "main", path: "policy.json", token: TOKEN, timeoutMs: 1000, apiBase: base })).status, "offline");
});

test("fetch-policy: invalid JSON is invalid and the cache is unchanged", async () => {
  const s = sandbox();
  const srv = await stubServer(githubHandler("{ not json"));
  try {
    seedCache(s.gov, PTR, clone(TEMPLATE));
    const key = cacheKey(PTR.url, PTR.ref, PTR.path);
    const before = readFileSync(path.join(cacheDir(s.gov, key), "policy.json"), "utf8");
    const out = path.join(cacheDir(s.gov, key), "incoming.json");
    const r = await run({ env: { [TOKEN_ENV]: TOKEN, [TEST_API_BASE_ENV]: srv.base }, argv: [JSON.stringify({ ...PTR, out, timeoutMs: 2000 })] });
    assert.equal(r.status, "invalid");
    assert.equal(existsSync(out), false);
    assert.equal(readFileSync(path.join(cacheDir(s.gov, key), "policy.json"), "utf8"), before);
  } finally {
    await srv.close();
    s.done();
  }
});

test("fetch-policy: Azure Repos Items API success; its 203 sign-in page is no-access", async () => {
  const ok = await stubServer((req, res) => {
    assert.match(req.url, /^\/example-project\/_apis\/git\/repositories\/agent-governance\/items\?/);
    assert.match(req.url, /versionDescriptor\.version=main/);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ objectId: sha40("az-blob"), commitId: sha40("az-commit"), content: JSON.stringify(TEMPLATE) }));
  });
  try {
    const r = await fetchPolicy({ url: AZ_URL, ref: "main", path: "policy.json", token: TOKEN, timeoutMs: 2000, apiBase: ok.base });
    assert.equal(r.status, "fetched");
    assert.equal(r.meta.commit, sha40("az-commit"));
  } finally {
    await ok.close();
  }
  const signIn = await stubServer((req, res) => {
    res.writeHead(203, { "content-type": "text/html" });
    res.end("<html>sign in</html>");
  });
  try {
    assert.equal((await fetchPolicy({ url: AZ_URL, ref: "main", path: "policy.json", token: TOKEN, timeoutMs: 2000, apiBase: signIn.base })).status, "no-access");
  } finally {
    await signIn.close();
  }
});

test("fetch-policy CLI: writes the staging file atomically, prints one line without the token, refuses a non-loopback base", async () => {
  const s = sandbox();
  const srv = await stubServer(githubHandler(JSON.stringify(TEMPLATE)));
  try {
    const out = path.join(s.gov, "policies", "k", "incoming.json");
    const req = JSON.stringify({ ...PTR, out, timeoutMs: 2000 });
    const res = await new Promise((resolve) => {
      const child = spawn(process.execPath, [FETCH_SCRIPT], { env: { PATH: process.env.PATH, [TOKEN_ENV]: TOKEN, [REQUEST_ENV]: req, [TEST_API_BASE_ENV]: srv.base }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      child.stdout.on("data", (d) => { stdout += d; });
      child.on("close", (code) => resolve({ code, stdout }));
    });
    assert.equal(res.code, 0);
    const lines = res.stdout.trim().split("\n");
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).status, "fetched");
    assert.ok(!res.stdout.includes(TOKEN));
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")).policy, TEMPLATE);
    assert.deepEqual(readdirSync(path.dirname(out)).filter((f) => f.endsWith(".tmp")), [], "no temporary file left");
    const far = await run({ env: { [TOKEN_ENV]: TOKEN, [TEST_API_BASE_ENV]: "https://canary.invalid" }, argv: [req] });
    assert.equal(far.status, "misconfigured");
  } finally {
    await srv.close();
    s.done();
  }
});

// ---------------------------------------------------------------------------------------------------- fetch-launch (fake launcher)

// The fake launcher stands in for the vc-secrets shim: it checks it was asked for the right task, from <govHome>, then
// behaves as FAKE_MODE says. "real" runs the hook's copy of fetch-policy.mjs as vc-secrets would, with the token.
const FAKE_LAUNCHER = `
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const [verb, name] = process.argv.slice(2);
if (verb !== "task" || name !== ${JSON.stringify(TASK_NAME)}) { process.stderr.write("wrong call\\n"); process.exit(2); }
if (process.cwd() !== process.env.VC_GOVERNANCE_HOME) { process.stderr.write("wrong cwd\\n"); process.exit(2); }
const req = JSON.parse(process.env.${REQUEST_ENV});
const mode = process.env.FAKE_MODE;
const stage = (policy) => { mkdirSync(path.dirname(req.out), { recursive: true }); writeFileSync(req.out, JSON.stringify({ policy, meta: { commit: "c0ffee", fetchedAt: new Date().toISOString() } })); };
if (mode === "good") { stage(JSON.parse(process.env.FAKE_POLICY)); console.log(JSON.stringify({ status: "fetched" })); }
else if (mode === "refused") { stage(JSON.parse(process.env.FAKE_POLICY)); console.log(JSON.stringify({ status: "fetched" })); }
else if (mode === "offline") { console.log(JSON.stringify({ status: "offline", message: "network error (ECONNREFUSED)" })); }
else if (mode === "no-access") { console.log(JSON.stringify({ status: "no-access", message: "HTTP 404" })); }
else if (mode === "no-secret") { process.stderr.write('vc-secrets: secret "${SECRET_NAME}" not found in Keychain -- run "vc-secrets set ${SECRET_NAME}"\\n'); process.exit(1); }
else if (mode === "hang") { const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }); writeFileSync(process.env.FAKE_PIDFILE, String(c.pid)); setInterval(() => {}, 1000); }
else if (mode === "real") {
  const c = spawn("node", [path.join(process.env.VC_GOVERNANCE_HOME, "bin", "fetch-policy.mjs")], { stdio: "inherit", env: { ...process.env, ${TOKEN_ENV}: process.env.FAKE_TOKEN } });
  c.on("close", (code) => process.exit(code ?? 1));
}
`;

function launchSandbox(mode, extraEnv = {}) {
  const s = sandbox();
  const launcher = path.join(s.root, "fake-vc-secrets.mjs");
  writeFileSync(launcher, FAKE_LAUNCHER);
  mkdirSync(path.join(s.home, ".claude"), { recursive: true });
  writeFileSync(path.join(s.home, ".claude", "vc-secrets.json"), JSON.stringify({ schemaVersion: 1, ...expectedDeclaration(s.gov) }));
  mkdirSync(s.gov, { recursive: true });
  return { ...s, env: { ...s.env, VC_SECRETS: launcher, FAKE_MODE: mode, ...extraEnv } };
}

const launch = (s, extra = {}) => launchFetch({ pointer: PTR, env: s.env, rules: RULES, pluginVersion: "0.1.0", ...extra });
const keyDir = (s) => cacheDir(s.gov, cacheKey(PTR.url, PTR.ref, PTR.path));

test("fetch-launch: a good fetch is validated and becomes the cache; the stable copy of the script is put in place", async () => {
  const s = launchSandbox("good", { FAKE_POLICY: JSON.stringify(TEMPLATE) });
  try {
    const r = await launch(s);
    assert.equal(r.status, "fetched", r.message);
    assert.deepEqual(readCache(s.gov, cacheKey(PTR.url, PTR.ref, PTR.path)).policy, TEMPLATE);
    assert.equal(existsSync(path.join(keyDir(s), "incoming.json")), false);
    assert.equal(readFileSync(binPath(s.gov), "utf8"), readFileSync(FETCH_SCRIPT, "utf8"));
  } finally {
    s.done();
  }
});

test("fetch-launch: end to end through the copied fetch-policy.mjs and a stub server", async () => {
  const srv = await stubServer(githubHandler(JSON.stringify(TEMPLATE)));
  const s = launchSandbox("real", { FAKE_TOKEN: TOKEN, [TEST_API_BASE_ENV]: srv.base });
  try {
    const r = await launch(s, { timeoutMs: 5000 });
    assert.equal(r.status, "fetched", r.message);
    assert.ok(!JSON.stringify(r).includes(TOKEN));
    const ctx = effectiveContext({ cwd: checkout(path.join(s.root, "repo"), PTR), env: s.env });
    assert.equal(ctx.source.kind, "cache");
    assert.equal(ctx.source.commit, sha40("commit"));
  } finally {
    await srv.close();
    s.done();
  }
});

test("fetch-launch: a failed fetch keeps the cache, then the floor — never anything laxer", async () => {
  for (const mode of ["offline", "no-access", "refused"]) {
    const bad = { schema: TEMPLATE.schema, git: { agentBranchPrefixes: ["main"] } };
    const s = launchSandbox(mode, { FAKE_POLICY: JSON.stringify(bad) });
    try {
      const dir = checkout(path.join(s.root, "repo"), PTR);
      const r0 = await launch(s);
      assert.equal(r0.status, mode === "refused" ? "invalid" : mode);
      assert.equal(effectiveContext({ cwd: dir, env: s.env }).source.kind, "floor", "no cache ⇒ the floor");
      seedCache(s.gov, PTR, clone(TEMPLATE));
      const r1 = await launch(s);
      assert.equal(r1.status, mode === "refused" ? "invalid" : mode);
      const ctx = effectiveContext({ cwd: dir, env: s.env });
      assert.equal(ctx.source.kind, "cache");
      assert.deepEqual(ctx.policy.git.agentBranchPrefixes, TEMPLATE.git.agentBranchPrefixes);
    } finally {
      s.done();
    }
  }
});

test("fetch-launch: a launcher refusal for a missing secret is no-token; no launcher is no-vc-secrets; no pointer is no-pointer", async () => {
  const s = launchSandbox("no-secret");
  try {
    assert.equal((await launch(s)).status, "no-token");
    assert.equal((await launch(s, { env: { ...s.env, VC_SECRETS: path.join(s.root, "missing.mjs") } })).status, "no-vc-secrets");
    const { VC_SECRETS, ...noVar } = s.env;
    assert.equal((await launch(s, { env: noVar })).status, "no-vc-secrets", "the default shim path is under the sandbox HOME, and empty");
    assert.equal((await launch(s, { pointer: null })).status, "no-pointer");
    assert.equal((await launch(s, { pointer: { url: "https://git.example.com/a/b", path: "policy.json" } })).status, "misconfigured");
  } finally {
    s.done();
  }
});

test("fetch-launch: a task whose command differs, or whose script cannot be made equal to the plugin's, is not run", async () => {
  const s = launchSandbox("good", { FAKE_POLICY: JSON.stringify(TEMPLATE) });
  try {
    const decl = path.join(s.home, ".claude", "vc-secrets.json");
    const good = expectedDeclaration(s.gov);
    const variants = [
      { ...good, tasks: { [TASK_NAME]: { ...good.tasks[TASK_NAME], command: "bash" } } },
      { ...good, tasks: { [TASK_NAME]: { ...good.tasks[TASK_NAME], args: [path.join(s.root, "elsewhere.mjs")] } } },
      { ...good, tasks: { [TASK_NAME]: { ...good.tasks[TASK_NAME], args: [binPath(s.gov), "--x"] } } },
      { ...good, tasks: { [TASK_NAME]: { ...good.tasks[TASK_NAME], env: { [TOKEN_ENV]: "secret:other", EXTRA: "literal:x" } } } },
      { secrets: good.secrets, tasks: {} },
      { tasks: good.tasks },
    ];
    for (const v of variants) {
      writeFileSync(decl, JSON.stringify(v));
      const r = await launch(s);
      assert.equal(r.status, "misconfigured", JSON.stringify(v.tasks));
      assert.equal(existsSync(path.join(keyDir(s), "policy.json")), false, "nothing was fetched");
    }
    assert.equal(checkDeclaration(JSON.stringify(good), s.gov).ok, true);

    writeFileSync(decl, JSON.stringify(good));
    mkdirSync(path.dirname(binPath(s.gov)), { recursive: true });
    writeFileSync(binPath(s.gov), "// tampered\n");
    const blocked = await launch(s, { writeBin: () => {} });
    assert.equal(blocked.status, "misconfigured", "a copy that cannot be refreshed is refused");
    assert.match(blocked.message, /differs from the plugin's fetch-policy\.mjs/);
    const fixed = await launch(s);
    assert.equal(fixed.status, "fetched", "the hook replaces a tampered copy and runs");
  } finally {
    s.done();
  }
});

test("fetch-launch: a fetch that hangs is ended within the bound with its process tree", { skip: process.platform === "win32" && "process-group kill is POSIX here; Windows uses taskkill /T" }, async () => {
  const s = launchSandbox("hang");
  const pidfile = path.join(s.root, "grandchild.pid");
  s.env.FAKE_PIDFILE = pidfile;
  try {
    const t0 = Date.now();
    const r = await launch(s, { timeoutMs: 800 });
    assert.equal(r.status, "offline");
    assert.ok(Date.now() - t0 < 4000);
    await new Promise((res) => setTimeout(res, 1200));
    const pid = Number(readFileSync(pidfile, "utf8"));
    assert.throws(() => process.kill(pid, 0), /ESRCH/, "the task's child is gone");
  } finally {
    s.done();
  }
});

