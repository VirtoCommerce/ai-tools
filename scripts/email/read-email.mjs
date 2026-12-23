#!/usr/bin/env node
/**
 * read-email.mjs — read an email the platform sent, from the env's source (EMAIL_SOURCE=journal|mailbox).
 * The CLI door to scripts/lib/email-inbox.mjs, for a case step that runs a command. How a case reads an email:
 * .claude/knowledge/execution/reading-email.md.
 *
 *   npm run email -- code   --to <email> [--type <NotificationType>] [--after <ISO>] [--exclude <id,id>] [--timeout <s>]
 *   npm run email -- link   --to <email> [--type ...] [--match <regex>] [--param <name>] [...]
 *                           value = the link, or with --param that query parameter (a token: percent-decoded once,
 *                           `+` kept, name case-insensitive); `link` and `params` are printed either way
 *   npm run email -- extract --to <email> [--type ...] --pattern <regex> [--flags <imsu>] [...]
 *                           value = the first capture group of the regex in the text, then the raw HTML
 *   npm run email -- body   --to <email> [--type ...] [--html] [...]
 *   npm run email -- record --to <email> [--type ...] [--after <ISO>]     journal METADATA only (no body)
 *   npm run email -- list   [--to <email>] [--last <n>] [--html]          the env's test MAILBOX itself (MAILBOX_KIND +
 *                           MAILBOX_URL, whatever EMAIL_SOURCE says): the newest n messages (default 5), newest first,
 *                           each with from / to / subject / receivedAt / links / text. Alias: `npm run mail:read`.
 *
 * Prints ONE JSON object on stdout, on every exit but a usage error. Exit 0 found · 1 nothing arrived before the timeout · 2 usage/config error
 * · 3 the journal redacts content on this stand (EMAIL_SOURCE=journal on Notifications >= 3.1022.0).
 * An admin token is minted only when the source or `--type` needs the journal (VC_ADMIN_TOKEN is used as-is when set).
 */
import '../lib/sync-stdio.mjs';
import { auth, useToken, api, BACK_URL } from '../lib/seed-common.mjs';
import { createEmailReader, emailSourceOf, EmailContentRedacted, openMailbox, extractLinks, htmlToText } from '../lib/email-inbox.mjs';

const VERBS = ['code', 'link', 'extract', 'body', 'record', 'list'];
const argv = process.argv.slice(2);
const verb = argv[0];
const flag = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const has = (f) => argv.includes(f);
const fail = (code, msg) => { console.error(`✗ ${msg}`); process.exit(code); };

if (!VERBS.includes(verb)) fail(2, `first argument must be one of ${VERBS.join(', ')}`);
const known = new Set(['--to', '--type', '--after', '--exclude', '--timeout', '--match', '--param', '--pattern', '--flags', '--html', '--last']);
for (const a of argv.slice(1)) if (a.startsWith('--') && !known.has(a)) fail(2, `unknown flag ${a}`);
const to = flag('--to');

if (verb === 'list') {
  const last = flag('--last') === undefined ? 5 : Number(flag('--last'));
  if (!Number.isInteger(last) || last < 1 || last > 50) fail(2, `--last expects 1..50, got "${flag('--last')}"`);
  let box;
  try { box = openMailbox(); } catch (e) { fail(2, e.message); }
  try {
    const rows = await box.recent({ to: to ?? null, last });
    const messages = [];
    for (const r of rows) {
      const m = await box.fetch(r.id);
      messages.push({ id: r.id, from: m.from, to: m.to, subject: m.subject, receivedAt: r.receivedAt ?? m.receivedAt ?? null,
        links: extractLinks(m), text: has('--html') ? m.html : (m.text || htmlToText(m.html)).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim() });
    }
    console.log(JSON.stringify({ mailbox: box.kind, count: messages.length, messages }, null, 2));
    process.exit(0);
  } catch (e) { fail(2, e.message); }
}

if (!to) fail(2, '--to <recipient email> is required');
const type = flag('--type') ?? null;
const after = flag('--after') ?? null;
if (after && Number.isNaN(new Date(after).getTime())) fail(2, `--after expects an ISO date, got "${after}"`);
const timeoutSec = flag('--timeout') === undefined ? 90 : Number(flag('--timeout'));
if (!Number.isFinite(timeoutSec) || timeoutSec < 0) fail(2, `--timeout expects seconds, got "${flag('--timeout')}"`);
if (verb === 'extract' && !flag('--pattern')) fail(2, 'extract needs --pattern <regex>');
let pattern = null;
if (verb === 'extract') { try { pattern = new RegExp(flag('--pattern'), flag('--flags') || ''); } catch (e) { fail(2, `--pattern: ${e.message}`); } }
const excludeIds = (flag('--exclude') || '').split(',').map((s) => s.trim()).filter(Boolean);

let source;
try { source = emailSourceOf(); } catch (e) { fail(2, e.message); }
const needsJournal = verb === 'record' || source === 'journal' || !!type;
if (needsJournal) {
  if (process.env.VC_ADMIN_TOKEN) useToken(process.env.VC_ADMIN_TOKEN);
  else { const out = console.log; console.log = (...a) => console.error(...a); try { await auth(); } finally { console.log = out; } } // stdout carries only the JSON
}

let reader;
try { reader = createEmailReader({ api: needsJournal ? api : null }); } catch (e) { fail(2, e.message); }

try {
  if (verb === 'record') {
    const records = await reader.journalRecords({ to, type, after });
    console.log(JSON.stringify({ source: 'journal', stand: BACK_URL, count: records.length, records }, null, 2));
    process.exit(0);
  }
  const opts = { to, type, after, excludeIds, timeoutMs: timeoutSec * 1000 };
  const mail = verb === 'code' ? await reader.readCode(opts)
    : verb === 'link' ? await reader.readLink(opts, { match: flag('--match') ?? null, param: flag('--param') ?? null })
      : verb === 'extract' ? await reader.readMatch(opts, { pattern })
      : await reader.readEmail({ ...opts, extract: (m) => (has('--html') ? m.html : m.text) || null });
  if (!mail) {
    const seen = needsJournal ? await reader.journalRecords({ to, type, after }).catch(() => []) : [];
    console.log(JSON.stringify({ found: false, source, to, type, after, journal: seen.slice(0, 3) }, null, 2));
    process.exit(1);
  }
  const { html, text, ...meta } = mail;
  console.log(JSON.stringify({ found: true, ...meta, ...(verb === 'body' ? {} : { textLength: (text || '').length }) }, null, 2));
  process.exit(0);
} catch (e) {
  if (e instanceof EmailContentRedacted) {
    // The case records this JSON as its BLOCKED evidence: the stand redacts, and the env reads the journal.
    console.log(JSON.stringify({ found: false, redacted: true, source, to, type, after, journalId: e.journalId, journalType: e.type, journalStatus: e.status, reason: e.message }, null, 2));
    fail(3, e.message);
  }
  fail(2, e.message);
}
