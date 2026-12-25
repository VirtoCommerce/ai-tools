// A WRITE ABOUT A POSSIBLE SECURITY PROBLEM WAITS FOR THE OPERATOR. The base is public and is git, so a
// published recipe for an unpatched hole cannot be taken back. The secret gate drops credentials; it does
// not recognise a sentence that says who can do what they should not. Such a capture / confirm / dispute
// goes to `held.ndjson` beside the queue instead of into it -- not a `.jsonl`, so no push reads it --
// until `npm run kb -- held --release <id>` or `--drop <id>`.
//
// The terms name a WEAKNESS, not a topic: "sign-in", "permission" and "403" alone are ordinary entries.

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

import { MUTATIONS, QUEUE_IDLE_MS, queueDir, queuePath, sessionId } from './queue.mjs';

const TERMS = [
  /\b(?:vulnerab\w*|exploit\w*|CVE-\d+|GHSA-\w+|pentest\w*)\b/i,
  /\b(?:XSS|CSRF|SSRF|IDOR|RCE)\b|\bcross-site\b|\b(?:sql|script|html|formula|command) injection\b|\bpath traversal\b/i,
  /\bprivilege escalat\w*|\bescalat\w* (?:of )?privileges?\b/i,
  /\bbypass(?:es|ed|ing)?\b/i,
  /\b(?:leak|expos|disclos)\w*\b[^.]{0,60}\b(?:token|secret|password|credential|hash|stack trace|personal|e-?mail)/i,
  /\bstack trace\b/i,
  /\b(?:mint|forge|steal|hijack)\w*\b[^.]{0,60}\b(?:token|session|cookie|link)\b/i,
  /\b(?:holding|with|has|having) only\b[^.]{0,120}\b(?:yet|still|but|can|could)\b/i,
  /\b(?:without|lacking|no) (?:the |any |a )?(?:\S+ )?(?:permission|authori[sz]ation|authentication)s?\b[^.]{0,80}\b(?:can|could|succeeds?|returns? 200|is accepted|still)\b/i,
  /\banonymous(?:ly)?\b[^.]{0,80}\b(?:can|could|returns? 200|succeeds?|is accepted)\b/i,
  /\b(?:another|other|foreign) (?:user|customer|buyer|organi[sz]ation|store)(?:'s|s')\b[^.]{0,80}\b(?:returned|visible|readable|can be (?:read|changed|deleted))\b/i,
];

/** Every prose string of a queued write; the build snapshot is versions, not prose. */
function* prose(value, key = '') {
  if (typeof value === 'string') yield value;
  else if (value && typeof value === 'object' && key !== 'build') for (const [k, v] of Object.entries(value)) yield* prose(v, k);
}

function termIn(value) {
  for (const text of prose(value)) {
    for (const re of TERMS) { const m = re.exec(text); if (m) return m[0].slice(0, 80); }
  }
  return null;
}

/** The words that make this line wait, or null. Only writes wait: they are what carries prose into the base. */
export function sensitiveTerm(line) {
  if (!MUTATIONS.includes(line?.kind) || !line.payload) return null;
  return termIn({ subject: line.subject, question: line.question, payload: line.payload });
}

/**
 * A REFUSED attempt (`capture-invalid`, `capture-held`, ...) is only a log line, but its subject is the
 * claim and the log is public too: the same words are taken off it, and the refusal still counts.
 */
export function withoutSensitiveProse(line) {
  if (!/^(?:capture|confirm|dispute)-/.test(line?.kind ?? '')) return line;
  const { subject, question, topic, ...rest } = line;
  return termIn({ subject, question, topic }) ? { ...rest, withheld: true } : line;
}

export const heldPath = (env = process.env) => join(queueDir(env), 'held.ndjson');

export const HOLD_WHY = 'reads like a security problem, and the base is public. Kept on this machine for the operator: `npm run kb -- held` lists it, `--release <id>` publishes it with the next push, `--drop <id>` discards it';

export function holdLine(line, term, env = process.env) {
  mkdirSync(queueDir(env), { recursive: true });
  // The same capture sent twice is one write: released together, the second would become a confirmation
  // of the first. Two confirms are two observations and both stay.
  const again = line.kind === 'capture' && readHeld(env).some((r) => r.line?.kind === 'capture'
    && r.line.id === line.id && r.line.payload?.body === line.payload?.body);
  if (!again) appendFileSync(heldPath(env), `${JSON.stringify({ term, session: sessionId(env), line })}\n`, 'utf8');
}

/** `[{ term, line }]`; a torn row is skipped here and kept in the file by `resolveHeld`. */
export function readHeld(env = process.env) {
  let text;
  try { text = readFileSync(heldPath(env), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  return text.split('\n').flatMap((raw) => { try { return raw.trim() ? [JSON.parse(raw)] : []; } catch { return []; } });
}

/**
 * Back into the queue file of the session that wrote it, dated idle unless that session is live: a push
 * takes another session's file only once it is idle, and the operator's terminal is always another session.
 */
function requeue({ session, line }, env) {
  const path = session ? join(queueDir(env), `${session}.jsonl`) : queuePath(env);
  let at = new Date(Date.now() - 2 * QUEUE_IDLE_MS);
  try { at = statSync(path).mtime; } catch { /* no file: new, and idle at once */ }
  appendFileSync(path, `${JSON.stringify(line)}\n`, 'utf8');
  utimesSync(path, at, at);
}

/** Put the held writes on entry `id` (`all` for every one) into the queue, or discard them. */
export function resolveHeld(id, action, env = process.env) {
  const want = String(id ?? '').toUpperCase();
  // Aside first: a write held meanwhile lands in a new file and is not lost.
  const aside = `${heldPath(env)}.${process.pid}`;
  try { renameSync(heldPath(env), aside); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const taken = [];
  const kept = [];
  for (const raw of readFileSync(aside, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    let row = null;
    try { row = JSON.parse(raw); } catch { /* torn: kept */ }
    if (row && (want === 'ALL' || String(row.line?.id ?? '').toUpperCase() === want)) taken.push(row);
    else kept.push(raw);
  }
  let done = 0;
  try {
    if (action === 'release') for (const row of taken) { requeue(row, env); done += 1; }
    else done = taken.length;
  } finally {
    // What was not requeued stays held, a failed release included.
    const back = [...kept, ...taken.slice(done).map((r) => JSON.stringify(r))];
    if (back.length) appendFileSync(heldPath(env), `${back.join('\n')}\n`, 'utf8');
    unlinkSync(aside);
  }
  return taken;
}
