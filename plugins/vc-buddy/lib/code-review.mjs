// Where the vc-frontend plugin's code-review skill is: next to this plugin in a checkout of ai-tools, or in
// Claude Code's plugin cache, <marketplace>/<plugin>/<version>/. The guard lets its script run.
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const SKILL = join("skills", "code-review");
const number = (version) => version.split(".").map((part) => Number.parseInt(part, 10) || 0);
const newestFirst = (a, b) => {
  const [x, y] = [number(a), number(b)];
  return y[0] - x[0] || (y[1] ?? 0) - (x[1] ?? 0) || (y[2] ?? 0) - (x[2] ?? 0);
};

// pluginRoot: this plugin's folder. Returns the skill's folder, or null.
export function codeReviewDir(pluginRoot) {
  const found = (dir) => existsSync(join(dir, "classify.mjs"));
  const sibling = join(dirname(pluginRoot), "vc-frontend", SKILL);
  if (found(sibling)) return sibling;
  const versions = join(dirname(dirname(pluginRoot)), "vc-frontend");
  if (!existsSync(versions)) return null;
  return readdirSync(versions).sort(newestFirst).map((version) => join(versions, version, SKILL)).find(found) ?? null;
}

export function reviewScript(pluginRoot) {
  const dir = pluginRoot && codeReviewDir(pluginRoot);
  return dir ? join(dir, "classify.mjs") : null;
}
