// scripts/script-check/har.mjs — the WALK side of the /loadtest-script comparison (spec §4.1 step 2).
//
// One HAR per VU group: the Playwright lane writes `session.har` when its browser context closes (vc-init
// bridge/har-scrub.mjs masks the sign-in passwords first), and the command saves it as
// test-results/<checkId>/har/<Group>.har. This module reads one such file and returns the GraphQL calls the
// frontend made, in the order the browser started them:
//   { seq, operationName, query, variables (SHAPE only — never values), filled (the NAMES of the filled variable paths,
//   for the variant forms of forms.mjs — never values), headers (no authorization / cookie) }
// A POST body may be one operation or an array (batched); a GET carries the operation in the query string.
// What the harness does not reproduce is listed as "outside the script": WebSocket traffic and GraphQL
// subscriptions seen in the HAR, plus the two channels that never reach a HAR at all (the frontend's GraphQL
// subscriptions over WebSocket frames and its queued mutations, which are batched in memory) — named always, so
// the summary says what the comparison could not see. Pure except readHarFile.
import { readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parse } from "graphql";
import { filledPaths } from "./forms.mjs";

/** Headers never carried into a comparison or a report: credentials, and HTTP/2 pseudo-headers. */
export const DROP_HEADERS = Object.freeze(["authorization", "cookie", "set-cookie"]);

/** Always listed: what the browser does that no HAR shows and the harness does not reproduce (spec §4.1). */
export const NEVER_IN_HAR = Object.freeze([
  "GraphQL subscriptions over WebSocket (push messages, cart updates) — frames are not HAR entries",
  "the frontend's queued mutations (batched in memory, flushed later) — not reproduced by the harness",
]);

/** The shape of a variables value: names and types, never the values (ids differ on every run). */
export function shapeOf(v) {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return v.length ? [shapeOf(v[0])] : [];
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = shapeOf(v[k]);
    return out;
  }
  return typeof v;
}

/** HAR / dump headers → a lower-cased object without credentials and pseudo-headers. */
export function cleanHeaders(headers) {
  const out = {};
  const list = Array.isArray(headers) ? headers.map((h) => [h.name, h.value]) : Object.entries(headers || {});
  for (const [name, value] of list) {
    const k = String(name || "").toLowerCase();
    if (!k || k.startsWith(":") || DROP_HEADERS.includes(k)) continue;
    out[k] = String(value ?? "");
  }
  return out;
}

/** The operation name a document declares (first operation), or null when it does not parse or names none. */
export function documentOperation(query) {
  try {
    const op = parse(String(query)).definitions.find((d) => d.kind === "OperationDefinition");
    return op ? { name: op.name ? op.name.value : null, type: op.operation } : null;
  } catch {
    return null;
  }
}

