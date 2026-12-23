/**
 * email-inbox.mjs — the ONE way a script or a case reads an email the platform sent: a code, a link, a body.
 *
 * Why: from VirtoCommerce.Notifications 3.1022.0 / 3.1018.3 (VCST-7087) the notification journal keeps the FACT
 * of a message (type, recipient, subject, status, dates) but its Body/Message is `[REDACTED] content-ref:{id}`;
 * the content lives encrypted until delivery and only the sender decrypts it. A code or link is then readable
 * only where the email was DELIVERED: a test mailbox (an SMTP sink) the stand sends to.
 *
 * Source, per env (`.env.<env>`, never hardcoded here):
 *   EMAIL_SOURCE=journal   the body from POST /api/notifications/journal — stands below 3.1022.0. A redacted row
 *                          THROWS EmailContentRedacted (it never waits out the timeout on a body that cannot hold it).
 *   EMAIL_SOURCE=mailbox   a test mailbox the stand's SMTP sends to. MAILBOX_KIND names its adapter (one of
 *                          MAILBOX_KINDS below — any sink works once it has an adapter: search + fetch, nothing
 *                          else), MAILBOX_URL its API, MAILBOX_USER / MAILBOX_PASSWORD its Basic auth when set,
 *                          MAILBOX_QUERY extra search terms in the sink's own syntax (e.g. a tag on a shared sink).
 *                          With an admin `api` and a `type`, the journal's METADATA picks the notification (its
 *                          subject, createdDate, status, sendDate): only a row with status Sent is looked for, and the
 *                          mailbox message is the one to that recipient with that subject received closest to its
 *                          sendDate; without them, the newest message to the recipient after `after`.
 *
 * Library:
 *   createEmailReader({ api, env })  → { source, readEmail, readCode, readLink, journalRecords }
 *     api: async (method, path, body, opts) => json — an ADMIN-authenticated platform call (seed-common `api`,
 *          or a module's own wrapper). Needed for EMAIL_SOURCE=journal and for picking by `type`.
 *   readEmail({ to, type, after, excludeIds, timeoutMs, intervalMs, extract })
 *     → { value, text, html, subject, to, receivedAt, createdDate, status, journalId, mailboxId, id, source, latencyMs }
 *       | null on timeout. `id` = journalId when known (the id a case keeps in its "already read" list), else mailboxId.
 *       `excludeIds` matches either id. `extract(email) → value` (null = keep polling).
 *   readCode(opts)              value = the 6-digit code (a <strong> code first, else the first standalone 6 digits).
 *   readLink(opts, { match, param })  the first http(s) URL in the body matching `match` (RegExp/string) → `link`,
 *                               `params` (each percent-decoded once; `+` kept); value = the link, or with `param` that
 *                               parameter, case-insensitive (a reset / confirm / invite token, a user id).
 *   readMatch(opts, { pattern }) value = the first capture group of `pattern` in the text, then the raw HTML.
 *   journalRecords({ to, type, after, take }) — journal METADATA only (status, to, subject, type, dates,
 *     isContentRedacted, bodyIsMarker); never the body. For cases that assert that a message was raised.
 *
 * CLI: scripts/email/read-email.mjs (`npm run email -- code|link|body|record ...`).
 */

import { openImap } from './imap-mailbox.mjs';

export const EMAIL_SOURCES = Object.freeze(['journal', 'mailbox']);
/** A journal row's Body/Message after VCST-7087. */
export const REDACTED_MARKER = '[REDACTED]';
/** How far the runner's clock may run ahead of the server's / the sink's. */
export const CLOCK_SKEW_MS = 10000;
/** Platform pod vs sink pod: both NTP-synced servers, so the window around a journal row is tight. */
export const SINK_SKEW_MS = 2000;

