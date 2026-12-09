// scripts/script-check/cycle.mjs — the sprint's triage of the two browser walks (spec §4.1a, §6.1a; D-019, D-021, D-025).
//
// Inputs, from test-results/<checkId>/har/ of the harness clone:
//   <Group>.walk<N>.har           the Playwright lane's HAR of walk N (N = 1, 2; a fresh context each, D-025)
//   <Group>.walk<N>.steps.json    the marks `script-check.mjs mark` wrote: [{ step, at, missing? }] — which user
//                                 action each call belongs to
//   <Group>.walk<N>.console.json  optional: the page's console errors [{ at, text, url? }]
// and the script smoke's LOADTEST_DUMP log (the script's calls per group).
//
// What it writes:
//   test-results/<checkId>/triage.json       the whole triage (entries, noise, independence, highlights)
//   test-results/<checkId>/compare.json      the FOLLOWED differences only — what fix.mjs applies (a difference
//                                            seen in one walk is a finding S9, never applied)
//   reports/<NN-NN>/decisions.json           the sprint's journal (lib/decisions.mjs)
//   reports/epochs.json                      this sprint's new epochs (lib/epochs.mjs), earlier entries untouched
// Every HAR is masked first (no token, cookie or token answer stays on disk); the walk's response DATA is read in
// memory only and never written.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harness, Stop, writeJson } from "../lib/core.mjs";
import { sprintBranch } from "../lib/branch-rules.mjs";
import { buildDecisions, earlierJournals, fingerprint, writeDecisions } from "../lib/decisions.mjs";
import { newEpochs, readEpochs, withSprintEpochs, writeEpochs } from "../lib/epochs.mjs";
import { compareScriptToWalk, diffGroup } from "./diff.mjs";
import { parseDumpLog, readScriptDocuments } from "./dump.mjs";
import { harRequests, maskHarFile } from "./har.mjs";
import { validateDocuments } from "./schema.mjs";
import { triage } from "./triage.mjs";
import { readWalk } from "./walk.mjs";

const WALK_RE = /^(.+)\.walk([0-9]+)\.har(\.json)?$/i;

/** Append one step mark to <Group>.walk<N>.steps.json (the agent calls it before each user action of the walk). */
export function markStep(harDir, { group, walk, step, missing = false, at = new Date().toISOString() }) {
  if (!group || !walk || !step) throw new Stop("mark needs --group <G> --walk <N> --step <step name>", 2);
  const p = join(harDir, `${group}.walk${walk}.steps.json`);
  const marks = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : [];
  marks.push({ step, at, ...(missing ? { missing: true } : {}) });
  writeFileSync(p, `${JSON.stringify(marks, null, 2)}\n`);
  return { status: "ok", file: p, marks: marks.length };
}

/** The walk files of a check: { group: [1, 2] }. */
export function walkFiles(harDir) {
  const out = {};
  for (const f of existsSync(harDir) ? readdirSync(harDir) : []) {
    const m = WALK_RE.exec(f);
    if (m) (out[m[1]] = out[m[1]] || []).push(Number(m[2]));
  }
  for (const g of Object.keys(out)) out[g] = [...new Set(out[g])].sort((a, b) => a - b);
  return out;
}

const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return null; } };

/**
 * The triage of a check. Pure apart from the files named above; the introspection is passed in (or null: skipped).
 * @returns {{ triage, decisions, epochs: object[], compare, files: Record<string,string> }}
 */
