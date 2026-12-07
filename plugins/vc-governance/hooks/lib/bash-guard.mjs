/**
 * bash-guard.mjs — the shell guard's body (spec G4), loaded by hooks/guard-bash.mjs only after its import-free fast
 * path found a trigger word. Parses the command (shell-parse.mjs), turns it into intents (normalise-shell.mjs),
 * decides (decide.mjs), logs every match (log.mjs, G16) and prints deny / ask or nothing (hook-io.mjs, G17).
 *
 * Fails closed (architecture §Hook I/O): unreadable or invalid stdin, a command line that cannot be parsed while it
 * names a trigger, or any exception on the way ⇒ deny with the fixed reason. A line with no trigger is never denied
 * here — the fast path already let it through, and run() re-checks so a caller that skips the fast path agrees.
 */
import { ruleById } from "./catalogue.mjs";
import { decide } from "./decide.mjs";
import { emit, failClosed, readInput } from "./hook-io.mjs";
import { appendDecision } from "./log.mjs";
import { loadContext } from "./context.mjs";
import { environmentTable } from "./hosts.mjs";
import { createGitReader } from "./git-read.mjs";
import { parseShell, shellKindForTool } from "./shell-parse.mjs";
import { ACTING_DIR, normaliseShell } from "./normalise-shell.mjs";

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

const RANK = { deny: 2, ask: 1 };
const policyIdentity = (c) => JSON.stringify([c.source?.kind ?? "floor", c.source?.pointerFile ?? null, c.source?.url ?? null, c.source?.ref ?? null, c.source?.path ?? null]);

/**
 * G22 (decision D-017): each command is judged by the policy of the directory it acts in. evaluate() with the hook's
 * context; then, for every other directory a command acts in (`cd <dir> &&`, `git -C <dir>`) whose pointer walk
 * reaches a different policy, the line is normalised again with that directory's context and only the intents acting
 * there are decided by it. The strictest verdict wins. `contextFor(dir)` builds a context as loadContext() does.
 * @returns {Promise<{verdict, groups: {ctx, matches}[]}>}
 */
export async function evaluateByDirectory(command, ctx, contextFor) {
  const intents = await analyse(command, ctx);
  const own = policyIdentity(ctx);
  const others = new Map();
  for (const i of intents) {
    const d = i && i[ACTING_DIR];
    if (!d || others.has(d)) continue;
    const c = contextFor(d);
    if (policyIdentity(c) !== own) others.set(d, c);
  }
  const groups = [{ ctx, matches: decide(intents.filter((i) => !others.has(i && i[ACTING_DIR])), ctx).matches }];
  for (const [d, c] of others) {
    // the line still runs in the hook cwd; only the policy (and what it derives) is that directory's
    const there = await analyse(command, { ...ctx, ...c, cwd: ctx.cwd, hostTable: undefined });
    groups.push({ ctx: c, matches: decide(there.filter((i) => i && i[ACTING_DIR] === d), c).matches });
  }
  return { verdict: mergeVerdicts(groups.map((g) => g.matches)), groups };
}

/** One verdict from several decide() match lists: the strictest effective decision wins (deny > ask). */
export function mergeVerdicts(lists) {
  const matches = lists.flat();
  let winner = null;
  for (const m of matches) if ((RANK[m.effective] ?? 0) > (RANK[winner?.effective] ?? 0)) winner = m;
  const row = winner && ruleById(winner.id);
  return { emit: winner ? (RANK[winner.effective] === 2 ? "deny" : "ask") : null, reason: row ? `${row.message} [vc-governance ${row.id}]` : "", matches };
}

/**
 * The hook: raw stdin text in, a printed decision (or nothing) out.
 * @param {{raw: string, triggerRe: RegExp, dynamicHead?: (command: string) => boolean, io?: object, opts?: object}} a
 *   dynamicHead: the fast path's test for a command name assembled at run time (guard-bash.mjs), so a line it sent
 *   here on that ground alone is read, not waved through by the trigger re-check
 */
export async function run({ raw, triggerRe, dynamicHead, io, opts = {} }) {
  const r = readInput({ text: raw });
  if (!r.ok) return failClosed(r.error, io);
  const input = r.input;
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== "string") return failClosed("no-command", io);
  if (triggerRe && !hasTrigger(command, triggerRe) && !(dynamicHead && dynamicHead(command))) return emit(null, io);
  let ctx;
  try {
    const git = createGitReader();
    ctx = loadContext(input, { git, ...opts });
    const contextFor = (dir) => ({ ...loadContext({ ...input, cwd: dir }, { git, ...opts }), toolName: input.tool_name, triggerRe });
    const { verdict, groups } = await evaluateByDirectory(command, { ...ctx, toolName: input.tool_name, triggerRe }, contextFor);
    for (const g of groups) appendDecision(g.ctx, { tool: input.tool_name, matches: g.matches, input });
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