export class EmailContentRedacted extends Error {
  constructor(row) {
    super(`the notification journal redacts message content on this stand (row ${row?.id}, ${row?.notificationType}: `
      + `body "${String(row?.body || '').slice(0, 40)}…") — a code or link is readable only from a test mailbox. `
      + 'Set EMAIL_SOURCE=mailbox, MAILBOX_KIND and MAILBOX_URL in .env.<env> (see .claude/knowledge/execution/reading-email.md).');
    this.name = 'EmailContentRedacted';
    this.journalId = row?.id ?? null;
    this.type = row?.notificationType ?? null;
    this.status = row?.status ?? null;
  }
}

/* ── pure helpers ─────────────────────────────────────────────────────────── */

/** A server timestamp without an offset is UTC (the platform serializes it so); never let it parse as local time. */
export const serverTime = (d) => (d ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(d)) ? d : `${d}Z`).getTime() : NaN);

export const isRedactedBody = (row) => row?.isContentRedacted === true || String(row?.body ?? '').trimStart().startsWith(REDACTED_MARKER);

const lc = (s) => String(s || '').trim().toLowerCase();
/** Subjects compared as a reader sees them: the journal keeps a trailing newline, a mail header may fold. */
const sameSubject = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim() === String(b ?? '').replace(/\s+/g, ' ').trim();
const timeOf = (d, what) => {
  if (d == null || d === '') return null;
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) throw new Error(`${what}: not a date — "${d}"`);
  return t;
};
const recipientsOf = (to) => String(to || '').toLowerCase().split(/[;,]\s*/).map((s) => s.trim()).filter(Boolean);

/** Visible text of an HTML body (style/script dropped, tags stripped, entities that matter decoded). */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

