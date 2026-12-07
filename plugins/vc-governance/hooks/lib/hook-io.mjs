/**
 * hook-io.mjs — a guard's stdin and stdout, and nothing else.
 *
 * Input: Claude Code's PreToolUse JSON on stdin (`tool_name`, `tool_input`, `cwd`, `session_id`,
 * `hook_event_name`). Output: only `deny` or `ask`, as
 *   {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"…"}}
 * A guard never prints `allow` (it would skip the person's own permission prompt) and a rule in report mode prints
 * nothing at all (G17). The process exits 0 inside the stdout write callback, so the JSON is never cut at the pipe
 * buffer (§16 L2).
 *
 * No dependencies beyond Node built-ins; importing this module has no side effects.
 */

import { readSync } from "node:fs";
import { STDIN_MAX_BYTES } from "./budgets.mjs";

/** The only decisions a guard ever prints. */
export const PRINTED_DECISIONS = Object.freeze(["deny", "ask"]);

/** The fail-closed reason (architecture §Hook I/O); `cls` is a short error class, never a value. */
export function failClosedReason(cls) {
  return `vc-governance could not check this call (${cls}) — it is blocked; ${remedyFor(cls)}`;
}

/** What the person does about a fail-closed class (each a short class, never a value). */
export function remedyFor(cls) {
  const c = String(cls);
  if (c === "stdin-too-large") return "split the call into smaller ones";
  if (c === "parse-error") return "write the command more simply (one command per call, no dynamic command names)";
  if (/^(guard-load|ERR_MODULE_NOT_FOUND|ERR_IMPORT)/i.test(c)) return "the plugin install is damaged — update or reinstall vc-governance, then run governance-check";
  return "run /vc-governance:governance-check";
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function readAllSync(fd, maxBytes) {
  const chunks = [];
  const buf = Buffer.alloc(64 * 1024);
  let total = 0;
  for (;;) {
    let n;
    try {
      n = readSync(fd, buf, 0, buf.length, null);
    } catch (e) {
      if (e && e.code === "EAGAIN") {
        sleepMs(5);
        continue;
      }
      if (e && e.code === "EOF") break; // Windows pipes end this way
      return { ok: false, error: "stdin-unreadable" };
    }
    if (n === 0) break;
    total += n;
    if (total > maxBytes) return { ok: false, error: "stdin-too-large" };
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

/**
 * Read and parse the hook input.
 * @param {{maxBytes?: number, fd?: number, text?: string}} [opts] `text` replaces stdin (tests).
 * @returns {{ok: true, input: object} | {ok: false, error: string}} `error` is a short class for failClosed().
 */
export function readInput({ maxBytes = STDIN_MAX_BYTES, fd = 0, text } = {}) {
  let raw;
  if (typeof text === "string") {
    if (Buffer.byteLength(text, "utf8") > maxBytes) return { ok: false, error: "stdin-too-large" };
    raw = text;
  } else {
    const r = readAllSync(fd, maxBytes);
    if (!r.ok) return r;
    raw = r.text;
  }
  if (!raw.trim()) return { ok: false, error: "stdin-empty" };
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid-json" };
  }
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "not-an-object" };
  return { ok: true, input };
}

/** The PreToolUse output object for a printed decision (pure). */
export function decisionOutput(decision, reason) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: String(reason ?? ""),
    },
  };
}

/**
 * Print a verdict and exit 0. `verdict.emit` of `deny` / `ask` prints the decision JSON and exits inside the
 * write callback; anything else (null, a report-mode verdict) exits 0 with no output.
 * @param {{emit: "deny"|"ask"|null, reason?: string} | null} verdict
 * @param {{stdout?: NodeJS.WritableStream, exit?: (code: number) => void}} [io] injectable for tests
 */
export function emit(verdict, { stdout = process.stdout, exit = (code) => process.exit(code) } = {}) {
  const decision = verdict && verdict.emit;
  if (!PRINTED_DECISIONS.includes(decision)) {
    exit(0);
    return;
  }
  const body = JSON.stringify(decisionOutput(decision, verdict.reason)) + "\n";
  stdout.write(body, () => exit(0));
}

/**
 * Deny because the call could not be checked (unreadable stdin, invalid JSON, an exception after a trigger
 * matched). `cls` is a short class (`invalid-json`) or an Error, whose name/code is used; never a value.
 */
export function failClosed(cls, io) {
  const c = cls instanceof Error ? cls.code || cls.name || "error" : String(cls || "error");
  emit({ emit: "deny", reason: failClosedReason(c) }, io);
}
