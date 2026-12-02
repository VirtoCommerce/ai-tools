#!/usr/bin/env node
/**
 * read-email.mjs — read an email the platform sent, from the env's source (EMAIL_SOURCE=journal|mailbox).
 * The CLI door to scripts/lib/email-inbox.mjs, for a case step that runs a command. How a case reads an email:
 * .claude/knowledge/execution/reading-email.md.
 *
 *   npm run email -- code   --to <email> [--type <NotificationType>] [--after <ISO>] [--exclude <id,id>] [--timeout <s>]
 *   npm run email -- link   --to <email> [--type ...] [--match <regex>] [...]
 *   npm run email -- body   --to <email> [--type ...] [--html] [...]
 *   npm run email -- record --to <email> [--type ...] [--after <ISO>]     journal METADATA only (no body)
 *
 * Prints ONE JSON object on stdout. Exit 0 found · 1 nothing arrived before the timeout · 2 usage/config error
 * · 3 the journal redacts content on this stand (EMAIL_SOURCE=journal on Notifications >= 3.1022.0).
 * An admin token is minted only when the source or `--type` needs the journal (VC_ADMIN_TOKEN is used as-is when set).
 */
import '../lib/sync-stdio.mjs';
import { auth, useToken, api, BACK_URL } from '../lib/seed-common.mjs';
import { createEmailReader, emailSourceOf, EmailContentRedacted } from '../lib/email-inbox.mjs';

const VERBS = ['code', 'link', 'body', 'record'];
const argv = process.argv.slice(2);
const verb = argv[0];
const flag = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const has = (f) => argv.includes(f);
const fail = (code, msg) => { console.error(`✗ ${msg}`); process.exit(code); };

if (!VERBS.includes(verb)) fail(2, `first argument must be one of ${VERBS.join(', ')}`);
const known = new Set(['--to', '--type', '--after', '--exclude', '--timeout', '--match', '--html']);
for (const a of argv.slice(1)) if (a.startsWith('--') && !known.has(a)) fail(2, `unknown flag ${a}`);
const to = flag('--to');
if (!to) fail(2, '--to <recipient email> is required');
const type = flag('--type') ?? null;
const after = flag('--after') ?? null;
if (after && Number.isNaN(new Date(after).getTime())) fail(2, `--after expects an ISO date, got "${after}"`);
const timeoutSec = flag('--timeout') === undefined ? 90 : Number(flag('--timeout'));
if (!Number.isFinite(timeoutSec) || timeoutSec < 0) fail(2, `--timeout expects seconds, got "${flag('--timeout')}"`);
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
    : verb === 'link' ? await reader.readLink(opts, { match: flag('--match') ?? null })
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
  if (e instanceof EmailContentRedacted) fail(3, e.message);
  fail(2, e.message);
}
