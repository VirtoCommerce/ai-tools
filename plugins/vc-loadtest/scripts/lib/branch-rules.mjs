// scripts/lib/branch-rules.mjs — what a sprint branch may change, judged by MEANING (D-063, knowledge/harness-rules.md).
//
// The script update and the smokes run on `loadtest/sprint-<NN-NN>` before anything is merged, and the CI job gets the
// repository's secrets. knowledge/harness-rules.md is the one normative list of the harness's zones; this module is
// its code and restates none of its reasons. classifyBranchDiff() takes the texts of the changed files at the base
// (the merge-base with the default branch) and on the branch, and returns every change with its zone and class, and
// the refusals. checkOracle() keeps every check()/assertions() of the base's requests/*.js. Pure: texts in, data out;
// nothing here reads a file, runs the branch's code or holds a secret.

export const SPRINT_BRANCH_RE = /^loadtest\/sprint-([0-9]{2}-[0-9]{2})$/;
export const SPRINT_RE = /^[0-9]{2}-[0-9]{2}$/;
export const LOAD_TESTS = "K6_Platform/load-tests/";
export const REQUESTS_DIR = `${LOAD_TESTS}requests/`;
export const MODEL_JSON = `${LOAD_TESTS}model.json`;
export const K6_CONFIG = `${LOAD_TESTS}k6.config.js`;
export const UTILS_JS = `${LOAD_TESTS}lib/utils.js`;
/** The script zone: free on the branch, by the HAR. */
export const SCRIPT_PREFIXES = Object.freeze(["graphql/", "requests/", "scenarios/", "workflows/"].map((p) => `${LOAD_TESTS}${p}`));
/** Never on a sprint branch: the branch reaches CI with the secrets before any review. */
export const INFRA = Object.freeze([/^\.github\//, /(^|\/)pipeline\//, /(^|\/)Dockerfile[^/]*$/, /(^|\/)docker-compose[^/]*$/]);
/** The methodology's code: a person's PR only. */
export const METHOD_FILES = Object.freeze(["lib/model.js", "lib/metrics.js", "lib/steps.js", "lib/step-map.js", "main.js"].map((p) => `${LOAD_TESTS}${p}`));
/** model.json keys a branch may change (`*` = any group / profile). */
const MODEL_FREE = [["groups", "*", "requestMap"], ["groups", "*", "steps"], ["thresholds", "*", "operations"], ["thresholds", "*", "_carriedOver"]];
/** The k6.config.js conf keys a branch may change; everything else in the file must stay as the base has it. */
const CONFIG_FREE = Object.freeze(["delay", "logValidationErrors", "headers"]);
const NETWORK_MODULES = /from\s+['"](k6\/ws|k6\/net\/grpc|k6\/experimental\/[a-z-]*websocket[a-z-]*|k6\/experimental\/streams)['"]/;
const HTTP_CALL = /\bhttp\s*\.\s*(get|post|put|patch|del|head|options|request|batch|asyncRequest)\s*\(/g;
/** An address that STARTS with the storefront from conf.env and a "/": `${conf.env.X}/…` or conf.env.X + "/…". */
const ENV_BASED = /^(?:`\$\{\s*(?:ctx\.conf|ctx|conf)\.env\.[A-Za-z_$][\w$]*\s*\}\/|(?:ctx\.conf|ctx|conf)\.env\.[A-Za-z_$][\w$]*\s*\+\s*['"`]\/)/;
/** The one way the harness imports k6/http; any other binding (an alias, a named import) would hide calls from the check. */
const HTTP_IMPORT = /\bfrom\s+['"]k6\/http['"]|\bimport\s*\(\s*['"]k6\/http['"]/;
const HTTP_IMPORT_OK = /^import\s+http\s+from\s+['"]k6\/http['"];?$/;
export const THRESHOLDS_DERIVED = "thresholds are derived, never written by the script update";

export const sprintBranch = (sprint) => `loadtest/sprint-${sprint}`;
export const sprintOfBranch = (branch) => (SPRINT_BRANCH_RE.exec(String(branch || "")) || [])[1] || null;
export const reportsPrefix = (sprint) => `${LOAD_TESTS}reports/${sprint}/`;

/** The paths `fix` stages: every zone a sprint branch may change (the report folder of this sprint only). */
export function zonePaths(sprint) {
  return [...SCRIPT_PREFIXES, MODEL_JSON, K6_CONFIG, UTILS_JS, ...(sprint ? [reportsPrefix(sprint)] : [])];
}
/** The paths whose diff the before/after page shows: every zone but the report folder itself. */
export const changePaths = () => zonePaths(null);

// ── source helpers ──

/** The source without `// …` and `/* … *\/` comments; string literals ('…', "…", `…`) kept as they are. */
export function stripComments(src) {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); if (e === -1) break; i = e - 1; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); if (e === -1) break; i = e + 1; out += " "; continue; }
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
const tight = (s) => stripComments(String(s ?? "")).replace(/\s+/g, "");

/**
 * The top-level properties of the object literal whose "{" is at `open`: [{ key, keyAt, valueFrom, valueTo }] —
 * valueTo exclusive, before the separating comma. null when the object is not a plain, balanced literal. Pure.
 */
export function objectProps(src, open) {
  const end = closeOf(src, open);
  if (end === -1) return null;
  const props = [];
  let i = open + 1;
  const skip = () => {
    for (;;) {
      while (i < end && /[\s,]/.test(src[i])) i++;
      if (src[i] === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); i = e === -1 ? end : e; continue; }
      if (src[i] === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); i = e === -1 ? end : e + 2; continue; }
      return;
    }
  };
  for (skip(); i < end; skip()) {
    const short = /^([A-Za-z_$][\w$]*)\s*(?=,|$)/.exec(src.slice(i, end));
    if (short) { props.push({ key: short[1], keyAt: i, valueFrom: i, valueTo: i + short[1].length }); i += short[0].length; continue; } // `timeout,`
    const m = /^(?:([A-Za-z_$][\w$]*)|'([^'\\]*)'|"([^"\\]*)")\s*:/.exec(src.slice(i, end));
    if (!m) return null; // a spread, a method, a computed key: not a plain literal we can judge
    const keyAt = i;
    i += m[0].length;
    const valueFrom = i;
    for (; i < end; i++) {
      const c = src[i];
      if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); i = (e === -1 ? end : e) - 1; continue; }
      if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); i = (e === -1 ? end : e + 2) - 1; continue; }
      if (c === '"' || c === "'" || c === "`") { for (i++; i < end && src[i] !== c; i++) if (src[i] === "\\") i++; continue; }
      if ("({[".includes(c)) { const e = closeOf(src, i); if (e === -1) return null; i = e; continue; }
      if (c === ",") break;
    }
    props.push({ key: m[1] ?? m[2] ?? m[3], keyAt, valueFrom, valueTo: i });
  }
  return props;
}

