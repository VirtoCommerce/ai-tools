// scripts/lib/branch-rules.mjs — what a sprint branch may change in harness v2, judged by MEANING (D-063, D-071,
// knowledge/harness-rules.md).
//
// The script update and the smokes run on `loadtest/sprint-<NN-NN>` before anything is merged, and the CI job gets the
// repository's secrets. knowledge/harness-rules.md is the one normative list of the harness's zones; this module is
// its code and restates none of its reasons. classifyBranchDiff() takes the texts of the changed files at the base
// (the merge-base with the default branch) and on the branch, and returns every change with its zone and class, and
// the refusals. checkOracle() keeps every entry of every checks() of the base's operations/*.ts. Pure: texts in, data
// out; nothing here reads a file, runs the branch's code or holds a secret.
import { grammarRefusals } from "./sprint-grammar.mjs";

export const SPRINT_BRANCH_RE = /^loadtest\/sprint-([0-9]{2}-[0-9]{2})$/;
export const SPRINT_RE = /^[0-9]{2}-[0-9]{2}$/;
export const LOAD_TESTS = "K6_Platform/load-tests/";
export const MODEL_JSON = `${LOAD_TESTS}model.json`;
export const MAIN_TS = `${LOAD_TESTS}main.ts`;
export const OPERATIONS_DIR = `${LOAD_TESTS}operations/`;
/** The base class of every operation: the core's contract, not a sprint's. */
export const OPERATION_BASE = `${OPERATIONS_DIR}GraphQLOperation.ts`;
/** The script zone: free on the branch, by the HAR. */
export const SCRIPT_PREFIXES = Object.freeze(["graphql/", "operations/", "domain/"].map((p) => `${LOAD_TESTS}${p}`));
export const PAGES_DIR = `${LOAD_TESTS}pages/`;
export const JOURNEYS_DIR = `${LOAD_TESTS}journeys/`;
/** Where a sprint branch's code may import from (relative imports only). */
export const IMPORTABLE = Object.freeze(["operations/", "domain/", "pages/", "journeys/", "core/"].map((p) => `${LOAD_TESTS}${p}`));
/** Never on a sprint branch: the branch reaches CI with the secrets before any review. */
export const INFRA = Object.freeze([/^\.github\//, /(^|\/)pipeline\//, /(^|\/)Dockerfile[^/]*$/, /(^|\/)docker-compose[^/]*$/]);
/** The harness's own code: a person's PR only. */
const CORE = Object.freeze([OPERATION_BASE, MAIN_TS]);
const CORE_DIRS = Object.freeze(["core/", "lib/"].map((p) => `${LOAD_TESTS}${p}`));
/** The tooling of the harness folder. */
const TOOLING = /^K6_Platform\/load-tests\/(package(-lock)?\.json|tsconfig[^/]*\.json)$/;
/** The old script (v1): gone in v2, never brought back by a sprint branch. */
export const V1_PATHS = Object.freeze(["requests/", "scenarios/", "workflows/", "k6.config.js", "lib/utils.js", "lib/steps.js", "main.js"].map((p) => `${LOAD_TESTS}${p}`));
/** model.json keys a branch may change (`*` = any group / profile); methodology.think gains keys separately. */
const MODEL_FREE = [["groups", "*", "requestMap"], ["groups", "*", "steps"], ["thresholds", "*", "operations"], ["thresholds", "*", "_carriedOver"]];
export const THRESHOLDS_DERIVED = "thresholds are derived, never written by the script update";
export const NOT_V2 = "harness is not v2";

export const sprintBranch = (sprint) => `loadtest/sprint-${sprint}`;
export const sprintOfBranch = (branch) => (SPRINT_BRANCH_RE.exec(String(branch || "")) || [])[1] || null;
export const reportsPrefix = (sprint) => `${LOAD_TESTS}reports/${sprint}/`;

/** The paths `fix` stages: every zone a sprint branch may change (the report folder of this sprint only). */
export function zonePaths(sprint) {
  return [...SCRIPT_PREFIXES, PAGES_DIR, JOURNEYS_DIR, MODEL_JSON, ...(sprint ? [reportsPrefix(sprint)] : [])];
}
/** The paths whose diff the before/after page shows: every zone but the report folder itself. */
export const changePaths = () => zonePaths(null);

/**
 * Why a base is not a v2 harness, or null when it is (D-071: `fix` stops on such a base). Pure.
 * @param {{ hasMainTs: boolean, hasOperationBase: boolean, modelText: string|null }} base
 */
export function notV2Reason({ hasMainTs, hasOperationBase, modelText }) {
  const missing = [];
  if (!hasMainTs) missing.push("main.ts");
  if (!hasOperationBase) missing.push("operations/GraphQLOperation.ts");
  let model = null;
  try { model = JSON.parse(modelText || "null"); } catch { model = null; }
  if (!model || !model.methodology) missing.push("model.json methodology");
  return missing.length ? `${NOT_V2}: the base has no ${missing.join(", ")} — vc-loadtest 0.5.0 updates only the TypeScript harness (harness v2)` : null;
}

// ── source helpers ──

/**
 * The source with its `// …` and `/* … *\/` comments blanked: every comment character becomes a space (line breaks
 * kept), so offsets into the result are offsets into the source. String literals ('…', "…", `…`) are kept as they are.
 */
export function stripComments(src) {
  let out = "";
  const blank = (t) => t.replace(/[^\n]/g, " ");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); const to = e === -1 ? src.length : e; out += blank(src.slice(i, to)); i = to - 1; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); const to = e === -1 ? src.length : e + 2; out += blank(src.slice(i, to)); i = to - 1; continue; }
    if (c === '"' || c === "'" || c === "`") {
      const start = i;
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
      out += src.slice(start, i + 1);
      continue;
    }
    out += c;
  }
  return out;
}

