#!/usr/bin/env node
/**
 * kb-flush — publish the knowledge base queue WHEN THE AGENT FINISHES, not when a clock says so.
 *
 * THE SIGNAL THE SERVER CANNOT SEE. The MCP server is a child process speaking JSON-RPC: it sees
 * requests and nothing around them. "The agent finished its task" does not exist inside it — the
 * same boundary that made `parent_tool_use_id` unavailable in PLAN §7. So the server's own rules
 * are both approximations: `OWN_FLUSH_AFTER_MS` needs a LATER request to fire, and the 60s timer
 * publishes on a clock rather than on the event anybody cares about.
 *
 * `Stop` IS that event, and we found it by accident: `kb-harvest.mjs` wrote a row per turn, which
 * looked like a bug in the harvester and was in fact the harness telling us that `Stop` fires at the
 * end of every assistant turn. That is as close to "the agent finished" as this system can observe.
 *
 * PRIMARY AND BACKSTOP, not either/or. A hook can be absent — unregistered, a CLI-only session, a
 * machine whose settings nobody merged — so the server's timer stays exactly where it is. Together:
 * normally published the moment the work ends, and in the worst case within a minute.
 *
 * TWO THINGS IT MUST NOT DO, and both are the reason it is shaped like this:
 *
 * 1. IT MUST NOT DELAY THE TURN. A push is a network commit — one to two seconds. A hook the
 *    harness waits for would add that to the end of every single answer. So this does one cheap
 *    filesystem check and, if there is anything to send, spawns a DETACHED push that outlives it
 *    and exits immediately. The hook itself is tens of milliseconds.
 * 2. IT MUST NOT WRITE TO STDOUT. A Stop hook's stdout is a control channel; stray text there can
 *    change what the session does. Everything here is silent, and it exits 0 whatever happens — a
 *    flush that can fail a session is worse than a flush that is late. The ONE exception is a
 *    `{"systemMessage": …}` object (VCST-6378): once per refused token, and once per session for any
 *    other reason a queued WRITE cannot be published -- no token, a rate hold, a recent failed push
 *    (`publishBlock`, kb-capture-contract.md §Not written). It is shown to the person, marked ⚠, and
 *    changes nothing about the turn. At most one object per run: a second would not parse.
 */
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REACH_IDLE_MS, advanceReach, idleReaches, markTried, ownReachDue } from '../../scripts/kb/core/reach.mjs';
import {
  accessWhy, claimBlockNotice, claimDeniedNotice, pendingWrites, rateHold, linesWouldGo, logsImmediate, QUEUE_IDLE_MS, hasSessionId, hookEnv, isSynthetic, kbDisabled, pushConfirmRequired, queueDir, runOf, sessionId,
} from '../../scripts/kb/core/queue.mjs';
import { pushRunning } from '../../scripts/kb/core/push-lock.mjs';
import { cachedWho } from '../../scripts/kb/core/who.mjs';
import { writeToken } from '../../scripts/kb/core/token.mjs';
import { publishBlock, pushDenial, pushTaskEnv, viaSecrets } from '../../scripts/kb/core/via-secrets.mjs';
import { ACCESS_CODES } from '../../scripts/kb/core/github-api.mjs';

function queueHasWork(dir) {
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      if (statSync(join(dir, name)).size > 0) return true;
    }
  } catch { /* no queue directory yet — nothing has ever been asked */ }
  return false;
}

/**
 * Would a push go now (VCST-6378)? The same rule the push applies (`queue.mjs` `linesWouldGo`), over
 * what the push would TAKE: this session's queue file, another session's only once it has sat idle for
 * QUEUE_IDLE_MS, and idle sessions' counter states by the day they last worked. Otherwise a turn that
 * only asked starts a process that answers `deferred`.
 */
function pushWouldGo(dir, env, session, staleStates) {
  if (logsImmediate(env)) return true; // everything goes, the session's own counters included
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (staleStates.some((s) => String(s.lastAt ?? '').slice(0, 10) < today || logsImmediate(env))) return true;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(dir, name);
      if (name !== `${session}.jsonl` && now - statSync(path).mtimeMs < QUEUE_IDLE_MS) continue;
      const lines = [];
      for (const raw of readFileSync(path, 'utf8').split('\n')) {
        if (!raw.trim()) continue;
        // A torn line is skipped, as the push's own reader skips it: counting it would spawn a push on
        // every turn that only answers `deferred` (review round 1).
        try { lines.push(JSON.parse(raw)); } catch { /* torn */ }
      }
      if (linesWouldGo(lines, { env, now })) return true;
    }
  } catch { /* no queue directory: nothing to send */ }
  return false;
}

