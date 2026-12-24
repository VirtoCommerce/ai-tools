// The flush: how a session's captures, confirmations and log lines actually reach the base.
//
// NOTHING IS LEARNED UNTIL THIS RUNS. The read path made the base readable; this is the step that
// makes it ACCUMULATE, and the log is the whole point of v1.
//
// THE SHAPE, and every clause of it is load-bearing (PLAN §2, §7):
//
//   1. READ BEFORE WRITE, AND NOT FROM THE READ CACHE. The session's cached `index.json` came from
//      `raw`, which sends `max-age=300` — it may be five minutes stale at fetch and hours stale by
//      push. Patching THAT silently drops whatever another session committed in between. So the
//      push re-reads the head, the current index and the current body of every entry it mutates,
//      through the API, at the head it is about to build on.
//   2. THE DEDUP CHECK RUNS AGAIN, against that fresh index. Session A captures at 10:00; session
//      B's cache predates it and finds nothing at 10:05. Here B finds it and CONVERTS ITS CAPTURE
//      INTO A CONFIRM. The fetch this needs is one we already make, so race-free dedup costs
//      nothing.
//   3. ONE ATOMIC COMMIT. blobs → tree → commit → ref compare-and-swap. Never a state where
//      `index.json` names an entry that is not there.
//   4. THE SECRET GATE RUNS BEFORE ANYTHING LEAVES THE MACHINE, and drops lines rather than
//      blocking the push.
//   5. A FAILED PUSH LEAVES THE QUEUE INTACT. The next session sweeps it. No hook, no
//      `.claude/settings.json` edit — which is what makes this reachable without touching the
//      riskiest file in the repo.
//
// WHAT THE QUEUE IS AND WHAT THE LOG IS. They are the same file read two ways: a queue line may
// carry a `payload` (the entry and its prose — without it there is nothing to commit), and a PUBLIC
// log line never does. `toLogLine()` in `verbs.mjs` is the ONE place that distinction lives, and
// every line is mapped through it on the way into the log blob.

import { takePushLock } from './push-lock.mjs';
import { statSync } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { writeRefusal } from './base.mjs';
import { coordinatesOf, githubApi } from './github-api.mjs';
import { claimKey, findDuplicate } from './identity.mjs';
import { parseEntry, stringifyFrontmatter } from './frontmatter.mjs';
import { buildIndex, buildPath, buildRow, claimHash, entryPath } from './index-build.mjs';

export { buildPath };
import { idList, normalizeRow } from './index-load.mjs';
import { flagDuplicateSessions } from './sync-base.mjs';
import { gateQueue, loadSecrets } from './secret-gate.mjs';
import {
  DISABLED_WHY, HELD_WHY, MUTATIONS, composeLine, isSynthetic, pushConfirmRequired, kbDisabled, log, metaTranscripts, orderQueue, queueDir, queuePath, readMeta,
  readQueue, recordPush, releaseConsumed, runOf, sessionId, accessBlock, accessWhy, rateHold, tokenPrint, linesWouldGo, QUEUE_IDLE_MS,
} from './queue.mjs';
import {
  REACH_IDLE_MS, dropReach, idleReaches, lineWork, markSent, ownReachDue, reachLine, reachPath, readReach, sessionKeyOf, unsent,
  workIn,
} from './reach.mjs';
import { flushCode, standName, toLogLine } from './verbs.mjs';
import { cachedWho } from './who.mjs';
import { stampCallersFromTranscripts } from './caller.mjs';

/** Retention: the same push that writes today's file removes anything older, in the same commit. */
export const RETENTION_DAYS = 90;

/** How stale the last flush must be before an ordinary `kb` invocation opportunistically sweeps. */
export const SWEEP_AFTER_MS = QUEUE_IDLE_MS;

/**
 * How old this session's OLDEST unpublished line may get before an ordinary `kb` call publishes it.
 *
 * Until 2026-09-19 there was no such rule, and the consequence was worse than it looked. The primary
 * flush fired when stdin closed, and `sweepIfDue` passed `includeMine: false` — so a session NEVER
 * published its own lines except by ending. People do not end sessions; they leave them open for
 * days, and switching away from a tab is not ending one. Worse, the two rules combined into a hole
 * with no floor: a session in ACTIVE use keeps appending, so its file is never idle for
 * `SWEEP_AFTER_MS` either, and no other session would sweep it. The more a session used the base,
 * the less likely its evidence was ever to arrive.
 *
 * Five minutes, not thirty: the staleness test on a FOREIGN file guards against reading a torn last
 * line from a writer we do not control, and none of that applies to our own queue — we are the
 * writer, and we only ever act between tool calls. So the only thing this interval trades is commit
 * frequency against how long evidence sits on one laptop, and evidence on one laptop is the failure
 * mode this whole system exists to remove.
 */
export const OWN_FLUSH_AFTER_MS = 5 * 60 * 1000;

/** One immediate retry after a blip; then stop. Three attempts total against a moving ref. */
export const MAX_ATTEMPTS = 3;
export const RETRY_DELAY_MS = 2_000;

const pad = (n) => String(n).padStart(2, '0');

/** `20260918` — the date half of a log file's name. UTC, so two machines agree on it. */
export const dateStamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;