/** Index of the bracket closing the one at `open` ("(", "{" or "["), strings and comments skipped; -1 if never closed. */
export function closeOf(src, open) {
  const pairs = { "(": ")", "{": "}", "[": "]" };
  if (!pairs[src[open]]) return -1;
  const stack = [];
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); if (e === -1) return -1; i = e; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); if (e === -1) return -1; i = e + 1; continue; }
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (")}]".includes(c)) {
      if (stack.pop() !== c) return -1;
      if (!stack.length) return i;
    }
  }
  return -1;
}

const balanced = (src, open) => { const e = closeOf(src, open); return e === -1 ? null : src.slice(open, e + 1); };
const squash = (s) => s.replace(/\s+/g, " ").trim();

/** The index of the "{" that opens a body after `from` — a type annotation's own "{…}", "(…)" and "<…>" skipped; -1 if none. */
export function bodyOpen(src, from) {
  let angle = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === "<") angle++;
    else if (c === ">" && src[i - 1] !== "=") angle = Math.max(0, angle - 1);
    else if (c === "{" && angle === 0) return i;
    else if (c === "{" || c === "(" || c === "[") {
      const e = closeOf(src, i);
      if (e === -1) return -1;
      i = e;
    } else if (c === ";" && angle === 0) return -1;
  }
  return -1;
}

/**
 * The classes of a TypeScript source: [{ name, extends, body, start, end, operation }] — `operation` is the full name an
 * operation class sends (`super('SearchProducts', 'Variation', …)` → SearchProducts_Variation), null otherwise. The
 * offsets are into the source (comments are blanked, not removed). Pure.
 */
export function tsClasses(source) {
  const src = stripComments(String(source || ""));
  const out = [];
  for (const m of src.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([A-Za-z_$][\w$.]*))?/g)) {
    const open = bodyOpen(src, m.index + m[0].length);
    if (open === -1) continue;
    const end = closeOf(src, open);
    if (end === -1) continue;
    const body = src.slice(open, end + 1);
    const s = /\bsuper\s*\(\s*(['"])([A-Za-z_$][\w$]*)\1(?:\s*,\s*(['"])([^'"]*)\3)?/.exec(body);
    out.push({ name: m[1], extends: m[2] || null, body, start: m.index, bodyFrom: open, end: end + 1, operation: s ? (s[4] ? `${s[2]}_${s[4]}` : s[2]) : null, opName: s ? s[2] : null, sub: s && s[4] ? s[4] : null });
  }
  return out;
}

/** Does a text hold `=>` outside every (…), […], {…} and <…>? A type annotation's own arrows are inside them. */
function topLevelArrow(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "=" && text[i + 1] === ">") { if (depth === 0) return true; i++; continue; }
    if ("([{<".includes(c)) depth++;
    else if (")]}>".includes(c)) depth = Math.max(0, depth - 1);
  }
  return false;
}

