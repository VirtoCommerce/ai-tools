// Shell guard (spec G4, G5, G7–G9, G11, G12, G17, G21; §15 git bypass corpus, fail-closed, report mode).
// Every corpus row (test/corpus/{git,github,tracker-shell,stands-shell}.json) runs twice in two modes:
//   - through the library (bash-guard.mjs evaluate) with git, files and env files STUBBED from test/corpus/fixtures.json;
//   - through the real hook process (node hooks/guard-bash.mjs, PreToolUse JSON on stdin) in temporary git repositories
//     whose remotes are on canary.invalid, with HOME and VC_GOVERNANCE_HOME in a temp dir.
// "enforce" = every rule enforced by the policy (0.2.0); "report" = the pilot build's defaults plus the profile
// policy's own modes. Secret samples are assembled from fragments here; no committed file holds one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TRIGGER, hasTrigger } from "../hooks/guard-bash.mjs";
import { evaluate } from "../hooks/lib/bash-guard.mjs";
import { rules } from "../hooks/lib/catalogue.mjs";
import { cacheKey, floor, floorPolicy, loadRules, validatePolicy, writeCache } from "../hooks/lib/policy.mjs";
import { environmentTable } from "../hooks/lib/hosts.mjs";
import { parseShell } from "../hooks/lib/shell-parse.mjs";

const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = path.join(PLUGIN, "hooks", "guard-bash.mjs");
const CORPUS_DIR = path.join(PLUGIN, "test", "corpus");
const CORPUS_FILES = ["git.json", "github.json", "tracker-shell.json", "stands-shell.json"];
const FX = JSON.parse(readFileSync(path.join(CORPUS_DIR, "fixtures.json"), "utf8"));
const SECRET = ["gh", "p_", "Zq8".repeat(12)].join(""); // GitHub-token-shaped, assembled at run time
const fill = (s) => String(s).split("{{SECRET}}").join(SECRET);
const RULE_IDS = rules().map((r) => r.id);
const RULES = loadRules();
const FLOOR = floor();
const MODES = ["enforce", "report"];

