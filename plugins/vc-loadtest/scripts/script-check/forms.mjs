// scripts/script-check/forms.mjs — the declared forms of the harness's operation variants, and the match of a request
// to them (harness ARCHITECTURE.md Rule 5, vc-loadtest D-078). PURE but for readForms(), which reads the files.
//
// A variant is `super('<operationName>', '<Sub>'[, open('../graphql/<file>.graphql')])` in operations/*.ts. Its form:
//   document  the text of its graphql file (default graphql/<operationName>.graphql) — variants with different files
//             are told apart by it
//   input     `readonly form: InputForm = { filled: [...], empty: [...] }` — variable paths (dots, `[]` for the first
//             element of an array, `:<term>` for a term of a filter expression: `filter:productfamilyid`) that must
//             be filled (anything but null, undefined, '', [] or {}) and that must be empty or absent
// Only an operationName with at least one suffixed class is checked: a single form is the diff's business (diff.mjs).
//
// A request matches the variants whose document has its document's STRUCTURE (when the variants have different
// documents: fields, arguments' names, selections — an argument's value and the variable definitions aside, since the
// storefront may inline a value the harness passes as a variable, e.g. GetCategory's category id) and whose input form
// it satisfies. The request side carries only its filled paths (har.mjs `filled`, never a value):
//   one       its variant
//   none      a form no variant declares — a new variant, or a value-only difference the declaration is too strict
//             for: shown for a decision, never merged into an existing series (F1)
//   several   two declared variants the request cannot tell apart — one variant too many, or a form too loose (F2)
//
// For a call no form takes, proposeVariant() derives the new variant's form from the HAR: the paths that set it apart
// from every declared variant (a path a rival needs filled and the call leaves empty → `empty`; a path a rival needs
// empty and the call fills → `filled`), so the new form excludes them all by construction; or a document variant of
// its own when its document is none of theirs. The name is not derived: the agent gives the suffix by Rule 5
// (knowledge/harness-rules.md §New variant) and the owner approves it in the PR.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tsClasses } from "../lib/branch-rules.mjs";
import { balancedFrom } from "./script-files.mjs";
import { structureOf } from "./diff.mjs";

/**
 * The value of a plain literal — an object, an array, a string, a number, true/false/null — written in TypeScript.
 * Anything else (an expression, a spread, a variable) throws: a form has to be readable from the file. Pure.
 */
export function literalValue(text) {
  const src = String(text).trim();
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const fail = (what) => { throw new Error(`not a plain literal at ${i} (${what}): ${src.slice(Math.max(0, i - 20), i + 20)}`); };
  function value() {
    ws();
    const c = src[i];
    if (c === "{") {
      i++;
      const out = {};
      for (;;) {
        ws();
        if (src[i] === "}") { i++; return out; }
        const m = /^(?:"([^"]*)"|'([^']*)'|([A-Za-z_$][\w$]*))\s*:/.exec(src.slice(i));
        if (!m) fail("key");
        i += m[0].length;
        out[m[1] ?? m[2] ?? m[3]] = value();
        ws();
        if (src[i] === ",") i++;
        else if (src[i] !== "}") fail("object");
      }
    }
    if (c === "[") {
      i++;
      const out = [];
      for (;;) {
        ws();
        if (src[i] === "]") { i++; return out; }
        out.push(value());
        ws();
        if (src[i] === ",") i++;
        else if (src[i] !== "]") fail("array");
      }
    }
    if (c === "'" || c === '"') {
      let s = "";
      for (i++; i < src.length && src[i] !== c; i++) s += src[i] === "\\" ? src[++i] : src[i];
      i++;
      return s;
    }
    const m = /^(-?\d+(?:\.\d+)?|true|false|null)\b/.exec(src.slice(i));
    if (!m) fail("value");
    i += m[0].length;
    return JSON.parse(m[0]);
  }
  const v = value();
  ws();
  if (i !== src.length && !/^as\s+const\s*;?$/.test(src.slice(i))) fail("trailing text");
  return v;
}

/** The `form` declared in a class body, or null; throws when it is declared and not a plain literal. Pure. */
export function classForm(body) {
  const m = /\breadonly\s+form\b[^=;]*=\s*/.exec(body);
  if (!m) return null;
  const open = m.index + m[0].length;
  const text = body[open] === "{" ? balancedFrom(body, open) : null;
  if (!text) throw new Error("the form is not an object literal");
  const v = literalValue(text);
  for (const k of Object.keys(v)) if (!["filled", "empty"].includes(k)) throw new Error(`the form has an unknown key ${k} (filled, empty)`);
  for (const k of ["filled", "empty"]) if (v[k] !== undefined && !(Array.isArray(v[k]) && v[k].every((p) => typeof p === "string" && p))) throw new Error(`the form's ${k} is not a list of paths`);
  return { filled: v.filled || [], empty: v.empty || [] };
}

