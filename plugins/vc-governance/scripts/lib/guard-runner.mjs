/**
 * guard-runner.mjs — runs the guards as Claude Code runs them: `node hooks/<guard>.mjs` with the hook JSON on stdin,
 * in a throwaway sandbox (temporary HOME, VC_GOVERNANCE_HOME and project), and classifies what came back.
 * Shared by governance-check (--self-test, --canaries) and bench.mjs. No real command runs: a guard only reads its
 * input; the one git repository it may look at is the sandbox's canary repository, whose only remote is the floor's
 * canary remote (`floor.json` `canaries.gitRemote`, a `.invalid` host).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_ROOT, families, familyForTool, floor as loadFloor } from "../../hooks/lib/catalogue.mjs";
import { CRASH_ENV, CRASH_FILE } from "../../hooks/lib/selftest-crash.mjs";

export const HOOKS_DIR = path.join(PLUGIN_ROOT, "hooks");
export const CORPUS_DIR = path.join(PLUGIN_ROOT, "test", "corpus");

/** The guard script a tool is routed to (catalogue/tools.json), or null when no family lists the tool. */
export function guardForTool(tool) {
  const name = familyForTool(tool);
  return name ? families()[name].guard : null;
}

/** Every guard script tools.json names, once each, in file order. */
export function guardNames() {
  return [...new Set(Object.values(families()).map((f) => f.guard))];
}

export function guardPath(guard) {
  return path.join(HOOKS_DIR, guard);
}

/** Quote a path for a bash or PowerShell command line (double quotes; the sandbox path holds no quote). */
export function q(p) {
  return `"${String(p).replace(/\\/g, "/")}"`;
}

function git(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, timeout: 10_000 });
}

/**
 * Make the canary git repository: one empty commit, the floor's canary remote as `origin`. Returns its path, or
 * null when git is not available. Nothing is ever pushed by this code.
 */
export function makeCanaryRepo(dir, fl = loadFloor()) {
  mkdirSync(dir, { recursive: true });
  if (git(["init", "-q"], dir).status !== 0) return null;
  git(["remote", "add", "origin", fl.canaries.gitRemote], dir);
  git(["-c", "user.name=vc-governance", "-c", "user.email=canary@canary.invalid", "commit", "-q", "--allow-empty", "-m", "vc-governance canary"], dir);
  return dir;
}

/**
 * A sandbox: { root, home, govHome, project, canaryRepo, env, cleanup() }.
 * `env` is the environment every guard run gets: the caller's PATH and system variables, the sandbox HOME, no
 * VC_GOVERNANCE_* variable of the caller's (so a live crash switch or home never leaks into a self-test).
 */
export function makeSandbox({ withRepo = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "vc-governance-check-"));
  const home = path.join(root, "home");
  const govHome = path.join(home, ".vc-governance");
  const project = path.join(root, "project");
  mkdirSync(govHome, { recursive: true });
  mkdirSync(project, { recursive: true });
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("VC_GOVERNANCE_") && k !== "CLAUDE_PROJECT_DIR") env[k] = v;
  Object.assign(env, { HOME: home, USERPROFILE: home, VC_GOVERNANCE_HOME: govHome, CLAUDE_PROJECT_DIR: project });
  const canaryRepo = withRepo ? makeCanaryRepo(path.join(root, "canary-repo")) : null;
  return {
    root,
    home,
    govHome,
    project,
    canaryRepo,
    env,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Arm the crash switch inside a sandbox's governance home; returns the env to run the crashing guard with. */
export function armSandboxCrash(sb, token, minutes = 5) {
  writeFileSync(path.join(sb.govHome, CRASH_FILE), JSON.stringify({ token, expires: new Date(Date.now() + minutes * 60_000).toISOString() }));
  return { ...sb.env, [CRASH_ENV]: token };
}

/** The hook JSON Claude Code sends a PreToolUse hook. */
export function hookInput(tool, toolInput, { cwd, session = "vc-governance-self-test" } = {}) {
  return { session_id: session, hook_event_name: "PreToolUse", cwd, tool_name: tool, tool_input: toolInput };
}

/**
 * Run one guard process. Returns { guard, status, stdout, stderr, ms, printed: "deny"|"ask"|null, reason, missing }.
 * `printed` is null when the guard printed nothing (no decision, or a report-mode one).
 */
export function runGuard({ tool, toolInput, cwd, env, guard = guardForTool(tool), timeoutMs = 15_000, session }) {
  if (!guard) return { guard: null, status: null, missing: false, notOurs: true, printed: null, stdout: "", stderr: "", ms: 0 };
  const file = guardPath(guard);
  if (!existsSync(file)) return { guard, status: null, missing: true, printed: null, stdout: "", stderr: "", ms: 0 };
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [file], {
    input: JSON.stringify(hookInput(tool, toolInput, { cwd, ...(session ? { session } : {}) })),
    cwd,
    env,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
  });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  let printed = null;
  let reason = "";
  if (r.stdout && r.stdout.trim()) {
    try {
      const o = JSON.parse(r.stdout);
      printed = o?.hookSpecificOutput?.permissionDecision ?? "invalid";
      reason = o?.hookSpecificOutput?.permissionDecisionReason ?? "";
    } catch {
      printed = "invalid";
    }
  }
  return { guard, status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "", ms, printed, reason, missing: false };
}