/** `20260918T111003Z` — sorts lexicographically, which is why it is not the ISO string. */
export const stamp = (d) => `${dateStamp(d)}`
  + `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/**
 * Where one session's lines for one UTC day land: `log/<YYYYMMDD>-<session>.jsonl`.
 *
 * ONE FILE PER SESSION PER DAY, APPENDED TO RATHER THAN ADDED BESIDE (PLAN §23). Until 2026-09-23 a
 * file was one PUSH — `log/<day>/<session>/<session>-<seq>.jsonl` — and the measurement that retired
 * it was 95 files for 34 sessions, 915 B each: a session's whole log is a couple of kilobytes, and
 * the report's 200-file bound was being spent on push boundaries nobody reads.
 *
 * DATE, NOT TIME, and that is what lets this carry no state. A full timestamp would have to be
 * remembered per (session, day) to stay the same across pushes; a date is computable from the line
 * itself. So two processes publishing one queue — the incident the old sequence number existed to
 * contain (PLAN §21.7 item 3) — hold the same lines, compute the same paths, and `unionLines`
 * merges them. The counter, its file and the two ordering rules that guarded it are gone because
 * the state they guarded is no longer reachable, not because it stopped mattering.
 *
 * That argument covers LOG LINES ONLY. A MUTATION applied twice is not merged by `unionLines`; it is
 * kept from counting twice by `sameEvidence` in `appendEvidence` (PR #313 review).
 *
 * DATE FIRST, so a listing of `log/` is chronological and `--days N` is a prefix test on a name.
 * FLAT, with no day folder: the date is already in the name, and a folder holding it a second time
 * is a second place for the two to disagree.
 */
export const logPath = (session, at) => {
  if (!(at instanceof Date) || !Number.isFinite(at.getTime())) {
    // Not defaulted to the push clock here. The caller decides what an undatable line falls back to
    // (`logTargetOf`); a path function that quietly picked "now" would move lines between days with
    // nobody having decided that it should.
    throw new Error(`logPath needs a valid date, got ${JSON.stringify(at)}`);
  }
  return `log/${dateStamp(at)}-${session}.jsonl`;
};

/** A session key that can be a file name. The same shape `shortSession()` refuses to go outside. */
const SESSION_SAFE = /^[A-Za-z0-9_-]+$/;

/**
 * Which file ONE line belongs in. Pure — the writer and the one-time migration both route through it.
 *
 * THE DATE IS THE LINE'S OWN `at`, NOT THE PUSH CLOCK. A flush that straddles midnight writes two
 * paths, which costs nothing because the push already builds a path → content map — and it is what
 * makes the date in a file's name a fact about its CONTENTS rather than about when somebody pushed.
 * A line with no usable `at` falls back to `fallback` (the push clock, or for the migration the old
 * day folder), because it has to land somewhere and the moment it was sent is the best remaining
 * evidence of when it was written.
 *
 * A `session` LINE GOES TO THE SESSION IT DESCRIBES. It is the one line published by somebody other
 * than its subject — a finished session's counters are swept by whoever comes next (`reach.mjs`) —
 * and filing it under the sweeper put an unrelated session's counters into a regression run's log,
 * where an operator found them. A file now holds only its own session's lines. The id is used only
 * when it could be a file name; otherwise the line stays with the file it arrived in rather than
 * becoming a path nobody can parse back.
 *
 * AND ON THE DAY IT DESCRIBES, which is the day the session STARTED (`firstAt`), not the day it was
 * published (VCST-6091). A session line is written when the session is judged finished, which can be
 * days later: two sessions of 2026-09-25 were filed as `log/20260928-*`, beside nothing of theirs,
 * while their asks sat in `log/20260925-*`. Dated by `firstAt`, the line lands in the session's own
 * existing file and is merged there. A start already outside the retention window would be deleted
 * by the same commit that wrote it, so such a line falls back to the ordinary date instead.
 *
 * THE WINDOW IS THE ONE `expiredLogs` APPLIES, to the letter: measured from the PUSH clock
 * (`fallback`), against the START OF THE DAY the name will carry. Measured from the line's own `at`,
 * or against the instant rather than the day, a start near the edge would be written and deleted by
 * one commit.
 */
export function logTargetOf(line, { session, fallback, retentionDays = RETENTION_DAYS }) {
  const isSession = line?.kind === 'session';
  const described = isSession && typeof line.session === 'string' && SESSION_SAFE.test(line.session)
    ? line.session
    : session;
  const t = Date.parse(String(line?.at ?? ''));
  const dated = Number.isFinite(t) ? new Date(t) : fallback;
  // No usable date at all goes straight to `logPath`, whose own error names the problem (review 4).
  if (!(dated instanceof Date) || !Number.isFinite(dated.getTime())) return logPath(described, dated);
  const began = isSession ? Date.parse(String(line.firstAt ?? '')) : NaN;
  if (!Number.isFinite(began) || began > dated.getTime()) return logPath(described, dated);
  const day = new Date(began);
  const dayStart = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  const cut = (fallback instanceof Date ? fallback : dated).getTime() - retentionDays * 24 * 60 * 60 * 1000;
  return logPath(described, dayStart >= cut ? day : dated);
}

/**
 * Does this line reach the public log at all? Two kinds are dropped, both measured as noise on
 * 2026-09-28, when 472 of the day's 713 lines were bookkeeping (VCST-6091):
 *
 *   * A `flush` that SUCCEEDED AND HAS NOTHING TO SAY. The commit already records that a push landed,
 *     and what it carried. What the commit cannot say is kept: a failure, a redaction, a problem, a
 *     retry, a capture converted to a confirmation, a note, and WHICH OTHER SESSIONS' QUEUES IT SWEPT
 *     (the commit message names only the pusher). One such flush line was the only content of a file
 *     of its own that day (`log/20260928-4d874be4.jsonl`).
 *   * A `session` line with NO WORK in it. Zero tool calls is a session that did nothing, and there is
 *     no reach to measure. A session WITH work and zero base calls is the opposite case and is always
 *     kept: it is exactly what the reach panel exists to count.
 *
 * Only log lines are filtered; the queue's mutations are applied before this runs.
 *
 * AND AN UNSIGNED LINE MAY BE SIGNED BY THE PUSHER — but only from a file the pusher provably wrote
 * (`signable`). A line lacking `who` is usually one written on a cold identity cache, before
 * `resolveWho` had answered: 43 of 2026-09-28's lines were unsigned for that reason alone.
 */
export function published(line) {
  if (line?.kind === 'flush') {
    return line.ok === false || Boolean(line.redacted || line.problems || line.note || line.retries
      || line.convertedToConfirm || line.swept?.length);
  }
  if (line?.kind === 'session') return lineWork(line) > 0;
  return true;
}

/**
 * Was this file written by the user this process runs as? The one condition under which the pusher's
 * handle may sign a line that carries none.
 *
 * NOT "the queue is one user's", which was this PR's first answer and is false on Linux: `tmpdir()`
 * is the shared `/tmp` there, so one queue directory can hold several users' files (VCST-6091
 * review). On POSIX the file's owner is compared with our uid. On Windows there is no uid to compare,
 * so ownership is the directory's — which holds only for the DEFAULT one, the user's own profile temp.
 * A `KB_QUEUE_DIR` can point anywhere, a shared folder included, so under one nothing foreign is
 * ours. A file that cannot be stat'ed is not ours either: an unsigned line stays unsigned.
 */
export function ownedByMe(path, {
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  env = process.env,
} = {}) {
  try {
    const s = statSync(path);
    return uid === null ? !env.KB_QUEUE_DIR : s.uid === uid;
  } catch {
    return false;
  }
}

/** Does this session's own queue file hold anything yet? */
function ownQueueHolds(env) {
  try { return statSync(queuePath(env)).size > 0; } catch { return false; }
}

/**
 * Keep ONE `session` line per session in a file: the fullest (most work, ties to the later
 * `lastAt`), where the first of them stood.
 *
 * A session now publishes its own counters as it goes (VCST-6091), so the file would otherwise grow a
 * prefix copy per publication, each one a subset of the next. `reach()` in the report already takes
 * the fullest line and nothing reads the others. Dropping them here is not an overwrite in the sense
 * `unionLines` forbids: the dropped line is the SAME session's counters at an earlier moment, wholly
 * contained in the one kept.
 *
 * EXCEPT ITS START. A state rebuilt after being dropped carries a later `firstAt`, and the report
 * windows a session by the EARLIEST one across its lines (`reach()`). So the kept line takes the
 * group's earliest `firstAt`, or the one fact the discarded lines held alone would go with them.
 *
 * AND ITS AUTHOR, by the same argument (review 3). One session's lines can disagree about `who` —
 * a cold identity cache leaves the early ones unsigned — so a fuller unsigned line would otherwise
 * win over a signed one and publish the session as nobody's. The kept line takes the first `who`
 * (and `run`) any line of its group carries, when it carries none itself.
 */
export function fullestSessionLines(rawLines) {
  const best = new Map();
  const earliest = new Map();
  const known = new Map();
  const parsed = rawLines.map((raw) => {
    let l = null;
    try { l = JSON.parse(raw); } catch { /* not ours to judge — kept as it is */ }
    return { raw, l };
  });
  // Grouped by `sessionKeyOf`, the report's own rule: a legacy `p<pid>` key is two people as often as
  // one, and merging by the key alone deleted one of them from the public log (VCST-6091 review).
  const keyOf = (l) => (l?.kind === 'session' && typeof l.session === 'string' ? sessionKeyOf(l) : null);
  for (const { l } of parsed) {
    const key = keyOf(l);
    if (!key) continue;
    const prior = best.get(key);
    const fuller = !prior || lineWork(l) > lineWork(prior)
      || (lineWork(l) === lineWork(prior) && String(l.lastAt ?? l.at ?? '') > String(prior.lastAt ?? prior.at ?? ''));
    if (fuller) best.set(key, l);
    const began = typeof l.firstAt === 'string' ? l.firstAt : '';
    if (began && (!earliest.has(key) || began < earliest.get(key))) earliest.set(key, began);
    const k = known.get(key) ?? {};
    known.set(key, { who: k.who ?? l.who, run: k.run ?? l.run });
  }
  const placed = new Set();
  const out = [];
  for (const { raw, l } of parsed) {
    const key = keyOf(l);
    if (!key) { out.push(raw); continue; }
    if (placed.has(key)) continue;
    placed.add(key);
    const kept = best.get(key);
    const began = earliest.get(key);
    const { who, run } = known.get(key);
    const line = {
      ...kept,
      ...(began && began !== kept.firstAt ? { firstAt: began } : {}),
      ...(!kept.who && who ? { who } : {}),
      ...(!kept.run && run ? { run } : {}),
    };
    out.push(JSON.stringify(line) === JSON.stringify(l) ? raw : JSON.stringify(line));
  }
  return out;
}

/**
 * Merge a log file that is being written twice — existing lines first, then whatever is new.
 *
 * DE-DUPLICATED ON THE RAW LINE TEXT, which is exact rather than approximate: a repeat publication
 * of one queue produces byte-identical lines (measured on the incident above — 13 of them), because
 * every line is mapped through the same pure `toLogLine()`. So no line ids are needed, and the two
 * flush summaries — which differ, being two real deliveries — both survive, as they should: the
 * double push is a fact about the base and hiding it is not this function's business. What it
 * removes is the DOUBLE COUNTING of the work.
 *
 * Union and never overwrite, because the two writers do not hold the same lines: the one that
 * loaded the queue earlier holds a PREFIX of what the later one holds, and whichever of them
 * commits last would otherwise clobber a superset with a subset. With one file per session per day
 * this is no longer the rare path: every push after a session's first of the day lands here.
 */
export function unionLines(existingText, freshLines) {
  const seen = new Set();
  const out = [];
  const take = (raw) => {
    const t = String(raw).trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const l of String(existingText ?? '').split('\n')) take(l);
  for (const l of freshLines) take(l);
  const kept = fullestSessionLines(out);
  return kept.length ? `${kept.join('\n')}\n` : '';
}

// ── the queue side ────────────────────────────────────────────────────────────────────────────

/** The stamp file that paces the sweep. Written on EVERY attempt, successful or not — see below. */
const stampFile = (env) => join(queueDir(env), '.last-flush');

/**
 * Is it time to opportunistically sweep?
 *
 * Written on every attempt and not only on success, deliberately: pacing on success alone would
 * make every `kb` invocation retry the push for as long as the network is down, which is exactly
 * the hammering PLAN §7 rules out ("no in-session retry loop"). The cadence is the retry policy.
 */

export async function shouldSweep({ env = process.env, now = () => new Date() } = {}) {
  try {
    const s = await stat(stampFile(env));
    return now().getTime() - s.mtimeMs > SWEEP_AFTER_MS;
  } catch {
    return true; // never flushed on this machine — the first invocation is as good a moment as any
  }
}

const touchStamp = async ({ env, now }) => {
  try { await writeFile(stampFile(env), `${now().toISOString()}\n`, 'utf8'); } catch { /* best effort */ }
};

/**
 * Which queue files this flush will take.
 *
 * Always this session's own. Plus any OTHER session's file that has not been touched for
 * `SWEEP_AFTER_MS` — the staleness test is what keeps a live parallel session's file out of our
 * push: reading a file that is still being appended to risks taking a torn last line, and deleting
 * it afterwards would make that loss permanent. An idle file has no such writer.
 */
export async function queueFiles({
  env = process.env, now = () => new Date(), sweep = true, includeMine = true,
} = {}) {
  const mine = queuePath(env);
  const out = includeMine ? [{ path: mine, session: sessionId(env), mine: true }] : [];
  if (!sweep) return out;
  let names = [];
  try { names = await readdir(queueDir(env)); } catch { return out; }
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    const path = join(queueDir(env), name);
    if (path === mine) continue;
    const foreign = name.replace(/\.jsonl$/, '');
    // A name that cannot be a session key is not swept. Its key would become part of a PUBLIC file
    // name, and under the nested layout `outsideBase()` refused a `.` or `..` segment on the way out;
    // in a flat name there is no segment to refuse, so the check has to happen here, on the way in.
    // Left on disk, not deleted: it is not ours to discard, only not ours to publish.
    if (!SESSION_SAFE.test(foreign)) continue;
    try {
      const s = await stat(path);
      if (now().getTime() - s.mtimeMs <= SWEEP_AFTER_MS) continue;
      out.push({ path, session: foreign, mine: false });
    } catch { /* vanished between readdir and stat — nothing to sweep */ }
  }
  return out;
}

// ── applying the queue to the base ────────────────────────────────────────────────────────────

/**
 * Append one evidence item to an entry's current text, preserving its prose byte for byte.
 *
 * The body is the value of the corpus and re-emitting it is the one way a mechanical mutation can
 * damage something irreplaceable — so it is sliced off the original and concatenated back, never
 * re-serialised.
 */
export function appendEvidence(text, item, where) {
  const { data, body } = parseEntry(text, where);
  // ALREADY THERE: the same observation re-applied — a lost compare-and-swap retried, or a second
  // pusher over a queue file the first had not yet released. Appending it again would read as an
  // independent corroboration: trust +1 and the label flipping to "corroborated" on one observation,
  // in a public append-only base (PR #313 review). `at` is an ISO-ms stamp minted once per verb, so
  // a genuine second observation always differs on it.
  if ((data.evidence ?? []).some((e) => sameEvidence(e, item))) return { text, data, already: true };
  // A handed-off item (`mergedFrom`) from a session this entry already counts is the same observer
  // twice: flagged, kept for provenance, not counted (as sync-base / merge-entries do).
  // WHICH BODY IT WAS APPLIED TO (VCST-6179) -- a FALLBACK. The door stamps `bodyHash` when the
  // session confirms (verbs.mjs `appendEvidence`); only an item queued by an older client, or one whose
  // body the door could not read, arrives without it and is stamped here, against the body it lands on.
  const stamped = item.bodyHash ? item : { ...item, bodyHash: claimHash(body) };
  const next = { ...data, evidence: flagDuplicateSessions([...(data.evidence ?? []), stamped]) };
  return { text: `${stringifyFrontmatter(next)}\n${body}`, data: next };
}

/**
 * Two evidence items are ONE observation when these agree. Exact on purpose: see `appendEvidence`.
 * The stand is compared by its ONE name (VCST-6189), so an item queued as `vcst` by an older client
 * still matches the same observation already on the base as `vcst_qa`, and is not appended twice.
 */
const EVIDENCE_KEY = ['at', 'by', 'method', 'deployment', 'contradicts'];
const keyOf = (e, k) => (k === 'deployment' && e?.[k] != null ? standName(e[k]) : e?.[k] ?? null);
export const sameEvidence = (a, b) => EVIDENCE_KEY.every((k) => keyOf(a, k) === keyOf(b, k));

/**
 * A queued line with its stand named as the base names it (VCST-6189). The door has done this since
 * the map existed; a queue written by an OLDER client -- or before a profile gained its KB_STAND --
 * reaches the base through here, so the rename happens at push too and no old spelling is re-added.
 */
export function onCanonicalStands(line) {
  const p = line?.payload;
  if (!p) return line;
  const fold = (e) => (e && typeof e.deployment === 'string' ? { ...e, deployment: standName(e.deployment) } : e);
  if (p.item) return { ...line, payload: { ...p, item: fold(p.item) } };
  if (Array.isArray(p.entry?.evidence)) return { ...line, payload: { ...p, entry: { ...p.entry, evidence: p.entry.evidence.map(fold) } } };
  return line;
}

/** A new entry's file. The trailing newline is added if the claim did not carry one. */
export function entryText(entry, body) {
  const prose = String(body ?? '').replace(/\s+$/, '');
  return `${stringifyFrontmatter(entry)}\n${prose}\n`;
}

/**
 * Apply the queued mutations to the freshly-read base state.
 *
 * `read(path)` returns the CURRENT text of a file in the base, or null when it is not there.
 * Everything here is pure apart from that one call, which is what lets the whole conversion rule be
 * tested without a network.
 *
 * Mutations are applied IN QUEUE ORDER against a working set, so a capture and a later confirm of
 * the same entry inside one session compose — and so does a second capture of a fact the first one
 * in this same push has just created, which the session-time check cannot catch because it only
 * ever looked at the base.
 */
export async function applyQueue({ lines, rows, read, at = new Date() }) {
  const working = rows.map((r) => ({ ...r }));                 // normalised rows, for the dedup test
  const raw = new Map(rows.map((r) => [r.id, r.rawRow]));      // the index rows as written
  const files = new Map();                                     // base-relative path -> text
  const extraLog = [];
  const problems = [];
  let converted = 0;

  const rowFor = (data, path) => {
    const built = buildRow(data, path);
    raw.set(built.id, built);
    const idx = working.findIndex((r) => r.id === built.id);
    const normalised = normalizeRow(built);
    if (idx === -1) working.push(normalised); else working[idx] = normalised;
  };

  /** Read through the working set first: a file this push already rewrote is the current one. */
  const current = async (path) => (files.has(path) ? files.get(path) : read(path));

  const addEvidence = async (id, path, item, where, seen = new Set()) => {
    const text = await current(path);
    if (text == null) { problems.push({ id, why: `${path} is not in the base — index drift` }); return false; }
    let applied;
    try {
      // A confirm / dispute queued before its entry was split or merged (VCST-6122): written here it
      // would land on a retired file nobody counts. Hand it to the ACTIVE successor(s) instead,
      // tagged as sync-base / migrate-schema2 tag a hand-off.
      const { data } = parseEntry(text, where);
      if (data.status === 'superseded') {
        seen.add(id);
        // idList: merge-entries writes a single string, migrate-schema2 a list of {id}.
        const next = idList(data.supersededBy);
        if (!next.length || next.some((n) => seen.has(n))) {
          problems.push({ id, why: `${id} is superseded with no usable successor; the item was not applied` });
          return false;
        }
        const handed = item.mergedFrom || item.splitFrom ? item
          : { ...item, ...(next.length === 1 ? { mergedFrom: id } : { splitFrom: id }) };
        // All successors or none: a split whose second child fails must not leave the first written.
        const saved = { files: new Map(files), raw: new Map(raw), working: working.slice() };
        let wrote = false;
        for (const n of next) {
          const r = await addEvidence(n, entryPath(n), handed, n, seen);
          if (r === false) {
            files.clear(); for (const [k, v] of saved.files) files.set(k, v);
            raw.clear(); for (const [k, v] of saved.raw) raw.set(k, v);
            working.splice(0, working.length, ...saved.working);
            return false;
          }
          if (r === true) wrote = true;
        }
        return wrote ? true : 'already';
      }
      applied = appendEvidence(text, item, where);
    } catch (err) {
      problems.push({ id, why: `${path} did not parse: ${err.message}` });
      return false;
    }
    // Nothing to write and nothing to count: the item is in the entry already.
    if (applied.already) return 'already';
    files.set(path, applied.text);
    rowFor(applied.data, path);
    return true;
  };

  for (const queued of lines) {
    if (!MUTATIONS.includes(queued.kind) || !queued.payload) continue;
    const line = onCanonicalStands(queued);
    // THE BUILD BEHIND A STAMP (VCST-6221), written once: `builds/<pin>.json` is content-addressed, so a
    // second writer of the same build finds the file and writes nothing. Snapshot without a stamped
    // item (a refused capture below) still lands -- it is a true fact about a build, not a claim.
    const snap = line.payload.build;
    const pinned = line.payload.item?.build ?? line.payload.entry?.evidence?.[0]?.build;
    if (snap && pinned && !files.has(buildPath(pinned)) && (await read(buildPath(pinned))) == null) {
      files.set(buildPath(pinned), `${JSON.stringify({ pin: pinned, ...snap }, null, 2)}
