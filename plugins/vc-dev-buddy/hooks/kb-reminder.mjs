#!/usr/bin/env node
// PostToolUse hook: while code in a task worktree is being changed and the task notes have no `KB:` line, reminds the
// session to look up the observed behaviour first (skills/task/knowledge.md). Silent otherwise; never blocks.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function reminder(input, readNotes = (p) => readFileSync(p, "utf8")) {
  const path = String(input?.tool_input?.file_path ?? input?.tool_input?.notebook_path ?? "").replace(/\\/g, "/");
  const m = path.match(/^(.*\/\.claude\/worktrees\/[^/]+)\/(.+)$/);
  if (!m || m[2].startsWith(".claude/")) return null;
  let notes = "";
  try {
    notes = readNotes(`${m[1]}/.claude/tmp/task-notes.md`);
  } catch {
    // no notes yet: not a flow task, or one that has not started writing them
    return null;
  }
  if (/^\s*(?:[-*]\s*)?\**KB:/im.test(notes)) return null;
  return (
    "vc-dev-buddy: this task's notes have no `KB:` line yet. Before changing more code, look up the observed behaviour " +
    `of the pages and operations this change touches (node "${root.replace(/\\/g, "/")}/bin/kb.mjs" ask "<route or operation> <words>") ` +
    "and write the `KB:` line into the task notes, as the task skill's knowledge.md says."
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const text = reminder(JSON.parse(readFileSync(0, "utf8")));
    if (text) process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text } })}\n`);
  } catch {
    // never get in the way of the edit
  }
}
