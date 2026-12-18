// scripts/script-check/diff.mjs — the script against the walk, per VU group. PURE: no file, no network — inputs in,
// one result out.
//
// Inputs: the walk's calls per group (har.mjs), the script's calls per group read from its files (script-files.mjs:
// model.json requestMap + the shapes operations' variables() return) and the script's documents per operation (graphql/<operationName>.graphql).
//
// Matching. The key is operationName. For an operation with variants (harness Rule 5: AddOrUpdateCartPayment_Init /
// _UpdateMethod / _UpdateAddress, GetCategory_Info / _Children / _Tree) the key is the VARIANT: each walk call carries
// the variant its form matched (forms.mjs, set by the caller as `variant`; null when no form or two forms took it —
// F1 / F2 in the triage, never paired here), each variant's calls meet the script's calls of that variant only, and
// its document is compared with the variant's own graphql file (`variants` = readForms().byOp). Calls of one key are
// paired by their order within the journey. Documents are compared once per operation and group, after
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
//                                                                                            operations/ and pages/)
//   removed                the script calls what the page no longer calls                     mechanical (but the call
//                                                                                            sits in pages/, so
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
// A note is reported in the summary and never blocks: the headers live in the harness's core (core/browser.ts, shared
// by every request; a person's PR, knowledge/harness-rules.md), and a browser fires a page's queries concurrently, so
// its order is not exact.
import { createHash } from "node:crypto";
import { Kind, parse, print, visit } from "graphql";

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

/**
 * A document's STRUCTURE: printed in the canonical form with the variable definitions dropped and every argument's
 * value replaced — what is left when values are set aside (Rule 5: a value never makes a difference). Pure.
 */
export function structureOf(text) {
  if (text == null) return null;
  try {
    const ast = visit(parse(String(text)), {
      OperationDefinition: (n) => ({ ...n, variableDefinitions: [] }),
      Argument: (n) => ({ ...n, value: { kind: Kind.VARIABLE, name: { kind: Kind.NAME, value: "_" } } }),
    });
    const n = normalizeDocument(print(ast));
    return n.ok ? n.text : print(ast);
  } catch {
    return String(text).replace(/\s+/g, " ").trim();
  }
}