`);
    }

    if (line.kind === 'capture') {
      const { entry, body } = line.payload;
      const anchors = (entry.anchors ?? []).map((a) => a.coordinate ?? a);
      const scope = (entry.appliesTo ?? []).map((s) => `${s.axis}=${s.value}`);

      // THE PUSH-TIME DEDUP RE-RUN (PLAN §2 "Identity"). Same function, same test, fresh rows — and
      // the test includes the CLAIM, so only a capture saying the same thing converts into a confirm.
      // A same-coordinate capture with a different subject falls through and is written as its own
      // entry (VCST-6102: it used to confirm the unrelated incumbent and lose its own claim).
      const dupe = findDuplicate(working, { anchors, scope, subject: entry.subject });
      // AN ID COLLISION IS NOT EVIDENCE OF THE SAME FACT, and this comment used to say it was.
      //
      // The old text read: "the id is minted from the subject, so two entries with this id have the
      // same subject verbatim." That is true of a hash and FALSE of a TRUNCATED one — `mintId` cuts
      // sha256 to 32 bits — and the code never compared the subjects to find out. An independent
      // review brute-forced two unrelated subjects onto one id in seconds and drove this path with
      // them: the newcomer's evidence item was appended to the INCUMBENT'S `evidence[]`, that
      // entry's trust went 1 → 2, and the newcomer's claim was written nowhere. A fact lost, an
      // unrelated entry confirmed by an observation about something else, and the only trace a
      // `capture-refused` line whose `subject` does not match the entry it names.
      //
      // At 109 entries the birthday probability is ~1.4e-6 and this will not happen this year. It is
      // guarded anyway, because the failure is exactly the one the base exists to prevent, the guard
      // is two comparisons, and TWO COMMENTS USED TO TELL THE NEXT READER IT COULD NOT HAPPEN —
      // which is the expensive half: a wrong reassurance outlives the code it describes.
      //
      // So a collision is only treated as a duplicate when the SUBJECTS actually agree. When they do
      // not, nothing is written and nothing is confirmed: the capture is refused with its own
      // reason, which is a state a human can see and act on, where a silent merge is not.
      // By id AND by subject, as the door does (`capture`, verbs.mjs): an id is minted from the subject
      // at birth and never changes, so an entry whose subject was later corrected holds its subject under
      // an id the subject no longer hashes to. Keyed on the id alone, a queued capture of the corrected
      // subject at other coordinates was written as a second entry (VCST-6179 review).
      const idClash = !dupe && (working.find((r) => r.id === entry.id)
        ?? working.find((r) => r.status === 'active' && claimKey(r.subject) === claimKey(entry.subject)));
      const sameSubject = idClash && claimKey(idClash.subject) === claimKey(entry.subject);
      // ONLY an anchors+scope+claim duplicate converts. A SAME-SUBJECT id collision used to convert too, and
      // that was the common case of the loss described above (PR #313 review 2): the same subject
      // re-captured under DIFFERENT anchors appended its one evidence item to the incumbent — an
      // observation about another coordinate confirming this one — and wrote its claim nowhere, with
      // a `capture-refused` line whose matching subject read as a legitimate dedup. The door now
      // refuses it while the session is live (`capture` in verbs.mjs); this is the backstop for a
      // capture queued before the incumbent reached the base.
      const target = dupe?.row ?? null;
      // ANY id collision that is not an anchors+scope+claim duplicate — one id, and either two different
      // subjects (a true hash collision) or one subject at different coordinates. Refused, never
      // merged and never overwritten, and said out loud: the remedy is a human confirming the
      // incumbent or rewording one subject, which is cheap, and the alternative is losing a claim.
      const hashClash = Boolean(idClash);

      if (target) {
        const item = { ...(entry.evidence?.[0] ?? { method: 'observation', at: at.toISOString() }) };
        const ok = await addEvidence(target.id, target.path ?? entryPath(target.id), item, target.id);
        // A capture re-applied onto the entry IT created is not a duplicate someone else wrote —
        // it is this same line landing twice. No refusal line, and no conversion counted.
        if (ok === 'already') continue;
        extraLog.push({
          at: at.toISOString(),
          kind: 'capture-refused',
          dupeOf: target.id,
          subject: entry.subject,
          why: 'anchors+scope+claim', // `target` only ever comes from `dupe`
          when: 'push',
          ...(ok ? {} : { note: 'the duplicate could not be confirmed either' }),
          // The refusal is about THIS capture, so it carries the capture's author, not the pusher's.
          // Built here rather than by `log()`, so nothing else would stamp it (VCST-6091: 6 of the
          // day's unsigned lines on 2026-09-28 were exactly these).
          ...(line.who ? { who: line.who } : {}),
        });
        if (ok) converted += 1;
        continue;
      }

      if (hashClash) {
        // NOTHING IS WRITTEN AND NOTHING IS CONFIRMED. The incumbent keeps its file; this claim is
        // not published, and the refusal is said in `problems` and in the log so it can be
        // re-captured under a reworded subject. The door refuses the same case while the writer is
        // still there to act on it, so reaching this line needs a race.
        // The refusal names BOTH subjects, because the one thing a reader needs here is the evidence
        // that these are two different facts wearing one address.
        extraLog.push({
          at: at.toISOString(),
          kind: 'capture-refused',
          dupeOf: idClash.id,
          subject: entry.subject,
          why: sameSubject ? 'id-collision-same-subject' : 'id-collision-different-subject',
          when: 'push',
          note: sameSubject
            ? `${idClash.id} already holds this subject at other coordinates; nothing was merged and nothing was `
              + 'confirmed — confirm the incumbent if it is the same fact, or reword this subject and capture again'
            : `${entry.id} is already held by a DIFFERENT subject (${JSON.stringify(idClash.subject)}); `
              + 'nothing was merged and nothing was confirmed — reword this subject and capture again',
          ...(line.who ? { who: line.who } : {}),
        });
        problems.push({
          id: entry.id,
          why: sameSubject
            ? 'id collision with the same subject at different coordinates — the capture was refused, not merged'
            : 'id collision with a different subject — the capture was refused, not merged',
        });
        continue;
      }

      const path = entryPath(entry.id);
      files.set(path, entryText(entry, body));
      rowFor(entry, path);
      continue;
    }

    // confirm / dispute — one read per mutated entry, at a moment when nobody is waiting.
    const { id, path, item } = line.payload;
    await addEvidence(id, path ?? entryPath(id), item, id);
  }

  return { files, rows: working, raw, extraLog, problems, converted };
}

/**
 * Log files whose DATE is older than the retention window. Same push, same commit.
 *
 * Two places the date can be, and both are read until the one-time migration folds the old one away:
 * the day FOLDER of every file published before 2026-09-23 (`log/2026-09-18/…`), and the date at the
 * front of the NAME since (`log/20260918-f3d05dd3.jsonl`). Anything that is neither is left alone
 * rather than guessed at.
 */
export function expiredLogs(paths, { at = new Date(), days = RETENTION_DAYS, prefix = '' } = {}) {
  const cut = at.getTime() - days * 24 * 60 * 60 * 1000;
  const head = prefix ? `${prefix}/log/` : 'log/';
  const out = [];
  for (const p of paths) {
    if (!p.startsWith(head)) continue;
    const rest = p.slice(head.length);
    const folder = /^(\d{4})-(\d{2})-(\d{2})\//.exec(rest);
    const named = /^(\d{4})(\d{2})(\d{2})-[^/]+\.jsonl$/.exec(rest);
    const m = folder ?? named;
    if (!m) continue;
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    if (Number.isFinite(t) && t < cut) out.push(p);
  }
  return out.sort();
}

/**
 * The containment check, applied to EVERY push and not only the first.
 *
 * A push writes entries, the index, logs and -- since VCST-6221 -- the content-addressed build
 * snapshot `builds/<pin>.json` (`buildPath()`). That last one is admitted in exactly its own shape:
 * ONE segment under `builds/`, a 16-char lowercase-hex pin (`buildPin()`), `.json` -- never a free prefix like `entries/`,
 * because a pin arrives on a queue line and is only as trustworthy as whatever wrote it. Anything
 * else is either a bug in the path arithmetic or a payload that arrived from somewhere it should not
 * have, and in a shared public repository the correct response to both is to stop rather than to
 * find out afterwards.
 */
export function outsideBase(paths, prefix) {
  const p = prefix ? `${prefix}/` : '';
  return paths.filter((path) => {
    // NORMALISE FIRST. `v2/entries/../../.github/workflows/gates.yml` starts with `v2/entries/`,
    // so a prefix test alone passes it — and an `id` is only as trustworthy as whatever wrote the
    // queue line. A git tree path has no legitimate `..`, `\` or leading `/`, so any of them is
    // enough on its own to refuse.
    if (/\\/.test(path) || path.startsWith('/')) return true;
    const parts = [];
    for (const seg of String(path).split('/')) {
      if (seg === '' || seg === '.') return true;
      if (seg === '..') { parts.pop(); continue; }
      parts.push(seg);
    }
    const norm = parts.join('/');
    if (norm !== path) return true;
    if (norm === `${p}index.json` || norm.startsWith(`${p}entries/`) || norm.startsWith(`${p}log/`)) return false;
    // `builds/<pin>.json` and nothing else under `builds/`: no sub-folder, no other extension.
    return !(norm.startsWith(`${p}builds/`) && /^[0-9a-f]{16}\.json$/.test(norm.slice(`${p}builds/`.length)));
  });
}

/** What the commit says it did. Mechanical, so two pushes of the same shape read the same. */
export function commitMessage({ session, captures, confirms, disputes, logs }) {
  const parts = [
    captures ? `${captures} entr${captures === 1 ? 'y' : 'ies'}` : null,
    confirms ? `${confirms} confirmation${confirms === 1 ? '' : 's'}` : null,
    disputes ? `${disputes} dispute${disputes === 1 ? '' : 's'}` : null,
    `${logs} log${logs === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return `kb: ${parts.join(', ')} (session ${session})`;
}