/** The 6-digit code: a <strong>NNNNNN</strong> first (how VC's code templates render it), else the first standalone 6 digits of the visible text. */
export function extractCodeFrom({ html, text } = {}) {
  const strong = String(html || '').match(/<strong>\s*(\d{6})\s*<\/strong>/i);
  if (strong) return strong[1];
  const visible = `${text || ''}\n${htmlToText(html)}`;
  const m = visible.match(/(?<![#\w])(\d{6})\b/);
  return m ? m[1] : null;
}

/** Every http(s) URL in the body (href values first, then bare URLs in the text), de-duplicated, entities decoded. */
export function extractLinks({ html, text } = {}) {
  const out = [];
  for (const m of String(html || '').matchAll(/href\s*=\s*["']([^"']+)["']/gi)) out.push(m[1]);
  for (const m of `${text || ''}\n${htmlToText(html)}`.matchAll(/https?:\/\/[^\s"'<>)]+/gi)) out.push(m[0]);
  return [...new Set(out.map((u) => u.replace(/&amp;/g, '&')).filter((u) => /^https?:\/\//i.test(u)))];
}

/**
 * A link's query parameters, each value percent-decoded ONCE and nothing else. Not URLSearchParams: it turns `+`
 * into a space, and an ASP.NET Identity token (reset, confirm, invite) is base64 — a literal `+` in it must survive.
 * A value that is not valid percent-encoding is returned as written.
 */
export function linkParams(url) {
  const q = String(url || '').split('#')[0].split('?').slice(1).join('?');
  const out = {};
  for (const pair of q.split('&')) {
    if (!pair) continue;
    const i = pair.indexOf('=');
    const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
    const k = dec(i < 0 ? pair : pair.slice(0, i));
    if (!(k in out)) out[k] = i < 0 ? '' : dec(pair.slice(i + 1));
  }
  return out;
}
/** A parameter by name, case-insensitively (`token` and `Token` both occur in VC's emails); undefined when absent. */
export function paramOf(params, name) {
  const k = Object.keys(params || {}).find((x) => x.toLowerCase() === String(name).toLowerCase());
  return k === undefined ? undefined : params[k];
}
/** The first capture group (else the whole match) of `pattern` in the visible text, then in the raw HTML. */
export function extractPattern({ html, text } = {}, pattern) {
  const re = pattern instanceof RegExp ? pattern : new RegExp(String(pattern));
  for (const hay of [`${text || ''}\n${htmlToText(html)}`, String(html || '').replace(/&amp;/g, '&')]) {
    const m = hay.match(re);
    if (m) return m[1] ?? m[0];
  }
  return null;
}

/** Newest journal row for exactly this recipient, created after `after` (less the skew) and not excluded. */
export function pickLatestJournalRow(rows, { to, after = null, excludeIds = [] }) {
  const e = lc(to);
  const a = timeOf(after, 'after');
  const t = a == null ? -Infinity : a - CLOCK_SKEW_MS;
  const ex = new Set(excludeIds);
  return (rows || [])
    .filter((r) => recipientsOf(r.to).includes(e))
    .filter((r) => !ex.has(r.id) && serverTime(r.createdDate) > t)
    .sort((a, b) => serverTime(b.createdDate) - serverTime(a.createdDate))[0] || null;
}

/**
 * The mailbox message to exactly this recipient (and this subject, when given), received at or after `notBefore`,
 * not excluded: the one received CLOSEST to `near` (the journal row's sendDate) when given, else the newest.
 * `near` is what keeps two codes sent seconds apart from swapping: the newest message is not necessarily this row's.
 */
export function pickMailboxMessage(messages, { to, subject = null, notBefore = -Infinity, near = null, excludeIds = [] }) {
  const e = lc(to);
  const ex = new Set(excludeIds);
  const hits = (messages || [])
    .filter((m) => (m.to || []).some((a) => lc(a) === e))
    .filter((m) => subject == null || sameSubject(m.subject, subject))
    .filter((m) => !ex.has(m.id) && serverTime(m.receivedAt) >= notBefore);
  const key = near == null ? (m) => -serverTime(m.receivedAt) : (m) => Math.abs(serverTime(m.receivedAt) - near);
  return hits.sort((a, b) => key(a) - key(b))[0] || null;
}

/** A Mailpit search query (its search syntax; used by the mailpit adapter): recipient, exact subject when known, and the env's extra terms. */
export function mailboxQuery({ to, subject = null, extra = '' }) {
  const q = (s) => `"${String(s).replace(/"/g, ' ').replace(/\s+/g, ' ').trim()}"`;
  return [`to:${q(to)}`, subject ? `subject:${q(subject)}` : '', String(extra || '').trim()].filter(Boolean).join(' ');
}

/** The env's email source; anything else is a configuration error, not a silent default. */
export function emailSourceOf(env = process.env) {
  const s = lc(env.EMAIL_SOURCE) || 'journal';
  if (!EMAIL_SOURCES.includes(s)) throw new Error(`EMAIL_SOURCE=${env.EMAIL_SOURCE} — expected one of ${EMAIL_SOURCES.join(', ')}`);
  return s;
}

/* ── mailbox adapters: one per sink kind, all returning the same shape ────────────
 * search({ to, subject }) → [{ id, to: [address], subject, receivedAt }]   (the sink may over-match; we filter)
 * fetch(id)              → { from: address, to: [address], subject, html, text }
 * recent({ to, last })   → the newest `last` messages (to `to` when given), newest first, search's shape
 * Add a sink = add an entry here. Never build a case or a caller around one sink's fields.
 */
const withImap = async (env, fn) => {
  const box = await openImap({ url: env.MAILBOX_URL, user: env.MAILBOX_USER, password: env.MAILBOX_PASSWORD });
  try { return await fn(box); } finally { box.close(); }
};
export const MAILBOX_ADAPTERS = Object.freeze({
  /** Mailpit REST API v1 (https://mailpit.axllent.org/docs/api-v1/). */
  mailpit: ({ get, env }) => {
    const rows = (r) => (r?.messages || r?.Messages || []).map((m) => ({ id: m.ID, to: (m.To || []).map((a) => a?.Address), subject: m.Subject, receivedAt: m.Created }));
    return {
      async search({ to, subject }) {
        return rows(await get(`/api/v1/search?query=${encodeURIComponent(mailboxQuery({ to, subject, extra: env.MAILBOX_QUERY }))}&limit=50`));
      },
      async fetch(id) {
        const m = await get(`/api/v1/message/${encodeURIComponent(id)}`);
        return { from: m.From?.Address ?? null, to: (m.To || []).map((a) => a?.Address), subject: m.Subject, html: m.HTML || '', text: m.Text || '' };
      },
      async recent({ to = null, last = 10 } = {}) {
        const q = [to ? mailboxQuery({ to }) : '', String(env.MAILBOX_QUERY || '').trim()].filter(Boolean).join(' ');
        return rows(await get(q ? `/api/v1/search?query=${encodeURIComponent(q)}&limit=${last}` : `/api/v1/messages?limit=${last}`));
      },
    };
  },
  /** Any IMAP mailbox over TLS (Ethereal, a team inbox): MAILBOX_URL=imaps://host[:993][/folder], MAILBOX_USER, MAILBOX_PASSWORD. */
  imap: ({ env }) => ({
    search: ({ to, subject }) => withImap(env, (b) => b.search({ to, subject })),
    fetch: (id) => withImap(env, (b) => b.fetch(id)),
    recent: ({ to = null, last = 10 } = {}) => withImap(env, (b) => b.search({ to, last })),
  }),
});
export const MAILBOX_KINDS = Object.freeze(Object.keys(MAILBOX_ADAPTERS));

/**
 * The env's test mailbox, whatever EMAIL_SOURCE says: { kind, url, search, fetch, recent }. For reading the inbox
 * itself (`npm run mail:read`); a case reads one email through createEmailReader.
 */
export function openMailbox({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const kind = lc(env.MAILBOX_KIND);
  const url = String(env.MAILBOX_URL || '').replace(/\/+$/, '');
  if (!MAILBOX_KINDS.includes(kind)) throw new Error(`no test mailbox for this env: MAILBOX_KIND must be one of ${MAILBOX_KINDS.join(', ')} in .env.<env> (got "${env.MAILBOX_KIND ?? ''}")`);
  if (!url) throw new Error('no test mailbox for this env: MAILBOX_URL is not set (.env.<env>)');
  const headers = env.MAILBOX_USER && kind !== 'imap'
    ? { Authorization: `Basic ${Buffer.from(`${env.MAILBOX_USER}:${env.MAILBOX_PASSWORD || ''}`).toString('base64')}` } : {};
  const get = async (path) => {
    const res = await fetchImpl(`${url}${path}`, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`mailbox GET ${path.split('?')[0]} → ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return res.json();
  };
  return { kind, url, ...MAILBOX_ADAPTERS[kind]({ get, env }) };
}

/* ── the reader ───────────────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createEmailReader({ api = null, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const source = emailSourceOf(env);
  let mailbox = null;
  if (source === 'mailbox') {
    try { mailbox = openMailbox({ env, fetchImpl }); } catch (e) { throw new Error(`EMAIL_SOURCE=mailbox: ${e.message}; another sink = a new adapter in MAILBOX_ADAPTERS`); }
  }

  const needApi = (why) => { if (!api) throw new Error(`email reader: ${why} needs an admin-authenticated api`); };

  async function journalRows({ to, type, take = 20 }) {
    needApi('the notification journal');
    const r = await api('POST', '/api/notifications/journal', { ...(type ? { notificationType: type } : {}), keyword: to, sort: 'createdDate:desc', take });
    return r?.results || [];
  }

  const journalMeta = (row) => row && ({
    journalId: row.id, type: row.notificationType, status: row.status, from: row.from ?? null, to: row.to, subject: row.subject,
    createdDate: row.createdDate, sendDate: row.sendDate ?? null, languageCode: row.languageCode ?? null,
    tenant: row.tenantIdentity ?? null, isContentRedacted: row.isContentRedacted ?? null, bodyIsMarker: isRedactedBody(row),
  });

  /** One poll: the email, or null when it is not there yet. */
  async function tryOnce({ to, type, after, excludeIds }) {
    if (source === 'journal') {
      const row = pickLatestJournalRow(await journalRows({ to, type }), { to, after, excludeIds });
      if (!row) return null;
      if (isRedactedBody(row)) throw new EmailContentRedacted(row);
      return { ...journalMeta(row), html: row.body ?? '', text: htmlToText(row.body), receivedAt: row.createdDate, mailboxId: null };
    }
    // mailbox: the journal (metadata) says WHICH notification, when we can ask it
    let meta = null;
    if (api && type) {
      const row = pickLatestJournalRow(await journalRows({ to, type }), { to, after, excludeIds });
      if (!row) return null;
      meta = journalMeta(row);
    }
    // Not delivered yet (New/Pending) or failed (Error, the sender may retry): the mailbox cannot hold it — poll on.
    if (meta && meta.status !== 'Sent') return null;
    const a = timeOf(after, 'after');
    const since = meta ? serverTime(meta.createdDate) - SINK_SKEW_MS : a == null ? -Infinity : a - CLOCK_SKEW_MS;
    const near = meta?.sendDate ? serverTime(meta.sendDate) : null;
    const subject = meta?.subject ?? null;
    const hit = pickMailboxMessage(await mailbox.search({ to, subject }), { to, subject, notBefore: since, near, excludeIds });
    if (!hit) return null;
    const full = await mailbox.fetch(hit.id);
    return {
      ...(meta || { journalId: null, type: type ?? null, status: null, createdDate: null }),
      from: full.from ?? meta?.from ?? null, to: (full.to || []).join(';'), subject: full.subject,
      html: full.html || '', text: full.text || '', receivedAt: hit.receivedAt, mailboxId: hit.id,
    };
  }

  async function readEmail({ to, type = null, after = null, excludeIds = [], timeoutMs = 90000, intervalMs = 1500, extract = null } = {}) {
    if (!to) throw new Error('readEmail: `to` (the recipient email) is required');
    const t0 = Date.now();
    for (;;) {
      const mail = await tryOnce({ to, type, after, excludeIds });
      if (mail) {
        const value = extract ? extract(mail) : mail.text || mail.html;
        if (value != null) return { ...mail, value, id: mail.journalId ?? mail.mailboxId, source, latencyMs: Date.now() - t0 };
      }
      if (Date.now() - t0 > timeoutMs) return null;
      await sleep(intervalMs);
    }
  }

  const readCode = (opts) => readEmail({ ...opts, extract: extractCodeFrom });
  /**
   * The first link matching `match`; with `param`, only a link that carries that parameter counts, and `value` is the
   * parameter (a token, a user id) — `link` and `params` are returned either way.
   */
  async function readLink(opts, { match = null, param = null } = {}) {
    const re = match == null ? null : match instanceof RegExp ? match : new RegExp(String(match), 'i');
    const mail = await readEmail({
      ...opts,
      extract: (m) => extractLinks(m).find((u) => (!re || re.test(u)) && (param == null || paramOf(linkParams(u), param) !== undefined)) ?? null,
    });
    if (!mail) return null;
    const params = linkParams(mail.value);
    return { ...mail, link: mail.value, params, value: param == null ? mail.value : paramOf(params, param) };
  }
  /** `value` = the first capture group (else the whole match) of `pattern` — a token or code written in the text. */
  const readMatch = (opts, { pattern }) => {
    if (pattern == null || pattern === '') throw new Error('readMatch: a pattern is required');
    return readEmail({ ...opts, extract: (m) => extractPattern(m, pattern) });
  };

  async function journalRecords({ to, type = null, after = null, take = 20 } = {}) {
    const rows = await journalRows({ to, type, take });
    const a = timeOf(after, 'after');
    const t = a == null ? -Infinity : a - CLOCK_SKEW_MS;
    return rows.filter((r) => recipientsOf(r.to).includes(lc(to)) && serverTime(r.createdDate) > t).map(journalMeta);
  }

  return { source, readEmail, readCode, readLink, readMatch, journalRecords };
}