/** The body of a method declared in a class body (`name(…)…{ … }`, a return type skipped), with its offsets; null if absent. */
export function methodOf(body, name) {
  const re = new RegExp(`(^|[\\s;{}])${name}\\s*\\(`, "g");
  for (const m of body.matchAll(re)) {
    const paren = m.index + m[0].length - 1;
    const close = closeOf(body, paren);
    if (close === -1) return null;
    const between = body.slice(close + 1);
    if (!/^\s*(?::|\{)/.test(between)) continue; // a call, not a declaration
    const open = bodyOpen(body, close + 1);
    // An arrow after a call (`c ? f(a) : (b) => {`) is no declaration; one inside the return type
    // (`checks(): Record<string, (d: D) => boolean> {`) is part of a declaration.
    if (open === -1 || topLevelArrow(body.slice(close + 1, open))) continue;
    const end = closeOf(body, open);
    if (end === -1) return null;
    return { text: body.slice(open, end + 1), from: open, to: end + 1 };
  }
  return null;
}

/** The object literal a method body returns (`return { … }`), with its offsets inside the body; null if it returns none. */
export function returnedObject(methodBody) {
  const r = /\breturn\s*(?=\{)/.exec(methodBody);
  if (!r) return null;
  const from = r.index + r[0].length;
  const end = closeOf(methodBody, from);
  return end === -1 ? null : { text: methodBody.slice(from, end + 1), from, to: end + 1 };
}

/** Split the inside of an object or array literal at its top-level commas, with each part's offsets. Pure. */
export function topLevelParts(inner) {
  const parts = [];
  let depth = 0;
  let start = 0;
  const push = (to) => { const raw = inner.slice(start, to); const lead = raw.length - raw.trimStart().length; if (raw.trim()) parts.push({ text: raw.trim(), from: start + lead, to: start + lead + raw.trim().length }); };
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < inner.length && inner[i] !== c; i++) if (inner[i] === "\\") i++;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) { push(i); start = i + 1; }
  }
  push(inner.length);
  return parts;
}

/** Deep equality of JSON values, key order ignored. */
export function sameJson(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, k) => sameJson(x, b[k]));
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, n) => k === kb[n] && sameJson(a[k], b[k]));
}

// ── the zones ──

/** The zone of a path (knowledge/harness-rules.md §Zones). */
export function zoneOf(path, sprint) {
  if (INFRA.some((re) => re.test(path))) return "infrastructure";
  if (V1_PATHS.some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p))) return "v1";
  if (path === MODEL_JSON) return "model";
  if (CORE.includes(path) || CORE_DIRS.some((p) => path.startsWith(p))) return "core";
  if (TOOLING.test(path)) return "tooling";
  if (SCRIPT_PREFIXES.some((p) => path.startsWith(p))) return "script";
  if (path.startsWith(PAGES_DIR)) return "pages";
  if (path.startsWith(JOURNEYS_DIR)) return "journeys";
  if (path.startsWith(`${LOAD_TESTS}reports/`)) return sprint && path.startsWith(reportsPrefix(sprint)) ? "report" : "other-report";
  return "outside";
}

const kindOf = (b, h) => (b == null ? "added" : h == null ? "removed" : "changed");
const isCode = (p) => /\.(m?js|cjs|ts|mts|cts)$/.test(p);

/** Occurrences of each token a regex captures (group 1), comments stripped from code. */
function tokenCounts(text, re, code) {
  const m = new Map();
  for (const x of (code ? stripComments(text || "") : text || "").matchAll(re)) { const k = x[1].toLowerCase(); m.set(k, (m.get(k) || 0) + 1); }
  return m;
}
/** The tokens `after` has more of than `before` (a moved or reworded line that keeps its use is not new). */
const grown = (before, after, re, code) => { const b = tokenCounts(before, re, code); return [...tokenCounts(after, re, code)].filter(([k, n]) => n > (b.get(k) || 0)).map(([k]) => k); };
const URL_HOST = /\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/gi;

/** An address on another host than the storefront's, gained by any file of the branch (counted per host). A hint, not
 * a wall: an address built from parts ('https:/' + '/host') is not seen; what stops a send is that only the core sends
 * (knowledge/harness-rules.md §No way out for a secret). */
export function secretRefusals(path, before, after, storefrontHost) {
  const own = String(storefrontHost || "").toLowerCase();
  return grown(before, after, URL_HOST, isCode(path))
    .filter((h) => !own || h !== own)
    .map((h) => `${path}: a new address on ${h} — the branch may call only the storefront (${storefrontHost || "model.json environment.storefrontUrl unreadable"})`);
}

/**
 * The code rules of the sprint zone (D-071) on a changed .ts/.js file of operations/, domain/, pages/, journeys/: the
 * WHOLE file on the branch is read against an allowlist of syntax (lib/sprint-grammar.mjs, knowledge/harness-rules.md
 * §The sprint zone's code) — relative imports into the zones and core/ only, declared names and a few globals only, no
 * computed access but x[0], open() only of '../graphql/<Name>.graphql', think.pause() of a methodology.think name,
 * rng.chance() of a methodology chance, in journeys/ no number but 0 and 1. A removed file has nothing to judge. Pure.
 * @param {string} path  the full path (K6_Platform/load-tests/…)
 * @param {string|null} _before  the text at the base (unused: the whole file on the branch is judged)
 * @param {string|null} after  the text on the branch
 * @param {{ think?: string[]|null }} [opts]  think: the branch's methodology.think names (null = unreadable)
 */
export function sprintCodeRefusals(path, _before, after, { think = null } = {}) {
  if (!isCode(path) || after == null) return [];
  return grammarRefusals(path, after, { loadTests: LOAD_TESTS, importable: IMPORTABLE, think, journeys: path.startsWith(JOURNEYS_DIR) });
}