function isGraphqlUrl(url) {
  try {
    return /\/graphql\/?$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function bodiesOf(request) {
  if (request.method === "GET") {
    try {
      const u = new URL(request.url);
      const q = u.searchParams.get("query");
      if (!q) return [];
      let variables = {};
      try { variables = JSON.parse(u.searchParams.get("variables") || "{}"); } catch { variables = {}; }
      return [{ operationName: u.searchParams.get("operationName"), query: q, variables }];
    } catch {
      return [];
    }
  }
  const text = request.postData && typeof request.postData.text === "string" ? request.postData.text : "";
  if (!text) return [];
  try {
    const body = JSON.parse(text);
    return (Array.isArray(body) ? body : [body]).filter((b) => b && typeof b === "object");
  } catch {
    return [];
  }
}

/**
 * The GraphQL calls of one group's HAR, in start order.
 * @param {object} har  the parsed HAR
 * @param {{group?: string}} [opts]
 * @returns {{ group: string|null, requests: Array<object>, outside: string[], skipped: string[] }}
 */
export function harRequests(har, { group = null } = {}) {
  const entries = [...((har && har.log && har.log.entries) || [])];
  entries.sort((a, b) => String(a.startedDateTime || "").localeCompare(String(b.startedDateTime || "")));
  const requests = [];
  const outside = [...NEVER_IN_HAR];
  const skipped = [];
  let seq = 0;
  for (const e of entries) {
    const req = e.request || {};
    const url = String(req.url || "");
    if (/^wss?:/i.test(url) || e._resourceType === "websocket" || (e.response && e.response.status === 101)) {
      outside.push(`WebSocket ${url.replace(/\?.*$/, "")}`);
      continue;
    }
    if (!isGraphqlUrl(url) || !["POST", "GET"].includes(req.method)) continue;
    for (const body of bodiesOf(req)) {
      if (!body.query) {
        // A persisted-query hash without the text: nothing to compare the script's document with.
        skipped.push(`${body.operationName || "unnamed"}: no document text in the request (persisted query?)`);
        continue;
      }
      const op = documentOperation(body.query);
      const operationName = body.operationName || (op && op.name) || null;
      if (op && op.type === "subscription") {
        outside.push(`subscription ${operationName || "unnamed"}`);
        continue;
      }
      if (!operationName) {
        skipped.push("an anonymous GraphQL operation (no operationName)");
        continue;
      }
      requests.push({
        seq: ++seq,
        operationName,
        query: String(body.query),
        variables: shapeOf(body.variables || {}),
        filled: filledPaths(body.variables || {}),
        headers: cleanHeaders(req.headers),
        status: e.response ? e.response.status : null,
        at: e.startedDateTime || null,
      });
    }
  }
  return { group, requests, outside: [...new Set(outside)], skipped };
}

/** Read <dir>/<Group>.har → harRequests, the group named after the file. */
export function readHarFile(path) {
  let har;
  try {
    har = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`${path} is not a complete HAR (${e.message}) — close the browser so the lane writes it, then save it again`);
  }
  return harRequests(har, { group: basename(path).replace(/\.har(\.json)?$/i, "") });
}

// ── after the comparison: the saved HAR keeps no session secret ──

export const MASK = "********";
const SECRET_HEADERS = ["authorization", "proxy-authorization", "cookie", "set-cookie"];
const TOKEN_URL = /\/(connect|revoke)\/token\b/i;
// A token field in plain JSON ("access_token":"…") or inside an escaped JSON string (\"access_token\":\"…\").
const TOKEN_FIELD = /(\\?"(?:access_token|refresh_token|id_token|token|password)\\?"\s*:\s*\\?")[^"\\]*(\\?")/g;
// Query-string secrets: ?access_token=…, &code=…, &password=…
const QUERY_SECRET = /([?&](?:access_token|refresh_token|id_token|token|code|password)=)[^&#]*/gi;

/**
 * Mask, in place, what the walk account's session leaves in a HAR: authorization / cookie / set-cookie header values,
 * the cookie lists, the /connect/token and /revoke/token request and response bodies, and any access / refresh / id
 * token field in a response body. The GraphQL requests the comparison reads stay as they were. Returns the count.
 */
export function maskHar(har) {
  let n = 0;
  const maskHeaders = (list) => { for (const h of list || []) if (SECRET_HEADERS.includes(String(h.name || "").toLowerCase()) && h.value !== MASK) { h.value = MASK; n++; } };
  const maskCookies = (list) => { for (const c of list || []) if (c.value !== MASK) { c.value = MASK; n++; } };
  for (const e of (har && har.log && har.log.entries) || []) {
    const req = e.request || {};
    const res = e.response || {};
    maskHeaders(req.headers);
    maskHeaders(res.headers);
    maskCookies(req.cookies);
    maskCookies(res.cookies);
    const content = res.content || {};
    // A base64 body is decoded first, so the token rules below see (and mask) its text.
    if (content.encoding === "base64" && typeof content.text === "string") {
      try {
        content.text = Buffer.from(content.text, "base64").toString("utf8");
        delete content.encoding;
      } catch { content.text = MASK; n++; }
    }
    for (const holder of [req, res]) {
      if (typeof holder.url === "string" && QUERY_SECRET.test(holder.url)) { holder.url = holder.url.replace(QUERY_SECRET, `$1${MASK}`); n++; }
      QUERY_SECRET.lastIndex = 0;
      if (typeof holder.redirectURL === "string" && QUERY_SECRET.test(holder.redirectURL)) { holder.redirectURL = holder.redirectURL.replace(QUERY_SECRET, `$1${MASK}`); n++; }
      QUERY_SECRET.lastIndex = 0;
    }
    for (const q of req.queryString || []) if (/^(access_token|refresh_token|id_token|token|code|password)$/i.test(String(q.name || "")) && q.value !== MASK) { q.value = MASK; n++; }
    if (TOKEN_URL.test(String(req.url || ""))) {
      if (req.postData) {
        if (req.postData.text && req.postData.text !== MASK) { req.postData.text = MASK; n++; }
        for (const p of req.postData.params || []) if (p.value !== MASK) { p.value = MASK; n++; }
      }
      if (content.text && content.text !== MASK) { content.text = MASK; n++; }
    } else {
      for (const holder of [content, req.postData || {}]) {
        TOKEN_FIELD.lastIndex = 0;
        if (typeof holder.text === "string" && TOKEN_FIELD.test(holder.text)) {
          TOKEN_FIELD.lastIndex = 0;
          holder.text = holder.text.replace(TOKEN_FIELD, `$1${MASK}$2`);
          n++;
        }
      }
    }
    TOKEN_FIELD.lastIndex = 0;
  }
  return n;
}

/** Rewrite a saved walk HAR with maskHar applied (temp + rename). Returns the number of values masked. */
export function maskHarFile(path) {
  const har = JSON.parse(readFileSync(path, "utf8"));
  const n = maskHar(har);
  if (n) {
    // The file keeps the time it was saved at: save-har judges the next walk's HAR against it (script-check.mjs).
    const { atime, mtime } = statSync(path);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(har));
    renameSync(tmp, path);
    utimesSync(path, atime, mtime);
  }
  return n;
}
