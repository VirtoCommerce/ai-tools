/**
 * log.mjs — the decision log (spec G16). Never throws: a logging failure must not change a decision.
 *
 * Every deny, ask, log, would-deny and would-ask goes to
 *   <home>/logs/<project-id>/decisions-<YYYY-MM>.jsonl
 * where <home> is VC_GOVERNANCE_HOME or ~/.vc-governance (never a working tree). <project-id> is the first 16 hex
 * of sha256 of the repository's absolute common git dir (all worktrees share a log), else of the project dir.
 * A line holds the time, session, tool, rule, decision, mode, the policy in force and the STRUCTURAL intent only;
 * the raw arguments appear only as a salted hash. A file stops at 10 MB with one `log-full` line; files older than
 * 90 days are deleted by pruneLogs(), which inject-rules calls at SessionStart.
 */

import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { HASH_HEX_CHARS, LOG_FILE_MAX_BYTES, LOG_RETENTION_DAYS } from "./budgets.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const LOG_FILE = /^decisions-\d{4}-\d{2}\.jsonl$/;

/** ~/.vc-governance, or VC_GOVERNANCE_HOME (tests). */
export function governanceHome(env = process.env) {
  return env.VC_GOVERNANCE_HOME ? resolve(env.VC_GOVERNANCE_HOME) : join(homedir(), ".vc-governance");
}

function hex16(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, HASH_HEX_CHARS);
}

/** ctx.now may be a Date, epoch ms or a function returning either (the clock is stubbable). */
export function nowDate(ctx = {}) {
  const n = typeof ctx.now === "function" ? ctx.now() : ctx.now;
  if (n instanceof Date) return n;
  if (typeof n === "number") return new Date(n);
  return new Date();
}

function commonGitDir(ctx) {
  const g = ctx.git;
  if (g) {
    const v = typeof g.commonDir === "function" ? g.commonDir(ctx.cwd) : g.commonDir;
    if (typeof v === "string" && v) return resolve(ctx.cwd || process.cwd(), v);
    if (v === null) return null; // the stub says: not a git checkout
  }
  const r = spawnSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: ctx.cwd || process.cwd(),
    encoding: "utf8",
    timeout: 1000,
    windowsHide: true,
  });
  if (r.status === 0 && r.stdout.trim()) return resolve(ctx.cwd || process.cwd(), r.stdout.trim());
  return null;
}

/** The 16-hex project id (G16). `ctx.projectId` short-circuits (tests, a caller that already knows it). */
export function projectId(ctx = {}, env = process.env) {
  if (ctx.projectId) return ctx.projectId;
  const dir = commonGitDir(ctx) || ctx.projectDir || env.CLAUDE_PROJECT_DIR || ctx.cwd || process.cwd();
  return hex16(resolve(dir));
}

/** The salt, created once (0600) under the governance home. */
export function salt(home = governanceHome()) {
  const p = join(home, "salt");
  try {
    return readFileSync(p, "utf8").trim();
  } catch {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const value = randomBytes(32).toString("hex");
    try {
      writeFileSync(p, value + "\n", { flag: "wx", mode: 0o600 });
      return value;
    } catch {
      return readFileSync(p, "utf8").trim(); // another session created it first
    }
  }
}

/** First 16 hex of sha256(salt + JSON(tool_input)). */
export function argsHash(toolInput, saltValue) {
  return hex16(saltValue + JSON.stringify(toolInput ?? null));
}

/** The log file path for a project and a moment. */
export function logPath(home, pid, date) {
  const ym = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  return join(home, "logs", pid, `decisions-${ym}.jsonl`);
}

function tailHas(path, size, needle) {
  const n = Math.min(size, 512);
  const buf = Buffer.alloc(n);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, n, size - n);
  } finally {
    closeSync(fd);
  }
  return buf.toString("utf8").includes(needle);
}

/**
 * Append one line per match. Returns `{ok, path?, lines?, error?}`; never throws.
 * @param {{policySource?: {source: string, commit: string}|null, session?: string, now?: any, cwd?: string,
 *   projectDir?: string, projectId?: string, git?: object, env?: object}} ctx
 * @param {{tool: string, matches: object[], intent?: object, input?: object, session?: string}} entry
 *   `input` is the hook's stdin object; only its tool_input is hashed and its session_id read.
 */