const corpus = CORPUS_FILES.flatMap((f) => {
  const p = path.join(CORPUS_DIR, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")).rows.map((r) => ({ ...r, file: f })) : [];
});

function rawPolicy(name) {
  const rel = FX.policies[name];
  if (rel === undefined) throw new Error(`unknown policy fixture ${name}`);
  return rel ? JSON.parse(readFileSync(path.join(PLUGIN, rel), "utf8")) : null;
}

/** The policy file a profile+mode installs (null = no pointer, the floor). */
function policyFile(name, mode) {
  const raw = rawPolicy(name);
  if (mode === "report") return raw;
  const base = raw ? structuredClone(raw) : { schema: "virto-agent-governance/1", revision: "corpus-floor" };
  base.modes = Object.fromEntries(RULE_IDS.map((id) => [id, "enforce"]));
  return base;
}

function effectivePolicy(name, mode) {
  const file = policyFile(name, mode);
  if (!file) return floorPolicy(FLOOR);
  const v = validatePolicy(file, FLOOR, { pluginVersion: "0.1.0", rules: RULES });
  assert.ok(v.ok, `fixture policy ${name}/${mode} refused: ${v.reason}`);
  return v.policy;
}

function projectFiles(name) {
  const p = FX.projects[name || "default"];
  const base = p.extends ? projectFiles(p.extends) : {};
  const out = { ...base };
  for (const [k, v] of Object.entries(p.files)) out[k] = fill(v);
  return out;
}

function gitStub(repoName) {
  const r = FX.repos[repoName || "default"];
  return {
    currentBranch: () => (r.detached ? null : r.branch),
    pushTarget: () => null,
    upstream: () => null,
    defaultRemote: () => "origin",
    remoteUrl: (cwd, remote) => (remote === "origin" ? r.origin : null),
    remotePushConfig: (cwd, remote) => (remote === "origin" ? { refspecs: r.originPush || [], mirror: Boolean(r.originMirror) } : { refspecs: [], mirror: false }),
    pushDefault: () => null,
    refType: (cwd, name) => {
      const b = (r.branches || []).includes(name) || name === r.branch;
      const t = (r.tags || []).includes(name);
      return b && t ? "both" : b ? "branch" : t ? "tag" : null;
    },
    alias: () => null,
    commonDir: () => null,
    runner: () => async () => "",
  };
}

const LIB_ROOT = path.resolve("/vcg-corpus/project");

async function libVerdict(row, mode) {
  const files = projectFiles(row.project);
  const policy = effectivePolicy(row.policy, mode);
  const reader = { list: () => Object.keys(files), read: (n) => files[n] ?? null };
  const ctx = {
    policy,
    override: null,
    git: gitStub(row.repo),
    cwd: LIB_ROOT,
    projectDir: LIB_ROOT,
    home: path.resolve("/vcg-corpus/home"),
    govHome: path.resolve("/vcg-corpus/home/.vc-governance"),
    toolName: row.shell === "pwsh" ? "PowerShell" : "Bash",
    triggerRe: TRIGGER,
    profile: files["project-profile.json"] ? JSON.parse(files["project-profile.json"]) : null,
    hostTable: environmentTable({ policy, projectDir: LIB_ROOT, reader }),
    readFile: (abs) => {
      const rel = path.relative(LIB_ROOT, abs).replace(/\\/g, "/");
      return Object.hasOwn(files, rel) ? { text: files[rel] } : null;
    },
  };
  return evaluate(fill(row.command), ctx);
}

const RANK = { deny: 3, "would-deny": 3, ask: 2, "would-ask": 2, log: 1, allow: 0 };

function checkMatches(row, mode, matches, emit) {
  const want = mode === "enforce" ? row.expect.enforce : row.expect.report;
  const label = `${row.id} [${mode}] ${row.command}`;
  const printed = want === "deny" || want === "ask" ? want : null;
  assert.equal(emit ?? null, printed, `${label}: printed ${emit} (matches ${matches.map((m) => `${m.id}=${m.effective}`).join(", ") || "none"})`);
  if (!row.expect.rule) {
    assert.deepEqual(matches.map((m) => m.id), [], `${label}: expected no rule`);
    return;
  }
  const hit = matches.find((m) => m.id === row.expect.rule);
  assert.ok(hit, `${label}: ${row.expect.rule} did not match (got ${matches.map((m) => m.id).join(", ") || "none"})`);
  assert.equal(hit.effective, want, `${label}: ${row.expect.rule} is ${hit.effective}`);
  const top = Math.max(...matches.map((m) => RANK[m.effective] ?? 0));
  assert.equal(RANK[want], top, `${label}: a stricter rule matched too (${matches.map((m) => `${m.id}=${m.effective}`).join(", ")})`);
  for (const id of row.expect.also || []) assert.ok(matches.some((m) => m.id === id), `${label}: ${id} should match too`);
}

test("the corpus is present and well-formed", () => {
  assert.ok(corpus.length >= 200, `corpus rows: ${corpus.length}`);
  const ids = new Set();
  for (const r of corpus) {
    assert.ok(!ids.has(r.id), `duplicate id ${r.id}`);
    ids.add(r.id);
    assert.ok(["bash", "pwsh"].includes(r.shell), r.id);
    assert.ok(Object.hasOwn(FX.policies, r.policy), `${r.id}: policy ${r.policy}`);
    if (r.expect.rule) assert.ok(RULE_IDS.includes(r.expect.rule), `${r.id}: unknown rule ${r.expect.rule}`);
    for (const id of r.expect.also || []) assert.ok(RULE_IDS.includes(id), `${r.id}: unknown rule ${id}`);
  }
});

test("no committed corpus file holds a secret-shaped literal", async () => {
  const { scanText } = await import("../hooks/lib/secrets.mjs");
  for (const f of [...CORPUS_FILES, "fixtures.json"]) {
    const p = path.join(CORPUS_DIR, f);
    if (existsSync(p)) assert.deepEqual(scanText(readFileSync(p, "utf8"), { location: f }), [], f);
  }
});

for (const mode of MODES) {
  test(`corpus through the library — ${mode}`, async () => {
    const failures = [];
    for (const row of corpus) {
      try {
        const { verdict } = await libVerdict(row, mode);
        checkMatches(row, mode, verdict.matches, verdict.emit);
      } catch (e) {
        failures.push(e.message);
      }
    }
    assert.deepEqual(failures, []);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The real hook process

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function makeSandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), "vcg-bash-"));
  const home = path.join(root, "home");
  const gov = path.join(root, "gov");
  mkdirSync(home, { recursive: true });
  return { root, home, gov, dirs: new Map() };
}

