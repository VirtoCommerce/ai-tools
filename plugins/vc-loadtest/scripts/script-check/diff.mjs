// scripts/script-check/diff.mjs — the script against the walk, per VU group. PURE: no file, no network — inputs in,
// one result out.
//
// Inputs: the walk's calls per group (har.mjs), the script's calls per group read from its files (script-files.mjs:
// model.json requestMap + getVars() shapes) and the script's documents per operation (graphql/<operationName>.graphql).
//
// Matching. The key is operationName. Calls of one operation are paired by their order within the journey, so
// the script's variants of one document (AddOrUpdateCartShipment_Init / _UpdateAddress / _UpdateMethod) meet the
// walk's 1st / 2nd / 3rd AddOrUpdateCartShipment. Documents are compared once per operation and group, after
// graphql's print(parse()) with the definitions sorted (operations, then fragments by name), so whitespace,
// commas and fragment order never count. Variables are compared by NAME and SHAPE, never by value (ids differ
// on every run); null is compatible with any shape (an optional value the page had not got yet).
//
// Kinds and what fix.mjs does with them (D-019, D-052: no person approves a script change; a follow is either
// applied on the sprint branch or journaled applied:false — never silently dropped):
//   selection-set-changed  same name, different selection (the request's cost changed)      mechanical
//   variables-changed      document's variable definitions differ, or the script sends a
//                          top-level variable the page no longer sends                        mechanical
//                          … the page sends a variable the script lacks, or a type changed   wiring (a value has to
//                                                                                            come from the journey:
//                                                                                            the agent wires it in
//                                                                                            requests/ while debugging)
//   removed                the script calls what the page no longer calls                     mechanical (but the call
//                                                                                            sits in scenarios/, so
//                                                                                            fix.mjs journals it)
//   added                  the page calls what the script does not, in this journey           wiring
//   renamed                an added and a removed operation with the same root fields         mechanical (super('Old')
//                                                                                            → super('New') + document)
//   different-documents    the page sends two different documents under one name              wiring
//   header                 a GraphQL-relevant header differs (x-*, apollographql-*,
//                          content-type; e.g. x-graphql-operation-type: the frontend sets it
//                          by operation type, the script sends `query` for all) — reported
//                          by NAME and same/different only, never a value                     note
//   order / call-count     relative order or number of calls differs                          note
// A note is reported in the summary and never blocks: the headers live in k6.config.js / _ParentRequest.js (shared
// by every request) and the order in scenarios/ — both outside what a sprint branch may change (lib/branch-rules.mjs),
// and a browser fires a page's queries concurrently, so its order is not exact.
import { parse, print } from "graphql";

export const FIX = Object.freeze({ MECHANICAL: "mechanical", WIRING: "wiring", NOTE: "note" });

/** Headers compared at all: the GraphQL-relevant ones. Browser headers (sec-*, user-agent, accept-*) differ by design. */
export const isComparedHeader = (name) => /^(x-|apollographql-)/.test(name) || name === "content-type";

/** A document in a canonical form, plus its parts. Never throws: an unparsable document is { ok: false }. */
export function normalizeDocument(text) {
  let ast;
  try {
    ast = parse(String(text));
  } catch (e) {
    return { ok: false, error: e.message };
  }
  const ops = ast.definitions.filter((d) => d.kind === "OperationDefinition");
  const frags = new Map();
  for (const d of ast.definitions) if (d.kind === "FragmentDefinition") frags.set(d.name.value, print(d));
  const op = ops[0];
  const fragText = [...frags.keys()].sort().map((k) => frags.get(k));
  const opsText = ops.map((o) => print(o)).sort();
  return {
    ok: true,
    text: [...opsText, ...fragText].join("\n\n"),
    type: op ? op.operation : null,
    name: op && op.name ? op.name.value : null,
    varDefs: op ? (op.variableDefinitions || []).map((v) => print(v)).sort().join(", ") : "",
    selection: [op ? print(op.selectionSet) : "", ...fragText].join("\n\n"),
    rootFields: op ? op.selectionSet.selections.filter((s) => s.kind === "Field").map((s) => s.name.value).sort() : [],
  };
}

/** Shapes compared: { added: walk-only paths, removed: script-only paths, changed: [{path, script, walk}] }. */
export function shapeDiff(script, walk, path = "") {
  const res = { added: [], removed: [], changed: [] };
  if (script === "null" || walk === "null") return res;
  if (Array.isArray(script) || Array.isArray(walk)) {
    if (!Array.isArray(script) || !Array.isArray(walk)) res.changed.push({ path: path || "(root)", script: kindOf(script), walk: kindOf(walk) });
    else if (script.length && walk.length) merge(res, shapeDiff(script[0], walk[0], `${path}[]`));
    return res;
  }
  const so = script && typeof script === "object";
  const wo = walk && typeof walk === "object";
  if (so && wo) {
    for (const k of new Set([...Object.keys(script), ...Object.keys(walk)])) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in walk)) res.removed.push(p);
      else if (!(k in script)) res.added.push(p);
      else merge(res, shapeDiff(script[k], walk[k], p));
    }
    return res;
  }
  if (so !== wo || script !== walk) res.changed.push({ path: path || "(root)", script: kindOf(script), walk: kindOf(walk) });
  return res;
}
const kindOf = (s) => (Array.isArray(s) ? "array" : s && typeof s === "object" ? "object" : s);
function merge(into, from) {
  into.added.push(...from.added);
  into.removed.push(...from.removed);
  into.changed.push(...from.changed);
}

