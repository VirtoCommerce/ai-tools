#!/usr/bin/env node
// scripts/stand-step.mjs — the part of `/loadtest-stand` that needs no stand password (spec §5.1, §3).
//
//   node stand-step.mjs record [--no-busy]
//
// After `node "$VC_RUN" loadtest-stand check` wrote .vc-loadtest/stand.json, it
//   - checks that the stand is free: no harness run `in_progress`, `queued`, `pending`, `waiting` (gh run list through
//     the bridge's shared allowlist); a busy stand folds STAND_BUSY into stand.json (NO-GO);
//   - records the decision in .vc-loadtest/state.json (`stand`: decision, checkedAt, resetId, reason codes);
//   - prints the decision as lines for the person and the fixes in spec order (stand-decision.mjs planFixes).
// It runs outside the bridge and holds no secret; the stand itself is touched only by the loadtest-stand tool.
import { join } from "node:path";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readJson, updateState, writeJson } from "./lib/core.mjs";
import { decisionLines, planFixes } from "./lib/stand-decision.mjs";

const BUSY = new Set(["in_progress", "queued", "pending", "waiting", "requested"]);

cli(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest, { bool: ["no-busy"] });
  if (cmd !== "record") throw new Stop("usage: stand-step.mjs record [--no-busy]", 3);
  const root = outputRoot();
  const file = join(harness.stateDir(root), "stand.json");
  const stand = readJson(file);
  if (!stand || stand.kind !== "vc-loadtest-stand") throw new Stop(`${file} is missing — run node "$VC_RUN" loadtest-stand check first`, 2);
  if (stand.schemaVersion !== 1) throw new Stop(`${file}: schemaVersion ${stand.schemaVersion} is not one this plugin knows`, 3);

  const notes = [];
  let busy = null;
  if (!f.noBusy) {
    try {
      const { harnessRepo, listRuns } = await import("./run.mjs");
      const runs = listRuns(harnessRepo(root), root, 30);
      busy = runs.filter((r) => BUSY.has(r.status) && /^loadtest /.test(r.displayTitle || "")).map((r) => `${r.databaseId} (${r.status})`);
    } catch (e) {
      notes.push(`could not check whether the stand is free (${e.message}) — /loadtest-run checks it again before the launch`);
    }
  }
  if (busy?.length && !stand.reasons.some((r) => r.code === "STAND_BUSY")) {
    stand.reasons.push({ code: "STAND_BUSY", message: `a harness run is in progress, queued or waiting: ${busy.join(", ")}`, fixable: false });
    stand.decision = "NO-GO";
    writeJson(file, stand);
  }
  updateState((s) => {
    s.stand = { decision: stand.decision, checkedAt: stand.checkedAt, resetId: stand.resetId, reasons: stand.reasons.map((r) => r.code), file: ".vc-loadtest/stand.json" };
  }, root);
  const fixes = stand.decision === "GO" ? { steps: [], blockedBy: [] } : planFixes({ reasons: stand.reasons, golden: !!stand.golden });
  emit({ status: "ok", decision: stand.decision, resetId: stand.resetId, lines: decisionLines(stand), fixes, deletions: stand.deletions || [], notes: [...(stand.notes || []), ...notes] });
});