/**
 * A strict literal parser for conf.delay: numbers, strings, objects, arrays, comments — nothing else (no identifier,
 * no call, no template): the branch's code is never run. Returns { value, comments } where comments[key] is the text of
 * the comments of that top-level key (inside its span, and a line comment right after it); throws on anything else.
 */
export function parseLiteral(text) {
  let i = 0;
  const comments = [];
  let topSpans = null;
  const ws = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith("//", i)) { const e = text.indexOf("\n", i); comments.push({ at: i, text: text.slice(i + 2, e === -1 ? text.length : e).trim() }); i = e === -1 ? text.length : e; continue; }
      if (text.startsWith("/*", i)) { const e = text.indexOf("*/", i + 2); if (e === -1) throw new Error("an unclosed comment"); comments.push({ at: i, text: text.slice(i + 2, e).trim() }); i = e + 2; continue; }
      return;
    }
  };
  const str = () => {
    const q = text[i++];
    let s = "";
    for (; i < text.length && text[i] !== q; i++) {
      if (text[i] === "\n") throw new Error("a line break in a string");
      if (text[i] === "\\") { i++; s += text[i] === "n" ? "\n" : text[i]; } else s += text[i];
    }
    if (text[i] !== q) throw new Error("an unclosed string");
    i++;
    return s;
  };
  const value = (depth) => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const o = {};
      const spans = {};
      for (ws(); text[i] !== "}"; ws()) {
        if (i >= text.length) throw new Error("an unclosed object");
        const from = i;
        let key;
        if (text[i] === '"' || text[i] === "'") key = str();
        else { const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i)); if (!m) throw new Error(`a key expected at ${JSON.stringify(text.slice(i, i + 20))}`); key = m[0]; i += m[0].length; }
        ws();
        if (text[i++] !== ":") throw new Error(`":" expected after ${key}`);
        if (Object.prototype.hasOwnProperty.call(o, key)) throw new Error(`the key ${key} twice`);
        o[key] = value(depth + 1);
        const valueEnd = i;
        ws();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") throw new Error(`"," or "}" expected after ${key}`);
        spans[key] = [from, i, valueEnd];
      }
      i++;
      if (depth === 0) topSpans = spans;
      return o;
    }
    if (c === "[") {
      i++;
      const a = [];
      for (ws(); text[i] !== "]"; ws()) {
        if (i >= text.length) throw new Error("an unclosed array");
        a.push(value(depth + 1));
        ws();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") throw new Error('"," or "]" expected');
      }
      i++;
      return a;
    }
    if (c === '"' || c === "'") return str();
    const m = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (m) { i += m[0].length; return Number(m[0]); }
    throw new Error(`not a literal at ${JSON.stringify(text.slice(i, i + 24))}`);
  };
  const v = value(0);
  ws();
  if (i < text.length) throw new Error(`text after the literal: ${JSON.stringify(text.slice(i, i + 24))}`);
  const byKey = {};
  for (const [k, [a, b, valueEnd]] of Object.entries(topSpans || {})) {
    const tail = /^[ \t]*,?[ \t]*\/\/([^\n]*)/.exec(text.slice(valueEnd));
    const own = comments.filter((c) => c.at >= a && c.at < b).map((c) => c.text);
    byKey[k] = [...new Set([...own, ...(tail ? [tail[1].trim()] : [])])].join(" ").trim();
  }
  return { value: v, comments: byKey };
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
  if (METHOD_FILES.includes(path)) return "methodology";
  if (path === MODEL_JSON) return "model";
  if (path === K6_CONFIG) return "config";
  if (path === UTILS_JS) return "helpers";
  if (path.startsWith(`${LOAD_TESTS}lib/`)) return "methodology";
  if (SCRIPT_PREFIXES.some((p) => path.startsWith(p))) return "script";
  if (path.startsWith(`${LOAD_TESTS}reports/`)) return sprint && path.startsWith(reportsPrefix(sprint)) ? "report" : "other-report";
  return "outside";
}