/**
 * The allowlist over every sprint-zone code file of a harness tree (path → text, paths under K6_Platform/load-tests/):
 * what `script-check.mjs grammar` runs after a harness change. The base's own code must pass it, or a sprint branch that
 * touches such a file is refused. Pure.
 * @returns {{ checked: string[], refusals: string[] }}
 */
export function zoneGrammarRefusals(files, { think = null } = {}) {
  const checked = Object.keys(files || {}).filter((p) => ["script", "pages", "journeys"].includes(zoneOf(p, null)) && isCode(p)).sort();
  return { checked, refusals: checked.flatMap((p) => sprintCodeRefusals(p, null, files[p], { think })) };
}

// ── model.json ──

const keyPath = (parts) => parts.join(".");
const matches = (pattern, parts) => pattern.length === parts.length && pattern.every((p, k) => p === "*" || p === parts[k]);
const isFree = (parts) => MODEL_FREE.some((p) => matches(p, parts));
const isThink = (parts) => parts.length === 2 && parts[0] === "methodology" && parts[1] === "think";

/** Every key path where two model.json values differ, outside the free keys (deep; key order ignored). */
function modelDiffs(a, b, parts = [], out = []) {
  if (isFree(parts)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      // methodology.think may GAIN a name (a new pause, critical: load); a removed or changed one is refused.
      if (isThink(parts) && !(k in a) && !k.startsWith("_")) continue;
      if (!(k in a) || !(k in b)) { if (!isFree([...parts, k])) out.push(keyPath([...parts, k])); }
      else modelDiffs(a[k], b[k], [...parts, k], out);
    }
    return out;
  }
  if (!sameJson(a, b)) out.push(keyPath(parts) || "(the whole file)");
  return out;
}

