/**
 * imap-mailbox.mjs — read a test mailbox over IMAP (TLS), no dependencies. Backs the `imap` adapter of
 * email-inbox.mjs (MAILBOX_KIND=imap), so any sink that speaks IMAP (Ethereal, a team inbox) works like Mailpit.
 *
 * Env (per env, never hardcoded here): MAILBOX_URL=imaps://<host>[:993][/<folder>] in .env.<env>,
 * MAILBOX_USER (the mailbox login) in .env.<env>, MAILBOX_PASSWORD in .env.local or vc-secrets.
 *
 *   openImap({ url, user, password }) → { search({ to, subject, last }), fetch(uid), close() }
 *   parseMessage(raw: Buffer)          → { from, to: [address], subject, date, html, text }
 *
 * One connection per call to the adapter: a poll is a handful of round-trips, and a connection never outlives
 * the call that opened it, so a crashed run leaves no session behind.
 */
import tls from 'node:tls';

const CRLF = Buffer.from('\r\n');
const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** imaps://host[:port][/folder] → { host, port, folder }. A plain imap:// is refused: the password would travel in clear. */
export function parseImapUrl(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { throw new Error(`MAILBOX_URL "${url}" is not a URL — expected imaps://<host>[:993][/<folder>]`); }
  if (u.protocol !== 'imaps:') throw new Error(`MAILBOX_URL must be imaps://… for MAILBOX_KIND=imap (got ${u.protocol}) — TLS only`);
  const folder = decodeURIComponent(u.pathname.replace(/^\/+/, '')) || 'INBOX';
  return { host: u.hostname, port: Number(u.port) || 993, folder };
}

/* ── wire: tagged commands, literal-aware response reader ─────────────────── */

function connect({ host, port }) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, servername: host });
    let buf = Buffer.alloc(0);
    const waiters = [];
    let greeted = false;
    const fail = (e) => { while (waiters.length) waiters.shift().reject(e); };
    sock.setTimeout(30000, () => { const e = new Error(`IMAP ${host}: timed out`); fail(e); sock.destroy(e); });
    sock.on('error', (e) => { if (!greeted) reject(e); fail(e); });

    /** Parse whole responses off the buffer: each = { parts: [string|Buffer], line } — literals kept as bytes. */
    const responses = [];
    function drain() {
      for (;;) {
        const parts = [];
        let pos = 0;
        let done = false;
        for (;;) {
          const eol = buf.indexOf(CRLF, pos);
          if (eol < 0) break;
          const line = buf.subarray(pos, eol).toString('latin1');
          const lit = /\{(\d+)\}$/.exec(line);
          if (!lit) { parts.push(line); pos = eol + 2; done = true; break; }
          const n = Number(lit[1]);
          if (buf.length < eol + 2 + n) break;
          parts.push(line, buf.subarray(eol + 2, eol + 2 + n));
          pos = eol + 2 + n;
        }
        if (!done) return;
        buf = buf.subarray(pos);
        responses.push(parts);
        dispatch();
      }
    }
    function dispatch() {
      while (responses.length) {
        const r = responses.shift();
        if (!greeted) { greeted = true; resolve(api); continue; }
        const w = waiters[0];
        if (!w) continue;
        w.untagged.push(r);
        const head = typeof r[0] === 'string' ? r[0] : '';
        if (head.startsWith(`${w.tag} `)) {
          waiters.shift();
          if (/^\S+ OK/i.test(head)) w.resolve(w.untagged.slice(0, -1));
          else w.reject(new Error(`IMAP ${w.label}: ${head.replace(/^\S+ /, '')}`));
        }
      }
    }
    sock.on('data', (d) => { buf = Buffer.concat([buf, d]); drain(); });

    let n = 0;
    const api = {
      cmd(text, label = text.split(' ')[0]) {
        const tag = `t${++n}`;
        return new Promise((res, rej) => {
          waiters.push({ tag, label, untagged: [], resolve: res, reject: rej });
          sock.write(`${tag} ${text}\r\n`);
        });
      },
      close() { try { sock.write(`t${++n} LOGOUT\r\n`); } catch { /* already gone */ } sock.end(); },
    };
  });
}

/** `UID n` and the literal(s) of one FETCH response. */
function fetchParts(resp) {
  const head = resp.map((p) => (typeof p === 'string' ? p : '')).join(' ');
  const uid = /\bUID (\d+)/i.exec(head)?.[1] ?? null;
  const internal = /INTERNALDATE "([^"]+)"/i.exec(head)?.[1] ?? null;
  return { uid, internal, literals: resp.filter((p) => Buffer.isBuffer(p)) };
}

/** "23-Dec-2026 09:38:19 +0000" → ISO. */
export function imapDate(s) {
  const m = /^\s*(\d{1,2})-(\w{3})-(\d{4}) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)/.exec(String(s || ''));
  if (!m) return null;
  const mon = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[2]) / 3 + 1;
  if (mon < 1) return null;
  return new Date(`${m[3]}-${String(mon).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4]}${m[5]}:${m[6]}`).toISOString();
}

