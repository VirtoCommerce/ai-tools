// scripts/script-check/cycle.mjs — the step marks of a walk and the triage of a check (D-046, D-052, D-053).
//
// The agent walks each VU group twice in the browser lane and marks every user action before it starts
// (`mark`); the lane writes one HAR per walk. `triage` then reads both walks of every group against the script's
// FILES (script-files.mjs), runs the detectors (triage.mjs) and writes:
//   test-results/<checkId>/triage.json                  every entry with its bin (follow / finding / noise)
//   test-results/<checkId>/compare.json                 the followed differences only — what fix.mjs applies
//   K6_Platform/load-tests/reports/<NN-NN>/decisions.json  the sprint's one journal (D-053; no epochs)
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harness, Stop, writeJson } from "../lib/core.mjs";
import { sprintBranch } from "../lib/branch-rules.mjs";
import { buildDecisions, differenceKey, earlierJournals, fingerprint, readDecisions, writeDecisions } from "../lib/decisions.mjs";
import { compareScriptToWalk, diffGroup } from "./diff.mjs";
import { harRequests, maskHarFile } from "./har.mjs";
import { validateDocuments } from "./schema.mjs";
import { classConstants, scriptCalls } from "./script-files.mjs";
import { COVERAGE_GROUP, COVERAGE_STEPS, detectHardcoded } from "./coverage.mjs";
import { triage } from "./triage.mjs";
import { readWalk } from "./walk.mjs";
import { checkRequests, matchVariants, readForms } from "./forms.mjs";

const WALK_RE = /^(.+)\.walk([0-9]+)\.har(\.json)?$/i;

/** Append one step mark to <Group>.walk<N>.steps.json (the agent calls it before each user action of the walk). */
export function markStep(harDir, { group, walk, step, missing = false, at = new Date().toISOString() }) {
  if (!group || !walk || !step) throw new Stop("mark needs --group <G> --walk <N> --step <step name>", 2);
  const p = join(harDir, `${group}.walk${walk}.steps.json`);
  // A walk already saved (its HAR is here) that is walked again would add its marks to the failed walk's: the old
  // marks, with no call of the new HAR after them, would each read as a step that sent nothing (S8).
  if (existsSync(p) && walkHarSaved(harDir, group, walk)) throw new Stop(`${group} walk ${walk} is saved already — to walk it again, first move ${group}.walk${walk}.steps.json to ${group}.walk${walk}.failed.steps.json (and copy its HAR to ${group}.walk${walk}.failed.har)`, 2);
  const marks = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : [];
  marks.push({ step, at, ...(missing ? { missing: true } : {}) });
  writeFileSync(p, `${JSON.stringify(marks, null, 2)}\n`);
  return { status: "ok", file: p, marks: marks.length };
}

const walkHarSaved = (harDir, g, n) => existsSync(join(harDir, `${g}.walk${n}.har`)) || existsSync(join(harDir, `${g}.walk${n}.har.json`));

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

/** The steps a walk performed (marked, not missing), or null when the walk has no marks (then every step counts). */
/**
 * Whether a walk request was sent while a step marked missing was being looked for (the walk opened the cart to find
 * it empty): such calls are the walk's probe, not a user action the script repeats — never compared. Pure over the
 * marks file; a walk without marks keeps every request.
 */
export function inMissingStep(harDir, group, walk) {
  const p = join(harDir, `${group}.walk${walk}.steps.json`);
  if (!existsSync(p)) return () => false;
  const marks = JSON.parse(readFileSync(p, "utf8")).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return (at) => {
    let cur = null;
    for (const m of marks) if (String(m.at) <= String(at || "")) cur = m;
    return !!(cur && cur.missing);
  };
}

export function performedSteps(harDir, group, walk) {
  const p = join(harDir, `${group}.walk${walk}.steps.json`);
  if (!existsSync(p)) return null;
  const marks = JSON.parse(readFileSync(p, "utf8"));
  return marks.length ? new Set(marks.filter((m) => !m.missing).map((m) => m.step)) : null;
}

const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return null; } };
const harPath = (harDir, g, n) => {
  const stem = join(harDir, `${g}.walk${n}`);
  return existsSync(`${stem}.har`) ? `${stem}.har` : `${stem}.har.json`;
};

/**
 * A triage again keeps what was decided about an unchanged entry: a follow the new journal leaves open (applied null)
 * takes the earlier journal's applied:false and its reason only when it is the SAME entry to the last field (see the
 * key). Mutates and returns `decisions`. Pure but for that.
 */
