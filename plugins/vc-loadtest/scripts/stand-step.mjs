#!/usr/bin/env node
// scripts/stand-step.mjs — the part of `/loadtest-data` that needs no stand password (spec §5.1, §3; D-039).
//
//   node stand-step.mjs record [--unattended]
//
// After `node "$VC_RUN" loadtest-stand check` wrote .vc-loadtest/stand.json, it
//   - checks that the stand is free: no harness run `in_progress`, `queued`, `pending`, `waiting` (gh run list through
//     the bridge's shared allowlist), and writes the result into stand.json as `busyCheck` { at, ran, busy[] }
//     (stand-decision.mjs markBusyCheck). Every stand-changing verb of the loadtest-stand tool refuses unless that
//     check RAN after the stand check and found nothing (busyGateReasons) — the gate does not depend on the agent
//     remembering this step. A busy stand is NO-GO STAND_BUSY; a check that could not run is NO-GO
//     STAND_BUSY_UNKNOWN when unattended, and a refusal of every fix (with its one-line reason) when attended;
//   - records the decision in .vc-loadtest/state.json (`stand`: decision, checkedAt, resetId, reason codes);
//   - prints the decision as lines for the person and the fixes in spec order (stand-decision.mjs planFixes).
// It runs outside the bridge and holds no secret; the stand itself is touched only by the loadtest-stand tool.
import { join } from "node:path";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readJson, readSettings, updateState, writeJson } from "./lib/core.mjs";
import { busyGateReasons, decisionLines, markBusyCheck, planFixes } from "./lib/stand-decision.mjs";
import { foldVersions } from "./lib/stand-versions.mjs";

const BUSY = new Set(["in_progress", "queued", "pending", "waiting", "requested"]);

cli(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest, { bool: ["unattended"] });
  if (cmd !== "record") throw new Stop("usage: stand-step.mjs record [--unattended]", 3);
  const root = outputRoot();
  const file = join(harness.stateDir(root), "stand.json");
  const stand = readJson(file);
  if (!stand || stand.kind !== "vc-loadtest-stand") throw new Stop(`${file} is missing — run node "$VC_RUN" loadtest-stand check first`, 2);
  if (stand.schemaVersion !== 1) throw new Stop(`${file}: schemaVersion ${stand.schemaVersion} is not one this plugin knows`, 3);

  const notes = [];
  let busy = [];
  let ran = true;
  let error = null;
  try {
    const { listRuns } = await import("./run.mjs");
    const runs = listRuns(readSettings(root).repo.name, root, 30);
    busy = runs.filter((r) => BUSY.has(r.status) && /^loadtest /.test(r.displayTitle || "")).map((r) => `${r.databaseId} (${r.status})`);
  } catch (e) {
    ran = false;
    error = e.message;
  }
  // Is the stand on the newest releases (D-097) — or, while a plan stands, on that plan's target (D-100)? Behind ⇒
  // NO-GO STAND_OUTDATED; the sources not answering ⇒ a note (attended) or NO-GO (unattended). The vc-package.json
  // that moves it: stand-versions.mjs plan.
  const { checkVersions, readPlan } = await import("./stand-versions.mjs");
  const v = await checkVersions(stand, readJson(process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json")), { unattended: !!f.unattended, plan: readPlan(root) });
  foldVersions(stand, v);
  notes.push(...(v.notes || []));
  // Never earlier than the stand check it vouches for (clocks of two processes on one machine).
  const at = [new Date().toISOString(), String(stand.checkedAt || "")].sort().pop();
  markBusyCheck(stand, { at, ran, busy, error, unattended: !!f.unattended });
  writeJson(file, stand);
  const gate = busyGateReasons(stand);
  if (!ran && !f.unattended) notes.push(`could not check whether the stand is free (${error}) — every fix refuses until \`stand-step.mjs record\` runs with a working gh`);
  updateState((s) => {
    s.stand = { decision: stand.decision, checkedAt: stand.checkedAt, resetId: stand.resetId, reasons: stand.reasons.map((r) => r.code), file: ".vc-loadtest/stand.json" };
  }, root);
  const planned = stand.decision === "GO" ? { steps: [], blockedBy: [] } : planFixes({ reasons: stand.reasons });
  // The tool would refuse every fix anyway; say so here instead of listing steps that cannot run.
  const fixes = gate.length && planned.steps.length ? { steps: [], blockedBy: [...new Set([...planned.blockedBy, ...gate.map((r) => r.code)])] } : planned;
  emit({ status: "ok", decision: stand.decision, resetId: stand.resetId, lines: decisionLines(stand), fixes, deletions: stand.deletions || [], notes: [...(stand.notes || []), ...notes] });
});