// ── the flush ─────────────────────────────────────────────────────────────────────────────────

/**
 * Push every queued line that is due, as one commit.
 *
 * @param {object} opts
 * @param {string} opts.base       the declared base locator; the repo is derived from it, never
 *                                 configured separately, so reading one base and writing another is
 *                                 impossible by construction rather than by discipline
 * @param {string|null} opts.token the operator's; ABSENT IS NOT AN ERROR — the queue simply waits
 *                                 for the first later session that has one (PLAN §6.4)
 * @param {Function|null} opts.gate async (plan) => boolean. The operator's yes before a real push.
 *                                 Returning false leaves the queue exactly as it was.
 */
/**
 * The push, with its outcome recorded (`recordPush`) — every caller goes through here, so a detached
 * or unawaited push still leaves a trace `kb stat` can show. A dry run and a declined push change
 * nothing and are not recorded; neither is `disabled`, which is the operator's own choice.
 */
export async function flush(opts = {}) {
  const env = opts.env ?? process.env;
  // One AUTOMATIC push per queue at a time (core/push-lock.mjs). A person's push goes even beside one:
  // two publishers of one queue merge into one file (`unionLines`).
  const sends = !opts.dryRun && !kbDisabled(env) && !(pushConfirmRequired(env) && !opts.gate);
  const release = sends ? takePushLock(env) : null;
  if (sends && !release && opts.auto) return { state: 'busy', session: sessionId(env), why: 'another push is sending this queue now — nothing is lost, what it leaves goes with the next one' };
  try { return await flushRecorded(opts); } finally { release?.(); }
}

