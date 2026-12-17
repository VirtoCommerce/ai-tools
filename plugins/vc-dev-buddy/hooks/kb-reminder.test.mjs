import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reminder } from "./kb-reminder.mjs";

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "kb-reminder.mjs");
const WT = "/r/vc-frontend/.claude/worktrees/VCST-1";
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path } });
const notes = (text) => () => text;
const missing = () => {
  throw new Error("ENOENT");
};

test("reminds on a code edit in a task worktree whose notes lack the KB line", () => {
  assert.match(reminder(edit(`${WT}/client-app/pages/cart.vue`), notes("ticket: VCST-1\n")), /no `KB:` line/);
});

test("silent once the notes have the line, in any common shape", () => {
  for (const line of ["KB: nothing recorded", "- KB: KB-1234ABCD", "* **KB:** not read (offline)"])
    assert.equal(reminder(edit(`${WT}/client-app/a.vue`), notes(`ticket\n${line}\n`)), null);
});

test("silent outside task worktrees, for the notes themselves, and before notes exist", () => {
  assert.equal(reminder(edit("/r/vc-frontend/client-app/a.vue"), notes("")), null);
  assert.equal(reminder(edit(`${WT}/.claude/tmp/task-notes.md`), notes("")), null);
  assert.equal(reminder(edit(`${WT}/client-app/a.vue`), missing), null);
  assert.equal(reminder({ tool_name: "Edit" }, notes("")), null);
});

test("as a hook: prints PostToolUse context, or nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-dev-buddy-kbr-"));
  try {
    const wt = join(dir, ".claude", "worktrees", "VCST-2");
    mkdirSync(join(wt, ".claude", "tmp"), { recursive: true });
    writeFileSync(join(wt, ".claude", "tmp", "task-notes.md"), "ticket: VCST-2\n");
    const run = (input) => spawnSync(process.execPath, [HOOK], { input, encoding: "utf8" });
    const out = run(JSON.stringify(edit(join(wt, "client-app", "x.vue"))));
    assert.equal(out.status, 0);
    assert.equal(JSON.parse(out.stdout).hookSpecificOutput.hookEventName, "PostToolUse");
    writeFileSync(join(wt, ".claude", "tmp", "task-notes.md"), "KB: nothing recorded\n");
    assert.equal(run(JSON.stringify(edit(join(wt, "client-app", "x.vue")))).stdout, "");
    const bad = run("not json");
    assert.equal(bad.status, 0);
    assert.equal(bad.stdout, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
