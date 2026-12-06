#!/usr/bin/env node
// scripts/stand-step.mjs — the part of `/loadtest-stand` that needs no stand password (spec §5.1, §3).
//
//   node stand-step.mjs record [--unattended] [--no-busy]
//
// After `node "$VC_RUN" loadtest-stand check` wrote .vc-loadtest/stand.json, it
//   - checks that the stand is free: no harness run `in_progress`, `queued`, `pending`, `waiting` (gh run list through
//     the bridge's shared allowlist); a busy stand folds STAND_BUSY into stand.json (NO-GO). When the check itself
//     fails, an unattended run folds STAND_BUSY_UNKNOWN (NO-GO — never fail-open: nobody is there to look); an
//     attended one gets a note. Both codes are blockers: no fix runs on a stand that may be in use;
//   - records the decision in .vc-loadtest/state.json (`stand`: decision, checkedAt, resetId, reason codes);
//   - prints the decision as lines for the person and the fixes in spec order (stand-decision.mjs planFixes).
// It runs outside the bridge and holds no secret; the stand itself is touched only by the loadtest-stand tool.
import { join } from "node:path";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readJson, updateState, writeJson } from "./lib/core.mjs";
import { decisionLines, planFixes } from "./lib/stand-decision.mjs";

function fold(stand, reason) {
  if (stand.reasons.some((r) => r.code === reason.code)) return;
  stand.reasons.push(reason);
  stand.decision = "NO-GO";
  stand._folded = true;
}

const BUSY = new Set(["in_progress", "queued", "pending", "waiting", "requested"]);

cli(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest, { bool: ["no-busy", "unattended"] });
  if (cmd !== "record") throw new Stop("usage: stand-step.mjs record [--unattended] [--no-busy]", 3);
  if (f.noBusy && f.unattended) throw new Stop("--no-busy cannot be combined with --unattended: an unattended run always checks the stand is free", 3);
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
      if (f.unattended) fold(stand, { code: "STAND_BUSY_UNKNOWN", message: `could not check whether the stand is free (${e.message}) — unattended run: NO-GO, nothing is fixed`, fixable: false });
      else notes.push(`could not check whether the stand is free (${e.message}) — make sure no harness run is going before the fixes; /loadtest-run checks it again before the launch`);
    }
  }
  if (busy?.length) fold(stand, { code: "STAND_BUSY", message: `a harness run is in progress, queued or waiting: ${busy.join(", ")}`, fixable: false });
  if (stand._folded) {
    delete stand._folded;
    writeJson(file, stand);
  }
  updateState((s) => {
    s.stand = { decision: stand.decision, checkedAt: stand.checkedAt, resetId: stand.resetId, reasons: stand.reasons.map((r) => r.code), file: ".vc-loadtest/stand.json" };
  }, root);
  const fixes = stand.decision === "GO" ? { steps: [], blockedBy: [] } : planFixes({ reasons: stand.reasons, golden: !!stand.golden });
  emit({ status: "ok", decision: stand.decision, resetId: stand.resetId, lines: decisionLines(stand), fixes, deletions: stand.deletions || [], notes: [...(stand.notes || []), ...notes] });
});
