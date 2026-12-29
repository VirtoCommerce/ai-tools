// Read-only access to the team's knowledge base of observed platform behaviour (the public
// VirtoCommerce/vc-knowledge repository). Nothing here writes to it: captures and confirmations belong to the QA
// tooling in ai-tools, not to operator tasks.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { statePath } from "./state.mjs";

export const KB_RAW = "https://raw.githubusercontent.com/VirtoCommerce/vc-knowledge/main";
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const ID = /^KB-[0-9A-F]{8}$/;

const STOP = new Set(
  "the and for with that this from into when what does not are was were has have its it's than then them they there which while will can could should would page shows show storefront user".split(
    " ",
  ),
);

export const indexPath = (env = process.env) => join(dirname(statePath(env)), "kb-index.json");
export const isEntryId = (id) => ID.test(id);

// A coordinate is what entries are anchored on: a route, a REST call, a GraphQL operation or type field.
export function parseQuery(text) {
  const parts = text.split(/\s+/).filter(Boolean);
  const coords = [];
  const words = [];
  for (const p of parts) {
    if (/^\/[\w\-{}/.:#]*$/.test(p) || /^[A-Z]\w*\.\w+$/.test(p)) coords.push(p.replace(/\/+$/, "") || "/");
    else if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(p))
      words.push(...p.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)));
  }
  return { coords, words };
}