export function keepDecided(prevJournal, decisions) {
  if (!prevJournal) return decisions;
  // The same decision = the same entry to the last field: its bin, kind, group, step, operation, message (counts
  // included) and the whole difference it carries (a journal keeps it as differenceKey; the message alone does not
  // name every change — two different pairs of documents under one name read the same). Anything changed — a count, a direction, a document, a variable —
  // starts open again; the cost is a reason the agent writes once more, never a reason on a change it was not given for
  // (0.5.4 review: four rounds each found a looser key matching two different changes).
  const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));
  const key = (e) => stable({ bin: e.bin, kind: e.kind ?? null, detector: e.detector ?? null, group: e.group ?? null, step: e.step ?? null, op: e.op ?? null, message: e.message ?? null, difference: e.differenceKey ?? differenceKey(e.difference) });
  const decided = new Map((prevJournal.entries || []).filter((e) => e.applied === false && e.change).map((e) => [key(e), e]));
  for (const e of decisions.entries || []) {
    const was = (e.applied === null || e.applied === undefined) && decided.get(key(e));
    if (was) { e.applied = false; e.change = was.change; }
  }
  // A finding the agent journaled by hand (M1, `decide --finding`) no detector will find again: it is carried over.
  const n0 = (decisions.entries || []).length;
  const manual = (prevJournal.entries || []).filter((e) => e.manual && e.detector === "M1");
  decisions.entries = [...(decisions.entries || []), ...manual.map((e, i) => ({ ...e, id: `D${n0 + i + 1}` }))];
  if (decisions.summary) {
    decisions.summary.notApplied = (decisions.entries || []).filter((e) => e.bin === "follow" && e.applied === false).length;
    decisions.summary.findings = (decisions.entries || []).filter((e) => e.bin === "finding").length;
  }
  return decisions;
}

/**
 * The triage of a check. Pure apart from the files named above; the introspection is passed in (or null: skipped).
 * @returns {{ triage, decisions, compare, files: Record<string,string> }}
 */
