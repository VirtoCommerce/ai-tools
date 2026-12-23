// scripts/script-check/script-files.mjs — the SCRIPT side of the /loadtest-script comparison, read from the harness's
// FILES (D-046: no request dump, no smoke before the walk).
//
//   which calls a group makes, in order   model.json groups.<G>.steps × groups.<G>.requestMap (the harness declares
//                                         every step's request classes; k6 uses the same map for step_duration)
//   the document of an operation          load-tests/graphql/<operationName>.graphql (variants such as
//                                         AddOrUpdateCartShipment_Init share their base operation's file)
//   the variables a call sends            the object literal getVars() returns in requests/<Class>.js (or the class it
//                                         extends), read statically: keys exactly, values only as a SHAPE — a nested
//                                         object or array is followed, any expression is "null" (unknown, compatible
//                                         with any shape in diff.mjs shapeDiff)
//
// The result has the shape har.mjs gives the walk, so diff.mjs compares the two unchanged. Request classes without a
// graphql document (Token, Logout: plain HTTP) are not GraphQL calls and are left out. Node built-ins only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

/** The request class file a full operation name lives in (its own file, else its base). */
export function requestClassFile(loadTestsDir, op) {
  const own = join(loadTestsDir, "requests", `${op}.js`);
  if (existsSync(own)) return own;
  const base = join(loadTestsDir, "requests", `${baseOperation(op)}.js`);
  return existsSync(base) ? base : null;
}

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

/** The shape getVars() returns in one class source, or undefined when the class has no getVars returning a literal. */
export function getVarsShape(source) {
  const src = String(source || "");
  const m = /(^|[\s;}])getVars\s*\(([^)]*)\)\s*\{/m.exec(src);
  if (!m) return undefined;
  const body = balancedFrom(src, m.index + m[0].length - 1);
  if (!body) return undefined;
  const r = /\breturn\s*(?=[{[])/.exec(body);
  if (!r) return {}; // getVars returns no literal (nothing, or a computed value): unknown variables
  return literalShape(body.slice(r.index + r[0].length));
}

/** The class a source extends (`class X extends Y`), or null. Pure. */
export const parentClass = (source) => (/\bclass\s+\w+\s+extends\s+(\w+)/.exec(String(source || "")) || [])[1] || null;

/** The variables shape of a request class, following `extends` until a getVars is found (at most 5 levels). */
export function classVariables(loadTestsDir, op) {
  let file = requestClassFile(loadTestsDir, op);
  for (let depth = 0; file && depth < 5; depth++) {
    const src = readFileSync(file, "utf8");
    const shape = getVarsShape(src);
    if (shape !== undefined) return shape;
    const parent = parentClass(src);
    if (!parent || parent === "Request") return {};
    file = join(loadTestsDir, "requests", `${parent}.js`);
    if (!existsSync(file)) return {};
  }
  return {};
}

/**
 * The script's GraphQL calls per group, in journey order, from model.json and the files.
 * @returns {{ groups: Record<string, Array<{op, operationName, step, variables, headers}>>, notes: string[] }}
 */
export function scriptCalls(model, loadTestsDir) {
  const docs = readScriptDocuments(loadTestsDir);
  const groups = {};
  const notes = [];
  const cache = new Map();
  for (const [g, def] of Object.entries((model && model.groups) || {})) {
    if (!(def.share > 0)) continue;
    const list = [];
    for (const step of def.steps || []) {
      for (const op of (def.requestMap || {})[step] || []) {
        const operationName = baseOperation(op);
        if (!(operationName in docs)) {
          // Plain HTTP (Token, Logout) has no document by design; a GraphQL class without one is a broken script.
          const file = requestClassFile(loadTestsDir, op);
          if (file && !/['"]http['"]/.test(readFileSync(file, "utf8"))) notes.push(`${g}/${step}: requests/ has ${op}, but graphql/${operationName}.graphql is missing`);
          continue;
        }
        if (!requestClassFile(loadTestsDir, op)) { notes.push(`${g}/${step}: requestMap names ${op}, but requests/ has no such class`); continue; }
        if (!cache.has(op)) cache.set(op, classVariables(loadTestsDir, op));
        list.push({ op, operationName, step, variables: cache.get(op), headers: {} });
      }
    }
    groups[g] = list;
  }
  return { groups, docs, notes };
}
