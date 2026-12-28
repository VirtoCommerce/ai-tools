// scripts/lib/log-lines.mjs — `<MARKER> {json}` lines out of a GitHub Actions job log (`gh run view --log`), whatever
// wraps them: the Actions prefix (job, step, timestamp), k6's logfmt `msg="…"` quoting or its JSON log format, the
// workflow's `##[error]` annotation that keeps the JSON escaped once, ANSI
// colour codes. Used for the harness's LOADTEST_ERROR lines (status, codes, messages, a short payload — no
// credentials). Pure.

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
    const rest = k === -1 ? raw.slice(idx + marker.length) : text.slice(k + marker.length);
    // The workflow's own `##[error]` annotation of a k6 error line (harness v2 in CI, sprint 26-26) keeps the JSON
    // escaped once (`{\"kind\":…}`) with no msg="…" around it: unescape it once more and read it again.
    const obj = firstJsonObject(rest) || (/^\s*\{\\"/.test(rest) ? firstJsonObject(unescapeGoString(rest)) : null);
    if (obj) out.push(obj);
    else unparsable++;
  }
  return { items: out, unparsable };
}

/** The `LOADTEST_ERROR` lines of a log, parsed, in log order. */
export function parseErrorLines(text) {
  return parseMarkedLines(text, "LOADTEST_ERROR").items;
}