async function flushRecorded(opts) {
  const r = await flushOnce(opts);
  // Keyed on the REQUEST, not the result: a dry run can end in `nothing`, `no-base` or
  // `foreign-base` too, and none of those may overwrite the status of the last real push.
  // `deferred` is not a push outcome (round 3): recorded, it hid the real last push in `kb stat`.
  if (!opts.dryRun && !['declined', 'disabled', 'deferred'].includes(r.state)) await recordPush(r, { env: opts.env ?? process.env, at: (opts.now ?? (() => new Date()))() });
  return r;
}

async function flushOnce({
  env = process.env,
  base = null,
  token = null,
  api: injected = null,
  fetchImpl = null,
  now = () => new Date(),
  sweep = true,
  includeMine = true,
  dryRun = false,
  gate = null,
  auto = false,
  maxAttempts = MAX_ATTEMPTS,
  retryDelayMs = RETRY_DELAY_MS,
  sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }),
} = {}) {
  const session = sessionId(env);
  if (kbDisabled(env)) return { state: 'disabled', session, why: DISABLED_WHY };
  // Nobody to ask means nothing is sent: held before anything is read, the queue untouched.
  if (pushConfirmRequired(env) && !gate && !dryRun) return { state: 'held', session, why: HELD_WHY };
  // The repo coordinates come from the READ locator, always — `injected` replaces the transport and
  // nothing else. Deriving the write target from the base the session read is what makes "you
  // cannot read one base and write to another" true by construction.
  const coords = coordinatesOf(base);
  if (!coords) {
    return { state: 'no-base', why: `${base} is not a writable base — the push targets a GitHub repo, and this locator names none` };
  }
  // DESTINATION, not only consistency: the pin lives in `base.mjs` beside the default it is derived
  // from. Refused before anything is read or gated, and the queue is left exactly as it was.
  const refused = writeRefusal(coords, env);
  if (refused) return { state: 'foreign-base', session: sessionId(env), why: refused };
  const prefix = coords.prefix ?? '';
  const full = (p) => (prefix ? `${prefix}/${p}` : p);

  // THE DENOMINATOR JOINS THE QUEUE HERE, so it rides every rule the rest of the queue already
  // obeys — the secret gate, the retention window, the one-commit discipline, the dry run.
  //
  // Into OUR OWN file, carrying the id of the session it describes, rather than into that session's
  // file. Appending to a foreign queue file would refresh its mtime, and `queueFiles` takes a
  // foreign file only once it has been idle for `SWEEP_AFTER_MS` — so writing there would postpone
  // the very line we just decided was ready, every time, by half an hour.
  //
  // Only when we are taking our own file at all: under an opportunistic foreign-only sweep
  // (`includeMine: false`) a line written here would sit unsent, and the next flush would write a
  // second one beside it.
  //
  // A DRY RUN composes these lines in memory and leaves the state files where they are (VCST-6103):
  // the preview shows what a push would add, and changes nothing a later push would see.
  const previewed = [];
  let ownLine = null;
  let ownState = null;
  if (includeMine) {
    const dir = queueDir(env);
    // Asked BEFORE the harvest, which appends foreign states' lines to OUR queue file: asked after, it
    // would always answer yes, and our counters would ride every harvesting push (review 3).
    const heldWork = ownQueueHolds(env);
    // The harvest writes lines and DELETES state files, so a dry run — which must change nothing —
    // only reads them (review 4, VCST-6103).
    for (const state of idleReaches(dir, { session, now: now().getTime(), idleMs: REACH_IDLE_MS })) {
      // Its own last send may already carry everything it did (VCST-6091): then there is nothing new
      // to say, and the state is dropped without a second, identical line.
      if (!unsent(dir, state)) { if (!dryRun) dropReach(dir, state.session); continue; }
      // `who` AND `run` come off the STATE, never off this process: this line describes a session
      // that has already ended, and we may well be a different person under a different run. Where
      // the state never learned a handle, ours is used ONLY if the state file is provably ours
      // (`ownedByMe`); otherwise `null` — no identity beats the wrong one (`core/who.mjs`).
      const who = state.who ?? (ownedByMe(reachPath(dir, state.session), { env }) ? undefined : null);
      const marks = { env, who, run: state.run ?? null };
      if (dryRun) { previewed.push(composeLine(reachLine(state), marks)); continue; }
      const written = await log(reachLine(state), marks);
      // Dropped only once the line is safely appended. A state file removed after a failed write is
      // a session that silently never existed — the exact hole this whole mechanism was built to
      // close, reintroduced at the last step.
      if (written.ok) dropReach(dir, state.session);
    }
    // AND OUR OWN COUNTERS (VCST-6091). The state is kept: this session is still running, and the next
    // send carries a fuller copy that replaces this one in the file. Three conditions, each closing a
    // way this line could cost more than it measures:
    //   * a TOKEN — without one nothing is sent;
    //   * our own queue already HOLDS work, or our own cadence is due — so a push that exists only
    //     because another session's file is busy does not become a commit per turn.
    // A dry run builds it too (VCST-6103): the line never leaves memory, and a preview that left it
    // out would let the next real push commit a line its reader never saw.
    // AND IT NEVER TOUCHES THE QUEUE (review 4). The line rides this push IN MEMORY and the send mark is
    // written only once the commit has landed, so a declined, failed or dry push adds nothing of OURS
    // to the queue and leaves the mark as it was — and a push that never happens queues nothing to
    // grow. (The harvest above is a different matter and predates this: outside a dry run it still
    // moves idle states' lines into our queue before any gate. They go out with the next push.)
    const mine = token ? readReach(dir, session) : null;
    if (mine && workIn(mine) > 0 && unsent(dir, mine)
      && (heldWork || ownReachDue(dir, session, { now: now().getTime(), state: mine, attempts: false }))) {
      const who = mine.who ?? cachedWho({ dir, env });
      ownState = mine;
      ownLine = {
        at: now().toISOString(),
        ...reachLine(mine),
        ...(mine.run ? { run: mine.run } : {}),
        ...(who ? { who } : {}),
        ...(isSynthetic(env) ? { synthetic: true } : {}),
      };
    }
  }

  const files = await queueFiles({ env, now, sweep, includeMine });

  const loaded = [];
  for (const f of files) {
    const q = await readQueue({ env, path: f.path });
    const lines = f.mine ? [...q.lines, ...previewed] : q.lines;
    if (lines.length) loaded.push({ ...f, lines: orderQueue(lines), malformed: q.malformed, raw: q.raw, signable: f.mine || ownedByMe(f.path, { env }) });
  }
  if (ownLine) {
    const own = loaded.find((f) => f.mine);
    if (own) own.lines.push(ownLine);
    // No queue file to release: `virtual` keeps `releaseConsumed` away from a path we never read.
    else loaded.push({ path: queuePath(env), session, mine: true, lines: [ownLine], raw: null, signable: true, virtual: true });
  }
  if (!loaded.length) {
    // The stamp paces the next sweep; a preview that moved it would postpone a real push by 30 min.
    if (!dryRun) await touchStamp({ env, now });
    return { state: 'nothing', session, why: 'the queue is empty' };
  }

  // LOG LINES TRAVEL AS PASSENGERS, OR ONCE A DAY (VCST-6378). An automatic push -- the Stop hook, the
  // own flush, the server's timer, the close of a session -- used to commit every turn's asks on their
  // own: 325 of the 863 commits of 2026-10-08..15 carried nothing but log lines, and 264 nothing but a
  // session's counters. Now a push goes when the queue holds a CHANGE to the base (capture / confirm /
  // dispute, which somebody may be about to ask for -- the log rides along), or when it holds a line
  // from an EARLIER DAY (UTC): the first push of a day carries what the days before left behind. Log
  // lines and counters alone wait, on this machine, in the durable queue (`queueDir`). That holds for
  // another session's idle file and for a session's counters too. Never deferred: the operator's
  // `kb push`, a dry run, and CI (`CI` set, or KB_LOG_DAILY=0), where the queue dies with the container.
  if (auto && !dryRun) {
    const real = loaded.flatMap((f) => (f.virtual ? [] : f.lines));
    // `linesWouldGo` (queue.mjs) is the one rule; a harvested `session` line counts by its `lastAt`.
    if (!linesWouldGo(real, { env, now: now().getTime() })) {
      // The stamp paces the sweep: touched, the next ordinary call does not run this cycle again at once.
      await touchStamp({ env, now });
      return {
        state: 'deferred',
        session,
        queued: real.length,
        why: 'only log lines -- they go with the next change to the base, or with the first push of tomorrow',
      };
    }
  }

  // A DRY RUN NEEDS NO TOKEN, and this is the one place that distinction earns its keep: the dry
  // run exists to be READ BY A PERSON BEFORE A PUSH IS APPROVED, and requiring the write credential
  // to see what would be written puts the credential before the review. The base is public, so
  // every read the plan needs — the ref, the tree, the current index and the mutated bodies —
  // answers unauthenticated. It is also exactly the operator the comment below describes: someone
  // with no write access can still inspect what their session queued.
  if (!token && !dryRun) {
    // Not a failure and not a retry: a person with no write access is still a full-value reader,
    // and the queue is durable. The first later session with a token pushes it.
    await touchStamp({ env, now });
    return {
      state: 'no-token',
      session,
      queued: loaded.reduce((n, f) => n + f.lines.length, 0),
      why: 'no GITHUB_TOKEN — the queue is kept and the first session with one will push it',
    };
  }

  // THE SAME TOKEN WAS REFUSED ALREADY (VCST-6378): held without a request until `DENIED_RECHECK_MS`
  // has passed or the token changed. No `flush` line either -- the refusal is on record once, and 296
  // copies of it are what this replaces. A dry run reads, so it is never held.
  // OUT OF REQUESTS (VCST-6378): GitHub said when to come back; nothing is sent before then.
  const rateUntil = !dryRun && !injected ? rateHold(env, now().getTime()) : null;
  if (rateUntil) {
    await touchStamp({ env, now });
    return { state: 'rate-held', session, code: 'rate-limited', queued: loaded.reduce((n, f) => n + f.lines.length, 0), why: `GitHub rate limit: no push before ${rateUntil}` };
  }
  // ONLY AUTOMATIC PUSHES ARE HELD (review round 1): an operator who typed `kb push` -- typically right
  // after a maintainer granted access to the SAME token -- gets the request. If it lands, `recordPush`
  // clears the denial for everyone; if it is refused again, the denial is re-recorded.
  const blocked = auto && !dryRun && !injected ? accessBlock(env, token, now().getTime()) : null;
  if (blocked) {
    await touchStamp({ env, now });
    return {
      state: 'denied-held',
      session,
      code: blocked.code,
      queued: loaded.reduce((n, f) => n + f.lines.length, 0),
      why: accessWhy(blocked.code, env),
    };
  }

  // AFTER THE HOLDS ABOVE: this reads every transcript of the window, which a push that cannot go must not pay for.
  // WHO CALLED, derived from this machine's transcripts before anything leaves it (`core/caller.mjs`).
  // Before the secret gate, so the stamped line is the one the gate judges.
  // A CLI line is matched only inside the transcripts its own session recorded (`metaTranscripts`).
  // One cache for the whole push, so each transcript is read once however many files are swept.
  const transcriptCache = new Map();
  for (const f of loaded) {
    const sessions = f.session ? metaTranscripts(await readMeta(env, f.session)) : [];
    f.lines = stampCallersFromTranscripts(f.lines, { env, sessions, cache: transcriptCache });
  }

  // THE SECRET GATE, before anything leaves the machine. Over the whole line, payload included:
  // the payload is what becomes an entry body in the public base.
  const secrets = loadSecrets(env);
  let dropped = 0;
  for (const f of loaded) {
    const gated = gateQueue(f.lines, secrets.values, secrets.hosts);
    f.lines = gated.kept;
    f.dropped = gated.dropped;
    dropped += gated.dropped.length;
  }

  const api = injected ?? githubApi({ owner: coords.owner, repo: coords.repo, branch: coords.branch, token, fetchImpl });

  const allLines = loaded.flatMap((f) => f.lines);
  const counts = {
    captures: allLines.filter((l) => l.kind === 'capture').length,
    confirms: allLines.filter((l) => l.kind === 'confirm').length,
    disputes: allLines.filter((l) => l.kind === 'dispute').length,
  };

  let attempt = 0;
  let last = null;
  while (attempt < maxAttempts) {
    attempt += 1;
    const at = now();
    const built = await buildPush({ api, prefix, full, loaded, allLines, counts, session, at, attempt, dropped, secrets, synthetic: isSynthetic(env), run: runOf(env), who: cachedWho({ dir: queueDir(env), env }) });
    if (built.state !== 'ready') { last = built; break; }

    // A dry run returns BEFORE the gate: it is a preview, so it never asks "publish this?", and a "no"
    // would turn it into `declined` and hide the plan it was run to show (VCST-6103).
    // `held` answers the question a preview's reader actually has — will this go out without me?
    // Only KB_PUSH_CONFIRM holds a queue; otherwise any later sweep, CLI or MCP, may publish it.
    // THIS process's env, though: the MCP server sweeping the same queue reads its own (review).
    if (dryRun) return { state: 'dry-run', session, plan: built.plan, held: pushConfirmRequired(env) };
    if (gate) {
      const yes = await gate(built.plan);
      if (!yes) return { state: 'declined', session, plan: built.plan, why: 'the operator declined this push; the queue is untouched' };
    }

    const landed = await land({ api, plan: built.plan });
    if (landed.ok) {
      await touchStamp({ env, now });
      // A queue file that cannot be released is published again by the next push — into the SAME
      // paths, where `unionLines` merges its log lines and `applyQueue` skips a repeated evidence
      // item, so it is merged, never doubled.
      // ONLY WHAT WAS READ is released (`releaseConsumed`): a line appended while this push was in
      // flight stays queued for the next one (PR #313 review — deleting the file whole lost it).
      for (const f of loaded) {
        if (f.virtual) continue;
        try { await releaseConsumed(f.path, f.raw); } catch { /* merged, not doubled, next time */ }
      }
      // Landed, so it is sent. Not a moment earlier (review 4).
      if (ownState && !landed.empty) markSent(queueDir(env), session, ownState);
      // The queue was read and nothing in it reaches the base: released, and said as `nothing`.
      if (landed.empty) return { state: 'nothing', session, why: 'nothing queued reaches the log' };
      return {
        state: 'pushed',
        session,
        commit: landed.sha,
        parent: built.plan.parent,
        plan: built.plan,
        attempts: attempt,
        converted: built.plan.converted,
        dropped,
        secretsLoaded: secrets.count,
        problems: built.plan.problems,
      };
    }
    last = landed;
    if (landed.reason !== 'conflict' || attempt >= maxAttempts) break;
    // The ref moved between our read and our write. Everything is keyed by id and by a
    // session-unique log path, so re-applying is mechanical and has no semantic conflict: read the
    // NEW head and do it again.
    await sleep(retryDelayMs);
  }

  // A FAILED PUSH LEAVES THE QUEUE INTACT, and says so in the queue itself: one line saying the
  // attempt at T failed, which ships with the next sweep beside the line saying it later landed.
  // Nothing is patched retroactively — the sequence is the record.
  //
  // Except after a DRY RUN, which attempted nothing (VCST-6103): a `flush ok:false` line would ship
  // with the next real push as a failure that never happened, and `kb stat` would report it.
  const why = last?.detail ?? last?.why ?? 'unknown';
  const reason = last?.reason ?? null;
  const failed = {
    state: 'failed', session, attempts: attempt, why, reason, queued: allLines.length, kept: loaded.map((f) => f.path),
    // Which denial, and whose token (a fingerprint), so `recordPush` can hold the next push of it.
    ...(last?.code ? { code: last.code } : {}),
    ...(last?.code && token ? { tokenPrint: tokenPrint(token) } : {}),
    ...(last?.retryAt ? { retryAt: last.retryAt } : {}),
  };
  if (dryRun) return { ...failed, dryRun: true };
  await touchStamp({ env, now });
  // A CLOSED CODE in the line, never `why` (VCST-6378): `why` carries GitHub's own message, which names
  // the token owner's numeric user id and a request id ("API rate limit exceeded for user ID …"), and
  // 123 such lines reached the public log on 2026-10-12. The operator still gets `why` in the result.
  await log({ kind: 'flush', ok: false, attempts: attempt, reason, code: last?.code ?? flushCode({ why, reason }) }, { env });
  return failed;
}