const pathOf = (anchor) => anchor.replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/, "").replace(/[?#].*$/, "").replace(/\/+$/, "") || "/";
const segments = (p) => p.split("/").filter(Boolean);
const segMatch = (a, b) => a === b || /^\{.*\}$/.test(a) || /^\{.*\}$/.test(b);

// 2 = same route (placeholders match anything), 1 = one route is a parent of the other, 0 = unrelated.
export function anchorMatch(coord, anchor) {
  const a = pathOf(anchor);
  if (!coord.startsWith("/")) return a === coord ? 2 : 0;
  if (!a.startsWith("/")) return 0;
  const x = segments(coord);
  const y = segments(a);
  const n = Math.min(x.length, y.length);
  if (n === 0) return 0;
  for (let i = 0; i < n; i++) if (!segMatch(x[i], y[i])) return 0;
  return x.length === y.length ? 2 : 1;
}

export function rank(entries, query, limit = 8) {
  const { coords, words } = parseQuery(query);
  const scored = [];
  for (const e of entries) {
    if (e.status && e.status !== "active") continue;
    let anchor = 0;
    for (const c of coords) for (const a of e.anchors || []) anchor = Math.max(anchor, anchorMatch(c, a));
    const text = [e.subject, e.question, ...(e.questions || [])].join(" ").toLowerCase();
    const overlap = words.filter((w) => text.includes(w)).length;
    if (!anchor && (words.length === 0 || overlap < Math.min(2, words.length))) continue;
    const score = anchor * 3 + overlap * 2 + Math.min(e.trust || 0, 5) * 0.3;
    scored.push({ e, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.e);
}

async function fetchText(url, fetchImpl) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

// Fresh cache, else the network, else a stale cache (said so), else null. `parse` throws on a body it cannot use.
async function cached(file, url, parse, { fetchImpl, now }) {
  let hit = null;
  try {
    hit = { value: parse(readFileSync(file, "utf8")), age: now - statSync(file).mtimeMs };
  } catch {
    // no usable cache
  }
  if (hit && hit.age < MAX_AGE_MS) return { value: hit.value, stale: false };
  try {
    const text = await fetchText(url, fetchImpl);
    const value = parse(text);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
    return { value, stale: false };
  } catch (err) {
    if (hit) return { value: hit.value, stale: true, why: err.message };
    return { value: null, why: err.message };
  }
}

const parseIndex = (text) => {
  const { entries } = JSON.parse(text);
  if (!Array.isArray(entries)) throw new Error("index.json has no entries");
  return entries;
};

export async function loadIndex({ env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const r = await cached(indexPath(env), `${KB_RAW}/index.json`, parseIndex, { fetchImpl, now });
  return { entries: r.value, stale: r.stale, why: r.why };
}

export async function loadEntry(id, { fetchImpl = fetch } = {}) {
  if (!isEntryId(id)) throw new Error(`not an entry id: ${id}`);
  return fetchText(`${KB_RAW}/entries/${id}.md`, fetchImpl);
}

// --- the domain maps and architecture notes in ai-tools (.claude/knowledge), read a section at a time ---

export const DOCS_RAW = "https://raw.githubusercontent.com/VirtoCommerce/ai-tools/main/.claude/knowledge";
export const DOC_FOLDERS = ["domain", "architecture"];
const DOC_NAME = /^[a-z0-9][a-z0-9-]*$/;
// About 3k tokens: map tables put a whole paragraph on one line, so a line count bounds nothing.
export const MAX_CHARS = 12000;

const cacheDir = (env) => join(dirname(statePath(env)), "kb-cache");

// The notes per folder with what each answers, from the generated roster in .claude/knowledge/README.md (a raw file:
// no API rate limit). The shape template is not a note.
export function parseRoster(text) {
  const out = {};
  let folder = null;
  for (const line of text.split("\n")) {
    const h = /^###\s+`([a-z]+)\/`/.exec(line);
    if (h) folder = DOC_FOLDERS.includes(h[1]) ? h[1] : null;
    const row = folder && /^\|\s*\[`([a-z0-9-]+)\.md`\]\([^)]*\)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (row && row[1] !== "domain-map") (out[folder] ||= []).push({ name: row[1], about: row[2] });
  }
  if (!out.domain) throw new Error("the knowledge roster lists no domain maps");
  return out;
}

export async function listDocs({ env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const r = await cached(join(cacheDir(env), "roster.md"), `${DOCS_RAW}/README.md`, parseRoster, { fetchImpl, now });
  return { docs: r.value, stale: r.stale, why: r.why };
}

export async function loadDoc(name, { env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  if (!DOC_NAME.test(name)) throw new Error(`not a note name: ${name}`);
  let why = "";
  for (const folder of DOC_FOLDERS) {
    const r = await cached(join(cacheDir(env), folder, `${name}.md`), `${DOCS_RAW}/${folder}/${name}.md`, (t) => t, { fetchImpl, now });
    if (r.value !== null) return { text: r.value, stale: r.stale, why: r.why };
    why = r.why;
  }
  return { text: null, why };
}

const headingOf = (line) => /^(#{1,6})\s+(.*)$/.exec(line);

export function outline(text) {
  const lines = text.split("\n");
  const out = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = !fence && headingOf(line);
    if (h) out.push({ level: h[1].length, title: h[2].trim(), line: i });
  });
  return out.map((h, k) => {
    const next = out.slice(k + 1).find((o) => o.level <= h.level);
    return { ...h, lines: (next ? next.line : lines.length) - h.line };
  });
}

const clip = (lines) => {
  const out = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length > MAX_CHARS && out.length) return { text: out.join("\n"), cut: true };
    out.push(line.length > MAX_CHARS ? `${line.slice(0, MAX_CHARS)} …` : line);
    size += line.length + 1;
  }
  return { text: out.join("\n"), cut: false };
};

// The first heading whose title contains every word asked for, down to the next heading of its level or above.
export function section(text, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const heads = outline(text);
  const matches = heads.filter((h) => words.every((w) => h.title.toLowerCase().includes(w)));
  if (!matches.length) return null;
  const h = matches[0];
  const { text: body, cut } = clip(text.split("\n").slice(h.line, h.line + h.lines));
  return { title: h.title, text: body, cut, others: matches.slice(1).map((m) => m.title) };
}

// Lines (a paragraph or a table row each) containing every word, under the heading they sit in.
export function find(text, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { text: "", cut: false, count: 0 };
  const heads = outline(text);
  const lines = text.split("\n");
  const hits = [];
  lines.forEach((line, i) => {
    if (headingOf(line) || !words.every((w) => line.toLowerCase().includes(w))) return;
    const under = heads.filter((h) => h.line < i && i < h.line + h.lines).pop();
    hits.push(`[${under ? under.title : "top"}] ${line.trim()}`);
  });
  return { ...clip(hits), count: hits.length };
}
