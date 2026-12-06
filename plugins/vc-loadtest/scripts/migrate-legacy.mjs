#!/usr/bin/env node
// scripts/migrate-legacy.mjs — the one-off migration of the ES history into the `legacy-*` lines (spec §7.1, §7.6).
//
//   node "$pluginRoot/scripts/migrate-legacy.mjs" [--run-id <id>] [--dry-run]     dispatch the export, wait, download, lay out
//   node "$pluginRoot/scripts/migrate-legacy.mjs" --from <export dir> [--dry-run]   an export already on disk (offline)
//
// Run from the harness clone. The ES credentials exist only in the harness's GitHub secrets, so the export is the
// harness's pinned es-export workflow, dispatched through `node "$VC_RUN" loadtest-dispatch export-es --run-id <id>`;
// the run is found by its run-name `es-export <id>` (gh workflow run returns no id), watched with `gh run view` and its
// artifact `es-export-<id>` downloaded into test-results/ — all through the bridge. lib/legacy.mjs lays the export
// out (one folder per run index, signatures computed from the error documents, raw texts never kept) and the history
// gets one commit + push. --dry-run prints what would be written and writes nothing into the history.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readLoadtestProfile, vcRun, vcRunJson } from "./lib/core.mjs";
import { History } from "./lib/history.mjs";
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

async function main() {
  const flags = parseFlags(process.argv.slice(2), { bool: ["dry-run"] });
  const root = outputRoot();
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
  history.sync();
  const { written, skipped } = layoutLegacy(dir, history);
  const pushed = history.commitAndPush(`loadtest: migrate ${written.length} legacy run(s) from ES`);
  const lines = [...new Set(written.map((w) => w.line))];
  emit({ status: "ok", source, written: written.length, lines, durations: [...new Set(written.map((w) => w.durationMin))].sort((a, b) => a - b), skipped, history: pushed });
}

cli(main);
