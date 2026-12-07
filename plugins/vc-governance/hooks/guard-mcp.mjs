#!/usr/bin/env node
/**
 * guard-mcp.mjs — PreToolUse guard for the code-host, tracker, kb and browser MCP tools (by tool name on any server)
 * and the built-in WebFetch (spec G8, G9, G10, G12, G21, §8.3, §8.6 WebFetch canary).
 *
 * Prints only deny or ask and exits 0 inside the write callback (G17, §16 L2); a rule in report prints nothing.
 * Fails closed: unreadable or invalid stdin, or any error once the tool is one of ours, denies with the guard's
 * own reason (architecture §Hook I/O). A tool no family lists is not ours: exit 0 with no output.
 * A host-governed project (G14) changes nothing here: the guards only deny or ask, so they cannot weaken a host rule.
 */
import { emit, failClosed, readInput } from "./lib/hook-io.mjs";

async function main() {
  const r = readInput();
  if (!r.ok) return failClosed(r.error);
  const input = r.input;
  let verdict;
  try {
    const [{ familyForTool }, { loadContext }, { normaliseMcp }, { decide }, { appendDecision }, { describeHits }] = await Promise.all([
      import("./lib/catalogue.mjs"),
      import("./lib/context.mjs"),
      import("./lib/normalise-mcp.mjs"),
      import("./lib/decide.mjs"),
      import("./lib/log.mjs"),
      import("./lib/secrets.mjs"),
    ]);
    const tool = input.tool_name;
    if (typeof tool !== "string" || !familyForTool(tool)) return emit(null); // not ours: no trigger
    const ctx = loadContext(input);
    const { intents, hits } = normaliseMcp(tool, input.tool_input, ctx);
    verdict = decide(intents, ctx);
    // G21: a secret deny names the kind and the location, never the value.
    if (verdict.emit === "deny" && hits.length && /\[vc-governance publish\.secret\]$/.test(verdict.reason)) {
      verdict = { ...verdict, reason: `${verdict.reason} Found: ${describeHits(hits)}.` };
    }
    appendDecision(ctx, { tool, matches: verdict.matches, input });
  } catch (e) {
    return failClosed(e);
  }
  emit(verdict);
}

main().catch((e) => failClosed(e));
