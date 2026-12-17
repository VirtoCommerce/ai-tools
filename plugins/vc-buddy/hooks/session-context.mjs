// SessionStart hook: injects the operator-mode context. Prints nothing (exit 0) when the context file cannot be read.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

try {
  const here = dirname(fileURLToPath(import.meta.url));
  const context = readFileSync(join(here, "operator-context.md"), "utf8").trimEnd();
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } })}\n`);
} catch {
  // nothing to inject
}
