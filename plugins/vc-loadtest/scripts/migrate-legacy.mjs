#!/usr/bin/env node
// scripts/migrate-legacy.mjs — the one-off migration of the ES history into the `legacy-*` lines (spec §7.1, §7.6).
//
//   node "$pluginRoot/scripts/migrate-legacy.mjs" [--run-id <id>] [--dry-run]     dispatch the export, wait, download, lay out
//   node "$pluginRoot/scripts/migrate-legacy.mjs" --from <export dir> [--dry-run]   an export already on disk (offline)
//   node "$pluginRoot/scripts/migrate-legacy.mjs" --from-history-branch [--dry-run]  move the old `loadtest-history`
//        branch (lines/<line>/<runId>/*.json) into reports/legacy/<runId>/ — read through git-gh fetch + git show
//
// Run from the harness clone. The ES credentials exist only in the harness's GitHub secrets, so the export is the
// harness's pinned es-export workflow, dispatched through `node "$VC_RUN" loadtest-dispatch export-es --run-id <id>`;
// the run is found by its run-name `es-export <id>` (gh workflow run returns no id), watched with `gh run view` and its
// artifact `es-export-<id>` downloaded into test-results/ — all through the bridge. lib/legacy.mjs lays the export
// out into K6_Platform/load-tests/reports/legacy/<run>/ (signatures computed from the error documents, raw texts never
// kept). No git at all (D-026): the files wait in the working tree for a person's PR to main; refused on a sprint
// branch, which may write only its own reports/<NN-NN>/. --dry-run prints what would be written and writes nothing.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readLoadtestProfile, vcRun, vcRunJson } from "./lib/core.mjs";
import { History, LEGACY_DIR } from "./lib/history.mjs";
import { layoutLegacy, readExport } from "./lib/legacy.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** owner/name of the harness: the profile's loadtest.repo, else the clone's origin on github.com. */
function harnessRepo(root) {
  let fromProfile = null;
  try {
    fromProfile = readLoadtestProfile(root).loadtest.repo || null;
  } catch {
    fromProfile = null;
  }
  if (fromProfile) return fromProfile;
  const r = spawnSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" });
  const m = /github\.com[/:]([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\s*$/.exec(r.stdout || "");
  if (!m) throw new Stop("cannot tell the harness repository — no loadtest.repo in the profile and no github.com origin in this clone", 2);
  return m[1];
}

function ghJson(args) {
  const r = vcRun(["gh", ...args]);
  if (r.code !== 0) throw new Stop(`gh ${args.slice(0, 2).join(" ")} failed: ${r.stderr.trim().split("\n").pop()}`);
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Stop(`gh ${args.slice(0, 2).join(" ")} printed no JSON`);
  }
}

async function exportFromEs(root, exportId) {
  const repo = harnessRepo(root);
  vcRunJson(["loadtest-dispatch", "export-es", "--run-id", exportId]);
  const title = `es-export ${exportId}`;
  let run = null;
  for (let i = 0; i < 20 && !run; i++) {
    await sleep(15000);
    run = ghJson(["run", "list", "-R", repo, "--event", "workflow_dispatch", "--limit", "30", "--json", "databaseId,displayTitle,status,conclusion"]).find((x) => x.displayTitle === title) || null;
  }
  if (!run) throw new Stop(`the export run "${title}" did not appear in ${repo} within 5 minutes — look in GitHub Actions`);
  const deadline = Date.now() + 60 * 60 * 1000;
  while (run.status !== "completed") {
    if (Date.now() > deadline) throw new Stop(`the export run ${run.databaseId} is still ${run.status} after an hour — re-run this with --from once it finishes`);
    await sleep(30000);
    run = { ...run, ...ghJson(["run", "view", String(run.databaseId), "-R", repo, "--json", "status,conclusion"]) };
  }
  if (run.conclusion !== "success") throw new Stop(`the export run ${run.databaseId} ended ${run.conclusion} — read its log in GitHub Actions`);
  const dir = join(harness.runs(root), `es-export-${exportId}`);
  const dl = vcRun(["gh", "run", "download", String(run.databaseId), "-R", repo, "--name", `es-export-${exportId}`, "--dir", dir]);
  if (dl.code !== 0) throw new Stop(`gh run download failed: ${dl.stderr.trim().split("\n").pop()}`);
  return { dir, githubRunId: run.databaseId };
}

export const OLD_HISTORY_BRANCH = "loadtest-history";

/**
 * The old history branch's run folders → reports/legacy/<runId>/ (D-026). `git` runs in the harness clone; the branch
 * was fetched to refs/remotes/origin/loadtest-history. Pure apart from the files it writes; returns what it moved.
 */
export function moveOldHistory({ git, reportsDir, dryRun = false, ref = `refs/remotes/origin/${OLD_HISTORY_BRANCH}` }) {
  const ls = git(["ls-tree", "-r", "--name-only", ref, "--", "lines/"]);
  if (ls.code !== 0) throw new Stop(`cannot list ${ref}: ${(ls.stderr || "").trim()}`, 2);
  const moved = [];
  for (const path of ls.stdout.split("\n").filter(Boolean)) {
    const m = /^lines\/([^/]+)\/([^/]+)\/([a-z-]+\.json)$/.exec(path);
    if (!m) continue; // pin.json and anything else stays behind: pins are a person's new decision (D-024)
    const [, line, runId, file] = m;
    const dir = join(reportsDir, LEGACY_DIR, runId);
    if (!dryRun) {
      const shown = git(["show", `${ref}:${path}`]);
      if (shown.code !== 0) throw new Stop(`git show ${path} failed: ${(shown.stderr || "").trim()}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, file), shown.stdout);
    }
    moved.push({ line, runId, file });
  }
  return { runs: [...new Set(moved.map((x) => x.runId))].length, files: moved.length, lines: [...new Set(moved.map((x) => x.line))].sort() };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), { bool: ["dry-run", "from-history-branch"] });
  const root = outputRoot();
  if (flags.fromHistoryBranch) {
    const history = new History({ root });
    const here = history.branch();
    if (here.sprint) throw new Stop(`${here.branch} is a sprint branch: it may write only its own reports/${here.sprint}/ — run the move on main; a person's PR carries it (D-026)`, 3);
    const f = vcRun(["git-gh", "-C", root, "fetch", "origin", `+refs/heads/${OLD_HISTORY_BRANCH}:refs/remotes/origin/${OLD_HISTORY_BRANCH}`]);
    if (f.code !== 0) throw new Stop(`git-gh fetch ${OLD_HISTORY_BRANCH} failed: ${(f.stderr || "").trim().split("\n").pop()}`);
    const git = (args) => { const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }); return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" }; };
    const r = moveOldHistory({ git, reportsDir: history.dir, dryRun: !!flags.dryRun });
    emit({ status: "ok", dryRun: !!flags.dryRun, ...r, into: join("K6_Platform", "load-tests", "reports", LEGACY_DIR), next: flags.dryRun ? null : `a person opens the PR to main with reports/${LEGACY_DIR}/, then deletes the ${OLD_HISTORY_BRANCH} branch (D-026)` });
  }
  let dir;
  let source;
  if (flags.from) {
    dir = resolve(root, flags.from);
    if (!existsSync(dir)) throw new Stop(`${dir} does not exist`, 3);
    source = { from: dir };
  } else {
    const exportId = flags.runId || `es-export-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
    const got = await exportFromEs(root, exportId);
    dir = got.dir;
    source = { exportId, githubRunId: got.githubRunId, dir };
  }
  if (flags.dryRun) {
    const { runs, skipped } = readExport(dir);
    emit({ status: "ok", dryRun: true, source, runs: runs.map((r) => ({ runId: r.run.runId, line: r.run.line, durationMin: r.run.durationMin, orders: r.judged.orders.completed, requests: r.judged.requests, errors: r.signatures.total, byClass: r.signatures.byClass })), skipped });
  }
  const history = new History({ root });
  const here = history.branch();
  if (here.sprint) throw new Stop(`${here.branch} is a sprint branch: it may write only its own reports/${here.sprint}/ — run the migration on main; a person's PR carries it (D-026)`, 3);
  const { written, skipped } = layoutLegacy(dir, history);
  const pushed = history.commitAndPush(`loadtest: migrate ${written.length} legacy run(s) from ES`);
  const lines = [...new Set(written.map((w) => w.line))];
  emit({ status: "ok", source, written: written.length, lines, durations: [...new Set(written.map((w) => w.durationMin))].sort((a, b) => a - b), skipped, history: pushed });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) cli(main);
