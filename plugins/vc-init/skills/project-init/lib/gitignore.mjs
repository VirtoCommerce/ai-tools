/**
 * skills/project-init/lib/gitignore.mjs
 *
 * The one place that decides WHAT /project-init generates must never be committed, and the one
 * function that writes it (VCST-5774 — defect D2).
 *
 * WHY IT IS A SHARED LIB AND NOT PART OF gen-mcp. The rule is "ignore the file BEFORE it exists",
 * and onboarding creates its secret-bearing files across FOUR scripts at four different steps:
 *
 *     §3a scaffold-env      → .env.<env>
 *     §3b scaffold-secrets  → .env.local          ← the densest secret file, and the one the
 *                                                    operator then hand-fills during a PAUSE
 *     §6  gen-profile       → project-profile.json
 *     §7  gen-mcp           → .mcp.json + .claude/settings.local.json
 *
 * While the block was written only by gen-mcp at §7, the guarantee held for exactly the two files
 * §7 creates. `.env.local` — which the operator is explicitly told to paste JIRA_API_TOKEN /
 * ADO_PAT / GITHUB_FIX_BUGS_TOKEN / passwords into, and which then sits there for as long as that
 * takes — was unprotected for the whole window, and stayed unprotected in every onboarding that
 * aborted before §7 (e.g. on a failed §4 live scan). Meanwhile the docblock, CHANGELOG and
 * SKILL.md all asserted the guarantee in full. That is the same false-comment shape the original
 * defect had, so the fix is to make the code match the claim rather than narrow the claim: every
 * writer calls `ensureProjectIgnores()` first, and because it is idempotent, calling it four
 * times costs one file read.
 *
 * RESIDUAL, stated rather than papered over: `.vc-fix/` is created by the SessionStart telemetry
 * hook, which can fire before any of these scripts run. Its entry is written by whichever of them
 * runs first, so a diagnostics dir can exist un-ignored until then. It holds redacted telemetry,
 * not credentials, so it is the acceptable one to leave.
 */
import { readFileSync, writeFileSync, existsSync, statSync } from "fs";
import { join, relative, isAbsolute, sep, resolve as resolvePath } from "path";

/** Everything onboarding generates that must never reach a commit. `.mcp.json` and
 *  `.claude/settings.local.json` are the credential-bearing pair; the rest is the other
 *  per-machine output. Entries are plain, project-relative gitignore patterns. */
export const SECRET_IGNORES = [
  ".mcp.json",
  ".claude/settings.local.json",
  // The vc-secrets declarations /project-init writes (write-secrets-decl.mjs). No secret VALUE is in
  // it, but it names this machine's bridge shim path and is reviewed per checkout with vc-secrets trust.
  ".claude/vc-secrets.local.json",
  ".env.local",
  ".env.*.local",
  // Every test account's login and password, every env (scripts/lib/test-accounts.mjs).
  "test-accounts.local.json",
  // Its write temp file (`.<pid>.tmp`, briefly holds every value) and its writers' lock (`.lock`).
  "test-accounts.local.json.*",
  // This checkout's default TEST_ENV (lib/test-env-selector.mjs) — a per-developer choice, not a team one.
  ".env.test-env",
  "project-profile.json",
  ".vc-fix/",
];

/** Where the Playwright MCP servers land raw captures, and every image, video, HAR and trace a run
 *  keeps under reports/. Not secret, but never committed: the tracker attachment is the durable copy
 *  of a screenshot a reader needs (vc-fix reports.md §5, VCST-6394). Scoped to reports/ so the
 *  project's own images elsewhere stay the project's business. */
export const EVIDENCE_IGNORES = [
  "test-results/",
  "reports/bugs/screenshots/_incoming/",
  "reports/**/*.png",
  "reports/**/*.jpg",
  "reports/**/*.jpeg",
  "reports/**/*.gif",
  "reports/**/*.webp",
  "reports/**/*.mp4",
  "reports/**/*.webm",
  "reports/**/*.har",
  "reports/**/*.zip",
];

