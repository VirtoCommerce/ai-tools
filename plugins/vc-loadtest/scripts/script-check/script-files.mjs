// scripts/script-check/script-files.mjs — the SCRIPT side of the /loadtest-script comparison, read from the harness's
// FILES (D-046: no request dump, no smoke before the walk). Harness v2 (D-066, D-071).
//
//   which calls a group makes, in order   model.json groups.<G>.steps × groups.<G>.requestMap (the declaration; the
//                                         dry-run compares the step() each request is actually sent in with it, D-070)
//   the document of an operation          load-tests/graphql/<operationName>.graphql (variants such as
//                                         AddOrUpdateCartShipment_Init share their base operation's file)
//   the variables a call sends            the object literal `variables(input, scope)` returns in the operation class
//                                         that sends the full name (operations/*.ts: `super('<operationName>'[,
//                                         '<sub>'])`), read statically: keys exactly, values only as a SHAPE — a nested
//                                         object or array is followed, any expression is "null" (unknown, compatible
//                                         with any shape in diff.mjs shapeDiff)
//
// The result has the shape har.mjs gives the walk, so diff.mjs compares the two unchanged. The REST calls of the core's
// AuthClient (`this.post('<Name>', …)` in core/AuthClient.ts: Token, Logout) are not GraphQL calls and are left out.
// Node built-ins only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { methodOf, returnedObject, tsClasses } from "../lib/branch-rules.mjs";

/** The script's GraphQL documents: { operationName: text } from <loadTests>/graphql/*.graphql. */
export function readScriptDocuments(loadTestsDir) {
  const dir = join(loadTestsDir, "graphql");
  const docs = {};
  if (!existsSync(dir)) return docs;
  for (const f of readdirSync(dir)) if (f.endsWith(".graphql")) docs[f.slice(0, -".graphql".length)] = readFileSync(join(dir, f), "utf8");
  return docs;
}

/** The base operation of a request class's full name: AddOrUpdateCartShipment_Init → AddOrUpdateCartShipment. Pure. */
export const baseOperation = (op) => String(op).replace(/_.*$/, "");

/** The text from `open` (an index of "(", "{" or "[") to its balanced close, strings and comments skipped. Pure. */
export function balancedFrom(src, open) {
  const pair = { "(": ")", "{": "}", "[": "]" };
  const want = pair[src[open]];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); if (e === -1) return null; i = e; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); if (e === -1) return null; i = e + 1; continue; }
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
      continue;
    }
    if (c === src[open]) depth++;
    else if (c === want && --depth === 0) return src.slice(open, i + 1);
  }
  return null;
}

/** Split the inside of an object or array literal at its top-level commas. Pure. */
function topLevelParts(inner) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < inner.length && inner[i] !== c; i++) if (inner[i] === "\\") i++;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) { parts.push(inner.slice(start, i)); start = i + 1; }
  }
  parts.push(inner.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * The SHAPE of a JavaScript literal: an object literal → { key: shape }, an array literal → [shape of the first
 * element], anything else (an expression, a variable, a call) → "null". A spread (`...x`) cannot be read: it is
 * recorded under the key "...". Pure.
 */
export function literalShape(text) {
  const t = String(text || "").trim();
  if (t.startsWith("{")) {
    const body = balancedFrom(t, 0);
    if (!body) return "null";
    const out = {};
    for (const part of topLevelParts(body.slice(1, -1))) {
      if (part.startsWith("...")) { out["..."] = "null"; continue; }
      const m = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*(:)?/.exec(part);
      if (!m) continue;
      const key = m[1] ?? m[2] ?? m[3];
      out[key] = m[4] ? literalShape(part.slice(m[0].length)) : "null"; // `{ cartId }` shorthand
    }
    return out;
  }
  if (t.startsWith("[")) {
    const body = balancedFrom(t, 0);
    if (!body) return "null";
    const parts = topLevelParts(body.slice(1, -1));
    return parts.length ? [literalShape(parts[0])] : [];
  }
  return "null";
}

/** Code without its comments (line and block), strings kept as written: a comment is never a key or a value. Pure. */
export function withoutComments(src) {
  const t = String(src || "");
  let out = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "/" && t[i + 1] === "/") { const e = t.indexOf("\n", i); if (e === -1) break; i = e - 1; continue; }
    if (c === "/" && t[i + 1] === "*") { const e = t.indexOf("*/", i + 2); if (e === -1) break; out += " "; i = e + 1; continue; }
    if (c === '"' || c === "'" || c === "`") {
      const start = i;
      for (i++; i < t.length && t[i] !== c; i++) if (t[i] === "\\") i++;
      out += t.slice(start, i + 1);
      continue;
    }
    out += c;
  }
  return out;
}

/** A constant written in the code: a number, a quoted string (no `${…}`), true / false; else undefined. Pure. */
export function constantOf(text) {
  // A trailing TS cast (`1 as number`, `'x' as const`) does not change the constant.
  const t = String(text || "").trim().replace(/\s+as\s+[A-Za-z_$][\w$.<>\[\]]*$/, "");
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t === "true" || t === "false") return t === "true";
  const m = /^(?:"([^"\\]*)"|'([^'\\]*)'|`([^`$\\]*)`)$/.exec(t);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

/**
 * The constants an object literal sends: { "command.items[].quantity": 1, … } — every leaf written as a number, a
 * string or true/false (an expression, a variable, a spread is not a constant and is left out). The hard-coded values
 * H1 (coverage.mjs) holds against what the storefront sends. Pure.
 */