export function appendDecision(ctx = {}, { tool, matches, intent, input, session } = {}) {
  try {
    if (!Array.isArray(matches) || matches.length === 0) return { ok: true, lines: 0 };
    const env = ctx.env || process.env;
    const home = governanceHome(env);
    const pid = projectId(ctx, env);
    const date = nowDate(ctx);
    const path = logPath(home, pid, date);
    mkdirSync(join(home, "logs", pid), { recursive: true, mode: 0o700 });
    let size = 0;
    try {
      size = statSync(path).size;
    } catch {
      /* new file */
    }
    const t = date.toISOString();
    if (size >= LOG_FILE_MAX_BYTES) {
      if (!tailHas(path, size, '"log-full"')) appendFileSync(path, JSON.stringify({ t, event: "log-full" }) + "\n", { mode: 0o600 });
      return { ok: true, path, lines: 0, full: true };
    }
    const hash = argsHash(input && Object.prototype.hasOwnProperty.call(input, "tool_input") ? input.tool_input : input, salt(home));
    const sess = session ?? ctx.session ?? (input && input.session_id) ?? null;
    const policy = ctx.policySource && typeof ctx.policySource === "object"
      ? { source: ctx.policySource.source ?? null, commit: ctx.policySource.commit ?? null }
      : null;
    const lines = matches.map((m) =>
      JSON.stringify({
        t,
        session: sess,
        tool: tool ?? (input && input.tool_name) ?? null,
        rule: m.id,
        decision: m.effective,
        mode: m.mode,
        modeSource: m.modeSource ?? "build",
        policy,
        intent: m.intent ?? intent ?? null,
        argsHash: hash,
      }),
    );
    appendFileSync(path, lines.join("\n") + "\n", { mode: 0o600 });
    return { ok: true, path, lines: lines.length };
  } catch (e) {
    return { ok: false, error: (e && (e.code || e.name)) || "error" };
  }
}

/** The event shapes appendEvent() accepts, each with its only structural fields (G16: never free text). */
export const EVENT_FIELDS = Object.freeze({
  /** SessionStart: the person's override in force (G17 "it is logged") — catalogue rule ids and counts only. */
  override: Object.freeze(["rules", "ignored", "unknown"]),
});

/**
 * Append one non-decision event line `{t, session, event, policy, ...fields}`. Only the fields EVENT_FIELDS names
 * for the event are kept; `rules` must be an array of rule ids (strings without whitespace). Never throws.
 * @param {object} ctx as appendDecision (env, now, cwd, projectDir, projectId, git, policySource, session)
 * @param {{event: string} & object} entry
 */
export function appendEvent(ctx = {}, entry = {}) {
  try {
    const fields = EVENT_FIELDS[entry.event];
    if (!fields) return { ok: false, error: "unknown-event" };
    const env = ctx.env || process.env;
    const home = governanceHome(env);
    const pid = projectId(ctx, env);
    const date = nowDate(ctx);
    const path = logPath(home, pid, date);
    mkdirSync(join(home, "logs", pid), { recursive: true, mode: 0o700 });
    let size = 0;
    try {
      size = statSync(path).size;
    } catch {
      /* new file */
    }
    if (size >= LOG_FILE_MAX_BYTES) return { ok: true, path, lines: 0, full: true };
    const line = { t: date.toISOString(), session: ctx.session ?? null, event: entry.event };
    line.policy = ctx.policySource && typeof ctx.policySource === "object"
      ? { source: ctx.policySource.source ?? null, commit: ctx.policySource.commit ?? null }
      : null;
    for (const f of fields) {
      const v = entry[f];
      if (f === "rules") line.rules = Array.isArray(v) ? v.filter((id) => typeof id === "string" && /^\S{1,100}$/.test(id)) : [];
      else if (typeof v === "number" && Number.isFinite(v)) line[f] = v;
    }
    appendFileSync(path, JSON.stringify(line) + "\n", { mode: 0o600 });
    return { ok: true, path, lines: 1 };
  } catch (e) {
    return { ok: false, error: (e && (e.code || e.name)) || "error" };
  }
}

/**
 * Delete decision logs older than the retention, and empty project folders. Never throws.
 * @returns {{ok: boolean, removed: number}}
 */
export function pruneLogs({ home = governanceHome(), now = new Date(), retentionDays = LOG_RETENTION_DAYS } = {}) {
  let removed = 0;
  try {
    const cutoff = (now instanceof Date ? now.getTime() : Number(now)) - retentionDays * DAY_MS;
    const logs = join(home, "logs");
    let projects = [];
    try {
      projects = readdirSync(logs, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      return { ok: true, removed };
    }
    for (const d of projects) {
      const dir = join(logs, d.name);
      let left = 0;
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        try {
          if (LOG_FILE.test(f) && statSync(p).mtimeMs < cutoff) {
            unlinkSync(p);
            removed++;
          } else left++;
        } catch {
          left++;
        }
      }
      if (left === 0) {
        try {
          rmdirSync(dir);
        } catch {
          /* raced with a writer */
        }
      }
    }
    return { ok: true, removed };
  } catch {
    return { ok: false, removed };
  }
}
