#!/usr/bin/env node
// Keeps the review-pr-virto skill from VirtoCommerce/ai-tools available as a personal skill: a sparse clone of just
// that folder in the plugin's data folder, pulled on every run, linked into ~/.claude/skills. The skill stays where
// its authors keep it; this only points at the source. Prints { ok, state, link, detail }.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { statePath } from "../../lib/state.mjs";

export const SOURCE = "https://github.com/VirtoCommerce/ai-tools.git";
export const SKILL_PATH = ".claude/skills/review-pr-virto";

const git = (args, cwd) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });

export function ensureReviewSkill({ env = process.env, url = SOURCE, platform = process.platform } = {}) {
  const clone = join(dirname(statePath(env)), "ai-tools");
  const target = join(clone, SKILL_PATH);
  const link = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "skills", "review-pr-virto");
  let state;
  try {
    if (existsSync(join(clone, ".git"))) {
      git(["pull", "--ff-only", "--quiet"], clone);
      state = "updated";
    } else {
      mkdirSync(dirname(clone), { recursive: true });
      git(["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse", url, clone]);
      git(["sparse-checkout", "set", SKILL_PATH], clone);
      state = "cloned";
    }
  } catch (err) {
    if (!existsSync(join(target, "SKILL.md"))) return { ok: false, state: "clone-failed", link, detail: String(err.stderr || err.message).trim() };
    state = "stale"; // offline or the pull failed: the last copy still works
  }
  if (!existsSync(join(target, "SKILL.md"))) return { ok: false, state: "no-skill", link, detail: `${SKILL_PATH} is missing in the source` };

  let current = null;
  try {
    current = lstatSync(link);
  } catch {
    // no link yet
  }
  if (!current) {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link, platform === "win32" ? "junction" : "dir");
    return { ok: true, state: `${state}, linked`, link, detail: "" };
  }
  // realpath on both sides: a Windows junction reads back with a \\?\ prefix
  if (current.isSymbolicLink() && existsSync(link) && realpathSync(link) === realpathSync(target))
    return { ok: true, state, link, detail: "" };
  // Something else already sits there (the operator's own copy or link): leave it alone.
  return { ok: true, state: "kept", link, detail: "a review-pr-virto skill the operator installed is already there; left as it is" };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const r = ensureReviewSkill();
  process.stdout.write(`${JSON.stringify(r)}\n`);
  process.exitCode = r.ok ? 0 : 1;
}
