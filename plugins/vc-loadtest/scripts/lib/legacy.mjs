// scripts/lib/legacy.mjs — the ES export → run folders of the legacy history lines (spec §7.1, §7.6, §6.1).
//
// The export (K6_Platform/pipeline/es-export.mjs, artifact `es-export-<runId>`) holds one folder per run index:
//   <index>/meta.json        { index, docs, timeFrom, timeTo }
//   <index>/statistic.json   the `<index>__statistic` rows (Name, Samples, Errors, Average, Min, Max, Median, 90p, 95p, 99p)
//   <index>/errors.ndjson    the scrubbed graphqlErrors / httpErrors documents
// Each index becomes one run folder: run.json (line, runId = the index name, the platform version from the index
// name, startedAt/endedAt from meta.json), summary.json (`kind: vc-loadtest-legacy-summary`: the statistic rows as
// they are, whole-run percentiles computed by ES), signatures.json (computed here from the error documents — the raw
// texts never reach the history). Completed orders = CreateOrderFromCart Samples − Errors (summary.mjs).
//
// Lines (§7.6): sprint runs → `legacy-sprint-closed` (§6.1); PR builds (`…-pr-<n>-…` in a version) →
// `legacy-pr-builds`, never compared with sprint runs; `debug__` indices → `legacy-debug` (the exporter skips
// them already). A run with no statistics, or statistics with 0 samples (interrupted) stays out of every line and
// is reported as skipped. A run that changed the run length (136 → 141 → 151 min in January 2026) is in the same
// line; its `durationMin` is recorded so derive-thresholds.mjs and a person can tell the bands apart.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_LINE } from "./history.mjs";
import { LEGACY_SUMMARY_KIND, extractLegacy } from "./summary.mjs";
import { loadClassTable, signaturesFromEs } from "./signatures.mjs";

export const LEGACY_PR_LINE = "legacy-pr-builds";
export const LEGACY_DEBUG_LINE = "legacy-debug";

/**
 * `[debug__]<project>__<platform>[__<module>]__<yyyy-MM-dd>__<HH-mm-ss>` (get-installed-version.ps1) → its parts.
 * Returns null for a name that is not a run index. Pure.
 */
export function parseIndexName(index) {
  const parts = String(index).split("__");
  const debug = parts[0] === "debug";
  if (debug) parts.shift();
  if (parts.length < 4 || parts.length > 5) return null;
  const [date, time] = parts.slice(-2);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}-\d{2}-\d{2}$/.test(time)) return null;
  const project = parts[0];
  const platformVersion = parts[1];
  const moduleVersion = parts.length === 5 ? parts[2] : null;
  const prBuild = /-pr-\d+/i.test(platformVersion) || /-pr-\d+/i.test(moduleVersion || "");
  return {
    index, project, platformVersion, moduleVersion, debug, prBuild,
    startedAtFromName: `${date}T${time.replace(/-/g, ":")}Z`,
    line: debug ? LEGACY_DEBUG_LINE : prBuild ? LEGACY_PR_LINE : LEGACY_LINE,
  };
}

const readJsonFile = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback);

/**
 * One exported index folder → { run, summary (the file), signatures, judged (summary.mjs shape) } or { skipped }.
 * Reads only that folder. `table` — the class table (loadClassTable()).
 */
export function migrateIndexDir(dir, { table = loadClassTable(), index = dir.split(/[\\/]/).filter(Boolean).pop() } = {}) {
  const meta = readJsonFile(join(dir, "meta.json"), {});
  const name = meta.index || index;
  const parsed = parseIndexName(name);
  if (!parsed) return { skipped: { index: name, reason: "not a run index name" } };
  const statistic = readJsonFile(join(dir, "statistic.json"), []);
  const totalSamples = Array.isArray(statistic) ? statistic.reduce((n, r) => n + (Number(r?.Samples) || 0), 0) : 0;
  if (!Array.isArray(statistic) || statistic.length === 0 || totalSamples === 0) {
    return { skipped: { index: name, reason: "no statistics — an interrupted run stays out of the history line (§7.6)" } };
  }
  const startedAt = meta.timeFrom || parsed.startedAtFromName;
  const endedAt = meta.timeTo || null;
  const durationMs = startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null;
  const errorsFile = join(dir, "errors.ndjson");
  const signatures = signaturesFromEs(existsSync(errorsFile) ? readFileSync(errorsFile, "utf8") : "", table);
  const run = {
    schemaVersion: 1,
    kind: "vc-loadtest-run",
    legacy: true,
    source: "es-export",
    line: parsed.line,
    runId: name,
    status: "complete",
    profile: "sprint-closed",
    profileVersion: null,
    modelVersion: null,
    resetId: "legacy",
    environment: null,
    platform: { version: parsed.platformVersion, moduleVersion: parsed.moduleVersion, modules: [] },
    startedAt,
    endedAt,
    durationMin: durationMs ? Math.round(durationMs / 60000) : null,
    k6: { version: null, exitCode: null, thresholdFactor: 1 },
    esIndex: name,
  };
  const summary = {
    schemaVersion: 1,
    kind: LEGACY_SUMMARY_KIND,
    _note: "Migrated from ES (spec §7.1): percentiles over the whole run, ramp-up included, computed by ES; errors per collapsed operation name.",
    index: name,
    durationMs,
    statistic,
  };
  return { run, summary, signatures, judged: extractLegacy(statistic, { durationMs }) };
}

/** Every exported index folder of an export directory, oldest first by start time. */
export function readExport(exportDir, opts = {}) {
  if (!existsSync(exportDir)) throw new Error(`${exportDir} does not exist`);
  const dirs = readdirSync(exportDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(exportDir, d.name));
  const runs = [];
  const skipped = [];
  for (const d of dirs) {
    const r = migrateIndexDir(d, opts);
    if (r.skipped) skipped.push(r.skipped);
    else runs.push(r);
  }
  runs.sort((a, b) => String(a.run.startedAt).localeCompare(String(b.run.startedAt)) || a.run.runId.localeCompare(b.run.runId));
  return { runs, skipped };
}

/**
 * Lay an export out into the history (History from history.mjs): one folder per run, JSON only. Writes no verdict:
 * a legacy run's cleanliness is re-judged from its numbers whenever a report reads the line, with the parameters of
 * that day (they are derived FROM these runs, so a verdict frozen at migration time would carry nulls).
 */
export function layoutLegacy(exportDir, history, opts = {}) {
  const { runs, skipped } = readExport(exportDir, opts);
  const written = [];
  for (const r of runs) {
    history.write(r.run, { "run.json": r.run, "summary.json": r.summary, "signatures.json": r.signatures });
    written.push({ runId: r.run.runId, line: r.run.line, durationMin: r.run.durationMin, orders: r.judged.orders.completed, errors: r.signatures.total });
  }
  return { written, skipped };
}