/** A directory that is both the git repository and the project for one (policy, mode, project, repo). */
function comboDir(sb, row, mode) {
  const key = [row.policy, mode, row.project || "default", row.repo || "default"].join("--");
  if (sb.dirs.has(key)) return sb.dirs.get(key);
  const dir = path.join(sb.root, key);
  mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(projectFiles(row.project))) writeFileSync(path.join(dir, rel), text);
  const r = FX.repos[row.repo || "default"];
  git(dir, "init", "-q", "-b", "corpus-init");
  git(dir, "config", "user.name", "corpus");
  git(dir, "config", "user.email", "corpus@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(dir, ".gitignore"), "*\n");
  git(dir, "add", "-f", ".gitignore");
  git(dir, "commit", "-q", "-m", "init");
  for (const b of r.branches || []) git(dir, "branch", b);
  for (const t of r.tags || []) git(dir, "tag", t);
  git(dir, "remote", "add", "origin", r.origin);
  if (r.originMirror) git(dir, "config", "remote.origin.mirror", "true");
  for (const p of r.originPush || []) git(dir, "config", "--add", "remote.origin.push", p);
  if (r.detached) git(dir, "checkout", "-q", "--detach", "HEAD");
  else git(dir, "checkout", "-q", "-B", r.branch);
  const pol = policyFile(row.policy, mode);
  if (pol) {
    const url = `https://canary.invalid/policies/${key}`;
    mkdirSync(path.join(dir, ".claude"), { recursive: true });
    writeFileSync(path.join(dir, ".claude", "vc-governance.json"), JSON.stringify({ policy: { url } }));
    writeCache(sb.gov, cacheKey(url, null, "policy.json"), pol, { fetchedAt: new Date().toISOString(), commit: "0".repeat(40) });
  }
  sb.dirs.set(key, dir);
  return dir;
}

function runHook(stdin, { env = {}, cwd = PLUGIN, script = GUARD } = {}) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const child = spawn(process.execPath, [script], { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("close", (code) => resolve({ code, out, err, ms: Number(process.hrtime.bigint() - t0) / 1e6 }));
    child.stdin.end(stdin);
  });
}

function hookInput(command, { tool = "Bash", cwd = "/", session = "corpus" } = {}) {
  return JSON.stringify({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command }, cwd, session_id: session });
}