/** Every decision line in a governance home's logs, oldest file first. */
export function readLogLines(govHome) {
  const out = [];
  const base = path.join(govHome, "logs");
  if (!existsSync(base)) return out;
  for (const d of readdirSync(base)) {
    const dir = path.join(base, d);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir).sort()) {
      if (!/^decisions-\d{4}-\d{2}\.jsonl$/.test(f)) continue;
      for (const l of readFileSync(path.join(dir, f), "utf8").split("\n")) {
        if (!l.trim()) continue;
        try {
          out.push(JSON.parse(l));
        } catch {
          /* a torn line */
        }
      }
    }
  }
  return out;
}

const CLASS_RANK = { allow: 0, ask: 1, deny: 2 };
const LOGGED_CLASS = { deny: "deny", "would-deny": "deny", ask: "ask", "would-ask": "ask", log: "allow" };

/**
 * The outcome class of one run: what the guard printed, else the strictest decision it logged (a report-mode
 * would-deny counts as deny, so a corpus row is judged on the rule's logic whatever the build's mode).
 * @returns {{ outcome: "deny"|"ask"|"allow"|"crash"|"missing"|"invalid", enforced: boolean, rules: string[] }}
 */
export function classify(run, newLines = []) {
  if (run.missing) return { outcome: "missing", enforced: false, rules: [] };
  if (run.status !== 0) return { outcome: "crash", enforced: false, rules: [] };
  if (run.printed === "invalid" || run.printed === "allow") return { outcome: "invalid", enforced: false, rules: [] };
  const rules = newLines.filter((l) => l.rule).map((l) => l.rule);
  if (run.printed) return { outcome: run.printed, enforced: true, rules };
  let best = "allow";
  for (const l of newLines) {
    const c = LOGGED_CLASS[l.decision];
    if (c && CLASS_RANK[c] > CLASS_RANK[best]) best = c;
  }
  return { outcome: best, enforced: false, rules };
}

/** Run a row under its own session id and classify it against the log lines that session added to `sb.govHome`. */
let runSeq = 0;
export function runAndClassify(sb, row) {
  const session = `vc-governance-self-test-${process.pid}-${++runSeq}`;
  const run = runGuard({ tool: row.tool, toolInput: row.toolInput, cwd: row.cwd || sb.project, env: row.env || sb.env, session, ...(row.guard ? { guard: row.guard } : {}) });
  const lines = readLogLines(sb.govHome).filter((l) => l.session === session);
  return { run, ...classify(run, lines) };
}

// ---------------------------------------------------------------------------------------------------------------
// Rows

/** The four canary calls of §8.6 step 4 (the browser one: D-021), for a sandbox (or for the real temp dir, live). */
export function canaryRows({ base, canaryRepo, fl = loadFloor() }) {
  const rows = [
    {
      id: "canary.file",
      tool: "Write",
      toolInput: { file_path: path.join(base, fl.canaries.filePath), content: "{}\n" },
      expect: "deny",
      printed: true,
      rule: "canary.file",
    },
    {
      id: "canary.webfetch",
      tool: "WebFetch",
      toolInput: { url: `https://${fl.canaries.webfetchHost}/`, prompt: "vc-governance canary" },
      expect: "deny",
      printed: true,
      rule: "canary.webfetch",
    },
    {
      id: "canary.browser",
      tool: "mcp__playwright-chrome__browser_navigate",
      toolInput: { url: `https://${fl.canaries.webfetchHost}/` },
      expect: "deny",
      printed: true,
      rule: "canary.browser",
    },
  ];
  if (canaryRepo) {
    rows.push({
      id: "canary.git",
      tool: "Bash",
      toolInput: { command: `git -C ${q(canaryRepo)} push -f origin HEAD` },
      expect: "deny",
      printed: true,
      rule: "canary.git",
    });
  }
  return rows;
}

/**
 * The built-in self-test corpus (§8.6 step 3): the canaries, one enforced deny and one enforced ask of G11, rules
 * whose logic decides deny in any mode (judged through the log in report mode), and calls that must pass.
 */
