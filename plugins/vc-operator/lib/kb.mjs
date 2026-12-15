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

// A coordinate is what entries are anchored on: a route, a REST call, a GraphQL operation.
export function parseQuery(text) {
  const parts = text.split(/\s+/).filter(Boolean);
  const coords = [];
  const words = [];
  for (const p of parts) {
    if (/^\/[\w\-{}/.:#]*$/.test(p) || /^(Query|Mutation)\.\w+$/.test(p)) coords.push(p.replace(/\/+$/, "") || "/");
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

// Fresh cache, else the network, else a stale cache (said so), else null.
export async function loadIndex({ env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const file = indexPath(env);
  let cached = null;
  try {
    cached = { entries: JSON.parse(readFileSync(file, "utf8")).entries, age: now - statSync(file).mtimeMs };
  } catch {
    // no usable cache
  }
  if (cached && cached.age < MAX_AGE_MS) return { entries: cached.entries, stale: false };
  try {
    const text = await fetchText(`${KB_RAW}/index.json`, fetchImpl);
    const { entries } = JSON.parse(text);
    if (!Array.isArray(entries)) throw new Error("index.json has no entries");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
    return { entries, stale: false };
  } catch (err) {
    if (cached) return { entries: cached.entries, stale: true, why: err.message };
    return { entries: null, why: err.message };
  }
}

export async function loadEntry(id, { fetchImpl = fetch } = {}) {
  if (!isEntryId(id)) throw new Error(`not an entry id: ${id}`);
  return fetchText(`${KB_RAW}/entries/${id}.md`, fetchImpl);
}
