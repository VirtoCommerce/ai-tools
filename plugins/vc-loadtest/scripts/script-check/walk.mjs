// scripts/script-check/walk.mjs — one browser walk of one VU group, read for the §4.1a triage (spec §4.1a).
//
// har.mjs reads a walk for the COMPARISON (requests only, variables as shapes). The triage needs more: every call the
// page made, first-party or not, with its answer, so the detectors E1–E5 and S1–S9 can judge it, and the user action
// (journey step) each call belongs to. A walk is three files the /loadtest-script walk leaves in
// test-results/<checkId>/har/:
//   <Group>.walk<N>.har            the lane's scrubbed session.har (vc-init har-scrub.mjs; compare masks it again)
//   <Group>.walk<N>.steps.json     the step marks `script-check.mjs mark` wrote: [{ step, at, missing? }], one per
//                                  user action, written right BEFORE the action — `missing: true` when the page or
//                                  its control is gone (the action could not be done)
//   <Group>.walk<N>.console.json   optional: console errors the walk saw, [{ at, text, url? }]
// A call belongs to the last mark at or before its start (calls before the first mark belong to the first step).
//
// What leaves this module is only what the triage needs IN MEMORY: response bodies are parsed here and reduced to
// facts (errors, null roots, validation errors, effects, ids seen); the journal (decisions.json) stores HAR entry
// ids, never a body or a value. Variables are hashed (S1 compares identical variables without keeping them) and named
// by their filled paths (forms.mjs: the variant a call is). Pure
// except readWalk.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "graphql";
import { cleanHeaders, shapeOf } from "./har.mjs";
import { filledPaths } from "./forms.mjs";

/** Noise (§4.1a): not part of the load model — counted, never judged. */
const STATIC_EXT = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|css|js|mjs|map|json|txt|xml|webmanifest|mp4|webm)(\?|$)/i;
const STATIC_MIME = /^(image|font|video|audio)\/|^text\/css|javascript/i;

/** Canonical JSON of a value (sorted keys) — the hash S1 compares; never stored. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const hashOf = (v) => createHash("sha256").update(canonical(v)).digest("hex").slice(0, 16);

/** Every string value under keys named id / …Id in an object (the correlation ids of S4). */
export function idValues(v, out = new Set(), key = "") {
  if (Array.isArray(v)) for (const x of v) idValues(x, out, key);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) idValues(x, out, k);
  else if (typeof v === "string" && v && /(^id$|Id$|^number$)/.test(key)) out.add(v);
  return out;
}

/** Every string anywhere in a value (ids a later call may reuse). */
function allStrings(v, out) {
  if (Array.isArray(v)) for (const x of v) allStrings(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) allStrings(x, out);
  else if (typeof v === "string" && v.length >= 3 && v.length <= 200) out.add(v);
  return out;
}

/**
 * Every scalar leaf of a value by its path, arrays as `[]`: { "command.items[].quantity": [2] } — in memory only, for
 * H1 (coverage.mjs: a value the script hard-codes against what the page sends and where the page took it from); a
 * value is never written to a file. Pure.
 */
export function leafValues(v, prefix = "", out = {}) {
  if (Array.isArray(v)) { for (const x of v) leafValues(x, `${prefix}[]`, out); return out; }
  if (v && typeof v === "object") { for (const [k, x] of Object.entries(v)) leafValues(x, prefix ? `${prefix}.${k}` : k, out); return out; }
  if (prefix && (typeof v === "number" || typeof v === "string" || typeof v === "boolean")) (out[prefix] = out[prefix] || []).push(v);
  return out;
}

/** The root fields an operation's document selects (aliases resolved), and its type. */
export function rootFieldsOf(query) {
  try {
    const op = parse(String(query)).definitions.find((d) => d.kind === "OperationDefinition");
    if (!op) return { type: null, roots: [] };
    return { type: op.operation, roots: op.selectionSet.selections.filter((s) => s.kind === "Field").map((s) => (s.alias ? s.alias.value : s.name.value)) };
  } catch {
    return { type: null, roots: [] };
  }
}

