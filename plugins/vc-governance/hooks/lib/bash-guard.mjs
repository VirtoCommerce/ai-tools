/**
 * bash-guard.mjs — the shell guard's body (spec G4), loaded by hooks/guard-bash.mjs only after its import-free fast
 * path found a trigger word. Parses the command (shell-parse.mjs), turns it into intents (normalise-shell.mjs),
 * decides (decide.mjs), logs every match (log.mjs, G16) and prints deny / ask or nothing (hook-io.mjs, G17).
 *
 * Fails closed (architecture §Hook I/O): unreadable or invalid stdin, a command line that cannot be parsed while it
 * names a trigger, or any exception on the way ⇒ deny with the fixed reason. A line with no trigger is never denied
 * here — the fast path already let it through, and run() re-checks so a caller that skips the fast path agrees.
 */
import { decide } from "./decide.mjs";
import { emit, failClosed, readInput } from "./hook-io.mjs";
import { appendDecision } from "./log.mjs";
import { loadContext } from "./context.mjs";
import { environmentTable } from "./hosts.mjs";
import { createGitReader } from "./git-read.mjs";
import { parseShell, shellKindForTool } from "./shell-parse.mjs";
import { normaliseShell } from "./normalise-shell.mjs";

/** A parse failure while a trigger is present: the guard cannot check the call. */
export class Unparseable extends Error {
  constructor(msg) {
    super(msg);
    this.name = "Unparseable";
    this.code = "parse-error";
  }
}

/**
 * Parse + normalise one command line. Library entry for tests and the replay; no I/O beyond ctx's readers.
 * @param {string} command
 * @param {object} ctx loadContext() output plus hostTable, toolName, triggerRe (each injectable)
 * @returns {Promise<object[]>} intents
 */
export async function analyse(command, ctx) {
  const shell = ctx.shell || shellKindForTool(ctx.toolName);
  const parsed = parseShell(command, { shell });
  if (parsed.errors.length) throw new Unparseable(parsed.errors[0]);
  const hostTable = ctx.hostTable || environmentTable({ policy: ctx.policy, projectDir: ctx.projectDir });
  return normaliseShell(parsed, { ...ctx, hostTable });
}

/** analyse() + decide(): `{intents, verdict}`. */
export async function evaluate(command, ctx) {
  const intents = await analyse(command, ctx);
  return { intents, verdict: decide(intents, ctx) };
}

/**
 * The hook: raw stdin text in, a printed decision (or nothing) out.
 * @param {{raw: string, triggerRe: RegExp, io?: object, opts?: object}} a
 */
export async function run({ raw, triggerRe, io, opts = {} }) {
  const r = readInput({ text: raw });
  if (!r.ok) return failClosed(r.error, io);
  const input = r.input;
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== "string") return failClosed("no-command", io);
  if (triggerRe && !hasTrigger(command, triggerRe)) return emit(null, io);
  let ctx;
  try {
    ctx = loadContext(input, { git: createGitReader(), ...opts });
    const { verdict } = await evaluate(command, { ...ctx, toolName: input.tool_name, triggerRe });
    appendDecision(ctx, { tool: input.tool_name, matches: verdict.matches, input });
    return emit(verdict, io);
  } catch (e) {
    return failClosed(e, io);
  }
}

/** True when the raw line or its stripped form names a trigger (the same test as guard-bash.mjs's fast path). */
export function hasTrigger(command, triggerRe) {
  return triggerRe.test(command) || triggerRe.test(stripForTrigger(command));
}

/** The text the trigger test reads: quotes and escape characters removed, so `g\it` and `"g"it` still say git. */
export function stripForTrigger(command) {
  return String(command).replace(/[\\`^'"]/g, "");
}