/** A generated destination as a project-relative ignore entry, or null when it lands OUTSIDE the
 *  project — where no .gitignore of ours can cover it, so the caller must say so out loud rather
 *  than write a `.mcp.json` line that silently protects the wrong path. The literals used to be
 *  hardcoded while `--out`/`--settings` were free to move the files. */
export function ignoreEntryFor(projectRoot, absPath) {
  const rel = relative(projectRoot, absPath);
  // Three ways `relative()` says "not under projectRoot", and only one of them looks like it:
  //   - "" — the destination IS the root, so there is no file here to ignore;
  //   - a ".." SEGMENT — above the root. Matched as a segment, not a prefix: a real directory
  //     named "..hidden" is genuinely inside the project and must keep its entry;
  //   - an ABSOLUTE path — Windows cross-drive, where no relative path can exist at all. This one
  //     passed the old `!startsWith("..")` test, so `--settings D:\x\s.json` from a C: project
  //     wrote the credential off-project, emitted NO warning, and added a "D:/x/s.json" line that
  //     can only ever match a literal directory named "D:".
  if (!rel || isAbsolute(rel)) return null;
  const parts = rel.split(sep);
  return parts.includes("..") ? null : parts.join("/");
}

/**
 * Remove ONE block this plugin appended, found by its exact title line (`# === <title> ===`): the
 * title, its `#` notes and its entries up to the next blank line. Nothing else in the file is touched.
 * Returns the entries removed ([] when the block is absent).
 */
export function removeGitignoreBlock(root, title) {
  const path = join(root, ".gitignore");
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf-8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n"; // the file's own line endings are kept
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === `# === ${title} ===`);
  if (at < 0) return [];
  let end = at + 1;
  while (end < lines.length && lines[end].trim() !== "") end++;
  const removed = lines.slice(at + 1, end).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const start = at > 0 && lines[at - 1].trim() === "" ? at - 1 : at;
  lines.splice(start, end - start);
  writeFileSync(path, lines.join(eol));
  return removed;
}

/**
 * The line /loadtest-init writes into the checkout's `info/exclude` when the folder becomes a clone of the harness
 * (vc-loadtest imports it from here). Only the lines AFTER it count as present for ensureGitignoreEntries: a line an
 * operator put in their own exclude never stands in for the shared, tracked .gitignore.
 */
export const LOADTEST_EXCLUDE_MARKER = "# vc-loadtest (local, untracked)";

/**
 * The checkout's `info/exclude`, or null: `.git/info/exclude` in a plain checkout; in a worktree or a submodule `.git`
 * is a file naming the git dir (`gitdir: …`), and a worktree's git dir names the shared one in `commondir`, which is
 * where git reads `info/exclude`. Never throws.
 */
function gitExcludePath(root) {
  try {
    const dotGit = join(root, ".git");
    if (!existsSync(dotGit)) return null;
    if (statSync(dotGit).isDirectory()) return join(dotGit, "info", "exclude");
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf-8"));
    if (!m) return null;
    const gitDir = resolvePath(root, m[1].trim());
    const commonFile = join(gitDir, "commondir");
    const common = existsSync(commonFile) ? resolvePath(gitDir, readFileSync(commonFile, "utf-8").trim()) : gitDir;
    return join(common, "info", "exclude");
  } catch {
    return null;
  }
}

/**
 * Where ensureGitignoreEntries puts a missing entry for this root, for the log line that reports it:
 * `.git/info/exclude` in a vc-loadtest clone (the marker is there), `.gitignore` everywhere else. Never throws.
 */
export function ignoreFile(root) {
  try {
    const exclude = gitExcludePath(root);
    const text = exclude && existsSync(exclude) ? readFileSync(exclude, "utf-8") : "";
    return text.split(/\r?\n/).some((l) => l.trim() === LOADTEST_EXCLUDE_MARKER) ? ".git/info/exclude" : ".gitignore";
  } catch {
    return ".gitignore";
  }
}