/** Facts of a GraphQL answer the detectors read. */
export function answerFacts(body, roots) {
  const facts = { json: false, errors: [], dataNull: false, nullRoots: [], validationErrors: 0, errorCodes: [], validations: [] };
  let j;
  try { j = typeof body === "string" && body ? JSON.parse(body) : null; } catch { j = null; }
  if (!j || typeof j !== "object") return facts;
  facts.json = true;
  if (Array.isArray(j.errors)) facts.errors = j.errors.map((e) => String((e && e.extensions && e.extensions.code) || (e && e.message) || "error").split("\n")[0].slice(0, 120));
  if (!("data" in j) || j.data === null) facts.dataNull = true;
  else for (const r of roots) if (j.data && j.data[r] === null) facts.nullRoots.push(r);
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      if (k === "validationErrors" && Array.isArray(x)) {
        facts.validationErrors += x.length;
        for (const ve of x) facts.validations.push({ code: String((ve && ve.errorCode) || ""), objectType: String((ve && ve.objectType) || "") });
      }
      else if (k === "errorCode" && x) facts.errorCodes.push(String(x));
      else walk(x);
    }
  };
  walk(j.data);
  facts.data = j.data ?? null; // in memory only: the effect and contradiction checks read it
  return facts;
}

function hostOf(url) {
  try { return new URL(url).host.toLowerCase(); } catch { return ""; }
}