/** Two documents equal but for their arguments' values and variable definitions. Pure. */
export const structureEqual = (a, b) => structureOf(a) === structureOf(b);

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
    // A spread in the script's literal (`{ shipment, ...command(s) }`, recorded as "...") cannot be read: a key the
    // walk sends and the literal does not name may come from it — not "added", and the spread itself not "removed".
    const spread = "..." in script;
    for (const k of new Set([...Object.keys(script), ...Object.keys(walk)])) {
      if (k === "...") continue;
      const p = path ? `${path}.${k}` : k;
      if (!(k in walk)) res.removed.push(p);
      else if (!(k in script)) { if (!spread) res.added.push(p); }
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

/**
 * The arguments of a document that hold a LITERAL value (a string or a number, not a variable): "field.field(arg)"
 * paths, aliases by their response key. The storefront inlines some values the script sends as variables (GetCategory's
 * category id): a document taken from the walk as it is would hard-code that value into graphql/. Pure.
 */
export function literalArguments(text) {
  let ast;
  try { ast = parse(String(text)); } catch { return []; }
  const out = [];
  const walkSel = (sel, path) => {
    for (const f of (sel && sel.selections) || []) {
      if (f.kind !== "Field") { if (f.selectionSet) walkSel(f.selectionSet, path); continue; }
      const p = `${path}${path ? "." : ""}${(f.alias || f.name).value}`;
      for (const a of f.arguments || []) if (["StringValue", "IntValue", "FloatValue"].includes(a.value.kind)) out.push(`${p}(${a.name.value})`);
      walkSel(f.selectionSet, p);
    }
  };
  for (const d of ast.definitions) if (d.selectionSet) walkSel(d.selectionSet, d.kind === "FragmentDefinition" ? `...${d.name.value}` : "");
  return out.sort();
}

/**
 * The arguments the walk's document fills with a literal where the script's binds a variable: [{ path, variable }]
 * ("category(id)", "categoryId"). A literal argument the script does not have at all is a new argument, not this. Pure.
 */
export function inlinedArguments(scriptText, walkText) {
  const lit = new Set(literalArguments(walkText));
  let ast;
  try { ast = parse(String(scriptText)); } catch { return []; }
  const out = new Map();
  const walkSel = (sel, path) => {
    for (const f of (sel && sel.selections) || []) {
      if (f.kind !== "Field") { if (f.selectionSet) walkSel(f.selectionSet, path); continue; }
      const p = `${path}${path ? "." : ""}${(f.alias || f.name).value}`;
      for (const a of f.arguments || []) if (a.value.kind === "Variable" && lit.has(`${p}(${a.name.value})`)) out.set(`${p}(${a.name.value})`, a.value.name.value);
      walkSel(f.selectionSet, p);
    }
  };
  for (const d of ast.definitions) if (d.selectionSet) walkSel(d.selectionSet, d.kind === "FragmentDefinition" ? `...${d.name.value}` : "");
  return [...out].map(([path, variable]) => ({ path, variable })).sort((x, y) => x.path.localeCompare(y.path));
}

/** The script's variables bound to arguments that the walk's document fills with a literal instead. Pure. */
export const inlinedVariables = (scriptText, walkText) => [...new Set(inlinedArguments(scriptText, walkText).map((x) => x.variable))].sort();

/** The walk calls and the script calls keyed by operationName, or by variant for an operation that has variants. */
function keyed(walkCalls, scriptCalls, variants) {
  const walk = new Map();
  const script = new Map();
  const unkeyed = new Map(); // operationName → walk calls no single variant took (F1 / F2 in the triage)
  const add = (m, k, c) => { if (!m.has(k)) m.set(k, []); m.get(k).push(c); };
  for (const c of walkCalls) {
    if (!variants[c.operationName]) add(walk, c.operationName, c);
    else if (c.variant) add(walk, c.variant, { ...c, operationName: c.variant, baseOperation: c.operationName });
    else add(unkeyed, c.operationName, c);
  }
  for (const c of scriptCalls) {
    if (variants[c.operationName]) add(script, c.op, { ...c, operationName: c.op, baseOperation: c.operationName });
    else add(script, c.operationName, c);
  }
  return { walk, script, unkeyed };
}

/** One group: the differences between the script's calls and the walk's. */
export function diffGroup(group, walkCalls, scriptCalls, scriptDocs = {}, variants = {}) {
  const diffs = [];
  const push = (d) => diffs.push({ group, ...d });
  const { walk, script, unkeyed } = keyed(walkCalls, scriptCalls, variants);
  const variantOf = new Map(Object.values(variants).flat().map((v) => [v.name, v]));
  // A variant's operation is the key it is declared under (its super() name), never its name cut at the first _.
  const opOfVariant = new Map(Object.entries(variants).flatMap(([op, vs]) => vs.map((v) => [v.name, op])));
  const baseOf = (k) => opOfVariant.get(k) ?? k;
  /** The document a key is compared with: a variant's own graphql file, else graphql/<operationName>.graphql. */
  const docOf = (k) => (variantOf.get(k) ? variantOf.get(k).document : scriptDocs[k]);
  const docFile = (k) => (variantOf.get(k) ? String(variantOf.get(k).documentFile).split(/[\\/]/).pop() : `${k}.graphql`);
  let added = [...walk.keys()].filter((n) => !script.has(n));
  let removed = [...script.keys()].filter((n) => !walk.has(n));
  // A variant the script sends and the walk did not, while the walk sent other forms of its operation (or forms no
  // variant declares): the walk may simply not have reached it (a product family, a configurable product) — a note,
  // never a removed call.
  for (const r of [...removed]) {
    if (!variantOf.has(r)) continue;
    const base = baseOf(r);
    if ([...walk.keys()].some((k) => baseOf(k) === base) || unkeyed.has(base)) {
      push({ kind: "variant-not-sent", op: r, operationName: base, fixability: FIX.NOTE, message: `${r}: the script sends it, the walk sent other forms of ${base} only — not reached, or no longer sent` });
      removed = removed.filter((x) => x !== r);
    }
  }

  // Renamed: an added and a removed operation of one type selecting the same root fields.
  for (const a of [...added]) {
    if (variantOf.has(a)) continue; // a declared variant the script does not send here: wiring below, never a rename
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
    if (variantOf.has(a)) {
      push({ kind: "added", op: a, operationName: baseOf(a), fixability: FIX.WIRING, documentExists: true, calls: walk.get(a).length, message: `the page sends ${a} (its declared form) ${walk.get(a).length}× in this journey; this group's script does not — wired in pages/ or journaled as not applied` });
      continue;
    }
    push({ kind: "added", op: a, fixability: FIX.WIRING, documentExists: a in scriptDocs, calls: walk.get(a).length, message: `the page calls ${a} in this journey (${walk.get(a).length}×); the script does not — the call is wired in operations/ and pages/ or journaled as not applied` });
  }
  for (const r of removed) {
    const ops = [...new Set(script.get(r).map((c) => c.op))];
    push({ kind: "removed", op: r, ...(variantOf.has(r) ? { operationName: baseOf(r) } : {}), scriptOps: ops, fixability: FIX.MECHANICAL, message: `the script calls ${ops.join(", ")}; the page no longer does in this journey`, fix: { type: "remove-call", ops } });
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
    const isVariant = variantOf.has(name);
    const file = docFile(name);
    const v = isVariant ? { operationName: baseOf(name) } : {};
    const scriptDoc = normalizeDocument(docOf(name) ?? "");
    // Which documents the page sent (hashed): a difference whose message names no document still names its change.
    const documents = [...walkDocs.keys()].map((t) => createHash("sha256").update(t).digest("hex").slice(0, 16)).sort();
    if (walkDocs.size > 1) {
      push({ kind: "different-documents", op: name, ...v, fixability: FIX.WIRING, count: walkDocs.size, documents, message: `the page sends ${walkDocs.size} different documents under the name ${name} — one operation class per document, wired in operations/` });
    } else {
      const w = [...walkDocs.values()][0];
      // Values the page inlines where the script passes a variable: the page's text would hard-code them (wiring).
      const inl = w.ok && scriptDoc.ok ? inlinedArguments(scriptDoc.text, w.text) : [];
      const inlined = inl.map((x) => x.path);
      // The same document but for the inlined values: the structure is equal AND the variable definitions are the
      // script's less the inlined ones (a variable renamed or retyped alongside is still a change).
      const keptDefs = () => {
        const names = new Set(inl.map((x) => x.variable));
        const defs = (d) => (d.varDefs ? d.varDefs.split(", ") : []);
        return defs(scriptDoc).filter((x) => !names.has(x.replace(/^\$(\w+).*$/, "$1"))).join(", ") === w.varDefs;
      };
      if (!w.ok) push({ kind: "selection-set-changed", op: name, ...v, fixability: FIX.WIRING, documents, message: `the page's ${name} document does not parse (${w.error})` });
      else if (!scriptDoc.ok) push({ kind: "selection-set-changed", op: name, ...v, fixability: FIX.MECHANICAL, message: `the script's graphql/${file} ${docOf(name) == null ? "is missing" : `does not parse (${scriptDoc.error})`}; the page's document replaces it`, fix: { type: "document", operationName: name, file, text: w.text } });
      else if (w.text !== scriptDoc.text && inlined.length && structureEqual(w.text, scriptDoc.text) && keptDefs()) {
        // Only the inlined values differ: the same document (Rule 5 — values never make a difference).
      } else if (w.text !== scriptDoc.text && inlined.length) {
        push({ kind: "selection-set-changed", op: name, ...v, fixability: FIX.WIRING, inlined, documents, message: `${name}: the page's document differs from graphql/${file} and inlines ${inlined.join(", ")}, which the script sends as variables — apply the change by hand, keeping the variables` });
      } else if (w.text !== scriptDoc.text) {
        const fix = { type: "document", operationName: name, file, text: w.text };
        if (w.selection !== scriptDoc.selection || w.type !== scriptDoc.type) push({ kind: "selection-set-changed", op: name, ...v, fixability: FIX.MECHANICAL, message: `${name}: the page selects different fields than graphql/${file} — the request's cost changed`, fix });
        if (w.varDefs !== scriptDoc.varDefs) push({ kind: "variables-changed", op: name, ...v, source: "document", fixability: FIX.MECHANICAL, message: `${name}: variable definitions (${scriptDoc.varDefs || "none"}) → (${w.varDefs || "none"})`, fix });
        if (w.selection === scriptDoc.selection && w.type === scriptDoc.type && w.varDefs === scriptDoc.varDefs) push({ kind: "selection-set-changed", op: name, ...v, fixability: FIX.MECHANICAL, message: `${name}: the document differs (operation name or directives)`, fix });
      }
    }
    // Variables and headers: per call, paired by order in the journey. A variable of the script's document that the
    // page inlines as a literal (GetCategory's categoryId) is the same value sent another way: not "removed".
    const inlinedVars = new Set(inlinedVariables(docOf(name) ?? "", wcalls[0].query));
    const pairs = Math.min(wcalls.length, scalls.length);
    const seenVar = new Set();
    for (let i = 0; i < pairs; i++) {
      const s = scalls[i];
      const w = wcalls[i];
      const d = shapeDiff(s.variables, w.variables);
      d.removed = d.removed.filter((p) => !inlinedVars.has(p));
      const topRemoved = d.removed.filter((p) => !/[.[]/.test(p));
      const nested = d.removed.filter((p) => /[.[]/.test(p));
      const key = JSON.stringify([s.op, d]);
      if ((d.added.length || d.removed.length || d.changed.length) && !seenVar.has(key)) {
        seenVar.add(key);
        const person = d.added.length || d.changed.length || nested.length;
        const parts = [d.removed.length && `the script also sends ${d.removed.join(", ")}`, d.added.length && `the page also sends ${d.added.join(", ")}`, d.changed.length && `shape changed: ${d.changed.map((c) => `${c.path} ${c.script}→${c.walk}`).join(", ")}`].filter(Boolean);
        push({
          kind: "variables-changed", op: name, ...v, scriptOp: s.op, call: i + 1, source: "request", fixability: person ? FIX.WIRING : FIX.MECHANICAL,
          added: d.added, removed: d.removed, changed: d.changed,
          message: `${s.op} (call ${i + 1}): ${parts.join("; ")}${person ? " — a new or retyped value has to come from the journey" : ""}`,
          ...(person ? {} : { fix: { type: "remove-variables", op: s.op, keys: topRemoved } }),
        });
      }
    }
    if (wcalls.length !== scalls.length) {
      push({ kind: "call-count", op: name, ...v, fixability: FIX.NOTE, message: `${name}: ${wcalls.length}× in the walk, ${scalls.length}× in the script (${[...new Set(scalls.map((c) => c.op))].join(", ")})` });
    }
    const hw = wcalls[0].headers || {};
    const hs = scalls[0].headers || {};
    // The script's headers are not read from its files (core/browser.ts holds one set for every request): compared
    // only when the script side carries them.
    if (Object.keys(hs).length) for (const h of new Set([...Object.keys(hw), ...Object.keys(hs)].filter(isComparedHeader))) {
      // Names and same/different only — a header value never reaches compare.json, a summary or a PR body.
      if ((hw[h] ?? null) === (hs[h] ?? null)) continue;
      const state = !(h in hs) ? "sent by the page only" : !(h in hw) ? "sent by the script only" : "different values";
      push({ kind: "header", op: name, ...v, header: h, state, fixability: FIX.NOTE, message: `${name}: header ${h} — ${state}` });
    }
  }

  // Order: first occurrences of the operations both sides call; what falls outside their LCS is out of order.
  const common = new Set([...walk.keys()].filter((n) => script.has(n)));
  const inOrder = (m) => [...m.values()].flat().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const wo = firstOccurrence(inOrder(walk)).filter((n) => common.has(n));
  const so = firstOccurrence(scriptCalls.map((c) => ({ ...c, operationName: variants[c.operationName] ? c.op : c.operationName }))).filter((n) => common.has(n));
  const keep = new Set(lcs(wo, so));
  const moved = wo.filter((n) => !keep.has(n));
  if (moved.length) push({ kind: "order", ops: moved, fixability: FIX.NOTE, message: `order differs for ${moved.join(", ")} (page: ${wo.join(" → ")}; script: ${so.join(" → ")})` });
  return diffs;
}

/**
 * The whole comparison.
 * @param {{ walk: Record<string, object[]>, script: Record<string, object[]>, scriptDocs: Record<string,string>, outside?: string[] }} input
 */
export function compareScriptToWalk({ walk = {}, script = {}, scriptDocs = {}, outside = [], variants = {} }) {
  const groups = {};
  const differences = [];
  const notes = [];
  for (const g of [...new Set([...Object.keys(walk), ...Object.keys(script)])].sort()) {
    if (!walk[g]) { notes.push(`${g}: in model.json but not walked — not compared`); continue; }
    if (!script[g]) { notes.push(`${g}: walked but model.json has no such group with a share — not compared`); continue; }
    const d = diffGroup(g, walk[g], script[g], scriptDocs, variants);
    groups[g] = { walkCalls: walk[g].length, scriptCalls: script[g].length, differences: d.length };
    differences.push(...d);
  }
  const count = (f) => differences.filter((d) => d.fixability === f).length;
  const summary = { mechanical: count(FIX.MECHANICAL), wiring: count(FIX.WIRING), notes: count(FIX.NOTE) };
  summary.change = summary.wiring ? FIX.WIRING : summary.mechanical ? FIX.MECHANICAL : "none";
  return { schemaVersion: 1, kind: "vc-loadtest-script-compare", groups, differences, summary, notes, outside: [...new Set(outside)] };
}
