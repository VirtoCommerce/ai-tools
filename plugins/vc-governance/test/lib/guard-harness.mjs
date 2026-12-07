// Shared driver for the guard corpus suites (spec §15): builds a throwaway world (temp HOME, temp governance home,
// one project directory per row with its policy pointer, cached policy, env files and profile), feeds a corpus row
// to the REAL hook process on stdin, and collects what it printed and logged. Never touches ~, a real remote, a
// vc-secrets store or a real settings file. Secret samples are assembled from fragments here, at run time.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PLUGIN_ROOT, rules } from "../../hooks/lib/catalogue.mjs";
import { cacheKey, writeCache } from "../../hooks/lib/policy.mjs";

const j = (...parts) => parts.join("");

/** Secret samples by catalogue pattern id; never written to a committed file. */
export const SECRETS = {
  "github-token-classic": () => j("gh", "p_") + "A1b2C3d4".repeat(4),
  "atlassian-api-token": () => j("ATA", "TT3") + "xFfGF0" + "Ab1_".repeat(10),
};

export function loadCorpus(name) {
  return JSON.parse(readFileSync(join(PLUGIN_ROOT, "test", "corpus", `${name}.json`), "utf8"));
}

/** Replace {{SECRET:id}}, {{PROJECT}} and {{HOME}} in every string of `value`. */
export function fill(value, vars) {
  if (typeof value === "string") {
    return value
      .replace(/\{\{SECRET:([a-z0-9-]+)\}\}/g, (_, id) => {
        if (!SECRETS[id]) throw new Error(`no secret sample ${id}`);
        return SECRETS[id]();
      })
      .replace(/\{\{PROJECT\}\}/g, vars.project ?? "")
      .replace(/\{\{HOME\}\}/g, vars.home ?? "");
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vars));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars)]));
  return value;
}

/** Every rule enforced: what 0.2.0 does with a rule that met the §9 criterion. */
export function allEnforced() {
  return Object.fromEntries(rules().map((r) => [r.id, "enforce"]));
}

function basePolicy(kind) {
  if (kind === "template") return JSON.parse(readFileSync(join(PLUGIN_ROOT, "templates", "agent-governance", "policy.json"), "utf8"));
  return { schema: "virto-agent-governance/1" };
}

export class World {
  constructor() {
    this.root = mkdtempSync(join(tmpdir(), "vcg-guard-"));
    this.home = join(this.root, "home");
    this.govHome = join(this.root, "gov");
    mkdirSync(this.home, { recursive: true });
    mkdirSync(this.govHome, { recursive: true });
    this.n = 0;
  }

  cleanup() {
    rmSync(this.root, { recursive: true, force: true });
  }

  /**
   * A project directory for one run. `policy`: "floor" | "template"; `enforce`: every rule set to enforce through
   * the policy (with no policy, a floor-only policy carries the modes). `files` and `profile` are written into it.
   */
  project({ policy = "floor", enforce = false, files = {}, profile = null } = {}) {
    const dir = join(this.root, "p", String(++this.n));
    mkdirSync(dir, { recursive: true });
    if (policy !== "floor" || enforce) {
      const pol = basePolicy(policy);
      if (enforce) pol.modes = { ...(pol.modes || {}), ...allEnforced() };
      const url = `https://canary.invalid/example-org/agent-governance-${policy}${enforce ? "-enforce" : ""}`;
      mkdirSync(join(dir, ".claude"), { recursive: true });
      writeFileSync(join(dir, ".claude", "vc-governance.json"), JSON.stringify({ policy: { url, ref: "main", path: "policy.json" } }));
      writeCache(this.govHome, cacheKey(url, "main", "policy.json"), pol, { fetchedAt: new Date().toISOString(), commit: "c0ffee1", blob: "b1" });
    }
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    if (profile) writeFileSync(join(dir, "project-profile.json"), JSON.stringify(profile));
    return dir;
  }

  env(project) {
    return { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: this.home, USERPROFILE: this.home, VC_GOVERNANCE_HOME: this.govHome, CLAUDE_PROJECT_DIR: project };
  }

  /** Every decision-log line written for `session`. */
  logLines(session) {
    const out = [];
    const logs = join(this.govHome, "logs");
    if (!existsSync(logs)) return out;
    for (const d of readdirSync(logs)) {
      for (const f of readdirSync(join(logs, d))) {
        for (const line of readFileSync(join(logs, d, f), "utf8").split("\n")) {
          if (!line.trim()) continue;
          const v = JSON.parse(line);
          if (v.session === session) out.push(v);
        }
      }
    }
    return out;
  }
}

/** Run a hook with `stdin` (a string or an object); resolves { status, stdout, stderr, out } (`out` = parsed JSON). */
export function runHook(guard, stdin, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(PLUGIN_ROOT, "hooks", guard)], { env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (status) => {
      let out = null;
      if (stdout.trim()) {
        try {
          out = JSON.parse(stdout);
        } catch {
          out = undefined;
        }
      }
      resolve({ status, stdout, stderr, out });
    });
    child.stdin.end(typeof stdin === "string" ? stdin : JSON.stringify(stdin));
  });
}

/** Run `tasks` (functions returning promises) with at most `limit` in flight. */
export async function pool(tasks, limit = 8) {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

/**
 * Drive every row of a corpus through its guard in both modes. Returns one record per row and mode:
 * { row, mode: "build"|"enforce", project, input, result, lines }.
 */
export async function driveCorpus(world, corpus) {
  const tasks = [];
  for (const row of corpus.rows) {
    for (const mode of ["build", "enforce"]) {
      tasks.push(async () => {
        const project = world.project({ policy: row.policy || "floor", enforce: mode === "enforce", files: { ...(corpus.files || {}), ...(row.files || {}) }, profile: row.profile || null });
        const cwd = row.cwd ? join(project, row.cwd) : project;
        mkdirSync(cwd, { recursive: true });
        const session = `s-${row.id}-${mode}`;
        const input = { session_id: session, hook_event_name: "PreToolUse", cwd, tool_name: row.tool, tool_input: fill(row.input, { project, home: world.home }) };
        const result = await runHook(corpus.guard, input, world.env(project));
        return { row, mode, project, input, result, lines: world.logLines(session) };
      });
    }
  }
  return pool(tasks);
}

/** What a run must print: the row's decision when its rule is enforced in that mode, else nothing. */
export function expectedPrint(row, mode) {
  if (row.expect !== "deny" && row.expect !== "ask") return null;
  if (mode === "enforce") return row.expect;
  const r = rules().find((x) => x.id === row.rule);
  return r && r.mode === "enforce" ? row.expect : null;
}

/** The log decision the row's rule must have in that mode. */
export function expectedLogged(row, mode) {
  if (row.expect === "log") return "log";
  if (row.expect !== "deny" && row.expect !== "ask") return null;
  const r = rules().find((x) => x.id === row.rule);
  const enforced = mode === "enforce" || (r && r.mode === "enforce");
  return enforced ? row.expect : `would-${row.expect}`;
}