/**
 * Every operation class of the harness with its document and form, grouped by operationName — only the names that
 * have a variant. { operationName: [{ name, sub, className, file, document, documentFile, form }] }, plus errors.
 */
export function readForms(loadTestsDir) {
  const dir = join(loadTestsDir, "operations");
  const byOp = {};
  const errors = [];
  if (!existsSync(dir)) return { byOp, errors };
  for (const f of readdirSync(dir, { recursive: true }).map(String).filter((x) => x.endsWith(".ts") && x !== "GraphQLOperation.ts").sort()) {
    const file = join(dir, f);
    for (const c of tsClasses(readFileSync(file, "utf8"))) {
      const s = /\bsuper\s*\(\s*(['"])([A-Za-z_$][\w$]*)\1(?:\s*,\s*(['"])([^'"]*)\3)?(?:\s*,\s*open\(\s*(['"])([^'"]+)\5\s*\))?/.exec(c.body);
      if (!s) continue;
      const operationName = s[2];
      const documentFile = s[6] ? join(dir, s[6]) : join(loadTestsDir, "graphql", `${operationName}.graphql`);
      let form = null;
      try { form = classForm(c.body); } catch (e) { errors.push(`${c.name} (${f}): ${e.message}`); }
      (byOp[operationName] ||= []).push({
        name: s[4] ? `${operationName}_${s[4]}` : operationName, sub: s[4] || "", className: c.name, file,
        documentFile, document: existsSync(documentFile) ? readFileSync(documentFile, "utf8") : null, form,
      });
    }
  }
  for (const op of Object.keys(byOp)) if (!byOp[op].some((v) => v.sub)) delete byOp[op];
  return { byOp, errors };
}

const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

/**
 * The term NAMES of a search-filter expression — a string whose every top-level token is `name:value` (parentheses,
 * brackets and quotes kept inside a token): "category.subtree:c1 price.USD:(0 TO) productfamilyid:p7" →
 * [category.subtree, price.USD, productfamilyid]; any other string (an address line, a phrase) → []. Which terms a filter
 * has is its shape; their values are not. Pure.
 */
export function filterTerms(text) {
  const t = String(text).trim();
  if (!t) return [];
  const tokens = [];
  let depth = 0;
  let quote = null;
  let cur = "";
  for (const c of t) {
    if (quote) { cur += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    if (/\s/.test(c) && depth === 0) { if (cur) tokens.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (cur) tokens.push(cur);
  const names = [];
  for (const tok of tokens) {
    const m = /^([A-Za-z_][\w]*(?:\.[\w]+)*):\S/.exec(tok);
    if (!m) return [];
    names.push(m[1]);
  }
  return names;
}

/**
 * Every filled path of a variables value — objects and arrays included (`command.payment`, `productIds[]`), the first
 * element standing for an array — and every term of a filter expression as `<path>:<term>` (`filter:productfamilyid`),
 * sorted. The names of what is filled, never a value. Pure.
 */
export function filledPaths(variables) {
  const out = [];
  const walk = (v, p) => {
    if (isEmpty(v)) return;
    if (p) out.push(p);
    if (typeof v === "string" && p) for (const term of filterTerms(v)) out.push(`${p}:${term}`);
    if (Array.isArray(v)) return walk(v[0], `${p}[]`);
    if (typeof v === "object") for (const k of Object.keys(v)) walk(v[k], p ? `${p}.${k}` : k);
  };
  walk(variables, "");
  return [...new Set(out)].sort();
}

/** The filled leaves only (no path that another one extends) — how a form is shown. Pure. */
export const leaves = (filled) => filled.filter((p) => !filled.some((q) => q !== p && (q.startsWith(`${p}.`) || q.startsWith(`${p}[]`) || q.startsWith(`${p}:`))));

/** Does a request's filled paths satisfy an input form? Pure. */
export function satisfies(form, filled) {
  if (!form) return true;
  const has = new Set(filled);
  return form.filled.every((p) => has.has(p)) && form.empty.every((p) => !has.has(p));
}

const normCache = new Map();
const norm = (text) => {
  if (text == null) return null;
  if (!normCache.has(text)) normCache.set(text, structureOf(text));
  return normCache.get(text);
};

/**
 * The variants a request matches: names, in declaration order. `variants` = readForms().byOp[operationName]. When the
 * variants have different documents, only those with the request document's structure count (a structure no variant
 * has matches none); when they share one, the document is not compared (a changed selection is the diff's finding).
 * `filled` = filledPaths(variables). Pure.
 */
export function matchVariants(variants, { query, filled }) {
  const docs = new Set(variants.map((v) => norm(v.document)));
  const q = norm(query);
  const byDoc = docs.size > 1 ? variants.filter((v) => norm(v.document) === q) : variants;
  return byDoc.filter((v) => satisfies(v.form, filled || [])).map((v) => v.name);
}

/** The type of a document's first operation: "query", "mutation", "subscription" (or null). Pure. */
export const documentType = (text) => (/^\s*(?:#[^\n]*\n\s*)*(query|mutation|subscription)\b/.exec(String(text || "")) || [])[1] || (/^\s*\{/.test(String(text || "")) ? "query" : null);

/** The PascalCase of a path's last name: command.payment.paymentGatewayCode → PaymentGatewayCode. Pure. */
const pascalOf = (p) => { const n = String(p).replace(/\[\]/g, "").split(/[.:]/).pop() || ""; return n.charAt(0).toUpperCase() + n.slice(1); };

/**
 * The variant a call no declared form takes would be: { operationName, kind, form | documentFile, separates, type,
 * suffixRule, nameFrom }. `variants` = readForms().byOp[operationName]; the call = { query, filled }. Pure.
 */
export function proposeVariant(operationName, variants, { query, filled }) {
  const has = new Set(filled || []);
  const q = norm(query);
  const docs = new Set(variants.map((v) => norm(v.document)));
  const type = documentType(query);
  const suffixRule = type === "mutation"
    ? "a verb and what the call sets, in the storefront's terms: Init, Update<What>, Update<A>And<B> (three or more: the user's step)"
    : "a noun for what the call returns, in the storefront's terms: Info, Tree, Children, Keyword, Category";
  const sameDoc = variants.filter((v) => norm(v.document) === q);
  if (docs.size > 1 && !sameDoc.length) {
    return { operationName, kind: "document", type, documentFile: `graphql/${operationName}_<Suffix>.graphql`, form: null, separates: variants.map((v) => ({ from: v.name, by: "its document" })), suffixRule, nameFrom: [] };
  }
  const rivals = docs.size > 1 ? sameDoc : variants;
  const form = { filled: [], empty: [] };
  const separates = [];
  for (const v of rivals) {
    const f = v.form || { filled: [], empty: [] };
    const gone = f.filled.find((p) => !has.has(p));
    const extra = gone ? null : f.empty.find((p) => has.has(p));
    if (gone) { if (!form.empty.includes(gone)) form.empty.push(gone); separates.push({ from: v.name, by: `${gone} empty` }); }
    else if (extra) { if (!form.filled.includes(extra)) form.filled.push(extra); separates.push({ from: v.name, by: `${extra} filled` }); }
    else separates.push({ from: v.name, by: null }); // cannot happen for a call no form takes; kept visible if it does
  }
  form.filled = leaves(form.filled).sort(); // a filled path implies its parents: name the deepest only
  form.empty.sort();
  return { operationName, kind: "input", type, documentFile: null, form, separates, suffixRule, nameFrom: [...new Set(form.filled.map(pascalOf))] };
}

/**
 * The HAR side: every request of a declared operation against the forms. requests = [{ group, walk, step, operationName,
 * query, filled, id }]. Returns { matched: { name: n }, unmatched: [...], ambiguous: [...], unseen: [names] }, the
 * request lists one entry per distinct (group, operation, variants, filled leaves) with its count. Pure.
 */
export function checkRequests(byOp, requests) {
  const matched = {};
  const unmatched = new Map();
  const ambiguous = new Map();
  for (const r of requests) {
    const variants = byOp[r.operationName];
    if (!variants) continue;
    const names = matchVariants(variants, r);
    if (names.length === 1) { matched[names[0]] = (matched[names[0]] || 0) + 1; continue; }
    const sig = leaves(r.filled || []).join(",");
    const into = names.length ? ambiguous : unmatched;
    const k = `${r.group}|${r.operationName}|${names.join(",")}|${sig}`;
    if (!into.has(k)) into.set(k, { group: r.group, step: r.step ?? null, operationName: r.operationName, variants: names, filled: sig, n: 0, walks: new Set(), evidence: [], ...(names.length ? {} : { proposal: proposeVariant(r.operationName, variants, r) }) });
    const e = into.get(k);
    e.n++;
    if (r.walk) e.walks.add(r.walk);
    if (r.id && e.evidence.length < 5) e.evidence.push(r.id);
  }
  const done = (m) => [...m.values()].map((e) => ({ ...e, walks: [...e.walks].sort() }));
  const unseen = Object.values(byOp).flat().map((v) => v.name).filter((n) => !matched[n]);
  return { matched, unmatched: done(unmatched), ambiguous: done(ambiguous), unseen };
}
