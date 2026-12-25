// scripts/lib/signatures.mjs — error signatures and their classes (spec §7.4a, §7.1). Used by the report and the smoke.
//
// summary.json holds no error texts, so the classes come from the `LOADTEST_ERROR {json}` lines the harness prints on
// every failed request (core/ErrorLog.ts), read out of the job log (lib/log-lines.mjs). One signature per
// (operation, code) — the cart validation's errorCode or the GraphQL extensions.code — or, with no code, per
// (operation, first message line without GUIDs, numbers, e-mails, hosts and tokens). The class comes from
// knowledge/error-classes.json, first matching rule; no match ⇒ product with classDetermined:false. Only the
// signature, its normalised message and counts leave this module: a response body or a raw message is never written.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pluginRoot } from "./core.mjs";
import { parseMarkedLines } from "./log-lines.mjs";

export const SIGNATURES_SCHEMA_VERSION = 1;
export const CLASSES = Object.freeze(["product", "environment-data", "infrastructure", "network", "script"]);

const re = (s) => (s ? new RegExp(s, "i") : null);

/** knowledge/error-classes.json, compiled. */
export function loadClassTable(file = join(pluginRoot(), "knowledge", "error-classes.json")) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (raw.schemaVersion !== 1) throw new Error(`${file}: unknown schemaVersion ${raw.schemaVersion}`);
  const rules = raw.rules.map((r) => {
    if (!CLASSES.includes(r.class)) throw new Error(`${file}: rule ${r.id} has an unknown class ${r.class}`);
    return { ...r, opRe: r.op ? new RegExp(r.op) : null, codeRe: re(r.codeMatch), messageRe: re(r.message), transportRe: re(r.transportError) };
  });
  return { rules, genericCodes: new Set(raw.genericCodes?.codes || []) };
}

let cached = null;
/** The plugin's own table, read once. */
export const classTable = () => (cached ||= loadClassTable());

// ── normalisation ──

// No \b: a GUID glued to `_` or letters (cart_3f2a…) must still go; only hex neighbours keep it.
const GUID = /(?<![0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?![0-9a-f])/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;
// A dropped connection's message carries the request line and hosts; none of it may reach the report.
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
const HOST = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?\b/gi;

/** First line of a message without GUIDs, emails, numbers, URLs, hosts and tokens — the signature's text part. Pure. */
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

/**
 * One parsed LOADTEST_ERROR line → a record. `messages` are GraphQL or cart-validation messages only (what a message
 * rule may test); `display` is what the signature shows when there is no message — the transport error or the body's
 * first line, which no class rule ever tests (a 503 page saying "Service Unavailable" is not stand data).
 */
export function recordOf(o) {
  const status = Number.isFinite(Number(o.status)) ? Number(o.status) : 0;
  const fromBody = graphqlParts(o.body);
  const own = Array.isArray(o.codes) ? o.codes.map(String) : [];
  const codes = [...own, ...fromBody.codes.filter((c) => !own.includes(c))];
  const messages = Array.isArray(o.messages) && o.messages.length ? o.messages.map(String) : fromBody.messages;
  const display = messages.length ? null : String(o.transportError || String(o.body || "").split("\n")[0] || `HTTP ${status}`);
  return {
    op: String(o.op ?? "?"), group: o.group ?? null, kind: o.kind || null, status, transport: status === 0 || Boolean(o.transportError),
    transportError: o.transportError ? String(o.transportError) : null, codes, messages, display, phase: o.phase || null,
  };
}

/** The LOADTEST_ERROR records of a job log; a line that does not parse, or names no operation, is counted, never guessed. */
export function parseLogRecords(text) {
  const { items, unparsable } = parseMarkedLines(text, "LOADTEST_ERROR");
  const records = [];
  let unparsed = unparsable;
  for (const o of items) {
    if (!o || typeof o !== "object" || !o.op) unparsed++;
    else records.push(recordOf(o));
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
  if (!rec.messages.length) return rec.display;
  const hasGeneric = rec.codes.some((c) => table.genericCodes.has(c));
  return hasGeneric && rec.messages.length > 1 ? rec.messages[rec.messages.length - 1] : rec.messages[0];
}

function statusMatches(want, status) {
  return want.some((w) => (typeof w === "number" ? w === status : /^[1-5]xx$/.test(w) ? Math.floor(status / 100) === Number(w[0]) : false));
}

/** The class of one record: the first rule whose every condition holds. Pure. */
export function classify(rec, table = classTable()) {
  for (const r of table.rules) {
    if (r.opRe && !r.opRe.test(rec.op)) continue;
    // codes and codeMatch together: either may name the error.
    if ((r.codes || r.codeRe) && !rec.codes.some((c) => (r.codes || []).includes(c) || (r.codeRe && r.codeRe.test(c)))) continue;
    if (r.messageRe && !rec.messages.some((m) => r.messageRe.test(String(m).trim()))) continue;
    if (r.transportRe && !(rec.transportError && r.transportRe.test(rec.transportError))) continue;
    if (r.status && !statusMatches(r.status, rec.status)) continue;
    if (r.transport !== undefined && Boolean(rec.transport) !== r.transport) continue;
    return { class: r.class, known: r.known === true, classDetermined: true, rule: r.id };
  }
  return { class: "product", known: false, classDetermined: false, rule: null };
}

/** `<op> · <code or normalised message>` of one record. Pure. */
export function signatureOf(rec, table = classTable()) {
  return `${rec.op} · ${pickCode(rec.codes, table) || normalizeMessage(pickMessage(rec, table)) || `HTTP ${rec.status}`}`;
}

/**
 * Records → signatures.json: the signatures (most frequent first), `byClass`, `perOp` (class counts per operation,
 * the whole run), `perOpPlateau` (the same for plateau records), `knownProduct`, `total`, `unparsed`.
 */
export function computeSignatures(records, table = classTable(), { unparsed = 0 } = {}) {
  const bySig = new Map();
  const byClass = Object.fromEntries(CLASSES.map((c) => [c, 0]));
  const perOp = {};
  const perOpPlateau = {};
  let knownProduct = 0;
  for (const rec of records) {
    const code = pickCode(rec.codes, table);
    const message = normalizeMessage(pickMessage(rec, table));
    const signature = `${rec.op} · ${code || message || `HTTP ${rec.status}`}`;
    // A signature is one (text, class) pair: a 500 and a 502 that both read "HTTP #" stay apart, so a product storm
    // is never subtracted as network or stand data.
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
    if (rec.phase === "plateau") (perOpPlateau[rec.op] ||= {})[s.class] = (perOpPlateau[rec.op][s.class] || 0) + 1;
  }
  const texts = {};
  for (const s of bySig.values()) texts[s.signature] = (texts[s.signature] || 0) + 1;
  for (const s of bySig.values()) if (texts[s.signature] > 1) s.signature = `${s.signature} [${s.class}${s.rule ? `: ${s.rule}` : ""}]`;
  const signatures = [...bySig.values()].sort((a, b) => b.count - a.count || a.signature.localeCompare(b.signature));
  return { schemaVersion: SIGNATURES_SCHEMA_VERSION, source: "log", total: records.length, unparsed, signatures, byClass, knownProduct, perOp, perOpPlateau };
}

/** A job log text → signatures.json. */
export function signaturesFromLog(text, table = classTable()) {
  const { records, unparsed } = parseLogRecords(text);
  return computeSignatures(records, table, { unparsed });
}