const kindOf = (b, h) => (b == null ? "added" : h == null ? "removed" : "changed");
const isCode = (p) => /\.(m?js|cjs|ts)$/.test(p);

/** Lines of `after` not in `before` (a multiset of whitespace-squashed lines; comments stripped from code). */
export function addedLines(before, after, code = true) {
  const norm = (t) => (code ? stripComments(t || "") : t || "").split("\n").map(squash).filter(Boolean);
  const have = new Map();
  for (const l of norm(before)) have.set(l, (have.get(l) || 0) + 1);
  const out = [];
  for (const l of norm(after)) {
    const n = have.get(l) || 0;
    if (n) have.set(l, n - 1);
    else out.push(l);
  }
  return out;
}

/** The address argument of each http.* call in a source, resolved one step through `const x = …`. Pure. */
export function httpTargets(source) {
  const src = stripComments(String(source || ""));
  const out = [];
  for (const m of src.matchAll(HTTP_CALL)) {
    const call = balanced(src, m.index + m[0].length - 1);
    if (!call) { out.push({ call: `http.${m[1]}(<unbalanced>`, target: "<unbalanced>" }); continue; }
    const wrapped = `{a:${call.slice(1, -1)}}`;
    const props = objectProps(wrapped, 0); // the first argument, up to its top-level comma
    let target = props && props[0] ? wrapped.slice(props[0].valueFrom, props[0].valueTo).trim() : call.slice(1, -1).trim();
    if (/^[A-Za-z_$][\w$]*$/.test(target)) {
      const defs = [...src.slice(0, m.index).matchAll(new RegExp(`\\b(?:const|let|var)\\s+${target.replace(/\$/g, "\\$")}\\s*=\\s*([^;\\n]+)`, "g"))];
      if (defs.length) target = defs[defs.length - 1][1].trim();
    }
    out.push({ call: squash(`http.${m[1]}(${target}`), target });
  }
  return out;
}

