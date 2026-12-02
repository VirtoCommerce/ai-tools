// Refuses a MARKDOWN body on the Jira v2 (wiki) API (VCST-7005).
//
// `--attach` (and `--wiki`) send the body through the v2 comment API, where the WHOLE body is wiki markup
// (tracker-ops.md §5c). A Markdown body posts 200 OK there and shows literal `**` / `##`, and its
// screenshots do not render. Nothing is converted here: the caller renders the wiki body it meant to send
// (render.mjs `--dialect wiki`, or `npm run tracker:wiki -- <md> <out.wiki.txt>`).
//
// The bar is "cannot be wiki": `*bold*`, `h2.`, `!image.png|width=700!`, `[text|url]`, `# item` (a wiki
// numbered list) and `## item` under a `#` item (a nested one) all pass. Code blocks are not inspected.

const PATTERNS = [
  { token: "**bold**", re: /\*\*[^*\s][^*\n]*?\*\*/ },
  { token: "``` fence", re: /^\s*```/ },
  { token: "![image](path)", re: /!\[/ },
  { token: "[text](url)", re: /(?<!\\)\[[^\]\n|]+\]\([^)\s]+\)/ },
];

/** @returns {{ token: string, line: number, text: string }[]} the first line of each Markdown construct */
export function findMarkdown(body) {
  if (typeof body !== "string" || !body) return [];
  const lines = body.split(/\r?\n/);
  const hits = [];
  const seen = new Set();
  const hit = (token, i) => { if (!seen.has(token)) { seen.add(token); hits.push({ token, line: i + 1, text: lines[i].trim().slice(0, 80) }); } };
  let inCode = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (inCode) { if (inCode.test(l)) inCode = null; continue; }
    const code = /^\s*\{(code|noformat)(?::[^}]*)?\}/.exec(l);
    if (code) { if ((l.match(new RegExp(`\\{${code[1]}`, "g")) ?? []).length < 2) inCode = new RegExp(`\\{${code[1]}\\}`); continue; }
    for (const p of PATTERNS) if (p.re.test(l)) hit(p.token, i);
    // `## Heading` — but `##` right under a `#` line is a nested wiki numbered list, and a lone `# x` is a wiki list item.
    if (/^#{2,6}\s+\S/.test(l) && !/^#/.test(lines[i - 1] ?? "")) hit("## heading", i);
  }
  return hits;
}

/** @returns {string|null} a ready-to-print refusal, or null when the body reads as wiki markup */
export function markdownOnWikiRefusal(body, why = "--attach") {
  const hits = findMarkdown(body);
  if (!hits.length) return null;
  const rows = hits.map(h => `    line ${String(h.line).padStart(4)}  ${h.token}\n              ${h.text}`).join("\n");
  return (
    `${why} sends this body through the Jira v2 API, which reads WIKI markup — but the body is MARKDOWN.\n` +
    `    It would post 200 OK, show literal markup, and its screenshots would not render (tracker-ops.md §5c).\n\n${rows}\n\n` +
    `    Post the wiki body instead (nothing is converted for you):\n` +
    `      a /qa-report comment: render.mjs … --dialect wiki   → comment.wiki\n` +
    `      any other Markdown:   npm run tracker:wiki -- <body.md> <body.wiki.txt>\n` +
    `    then --body-file that file.`
  );
}
