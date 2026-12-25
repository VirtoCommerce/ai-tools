// plugins/vc-test/skills/ticket-context/lib/compose.mjs — a deterministic merge (design §5 step 5). No model composes
// the bundle; a model's omission stays an omission, so gate rule 3 can name it.
import { CAPS } from "./fetch.mjs";
import { SCHEMA } from "./gap.mjs";
import { validateDef } from "./schema.mjs";

export const OUT_FILES = Object.freeze({ ticket: "ticket.out.json", materials: "materials.out.json", change: "change.out.json",
  join: "join.out.json", deploy: "deploy.json", known: "known.json", kb: "kb.out.json" });

export function checkAgentOutputs(outs) {
  const errors = [];
  for (const [mode, def] of [["ticket", "ticketOut"], ["materials", "materialsOut"], ["change", "changeOut"], ["join", "joinOut"]]) {
    for (const e of validateDef(outs[mode], SCHEMA, def)) errors.push(`${mode}: ${e}`);
  }
  return errors;
}

/** One CHANGE dispatch per product PR (SKILL.md Step 2): each part is checked against changeOut on its own, so an
 *  error names the dispatch to repeat; then the five lists are concatenated, in the parts' order. */
export const CHANGE_PART_RE = /^change\.(\d+)\.out\.json$/;
export function mergeChange(parts) {
  const errors = parts.flatMap(({ name, out }) => validateDef(out, SCHEMA, "changeOut").map((e) => `${name}: ${e}`));
  if (errors.length) return { errors };
  const merged = { prs: [], hidden_behaviour: [], gaps: [], questions: [], embedded_instructions: [] };
  for (const { out } of parts) for (const k of Object.keys(merged)) merged[k].push(...out[k]);
  return { errors, merged };
}

// GitHub owner/repo are case-insensitive: an agent entry is matched to prepare's PR on the lower-cased repo#number.
export const prKey = (repo, number) => `${repo}#${number}`.toLowerCase();
// The only keys taken from the CHANGE agent. Identity (repo, number, state, merged, head_sha), context_only and
// gap come from prepare's data: an agent that misreports a PR as merged must not move redeploy or the gate.
const ANALYTICAL = Object.freeze(["layers", "operations", "endpoints", "settings", "tests_changed", "untested", "fate", "ci", "open_threads", "threads", "hotspots", "claims"]);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
// Per-PR list caps (CAPS): the agent lists most important first, so the cut keeps the head; what is cut is a gap.
const LIST_CAPS = Object.freeze({ hotspots: CAPS.hotspots, claims: CAPS.claims });
function capLists(analysis, ref, gaps) {
  for (const [k, cap] of Object.entries(LIST_CAPS)) {
    if (!Array.isArray(analysis[k]) || analysis[k].length <= cap) continue;
    gaps.push({ where: `pr:${ref}:${k}`, reason: "over-cap", detail: `${analysis[k].length} ${k}; the first ${cap} kept` });
    analysis[k] = analysis[k].slice(0, cap);
  }
  return analysis;
}
const isChangeGap = (g) => g.where === "change" || g.where.startsWith("change.");

/**
 * One `change.prs[]` entry: prepare's PR `p`, the CHANGE agent's entry `a` for it, its deploy row `dp`; list caps cut
 * into `capGaps`. Null when the agent left a readable product PR out. Shared with round N's bundle (rounds.mjs), so a
 * PR read in round N lands in the bundle exactly as round 1 would have put it.
 */
export function prEntry(p, a, dp, capGaps) {
  // A whole-PR gap from prepare wins over any agent entry; a context-only PR is not change surface, so the agent's entry for it (if any) is ignored too.
  if (p.gap || p.context_only) a = undefined;
  if (!a && !p.gap && !p.context_only) return null;
  const identity = { repo: p.repo, number: p.number, state: p.state || "unknown", merged: !!p.merged, head_sha: p.head_sha ?? "" };
  const analysis = a ? capLists(pick(a, ANALYTICAL), p.ref, capGaps) : { layers: {}, operations: [], endpoints: [], settings: [], tests_changed: [], untested: [],
    fate: p.gap ? `not analysed (${p.gap.reason})` : "context only — not change surface", ci: "not read", open_threads: 0, hotspots: [], claims: [] };
  const fallback = p.gap?.reason === "over-cap" ? "over-cap — not checked" : p.context_only ? "context only — not change surface" : "deployment not checked";
  // found_via: a companion named in the body of the ladder PR it names (one hop) — provenance from prepare, never the agent.
  return { ...identity, ...analysis, ...(p.gap ? { gap: p.gap } : {}), ...(p.found_via ? { found_via: p.found_via } : {}),
    ...(Array.isArray(p.added) ? { added: p.added } : {}), context_only: !!p.context_only, // added: from prepare's files list, never the agent
    artifact: dp?.artifact ?? null, deployed: dp?.deployed ?? "UNKNOWN", deployed_reason: dp?.deployed_reason ?? fallback };
}

