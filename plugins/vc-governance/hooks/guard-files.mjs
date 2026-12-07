#!/usr/bin/env node
/**
 * guard-files.mjs — PreToolUse guard for Edit | MultiEdit | Write | NotebookEdit (spec G11).
 *
 * Local agent configuration (settings.local.json, .mcp.json, the plugin cache, ~/.vc-governance, …) → deny; tracked
 * agent configuration (.claude/settings.json, hooks, the policy pointer, lane configs) → ask. Both rows enforce in
 * every build, the pilot's included (G17). Prints only deny or ask, exits 0 inside the write callback; fails closed
 * on unreadable input or any error once the tool is one of ours (architecture §Hook I/O).
 */
import { emit, failClosed, readInput } from "./lib/hook-io.mjs";

async function main() {
  const r = readInput();
  if (!r.ok) return failClosed(r.error);
  const input = r.input;
  let verdict;
  try {
    const [{ families }, { loadContext }, { normaliseFiles }, { decide }, { appendDecision }] = await Promise.all([
      import("./lib/catalogue.mjs"),
      import("./lib/context.mjs"),
      import("./lib/normalise-files.mjs"),
      import("./lib/decide.mjs"),
      import("./lib/log.mjs"),
    ]);
    const tool = input.tool_name;
    if (!families().files.tools.includes(tool)) return emit(null); // not ours: no trigger
    const ctx = loadContext(input);
    const intents = normaliseFiles(tool, input.tool_input || {}, ctx);
    verdict = decide(intents, ctx);
    appendDecision(ctx, { tool, matches: verdict.matches, input });
  } catch (e) {
    return failClosed(e);
  }
  emit(verdict);
}

main().catch((e) => failClosed(e));