export async function openImap({ url, user, password }) {
  if (!user || !password) throw new Error('MAILBOX_KIND=imap needs MAILBOX_USER (.env.<env>) and MAILBOX_PASSWORD (.env.local or vc-secrets)');
  const { host, port, folder } = parseImapUrl(url);
  const c = await connect({ host, port });
  try {
    await c.cmd(`LOGIN ${quote(user)} ${quote(password)}`, 'LOGIN');
    await c.cmd(`EXAMINE ${quote(folder)}`, 'EXAMINE'); // read-only: reading never marks a message seen
  } catch (e) { c.close(); throw e; }

  return {
    /** The newest `last` messages (to / subject narrowing it when given), newest first: { id, to, subject, receivedAt }. */
    async search({ to = null, subject = null, last = 50 } = {}) {
      const crit = [to ? `TO ${quote(to)}` : '', subject ? `SUBJECT ${quote(String(subject).replace(/\s+/g, ' ').trim())}` : ''].filter(Boolean).join(' ') || 'ALL';
      const found = await c.cmd(`UID SEARCH CHARSET UTF-8 ${crit}`, 'SEARCH').catch(() => c.cmd(`UID SEARCH ${crit}`, 'SEARCH'));
      const uids = found.flatMap((r) => (/^\* SEARCH\b(.*)$/i.exec(String(r[0]))?.[1] || '').trim().split(/\s+/).filter(Boolean)).map(Number);
      const pick = uids.sort((a, b) => a - b).slice(-last);
      if (!pick.length) return [];
      const rows = await c.cmd(`UID FETCH ${pick.join(',')} (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (TO SUBJECT)])`, 'FETCH');
      return rows.map(fetchParts).filter((p) => p.uid).map((p) => {
        const h = parseHeaders(p.literals[0] || Buffer.alloc(0));
        return { id: p.uid, to: addresses(h.to), subject: decodeWords(h.subject || ''), receivedAt: imapDate(p.internal) };
      }).sort((a, b) => Number(b.id) - Number(a.id));
    },
    /** One message by UID: { from, to, subject, date, html, text, receivedAt }. */
    async fetch(uid) {
      const rows = await c.cmd(`UID FETCH ${Number(uid)} (UID INTERNALDATE BODY.PEEK[])`, 'FETCH');
      const p = rows.map(fetchParts).find((x) => x.uid === String(uid));
      if (!p?.literals[0]) throw new Error(`IMAP: no message with UID ${uid}`);
      return { ...parseMessage(p.literals[0]), receivedAt: imapDate(p.internal) };
    },
    close: () => c.close(),
  };
}

/* ── MIME: just enough for what a platform notification is (single part or multipart text/html) ── */

function parseHeaders(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString('latin1') : String(raw);
  const out = {};
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) { const k = line.slice(0, i).trim().toLowerCase(); if (!(k in out)) out[k] = line.slice(i + 1).trim(); }
  }
  return out;
}

const charsetOf = (ct) => (/charset="?([^";\s]+)"?/i.exec(ct || '')?.[1] || 'utf-8').toLowerCase();
function decodeBytes(bytes, charset) {
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
function qpBytes(s) {
  const t = s.replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; } else out.push(t.charCodeAt(i) & 0xff);
  }
  return Buffer.from(out);
}

/** RFC 2047 encoded words (=?utf-8?B?…?= / =?utf-8?Q?…?=) in a header. */
export function decodeWords(s) {
  return String(s).replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=(\s+(?==\?))?/gi, (_, cs, enc, data) => decodeBytes(
    enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64') : qpBytes(data.replace(/_/g, ' ')), cs.toLowerCase()));
}
/** Bare addresses out of a To/From header. */
export function addresses(h) {
  return [...String(decodeWords(h || '')).matchAll(/<([^>]+)>|([^\s<>,;"]+@[^\s<>,;"]+)/g)].map((m) => (m[1] || m[2]).trim());
}

function walk(raw, acc) {
  const sep = raw.indexOf('\r\n\r\n') >= 0 ? raw.indexOf('\r\n\r\n') : raw.indexOf('\n\n');
  const headRaw = sep < 0 ? raw : raw.subarray(0, sep);
  const body = sep < 0 ? Buffer.alloc(0) : raw.subarray(sep + (raw[sep] === 13 ? 4 : 2));
  const h = parseHeaders(headRaw);
  const ct = h['content-type'] || 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(ct)?.[1];
  if (/^multipart\//i.test(ct) && boundary) {
    const parts = body.toString('latin1').split(`--${boundary}`).slice(1);
    for (const p of parts) {
      if (p.startsWith('--')) break;
      walk(Buffer.from(p.replace(/^\r?\n/, ''), 'latin1'), acc);
    }
    return h;
  }
  if (/attachment/i.test(h['content-disposition'] || '')) return h;
  const enc = (h['content-transfer-encoding'] || '').toLowerCase();
  const bytes = enc === 'base64' ? Buffer.from(body.toString('latin1').replace(/\s+/g, ''), 'base64')
    : enc === 'quoted-printable' ? qpBytes(body.toString('latin1')) : body;
  const text = decodeBytes(bytes, charsetOf(ct));
  if (/^text\/html/i.test(ct)) acc.html ||= text;
  else if (/^text\/plain/i.test(ct)) acc.text ||= text;
  return h;
}

/** A whole RFC 822 message → { from, to, subject, date, html, text }. */
export function parseMessage(raw) {
  const acc = { html: '', text: '' };
  const h = walk(Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'latin1'), acc);
  return { from: addresses(h.from)[0] ?? null, to: addresses(h.to), subject: decodeWords(h.subject || ''), date: h.date ?? null, html: acc.html, text: acc.text };
}