function main() {
  // THE PAYLOAD IS NOW READ, not discarded. It carries `session_id` and `transcript_path`, and
  // those two are the only way this system can learn how much work a session did — the base sees
  // only what was asked of it, so without them a session that never asked is indistinguishable from
  // a session that never ran, and the ratio everybody actually wants has no denominator.
  // It is still read unconditionally and still never re-emitted: an unread stdin can leave the
  // harness with a broken pipe, and a malformed payload must not cost the turn.
  let payload = null;
  try { payload = JSON.parse(readFileSync(0, 'utf8')); } catch { /* no stdin, or not JSON — fine */ }

  // THE OFF SWITCH, after stdin is drained and before anything is counted or spawned: a machine that
  // opted out contributes neither a push nor a `session` line (`queue.mjs` `kbDisabled`).
  if (kbDisabled(process.env)) return;

  // THE SAME DIRECTORY EVERY OTHER kb PROCESS USES, from the one function that names it (VCST-6378 moved
  // it out of the temp directory). A copy of the rule here is how the two would drift.
  const dir = queueDir(process.env);

  // A TOKEN THAT CANNOT WRITE IS SAID ONCE, to the person (VCST-6378) -- a `systemMessage`, which is shown
  // and changes nothing about the turn, unlike a block. `claimDeniedNotice` marks it told before it is
  // printed, so a crash costs the notice, never a repeat.
  // Only while the denial holds for the token this machine pushes with (round 2): a switched token is not
  // told it cannot write.
  const notice = pushDenial(process.env) ? claimDeniedNotice(process.env) : null;
  if (notice) process.stdout.write(JSON.stringify({ systemMessage: `⚠ ${accessWhy(notice.code, process.env)}` }));

  // THE IDENTITY COMES FROM `sessionId()`, NOT FROM THE PAYLOAD, and the difference is not cosmetic:
  // they are two different identifiers. The hook payload's `session_id` is the TRANSCRIPT's id
  // (`52b778cc-…`), while every queue file, every log line and therefore every ask this report joins
  // against is keyed on the short key `sessionId()` derives from `CLAUDE_CODE_HOST_SESSION_ID`
  // (`f3d05dd3…`, 8 characters of the part that VARIES — see `queue.mjs`). Measured here before
  // this shipped: keying reach on the payload produces `52b778cc` against asks filed under the
  // queue key, so the join matches NOTHING — every session reports as unaccounted and the panel
  // silently says "not measured" forever. `transcript_path` is taken from the payload, and so is
  // `session_id` — but ONLY where no session variable is set (the CLI and IDE hooks, VCST-6091),
  // under the name the session's own processes carry it, so it derives the SAME key (`hookEnv`).
  const env = hookEnv(process.env, payload);
  const session = sessionId(env);
  // NO SESSION ID ANYWHERE — neither in the env nor in the payload — means the key above is a fresh
  // process key, a new one every turn. Counting under it recounts the transcript as a new session per
  // turn, the exact inflation VCST-6091 removed; so this hook then counts nothing and sends nothing of
  // its own (review 4). The queue it finds is still flushed below.
  const keyed = hasSessionId(env);

  // ANY OTHER REASON A WRITE CANNOT LEAVE THIS MACHINE, said once per session (kb-capture-contract.md
  // §Not written): without it a session with no token queued every capture, reported "queued", and
  // nobody learned the base never received them. Only with writes waiting -- reading needs no token.
  // Only for a KEYED session: an unkeyed one gets a fresh key every turn, so "once per session" would be
  // every turn. The cheap check first; the queue is read only when something blocks.
  if (!notice && keyed) {
    try {
      const block = publishBlock(env);
      if (block && !ACCESS_CODES.has(block.code) && pendingWrites(env) > 0 && claimBlockNotice(env, session, block.code)) {
        process.stdout.write(JSON.stringify({ systemMessage: `⚠ ${block.why}` }));
      }
    } catch { /* a notice must never cost the turn */ }
  }

  // Counting is cheap and unconditional: cursor-based, so each turn reads only the bytes appended
  // since the last one, and it stores integers — never a name, an argument or a result. `reach.mjs`
  // carries what is read and what deliberately is not.
  let advanced;
  if (keyed && payload?.transcript_path) {
    try {
      // WHO RAN THIS SESSION is stamped here, on the state, and not by whoever later publishes
      // it: a reach line is swept and pushed by a DIFFERENT session, possibly a different person
      // on a different machine, so the publisher's handle would name the wrong one (`who.mjs`).
      // `cachedWho` is filesystem-only and cannot reach the network — this hook runs at the end of
      // every assistant turn and its whole budget is tens of milliseconds.
      advanced = advanceReach({ dir, session, transcriptPath: payload.transcript_path, who: cachedWho({ dir }), run: runOf(), synthetic: isSynthetic() }) ?? undefined;
    } catch { /* accounting must never cost a turn */ }
  }

  // A SESSION THAT NEVER ASKED STILL HAS TO REACH THE BASE, which is exactly the case the old
  // early return dropped: no queue work meant no push, so the sessions worth knowing about were the
  // ones that could never report themselves. A finished session's counters are queue work now.
  const staleStates = idleReaches(dir, { session, idleMs: REACH_IDLE_MS });
  const stale = staleStates.length > 0;
  // AND THIS SESSION'S OWN COUNTERS, when it has nothing else to send (VCST-6091): at once the first
  // time, then at most every `OWN_REACH_EVERY_MS`. Without it a session that never asked reached the
  // base only when a later session on this machine happened to sweep it — days later, or never.
  // ONLY WITH A TOKEN: without one the push queues nothing and marks nothing sent, so `ownReachDue`
  // would stay true and every turn would start a detached push that does nothing (VCST-6091 review).
  // The state is the copy `advanceReach` just wrote, so it is not read back from disk.
  //
  // THE ATTEMPT PACES THE CADENCE, not the push's success, and it is marked the moment the cadence is
  // due — before the token is looked for. A push that stops early (a refused base, a held queue) marks
  // nothing sent, and without this every turn would start another (review 3); an operator with no
  // token would read the env files on every turn to find the same nothing (review 4). Marked here,
  // both are asked once per `OWN_REACH_EVERY_MS`.
  const due = keyed && ownReachDue(dir, session, { state: advanced });
  if (due) markTried(dir, session);
  // VIA vc-secrets: the hook holds no token, but a declared `kb-push` task launches the push with one
  // (plugins/vc-secrets/README.md §Tasks). The token in the environment, if any, still goes first.
  // A launcher that refuses (untrusted, secret not set) pushes nothing and keeps the queue, which is
  // what no token did before; the refusal is in push.log, and the attempt is paced like any other.
  const via = viaSecrets('tasks', 'kb-push', env);
  const mine = due && (Boolean(writeToken(env).token) || Boolean(via));
  if (!queueHasWork(dir) && !stale && !mine) return;
  // Only log lines from today, or counters alone: they wait for a change or for tomorrow (VCST-6378).
  if (!pushWouldGo(dir, env, session, staleStates)) return;
  // NO TOKEN ANYWHERE: the push would keep the queue and exit; `publishBlock` above already told the operator.
  if (!writeToken(env).token && !via) return;
  // A PUSH IS ALREADY SENDING this queue: a second one could only wait for it.
  if (pushRunning(env) !== null) return;
  // KB_PUSH_CONFIRM=1: a detached child has nobody to ask, so it would only hold. Not spawned.
  if (pushConfirmRequired(process.env)) return;
  // THIS TOKEN WAS REFUSED and the refusal still holds (VCST-6378): the push would only say so again,
  // so no process is started. A changed token, or the re-check interval passing, lets the next one go.
  if (pushDenial(env)) return;
  // OUT OF REQUESTS until GitHub's retry time (VCST-6378): the push would only be held, so none starts.
  if (rateHold(env)) return;

  // `$CLAUDE_PROJECT_DIR` is set for hooks; resolving from this file is the fallback that survives
  // being invoked from somewhere else.
  const root = process.env.CLAUDE_PROJECT_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', '..');

  // THE CHILD'S OUTPUT GOES TO A FILE, not to nowhere (PR #313 review). `stdio: 'ignore'` made a
  // persistent failure — a token without push rights, 403 on every turn — invisible to everybody.
  // Append-only beside the queue, rotated once at 256 KB so it can never grow without bound; the
  // outcome itself is also recorded by the push (`last-push.json`) and shown by `kb stat`.
  let out = 'ignore';
  try {
    mkdirSync(dir, { recursive: true });
    const logFile = join(dir, 'push.log');
    try { if (statSync(logFile).size > 256 * 1024) renameSync(logFile, `${logFile}.1`); } catch { /* no log yet */ }
    out = openSync(logFile, 'a');
  } catch { /* an unwritable log must not cost the push */ }

  // The `kb-push` task is declared as `node scripts/kb/kb.mjs push`; `--auto` travels in the environment
  // (core/via-secrets.mjs `pushTaskEnv`). The launcher adds the token; the child inherits `env`, session key included.
  const argv = via ? [via.shim, 'task', 'kb-push'] : [join(root, 'scripts', 'kb', 'kb.mjs'), 'push', '--auto'];
  const child = spawn(process.execPath, argv, {
    cwd: root,
    detached: true,
    stdio: ['ignore', out, out],
    // The push publishes under THIS session's key, so it gets the same environment the key came from.
    env: via ? pushTaskEnv(env, { auto: true }) : env,
  });
  child.unref();
  if (typeof out === 'number') closeSync(out);
}

try { main(); } catch { /* a flush must never fail a session */ }
process.exit(0);
