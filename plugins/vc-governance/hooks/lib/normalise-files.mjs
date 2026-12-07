/**
 * normalise-files.mjs — Edit / MultiEdit / Write / NotebookEdit → intents (MultiEdit: `file_path` + `edits[]`) (spec G11, §8.6 file canary).
 *
 *   normaliseFiles(toolName, toolInput, ctx) → intents[]
 *
 * One `file.write { tool, path, pathClass, via: "tool" }` per call, `path` shown with the home as `~` (G16: a
 * structural field, never the file's content). The canary (`floor.json canaries.filePath`) comes FIRST, so the
 * deny reason names the canary rule and governance-check can tell its own guard from a harness rule.
 * The path shapes are the effective policy's `paths` (the floor's, copied by policy.mjs), falling back to the
 * floor itself. A call with no path string throws: the guard fails closed (architecture §Hook I/O).
 */
import { floor } from "./catalogue.mjs";
import { classifyPath, isCanaryPath } from "./paths.mjs";

/** The path field each file tool carries. */
const PATH_FIELDS = ["file_path", "notebook_path", "path"];

export function pathOf(toolInput) {
  for (const k of PATH_FIELDS) if (toolInput && typeof toolInput[k] === "string" && toolInput[k].trim()) return toolInput[k];
  return null;
}

export function normaliseFiles(toolName, toolInput, ctx = {}) {
  const p = pathOf(toolInput);
  if (!p) throw Object.assign(new Error("no path in the file tool input"), { code: "no-path" });
  const fl = floor();
  const shapes = (ctx.policy && ctx.policy.paths) || fl.paths;
  const opts = { cwd: ctx.cwd, home: ctx.home, govHome: ctx.govHome, paths: shapes };
  if (ctx.realpath !== undefined) opts.realpath = ctx.realpath;
  const c = classifyPath(p, opts);
  const intents = [];
  if (isCanaryPath(p, fl.canaries && fl.canaries.filePath, { cwd: ctx.cwd, home: ctx.home })) intents.push({ type: "canary", target: "file" });
  intents.push({ type: "file.write", tool: toolName, path: c.display, pathClass: c.pathClass, via: "tool" });
  return intents;
}