/** Why an entry is noise, or null (§4.1a: images, fonts, analytics, third-party hosts, CORS preflight, statics). */
export function noiseKind(entry, firstParty) {
  const req = entry.request || {};
  const url = String(req.url || "");
  const host = hostOf(url);
  if (req.method === "OPTIONS") return "cors-preflight";
  // The CDN's own analytics beacon on the storefront host (Cloudflare RUM): not the application's call.
  if (/\/cdn-cgi\//i.test(url)) return "cdn-analytics";
  // The GraphQL subscriptions' WebSocket (wss://…/graphql, 101 Switching Protocols): outside the script (§4.1).
  if (/^wss?:/i.test(url) || (entry.response && entry.response.status === 101)) return "websocket";
  if (/^(data|blob|chrome-extension):/i.test(url)) return "inline";
  if (host && !firstParty.has(host)) return "third-party";
  const mime = String((entry.response && entry.response.content && entry.response.content.mimeType) || "");
  if (/\/graphql\/?(\?|$)/i.test(url)) return null;
  if (STATIC_MIME.test(mime) || STATIC_EXT.test(new URL(url, "http://x").pathname)) return "static";
  if (/^text\/html/i.test(mime) && req.method === "GET") return "page";
  return null;
}

/**
 * One walk → its calls in start order, each with the user action it belongs to.
 * @param {{ har: object, marks: Array<{step, at, missing?}>, console?: Array<{at, text, url?}>, firstPartyHosts: string[], group: string, walk: number }} input
 */
export function readWalkCalls({ har, marks = [], console: consoleErrors = [], firstPartyHosts = [], group, walk }) {
  const firstParty = new Set(firstPartyHosts.map((h) => String(h).toLowerCase()));
  const entries = ((har && har.log && har.log.entries) || []).map((e, i) => ({ e, i }));
  entries.sort((a, b) => String(a.e.startedDateTime || "").localeCompare(String(b.e.startedDateTime || "")) || a.i - b.i);
  const steps = [...marks].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const stepAt = (t) => {
    let idx = 0;
    // A step marked missing (its control was not on the page) owns the calls made while looking for it — opening the
    // cart to find it empty loads the cart page; those calls are the missing step's, never the step before it (0.8.2:
    // 17 cart-page calls landed in "sign-in" as new operations). Its calls are not compared (performedSteps).
    for (let k = 0; k < steps.length; k++) if (String(steps[k].at) <= String(t)) idx = k;
    return steps.length ? idx : -1;
  };
  const noise = {};
  const calls = [];
  let seq = 0;
  for (const { e, i } of entries) {
    const kind = noiseKind(e, firstParty);
    if (kind) { noise[kind] = (noise[kind] || 0) + 1; continue; }
    const req = e.request || {};
    const res = e.response || {};
    const url = String(req.url || "");
    const host = hostOf(url);
    const headers = cleanHeaders(req.headers);
    const hasAuth = (req.headers || []).some((h) => String(h.name || "").toLowerCase() === "authorization" && h.value);
    const status = typeof res.status === "number" ? res.status : null;
    // No answer (status ≤ 0): a network failure text means the network failed (E4); no text, or the browser's own
    // cancellation text, means the page cancelled the call — navigation, sign-out, closing the context (D-028).
    const failure = String(res._failureText || e._failureText || res._error || e._error || "");
    const noAnswer = status === null || status <= 0;
    const cancelled = noAnswer && (!failure || /ERR_ABORTED|NS_BINDING_ABORTED/i.test(failure));
    const transport = noAnswer && !cancelled ? failure : null;
    const base = {
      id: `${group}.walk${walk}#${i}`, entry: i, seq: ++seq, group, walk, url: url.replace(/\?.*$/, ""), host, method: req.method,
      status, transportError: transport || null, cancelled, timeMs: typeof e.time === "number" ? e.time : null, at: e.startedDateTime || null,
      stepIndex: stepAt(e.startedDateTime || ""), hasAuth, headers,
      responseBytes: res.content && typeof res.content.size === "number" ? res.content.size : res.bodySize ?? null,
    };
    let bodies = [];
    if (/\/graphql\/?$/i.test(new URL(url, "http://x").pathname)) {
      const text = req.postData && typeof req.postData.text === "string" ? req.postData.text : "";
      try { const b = JSON.parse(text || "null"); bodies = (Array.isArray(b) ? b : [b]).filter((x) => x && typeof x === "object"); } catch { bodies = []; }
      if (req.method === "GET") {
        try { const u = new URL(url); bodies = [{ operationName: u.searchParams.get("operationName"), query: u.searchParams.get("query"), variables: JSON.parse(u.searchParams.get("variables") || "{}") }]; } catch { bodies = []; }
      }
    }
    if (!bodies.length) { calls.push({ ...base, graphql: false }); continue; }
    const answers = (() => {
      try { const t = res.content && typeof res.content.text === "string" ? res.content.text : ""; const j = JSON.parse(t); return Array.isArray(j) ? j.map((x) => JSON.stringify(x)) : [t]; } catch { return []; }
    })();
    bodies.forEach((b, k) => {
      const { type, roots } = rootFieldsOf(b.query || "");
      if (type === "subscription") return;
      const facts = answerFacts(answers[k] ?? answers[0] ?? "", roots);
      calls.push({
        ...base, id: bodies.length > 1 ? `${base.id}.${k}` : base.id, graphql: true, operationName: b.operationName || null, opType: type,
        query: b.query || null, variables: shapeOf(b.variables || {}), values: leafValues(b.variables || {}), filled: filledPaths(b.variables || {}), varsHash: hashOf(b.variables || {}),
        idsUsed: [...idValues(b.variables || {})], idsAnswered: [...allStrings(facts.data, new Set())], ...facts,
      });
    });
  }
  const consoleByStep = consoleErrors.map((c) => ({ ...c, stepIndex: stepAt(c.at || "") }));
  return { group, walk, steps: steps.map((s, k) => ({ index: k, step: s.step, at: s.at, missing: !!s.missing })), calls, noise, console: consoleByStep };
}

/** Read test-results/<checkId>/har/<Group>.walk<N>.{har,steps.json,console.json}. */
export function readWalk(dir, group, walk, firstPartyHosts) {
  const stem = join(dir, `${group}.walk${walk}`);
  const harPath = existsSync(`${stem}.har`) ? `${stem}.har` : `${stem}.har.json`;
  if (!existsSync(harPath)) return null;
  const har = JSON.parse(readFileSync(harPath, "utf8"));
  const marks = existsSync(`${stem}.steps.json`) ? JSON.parse(readFileSync(`${stem}.steps.json`, "utf8")) : [];
  const consoleErrors = existsSync(`${stem}.console.json`) ? JSON.parse(readFileSync(`${stem}.console.json`, "utf8")) : [];
  return readWalkCalls({ har, marks, console: consoleErrors, firstPartyHosts, group, walk });
}