/**
 * The opportunistic sweep — the real retry, and the reason there is NO HOOK and no
 * `.claude/settings.json` edit (PLAN §5.2, §7, §9).
 *
 * Every `kb` invocation calls this after it has already delivered its answer. It takes only
 * queue files that have been IDLE for `SWEEP_AFTER_MS` — never this process's own, which is
 * flushed explicitly (`kb push`) or when the MCP server's stdin closes. Three consequences, all
 * intended:
 *
 *   * a failed push is picked up by the NEXT session automatically, with no scheduler;
 *   * a read-only CLI invocation never turns into a commit, so `kb ask` costs nothing extra;
 *   * a file still being appended to by a live parallel session is never taken mid-write.
 *
 * It is best-effort in the strict sense: it cannot change the caller's exit code, it cannot print,
 * and it cannot throw. A sweep that broke an `ask` would have traded the thing the user asked for
 * against bookkeeping.
 */
/**
 * Is this session's own queue old enough to publish?
 *
 * Measured from the OLDEST line, not the file's mtime: mtime moves on every append, so a session
 * that keeps asking would keep resetting its own deadline and never publish — which is the defect
 * this function was added to close, reintroduced one level down.
 */
export async function ownFlushDue({ env = process.env, now = () => new Date() } = {}) {
  try {
    const { lines } = await readQueue({ env, path: queuePath(env) });
    if (!lines.length) return false;
    const oldest = lines.map((l) => Date.parse(l?.at ?? '')).filter((n) => Number.isFinite(n)).sort()[0];
    if (!Number.isFinite(oldest)) return true; // undatable lines are already anomalous — publish them
    // ...and only when the push would actually GO (VCST-6378): without this, a queue of today's log
    // lines kept the server's 60 s timer and every CLI verb starting a push that only deferred, all day.
    return now().getTime() - oldest > OWN_FLUSH_AFTER_MS && linesWouldGo(lines, { env, now: now().getTime() });
  } catch { return false; }
}