export function runTriage({ root, checkId, sprint, model, harDir, dumpLogText, introspection = null, now = new Date() }) {
  const loadTests = harness.loadTests(root);
  const files = walkFiles(harDir);
  if (!Object.keys(files).length) throw new Stop(`no <Group>.walk<N>.har in ${harDir} — walk each group twice (walk-plan)`, 2);
  for (const [g, ns] of Object.entries(files)) for (const n of ns) {
    const stem = join(harDir, `${g}.walk${n}`);
    maskHarFile(existsSync(`${stem}.har`) ? `${stem}.har` : `${stem}.har.json`);
  }
  const firstPartyHosts = [hostOf((model.environment || {}).storefrontUrl), hostOf((model.environment || {}).backendUrl), ...((model.environment || {}).firstPartyHosts || [])].filter(Boolean);
  const dump = parseDumpLog(dumpLogText || "");
  const scriptDocs = readScriptDocuments(loadTests);
  const walks = {};
  const diffs = {};
  const scriptCounts = {};
  const walkDocs = {};
  for (const [g, ns] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    walks[g] = ns.map((n) => readWalk(harDir, g, n, firstPartyHosts)).filter(Boolean);
    const script = dump.groups[g] || [];
    scriptCounts[g] = {};
    for (const c of script) scriptCounts[g][c.operationName] = (scriptCounts[g][c.operationName] || 0) + 1;
    diffs[g] = ns.map((n) => {
      const stem = join(harDir, `${g}.walk${n}`);
      const har = JSON.parse(readFileSync(existsSync(`${stem}.har`) ? `${stem}.har` : `${stem}.har.json`, "utf8"));
      const reqs = harRequests(har, { group: g }).requests;
      for (const r of reqs) if (!walkDocs[r.operationName]) walkDocs[r.operationName] = r.query;
      return script.length ? diffGroup(g, reqs, script, scriptDocs) : [];
    });
  }
  const schema = validateDocuments(introspection || { skipped: true, note: "no introspection" }, walkDocs);
  const t = triage({ model, walks, diffs, scriptCounts, schemaWalk: schema.skipped ? [] : schema.documents, firstPartyHosts });
  // §6.1a: per action, the fingerprints of its calls (walk 1) and the journey's steps.
  const fingerprints = {};
  const steps = {};
  for (const [g, ws] of Object.entries(walks)) {
    const w = ws[0];
    if (!w) continue;
    steps[g] = w.steps.filter((s) => !s.missing).map((s) => s.step);
    for (const c of w.calls.filter((x) => x.graphql)) {
      const st = w.steps[Math.max(0, c.stepIndex)];
      if (!st) continue;
      const k = `${g}/${st.step}`;
      (fingerprints[k] = fingerprints[k] || []).push(fingerprint(c, c.query));
    }
    for (const k of Object.keys(fingerprints)) if (k.startsWith(`${g}/`)) fingerprints[k] = [...new Set(fingerprints[k])].sort();
  }
  const earlier = earlierJournals(loadTests, sprint);
  const decisions = buildDecisions({ sprint, branch: sprintBranch(sprint), checkId, triage: t, earlier, walks, fingerprints, steps, now });
  if (!schema.skipped) decisions.schema = { valid: schema.valid, documents: schema.documents.length };
  const previous = earlier.length ? earlier[earlier.length - 1].decisions : null;
  const epochs = newEpochs({ sprint, current: decisions, previous });
  const out = {};
  out.decisions = writeDecisions(loadTests, sprint, decisions);
  writeEpochs(loadTests, withSprintEpochs(readEpochs(loadTests), sprint, epochs));
  out.epochs = join(loadTests, "reports", "epochs.json");
  // fix.mjs applies what is followed, and only that.
  const followed = t.entries.filter((e) => e.bin === "follow" && e.difference).map((e) => e.difference);
  const compare = compareScriptToWalk({});
  compare.differences = followed;
  // What a shared request class needs before fix.mjs may change it (one class serves every group that calls it):
  // the groups whose script calls each operation, and the operations some group did NOT follow.
  compare.callers = {};
  for (const [g, list] of Object.entries(dump.groups)) for (const c of list) (compare.callers[c.operationName] = compare.callers[c.operationName] || []).includes(g) || compare.callers[c.operationName].push(g);
  compare.held = [...new Set(t.entries.filter((e) => e.bin === "finding" && e.difference).flatMap((e) => [e.op, e.difference.from].filter(Boolean)))].sort();
  compare.summary = { mechanical: followed.filter((d) => d.fixability === "mechanical").length, wiring: followed.filter((d) => d.fixability === "wiring").length, notes: 0 };
  compare.summary.change = compare.summary.wiring ? "wiring" : compare.summary.mechanical ? "mechanical" : "none";
  const dir = join(harness.runs(root), checkId);
  out.compare = join(dir, "compare.json");
  writeJson(out.compare, compare);
  out.triage = join(dir, "triage.json");
  writeJson(out.triage, { schemaVersion: 1, kind: "vc-loadtest-triage", ...t, entries: t.entries.map(({ difference, fix, ...e }) => e) });
  return { triage: t, decisions, epochs, compare, files: out };
}