export function literalConstants(text, prefix = "", out = {}) {
  // The comments go first: topLevelParts reads an apostrophe in a comment as a string and would swallow the keys after it.
  const t = (prefix ? String(text || "") : withoutComments(text)).trim();
  if (t.startsWith("{")) {
    const body = balancedFrom(t, 0);
    if (!body) return out;
    for (const part of topLevelParts(body.slice(1, -1))) {
      if (part.startsWith("...")) continue;
      const m = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*:/.exec(part);
      if (!m) continue;
      literalConstants(part.slice(m[0].length), prefix ? `${prefix}.${m[1] ?? m[2] ?? m[3]}` : (m[1] ?? m[2] ?? m[3]), out);
    }
    return out;
  }
  if (t.startsWith("[")) {
    const body = balancedFrom(t, 0);
    if (!body) return out;
    for (const part of topLevelParts(body.slice(1, -1))) literalConstants(part, `${prefix}[]`, out);
    return out;
  }
  const v = constantOf(t);
  if (v !== undefined && prefix) out[prefix] = v;
  return out;
}

/** The constants each operation class's variables() sends: full name → { path: value } (only classes that have some). */
export function classConstants(loadTestsDir, classes = operationClasses(loadTestsDir)) {
  const out = {};
  for (const [op, at] of classes) {
    const c = tsClasses(readFileSync(at.file, "utf8")).find((x) => x.name === at.className);
    const m = c && methodOf(c.body, "variables");
    const r = m && returnedObject(m.text);
    const k = r ? literalConstants(r.text) : {};
    if (Object.keys(k).length) out[op] = { operationName: at.operationName || baseOperation(op), file: at.file, constants: k };
  }
  return out;
}

/** Every operation class of the harness: full name → { file, className, operationName } (operations/**\/*.ts, the base
 * class aside); operationName is the class's super() first argument. */
export function operationClasses(loadTestsDir) {
  const out = new Map();
  const dir = join(loadTestsDir, "operations");
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir, { recursive: true }).map(String).filter((x) => x.endsWith(".ts") && x !== "GraphQLOperation.ts").sort()) {
    const file = join(dir, f);
    for (const c of tsClasses(readFileSync(file, "utf8"))) if (c.operation && !out.has(c.operation)) out.set(c.operation, { file, className: c.name, operationName: c.opName });
  }
  return out;
}

/** Does an operation class open a graphql file of its own (`open('../graphql/<file>.graphql')`, a Rule 5 variant) that exists? */
function ownDocument(at) {
  const c = at && tsClasses(readFileSync(at.file, "utf8")).find((x) => x.name === at.className);
  const m = c && /\bopen\(\s*(['"])([^'"]+\.graphql)\1\s*\)/.exec(c.body);
  return Boolean(m && existsSync(join(dirname(at.file), m[2])));
}

/** The operation class that sends a full operation name, or null. */
export const operationClass = (loadTestsDir, op) => operationClasses(loadTestsDir).get(op) || null;

/** The variables shape of an operation class: the object its variables() returns, `{}` when it returns no literal. */
export function classVariables(loadTestsDir, op, classes = operationClasses(loadTestsDir)) {
  const at = classes.get(op);
  if (!at) return {};
  const c = tsClasses(readFileSync(at.file, "utf8")).find((x) => x.name === at.className);
  const m = c && methodOf(c.body, "variables");
  const r = m && returnedObject(m.text);
  return r ? literalShape(r.text) : {};
}

/** The REST calls of the core's AuthClient (`this.post('<Name>', …)`): they have no document and no operation class. */
export function restOperations(loadTestsDir) {
  const file = join(loadTestsDir, "core", "AuthClient.ts");
  if (!existsSync(file)) return [];
  return [...new Set([...readFileSync(file, "utf8").matchAll(/\.post\(\s*(['"])([A-Za-z_$][\w$]*)\1/g)].map((m) => m[2]))];
}

/**
 * The script's GraphQL calls per group, in journey order, from model.json and the files.
 * @returns {{ groups: Record<string, Array<{op, operationName, step, variables, headers}>>, notes: string[] }}
 */
export function scriptCalls(model, loadTestsDir) {
  const docs = readScriptDocuments(loadTestsDir);
  const classes = operationClasses(loadTestsDir);
  const rest = new Set(restOperations(loadTestsDir));
  const groups = {};
  const notes = [];
  const cache = new Map();
  for (const [g, def] of Object.entries((model && model.groups) || {})) {
    if (!(def.share > 0)) continue;
    const list = [];
    for (const step of def.steps || []) {
      for (const op of (def.requestMap || {})[step] || []) {
        if (rest.has(op)) continue; // Token, Logout: plain HTTP of the core's AuthClient
        if (!classes.has(op)) { notes.push(`${g}/${step}: requestMap names ${op}, but no class in operations/ sends it`); continue; }
        // The class's own super() operation name, never the full name cut at a _ (an operation name may contain one).
        const operationName = classes.get(op).operationName || baseOperation(op);
        if (!(operationName in docs) && !ownDocument(classes.get(op))) { notes.push(`${g}/${step}: operations/ sends ${op}, but graphql/${operationName}.graphql is missing`); continue; }
        if (!cache.has(op)) cache.set(op, classVariables(loadTestsDir, op, classes));
        list.push({ op, operationName, step, variables: cache.get(op), headers: {} });
      }
    }
    groups[g] = list;
  }
  return { groups, docs, notes };
}
