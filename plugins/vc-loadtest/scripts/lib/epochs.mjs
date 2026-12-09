// scripts/lib/epochs.mjs — epochs per user action, reports/epochs.json (spec §6.1a; D-018, D-020, D-021). Pure except
// read/write.
//
// A user action is a (group, step) of model.json (D-021). It keeps its history through call changes — that is the
// application changing, which is what the measurement is for — and starts a new epoch only when the application
// changed what the action IS:
//   - a step was added to or removed from its journey (every action of that group's journey starts a new epoch:
//     the journey is not the one measured before), or
//   - more than half of the action's calls changed fingerprint (operation, selection-set hash, variables' shape) in
//     one sprint, against the previous sprint's journal.
// Nobody is asked: the cycle appends the entry, with the decisions.json entries behind it, and the report explains
// it. epochs.json only ever grows (the harness's gate refuses a change to an earlier entry, D-020); re-running the
// cycle for one sprint replaces that sprint's own entries and nothing else.
import { join } from "node:path";
import { readJson, writeJson } from "./core.mjs";

export const EPOCHS_KIND = "vc-loadtest-epochs";
export const NEW_EPOCH_SHARE = 0.5; // > half of the action's calls changed fingerprint
export const NOT_COMPARABLE_SHARE = 0.2; // run-wide aggregates: actions in a new epoch carry more than a fifth
export const actionKey = (group, step) => `${group}/${step}`;

export const emptyEpochs = () => ({ schemaVersion: 1, kind: EPOCHS_KIND, epochs: [] });
export const epochsPath = (loadTests) => join(loadTests, "reports", "epochs.json");
export const readEpochs = (loadTests) => readJson(epochsPath(loadTests)) || emptyEpochs();
export const writeEpochs = (loadTests, e) => writeJson(epochsPath(loadTests), e);

/**
 * The epochs a sprint starts, against the previous sprint's journal.
 * @param {{ sprint: string, current: object, previous: object|null }} input  journals (decisions.json)
 * @returns {Array<{action, group, step, since, reason, decisions: string[]}>}
 */
export function newEpochs({ sprint, current, previous }) {
  if (!previous || !previous.fingerprints) return []; // nothing measured before: the report says "new baseline"
  const out = [];
  const ids = (pred) => (current.entries || []).filter(pred).map((e) => e.id);
  const groups = new Set([...Object.keys(current.steps || {}), ...Object.keys(previous.steps || {})]);
  const journeyChanged = new Map();
  for (const g of groups) {
    const now = (current.steps || {})[g] || [];
    const before = (previous.steps || {})[g] || [];
    const added = now.filter((s) => !before.includes(s));
    const removed = before.filter((s) => !now.includes(s));
    if (added.length || removed.length) journeyChanged.set(g, [added.length && `added ${added.join(", ")}`, removed.length && `removed ${removed.join(", ")}`].filter(Boolean).join("; "));
  }
  for (const [g, why] of journeyChanged) {
    for (const s of (current.steps || {})[g] || []) {
      out.push({ action: actionKey(g, s), group: g, step: s, since: sprint, reason: `the ${g} journey changed: ${why}`, decisions: ids((e) => e.group === g && e.bin === "follow" && (e.kind === "step-removed" || e.kind === "step-added")) });
    }
  }
  for (const [action, fps] of Object.entries(current.fingerprints || {})) {
    const [g, ...rest] = action.split("/");
    if (journeyChanged.has(g)) continue;
    const before = (previous.fingerprints || {})[action];
    if (!before || !before.length) continue;
    const changed = before.filter((f) => !fps.includes(f)).length;
    if (changed / before.length > NEW_EPOCH_SHARE) {
      const step = rest.join("/");
      out.push({ action, group: g, step, since: sprint, reason: `${changed} of ${before.length} calls of the action changed (operation, selection set or variables)`, decisions: ids((e) => e.group === g && e.step === step && e.bin === "follow") });
    }
  }
  return out.sort((a, b) => a.action.localeCompare(b.action));
}

/** epochs.json with this sprint's entries replaced by `entries` (earlier ones untouched). Pure. */
export function withSprintEpochs(epochs, sprint, entries) {
  const kept = (epochs.epochs || []).filter((e) => e.since !== sprint);
  return { ...emptyEpochs(), ...epochs, epochs: [...kept, ...entries] };
}

/** The sprint an action's current epoch started in, as of `sprint` (null = since the start of its history). Pure. */
export function epochOf(epochs, group, step, sprint) {
  const hits = (epochs.epochs || []).filter((e) => e.group === group && e.step === step && (!sprint || e.since <= sprint)).map((e) => e.since).sort();
  return hits.length ? hits[hits.length - 1] : null;
}

/**
 * Run-wide aggregates are "not comparable" when actions in a new epoch (since this sprint) carry more than a fifth of
 * the plateau's step instances (the harness tags step samples, not every request, with the step). Pure.
 */
export function aggregatesComparable(epochs, sprint, steps) {
  const fresh = new Set((epochs.epochs || []).filter((e) => e.since === sprint).map((e) => e.action));
  let all = 0;
  let inNew = 0;
  for (const [action, s] of Object.entries(steps || {})) {
    const n = s.samples || 0;
    all += n;
    if (fresh.has(action)) inNew += n;
  }
  const share = all ? inNew / all : 0;
  return { comparable: share <= NOT_COMPARABLE_SHARE, share };
}
