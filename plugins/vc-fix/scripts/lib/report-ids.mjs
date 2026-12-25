// Refuses a tracker comment body that carries a BARE internal id (VCST-7005).
//
// WHY. A run names its rows by internal ids — acceptance criteria `AC-n`, checklist rows `C-n`,
// scenario rows `SC-n` / `SC-n.m`, scenarios `S-n`, visual rows `VIS-n` / `PIX-n`, prior bugs
// `PB-n`, risks `R-n`, round bugs `B-n`. The verdict writer and /qa-report copied them verbatim into
// Jira ("AC-2: PASS", a table cell holding only "AC-28"), and a developer reading the ticket cannot
// tell what any of them means. An id is allowed only as a citation: in brackets or parentheses after
// plain words on the same line or table cell — "Discount shown on the cart (AC-2)".
//
// ONE DETECTION, TWO CALLERS. qa-report's render.mjs refuses before it writes the comment, and the
// ai-tools repo's scripts/tracker/comment.mjs refuses before it posts. vc-fix is self-contained and
// may not import from the repo root, so this file lives in the plugin and the repo script imports it
// (the same direction as scripts/lib/env-facts.ts → plugins/vc-fix/skills/qa-fix-routing/).
//
// What passes: a tracker key (VCST-1234 and any other `[A-Z]{2,}-n` key whose prefix is not one of the
// above — the lookbehind refuses a letter before the prefix, so `VCST-12` never reads as `C-12`); an id
// inside a file name, path or URL (`LOOK-C-28-actions.png`); anything in a code block (``` fence, wiki
// {code}/{noformat}, HTML <pre>/<code>) or an inline code span — a server response is quoted verbatim.

const PREFIX = "(?:AC|SC|VIS|PIX|PB|C|S|R|B)";
// Not preceded by a letter, digit, `_`, `-`, `/`, `.` or `#` (a key, a file name, a path, an anchor);
// not followed by a word char, `-`, or a `.x` that would make it part of a file name.
const ID = new RegExp(`(?<![\\w/.#-])${PREFIX}-\\d+(?:\\.\\d+)?(?![\\w-]|\\.[A-Za-z_])`, "g");
const WORD = /\p{L}{2,}/u;

/** Blank out what is never inspected: URLs, images, inline code — keeping offsets is not needed. */
function scrub(line) {
  return line
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")        // markdown image
    .replace(/![^!\s|][^!\n]*?\.(?:png|gif|jpe?g|webp|svg)(?:\|[^!\n]*)?!/gi, " ") // wiki image
    .replace(/`[^`]*`/g, " ")
    .replace(/\{\{[^}]*\}\}/g, " ")                // wiki monospace
    .replace(/<code>[\s\S]*?<\/code>/gi, " ");
}

/** The units an id must be explained within: a table cell (markdown / wiki `|`, HTML cell or item), else the line. */
function segments(line) {
  return line
    .replace(/<\/?(?:td|th|tr|li|p|br|div|table|ul|ol)\b[^>]*>/gi, "\u0001")
    .replace(/<[^>]+>/g, " ")
    .split(/\u0001|(?<!\\)\|/);
}

/** Bare ids of one segment: an id counts as a citation when it sits inside ( ) or [ ] opened after a plain word. */
function bareIn(seg) {
  const out = [];
  for (const m of seg.matchAll(ID)) {
    // the outermost bracket still open at the id
    let open = -1;
    const stack = [];
    for (let i = 0; i < m.index; i++) {
      const ch = seg[i];
      if (ch === "(" || ch === "[") stack.push(i);
      else if ((ch === ")" || ch === "]") && stack.length) stack.pop();
    }
    if (stack.length) open = stack[0];
    const before = open < 0 ? null : seg.slice(0, open).replace(ID, " ");
    if (before === null || !WORD.test(before)) out.push(m[0]);
  }
  return out;
}

/**
 * @param {string} body
 * @returns {{ line: number, ids: string[], text: string }[]} every line holding a bare internal id
 */
export function findBareIds(body) {
  if (typeof body !== "string" || !body) return [];
  const hits = [];
  const lines = body.split(/\r?\n/);
  let fence = null; // the closing pattern of the code block we are in
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (fence) { if (fence.test(raw)) fence = null; continue; }
    if (/^\s*```/.test(raw)) { fence = /^\s*```\s*$/; continue; }
    const wikiCode = /^\s*\{(code|noformat)(?::[^}]*)?\}/.exec(raw);
    if (wikiCode) {
      // a one-line {code}…{code} closes itself; otherwise skip to the closing tag
      if ((raw.match(new RegExp(`\\{${wikiCode[1]}`, "g")) ?? []).length < 2) fence = new RegExp(`\\{${wikiCode[1]}\\}`);
      continue;
    }
    let line = raw;
    if (/<pre\b/i.test(line)) {
      if (!/<\/pre>/i.test(line)) { fence = /<\/pre>/i; line = line.replace(/<pre\b[\s\S]*$/i, ""); }
      else line = line.replace(/<pre\b[\s\S]*?<\/pre>/gi, " ");
    }
    const ids = segments(scrub(line)).flatMap(bareIn);
    if (ids.length) hits.push({ line: i + 1, ids: [...new Set(ids)], text: raw.trim().slice(0, 120) });
  }
  return hits;
}

/**
 * @param {string} body
 * @returns {string|null} a ready-to-print refusal naming each offending line, or null when the body is fine
 */
export function bareIdRefusal(body) {
  const hits = findBareIds(body);
  if (!hits.length) return null;
  const rows = hits.map(h => `    line ${String(h.line).padStart(4)}  ${h.ids.join(", ")}\n              ${h.text}`).join("\n");
  return (
    `This comment names internal ids a developer cannot read (AC-n, C-n, SC-n, S-n, VIS-n, PIX-n, PB-n, R-n, B-n):\n\n` +
    `${rows}\n\n` +
    `    Say what each one is in plain words and keep the id only as a citation in brackets after them:\n` +
    `      "Discount shown on the cart (AC-2)" — not "AC-2: PASS", and never a cell holding only "AC-2".\n` +
    `    Tracker keys (VCST-1234), file names and code blocks are not flagged.`
  );
}
