// scripts/lib/signatures.mjs — error signatures and their classes (spec §7.4a, §7.1).
//
// summary.json holds no error texts, so the classes come from the error records themselves:
//   - a live run: the `LOADTEST_ERROR {json}` lines the harness prints on every failed request
//     (requests/_ParentRequest.js logError) — taken from the job log (test-results/<runId>/log.txt);
//   - a legacy run: the scrubbed graphqlErrors / httpErrors documents of the ES export (errors.ndjson,
//     K6_Platform/pipeline/es-export.mjs).
// Both become one record shape, then one signature per (operation, code) — the cart validation's errorCode or the
// GraphQL extensions.code — or, with no code, per (operation, first message line without GUIDs, numbers and
// emails). The class comes from knowledge/error-classes.json, first matching rule; no match ⇒ product with
// classDetermined:false. Only the signature, its normalised message and counts leave this module: a response
// body or a raw message is never written anywhere.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pluginRoot } from "./core.mjs";

export const SIGNATURES_SCHEMA_VERSION = 1;
export const CLASSES = Object.freeze(["product", "environment-data", "infrastructure", "network", "script"]);

/** knowledge/error-classes.json, compiled. */
export function loadClassTable(file = join(pluginRoot(), "knowledge", "error-classes.json")) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (raw.schemaVersion !== 1) throw new Error(`${file}: unknown schemaVersion ${raw.schemaVersion}`);
  const rules = raw.rules.map((r) => {
    if (!CLASSES.includes(r.class)) throw new Error(`${file}: rule ${r.id} has an unknown class ${r.class}`);
    return { ...r, opRe: r.op ? new RegExp(r.op) : null, messageRe: r.message ? new RegExp(r.message, "i") : null };
  });
  return { rules, genericCodes: new Set(raw.genericCodes?.codes || []) };
}

// ── normalisation ──

// No \b: a GUID glued to `_` or letters (cart_3f2a…) must still go; only hex neighbours keep it.
const GUID = /(?<![0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?![0-9a-f])/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;
// A dropped connection's message carries the request line and hosts; none of it may reach comment.md or the history.
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
const HOST = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?\b/gi;

/** First line of a message without GUIDs, emails and numbers — the signature's text part. Pure. */
export function normalizeMessage(text) {
  const first = String(text ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  return first.replace(URL_RE, "<url>").replace(JWT, "<token>").replace(BEARER, "Bearer <token>").replace(EMAIL, "<email>").replace(IP, "<ip>").replace(HOST, "<host>").replace(GUID, "<id>").replace(NUMBER, "#").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Codes and messages of a GraphQL response body (`{"errors":[{message, extensions:{code}}]}`), if it is one. */
function graphqlParts(body) {
  try {
    const parsed = typeof body === "string" ? JSON.parse(body) : body;
    const errors = Array.isArray(parsed?.errors) ? parsed.errors : [];
    return {
      codes: errors.map((e) => e?.extensions?.code).filter(Boolean).map(String),
      messages: errors.map((e) => String(e?.extensions?.details || e?.message || "")).filter(Boolean),
    };
  } catch {
    return { codes: [], messages: [] };
  }
}

/** Codes written into a text that is not valid JSON any more (a cut or scrubbed ES message). */
function codesInText(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/"(?:code|errorCode)"\s*:\s*"([A-Za-z0-9_.-]+)"/g)) out.push(m[1]);
  return out;
}

// ── record sources ──

/**
 * One record per `LOADTEST_ERROR {json}` line of a job log. The line arrives either raw (`… LOADTEST_ERROR {"kind":…}`)
 * or inside k6's logfmt (`msg="##[error] LOADTEST_ERROR {\"kind\":…}" source=console`); both are read. Lines that do
 * not parse are counted, never guessed.
 */
export function parseLogRecords(text) {
  const records = [];
  let unparsed = 0;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const at = line.indexOf("LOADTEST_ERROR ");
    if (at === -1) continue;
    let obj = tryJson(line.slice(at + "LOADTEST_ERROR ".length).trim());
    if (!obj) {
      const msg = /msg="((?:[^"\\]|\\.)*)"/.exec(line);
      const unescaped = msg ? tryJson(`"${msg[1]}"`) : null;
      const inner = typeof unescaped === "string" ? unescaped.indexOf("LOADTEST_ERROR ") : -1;
      if (inner !== -1) obj = tryJson(unescaped.slice(inner + "LOADTEST_ERROR ".length).trim());
    }
    if (!obj || typeof obj !== "object" || !obj.op) {
      unparsed++;
      continue;
    }
    records.push(fromLogLine(obj));
  }
  return { records, unparsed };
}

function tryJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function fromLogLine(o) {
  const status = Number.isFinite(Number(o.status)) ? Number(o.status) : 0;
  const fromBody = graphqlParts(o.body);
  const codes = [...(Array.isArray(o.codes) ? o.codes.map(String) : []), ...fromBody.codes.filter((c) => !(o.codes || []).includes(c))];
  let messages = Array.isArray(o.messages) && o.messages.length ? o.messages.map(String) : fromBody.messages;
  if (!messages.length) messages = [o.transportError || String(o.body || "").split("\n")[0] || `HTTP ${status}`].filter(Boolean);
  return { op: String(o.op), kind: o.kind || null, status, transport: status === 0 || Boolean(o.transportError), codes, messages, phase: o.phase || null };
}

/**
 * One record per ES error document (errors.ndjson line: { time, metric, name, scenario, status, message }).
 * httpErrors messages are `<status> <transport error> <body…>`; graphqlErrors messages are the GraphQL errors joined
 * by `\n---\n`, then `Validation Errors: a; b` when the cart reported validation errors (_ParentRequest.js).
 */
export function fromEsDocument(doc) {
  const isHttp = doc.metric === "httpErrors";
  const status = doc.status === null || doc.status === undefined || doc.status === "" ? (isHttp ? 0 : 200) : Number(doc.status);
  let text = String(doc.message ?? "");
  if (isHttp) text = text.replace(/^\s*\d{1,3}\s*/, "");
  const jsonStart = text.indexOf("{");
  const fromBody = jsonStart !== -1 ? graphqlParts(text.slice(jsonStart)) : { codes: [], messages: [] };
  const codes = [...new Set([...fromBody.codes, ...codesInText(text)])];
  let messages;
  if (fromBody.messages.length) messages = fromBody.messages;
  else {
    const parts = text.split("\n---\n").map((p) => p.trim()).filter(Boolean);
    messages = [];
    for (const p of parts) {
      const v = /^Validation Errors:\s*(.*)$/s.exec(p);
      if (v) messages.push(...v[1].split(";").map((s) => s.trim()).filter(Boolean).map((s) => ({ validation: s })));
      else messages.push(p);
    }
    // A cart validation message names the rule, as an errorCode would: it leads (§7.4a prefers the code).
    messages = [...messages.filter((m) => typeof m === "object").map((m) => m.validation), ...messages.filter((m) => typeof m === "string")];
  }
  if (!messages.length) messages = [isHttp ? `HTTP ${status}` : "no message"];
  return { op: String(doc.name ?? "unknown"), kind: isHttp ? "http" : "graphql", status, transport: isHttp && status === 0, codes, messages, phase: null };
}