/** Occurrences of each token a regex captures (group 1), comments stripped from code. */
function tokenCounts(text, re, code) {
  const m = new Map();
  for (const x of (code ? stripComments(text || "") : text || "").matchAll(re)) { const k = x[1].toLowerCase(); m.set(k, (m.get(k) || 0) + 1); }
  return m;
}
/** The tokens `after` has more of than `before` (a moved or reworded line that keeps its read is not new). */
const grown = (before, after, re, code) => { const b = tokenCounts(before, re, code); return [...tokenCounts(after, re, code)].filter(([k, n]) => n > (b.get(k) || 0)).map(([k]) => k); };
const URL_HOST = /\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/gi;
const ENV_READ = /\b__ENV\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*['"`]?([^\]'"`]*)['"`]?\s*\])/g;

/**
 * What a branch's code may not gain: an address on another host, a read of the job's environment, an http call to an
 * address of its own, a network module. Counted per token (a line moved or reworded that keeps its read is not new).
 */
export function secretRefusals(path, before, after, storefrontHost) {
  const refusals = [];
  const code = isCode(path);
  const own = String(storefrontHost || "").toLowerCase();
  for (const h of grown(before, after, URL_HOST, code)) if (!own || h !== own) refusals.push(`${path}: a new address on ${h} — the branch may call only the storefront (${storefrontHost || "model.json environment.storefrontUrl unreadable"})`);
  if (code) {
    const envs = (t) => { const m = new Map(); for (const x of stripComments(t || "").matchAll(ENV_READ)) { const k = x[1] || x[2] || "?"; m.set(k, (m.get(k) || 0) + 1); } return m; };
    const be = envs(before);
    for (const [k, n] of envs(after)) if (n > (be.get(k) || 0)) refusals.push(`${path}: a new read of __ENV.${k} — the branch's code may not read the job's environment, where the secrets are`);
    for (const line of addedLines(before, after, true)) {
      if (NETWORK_MODULES.test(line)) refusals.push(`${path}: a new network module (\`${line.slice(0, 80)}\`)`);
      if (HTTP_IMPORT.test(line) && !HTTP_IMPORT_OK.test(line)) refusals.push(`${path}: k6/http imported otherwise than \`import http from 'k6/http'\` (\`${line.slice(0, 80)}\`) — an alias hides its calls from the address check`);
    }
    const have = new Map();
    for (const t of httpTargets(before)) have.set(t.call, (have.get(t.call) || 0) + 1);
    for (const t of httpTargets(after)) {
      const n = have.get(t.call) || 0;
      if (n) { have.set(t.call, n - 1); continue; }
      if (!ENV_BASED.test(t.target)) refusals.push(`${path}: a new ${t.call.split("(")[0]}() whose address (${t.target.slice(0, 80)}) does not start with the storefront from conf.env and a "/"`);
    }
  }
  return [...new Set(refusals)];
}