function printed(out) {
  if (!out) return null;
  const j = JSON.parse(out);
  assert.equal(j.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.notEqual(j.hookSpecificOutput.permissionDecision, "allow", "a guard never prints allow");
  return j.hookSpecificOutput.permissionDecision;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

test("corpus through the real hook process — enforce and report; the log holds no free text", async () => {
  const sb = makeSandbox();
  try {
    const jobs = [];
    for (const mode of MODES) for (const row of corpus) jobs.push({ row, mode, dir: comboDir(sb, row, mode) });
    const failures = [];
    await pool(jobs, Math.max(2, Math.min(8, os.cpus().length)), async ({ row, mode, dir }) => {
      const r = await runHook(hookInput(fill(row.command), { tool: row.shell === "pwsh" ? "PowerShell" : "Bash", cwd: dir, session: `${row.id}-${mode}` }), {
        env: { HOME: sb.home, USERPROFILE: sb.home, VC_GOVERNANCE_HOME: sb.gov, CLAUDE_PROJECT_DIR: dir },
      });
      try {
        assert.equal(r.code, 0, `${row.id}: exit ${r.code} ${r.err}`);
        const want = mode === "enforce" ? row.expect.enforce : row.expect.report;
        const expectPrinted = want === "deny" || want === "ask" ? want : null;
        const got = printed(r.out);
        assert.equal(got, expectPrinted, `${row.id} [${mode}] ${row.command}: printed ${got} — ${r.out.trim()}`);
      } catch (e) {
        failures.push(e.message);
      }
    });
    assert.deepEqual(failures, []);

    // G16: every line is structural; nothing a command carried (the secret, a message) is in the log
    const logRoot = path.join(sb.gov, "logs");
    const lines = readdirSync(logRoot).flatMap((d) => readdirSync(path.join(logRoot, d)).flatMap((f) => readFileSync(path.join(logRoot, d, f), "utf8").split("\n").filter(Boolean)));
    assert.ok(lines.length > 100, `log lines: ${lines.length}`);
    const keys = ["t", "session", "tool", "rule", "decision", "mode", "modeSource", "policy", "intent", "argsHash"];
    for (const l of lines) {
      const j = JSON.parse(l);
      assert.deepEqual(Object.keys(j).sort(), [...keys].sort(), l);
      assert.match(j.argsHash, /^[0-9a-f]{16}$/);
      assert.ok(!l.includes(SECRET.slice(4)), "the log holds a secret sample");
      assert.ok(!l.includes("guard null line item"), "the log holds a commit message");
      assert.ok(!l.includes("debug "), "the log holds a commit message");
    }
    // report mode logs would-deny for the pilot (a force push), and prints nothing
    const force = lines.map((l) => JSON.parse(l)).find((j) => j.rule === "git.push.force" && j.decision === "would-deny");
    assert.ok(force, "no would-deny line for a force push in report mode");
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Fast path, fail closed, report mode (§15)

test("fast path: no trigger exits 0 silently without the parser — even when the library cannot load", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vcg-fast-"));
  try {
    mkdirSync(path.join(dir, "hooks"));
    copyFileSync(GUARD, path.join(dir, "hooks", "guard-bash.mjs")); // no lib/ next to it
    const script = path.join(dir, "hooks", "guard-bash.mjs");
    for (const cmd of ["ls -la", "echo hello", "cat README.md | wc -l", "python3 -m pytest -q", "Get-ChildItem", "ls $HOME", "echo $(date) | tr a b"]) {
      const r = await runHook(hookInput(cmd), { script });
      assert.equal(r.code, 0);
      assert.equal(r.out, "", cmd);
    }
    // a trigger with no library to load: blocked
    const r = await runHook(hookInput("git push -f"), { script });
    assert.equal(printed(r.out), "deny");
    assert.match(r.out, /could not check this call \(guard-load\)/);
    // a command name assembled at run time is not a fast-path line: it needs the parser
    for (const cmd of ["G=gi; ${G}t push origin main", "g${X}it push", "sudo -u me $G push"]) {
      const d = await runHook(hookInput(cmd), { script });
      assert.equal(printed(d.out), "deny", cmd);
    }
    const ps = await runHook(hookInput("& ('g'+'it') push origin main", { tool: "PowerShell" }), { script });
    assert.equal(printed(ps.out), "deny");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fail closed: empty stdin, invalid JSON, a non-object, a missing command", async () => {
  for (const stdin of ["", "{not json", "[1,2]", JSON.stringify({ tool_name: "Bash", tool_input: {} })]) {
    const r = await runHook(stdin);
    assert.equal(r.code, 0);
    assert.equal(printed(r.out), "deny", JSON.stringify(stdin));
    assert.match(r.out, /vc-governance could not check this call/);
  }
});

test("fail closed: a line that names a trigger and cannot be parsed is denied; without a trigger it passes", async () => {
  const sb = makeSandbox();
  try {
    const env = { HOME: sb.home, VC_GOVERNANCE_HOME: sb.gov };
    let r = await runHook(hookInput("git push origin 'unterminated"), { env });
    assert.equal(printed(r.out), "deny");
    assert.match(r.out, /parse-error/);
    r = await runHook(hookInput("echo 'unterminated"), { env });
    assert.equal(r.out, "");
    r = await runHook(hookInput("& git push (", { tool: "PowerShell" }), { env });
    assert.equal(printed(r.out), "deny");
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
});

test("fail closed: the library throwing after a trigger matched denies", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vcg-throw-"));
  try {
    mkdirSync(path.join(dir, "hooks", "lib"), { recursive: true });
    copyFileSync(GUARD, path.join(dir, "hooks", "guard-bash.mjs"));
    writeFileSync(path.join(dir, "hooks", "lib", "bash-guard.mjs"), "export async function run() { throw new Error('parser exploded'); }\n");
    const script = path.join(dir, "hooks", "guard-bash.mjs");
    const r = await runHook(hookInput("git status"), { script });
    assert.equal(printed(r.out), "deny");
    assert.match(r.out, /guard-error/);
    const quiet = await runHook(hookInput("ls"), { script });
    assert.equal(quiet.out, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("report mode prints nothing and logs would-deny to VC_GOVERNANCE_HOME, never to the working tree", async () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.root, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "claude/work");
    const r = await runHook(hookInput("git push --force origin main", { cwd: repo, session: "s-report" }), {
      env: { HOME: sb.home, VC_GOVERNANCE_HOME: sb.gov, CLAUDE_PROJECT_DIR: repo },
    });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
    assert.equal(r.err, "");
    const logs = path.join(sb.gov, "logs");
    const [pid] = readdirSync(logs);
    const lines = readFileSync(path.join(logs, pid, readdirSync(path.join(logs, pid))[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const ids = lines.map((l) => `${l.rule}=${l.decision}`).sort();
    assert.deepEqual(ids, ["git.push.force=would-deny", "git.push.protected-branch=would-deny"]);
    for (const l of lines) {
      assert.equal(l.session, "s-report");
      assert.equal(l.mode, "report");
      assert.equal(l.intent.type, "git.push");
    }
    assert.ok(!existsSync(path.join(repo, ".vc-governance")));
    assert.ok(!existsSync(path.join(sb.home, ".vc-governance")), "VC_GOVERNANCE_HOME replaces ~/.vc-governance");
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
});

test("G22: each command is judged by the policy of the directory it acts in (git -C, cd &&), else CLAUDE_PROJECT_DIR", async () => {
  const sb = makeSandbox();
  try {
    const mk = (name, enforce) => {
      const dir = path.join(sb.root, name);
      mkdirSync(path.join(dir, ".claude"), { recursive: true });
      git(dir, "init", "-q", "-b", "claude/work");
      if (enforce) {
        const url = `https://canary.invalid/example-org/agent-governance-${name}`;
        writeFileSync(path.join(dir, ".claude", "vc-governance.json"), JSON.stringify({ policy: { url, ref: "main", path: "policy.json" } }));
        const pol = { schema: "virto-agent-governance/1", modes: Object.fromEntries(rules().map((r) => [r.id, "enforce"])) };
        writeCache(sb.gov, cacheKey(url, "main", "policy.json"), pol, { fetchedAt: new Date().toISOString(), commit: "c0ffee1", blob: "b1" });
      }
      return dir;
    };
    const plain = mk("plain", false); // no pointer: the floor, every rule in report
    const strict = mk("strict", true); // a pointer whose policy enforces every rule
    mkdirSync(path.join(strict, "sub"));
    const decide = async (command, cwd, projectDir) =>
      printed((await runHook(hookInput(command, { cwd, session: "s-g22" }), { env: { HOME: sb.home, VC_GOVERNANCE_HOME: sb.gov, CLAUDE_PROJECT_DIR: projectDir } })).out);
    assert.equal(await decide("git push --force origin main", plain, plain), null, "the floor alone: report, nothing printed");
    assert.equal(await decide(`git -C ${strict} push --force origin main`, plain, plain), "deny", "-C reaches the other checkout's pointer");
    assert.equal(await decide(`cd ${path.join(strict, "sub")} && git push --force origin main`, plain, plain), "deny", "cd: the nearest pointer above sub");
    assert.equal(await decide(`git -C ${plain} push --force origin main`, strict, strict), "deny", "a directory with no pointer falls back to CLAUDE_PROJECT_DIR, not the floor");
    assert.equal(await decide(`git -C ${strict} status && git push --force origin main`, plain, plain), null, "a command without -C keeps the hook cwd's policy");
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
});

test("a commit whose staged diff cannot be read asks (publish.unscanned), never passes silently", async () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.root, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "claude/work");
    writeFileSync(path.join(repo, ".git", "index"), "not an index");
    const r = await runHook(hookInput("git commit -m wip", { cwd: repo, session: "s-unscanned" }), {
      env: { HOME: sb.home, VC_GOVERNANCE_HOME: sb.gov, CLAUDE_PROJECT_DIR: repo },
    });
    assert.equal(r.code, 0);
    assert.equal(r.out, "", "report mode (0.1.x) prints nothing");
    const logs = path.join(sb.gov, "logs");
    const [pid] = readdirSync(logs);
    const lines = readFileSync(path.join(logs, pid, readdirSync(path.join(logs, pid))[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => `${l.rule}=${l.decision}`), ["publish.unscanned=would-ask"]);
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
});

test("G21: git add -A / --all / -u / --update / stage before a commit scan what they stage", async () => {
  const sb = makeSandbox();
  try {
    const url = "https://canary.invalid/policies/g21-add";
    writeCache(sb.gov, cacheKey(url, null, "policy.json"), { schema: "virto-agent-governance/1", modes: Object.fromEntries(RULE_IDS.map((id) => [id, "enforce"])) }, { fetchedAt: new Date().toISOString(), commit: "0".repeat(40) });
    const mk = (name, { trackedSecret, untrackedSecret }) => {
      const dir = path.join(sb.root, name);
      mkdirSync(path.join(dir, ".claude"), { recursive: true });
      git(dir, "init", "-q", "-b", "claude/work");
      git(dir, "config", "user.name", "corpus");
      git(dir, "config", "user.email", "corpus@example.com");
      git(dir, "config", "commit.gpgsign", "false");
      writeFileSync(path.join(dir, ".gitignore"), ".claude/\n");
      writeFileSync(path.join(dir, "tracked.txt"), "clean\n");
      git(dir, "add", ".gitignore", "tracked.txt");
      git(dir, "commit", "-q", "-m", "init");
      writeFileSync(path.join(dir, ".claude", "vc-governance.json"), JSON.stringify({ policy: { url } }));
      if (trackedSecret) writeFileSync(path.join(dir, "tracked.txt"), `clean\ntoken ${SECRET}\n`);
      writeFileSync(path.join(dir, "new.txt"), untrackedSecret ? `token ${SECRET}\n` : "plain\n");
      return dir;
    };
    const both = mk("both", { trackedSecret: true, untrackedSecret: true });
    const untrackedOnly = mk("untracked", { trackedSecret: false, untrackedSecret: true });
    const run = async (command, cwd) => {
      const r = await runHook(hookInput(command, { cwd, session: "s-g21-add" }), { env: { HOME: sb.home, VC_GOVERNANCE_HOME: sb.gov, CLAUDE_PROJECT_DIR: cwd } });
      assert.equal(r.code, 0, r.err);
      const d = printed(r.out);
      return d ? `${d} ${(/\[vc-governance (\S+)\]/.exec(r.out) || [])[1]}` : null;
    };
    for (const cmd of ["git add -A && git commit -m wip", "git add --all && git commit -m wip", "git add -u && git commit -m wip", "git add --update && git commit -m wip", "git stage . && git commit -m wip", "git stage -A; git commit -m wip", "git add -Av && git commit -m wip"]) {
      assert.equal(await run(cmd, both), "deny publish.secret", cmd);
    }
    // -u stages tracked changes only: an untracked secret is not in the commit; -A stages it
    assert.equal(await run("git add -u && git commit -m wip", untrackedOnly), null);
    assert.equal(await run("git add -A && git commit -m wip", untrackedOnly), "deny publish.secret");
    assert.equal(await run("git add -n -A && git commit -m wip", untrackedOnly), null, "a dry run stages nothing");
    assert.equal(await run("git add && git commit -m wip", untrackedOnly), null, "no pathspec stages nothing");
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// The trigger vocabulary cannot drift from what the guard reads

test("every floor path shape and every non-allow corpus row names a trigger", () => {
  const shapes = [...(FLOOR.paths?.local || []), ...(FLOOR.paths?.tracked || [])];
  assert.ok(shapes.length > 0);
  for (const shape of shapes) {
    const sample = shape.replace(/^~\//, "/home/u/").replace(/\*\*/g, "a/b").replace(/\*/g, "x");
    assert.ok(hasTrigger(`echo x > ${sample}`), `floor shape ${shape} is not a fast-path trigger`);
  }
  for (const row of corpus) {
    if (row.expect.enforce === "allow" && !row.expect.rule) continue;
    assert.ok(hasTrigger(fill(row.command)), `${row.id}: ${row.command} decides but names no trigger`);
  }
});

test("the parser is not needed for the fast path: guard-bash.mjs has no static import", () => {
  const src = readFileSync(GUARD, "utf8");
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.match(src, /await import\("\.\/lib\/bash-guard\.mjs"\)/);
});

test("parse: grammar forms the corpus relies on", () => {
  const argvs = (t, shell) => parseShell(t, { shell }).commands.map((c) => c.argv);
  assert.deepEqual(argvs("FOO=1 git -C x push", "bash"), [["git", "-C", "x", "push"]]);
  assert.deepEqual(parseShell("cd a && cd b && git status", { shell: "bash" }).commands.at(-1).cwd, "a/b");
  assert.deepEqual(argvs("g`it push", "pwsh"), [["git", "push"]]);
  assert.deepEqual(argvs("$a = 'x','y'; git @a", "pwsh"), [["git", "x", "y"]]);
  assert.ok(parseShell("echo 'x", { shell: "bash" }).errors.length > 0);
  assert.ok(parseShell("$(echo git) push", { shell: "bash" }).commands.some((c) => c.dynamicName));
});
