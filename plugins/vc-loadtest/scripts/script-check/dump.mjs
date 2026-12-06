// scripts/script-check/dump.mjs — the SCRIPT side of the /loadtest-script comparison (spec §4.1, §6 DUMP_REQUESTS).
//
// The script's variables are built by JS (`getVars`), so they are observed, not parsed: a `smoke` with
// `--dump-requests` makes `_ParentRequest.dump()` print one line per GraphQL request,
//   LOADTEST_DUMP {"seq":n,"group":"Group3","op":"AddOrUpdateCartShipment_Init","operationName":"AddOrUpdateCartShipment","variables":{…},"headers":{…}}
// (no authorization, no cookie; Token and Logout override request() and never dump). This module reads those lines
// out of `gh run view --log` text — whatever wraps them: the Actions prefix (job, step, timestamp), k6's logfmt
// `msg="…"` quoting or its JSON log format, ANSI colour codes — and returns the same shape har.mjs returns for the
// walk, per group in seq order, with the variables reduced to their SHAPE. The script's document per operation
// comes from the harness's graphql/<operationName>.graphql (one file per operation; variants such as
// AddOrUpdateCartShipment_Init share their base operation's file). `LOADTEST_ERROR {json}` lines are read the same
// way (parseMarkedLines) for the debug gate, and `LOADTEST_RESP {seq, group, op, status, bytes, hasErrors, hasData}`
// (the answer to the dumped request with the same seq) is attached to its call as `resp`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanHeaders, shapeOf } from "./har.mjs";

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

/** The first balanced JSON object in `text` (string-aware), parsed; null when there is none. */
export function firstJsonObject(text) {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

const SIMPLE_ESC = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", a: "\x07", v: "\x0b", '"': '"', "'": "'", "\\": "\\", "/": "/" };

/**
 * Unescape a Go %q / JSON string body: \n \t …, \xHH, \uHHHH (JSON surrogate pairs included), \UHHHHHHHH (Go's
 * escape for a rune outside the BMP — an emoji in a variable value) and \NNN octal. An unknown escape keeps its
 * character, so one odd value never drops the whole line.
 */
export function unescapeGoString(inner) {
  return String(inner).replace(/\\(U[0-9a-fA-F]{8}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[0-7]{3}|.)/g, (_, e) => {
    if (e[0] === "U") {
      const cp = parseInt(e.slice(1), 16);
      return cp <= 0x10ffff ? String.fromCodePoint(cp) : "\ufffd";
    }
    if (e[0] === "u" || (e[0] === "x" && e.length === 3)) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]{3}$/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return SIMPLE_ESC[e] ?? e;
  });
}

/** The quoted string that starts at `from` (the char after the opening quote), unescaped (Go / JSON quoting). */
function unquoteFrom(line, from) {
  let end = from;
  for (; end < line.length; end++) {
    if (line[end] === "\\") end++;
    else if (line[end] === '"') break;
  }
  return unescapeGoString(line.slice(from, end));
}

/** Every `<marker> {json}` in a log text → the parsed objects, in log order. Lines that do not parse are counted. */
export function parseMarkedLines(text, marker) {
  const out = [];
  let unparsable = 0;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const idx = raw.indexOf(marker);
    if (idx === -1) continue;
    // Quoted by k6 (logfmt msg="…" or the JSON log format "msg":"…"): the JSON inside is escaped once more, and a
    // colour code may sit between the quote and the marker.
    const q = raw.lastIndexOf('msg="', idx);
    const j = raw.lastIndexOf('"msg":"', idx);
    let text = raw;
    if (q !== -1 && q > j) text = unquoteFrom(raw, q + 5);
    else if (j !== -1) text = unquoteFrom(raw, j + 7);
    text = text.replace(ANSI, "");
    const k = text.indexOf(marker);
    const obj = firstJsonObject(k === -1 ? raw.slice(idx + marker.length) : text.slice(k + marker.length));
    if (obj) out.push(obj);
    else unparsable++;
  }
  return { items: out, unparsable };
}

/**
 * The script's requests per group from a smoke log.
 * @returns {{ groups: Record<string, Array<object>>, unparsable: number, lines: number }}
 */
export function parseDumpLog(text) {
  const { items, unparsable } = parseMarkedLines(text, "LOADTEST_DUMP");
  const groups = {};
  for (const d of items) {
    const group = d.group || "unknown";
    (groups[group] ||= []).push({
      seq: Number(d.seq) || 0,
      op: d.op || d.operationName,
      operationName: d.operationName || String(d.op || "").replace(/_.*$/, ""),
      variables: shapeOf(d.variables || {}),
      headers: cleanHeaders(d.headers),
    });
  }
  for (const list of Object.values(groups)) list.sort((a, b) => a.seq - b.seq);
  // LOADTEST_RESP (harness ≥ 570abbf): the answer to the dumped request with the same group + seq — status, body
  // size, whether it carried GraphQL errors and data. No body. Attached to its call as `resp`.
  const resp = parseMarkedLines(text, "LOADTEST_RESP");
  for (const r of resp.items) {
    const call = (groups[r.group || "unknown"] || []).find((c) => c.seq === Number(r.seq));
    if (call) call.resp = { status: Number(r.status), bytes: Number(r.bytes), hasErrors: !!r.hasErrors, hasData: !!r.hasData };
  }
  return { groups, unparsable: unparsable + resp.unparsable, lines: items.length, respLines: resp.items.length };
}

/** The `LOADTEST_ERROR` lines of a log (spec §6: status, codes, messages, a short payload — no credentials). */
export function parseErrorLines(text) {
  return parseMarkedLines(text, "LOADTEST_ERROR").items;
}

/** The script's GraphQL documents: { operationName: text } from <loadTests>/graphql/*.graphql. */
export function readScriptDocuments(loadTestsDir) {
  const dir = join(loadTestsDir, "graphql");
  const docs = {};
  if (!existsSync(dir)) return docs;
  for (const f of readdirSync(dir)) if (f.endsWith(".graphql")) docs[f.slice(0, -".graphql".length)] = readFileSync(join(dir, f), "utf8");
  return docs;
}

/** The request class file a full operation name lives in (the variant's own file, else its base). */
export function requestClassFile(loadTestsDir, op) {
  const own = join(loadTestsDir, "requests", `${op}.js`);
  if (existsSync(own)) return own;
  const base = join(loadTestsDir, "requests", `${String(op).replace(/_.*$/, "")}.js`);
  return existsSync(base) ? base : null;
}