export async function sweepIfDue({ env = process.env, base = null, token = null, now = () => new Date(), fetchImpl = null } = {}) {
  try {
    if (env.KB_NO_SWEEP || kbDisabled(env)) return { state: 'off' };
    if (!coordinatesOf(base)) return { state: 'off', why: 'not a writable base' };
    const mineDue = await ownFlushDue({ env, now });
    // Another session's idle file counts only when a push would TAKE it (`linesWouldGo`, round 3): one
    // holding only today's log lines started a full flush cycle on every MCP call and CLI verb, to defer.
    const idle = await queueFiles({ env, now, sweep: true, includeMine: false });
    const due = [];
    for (const f of idle) {
      const { lines } = await readQueue({ env, path: f.path });
      if (linesWouldGo(lines, { env, now: now().getTime() })) due.push(f);
    }
    if (!mineDue && !due.length) return { state: 'nothing' };
    // The stamp paces the OPPORTUNISTIC sweep of other people's files. It must not gate our own
    // queue: the stamp is touched by every flush, including one that pushed nothing of ours, so
    // gating on it would reinstate exactly the hole `OWN_FLUSH_AFTER_MS` exists to close. Our own
    // flush is self-pacing instead — a successful push removes the queue file, so the next one
    // cannot come due until five minutes after the next line is written.
    if (!mineDue && !(await shouldSweep({ env, now }))) return { state: 'too-soon' };
    return await flush({ env, base, token, now, fetchImpl, includeMine: mineDue, sweep: true, auto: true });
  } catch (err) {
    const r = { state: 'failed', why: String(err?.message ?? err) };
    await recordPush(r, { env, at: now() });
    return r;
  }
}

/**
 * May the post-verb sweep run after an invocation with these flags?
 *
 * Not after `--dry-run`, on ANY verb (VCST-6103): the sweep publishes this session's own queue once
 * it is `OWN_FLUSH_AFTER_MS` old, so `push --dry-run` printed "nothing was sent" and then pushed the
 * very plan it had just shown. A preview is run by exactly the person who wanted to read the prose
 * before it reached a public repo. And not after `--no-sweep`, which until then silenced only the
 * flush inside `push` and left this one running.
 */
export function postVerbSweepAllowed(flags = {}) {
  return !flags['dry-run'] && !flags['no-sweep'];
}

