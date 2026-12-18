// scripts/lib/decisions.mjs — the sprint's journal, reports/<NN-NN>/decisions.json (spec §4.1a "The journal", §7.1;
// D-017, D-019, D-025).
//
// Every difference the walk found and every finding, with its bin, detector, group, step and operation, the evidence
// (HAR entry ids from the scrubbed walk HARs — never a body or a value), what changed in the script (file and lines)
// and what it did to comparability; a finding seen in an earlier sprint's journal is marked "seen since <sprint>".
// The smoke attempts (run ids, never the runs' files) and the outcome of the cycle are added as the cycle goes.
// The before/after HTML report (script-check/report-html.mjs) is built from it. Pure except read/write.
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "./core.mjs";
import { SPRINT_RE } from "./branch-rules.mjs";

export const DECISIONS_KIND = "vc-loadtest-decisions";
export const OUTCOMES = Object.freeze(["walked", "following", "ready-for-run", "blocked-product", "blocked-smoke", "run-done"]);

/** reports/ in the harness clone. */
export const reportsDir = (loadTests) => join(loadTests, "reports");
export const sprintDir = (loadTests, sprint) => join(reportsDir(loadTests), sprint);

/** The identity of a finding across sprints: detector, group, step, operation. */
export const findingKey = (e) => [e.detector, e.group || "*", e.step || "*", e.op || "*"].join("|");

/** Earlier sprints' journals, oldest first: [{ sprint, decisions }]. */
export function earlierJournals(loadTests, sprint) {
  const dir = reportsDir(loadTests);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => SPRINT_RE.test(d) && d < sprint).sort()
    .map((d) => ({ sprint: d, decisions: readJson(join(dir, d, "decisions.json")) }))
    .filter((x) => x.decisions && x.decisions.kind === DECISIONS_KIND);
}

/** "seen since": the earliest sprint whose journal holds the same finding, continuously or not. Pure. */
export function seenSince(entry, earlier) {
  if (entry.bin !== "finding") return null;
  const k = findingKey(entry);
  const hit = earlier.find((j) => (j.decisions.entries || []).some((e) => e.bin === "finding" && findingKey(e) === k));
  return hit ? hit.sprint : null;
}

const short = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 12);

/** A value as JSON with its object keys sorted (the same value, the same text). Pure. */
const stableJson = (v) => (Array.isArray(v) ? `[${v.map(stableJson).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));

/** The identity of a followed difference to its last field (keepDecided carries a reason only to the same one). Pure. */
export const differenceKey = (d) => (d ? createHash("sha256").update(stableJson(d)).digest("hex") : null);

/** The fingerprint of a call (§6.1a): operation name, selection-set hash, variables' shape. */
export const fingerprint = (call, selection) => `${call.operationName}|${short(selection ?? call.query ?? "")}|${short(JSON.stringify(call.variables ?? {}))}`;

/**
 * Build the journal from a triage (script-check/triage.mjs).
 * @param {{ sprint, branch, checkId, triage, earlier, walks, fingerprints, steps, fixes?: Record<string, {files: Array<{path, lines}>}>, now?: Date }} input
 */
export function buildDecisions({ sprint, branch, checkId, triage, earlier = [], walks = {}, fingerprints = {}, steps = {}, now = new Date() }) {
  const entries = triage.entries.map((e, i) => ({
    id: `D${i + 1}`,
    bin: e.bin,
    detector: e.detector || null,
    kind: e.kind || null,
    // mechanical (fix applies it) / wiring (the agent wires it) / note — from the comparison, for a followed difference.
    fixability: e.fixability || (e.difference && e.difference.fixability) || null,
    group: e.group || null,
    step: e.step || null,
    op: e.op || null,
    message: e.message,
    // The whole difference the entry follows, as a hash: the message alone does not name every change (0.5.4 review).
    differenceKey: differenceKey(e.difference),
    stopsJourney: !!e.stopsJourney,
    accepted: !!e.accepted,
    evidence: { walks: e.walksSeen || [], harEntries: [...new Set(e.evidence || [])].slice(0, 20) },
    // Filled by fix.mjs for a followed change: applied, file and lines — or applied false and why (D-019).
    applied: e.bin === "follow" ? null : false,
    change: null,
    comparability: e.bin === "follow" && e.kind ? "request-changed" : "unchanged",
    seenSince: seenSince(e, earlier),
    // F1 (harness Rule 5): the new variant's form derived from the walks; the agent names it, the owner approves.
    ...(e.proposal ? { proposal: e.proposal } : {}),
  }));
  return {
    schemaVersion: 1,
    kind: DECISIONS_KIND,
    sprint,
    branch,
    checkId: checkId || null,
    generatedAt: now.toISOString(),
    outcome: triage.stops ? "blocked-product" : "following",
    summary: summarize(entries, triage),
    walks: Object.fromEntries(Object.entries(walks).map(([g, ws]) => [g, ws.map((w) => ({ walk: w.walk, account: w.account || null, context: "fresh", steps: w.steps.length, calls: w.calls.length }))])),
    independence: triage.independence,
    entries,
    noise: { total: Object.values(triage.noise).reduce((a, n) => a + n, 0), byKind: triage.noise },
    highlights: triage.highlights || [],
    limits: triage.limits,
    // §6.1a: per (group, step), the fingerprints of the action's calls this sprint, and the journey's steps.
    fingerprints,
    steps,
    smokes: { attempts: [] },
  };
}

export function summarize(entries, triage = {}) {
  const n = (f) => entries.filter(f).length;
  return {
    followed: n((e) => e.bin === "follow"),
    applied: n((e) => e.bin === "follow" && e.applied === true),
    notApplied: n((e) => e.bin === "follow" && e.applied === false),
    findings: n((e) => e.bin === "finding"),
    stopping: n((e) => e.bin === "finding" && e.stopsJourney),
    noise: triage.noise ? Object.values(triage.noise).reduce((a, x) => a + x, 0) : undefined,
  };
}

/** Read / write the journal of a sprint. */
export const readDecisions = (loadTests, sprint) => readJson(join(sprintDir(loadTests, sprint), "decisions.json"));
export function writeDecisions(loadTests, sprint, d) {
  d.summary = { ...summarize(d.entries || []), noise: d.noise ? d.noise.total : 0 };
  writeJson(join(sprintDir(loadTests, sprint), "decisions.json"), d);
  return join(sprintDir(loadTests, sprint), "decisions.json");
}