export function compose(prep, outs) {
  const { ticket: t, materials: m, change: c, join: j, deploy: d, known: k } = outs;

  // Script-derived GAPs are ground truth about what was read: a model's output never replaces them.
  const invRefs = new Set(prep.inventory.map((it) => it.ref));
  const agentMats = new Map(m.materials.filter((x) => invRefs.has(x.ref)).map((x) => [x.ref, x]));
  const invented = m.materials.filter((x) => !invRefs.has(x.ref)).map((x) => ({ where: x.ref, reason: "not-found", detail: "the agent reported an input the inventory does not list" }));
  const byRef = new Map();
  for (const it of prep.inventory) {
    if (it.gap) byRef.set(it.ref, { ref: it.ref, kind: it.kind, outcome: "GAP", reason: it.gap.reason, ...(it.gap.detail ? { detail: it.gap.detail } : {}) });
    else if (it.needs_connector && !it.local_path) byRef.set(it.ref, { ref: it.ref, kind: it.kind, outcome: "GAP", reason: "connector-unavailable", detail: "not read by the skill runner (step 1)" });
    else if (agentMats.has(it.ref)) byRef.set(it.ref, agentMats.get(it.ref));
  }
  const materials = [...byRef.values()];

  const agentPrs = new Map();
  for (const p of c.prs) { const key = prKey(p.repo, p.number); if (!agentPrs.has(key)) agentPrs.set(key, p); }
  const dep = new Map((d.prs ?? []).map((p) => [p.ref, p]));
  const prs = [];
  const capGaps = [];
  for (const p of prep.prs) {
    const e = prEntry(p, agentPrs.get(prKey(p.repo, p.number)), dep.get(p.ref), capGaps);
    if (e) prs.push(e); // null: the agent left it out — gate rule 3 names it
  }

  // No kb.out.json means the kb step never ran. `kb: []` would read as "the base knows nothing", so it becomes the
  // not-read row known-ground.md prescribes, plus a gap (Block 5: never a silent empty).
  const kbMissing = !outs.kb;
  const kb = kbMissing ? [{ coordinate: "*", entries: [], trust: "not-read", answer: "the base was not read (kb.out.json was not written)" }] : outs.kb.kb ?? [];

  // Block 5: gaps[] is the one list — every block's gaps, then each materials GAP row and each whole-PR gap whose
  // `where` is not listed yet (an inventory item's gap and its material row share the ref, so neither is doubled).
  const gaps = [...prep.gaps, ...prep.prs.flatMap((p) => p.gaps ?? []), ...t.gaps, ...m.gaps, ...invented, ...c.gaps, ...capGaps, ...(d.gaps ?? []), ...(k.gaps ?? []),
    ...(kbMissing ? [{ where: "known.kb", reason: "unreadable", detail: "kb.out.json was not written — the kb step did not run, so nothing is known either way" }] : [])];
  const listed = new Set(gaps.map((g) => g.where));
  const addOnce = (g) => { if (!listed.has(g.where)) { listed.add(g.where); gaps.push(g); } };
  for (const row of materials) if (row.outcome === "GAP" && row.reason) addOnce({ where: row.ref, reason: row.reason, ...(row.detail ? { detail: row.detail } : {}) });
  for (const p of prep.prs) if (p.gap) addOnce(p.gap);
  // No PR found is a visible gap even when CHANGE did not run or did not say so (rung 4 is the agent's to add).
  // Context-only PRs (deployment manifest, tooling) are not change surface, so "only those" is "none found" too.
  if (!prs.some((p) => !p.context_only) && !gaps.some(isChangeGap)) {
    gaps.push({ where: "change", reason: "not-found", detail: prs.length ? "no product pull request found on rungs 1–3 — only context-only PRs" : "no pull request found on rungs 1–3 of the ladder" });
  }

  return {
    schema: "ticket-context/1", ticket: prep.ticket, tracker: prep.tracker, fields: prep.fields,
    fetched_at: prep.fetched_at, ticket_updated: prep.ticket_updated, freshness_key: prep.freshness_key,
    ...(prep.benchmark ? { benchmark: prep.benchmark } : {}), // a blind bundle says so (U67); SKILL.md lists what it does not blind
    acs: t.acs, signals: t.signals, epic: prep.epic, siblings: t.siblings, layer_guess: t.layer_guess, domains_guess: t.domains_guess,
    materials, design: m.design,
    change: { rung: prep.rung, prs, chain_deployed: d.chain_deployed ?? "NONE", ac_to_diff: j.ac_to_diff, diff_to_ac: j.diff_to_ac, hidden_behaviour: c.hidden_behaviour },
    known: { ...k.known, kb },
    gaps,
    questions: [...t.questions, ...m.questions, ...c.questions, ...j.questions],
    embedded_instructions: [...t.embedded_instructions, ...m.embedded_instructions, ...c.embedded_instructions],
    blockers: d.blockers ?? [],
    ...(d.excluded?.length ? { deploy: { excluded: d.excluded } } : {}), // the operator's "not deployed on purpose" (deploy --exclude)
  };
}