/**
 * Append the ignore entries a destination implies, if missing. Idempotent, and it only ever
 * APPENDS a marked block — an existing .gitignore is never rewritten or reordered, and a project
 * with no .gitignore at all gets one. `title`/`notes` label the block so separate calls (secrets,
 * evidence) stay legible instead of merging into one unexplained list.
 *
 * An entry listed in the checkout's `.git/info/exclude` BELOW the vc-loadtest marker (LOADTEST_EXCLUDE_MARKER) counts
 * as present: a folder that became a clone of the harness (/loadtest-init) keeps these lines there, untracked, and
 * appending them to that repository's tracked `.gitignore` would leave its tree dirty on every re-run — so in such a
 * clone a still-missing entry is appended below the marker as well, never to `.gitignore`. Any other
 * exclude line is the operator's own and does not count — a teammate without it would commit the file.
 */
export function ensureGitignoreEntries(root, entries, opts = {}) {
  const {
    title = "vc-init (/project-init) — browser evidence landing zone",
    notes = [
      "The Playwright MCP servers write raw captures here; /qa-bug moves the ones it keeps",
      "into reports/bugs/screenshots/<bug-slug>/. No screenshot, video or HAR is committed:",
      "the tracker attachment is the durable copy.",
    ],
  } = opts;
  const path = join(root, ".gitignore");
  const existing = existsSync(path) ? readFileSync(path, "utf-8") : "";
  const exclude = gitExcludePath(root);
  const excludeText = exclude && existsSync(exclude) ? readFileSync(exclude, "utf-8") : "";
  const at = excludeText.split(/\r?\n/).findIndex((l) => l.trim() === LOADTEST_EXCLUDE_MARKER);
  const excluded = at < 0 ? "" : excludeText.split(/\r?\n/).slice(at + 1).join("\n");
  const lines = new Set(`${existing}\n${excluded}`.split(/\r?\n/).map((l) => l.trim()));
  const missing = entries.filter((e) => !lines.has(e));
  if (!missing.length) return [];
  // A vc-loadtest clone: what is still missing goes below the marker too, never into the harness's tracked .gitignore.
  if (at >= 0) {
    writeFileSync(exclude, `${excludeText}${excludeText.endsWith("\n") ? "" : "\n"}${missing.map((e) => `${e}\n`).join("")}`);
    return missing;
  }
  const block = [
    existing && !existing.endsWith("\n") ? "\n" : "",
    `\n# === ${title} ===\n`,
    ...notes.map((n) => `# ${n}\n`),
    missing.map((e) => `${e}\n`).join(""),
  ].join("");
  writeFileSync(path, existing + block);
  return missing;
}

/**
 * Only the `.env.test-env` entry, for default-env.mjs: it runs on every `--check`, where re-adding the whole
 * SECRET_IGNORES list would bring back entries a team removed on purpose. Same never-throw contract.
 */
export function ensureSelectorIgnore(projectRoot) {
  try {
    return ensureGitignoreEntries(projectRoot, [".env.test-env"], {
      title: "vc-init (/project-init) — default env selector",
      notes: ["This checkout's default TEST_ENV (.env.test-env), written by /project-init. Never commit."],
    });
  } catch (e) {
    console.warn(`[project-init] ⚠ could not update ${join(projectRoot, ".gitignore")} (${e.message}) — add .env.test-env by hand.`);
    return [];
  }
}

/**
 * The call every /project-init writer makes BEFORE creating its file. Extra entries (a relocated
 * `--out`/`--settings` destination) are merged into the same block. Returns what was added, so a
 * caller can log it; returns [] when everything was already covered. Never throws on a read-only
 * .gitignore — a failure to protect must not abort onboarding silently, so it is reported.
 */
export function ensureProjectIgnores(projectRoot, extraEntries = []) {
  try {
    return ensureGitignoreEntries(projectRoot, [...new Set([...extraEntries.filter(Boolean), ...SECRET_IGNORES])], {
      title: "vc-init (/project-init) — generated local config, never commit",
      notes: [
        "Per-machine onboarding output: the profile, env files (.env.local holds test-user passwords),",
        "the MCP config and the vc-secrets declarations. Tokens live in vc-secrets, not here. Never commit.",
      ],
    });
  } catch (e) {
    console.warn(`[project-init] ⚠ could not update ${join(projectRoot, ".gitignore")} (${e.message}) — add ${SECRET_IGNORES.join(", ")} by hand before committing anything.`);
    return [];
  }
}