/** Re-read the base at its current head and compose everything the commit will contain. */
async function buildPush({ api, prefix, full, loaded, allLines, counts, session, at, attempt, dropped, secrets, synthetic = false, run = '', who = null }) {
  const ref = await api.getRef();
  if (!ref.ok) return { state: 'failed', ...ref };
  const commit = await api.getCommit(ref.sha);
  if (!commit.ok) return { state: 'failed', ...commit };
  const tree = await api.getTree(commit.tree);
  if (!tree.ok) return { state: 'failed', ...tree };
  if (tree.truncated) {
    // A partial listing is worse than no listing: an entry we are mutating would appear absent and
    // be reported as index drift, and the retention sweep would be deciding from half the evidence.
    // The base would have to have grown far past anything §2 anticipates for this to fire.
    return { state: 'failed', reason: 'unreachable', detail: `the git tree at ${ref.sha.slice(0, 7)} came back truncated — refusing to push from a partial listing` };
  }

  const bySha = new Map(tree.entries.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
  const read = async (relative) => {
    const sha = bySha.get(full(relative));
    if (!sha) return null;
    const blob = await api.getBlob(sha);
    if (!blob.ok) throw new Error(`could not read ${relative}: ${blob.detail}`);
    return blob.text;
  };

  let indexText;
  try {
    indexText = await read('index.json');
  } catch (err) {
    return { state: 'failed', reason: 'unreachable', detail: err.message };
  }
  if (indexText == null) return { state: 'failed', reason: 'missing', detail: `${full('index.json')} is not in the base at ${ref.sha.slice(0, 7)}` };
  let currentIndex;
  try { currentIndex = JSON.parse(indexText); } catch (err) { return { state: 'failed', reason: 'unreachable', detail: `index.json did not parse: ${err.message}` }; }

  const rows = (currentIndex.entries ?? []).map((r) => ({ ...normalizeRow(r), rawRow: r }));

  let applied;
  try {
    applied = await applyQueue({ lines: allLines, rows, read, at });
  } catch (err) {
    return { state: 'failed', reason: 'unreachable', detail: err.message };
  }

  // The index is rebuilt from the rows as WRITTEN, never re-derived: `buildRow`/`buildIndex` are
  // the one definition, and the byte shape (two-space JSON, trailing newline, sorted by id) is what
  // keeps a push from re-diffing all 89 rows.
  const index = buildIndex([...applied.raw.values()], { generated: at.toISOString() });

  const writes = [...applied.files].map(([path, text]) => ({ path: full(path), text }));

  // THE INDEX IS WRITTEN ONLY WHEN A ROW ACTUALLY MOVED. `generated` changes on every push by
  // construction, so including the index unconditionally makes a log-only push rewrite the one
  // file everybody reads for a one-line diff that reports nothing -- and it makes "did the index
  // change?" unanswerable from the history without opening each commit. Measured on the first
  // ordinary push after the base moved to the repository root: `+1 -1`, `generated` alone.
  //
  // Comparing the ROWS rather than the bytes is what makes this safe, and it also gives
  // `generated` a meaning worth having: when the rows last changed, not when somebody last
  // pushed anything.
  const rowsChanged = JSON.stringify(index.entries) !== JSON.stringify(currentIndex.entries ?? [])
    || index.count !== currentIndex.count
    || index.schema !== currentIndex.schema;
  if (rowsChanged) writes.push({ path: full('index.json'), text: `${JSON.stringify(index, null, 2)}\n` });

  // Every kept line through toLogLine() — the one place the queue/log distinction lives. The
  // pushing session's own file also carries the flush summary, so the log describes its own
  // delivery even when the only thing being pushed is somebody else's swept file.
  const swept = loaded.filter((f) => !f.mine).map((f) => f.path.split(/[\\/]/).pop());
  const flushLine = {
    at: at.toISOString(),
    kind: 'flush',
    entries: counts.captures,
    lines: allLines.length + applied.extraLog.length,
    swept,
    retries: attempt - 1,
    ok: true,
    convertedToConfirm: applied.converted,
    ...(dropped ? { redacted: dropped } : {}),
    ...(secrets.count ? {} : { note: 'the secret gate loaded no values — no env file was readable' }),
    ...(applied.problems.length ? { problems: applied.problems.length } : {}),
    // THE ONE LINE THAT IS NOT WRITTEN THROUGH `log()`, so it needs the mark applied by hand.
    // Found by running a benchmark and reading what it published: every ask carried
    // `synthetic: true` and the flush summarising them did not, because this object is built here
    // rather than by the single writer. The mark belongs to the PUSHING session and this line is
    // only ever attached to the pushing session's own file (`own ?` below), so one env read is the
    // right test — a synthetic run sweeping somebody else's real queue does not mark their lines.
    ...(synthetic ? { synthetic: true } : {}),
    // And `run` by the same argument, found the same way — by reading a published file. A run
    // handle that rode only on the verbs an agent calls would be absent from the `flush` line,
    // which is the line an outsider reads FIRST because it is the one that says what was delivered.
    // Scoped to the PUSHER like `who` beside it: a swept file's lines were written under whatever
    // run their own session was running as, and this line is about the delivery, not about them.
    ...(run ? { run } : {}),
    // And `who` for exactly the same reason, with exactly the same scope: this line describes a
    // DELIVERY, the delivery was made by this process, and the pusher is precisely the party a
    // reader of a flush line wants named — including when the file it swept belongs to somebody
    // else. That is the one place in this system where "who wrote the line" and "whose work is
    // in it" legitimately differ, and the `swept` list beside it already says so.
    ...(who ? { who } : {}),
  };

  /**
   * One session's log file, MERGED INTO whatever is already at that path.
   *
   * THIS IS THE ONE NEW WAY THIS CHANGE COULD LOSE DATA, so it is the one place the rule is
   * spelled out: NO FILE → CREATE; READ FAILED → ABORT THE PUSH. `read()` answers null without a
   * network call when the path is not in the tree — which is reliable because a truncated tree was
   * already refused above — and THROWS when the blob is there and cannot be fetched. Treating that
   * throw as "no file" would overwrite: a process holding 13 lines, committing after one that
   * already published 14, would replace a superset with a subset and the missing line would surface
   * as a gap in the log nobody can explain. Aborting costs nothing — the queue is intact and the
   * next push retries, exactly as every other failure in this file already does.
   */
  const logBlob = async (relative, lines) => ({
    path: full(relative),
    text: unionLines(await read(relative), lines.map((l) => JSON.stringify(l))),
  });

  // EVERY LINE IS ROUTED ON ITS OWN, by `logTargetOf`: its date, and — for a `session` line — the
  // session it describes. So one queue file can feed several log files (a flush across midnight, a
  // swept counter line), and several queue files can feed one. The push's own summary lines belong to
  // the pushing session, which is why they are routed under `session` even when the only queue
  // taken was somebody else's.
  const byPath = new Map();
  // THE PUSHER SIGNS an unsigned line only from a file it provably wrote (`ownedByMe`), and a `session`
  // line only when it describes that file's own session — a harvested state is somebody else's until
  // proven otherwise, and was already judged at harvest.
  const signFor = (line, f) => (!line.who && who && f?.signable && (line.kind !== 'session' || line.session === f.session)
    ? { ...line, who }
    : line);
  const route = (line, owner, f = null) => {
    if (!published(line)) return;
    const signed = signFor(line, f);
    const path = logTargetOf(signed, { session: owner, fallback: at });
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path).push(signed);
  };
  for (const f of loaded) for (const l of f.lines) route(toLogLine(l), f.session, f);
  for (const l of [...applied.extraLog, flushLine]) route(l, session);

  const logs = [];
  try {
    for (const [path, lines] of [...byPath].sort(([a], [b]) => a.localeCompare(b))) {
      logs.push(await logBlob(path, lines));
    }
  } catch (err) {
    return { state: 'failed', reason: 'unreachable', detail: err.message };
  }
  writes.push(...logs);

  const deletions = expiredLogs([...bySha.keys()], { at, prefix });

  const outside = outsideBase([...writes.map((w) => w.path), ...deletions], prefix);
  if (outside.length) {
    // ALWAYS, not only on the first push. A path outside the four the base owns is either a bug in
    // the path arithmetic or a payload from somewhere it should not have come from, and in a shared
    // public repository the right answer to both is to stop.
    return { state: 'failed', reason: 'contained', detail: `refusing to touch ${outside.length} path(s) outside ${prefix || '<root>'}/{entries,index.json,log,builds/<pin>.json}:${outside.slice(0, 5).join(', ')}` };
  }

  return {
    state: 'ready',
    plan: {
      parent: ref.sha,
      baseTree: commit.tree,
      truncated: tree.truncated,
      message: commitMessage({ session, ...counts, logs: logs.length }),
      writes,
      deletions,
      converted: applied.converted,
      problems: applied.problems,
      swept,
      attempt,
    },
  };
}

/** blobs → tree → commit → ref. The last step is the compare-and-swap that makes it atomic. */
async function land({ api, plan }) {
  // Nothing to write is possible since `published()` drops lines (VCST-6091): a queue holding only
  // a work-less `session` line publishes nothing, and an empty commit would say otherwise.
  if (!plan.writes.length && !plan.deletions.length) return { ok: true, sha: null, empty: true };
  const blobs = [];
  for (const w of plan.writes) {
    const b = await api.createBlob(w.text);
    if (!b.ok) return b;
    blobs.push({ path: w.path, sha: b.sha });
  }
  const tree = await api.createTree({
    baseTree: plan.baseTree,
    entries: [...blobs, ...plan.deletions.map((path) => ({ path, sha: null }))],
  });
  if (!tree.ok) return tree;
  const commit = await api.createCommit({ message: plan.message, tree: tree.sha, parents: [plan.parent] });
  if (!commit.ok) return commit;
  const ref = await api.updateRef({ sha: commit.sha });
  if (!ref.ok) return ref;
  return { ok: true, sha: commit.sha };
}