const byName = (list) => {
  const m = new Map();
  for (const r of list) {
    if (!m.has(r.operationName)) m.set(r.operationName, []);
    m.get(r.operationName).push(r);
  }
  return m;
};
const firstOccurrence = (list) => [...new Set(list.map((r) => r.operationName))];

/** Longest common subsequence of two name lists (small lists: one journey). */
function lcs(a, b) {
  const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { out.push(a[i]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
  }
  return out;
}

/** One group: the differences between the script's calls and the walk's. */
export function diffGroup(group, walkCalls, scriptCalls, scriptDocs = {}) {
  const diffs = [];
  const push = (d) => diffs.push({ group, ...d });
  const walk = byName(walkCalls);
  const script = byName(scriptCalls);
  let added = [...walk.keys()].filter((n) => !script.has(n));
  let removed = [...script.keys()].filter((n) => !walk.has(n));

  // Renamed: an added and a removed operation of one type selecting the same root fields.
  for (const a of [...added]) {
    const wa = normalizeDocument(walk.get(a)[0].query);
    if (!wa.ok || !wa.rootFields.length) continue;
    const match = removed.find((r) => {
      const sr = normalizeDocument(scriptDocs[r] || "");
      return sr.ok && sr.type === wa.type && sr.rootFields.join() === wa.rootFields.join();
    });
    if (!match) continue;
    push({ kind: "renamed", op: a, from: match, fixability: FIX.MECHANICAL, message: `${match} → ${a}: the page sends the same ${wa.rootFields.join(", ")} under a new name`, fix: { type: "rename", from: match, operationName: a, text: wa.text } });
    added = added.filter((x) => x !== a);
    removed = removed.filter((x) => x !== match);
  }
  for (const a of added) {
    push({ kind: "added", op: a, fixability: FIX.WIRING, documentExists: a in scriptDocs, calls: walk.get(a).length, message: `the page calls ${a} in this journey (${walk.get(a).length}×); the script does not — the call is wired in requests/ or journaled as not applied` });
  }
  for (const r of removed) {
    const ops = [...new Set(script.get(r).map((c) => c.op))];
    push({ kind: "removed", op: r, scriptOps: ops, fixability: FIX.MECHANICAL, message: `the script calls ${ops.join(", ")}; the page no longer does in this journey`, fix: { type: "remove-call", ops } });
  }

  for (const [name, wcalls] of walk) {
    if (!script.has(name)) continue;
    const scalls = script.get(name);
    // Documents: once per operation.
    const walkDocs = new Map();
    for (const c of wcalls) {
      const n = normalizeDocument(c.query);
      walkDocs.set(n.ok ? n.text : `!${c.query}`, n);
    }
    const scriptDoc = normalizeDocument(scriptDocs[name] ?? "");
    if (walkDocs.size > 1) {
      push({ kind: "different-documents", op: name, fixability: FIX.WIRING, count: walkDocs.size, message: `the page sends ${walkDocs.size} different documents under the name ${name} — one request class per document, wired in requests/` });
    } else {
      const w = [...walkDocs.values()][0];
      if (!w.ok) push({ kind: "selection-set-changed", op: name, fixability: FIX.WIRING, message: `the page's ${name} document does not parse (${w.error})` });
      else if (!scriptDoc.ok) push({ kind: "selection-set-changed", op: name, fixability: FIX.MECHANICAL, message: `the script's graphql/${name}.graphql ${scriptDocs[name] === undefined ? "is missing" : `does not parse (${scriptDoc.error})`}; the page's document replaces it`, fix: { type: "document", operationName: name, text: w.text } });
      else if (w.text !== scriptDoc.text) {
        const fix = { type: "document", operationName: name, text: w.text };
        if (w.selection !== scriptDoc.selection || w.type !== scriptDoc.type) push({ kind: "selection-set-changed", op: name, fixability: FIX.MECHANICAL, message: `${name}: the page selects different fields than graphql/${name}.graphql — the request's cost changed`, fix });
        if (w.varDefs !== scriptDoc.varDefs) push({ kind: "variables-changed", op: name, source: "document", fixability: FIX.MECHANICAL, message: `${name}: variable definitions (${scriptDoc.varDefs || "none"}) → (${w.varDefs || "none"})`, fix });
        if (w.selection === scriptDoc.selection && w.type === scriptDoc.type && w.varDefs === scriptDoc.varDefs) push({ kind: "selection-set-changed", op: name, fixability: FIX.MECHANICAL, message: `${name}: the document differs (operation name or directives)`, fix });
      }
    }
    // Variables and headers: per call, paired by order in the journey.
    const pairs = Math.min(wcalls.length, scalls.length);
    const seenVar = new Set();
    for (let i = 0; i < pairs; i++) {
      const s = scalls[i];
      const w = wcalls[i];
      const d = shapeDiff(s.variables, w.variables);
      const topRemoved = d.removed.filter((p) => !/[.[]/.test(p));
      const nested = d.removed.filter((p) => /[.[]/.test(p));
      const key = JSON.stringify([s.op, d]);
      if ((d.added.length || d.removed.length || d.changed.length) && !seenVar.has(key)) {
        seenVar.add(key);
        const person = d.added.length || d.changed.length || nested.length;
        const parts = [d.removed.length && `the script also sends ${d.removed.join(", ")}`, d.added.length && `the page also sends ${d.added.join(", ")}`, d.changed.length && `shape changed: ${d.changed.map((c) => `${c.path} ${c.script}→${c.walk}`).join(", ")}`].filter(Boolean);
        push({
          kind: "variables-changed", op: name, scriptOp: s.op, call: i + 1, source: "request", fixability: person ? FIX.WIRING : FIX.MECHANICAL,
          added: d.added, removed: d.removed, changed: d.changed,
          message: `${s.op} (call ${i + 1}): ${parts.join("; ")}${person ? " — a new or retyped value has to come from the journey" : ""}`,
          ...(person ? {} : { fix: { type: "remove-variables", op: s.op, keys: topRemoved } }),
        });
      }
    }
    if (wcalls.length !== scalls.length) {
      push({ kind: "call-count", op: name, fixability: FIX.NOTE, message: `${name}: ${wcalls.length}× in the walk, ${scalls.length}× in the script (${[...new Set(scalls.map((c) => c.op))].join(", ")})` });
    }
    const hw = wcalls[0].headers || {};
    const hs = scalls[0].headers || {};
    // The script's headers are not read from its files (k6.config.js holds one set for every request): compared
    // only when the script side carries them.
    if (Object.keys(hs).length) for (const h of new Set([...Object.keys(hw), ...Object.keys(hs)].filter(isComparedHeader))) {
      // Names and same/different only — a header value never reaches compare.json, a summary or a PR body.
      if ((hw[h] ?? null) === (hs[h] ?? null)) continue;
      const state = !(h in hs) ? "sent by the page only" : !(h in hw) ? "sent by the script only" : "different values";
      push({ kind: "header", op: name, header: h, state, fixability: FIX.NOTE, message: `${name}: header ${h} — ${state}` });
    }
  }

  // Order: first occurrences of the operations both sides call; what falls outside their LCS is out of order.
  const common = new Set([...walk.keys()].filter((n) => script.has(n)));
  const wo = firstOccurrence(walkCalls).filter((n) => common.has(n));
  const so = firstOccurrence(scriptCalls).filter((n) => common.has(n));
  const keep = new Set(lcs(wo, so));
  const moved = wo.filter((n) => !keep.has(n));
  if (moved.length) push({ kind: "order", ops: moved, fixability: FIX.NOTE, message: `order differs for ${moved.join(", ")} (page: ${wo.join(" → ")}; script: ${so.join(" → ")})` });
  return diffs;
}

/**
 * The whole comparison.
 * @param {{ walk: Record<string, object[]>, script: Record<string, object[]>, scriptDocs: Record<string,string>, outside?: string[] }} input
 */
export function compareScriptToWalk({ walk = {}, script = {}, scriptDocs = {}, outside = [] }) {
  const groups = {};
  const differences = [];
  const notes = [];
  for (const g of [...new Set([...Object.keys(walk), ...Object.keys(script)])].sort()) {
    if (!walk[g]) { notes.push(`${g}: in model.json but not walked — not compared`); continue; }
    if (!script[g]) { notes.push(`${g}: walked but model.json has no such group with a share — not compared`); continue; }
    const d = diffGroup(g, walk[g], script[g], scriptDocs);
    groups[g] = { walkCalls: walk[g].length, scriptCalls: script[g].length, differences: d.length };
    differences.push(...d);
  }
  const count = (f) => differences.filter((d) => d.fixability === f).length;
  const summary = { mechanical: count(FIX.MECHANICAL), wiring: count(FIX.WIRING), notes: count(FIX.NOTE) };
  summary.change = summary.wiring ? FIX.WIRING : summary.mechanical ? FIX.MECHANICAL : "none";
  return { schemaVersion: 1, kind: "vc-loadtest-script-compare", groups, differences, summary, notes, outside: [...new Set(outside)] };
}
