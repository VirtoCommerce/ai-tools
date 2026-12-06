// Source: plugins/vc-fix/skills/qa-fix-routing/jira.mjs (pinnedOrigin, safePath, the call() wrapper and its error lines, comment / edit-comment / attach) and plugins/vc-fix/skills/qa-fix-routing/raw-out.mjs (timedFetch) — copied, not imported: vc-loadtest takes no dependency on vc-fix (spec §2.4). Change the source first, then this copy.
//
// scripts/lib/jira.mjs — the part of Jira Cloud REST that /loadtest-report needs: one JQL search, a v2 wiki comment
// (create, read, edit, list) and an attachment. Used only by scripts/tools/publish.mjs, the `loadtest-publish`
// bridge tool, which holds JIRA_API_TOKEN.
//
// HOST PINNING: every request goes to the profile's `tracker.baseUrl` (written by /project-init) and nowhere else —
// no argument and no env var changes the host. Paths must be `/rest/…`. Auth: Basic JIRA_EMAIL:JIRA_API_TOKEN.
// Nothing here prints the token. Markdown is converted to wiki markup (mdToWiki) for the comment: the report is
// written once as comment.md and posted through the v2 API, which renders headings and tables.
import { readFileSync } from "node:fs";
import { basename } from "node:path";

export const FETCH_TIMEOUT_MS = 30_000;
export const UPLOAD_TIMEOUT_MS = 120_000;

/** The pinned Jira origin from the profile. Pure. */
export function pinnedOrigin(profile) {
  const raw = String(profile?.tracker?.baseUrl || "").trim();
  if (!raw) return { error: "the profile has no tracker.baseUrl — run /project-init (the vc-init plugin) for this Jira project" };
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { error: `tracker.baseUrl "${raw}" is not a URL — fix it with /project-init --check` };
  }
  if (u.protocol !== "https:") return { error: `tracker.baseUrl must be https, got ${u.protocol}` };
  return { origin: u.origin };
}

/** A request path this module may send: `/rest/…`, no scheme, no host, no traversal. Pure. */
export function safePath(path) {
  const p = String(path || "");
  return p.startsWith("/rest/") && !p.includes("://") && !p.includes("\\") && !/(^|\/)\.\.(\/|$)/.test(p) && !/[\r\n]/.test(p);
}

/** fetch() that never hangs: the whole exchange, body included, is aborted after `ms`. */
export async function timedFetch(url, opts = {}, ms = FETCH_TIMEOUT_MS, label = "the request") {
  try {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
    const body = await res.arrayBuffer();
    return new Response([101, 204, 205, 304].includes(res.status) ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (e) {
    throw e?.name === "TimeoutError" || e?.name === "AbortError" ? new Error(`${label} timed out after ${ms / 1000} s`) : e;
  }
}

/**
 * A client bound to one origin. Every method rejects with an Error whose message is one line (never the token).
 * @param {{ origin: string, email: string, token: string, fetchImpl?: typeof timedFetch }} o
 */
export function createJira({ origin, email, token, fetchImpl = timedFetch }) {
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  const call = async (method, path, { body, headers = {}, timeout = FETCH_TIMEOUT_MS } = {}) => {
    if (!safePath(path)) throw new Error(`refusing ${method} ${JSON.stringify(path)} — only /rest/… on ${origin}`);
    const isForm = body instanceof FormData;
    const res = await fetchImpl(`${origin}${path}`, {
      method,
      headers: { Authorization: auth, Accept: "application/json", ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    }, timeout, `${method} ${path}`);
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new Error(`HTTP ${res.status} for ${method} ${path} — the Jira token was rejected. Store a fresh one: node "<VC_SECRETS>" set jira-token`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${method} ${path}: ${text.slice(0, 300)}`);
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { _raw: text };
    }
  };
  return {
    call,
    /** JQL search (the enhanced endpoint), at most `max` issues. */
    search: async (jql, { fields = ["summary", "status"], max = 20 } = {}) => {
      const out = await call("POST", "/rest/api/3/search/jql", { body: { jql, fields, maxResults: max } });
      return (out.issues || []).map((i) => ({ key: i.key, summary: i.fields?.summary ?? null, status: i.fields?.status?.name ?? null }));
    },
    /** v2 comments of an issue (wiki bodies), newest first, every page up to `max` (an id seen twice is kept once). */
    comments: async (key, { max = 2000, pageSize = 100 } = {}) => {
      const seen = new Map();
      for (let startAt = 0; startAt < max; startAt += pageSize) {
        const out = await call("GET", `/rest/api/2/issue/${encodeURIComponent(key)}/comment?startAt=${startAt}&maxResults=${pageSize}&orderBy=-created`);
        const page = out.comments || [];
        for (const c of page) if (!seen.has(String(c.id))) seen.set(String(c.id), { id: String(c.id), body: String(c.body ?? "") });
        if (!page.length || (Number.isFinite(out.total) && startAt + page.length >= out.total)) break;
      }
      return [...seen.values()];
    },
    getComment: (key, id) => call("GET", `/rest/api/2/issue/${encodeURIComponent(key)}/comment/${id}`).then((c) => ({ id: String(c.id), body: String(c.body ?? "") })),
    addComment: (key, wiki) => call("POST", `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, { body: { body: wiki } }).then((c) => ({ id: String(c.id) })),
    editComment: (key, id, wiki) => call("PUT", `/rest/api/2/issue/${encodeURIComponent(key)}/comment/${id}`, { body: { body: wiki } }).then((c) => ({ id: String(c.id) })),
    attach: async (key, file) => {
      const form = new FormData();
      form.append("file", new Blob([readFileSync(file)]), basename(file));
      const out = await call("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, { body: form, headers: { "X-Atlassian-Token": "no-check" }, timeout: UPLOAD_TIMEOUT_MS });
      return (Array.isArray(out) ? out : []).map((a) => ({ id: String(a.id), filename: a.filename }));
    },
  };
}

/**
 * The Markdown subset the report writes → Jira wiki markup. Headings, **bold**, `code`, pipe tables (the first row
 * a header), `- ` bullets, [text](url) links. Anything else passes through. Pure.
 */
export function mdToWiki(md) {
  const lines = String(md).replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const inline = (s) => s
    .replace(/`([^`]+)`/g, (_, c) => `{{${c.replace(/[{}]/g, "")}}}`)
    .replace(/\*\*([^*]+)\*\*/g, "*$1*")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "[$1|$2]");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push(`h${h[1].length}. ${inline(h[2])}`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, "/")) || " ");
      const isSep = (l) => /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/.test(l);
      const header = !isSep(line) && lines[i + 1] !== undefined && isSep(lines[i + 1]);
      if (isSep(line)) continue;
      out.push(header ? `||${cells(line).join("||")}||` : `|${cells(line).join("|")}|`);
      continue;
    }
    const b = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (b) {
      out.push(`${"*".repeat(1 + Math.floor(b[1].length / 2))} ${inline(b[2])}`);
      continue;
    }
    out.push(inline(line));
  }
  return out.join("\n");
}

/** The line every vc-loadtest comment ends with: lets a later publish of the same run find and amend it. */
export const runMarker = (runId) => `vc-loadtest run ${runId}`;
