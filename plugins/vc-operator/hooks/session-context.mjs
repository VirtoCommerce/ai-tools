// SessionStart hook: injects the operator-mode context and the environments the operator used before.
// Prints nothing (exit 0) when the context file cannot be read; a state-store failure only drops the environments list.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

try {
  const here = dirname(fileURLToPath(import.meta.url));
  let context = readFileSync(join(here, "operator-context.md"), "utf8").trimEnd();
  try {
    const { readState, statePath } = await import("../lib/state.mjs");
    const { environments } = readState(statePath());
    if (environments.length > 0) {
      context += `\n\n## Environments used before (last one first)\n\n${environments.map((e) => `- ${e}`).join("\n")}\n\nOffer these when asking which backend to use.`;
    }
  } catch {
    // remembered environments are optional
  }
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } })}\n`);
} catch {
  // nothing to inject
}