const fmtLimit = (v) => (v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ") : String(v));
const opsOf = (model) => new Set(Object.values((model && model.groups) || {}).flatMap((g) => Object.values(g.requestMap || {}).flat()));
const thinkOf = (model) => (model && model.methodology && model.methodology.think && typeof model.methodology.think === "object" ? model.methodology.think : {});
const isRange = (r) => Array.isArray(r) && r.length === 2 && r.every((n) => Number.isInteger(n) && n >= 0) && r[0] <= r[1];

/** model.json base vs branch → changes, refusals and the tables the report and the PR show. Pure. */
export function classifyModel(baseText, branchText) {
  const changes = [];
  const refusals = [];
  const out = { changes, refusals, steps: {}, thresholds: [], newOps: [], delays: [], base: null, branch: null };
  let base;
  let head;
  try { base = JSON.parse(baseText); head = JSON.parse(branchText); } catch (e) { refusals.push(`model.json does not parse as JSON (${e.message})`); return out; }
  out.base = base;
  out.branch = head;
  for (const k of modelDiffs(base, head)) {
    refusals.push(k.startsWith("methodology")
      ? `model.json ${k} changed — in methodology a sprint branch may only ADD a methodology.think entry (a new pause); every other load lever is a person's PR (knowledge/harness-rules.md)`
      : `model.json ${k} changed — a sprint branch may change only groups.*.requestMap, groups.*.steps, thresholds.*.operations, thresholds.*._carriedOver and add a methodology.think entry (knowledge/harness-rules.md)`);
  }
  // methodology.think: every pause listed; a new one is an estimate (critical: load; the modelVersion hash moves).
  const bt = thinkOf(base);
  const ht = thinkOf(head);
  const range = (r) => (Array.isArray(r) ? { min: r[0] ?? null, max: r[1] ?? null } : { min: null, max: null });
  for (const k of Object.keys(ht).filter((x) => !x.startsWith("_"))) {
    if (k in bt) { out.delays.push({ name: k, ...range(ht[k]), status: "existing", note: "" }); continue; }
    if (!isRange(ht[k])) { refusals.push(`model.json methodology.think.${k} must be [min, max] whole seconds, min <= max`); continue; }
    const r = range(ht[k]);
    out.delays.push({ name: k, ...r, status: "new", note: "", estimate: true });
    changes.push({ zone: "pauses", path: `model.json#methodology.think.${k}`, kind: "added", class: "critical", critical: "load", detail: `${k}: ${r.min}–${r.max} s, an estimate — in the modelVersion hash: a new history line` });
  }
  for (const g of Object.keys(head.groups || {})) {
    const bg = (base.groups || {})[g];
    const hg = head.groups[g];
    if (!bg) continue; // a new group is refused above
    if (!sameJson(bg.steps, hg.steps)) changes.push({ zone: "group-steps", path: `model.json#groups.${g}.steps`, kind: "changed", class: "critical", critical: "comparability", detail: `${g} steps: ${(bg.steps || []).join(" → ")}  ⇒  ${(hg.steps || []).join(" → ")}` });
    if (!sameJson(bg.requestMap, hg.requestMap)) {
      const bm = bg.requestMap || {};
      const hm = hg.requestMap || {};
      const parts = [];
      for (const s of new Set([...Object.keys(bm), ...Object.keys(hm)])) {
        const add = (hm[s] || []).filter((o) => !(bm[s] || []).includes(o));
        const rem = (bm[s] || []).filter((o) => !(hm[s] || []).includes(o));
        if (add.length || rem.length) parts.push(`${s}: ${[...add.map((o) => `+${o}`), ...rem.map((o) => `-${o}`)].join(" ")}`);
      }
      changes.push({ zone: "step-map", path: `model.json#groups.${g}.requestMap`, kind: "changed", class: "critical", critical: "comparability", detail: `${g} — ${parts.join("; ") || "the order of the operations"}` });
    }
    out.steps[g] = { before: { steps: bg.steps || [], requestMap: bg.requestMap || {} }, after: { steps: hg.steps || [], requestMap: hg.requestMap || {} } };
  }
  // thresholds.<profile>.operations: a rename carries the same number (written in _carriedOver), a removal drops one;
  // a new or changed number is never written here.
  const baseOps = opsOf(base);
  const headOps = opsOf(head);
  for (const p of Object.keys(head.thresholds || {})) {
    const btp = (base.thresholds || {})[p];
    const htp = head.thresholds[p];
    if (!btp || !htp || typeof htp !== "object" || typeof btp !== "object" || (!htp.operations && !btp.operations)) continue;
    const bo = btp.operations || {};
    const ho = htp.operations || {};
    const co = htp._carriedOver || {};
    const bco = btp._carriedOver || {};
    if (typeof co !== "object" || Array.isArray(co)) { refusals.push(`model.json thresholds.${p}._carriedOver must be an object { "<new name>": "<old name>" }`); continue; }
    const removed = Object.keys(bo).filter((o) => !(o in ho));
    const added = Object.keys(ho).filter((o) => !(o in bo));
    const used = new Set();
    for (const o of Object.keys(ho)) if (o in bo && !sameJson(bo[o], ho[o])) refusals.push(`model.json thresholds.${p}.operations.${o}: ${fmtLimit(bo[o])} → ${fmtLimit(ho[o])} — ${THRESHOLDS_DERIVED}`);
    for (const o of added) {
      const old = co[o];
      if (old === undefined) {
        const twin = removed.find((r) => sameJson(bo[r], ho[o]));
        refusals.push(twin
          ? `model.json thresholds.${p}.operations: ${twin} → ${o} renamed without _carriedOver — write "${o}": "${twin}" in thresholds.${p}._carriedOver`
          : `model.json thresholds.${p}.operations.${o}: a new number (${fmtLimit(ho[o])}) — ${THRESHOLDS_DERIVED}; a new operation stays without a threshold`);
        continue;
      }
      if (!removed.includes(old) || !sameJson(bo[old], ho[o])) { refusals.push(`model.json thresholds.${p}.operations.${o}: _carriedOver names ${old}, but ${removed.includes(old) ? `its number was ${fmtLimit(bo[old])}, not ${fmtLimit(ho[o])}` : `${old} is not a threshold this branch removed`} — ${THRESHOLDS_DERIVED}`); continue; }
      used.add(old);
      changes.push({ zone: "thresholds", path: `model.json#thresholds.${p}.operations.${o}`, kind: "changed", class: "critical", critical: "thresholds", detail: `${old} → ${o}: renamed — carried over, re-derive (${fmtLimit(ho[o])})` });
      out.thresholds.push({ profile: p, op: o, from: old, before: bo[old], after: ho[o], action: "renamed — carried over, re-derive" });
    }
    for (const [n, o] of Object.entries(co)) {
      if (n in bco && bco[n] === o) continue; // carried over by an earlier sprint and merged: unchanged
      if (!added.includes(n)) refusals.push(`model.json thresholds.${p}._carriedOver names ${n} ← ${o}, which this branch did not rename`);
    }
    for (const r of removed.filter((x) => !used.has(x))) {
      // Only the threshold of an operation the storefront dropped goes: one the script still sends keeps it.
      if (headOps.has(r)) { refusals.push(`model.json thresholds.${p}.operations.${r} removed while the step map still sends ${r} — a threshold goes only with its operation`); continue; }
      changes.push({ zone: "thresholds", path: `model.json#thresholds.${p}.operations.${r}`, kind: "removed", class: "critical", critical: "thresholds", detail: `${r}: removed (gone from the storefront)` });
      out.thresholds.push({ profile: p, op: r, before: bo[r], after: null, action: "removed" });
    }
    // Operations the branch's step map adds that no threshold judges: the overall threshold judges them.
    for (const o of [...headOps].filter((x) => !baseOps.has(x) && !(x in ho)).sort()) {
      if (!out.newOps.includes(o)) out.newOps.push(o);
      out.thresholds.push({ profile: p, op: o, before: null, after: null, action: "new — unjudged" });
    }
  }
  return out;
}

// ── the whole branch ──

/**
 * The variants an operations/*.ts text declares (harness Rule 5, D-078/D-079): full name → its form literal with the
 * whitespace removed ("" for a document variant). A variant added, removed or with another form decides which series a
 * request lands in — never the agent's choice. Pure.
 */
export function variantForms(text) {
  const out = {};
  for (const c of tsClasses(text)) {
    if (!c.operation || !c.operation.includes("_")) continue;
    const m = /\breadonly\s+form\b[^=;]*=\s*/.exec(c.body);
    let form = "";
    if (m) {
      const at = m.index + m[0].length;
      const end = c.body[at] === "{" ? closeOf(c.body, at) : -1;
      form = end === -1 ? c.body.slice(at, c.body.indexOf(";", at)) : c.body.slice(at, end + 1);
      form = form.replace(/\s+/g, "");
    }
    out[c.operation] = form;
  }
  return out;
}

/** The variant changes between two texts of one operations/*.ts file: [detail], empty when none. Pure. */
export function variantChanges(before, after) {
  const b = variantForms(before || "");
  const a = variantForms(after || "");
  const out = [];
  for (const n of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()) {
    if (!(n in a)) out.push(`variant ${n} removed`);
    else if (!(n in b)) out.push(`variant ${n} added${a[n] ? ` with form ${a[n]}` : ""}`);
    else if (a[n] !== b[n]) out.push(`variant ${n}'s form ${b[n] || "(document)"} → ${a[n] || "(document)"}`);
  }
  return out;
}

const ZONE_DETAIL = Object.freeze({
  pages: "a page decides which requests one user action sends, and in which step",
  journeys: "a journey decides the user's path — changed only when the storefront changed it (the walks' HAR is the evidence)",
});

/**
 * The sprint branch's diff, judged by meaning.
 * @param {Record<string, string|null>} baseFiles    path → text at the merge-base (null or missing = not there)
 * @param {Record<string, string|null>} branchFiles  path → text on the branch
 *   Every changed path must be in one of the two; model.json should be in both (unchanged is fine): its storefront
 *   host is the only one the branch may call, its methodology.think the pauses the code may name, and a base model
 *   without `methodology` is not harness v2. A report file's text may be "" (only its name is judged).
 * @param {{ sprint?: string|null, versionsOf?: (model: object) => { modelVersion: string, profiles: Record<string,string> } }} [opts]
 *   versionsOf: the harness's own hash (lib/model.js modelVersionInput + canonical); left out where the harness's code
 *   must not run.
 * @returns {{ changes: Array<{zone, path, kind, class, critical, detail}>, refusals: string[], versions: object|null, steps: object, thresholds: object[], newOps: string[], delays: object[] }}
 */
export function classifyBranchDiff(baseFiles = {}, branchFiles = {}, { sprint = null, versionsOf = null } = {}) {
  const changes = [];
  const refusals = [];
  const result = { changes, refusals, versions: null, steps: {}, thresholds: [], newOps: [], delays: [] };
  const get = (m, p) => (Object.prototype.hasOwnProperty.call(m || {}, p) ? m[p] : null);
  const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
  const baseModel = parse(get(baseFiles, MODEL_JSON));
  const headModel = parse(get(branchFiles, MODEL_JSON)) || baseModel;
  if (baseModel && !baseModel.methodology) refusals.push(`${NOT_V2}: model.json at the base has no methodology — vc-loadtest 0.5.0 checks only the TypeScript harness`);
  let host = null;
  try { host = new URL((baseModel || headModel).environment.storefrontUrl).hostname; } catch { host = null; }
  const think = headModel ? Object.keys(thinkOf(headModel)).filter((k) => !k.startsWith("_")) : null;
  const paths = [...new Set([...Object.keys(baseFiles || {}), ...Object.keys(branchFiles || {})])].sort();
  for (const path of paths) {
    const b = get(baseFiles, path);
    const h = get(branchFiles, path);
    if (b === h) continue;
    const kind = kindOf(b, h);
    const zone = zoneOf(path, sprint);
    const short = path.startsWith(LOAD_TESTS) ? path.slice(LOAD_TESTS.length) : path;
    if (zone === "infrastructure") { refusals.push(`${path}: the workflow, the pipeline and the image never change on a sprint branch — it reaches CI with the secrets before any review`); continue; }
    if (zone === "core") { refusals.push(`${path}: the harness's core (core/, lib/, main.ts, operations/GraphQLOperation.ts) changes only through a person's PR`); continue; }
    if (zone === "tooling") { refusals.push(`${path}: the harness's tooling (package.json, tsconfig) changes only through a person's PR`); continue; }
    if (zone === "v1") { refusals.push(`${path}: a file of the old script (v1) — harness v2 has no ${short}, and a sprint branch never brings it back`); continue; }
    if (zone === "other-report") { refusals.push(`${path}: a sprint branch writes only its own reports/${sprint || "<NN-NN>"}/`); continue; }
    if (zone === "outside") { refusals.push(`${path}: outside every zone a sprint branch may change (knowledge/harness-rules.md)`); continue; }
    if (zone === "report") {
      if (isCode(path)) refusals.push(`${path}: a report folder holds no code`);
      else changes.push({ zone, path: short, kind, class: null, critical: null, detail: "the sprint's report" });
      continue;
    }
    if (zone === "model" && kind !== "changed") { refusals.push(`${path}: ${kind} — model.json is changed in place, never ${kind}`); continue; }
    refusals.push(...secretRefusals(short, b, h, host));
    if (zone === "script" || zone === "pages" || zone === "journeys") {
      refusals.push(...sprintCodeRefusals(path, b, h, { think }));
      if (zone === "script") {
        changes.push({ zone, path: short, kind, class: "script", critical: null, detail: kind });
        // A variant or its form (Rule 5) decides which series a request lands in: the owner's decision, not free script.
        const v = isCode(path) ? variantChanges(b, h) : [];
        if (v.length) changes.push({ zone: "variants", path: short, kind, class: "critical", critical: "comparability", detail: `${v.join("; ")} — which series a request lands in (harness Rule 5): the owner decides` });
      }
      else changes.push({ zone, path: short, kind, class: "critical", critical: "comparability", detail: `${short} ${kind} — ${ZONE_DETAIL[zone]}` });
      continue;
    }
    // zone === "model"
    const m = classifyModel(b, h);
    changes.push(...m.changes);
    refusals.push(...m.refusals);
    Object.assign(result, { steps: m.steps, thresholds: m.thresholds, newOps: m.newOps, delays: m.delays });
    if (versionsOf && m.base && m.branch) {
      try {
        const before = versionsOf(m.base);
        const after = versionsOf(m.branch);
        // D-088: a new history line is a change of the load (loadVersion) or of a profile — not of steps or requests.
        const profileMoved = Object.keys(after.profiles || {}).some((p) => before.profiles?.[p] !== after.profiles[p]);
        result.versions = { before, after, newHistoryLine: (before.loadVersion ?? before.modelVersion) !== (after.loadVersion ?? after.modelVersion) || profileMoved };
        for (const p of Object.keys(after.profiles || {})) if (before.profiles?.[p] !== after.profiles[p]) changes.unshift({ zone: "model", path: `model.json#profileVersion.${p}`, kind: "changed", class: "critical", critical: "comparability", detail: `profileVersion ${p} ${before.profiles?.[p]} → ${after.profiles[p]}` });
        if (before.loadVersion !== undefined && before.loadVersion !== after.loadVersion) changes.unshift({ zone: "model", path: "model.json#loadVersion", kind: "changed", class: "critical", critical: "comparability", detail: `loadVersion ${before.loadVersion} → ${after.loadVersion}: the load itself changed — new history line` });
        if (before.modelVersion !== after.modelVersion) changes.unshift({ zone: "model", path: "model.json#modelVersion", kind: "changed", class: "critical", critical: "comparability", detail: `modelVersion ${before.modelVersion} → ${after.modelVersion}${before.loadVersion !== undefined && before.loadVersion === after.loadVersion ? ": steps or requests changed — the history line continues (D-088)" : ": new history line"}` });
      } catch (e) {
        refusals.push(`model.json: its versions could not be computed with the harness's lib/model.js (${e.message})`);
      }
    }
  }
  return result;
}

/** The critical changes only, grouped by type (comparability, load, thresholds, security). */
export function criticalOf(result) {
  const out = {};
  for (const c of (result && result.changes) || []) if (c.class === "critical") (out[c.critical] ||= []).push(c);
  return out;
}

/** The paths whose texts classifyBranchDiff needs, among changed names: every one but the report folder's. */
export const textNeeded = (names, sprint) => (names || []).filter((n) => zoneOf(n, sprint) !== "report");

// ── the script's oracle: a check is never removed or loosened ──

/**
 * The script's oracle in one operations/*.ts source: every entry of every class's `checks()` returned object, as
 * `<Operation>: <entry>` — the super() name, else the class name — (comments stripped, whitespace collapsed) — so a comment-only edit is not a change of the oracle,
 * a new entry is welcome, and a removed or changed one is seen. A checks() that returns no object literal is one
 * fragment, its whole body. The core's own checks (200, noGraphQlErrors) live in core/, which a sprint never changes.
 */
export function extractChecks(source) {
  return checkEntries(source).map((e) => `${e.operation || e.className}: ${e.entry}`);
}

/** The oracle entries of one source with both of their owners: [{ className, operation, entry }]. Pure. */
function checkEntries(source) {
  const out = [];
  for (const c of tsClasses(source)) {
    const m = methodOf(c.body, "checks");
    if (!m) continue;
    const r = returnedObject(m.text);
    const add = (entry) => out.push({ className: c.name, operation: c.operation, opName: c.opName, sub: c.sub, entry: squash(entry) });
    if (!r) { add(`checks() ${m.text}`); continue; }
    for (const p of topLevelParts(r.text.slice(1, -1))) add(p.text);
  }
  return out;
}

/**
 * Every oracle fragment on the base branch must appear in the branch (a multiset over ALL operations/*.ts files).
 * @param {Record<string,string>} baseSources  the base branch's operations/*.ts, path → text
 * @param {Record<string,string>} headSources  the branch's, path → text
 * @param {{ replaced?: string[] }} [opts]  variants the walks no longer send (decisions.json forms.replaceable, D-081)
 * @returns {null | string}  null when none is removed or changed, else the refusal
 */
export function checkOracle(baseSources, headSources, { replaced = [] } = {}) {
  const all = (sources) => Object.entries(sources || {}).flatMap(([path, text]) => checkEntries(text).map((e) => ({ ...e, path })));
  // An entry is kept when the branch has the same entry under the same class OR the same operation: renaming one of
  // them (fix's mechanical rename turns super('Old') into super('New') and keeps the class) keeps the oracle;
  // renaming both at once is not told apart from a removal — but for a deleted variant, below.
  // A variant replaced by another (Rule 5, D-081: the storefront merged two calls into one, the old classes are
  // deleted): its entry is kept when the NEW variant carries it — a variant of the same operationName (read from
  // super(), never by splitting the name) whose class and operation the base did not have. Only when the old class is
  // gone entirely: an entry dropped from a class that stays is still a removal, and a sibling that already existed
  // never carries another's check. And only for a variant the walks no longer send: `replaced` = this sprint's
  // decisions.json `forms.replaceable` (unseen although every walk performed its steps; no list ⇒ nothing moves), and
  // only when the head no longer sends that operation from any class (a class renamed around the same super() keeps
  // its checks) — a variant the storefront still sends keeps its check.
  const head = all(headSources);
  const classesOf = (sources) => Object.values(sources || {}).flatMap((t) => tsClasses(t));
  const headClasses = new Set(classesOf(headSources).map((c) => c.name));
  const headOps = new Set(classesOf(headSources).map((c) => c.operation).filter(Boolean));
  const baseClasses = classesOf(baseSources);
  const baseNames = new Set(baseClasses.map((c) => c.name));
  const baseOps = new Set(baseClasses.map((c) => c.operation).filter(Boolean));
  const replacedOps = new Set(Array.isArray(replaced) ? replaced : []);
  const used = new Set();
  const lost = [];
  const base = all(baseSources);
  // Exact matches (same class AND same operation) first: a greedy class-or-operation match could take the entry another
  // base entry needs exactly, and refuse a branch that removed nothing.
  const exact = new Set();
  base.forEach((b, j) => {
    const k = head.findIndex((h, i) => !used.has(i) && h.entry === b.entry && h.className === b.className && h.operation === b.operation);
    if (k !== -1) { used.add(k); exact.add(j); }
  });
  for (const [j, b] of base.entries()) {
    if (exact.has(j)) continue;
    const moved = (h) => replacedOps.has(b.operation) && !headOps.has(b.operation) && !headClasses.has(b.className) && b.sub && h.sub && h.opName === b.opName && !baseNames.has(h.className) && !baseOps.has(h.operation);
    const k = head.findIndex((h, i) => !used.has(i) && h.entry === b.entry && (h.className === b.className || (b.operation && h.operation === b.operation)));
    if (k !== -1) { used.add(k); continue; }
    // Several deleted variants may merge into one: their equal entries all land on the new variant's one entry.
    if (head.some((h) => h.entry === b.entry && moved(h))) continue;
    const frag = `${b.operation || b.className}: ${b.entry}`;
    lost.push(`${b.path.split("/").pop()}: ${frag.length > 90 ? `${frag.slice(0, 90)}…` : frag}`);
  }
  return lost.length ? `the branch removes or changes ${lost.length} check(s) of the base branch's operations — ${lost.slice(0, 5).join(" | ")}${lost.length > 5 ? ` and ${lost.length - 5} more` : ""}: the checks() are the script's oracle, and a change the new behaviour would need there is a finding (D-052)` : null;
}

/** operations/*.ts paths among a list of changed names (the files whose oracle must be compared). */
export const oracleSources = (names) => (names || []).filter((n) => n.startsWith(OPERATIONS_DIR) && n.endsWith(".ts"));