/** Records of an errors.ndjson text. */
export function parseEsRecords(ndjson) {
  const records = [];
  let unparsed = 0;
  for (const line of String(ndjson ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const doc = tryJson(line);
    if (!doc || typeof doc !== "object") unparsed++;
    else records.push(fromEsDocument(doc));
  }
  return { records, unparsed };
}

// ── signature and class ──

/** The code a signature uses: the first non-generic one (a cart errorCode beats extensions.code ValidationError). */
export function pickCode(codes, table) {
  return codes.find((c) => !table.genericCodes.has(c)) ?? null;
}

/** The message a signature shows: behind a generic wrapper code the cart's own message is the last one. */
function pickMessage(rec, table) {
  const hasGeneric = rec.codes.some((c) => table.genericCodes.has(c));
  return hasGeneric && rec.messages.length > 1 ? rec.messages[rec.messages.length - 1] : rec.messages[0];
}

function statusMatches(want, status) {
  return want.some((w) => (typeof w === "number" ? w === status : /^[1-5]xx$/.test(w) ? Math.floor(status / 100) === Number(w[0]) : false));
}

/** The class of one record: the first rule whose every condition holds. Pure. */
export function classify(rec, table) {
  for (const r of table.rules) {
    if (r.opRe && !r.opRe.test(rec.op)) continue;
    if (r.codes && !rec.codes.some((c) => r.codes.includes(c))) continue;
    if (r.messageRe && !rec.messages.some((m) => r.messageRe.test(String(m).trim()))) continue;
    if (r.status && !statusMatches(r.status, rec.status)) continue;
    if (r.transport !== undefined && Boolean(rec.transport) !== r.transport) continue;
    return { class: r.class, known: r.known === true, classDetermined: true, rule: r.id };
  }
  return { class: "product", known: false, classDetermined: false, rule: null };
}

/**
 * Records → signatures.json (knowledge/run-folder.md). Adds to the contract: `perOp` (class counts per operation,
 * the whole run), `perOpPlateau` (the same for plateau records — live runs only; legacy documents carry no
 * phase), `knownProduct`, `total`, `unparsed`.
 */
export function computeSignatures(records, table, { source, unparsed = 0 } = {}) {
  const bySig = new Map();
  const byClass = Object.fromEntries(CLASSES.map((c) => [c, 0]));
  const perOp = {};
  const perOpPlateau = source === "log" ? {} : null;
  let knownProduct = 0;
  for (const rec of records) {
    const code = pickCode(rec.codes, table);
    const message = normalizeMessage(pickMessage(rec, table));
    const signature = `${rec.op} · ${code || message || `HTTP ${rec.status}`}`;
    // Every record is classified, and a signature is one (text, class) pair: a 500 and a 502 that both read
    // "HTTP #" (or a Token 401 and 500) stay apart, so a product storm is never subtracted as network or stand data.
    const c = classify(rec, table);
    const key = `${signature}\u0000${c.class}\u0000${c.rule ?? ""}`;
    let s = bySig.get(key);
    if (!s) {
      s = { op: rec.op, code, message, signature, class: c.class, known: c.known, classDetermined: c.classDetermined, rule: c.rule, count: 0, plateauCount: 0, statuses: {} };
      bySig.set(key, s);
    }
    s.count++;
    if (rec.phase === "plateau") s.plateauCount++;
    s.statuses[String(rec.status)] = (s.statuses[String(rec.status)] || 0) + 1;
    byClass[s.class]++;
    if (s.known) knownProduct++;
    (perOp[rec.op] ||= {})[s.class] = (perOp[rec.op][s.class] || 0) + 1;
    if (perOpPlateau && rec.phase === "plateau") (perOpPlateau[rec.op] ||= {})[s.class] = (perOpPlateau[rec.op][s.class] || 0) + 1;
  }
  const texts = {};
  for (const s of bySig.values()) texts[s.signature] = (texts[s.signature] || 0) + 1;
  for (const s of bySig.values()) if (texts[s.signature] > 1) s.signature = `${s.signature} [${s.class}${s.rule ? `: ${s.rule}` : ""}]`;
  const signatures = [...bySig.values()].sort((a, b) => b.count - a.count || a.signature.localeCompare(b.signature));
  if (source !== "log") for (const s of signatures) s.plateauCount = null;
  return { schemaVersion: SIGNATURES_SCHEMA_VERSION, source, total: records.length, unparsed, signatures, byClass, knownProduct, perOp, perOpPlateau };
}

/** Convenience: a job log text → signatures.json. */
export function signaturesFromLog(text, table = loadClassTable()) {
  const { records, unparsed } = parseLogRecords(text);
  return computeSignatures(records, table, { source: "log", unparsed });
}

/** Convenience: an errors.ndjson text → signatures.json. */
export function signaturesFromEs(ndjson, table = loadClassTable()) {
  const { records, unparsed } = parseEsRecords(ndjson);
  return computeSignatures(records, table, { source: "es", unparsed });
}