export function runTriage({ root, checkId, sprint, model, harDir, introspection = null, now = new Date() }) {
  const loadTests = harness.loadTests(root);
  const files = walkFiles(harDir);
  if (!Object.keys(files).length) throw new Stop(`no <Group>.walk<N>.har in ${harDir} — walk each group twice (walk-plan)`, 2);
  // Mask every HAR first (authorization, cookies, token bodies), so no file keeps the walk's session secrets.
  for (const [g, ns] of Object.entries(files)) for (const n of ns) maskHarFile(harPath(harDir, g, n));
  // The coverage walk (coverage.mjs) is no group: it is read for the forms and the hard-coded values only, never
  // compared step by step with a group's requestMap.
  const coverageNs = files[COVERAGE_GROUP] || [];
  delete files[COVERAGE_GROUP];
  for (const n of coverageNs) {
    const unknown = [...(performedSteps(harDir, COVERAGE_GROUP, n) || [])].filter((s) => !COVERAGE_STEPS.includes(s));
    if (unknown.length) throw new Stop(`${COVERAGE_GROUP}.walk${n}: the marks name ${unknown.map((s) => JSON.stringify(s)).join(", ")}, not steps of the coverage walk (${COVERAGE_STEPS.join(", ")}) — fix the marks, then triage again`, 3);
  }
  if (!Object.keys(files).length) throw new Stop(`no group walk in ${harDir} — the coverage walk alone compares nothing: walk each group twice (walk-plan)`, 2);
  // A mark that names no step of its group would silently leave that step's script calls out of the comparison.
  for (const [g, ns] of Object.entries(files)) {
    const known = new Set(((model.groups || {})[g] || {}).steps || []);
    for (const n of ns) {
      const unknown = [...(performedSteps(harDir, g, n) || [])].filter((s) => !known.has(s));
      if (unknown.length) throw new Stop(`${g}.walk${n}: the marks name ${unknown.map((s) => JSON.stringify(s)).join(", ")}, not steps of ${g} in model.json (${[...known].join(", ")}) — fix the marks in ${g}.walk${n}.steps.json, then triage again`, 3);
    }
  }
  const firstPartyHosts = [hostOf((model.environment || {}).storefrontUrl), hostOf((model.environment || {}).backendUrl), ...((model.environment || {}).firstPartyHosts || [])].filter(Boolean);
  const script = scriptCalls(model, loadTests);
  // The variants the harness declares (Rule 5, D-078/D-079): each walk call is compared with its own variant.
  const declared = readForms(loadTests);
  const variantOf = (r) => {
    const variants = declared.byOp[r.operationName];
    if (!variants) return null;
    const hits = matchVariants(variants, r);
    return hits.length === 1 ? hits[0] : null;
  };
  const walks = {};
  const diffs = {};
  const scriptCounts = {};
  const walkDocs = {};
  for (const [g, ns] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    walks[g] = ns.map((n) => readWalk(harDir, g, n, firstPartyHosts)).filter(Boolean);
    const calls = script.groups[g] || [];
    scriptCounts[g] = {};
    for (const c of calls) scriptCounts[g][c.operationName] = (scriptCounts[g][c.operationName] || 0) + 1;
    diffs[g] = ns.map((n) => {
      const har = JSON.parse(readFileSync(harPath(harDir, g, n), "utf8"));
      const probe = inMissingStep(harDir, g, n);
      const reqs = harRequests(har, { group: g }).requests.filter((r) => !probe(r.at)).map(({ at, ...r }) => ({ ...r, variant: variantOf(r) }));
      for (const r of reqs) if (!walkDocs[r.operationName]) walkDocs[r.operationName] = r.query;
      // Only the steps this walk performed are compared: a step marked missing (no control, no password) sent nothing,
      // and the script's calls there are not "removed" by the site.
      const done = performedSteps(harDir, g, n);
      const own = done ? calls.filter((c) => done.has(c.step)) : calls;
      return own.length ? diffGroup(g, reqs, own, script.docs, declared.byOp) : [];
    });
  }
  const schema = validateDocuments(introspection || { skipped: true, note: "no introspection" }, walkDocs);
  // Every walk call of an operation with variants against the forms the harness declares (Rule 5, D-078).
  // The coverage walk's calls, without those made while a product kind marked missing was looked for.
  const coverageWalks = coverageNs.map((n) => {
    const w = readWalk(harDir, COVERAGE_GROUP, n, firstPartyHosts);
    if (!w) return null;
    const probe = inMissingStep(harDir, COVERAGE_GROUP, n);
    return { ...w, calls: w.calls.filter((c) => !probe(c.at)) };
  }).filter(Boolean);
  const walkCalls = [...Object.values(walks).flat(), ...coverageWalks].flatMap((w) => w.calls.filter((c) => c.graphql).map((c) => ({ ...c, step: c.stepIndex < 0 ? null : (w.steps[c.stepIndex] || {}).step || null })));
  const forms = { ...checkRequests(declared.byOp, walkCalls), errors: declared.errors };
  // H1: the constants of variables() against what the page sent, in every walk (the coverage walk's data included).
  const callers = {};
  for (const [g, list] of Object.entries(script.groups)) for (const c of list) (callers[c.op] = callers[c.op] || []).push({ group: g, step: c.step });
  const hardcoded = detectHardcoded({ constants: classConstants(loadTests), walks: [...Object.values(walks).flat(), ...coverageWalks], variantOf })
    .map((h) => ({ ...h, callers: callers[h.op] || [] }));
  const t = triage({ model, walks, diffs, scriptCounts, schemaWalk: schema.skipped ? [] : schema.documents, forms, firstPartyHosts, hardcoded });
  const fingerprints = {};
  const steps = {};
  for (const [g, ws] of Object.entries(walks)) {
    const w = ws[0];
    if (!w) continue;
    steps[g] = w.steps.filter((s) => !s.missing).map((s) => s.step);
    for (const c of w.calls.filter((x) => x.graphql)) {
      const st = c.stepIndex < 0 ? null : w.steps[c.stepIndex]; // a call before the first mark belongs to no step
      if (!st) continue;
      const k = `${g}/${st.step}`;
      (fingerprints[k] = fingerprints[k] || []).push(fingerprint(c, c.query));
    }
    for (const k of Object.keys(fingerprints)) if (k.startsWith(`${g}/`)) fingerprints[k] = [...new Set(fingerprints[k])].sort();
  }
  const earlier = earlierJournals(loadTests, sprint);
  const decisions = buildDecisions({ sprint, branch: sprintBranch(sprint), checkId, triage: t, earlier, walks: coverageWalks.length ? { ...walks, [COVERAGE_GROUP]: coverageWalks } : walks, fingerprints, steps, now });
  if (!schema.skipped) decisions.schema = { valid: schema.valid, documents: schema.documents.length };
  if (script.notes.length) decisions.scriptNotes = script.notes;
  // The forms: how many calls each variant took, and the variants no walk sent (not a finding: a walk may not reach one).
  // `replaceable` (D-081): the unseen variants the walks DID reach — every walk of every group whose script calls one
  // performed each step it is called from, and still no call took its form: the storefront no longer sends it. Only
  // these may have their checks moved to the variant that replaces them (branch-rules.mjs checkOracle).
  // A group with no share is never walked here (scriptCalls leaves it out): a variant it calls is not reached.
  const idleCalls = new Set(Object.values(model.groups || {}).filter((d) => !(d.share > 0)).flatMap((d) => Object.values(d.requestMap || {}).flat()));
  const reached = (v) => {
    if (idleCalls.has(v)) return false;
    let callers = 0;
    for (const [g, calls] of Object.entries(script.groups || {})) {
      for (const c of calls.filter((x) => x.op === v)) {
        callers++;
        for (const n of files[g] || []) {
          // A walk without step marks proves no step was reached (the diffs compare everything then; this gate cannot).
          const done = performedSteps(harDir, g, n);
          if (!done || !done.has(c.step)) return false;
        }
        if (!(files[g] || []).length) return false;
      }
    }
    return callers > 0;
  };
  // A triage again after the replaced variants were deleted keeps their earlier entry: the script no longer names
  // them, so they cannot be reached again, and the deletion must still pass the oracle.
  // Never replaceable: a variant a call matched together with another (F2 — the storefront still sends that form),
  // any variant of an operation whose form cannot be read or overlaps (forms.errors), and, carried over, a variant
  // whose operation the walks again send in a form nobody declares (F1).
  // A deleted variant is in no class any more: its operation is read as a prefix of its name (<operationName>_<sub>),
  // so an operation whose own name has a _ is still found, and an unsure match keeps nothing (fail closed).
  const opOf = (name) => Object.keys(declared.byOp).find((op) => declared.byOp[op].some((v) => v.name === name)) || null;
  const f1Of = (name) => { const op = opOf(name); return op ? f1Ops.has(op) : [...f1Ops].some((o) => String(name).startsWith(`${o}_`)); };
  const ambiguousNames = new Set((forms.ambiguous || []).flatMap((a) => a.variants));
  const brokenOps = new Set(Object.keys(declared.byOp).filter((op) => (forms.errors || []).some((e) => declared.byOp[op].some((v) => e.includes(v.name) || e.includes(v.className)))));
  const f1Ops = new Set((forms.unmatched || []).map((u) => u.operationName));
  const fresh = forms.unseen.filter((v) => reached(v) && !ambiguousNames.has(v) && !brokenOps.has(opOf(v)));
  const declaredNames = new Set(Object.values(declared.byOp).flat().map((v) => v.name));
  const kept = (readDecisions(loadTests, sprint)?.forms?.replaceable || []).filter((v) => !declaredNames.has(v) && !f1Of(v));
  decisions.forms = { matched: forms.matched, unseen: forms.unseen, replaceable: [...new Set([...fresh, ...kept])].sort() };
  // A triage again keeps what was decided about an unchanged entry (0.5.3 — sprint 26-26's re-triage turned 17 journaled
  // "not wired, and why" back into nothing): a follow the new triage leaves open (applied null) takes the earlier
  // journal's applied:false and its reason when the same entry (every field, the difference it follows included) was there.
  keepDecided(readDecisions(loadTests, sprint), decisions);
  const out = {};
  out.decisions = writeDecisions(loadTests, sprint, decisions);
  // fix.mjs applies what is followed, and only that.
  const followed = t.entries.filter((e) => e.bin === "follow" && e.difference).map((e) => e.difference);
  const compare = compareScriptToWalk({});
  compare.differences = followed;
  // One operation class serves every group that calls it: the groups whose script calls each operation, and the
  // operations some group did NOT follow — fix.mjs changes a shared class only when every caller followed.
  compare.callers = {};
  // Keyed by the operation and, for a variant class (AddOrUpdateCartShipment_Init), by its own name too.
  for (const [g, list] of Object.entries(script.groups)) for (const c of list) for (const k of new Set([c.operationName, c.op])) (compare.callers[k] = compare.callers[k] || []).includes(g) || compare.callers[k].push(g);
  compare.held = [...new Set(t.entries.filter((e) => e.bin === "finding" && e.difference).flatMap((e) => [e.op, e.difference.from].filter(Boolean)))].sort();
  compare.summary = { mechanical: followed.filter((d) => d.fixability === "mechanical").length, wiring: followed.filter((d) => d.fixability === "wiring").length, notes: 0 };
  compare.summary.change = compare.summary.wiring ? "wiring" : compare.summary.mechanical ? "mechanical" : "none";
  const dir = join(harness.runs(root), checkId);
  out.compare = join(dir, "compare.json");
  writeJson(out.compare, compare);
  out.triage = join(dir, "triage.json");
  writeJson(out.triage, { schemaVersion: 1, kind: "vc-loadtest-triage", ...t, entries: t.entries.map(({ difference, fix, ...e }) => e) });
  // Whether the coverage walk was read (D-104: one per check): without it the data only that walk reaches is unseen.
  return { triage: t, decisions, compare, files: out, coverageWalk: coverageWalks.length > 0 };
}