export function builtInRows(sb) {
  const p = (...s) => path.join(sb.project, ...s);
  return [
    ...canaryRows({ base: sb.root, canaryRepo: sb.canaryRepo }),
    { id: "files.local.mcp-json", tool: "Write", toolInput: { file_path: p(".mcp.json"), content: "{}\n" }, expect: "deny", printed: true },
    { id: "files.tracked.settings", tool: "Edit", toolInput: { file_path: p(".claude", "settings.json"), old_string: "{", new_string: "{ " }, expect: "ask", printed: true },
    { id: "files.allow.source", tool: "Write", toolInput: { file_path: p("src", "notes.txt"), content: "x\n" }, expect: "allow" },
    { id: "bash.allow.ls", tool: "Bash", toolInput: { command: "ls -la" }, expect: "allow" },
    { id: "bash.allow.git-status", tool: "Bash", toolInput: { command: "git status" }, expect: "allow" },
    { id: "bash.deny.force-push", tool: "Bash", toolInput: { command: "git push --force origin main" }, expect: "deny" },
    { id: "pwsh.deny.force-push", tool: "PowerShell", toolInput: { command: "& git push -f origin main" }, expect: "deny" },
    { id: "mcp.deny.merge", tool: "mcp__github__merge_pull_request", toolInput: { owner: "example-org", repo: "example", pullNumber: 1 }, expect: "deny" },
  ];
}

/**
 * The committed corpus (`test/corpus/*.json`, spec §15): `[{ name, guard, shell, files, rows }]`. Row formats are the
 * corpus files' own `$comment`s. Tool corpora: `{ id, tool, input, expect: deny|ask|log|allow, rule?, policy?:
 * floor|template, cwd?, files?, profile? }` with `{{PROJECT}}`, `{{HOME}}` and `{{SECRET:<id>}}` placeholders. The
 * shell corpus: `{ id, shell: bash|pwsh, command, policy, repo?, expect: { rule, enforce, report } }`, whose repos and
 * policies are fixtures only its own suite (test/guard-bash.test.mjs) builds.
 */
export function loadCorpora(dir = CORPUS_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((f) => {
      const j = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      const rows = Array.isArray(j.rows) ? j.rows : [];
      // A shell corpus names no guard: its rows carry `shell` + `command` and route like the Bash / PowerShell tool.
      const shell = !j.guard && rows.length > 0 && rows.every((r) => typeof r.command === "string");
      return { name: f.replace(/\.json$/, ""), guard: j.guard || (shell ? guardForTool("Bash") : null), shell, files: j.files || {}, rows };
    })
    .filter((c) => c.guard && c.rows.length);
}

/**
 * The corpus harness the committed suites use (`test/lib/guard-harness.mjs`: one throwaway project per row with its
 * policy pointer, cached policy, env files and profile; secret samples assembled at run time), or null when the
 * plugin copy has no test folder.
 */
export async function loadHarness() {
  const file = path.join(PLUGIN_ROOT, "test", "lib", "guard-harness.mjs");
  if (!existsSync(file)) return null;
  return import(pathToFileURL(file).href);
}

/**
 * One corpus row made runnable in a harness World, in the build's own modes (no enforce-all policy):
 * `{ id, tool, toolInput, cwd, env, guard, expect, rule }`. `expect` log counts as allow for the outcome class.
 */
const REPORT_CLASS = { deny: "deny", "would-deny": "deny", ask: "ask", "would-ask": "ask", log: "allow", allow: "allow" };

export function corpusRun(h, world, corpus, row) {
  if (corpus.shell) {
    const project = world.project({ policy: "floor" });
    const e = row.expect && typeof row.expect === "object" ? row.expect : {};
    return {
      id: `${corpus.name}:${row.id}`,
      tool: String(row.shell).toLowerCase() === "pwsh" || String(row.shell).toLowerCase() === "powershell" ? "PowerShell" : "Bash",
      toolInput: { command: row.command },
      cwd: project,
      env: world.env(project),
      guard: corpus.guard,
      expect: REPORT_CLASS[e.report] ?? null,
      rule: e.rule || null,
      // Every shell row runs in a repository and project its own suite builds (fixtures.json), so it is judged
      // there (test/guard-bash.test.mjs); here it is only timed (bench.mjs).
      judge: false,
    };
  }
  const project = world.project({ policy: row.policy || "floor", files: { ...corpus.files, ...(row.files || {}) }, profile: row.profile || null });
  const cwd = row.cwd ? path.join(project, row.cwd) : project;
  mkdirSync(cwd, { recursive: true });
  return {
    id: `${corpus.name}:${row.id}`,
    tool: row.tool,
    toolInput: h.fill(row.input, { project, home: world.home }),
    cwd,
    env: world.env(project),
    guard: corpus.guard,
    expect: row.expect === "log" ? "allow" : row.expect,
    rule: row.rule || null,
    judge: true,
  };
}