// ── model.json ──

const keyPath = (parts) => parts.join(".");
const matches = (pattern, parts) => pattern.length === parts.length && pattern.every((p, k) => p === "*" || p === parts[k]);
const isFree = (parts) => MODEL_FREE.some((p) => matches(p, parts));

/** Every key path where two model.json values differ, outside the free keys (deep; key order ignored). */
function modelDiffs(a, b, parts = [], out = []) {
  if (isFree(parts)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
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

/** model.json base vs branch → changes, refusals and the tables the report and the PR show. Pure. */
export function classifyModel(baseText, branchText) {
  const changes = [];
  const refusals = [];
  const out = { changes, refusals, steps: {}, thresholds: [], newOps: [], base: null, branch: null };
  let base;
  let head;
  try { base = JSON.parse(baseText); head = JSON.parse(branchText); } catch (e) { refusals.push(`model.json does not parse as JSON (${e.message})`); return out; }
  out.base = base;
  out.branch = head;
  for (const k of modelDiffs(base, head)) refusals.push(`model.json ${k} changed — a sprint branch may change only groups.*.requestMap, groups.*.steps, thresholds.*.operations and thresholds.*._carriedOver (knowledge/harness-rules.md)`);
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
    const bt = (base.thresholds || {})[p];
    const ht = head.thresholds[p];
    if (!bt || !ht || typeof ht !== "object" || typeof bt !== "object" || (!ht.operations && !bt.operations)) continue;
    const bo = bt.operations || {};
    const ho = ht.operations || {};
    const co = ht._carriedOver || {};
    const bco = bt._carriedOver || {};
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

// ── k6.config.js ──

/** The conf object's properties in a k6.config.js source; null when `export const conf = {` cannot be read. */
function confProps(src) {
  const m = /export\s+const\s+conf\s*=\s*\{/.exec(src);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const props = objectProps(src, open);
  return props ? { open, props } : null;
}

/** The top-level function bodies of a source (name() → text), for naming where a change outside conf is. */
function topFunctions(src) {
  const out = {};
  for (const m of src.matchAll(/(^|\n)\s*(?:export\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) out[`${m[2]}()`] = balanced(src, m.index + m[0].length - 1);
  return out;
}

/** k6.config.js base vs branch → changes, refusals and the pause table. Pure. */
export function classifyConfig(baseText, branchText) {
  const changes = [];
  const refusals = [];
  const out = { changes, refusals, delays: [] };
  const bc = confProps(baseText);
  const hc = confProps(branchText);
  if (!bc || !hc) { refusals.push("k6.config.js: `export const conf = { … }` could not be read as a plain object literal — refused, not skipped"); return out; }
  const prop = (c, src, k) => { const p = c.props.find((x) => x.key === k); return p ? src.slice(p.valueFrom, p.valueTo) : null; };
  for (const k of CONFIG_FREE) if (prop(bc, baseText, k) === null || prop(hc, branchText, k) === null) refusals.push(`k6.config.js: conf.${k} could not be extracted — refused, not skipped`);
  if (refusals.length) return out;
  // The rest of the file, the three free values cut out, must be the base's (comments and whitespace aside).
  const rest = (c, src) => {
    let s = src;
    for (const p of c.props.filter((x) => CONFIG_FREE.includes(x.key)).sort((a, b) => b.valueFrom - a.valueFrom)) s = `${s.slice(0, p.valueFrom)}«${p.key}»${s.slice(p.valueTo)}`;
    return s;
  };
  if (tight(rest(bc, baseText)) !== tight(rest(hc, branchText))) {
    const where = [];
    const keys = new Set([...bc.props, ...hc.props].map((p) => p.key).filter((k) => !CONFIG_FREE.includes(k)));
    for (const k of keys) if (tight(prop(bc, baseText, k)) !== tight(prop(hc, branchText, k))) where.push(`conf.${k}`);
    const bf = topFunctions(baseText);
    const hf = topFunctions(branchText);
    for (const f of new Set([...Object.keys(bf), ...Object.keys(hf)])) if (tight(bf[f]) !== tight(hf[f])) where.push(f);
    if (!where.length) where.push("code outside conf and its functions");
    refusals.push(`k6.config.js: ${where.join(", ")} changed — a sprint branch may change only conf.delay (new pauses), conf.logValidationErrors and conf.headers (knowledge/harness-rules.md)`);
  }
  // conf.delay: strict literals; a new pause is allowed, an existing one is never changed or removed.
  let bd;
  let hd;
  try { bd = parseLiteral(prop(bc, baseText, "delay").trim()); hd = parseLiteral(prop(hc, branchText, "delay").trim()); } catch (e) { refusals.push(`k6.config.js: conf.delay is not plain literals (${e.message}) — refused, not skipped`); return out; }
  if (!bd.value || typeof bd.value !== "object" || Array.isArray(bd.value) || !hd.value || typeof hd.value !== "object" || Array.isArray(hd.value)) { refusals.push("k6.config.js: conf.delay is not an object — refused"); return out; }
  for (const k of Object.keys(bd.value)) {
    if (!(k in hd.value)) refusals.push(`k6.config.js: conf.delay.${k} removed — an existing pause is never changed or removed by the script update`);
    else if (!sameJson(bd.value[k], hd.value[k])) refusals.push(`k6.config.js: conf.delay.${k} ${JSON.stringify(bd.value[k])} → ${JSON.stringify(hd.value[k])} — an existing pause is never changed by the script update`);
    else out.delays.push({ name: k, min: hd.value[k]?.min ?? null, max: hd.value[k]?.max ?? null, status: "existing", note: bd.comments[k] || "" });
  }
  for (const k of Object.keys(hd.value).filter((x) => !(x in bd.value))) {
    const v = hd.value[k];
    const note = hd.comments[k] || "";
    out.delays.push({ name: k, min: v?.min ?? null, max: v?.max ?? null, status: "new", note, estimate: true });
    changes.push({ zone: "pauses", path: `k6.config.js#conf.delay.${k}`, kind: "added", class: "critical", critical: "load", detail: `${k}: ${v?.min ?? "?"}–${v?.max ?? "?"} s, estimate${note ? ` — ${note}` : ""}` });
  }
  for (const k of ["logValidationErrors", "headers"]) {
    if (tight(prop(bc, baseText, k)) !== tight(prop(hc, branchText, k))) changes.push({ zone: "config", path: `k6.config.js#conf.${k}`, kind: "changed", class: "script", critical: null, detail: `conf.${k} follows the storefront's operations and headers` });
  }
  return out;
}

// ── lib/utils.js ──

function methodBody(src, name) {
  const m = new RegExp(`\\bstatic\\s+${name}\\s*\\([^)]*\\)\\s*\\{`).exec(src);
  return m ? balanced(src, m.index + m[0].length - 1) : null;
}

/** lib/utils.js base vs branch: a helper is script; getCredentials / the password check is security, sleep is load. */
export function classifyUtils(baseText, branchText) {
  const b = stripComments(baseText || "");
  const h = stripComments(branchText || "");
  const changes = [];
  if (tight(methodBody(b, "getCredentials")) !== tight(methodBody(h, "getCredentials"))) changes.push({ zone: "helpers", path: "lib/utils.js#getCredentials", kind: "changed", class: "critical", critical: "security", detail: "Utils.getCredentials changed — how the run's accounts and password are taken" });
  const pw = (t) => t.split("\n").filter((l) => l.includes("LOADTEST_ACCOUNT_PASSWORD")).map(squash).sort().join("\n");
  if (pw(b) !== pw(h)) changes.push({ zone: "helpers", path: "lib/utils.js#LOADTEST_ACCOUNT_PASSWORD", kind: "changed", class: "critical", critical: "security", detail: "a line that reads or checks LOADTEST_ACCOUNT_PASSWORD changed" });
  if (tight(methodBody(b, "sleep")) !== tight(methodBody(h, "sleep"))) changes.push({ zone: "helpers", path: "lib/utils.js#sleep", kind: "changed", class: "critical", critical: "load", detail: "Utils.sleep changed — every pause of the run goes through it" });
  if (!changes.length) changes.push({ zone: "helpers", path: "lib/utils.js", kind: "changed", class: "script", critical: null, detail: "helpers added or changed" });
  return changes;
}

// ── the whole branch ──

/**
 * The sprint branch's diff, judged by meaning.
 * @param {Record<string, string|null>} baseFiles    path → text at the merge-base (null or missing = not there)
 * @param {Record<string, string|null>} branchFiles  path → text on the branch
 *   Every changed path must be in one of the two; model.json should be in both (unchanged is fine): its storefront
 *   host is the only one the branch may call. A report file's text may be "" (only its name is judged).
 * @param {{ sprint?: string|null, versionsOf?: (model: object) => { modelVersion: string, profiles: Record<string,string> } }} [opts]
 *   versionsOf: the harness's own hash (lib/model.js canonical); left out where the harness's code must not run.
 * @returns {{ changes: Array<{zone, path, kind, class, critical, detail}>, refusals: string[], versions: object|null, steps: object, thresholds: object[], newOps: string[], delays: object[] }}
 */
export function classifyBranchDiff(baseFiles = {}, branchFiles = {}, { sprint = null, versionsOf = null } = {}) {
  const changes = [];
  const refusals = [];
  const result = { changes, refusals, versions: null, steps: {}, thresholds: [], newOps: [], delays: [] };
  const get = (m, p) => (Object.prototype.hasOwnProperty.call(m || {}, p) ? m[p] : null);
  let host = null;
  try { host = new URL(JSON.parse(get(baseFiles, MODEL_JSON) ?? get(branchFiles, MODEL_JSON)).environment.storefrontUrl).hostname; } catch { host = null; }
  const paths = [...new Set([...Object.keys(baseFiles || {}), ...Object.keys(branchFiles || {})])].sort();
  for (const path of paths) {
    const b = get(baseFiles, path);
    const h = get(branchFiles, path);
    if (b === h) continue;
    const kind = kindOf(b, h);
    const zone = zoneOf(path, sprint);
    const short = path.startsWith(LOAD_TESTS) ? path.slice(LOAD_TESTS.length) : path;
    if (zone === "infrastructure") { refusals.push(`${path}: the workflow, the pipeline and the image never change on a sprint branch — it reaches CI with the secrets before any review`); continue; }
    if (zone === "methodology") { refusals.push(`${path}: the methodology's code changes only through a person's PR${path.startsWith(`${LOAD_TESTS}lib/`) ? " — in lib/ a sprint branch may change only utils.js" : ""}`); continue; }
    if (zone === "other-report") { refusals.push(`${path}: a sprint branch writes only its own reports/${sprint || "<NN-NN>"}/`); continue; }
    if (zone === "outside") { refusals.push(`${path}: outside every zone a sprint branch may change (knowledge/harness-rules.md)`); continue; }
    if (zone === "report") {
      if (isCode(path)) refusals.push(`${path}: a report folder holds no code`);
      else changes.push({ zone, path: short, kind, class: null, critical: null, detail: "the sprint's report" });
      continue;
    }
    if (zone !== "script" && kind !== "changed") { refusals.push(`${path}: ${kind} — ${short} is changed in place, never ${kind}`); continue; }
    refusals.push(...secretRefusals(short, b, h, host));
    if (zone === "script") { changes.push({ zone, path: short, kind, class: "script", critical: null, detail: kind }); continue; }
    if (zone === "helpers") { changes.push(...classifyUtils(b, h)); continue; }
    if (zone === "config") {
      const c = classifyConfig(b, h);
      changes.push(...c.changes);
      refusals.push(...c.refusals);
      result.delays = c.delays;
      continue;
    }
    // zone === "model"
    const m = classifyModel(b, h);
    changes.push(...m.changes);
    refusals.push(...m.refusals);
    Object.assign(result, { steps: m.steps, thresholds: m.thresholds, newOps: m.newOps });
    if (versionsOf && m.base && m.branch) {
      try {
        const before = versionsOf(m.base);
        const after = versionsOf(m.branch);
        result.versions = { before, after, newHistoryLine: before.modelVersion !== after.modelVersion };
        for (const p of Object.keys(after.profiles || {})) if (before.profiles?.[p] !== after.profiles[p]) changes.unshift({ zone: "model", path: `model.json#profileVersion.${p}`, kind: "changed", class: "critical", critical: "comparability", detail: `profileVersion ${p} ${before.profiles?.[p]} → ${after.profiles[p]}` });
        if (before.modelVersion !== after.modelVersion) changes.unshift({ zone: "model", path: "model.json#modelVersion", kind: "changed", class: "critical", critical: "comparability", detail: `modelVersion ${before.modelVersion} → ${after.modelVersion}: new history line` });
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

// ── the script's oracle: a check() is never removed or loosened ──

/**
 * The script's oracle in one requests/*.js source: every `check(...)` call (balanced parens) and every
 * `assertions(...) { ... }` method body (balanced braces), comments stripped first, whitespace collapsed to single
 * spaces — so a comment-only edit is not a change of the oracle.
 */
export function extractChecks(source) {
  const src = stripComments(String(source || ""));
  const out = [];
  for (const m of src.matchAll(/\bcheck\s*\(/g)) {
    const t = balanced(src, m.index + m[0].length - 1);
    out.push(squash(`check${t ?? "(<unbalanced>"}`));
  }
  for (const m of src.matchAll(/(^|[\s;}])assertions\s*\(([^)]*)\)\s*\{/g)) {
    const t = balanced(src, m.index + m[0].length - 1);
    out.push(squash(`assertions(${m[2]}) ${t ?? "{<unbalanced>"}`));
  }
  return out;
}

/**
 * Every oracle fragment on the base branch must appear in the branch (a multiset over ALL requests/*.js files).
 * @param {Record<string,string>} baseSources  the base branch's requests/*.js, path → text
 * @param {Record<string,string>} headSources  the branch's, path → text
 * @returns {null | string}  null when none is removed or changed, else the refusal
 */
export function checkOracle(baseSources, headSources) {
  const count = (sources) => {
    const m = new Map();
    for (const [path, text] of Object.entries(sources || {})) for (const c of extractChecks(text)) m.set(c, [...(m.get(c) || []), path]);
    return m;
  };
  const base = count(baseSources);
  const head = count(headSources);
  const lost = [];
  for (const [frag, paths] of base) {
    const have = (head.get(frag) || []).length;
    if (have < paths.length) lost.push(`${paths[0].split("/").pop()}: ${frag.length > 90 ? `${frag.slice(0, 90)}…` : frag}`);
  }
  return lost.length ? `the branch removes or changes ${lost.length} check(s) of the base branch's script — ${lost.slice(0, 5).join(" | ")}${lost.length > 5 ? ` and ${lost.length - 5} more` : ""}: the checks are the script's oracle, and a change the new behaviour would need there is a finding (D-052)` : null;
}

/** requests/*.js paths among a list of changed names (the files whose oracle must be compared). */
export const requestSources = (names) => (names || []).filter((n) => n.startsWith(REQUESTS_DIR) && n.endsWith(".js"));
