// The queue and the log -- one file, because in this design they are the same file (PLAN §7).
//
// Every verb appends exactly ONE JSONL line, and THE LINE RECORDS THE OUTCOME, INCLUDING THE
// FAILURES. Logging only successes would systematically under-report exactly the events the report
// exists to surface: a miss is the highest-value line in the file, and a capture refused as a
// duplicate is a ranking miss that did NOT become a duplicate -- neither is a success and both are
// the point.
//
// The queued MUTATIONS (capture / confirm / dispute) live in the same file as the log lines,
// because a session's changes and its account of them are one record and splitting them lets one
// ship without the other. The pusher reads the file, takes the mutation lines, and writes the
// whole file into the base as that session's log.
//
// WHAT A LINE NEVER CARRIES: entry bodies. Ids and subjects only. That keeps volume at the
// measured ~164 B/line and keeps claim prose out of a second place where it could drift.
//
// AND THE BASE IS PUBLIC, so everything here is public. The `question` field is stored VERBATIM --
// a hashed or redacted question makes the miss panel worthless, and the miss panel is the point of
// the whole exercise. What makes that acceptable is the pre-push secret gate (vendor/agent-log/),
// run over this file BEFORE the push, plus the fact that these questions are about a public
// product. Extending the base to client deployments must re-decide it first (PLAN §7, §11).

import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { HOLD_WHY, heldPath, holdLine, sensitiveTerm, withoutSensitiveProse } from './hold.mjs';
import { cachedWho } from './who.mjs';
import { ACCESS_CODES, RATE_HOLD_MAX_MS } from './github-api.mjs';

/** Operations that are logged. `stat` is deliberately absent: an operator looking at the tool is
 *  not an agent using the base, and logging it would put noise in the panel that matters. */
export const LOGGED = Object.freeze([
  'ask', 'show', 'capture', 'capture-refused', 'confirm', 'dispute', 'flush', 'reindex', 'redacted',
  // `capture-invalid` is a capture the base turned away AT THE DOOR — a missing field, an unusable
  // anchor, no scope — as opposed to `capture-refused`, a well-formed capture deduplicated against
  // an entry the base already holds. Unlogged until 2026-09-23 (PLAN §23.11); see `refuseAtDoor`.
  'capture-invalid',
  // `confirm-invalid` / `dispute-invalid`: evidence refused because this session never opened the
  // entry (VCST-6191). Id and a reason code only, never prose.
  'confirm-invalid', 'dispute-invalid',
  // `capture-held` (VCST-6378): a capture held because an active entry at its coordinate reads like it;
  // nothing landed, and it is not a duplicate refusal either, so it has its own kind.
  'capture-held',
  // `session` is the DENOMINATOR, and it is the one kind written about a session that may never
  // have touched the base at all. Every other line here is evidence that the base was used, so a
  // log made only of them can count uses and can never count opportunities: a session that ran for
  // an hour and asked nothing looked exactly like no session (`report-analyse.mjs` counted
  // `sessions` as the distinct sessions APPEARING IN THE LOG). One line per session, carrying
  // integers and an id — see `reach.mjs` for what is read to produce it, and what is not.
  'session',
  // `restart` names a COUNTER DISCONTINUITY in the reach state -- the transcript was replaced, the
  // state was dropped after publication, or it was absent for no known reason (PLAN §23.6). Written
  // by the Stop hook through `reach.mjs`, never by a verb.
  'restart',
]);

/** Lines the pusher must apply to the base, as opposed to lines that only describe what happened. */
export const MUTATIONS = Object.freeze(['capture', 'confirm', 'dispute']);

/**
 * Is this run a BENCHMARK, a demo or an acceptance test rather than an agent doing work?
 *
 * PLAN §14.2, measured on this base's first 12 log files: six questions appear five times each --
 * 30 of the 39 asks are one latency benchmark, pushed through the same path as real traffic. So
 * the demand log's top six rows were a stopwatch, and §14.1's own denominator was 39 where real
 * demand was 9.
 *
 * MARKED, NOT DROPPED, and the distinction is the whole design. A benchmark must still exercise
 * the real queue, the real push and the real flush -- that is what makes it representative, and a
 * benchmark that writes nowhere measures a path nobody uses. What it must not do is enter the
 * DEMAND panels. So the line is written exactly as any other and carries one extra field; the
 * report filters on it and SAYS how many it filtered, so the number is auditable rather than
 * invisible. A dropped line cannot be checked by anybody; a marked one can.
 *
 * It is an env var and not a flag because it has to reach the MCP server, which nobody passes
 * arguments to: `KB_SYNTHETIC=1` on the harness that spawns the run covers both doors at once.
 */
export const isSynthetic = (env = process.env) => /^(1|true|yes|on)$/i.test(String(env.KB_SYNTHETIC ?? '').trim());

/** An env switch set to an OFF spelling (`0`, `false`, `no`, `off`). Unset means on. */
export const isOff = (value) => /^(0|false|no|off)$/i.test(String(value ?? '').trim());

/**
 * THE OFF SWITCH (PR #313 review). `KB_ENABLED=0` — set durably in `.claude/settings.local.json`
 * `env`, which reaches hooks and MCP servers as well as the session — takes this machine out of the
 * base's WRITE side entirely: nothing is queued, nothing is pushed or swept, the `Stop` hook does
 * nothing, and `kb-register` removes the `kb` server from `.mcp.json` instead of adding it.
 * Reading stays possible through the CLI, because reading a public repo sends nothing.
 *
 * Default ON (opt-out), and only an explicit falsy literal turns it off: an unset or mistyped value
 * leaves the team default in place rather than silently opting somebody out.
 */
export const kbDisabled = (env = process.env) => isOff(env.KB_ENABLED);
/** `KB_REMIND=0`: only the end-of-turn reminder (`.claude/hooks/kb-remind.mjs`) is off. */
export const remindDisabled = (env = process.env) => isOff(env.KB_REMIND);

/**
 * THE OPERATOR'S YES, opt-in (PR #313 review). `KB_PUSH_CONFIRM=1` holds every push that has no
 * one to ask — the `Stop` hook, the sweep, the server's timer and shutdown — and leaves the queue
 * as it is. Only `npm run kb -- push` in a terminal publishes, after showing the plan and getting a
 * `y`. Off by default: the team default is autonomous publication behind the secret-and-host gate
 * and the pinned write target; this is for whoever wants to read every commit first.
 */
export const pushConfirmRequired = (env = process.env) => /^(1|true|yes|on)$/i.test(String(env.KB_PUSH_CONFIRM ?? '').trim());

export const HELD_WHY = 'KB_PUSH_CONFIRM=1 — held for the operator; run `npm run kb -- push` in a terminal to review and send.';

/** What every refused write says, so the CLI, the MCP text and the push all name the same switch. */
export const DISABLED_WHY = 'KB_ENABLED=0 on this machine — nothing is queued or published. Unset it to take part again.';

/**
 * WHAT RUN THIS WAS -- an opaque operator-set handle that JOINS this log to something outside it.
 *
 * Reading the published base as an outsider on 2026-09-21, nothing said what the work was about.
 * That the 07:22-08:15 window concerned a configurable-product order was inferred from the question
 * TEXTS and from nothing else. That works at nine asks and it does not work at five hundred, and
 * PLAN §15's check wave already wants to scope to a wave of sessions and has to approximate it with
 * a date range.
 *
 * NEVER PARSED, and that is the whole of its contract. `VCST-1234`, `PR#313`, a branch name, a URL
 * -- whatever the operator wants. This tool does not validate its shape, does not recognise a
 * ticket and does not normalise a case. The moment it interprets the value it has an opinion about
 * what a run is, and the field's entire value is that it has none: it is a pointer, and only the
 * thing it points AT knows what it means. Trimmed, because whitespace is an operator who meant to
 * say nothing and `run: ""` would read as a run whose name is empty.
 *
 * BOUNDED, THOUGH -- and the earlier "does not truncate it" was wrong to promise otherwise. This
 * lands in a PUBLIC, APPEND-ONLY log where a line cannot be edited or withdrawn, and it is read
 * straight out of the environment, so nothing between the shell and the file has an opinion about
 * its size. An unbounded field on that path is not a pointer, it is an aperture: `KB_RUN` set from
 * a pasted command, a CI job's whole context block or an accidentally-expanded variable publishes
 * whatever it held, once, forever. §7's rule is ids and subjects only, never prose, and a length
 * bound is the only half of that a machine can enforce.
 *
 * A BOUND, NOT A VALIDATOR, which is why it is generous. `RUN_MAX` is set well clear of every shape
 * this field is FOR -- a ticket key, a PR ref, a branch name, a GitHub URL -- so a real handle is
 * never touched and the cap is only ever felt by a value that was not a handle. Truncated rather
 * than dropped, for `label()`'s reason in `verbs.mjs`: the operator did name a run, the only defect
 * is length, and the cut is deterministic, so every line of one session still carries the same
 * string and still joins.
 *
 * AN ENV VAR AND NOT AN ARGUMENT, for the reason `KB_SYNTHETIC` is one: it has to reach the MCP
 * server, which nobody passes arguments to. `KB_RUN=VCST-1234` on the shell or the harness that
 * spawns the session covers both doors at once, and covers every line -- including the `flush` and
 * `session` lines no agent ever calls a verb for.
 *
 * IT IS THE OPERATOR'S FIELD AND `topic` IS THE AGENT'S, and conflating the two is what makes this
 * area feel slippery. A run handle is a POINTER to a ticket or a branch; a topic is a DESCRIPTION
 * of the work. One is set once for a whole session by the person who knows the ticket number, the
 * other changes when the work changes and is written by the participant that holds the meaning.
 * See `topicOf()` in `verbs.mjs` for the other half.
 */
export const RUN_MAX = 120;
export const runOf = (env = process.env) => String(env.KB_RUN ?? '').trim().slice(0, RUN_MAX).trim();

/**
 * How many characters of the host id the short key keeps.
 *
 * Eight, unchanged -- what changed is WHICH eight. Exported because the test asserts the width and
 * a transcribed `8` there would be a constant with a source of truth one file away.
 */
export const KEY_LEN = 8;

/**
 * A leading `<word>_` on a host session id is a MARKER, not identity.
 *
 * THE DEFECT THIS EXISTS TO CLOSE, measured on the published base. `sessionId()` used to slice the
 * host id to `KEY_LEN` characters flat:
 *
 *     CLAUDE_CODE_HOST_SESSION_ID = local_f3d05dd3-25c1-434b-a7ca-4a3d55032484
 *     sessionId()                 = local_f3
 *
 * Six of those eight are the constant `local_`, so a session was identified by TWO HEX CHARACTERS
 * -- 256 values, for every person, every day, forever. Counted 2026-09-21 over
 * `VirtoCommerce/vc-knowledge`: 53 log files, 18 distinct ids, 16 of them of the `local_XX` shape,
 * which by the birthday bound puts the chance that two different sessions already share one at
 * 0.38. AND A COLLISION IS UNDETECTABLE AFTER THE FACT, because only the truncated id is ever
 * stored -- "has this already happened?" is not a question the base can answer. It had bitten once
 * already: `cas-probe.mjs` gave four concurrent processes `cas113496<i>` and all four collapsed to
 * `cas11349` (PLAN 20.6).
 *
 * Matched generically and never as the literal `local_` (`.claude/rules/test-data.md` GOLDEN RULE):
 * the marker is whatever the host puts in front of the underscore, and hard-coding today's value
 * would go stale silently the day it changes -- manufacturing a confident wrong key rather than an
 * error.
 */
const MARKER = /^[A-Za-z]+_/;

/**
 * The key becomes a PUBLIC PATH (`log/<YYYYMMDD>-<key>.jsonl`), so it has to be one. (Between STEP
 * 3c and 2026-09-23 it was a directory name too; the rule below was written for that and still
 * holds for the flat name.)
 *
 * The same lesson `publicLocator()` cost us (PLAN 7.1a): ask what a field can CARRY, not only what
 * the scanner can find. A host id is machine-generated and safe today; a key with a separator in it
 * would silently nest the queue file one directory down and write a log path nobody can parse back.
 * An unsafe key is not repaired into something plausible -- it falls through to the honest
 * per-process id. `outsideBase()` is the second line of that defence and it now catches more, not
 * less: a `.` or `..` key is a rejected SEGMENT under the nested path where the flat one published
 * it as a merely strange file name.
 */
const FILENAME_SAFE = /^[A-Za-z0-9_-]+$/;

/**
 * Host session id -> the short key everything is partitioned by. Pure, so the derivation is what
 * the test pins.
 *
 * STILL A GENUINE PREFIX OF THE REAL ID, never a hash: the key stays recognisable next to the id it
 * came from and greppable against it. Same width, 4 billion values instead of 256.
 *
 * The marker is stripped only when what remains still carries a full key's worth of characters.
 * `local_ab` strips to `ab`, and answering with two characters is the defect again with extra
 * steps -- the raw id is no less distinguishing and is stable, so it wins.
 *
 * THE SAFETY CHECK RUNS ON THE WHOLE ID, BEFORE THE CUT, and the order is the entire point. Tested
 * after the slice, the check only ever saw the first `KEY_LEN` characters -- so an id whose unsafe
 * character sat past that boundary was CUT INTO SAFETY and published: `local_ab.cd` became
 * `local_ab`, a plausible-looking key that no id in the base is a prefix of, which is the exact
 * shape of wrongness this whole file is written against. Found 2026-09-22 by the independent review
 * (PLAN §22.3). Checking first makes the guard mean what it says: an id this tool cannot represent
 * is REFUSED, and `sessionId()` falls through to the honest per-process id.
 */
export function shortSession(hostId) {
  const id = String(hostId ?? '').trim();
  const stripped = id.replace(MARKER, '');
  const source = stripped.length >= KEY_LEN ? stripped : id;
  return FILENAME_SAFE.test(source) ? source.slice(0, KEY_LEN) : '';
}

/**
 * Where a session's id can come from, in order. The FIRST USABLE one wins, not merely the first set:
 * a blank or unsafe value falls through to the next name rather than straight to the process key.
 *
 * `CLAUDE_CODE_HOST_SESSION_ID` stays first so that every key already in the base keeps meaning what
 * it meant. But ONLY THE DESKTOP APP SETS IT (VCST-6091). The CLI and the IDE extensions set
 * `CLAUDE_CODE_SESSION_ID` instead, on every Bash child and every MCP server they spawn (read out of
 * the 2.1.284 binary on 2026-09-29). Before it was on this list, three of four operators fell through
 * to the process key on every call: one person's day came out as 316 "sessions", and two people's
 * sessions on two machines were filed under the same `p24300`.
 *
 * `CLAUDE_CODE_SESSION_ID` is the TRANSCRIPT id, which is also what a hook payload carries as
 * `session_id`. So a `Stop` hook with no env var can hand its payload's id in under this name, and
 * derive the same key the session's own CLI and MCP processes do (`kb-flush.mjs`).
 *
 * KNOWN LIMIT, NOT FIXED HERE: `/clear` or `/resume` in the CLI gives the session a new id. Bash
 * children and the hook see the new one; an MCP server keeps the id it was spawned with. So after a
 * `/clear`, MCP-door asks are filed under the previous key while the new transcript is counted under
 * the new one. That is one mis-filed join per clear, against the per-call split this replaces. The
 * repair is to re-key an MCP line at push time from its `toolUseId`, which `caller.mjs` already
 * locates in the transcripts; the env gives the MCP server no way to learn the new id itself.
 */
export const SESSION_ENV = Object.freeze(['CLAUDE_CODE_HOST_SESSION_ID', 'CLAUDE_SESSION_ID', 'CLAUDE_CODE_SESSION_ID']);

let processKeyMemo = null;

/**
 * The key of a process that belongs to no session: `p<pid>-<4 hex>`.
 *
 * THE RANDOM TAIL IS WHAT A PID LACKED. A pid is unique on one machine at one moment and nowhere
 * else, and a key is published: on 2026-09-28, `p24300` on one laptop and `p24300` on another were
 * the same file in the base. Memoised, so one process keeps one key for its whole life.
 */
export function processKey() {
  processKeyMemo ??= `p${process.pid}-${randomBytes(2).toString('hex')}`;
  return processKeyMemo;
}

/**
 * Session identity is free: the session id is inherited by child processes, so the tool knows its
 * own session without being told. The prior art's measured pain -- one missed prefix drops a
 * question row silently, 25 times out of 25 -- simply does not arise.
 *
 * The fallback is a per-process key, which is honest: it says "this run", which is the most a
 * process outside a Claude session can truthfully claim. It also catches the two ways a variable
 * can be present and useless -- blank, or unusable as a file name -- because a key that cannot be
 * a path is worth less than an admission that there was no session.
 */
export function sessionId(env = process.env) {
  for (const name of SESSION_ENV) {
    const key = shortSession(env[name]);
    if (key) return key;
  }
  return processKey();
}

/**
 * The environment a HOOK should key itself by: its own, plus the payload's `session_id` under
 * `CLAUDE_CODE_SESSION_ID` when no variable on `SESSION_ENV` is usable.
 *
 * A hook is a NEW PROCESS EVERY TURN. Keyed by its process, each turn's `Stop` found no reach state,
 * recounted the whole transcript from byte 0 and was later published as a separate session: 125 of
 * one operator's 126 `session` lines on 2026-09-28 said `turns: 1`, over 13 real sessions, and their
 * tool calls summed to 74,808 against ~4,121 (VCST-6091). The payload id is the same transcript id
 * the session's CLI and MCP processes carry in `CLAUDE_CODE_SESSION_ID`, so the keys agree. An env
 * var that IS usable is never overridden: in the desktop app it is the host id, and the payload's id
 * is a different identifier there.
 */
export const hasSessionId = (env = process.env) => SESSION_ENV.some((name) => shortSession(env[name]));

export function hookEnv(env = process.env, payload = null) {
  if (SESSION_ENV.some((name) => shortSession(env[name]))) return env;
  const id = typeof payload?.session_id === 'string' ? payload.session_id : '';
  return shortSession(id) ? { ...env, CLAUDE_CODE_SESSION_ID: id } : env;
}

/**
 * Where the queue lives. Never the repo: these files are transient, they are swept by the push, and
 * a queue in the working tree would show up in `git status` and be committed by somebody tidying up.
 *
 * NOT THE TEMP DIRECTORY ANY MORE (VCST-6378). A queue that cannot be pushed -- no token, a token
 * without write access, a run of failures -- is the ONLY copy of what was observed, and a temp
 * directory is exactly what Storage Sense, a disk clean-up or a reboot on Linux empties. 296 pushes
 * failed for lack of write access between 2026-09-25 and 10-07, each of them leaving its lines in
 * `%TEMP%`. The per-user state directory survives all of that: `%LOCALAPPDATA%` on Windows,
 * `$XDG_STATE_HOME` or `~/.local/state` elsewhere. The old directory is drained into it on first use
 * (`migrateLegacyQueue`). `KB_QUEUE_DIR` still overrides both.
 */
export function queueDir(env = process.env) {
  if (env.KB_QUEUE_DIR) return env.KB_QUEUE_DIR;
  const state = env.LOCALAPPDATA || env.XDG_STATE_HOME || (env.HOME ? join(env.HOME, '.local', 'state') : null);
  if (!state) return legacyQueueDir();
  const dir = join(state, 'claude-kb', 'queue');
  migrateLegacyQueue(dir);
  return dir;
}

/**
 * WOULD A PUSH GO NOW (VCST-6378) -- the ONE rule the push, the own flush, the server's timer, the
 * Stop hook and `kb stat` all apply, so none of them starts work the push would only defer, and none
 * of them warns about a queue that is waiting by design. Log lines and counters travel only with a
 * change to the base (capture / confirm / dispute) or once a line is from an earlier day (UTC); a
 * `session` line counts by its `lastAt`, the day it describes; a line with no date goes. In CI or with
 * KB_LOG_DAILY=0 everything goes at once, as before.
 */
// Where the queue does not outlive the session, nothing waits: CI, Codespaces, a devcontainer, a Claude
// cloud session -- and anywhere KB_LOG_DAILY=0 says so. Best effort by environment; the variable is the
// reliable switch for anything else ephemeral.
export const logsImmediate = (env = process.env) => Boolean(env.CI || env.CODESPACES || env.REMOTE_CONTAINERS || env.CLAUDE_CODE_REMOTE)
  || String(env.KB_LOG_DAILY ?? '').trim() === '0';
const dayOfLine = (l) => String((l?.kind === 'session' && l.lastAt) || l?.at || '').slice(0, 10);
export function linesWouldGo(lines, { env = process.env, now = Date.now() } = {}) {
  const list = Array.isArray(lines) ? lines : [];
  // Immediate first (review round 1): a push carrying only the session's own counters -- virtual, not
  // a queue line -- must go in CI too, or they die with the container.
  if (logsImmediate(env)) return true;
  if (!list.length) return false;
  const today = new Date(now).toISOString().slice(0, 10);
  return list.some((l) => MUTATIONS.includes(l?.kind) || dayOfLine(l) < today);
}

/** How long another session's queue file must sit untouched before a push takes it. */
export const QUEUE_IDLE_MS = 30 * 60 * 1000;

/** Where every client before VCST-6378 kept the queue. */
export const legacyQueueDir = () => join(tmpdir(), 'claude-kb-queue');

const migrated = new Set();
/** Line files: appended to, never rewritten, so two halves of one file are merged by concatenation. */
const LINE_FILE = /\.(?:jsonl|ndjson)$/;
/**
 * The state files a queue directory holds, by name -- the only other files the drain moves. Anything
 * else stays: a `*.released` file is a running old client's queue mid-flush, and moving it between its
 * rename and its read would strand its lines under a name nobody reads (review of ai-tools#460).
 */
const STATE_FILE = /^(?:last-push\.json|\.last-flush|\.identity\.json|loop\.pruned|[\w-]+\.(?:reach\.json|reach\.sent|reach\.tried|meta\.json))$/;

/**
 * Drain the pre-VCST-6378 queue directory into `dir`, once per process. Synchronous and silent: it
 * runs inside `queueDir`, which every verb, hook and push calls, and must cost nothing when there is
 * nothing to move.
 *
 * WHY IT RUNS EVERY PROCESS AND NOT ONCE PER MACHINE. After a `git pull` the MCP server keeps running
 * the OLD code until it restarts, and keeps appending to the old directory. So each new process
 * drains whatever has arrived there since: a line file is first RENAMED aside (atomic, so an append
 * racing it lands in a fresh file that the next drain takes), then appended to its namesake here and
 * deleted. Any other file (`last-push.json`, identity and reach state) moves only when `dir` has no
 * copy; the copy here is the newer one. A file that cannot be moved now (locked, permissions) stays
 * where it is and is tried again by the next process.
 */
export function migrateLegacyQueue(dir, legacy = legacyQueueDir()) {
  if (migrated.has(dir) || dir === legacy) return;
  migrated.add(dir);
  let names;
  try { names = readdirSync(legacy); } catch { return; } // no old directory: the common case
  if (!names.length) return;
  try { mkdirSync(dir, { recursive: true }); } catch { return; }
  // ONLY WHAT NOBODY IS USING (review round 4). After a `git pull` the hooks run new code at once while
  // the MCP server keeps the old code -- and the old directory -- until it restarts. Draining that
  // server's live journal, queue and sidecar broke its confirm gate ("was not opened in this session")
  // and its ask handles on every turn. So a SESSION's files move only when all of them have sat for
  // QUEUE_IDLE_MS (the rule the push applies to another session's queue), and a shared file only when
  // it has sat that long itself. A live old server's files wait until it restarts and goes quiet.
  const now = Date.now();
  // `mtime`: every write moves it, and nothing else does (a rename or a chmod moves `ctime`).
  const age = (n) => { try { return now - statSync(join(legacy, n)).mtimeMs; } catch { return 0; } };
  const sessionOf = (n) => (/^[\w-]+\./.test(n) && !n.startsWith('.') && !/^(?:last-push|loop)\./.test(n) ? n.slice(0, n.indexOf('.')) : null);
  const freshSessions = new Set(names.filter((n) => sessionOf(n) && age(n) < QUEUE_IDLE_MS).map(sessionOf));
  for (const name of names) {
    const from = join(legacy, name);
    const owner = sessionOf(name);
    if (owner ? freshSessions.has(owner) : age(name) < QUEUE_IDLE_MS) continue;
    // A file left aside by a drain that died between rename and append is finished here.
    const original = name.replace(/\.\d+\.moving$/, '');
    const to = join(dir, original);
    try {
      const s = statSync(from);
      if (!s.isFile()) continue;
      // Another drain may be appending its own aside file right now: only a stale one is ours to finish.
      // `ctime`, because a rename keeps the mtime but moves the ctime.
      if (original !== name && Date.now() - Math.max(s.mtimeMs, s.ctimeMs) < 60_000) continue;
      if (LINE_FILE.test(original)) {
        const aside = original === name ? `${from}.${process.pid}.moving` : from;
        if (aside !== from) renameSync(from, aside);
        appendFileSync(to, readFileSync(aside));
        unlinkSync(aside);
      } else if (original === name && STATE_FILE.test(name)) {
        if (!existsSync(to)) renameSync(from, to);
        // The same session already has a NEW copy (it reconnected after the pull; round 5): the sidecar's
        // asks and transcripts are merged, so pre-restart `after` pointers still pair; any other state
        // file is superseded by the new one -- reach counters are re-read from the transcript -- and the
        // stale copy is removed rather than left in %TEMP% for ever.
        else if (name.endsWith('.meta.json')) {
          const a = JSON.parse(readFileSync(from, 'utf8'));
          const b = JSON.parse(readFileSync(to, 'utf8'));
          const asks = new Map([...metaAsks(a), ...metaAsks(b)].map((x) => [x.at, x]));
          const transcripts = [...new Set([...metaTranscripts(a), ...metaTranscripts(b)])];
          writeFileSync(to, JSON.stringify({ ...a, ...b, asks: [...asks.values()].sort((x, y) => x.at.localeCompare(y.at)).slice(-ASK_MEMORY), transcripts: transcripts.slice(-TRANSCRIPT_MEMORY) }), 'utf8');
          unlinkSync(from);
        } else unlinkSync(from);
      }
    } catch { /* locked or vanished: the next process tries again */ }
  }
}

export function queuePath(env = process.env) {
  return join(queueDir(env), `${sessionId(env)}.jsonl`);
}

/**
 * Append one line. Never throws: a tool that fails an ASK because it could not write its own log
 * has traded the thing the user wanted for bookkeeping. A failed write is reported on the result
 * instead, so it is visible without being fatal.
 *
 * `who` OVERRIDES THE WRITER'S OWN IDENTITY, and exists for exactly one caller. Almost every line
 * is written by the session it is about, so "who wrote this" and "whose line is this" are the same
 * person and the default is right. The `session` line is not: it describes a session that has
 * ENDED and is published by whichever later session sweeps it (`push.mjs`), so stamping the writer
 * there would name the wrong person with complete confidence — the exact failure that ruled out
 * using the commit author in the first place (`who.mjs`). Passing `null` records no identity;
 * passing nothing means "use mine".
 *
 * `run` TAKES THE SAME ESCAPE HATCH AND FOR THE SAME ONE CALLER. No verb may set it -- it is the
 * operator's handle, read straight from the environment, so a verb can neither omit it nor invent
 * one. The `session` line is the same exception it is for `who`: it describes a session that has
 * ENDED and is published by whoever sweeps it, possibly under a different `KB_RUN` or none at all,
 * so the handle is stamped onto the reach state by that session's own hook (`reach.mjs`) and
 * passed back in here. A swept QUEUE file is not re-stamped either, for the plainer reason that
 * its lines already carry the run they were written under.
 */
export async function log(record, { env = process.env, who, run } = {}) {
  // Off means off: a line queued while disabled would be published the moment the switch is
  // unset, which is the opposite of what turning it off asked for.
  if (kbDisabled(env)) return { ok: false, disabled: true, path: queuePath(env), line: null, why: DISABLED_WHY };
  const line = withoutSensitiveProse(composeLine(record, { env, who, run }));
  // A write that reads like a security problem waits for the operator, outside every push (core/hold.mjs).
  const held = sensitiveTerm(line);
  const path = held ? heldPath(env) : queuePath(env);
  try {
    await mkdir(queueDir(env), { recursive: true });
    if (held) holdLine(line, held, env);
    else await appendFile(path, `${JSON.stringify(line)}\n`, 'utf8');
  } catch (err) {
    return { ok: false, path, line, why: `${err.code ?? 'EUNKNOWN'}: ${err.message}` };
  }
  await noteLine(env, line);
  await noteLoop(env, line);
  return { ok: true, path, line, ...(held ? { held: `"${held}" ${HOLD_WHY}` } : {}) };
}

/**
 * The line `log` would append, built and NOT written. `log` is its one writer; the other caller is
 * a dry-run push (VCST-6103), which must show the lines a real push would add without adding them.
 */
// A line's `at` is also an ambiguous ask's HANDLE: `kb_show` / `kb_none` name their ask by it. Two
// parallel `kb_ask` calls in one MCP process can log in the same millisecond, and then a pick pairs
// with the wrong ask -- so within a process `at` strictly increases (+1 ms on a tie).
let lastAt = 0;
function nextAt() {
  lastAt = Math.max(Date.now(), lastAt + 1);
  return new Date(lastAt).toISOString();
}

export function composeLine(record, { env = process.env, who, run } = {}) {
  // All three marks are stamped LAST and by the single writer, so no verb can forget one and no
  // verb can fake one: `synthetic` because an env var must cover every line a benchmark run
  // produces including its flush, `run` for the same reason one level up -- a run handle that only
  // rode on the verbs an agent happens to call would miss the `flush` and `session` lines, which
  // are exactly the ones an outsider reads first -- and `who` because an identity a verb could
  // choose to omit is an identity that will be omitted.
  const me = who === undefined ? cachedWho({ dir: queueDir(env), env }) : who;
  // The passed-in handle takes the SAME bound as the environment one. It arrives from the reach
  // state a hook wrote, which is this process's own file rather than an argument a caller chose --
  // but it originated as `KB_RUN` in some earlier session, and a bound that one of two doors skips
  // is a bound the log does not have.
  const handle = run === undefined ? runOf(env) : String(run ?? '').trim().slice(0, RUN_MAX).trim();
  return {
    at: nextAt(),
    ...record,
    ...(handle ? { run: handle } : {}),
    ...(me ? { who: me } : {}),
    ...(isSynthetic(env) ? { synthetic: true } : {}),
  };
}

// ── the session's sidecar: what must outlive a flush ──────────────────────────────────────────

/**
 * `<session>.meta.json`, beside the queue. NOT a `.jsonl`, so `queueFiles()` and the flush hook
 * step over it, and the flush — which deletes the queue file — never touches it.
 *
 * It exists for ONE field today, and that is the only reason it exists (PLAN §23.5). A capture's
 * `after` points at the ask it is about, and it used to be found by scanning the LOCAL QUEUE — which
 * the flush empties every five minutes. So a capture made more than a flush after its ask carried no
 * pointer: measured over the published log, 12 of 21 captures since the field existed, exactly the
 * ones in a session's second push. Since `af62443a` the `unhelpful` panel pairs ONLY via `after`,
 * so each of those was counted `unprompted` when it was nothing of the kind.
 *
 * It holds the session's ASKS, `at` and `q`, and not only the last `at` — because the last ask is
 * the wrong one to point at (PLAN §23.11). Run `cdb27d99` (2026-09-23) wrote three captures within
 * a minute of one answered ask, and all three pointed at it: one was about that ask, one answered an
 * orchestrator's MISS fifty minutes earlier, and one followed no ask at all. Choosing among asks
 * needs their words, and the words are gone from the queue once it is flushed. They never leave
 * this machine from here: the sidecar is local, and the same `q` is already on the ask's own line.
 */
export const metaPath = (env, session = sessionId(env)) => join(queueDir(env), `${session}.meta.json`);
/**
 * `<session>.reminded.ndjson` -- the asks `kb-remind` already raised, one `at` per line. ITS OWN FILE, and
 * APPEND-ONLY like the journal: two stops of one session finishing together (parallel sessions on one
 * key, or a stop racing its own continuation) each append their own lines, where a read-modify-write
 * would let the last rename erase the other's markers and raise an ask twice (PR #400 review).
 * `kb-remind` runs on the main thread's `Stop` only (VCST-6341): a `SubagentStop` block never reached
 * the subagent, so it must not mark anything there.
 */
export const remindedPath = (env, session = sessionId(env)) => join(queueDir(env), `${session}.reminded.ndjson`);
/**
 * `<session>.owners.ndjson` -- which subagent transcript holds an open ask, `{ at, path }` per line,
 * written by `kb-remind` the first time it finds one. Later stops look at that one file's tail instead
 * of re-reading every subagent transcript in full (PR #400 review). Append-only, local.
 */
export const ownersPath = (env, session = sessionId(env)) => join(queueDir(env), `${session}.owners.ndjson`);

/**
 * `<session>.loop.ndjson` -- THE LOOP JOURNAL (VCST-6156): one short line per ask, per `show` /
 * `none`, and per write that reached the queue, for `kb-remind` to read at `Stop`. APPEND-ONLY, and
 * that is the whole design: `meta.json` is rewritten whole by every kb process of the session (the MCP
 * server, the CLI, background subagents), so two of them interleaving lose one update -- and a lost
 * write would turn into a false reminder, a lost ask into a missed one. A small `appendFile` cannot
 * erase another process's line. Not a `.jsonl`, so the queue, the push and `kb-flush` never take it
 * for queue work. Local only: an ask's question and entry ids, never a subject or claim.
 *
 * IDS, SINCE VCST-6191: an ask records the entries it showed (`shown`, an `ambiguous` list) and the
 * bodies it printed (`opened`), a `show` the entry it opened (`id`). `kb confirm` / `kb dispute` read
 * them to refuse an entry this session never opened (`loop.mjs` `openedIds`): on 2026-10-06 agents
 * confirmed entries they had seen only as a list excerpt (VCST-6191). The queue alone cannot answer
 * that -- it is flushed at every `Stop` -- so the gate reads both.
 *
 * A WRITE is a line that queued something -- a `capture` / `confirm` / `dispute` carrying its
 * `payload` -- or a dedup refusal (the base already holds the fact). A confirm the base could not be
 * read for carries a `state` and no payload, and closes nothing (PR #400 review).
 */
export const loopPath = (env, session = sessionId(env)) => join(queueDir(env), `${session}.loop.ndjson`);
const WROTE = new Set(['capture', 'confirm', 'dispute']);
/**
 * A write that QUEUED something: a capture / confirm / dispute with no `state` (a failure carries one),
 * and for a capture its minted id. Read the same way on a queue line (which also carries `payload`) and
 * on a published log line (which does not) -- the one rule `loopRecord` and `report-analyse.mjs`
 * `lists()` share, so hook and report cannot disagree about what was written (PR #407 review).
 */
export const queuedWrite = (line) => WROTE.has(line?.kind) && !line.state && (line.kind !== 'capture' || Boolean(line.id));
export function loopRecord(line) {
  const at = String(line.at ?? '');
  if (!at) return null;
  // `call` (the MCP tool-use id) says WHOSE ask it was: `kb-remind` finds it in the main transcript or
  // in one subagent's, so each agent is reminded of its own misses only (PR #400 review).
  if (line.kind === 'ask') {
    // `queued`: the base said nothing, but THIS session already captured the fact and it is waiting
    // in the queue. Such an ask is answered -- reminding it would make the agent capture it twice
    // (PR #400 review).
    return {
      at, kind: 'ask', q: String(line.q ?? ''), ...(line.state ? { state: String(line.state) } : {}), ...(line.call ? { call: String(line.call) } : {}),
      ...(Array.isArray(line.queued) && line.queued.length ? { queued: true } : {}),
      ...(Array.isArray(line.shown) && line.shown.length ? { shown: line.shown.map(String) } : {}),
      ...(Array.isArray(line.opened) && line.opened.length ? { opened: line.opened.map(String) } : {}),
      // The topic and the asking agent (VCST-6378): a later confirm / capture on the same topic closes the list.
      ...(line.topic ? { topic: String(line.topic) } : {}),
      ...(line.agent ? { agent: String(line.agent) } : {}),
      // The hash of each body this ask printed (VCST-6221 step 6) -- local, from the line's `payload`.
      ...(line.payload?.bodyHashes && typeof line.payload.bodyHashes === 'object' ? { bodyHashes: line.payload.bodyHashes } : {}),
    };
  }
  if (line.kind === 'show' || line.kind === 'none') {
    return {
      at, kind: line.kind, ...(line.after ? { after: String(line.after) } : {}), ...(line.state ? { state: String(line.state) } : {}),
      ...(line.kind === 'show' && line.state === 'answer' && line.id ? { id: String(line.id) } : {}),
      ...(line.kind === 'show' && line.verify ? { verify: true } : {}),
      ...(line.kind === 'show' && line.unpaired ? { unpaired: true } : {}),
      ...(line.kind === 'show' && typeof line.payload?.bodyHash === 'string' ? { bodyHash: line.payload.bodyHash } : {}),
    };
  }
  // A write keeps what closes a list (VCST-6378): which verb, which entry, which ask it named, the topic.
  if (queuedWrite(line) || line.kind === 'capture-refused') {
    return {
      at, kind: 'write', wrote: String(line.kind),
      ...(line.id ? { id: String(line.id) } : line.payload?.id ? { id: String(line.payload.id) } : {}),
      ...(line.after ? { after: String(line.after) } : {}),
      ...(line.afterBy ? { afterBy: String(line.afterBy) } : {}),
      ...(line.topic ? { topic: String(line.topic) } : {}),
      ...(line.agent ? { agent: String(line.agent) } : {}),
    };
  }
  return null;
}
async function noteLoop(env, line) {
  const rec = loopRecord(line);
  if (!rec) return;
  // A lost record costs a reminder, never the line -- and no false confirm refusal while the queue
  // still holds the `show`, because the gate reads the queue too (`verbs.mjs` `openedEver`).
  try { await appendFile(loopPath(env), `${JSON.stringify(rec)}\n`, 'utf8'); } catch { /* see above */ }
}
/** The journal, oldest first; a torn line is skipped. Synchronous: the Stop hook's whole budget is milliseconds. */
export function readLoop(env = process.env, session = sessionId(env)) {
  let text = '';
  try { text = readFileSync(loopPath(env, session), 'utf8'); } catch { return []; }
  const out = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    try { const r = JSON.parse(raw); if (r && typeof r.at === 'string' && typeof r.kind === 'string') out.push(r); } catch { /* torn */ }
  }
  return out;
}

/** The sidecar, or `{}`. A torn or missing file is an absent pointer, never a failed verb. */
export async function readMeta(env = process.env, session = sessionId(env)) {
  try {
    const j = JSON.parse(await readFile(metaPath(env, session), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch { return {}; }
}

/**
 * How many of the session's asks the sidecar remembers. A capture is about something asked in the
 * same stretch of work; the busiest session in the published log asked 34 times in a day, so this
 * bound is a ceiling on the file, not a window anybody's evidence falls out of.
 */
export const ASK_MEMORY = 100;

/** The asks the sidecar holds, oldest first, as `{at, q}`. A torn or pre-2026-09-23 sidecar is `[]`. */
export const metaAsks = (meta) => (Array.isArray(meta?.asks) ? meta.asks : [])
  .filter((a) => a && typeof a.at === 'string' && a.at);

/**
 * Record what the sidecar keeps about the line just written: an ask's `at`/`q`, and a CLI line's
 * transcript id (`metaTranscripts` below says why). ONE read and ONE write per line, so this adds no second
 * window in which two parallel kb processes of one session overwrite each other's update. Best
 * effort in the strict sense: a sidecar that could not be written costs a later capture its pointer
 * — which is what happened on every flush before this — and must never cost the line.
 */
async function noteLine(env, line) {
  const ask = line.kind === 'ask';
  const tx = line.via === 'cli' ? String(env.CLAUDE_CODE_SESSION_ID ?? '').trim() : '';
  const newTx = TRANSCRIPT_ID.test(tx) ? tx : '';
  if (!ask && !newTx) return;
  try {
    const meta = await readMeta(env);
    const known = metaTranscripts(meta);
    const addTx = newTx && !known.includes(newTx);
    if (!ask && !addTx) return;
    const next = { ...meta };
    if (ask) next.asks = [...metaAsks(meta), { at: String(line.at), q: String(line.q ?? ''), ...(line.state ? { state: String(line.state) } : {}) }].slice(-ASK_MEMORY);
    if (addTx) next.transcripts = [...known, newTx].slice(-TRANSCRIPT_MEMORY);
    await writeFile(metaPath(env), JSON.stringify(next), 'utf8');
  } catch { /* the pointer is lost, the line is not */ }
}

/**
 * WHICH TRANSCRIPT a CLI line can be matched in (VCST-6146). `core/caller.mjs` attributes a CLI line
 * by finding the shell tool call that ran it, and it must look only in THIS session's transcript:
 * searched project-wide, a plain-terminal line (its own process-keyed queue) or another session's
 * line claimed an agent's call by asking the same question minutes later. The queue key cannot say
 * which transcript that is — on the desktop it comes from `CLAUDE_CODE_HOST_SESSION_ID`, not the
 * transcript's id — so the id Claude Code gives every shell it runs is recorded here. A process with
 * none (a plain terminal, CI) records nothing, and its lines are never matched. Local, like `asks`.
 */
export const TRANSCRIPT_MEMORY = 20;
const TRANSCRIPT_ID = /^[A-Za-z0-9-]{8,64}$/;

/** The transcript ids the sidecar holds. A torn or older sidecar is `[]`. */
export const metaTranscripts = (meta) => (Array.isArray(meta?.transcripts) ? meta.transcripts : [])
  .filter((t) => typeof t === 'string' && TRANSCRIPT_ID.test(t));

// ── what the last push did: the only trace a detached push leaves ─────────────────────────────
//
// A push runs detached from the `Stop` hook, from an unawaited sweep, or on the server's timer —
// none of them has anybody reading its output. For a TRANSIENT failure that is fine: the queue is
// durable and the next session sweeps it. For a PERSISTENT one it is a black hole (PR #313 review):
// a token without push rights answers 403 on every attempt, every capture reports `queued`, and
// the queue grows in tmpdir until the OS clears it — with the operator believing it all landed.
// So every push outcome is written HERE, and `kb stat` reads it back.

/** Beside the queue, and NOT a `.jsonl`, so nothing ever sweeps or publishes it. */
export const pushStatusPath = (env = process.env) => join(queueDir(env), 'last-push.json');

/** States that mean "the queue did not drain" — sticky in `lastFailure` until a push lands. */
export const PUSH_FAILURES = Object.freeze(['failed', 'foreign-base', 'no-base', 'no-token']);

/** The recorded status, or `{}`. A torn or missing file is "never recorded", never an error. */
export function readPushStatus(env = process.env) {
  try {
    const j = JSON.parse(readFileSync(pushStatusPath(env), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch { return {}; }
}

/**
 * Record one push outcome. `last` is always overwritten; `lastFailure` is kept until a push LANDS,
 * so a failure is not hidden by a later "nothing to do". Only the state, a short why, the commit and
 * a count are stored — never a line, a payload or a token.
 */
/**
 * Replace last-push.json whole, never in place (round 3): written to a temp file and renamed, so a
 * reader never sees half of it. Callers read, compute and call this with no `await` in between, so
 * two sessions recording at once lose at most what lands in that microsecond -- not the denial one of
 * them recorded while the other was awaiting a mkdir.
 */
function writePushStatus(env, status) { writeJsonWhole(env, pushStatusPath(env), status); }

/** One JSON file in the queue dir, replaced whole (temp + rename) -- `last-push.json` and `notices.json`. */
function writeJsonWhole(env, path, status) {
  mkdirSync(queueDir(env), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(status, null, 2), 'utf8');
  // Windows refuses a rename over a file another process holds open (a reader, antivirus, the indexer):
  // a few short retries, then the temp file is removed rather than left in the queue dir (round 4).
  for (let i = 0; ; i += 1) {
    try { renameSync(tmp, path); return; } catch (err) {
      if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) {
        try { unlinkSync(tmp); } catch { /* already gone */ }
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}

export async function recordPush(r, { env = process.env, at = new Date() } = {}) {
  try {
    const prev = readPushStatus(env);
    const row = {
      at: at.toISOString(),
      state: r?.state ?? 'unknown',
      ...(r?.code ? { code: r.code } : {}),
      ...(r?.why ? { why: String(r.why).slice(0, 300) } : {}),
      ...(r?.commit ? { commit: r.commit } : {}),
      ...(Number.isFinite(r?.queued) ? { queued: r.queued } : {}),
    };
    const failed = PUSH_FAILURES.includes(row.state);
    // THE TOKEN CANNOT WRITE (VCST-6378): remembered with the token's fingerprint, so the next push with
    // the SAME token is held without a request (`accessBlock`) and a new token is tried at once. A
    // landed push clears it; a held one keeps it.
    const denied = row.state === 'failed' && ACCESS_CODES.has(r?.code) && r?.tokenPrint
      ? { code: r.code, at: row.at, token: r.tokenPrint }
      : row.state === 'pushed' ? null : (prev.denied ?? null);
    const rateUntil = row.state === 'failed' && r?.code === 'rate-limited'
      // Capped here as well as where it is parsed: a value from any other caller cannot hold for longer.
      ? new Date(Math.min(Date.parse(r.retryAt ?? '') || at.getTime() + 60_000, at.getTime() + RATE_HOLD_MAX_MS)).toISOString()
      : row.state === 'pushed' ? null
        : liveRateHold(prev.rateLimitedUntil, at.getTime());
    const next = {
      last: row,
      lastFailure: failed ? row : row.state === 'pushed' ? null : (prev.lastFailure ?? null),
      ...(row.state === 'pushed' ? { lastPushed: row } : prev.lastPushed ? { lastPushed: prev.lastPushed } : {}),
      ...(denied ? { denied } : {}),
      ...(prev.deniedNotified && denied ? { deniedNotified: prev.deniedNotified } : {}),
      // OUT OF REQUESTS (VCST-6378): no push is attempted before GitHub's own retry time. A landed push
      // clears it; any other outcome keeps it until it passes.
      ...(rateUntil ? { rateLimitedUntil: rateUntil } : {}),
    };
    writePushStatus(env, next);
    // A landed push makes the next block news again: the "not published" notices are forgotten.
    if (row.state === 'pushed') { try { unlinkSync(noticesPath(env)); } catch { /* none told yet */ } }
  } catch { /* the status is a report, never a reason a push fails */ }
}

// ── a token that cannot write (VCST-6378) ─────────────────────────────────────────────────────
//
// Measured 2026-09-25 .. 10-07: two contributors whose token could read the base but not write it made
// 296 pushes, every one refused with the same 403, one per turn per session -- and the only trace was a
// `FAILED` row in `kb stat` that nobody runs. A denial that will not cure itself is now remembered,
// stops the retries, and is said ONCE, in words that name what access is needed.

/** How long a denial holds the pushes of the same token before ONE request checks again: access can be granted without the token changing. */
export const DENIED_RECHECK_MS = 6 * 60 * 60 * 1000;

/** A token's fingerprint: enough to tell "same token" from "new token", useless for anything else. */
export const tokenPrint = (token) => (token ? createHash('sha256').update(String(token)).digest('hex').slice(0, 12) : null);

/** The recorded denial when it still holds for this token, else `null`. */
export function accessBlock(env = process.env, token = null, now = Date.now()) {
  const d = readPushStatus(env).denied;
  if (!d || !token || d.token !== tokenPrint(token)) return null;
  const at = Date.parse(String(d.at ?? ''));
  return Number.isFinite(at) && now - at < DENIED_RECHECK_MS ? d : null;
}

/** The time pushes are held until because GitHub said so, when it is still ahead, else `null`. */
export function rateHold(env = process.env, now = Date.now()) {
  return liveRateHold(readPushStatus(env).rateLimitedUntil, now);
}

/**
 * A stored hold that still applies: ahead of now, and by no more than `RATE_HOLD_MAX_MS`. Capping only
 * where a hold is parsed and recorded left one already on disk -- from a client before the cap, or
 * written under a clock running days fast -- holding every push until it expired (retest of
 * ai-tools#460). Read as no hold at all: the next push asks GitHub again, which costs one request.
 */
export function liveRateHold(until, now = Date.now()) {
  const t = Date.parse(String(until ?? ''));
  return Number.isFinite(t) && t > now && t - now <= RATE_HOLD_MAX_MS ? until : null;
}

/** The half of every "not published" notice that says nothing is lost (`accessWhy`, `publishBlock` in via-secrets.mjs). */
export const keptOnMachine = (env = process.env) => `your kb writes are kept on this machine (${queueDir(env)}) and are published by the first push whose token can write`;

/** What the operator is told, once: what happened, that nothing is lost, and what to ask for. */
export function accessWhy(code, env = process.env) {
  const kept = keptOnMachine(env);
  if (code === 'bad-credentials') {
    return `kb: the GitHub token was rejected (expired, revoked or mistyped) — ${kept}. Renew KB_GITHUB_TOKEN / GITHUB_TOKEN (docs/onboarding.md §Required MCP Servers, "A token that can read but not write").`;
  }
  return `kb: your GitHub token can read VirtoCommerce/vc-knowledge but not write it — ${kept}. Ask a maintainer for write access to vc-knowledge, or use a fine-grained token with Contents: Read and write on that repository (docs/onboarding.md §Required MCP Servers, "A token that can read but not write").`;
}

/**
 * Has the operator been told about THIS denial yet? Marks it told when not. One notice per denial and
 * token: a new denial (re-check failed again after `DENIED_RECHECK_MS`) is told again, once.
 */
export function claimDeniedNotice(env = process.env) {
  try {
    const status = readPushStatus(env);
    const d = status.denied;
    if (!d) return null;
    const key = `${d.token}@${d.at}`;
    if (status.deniedNotified === key) return null;
    writePushStatus(env, { ...status, deniedNotified: key });
    return d;
  } catch { return null; }
}

/**
 * THE OPERATOR SEES A WRITE THAT CANNOT BE PUBLISHED (kb-capture-contract.md §Not written). One notice per
 * block kind per session: true the first time `code` is claimed for `session`, false after -- and false
 * when the status cannot be written, so a broken disk costs the notice, never a repeat on every turn.
 */
export function claimBlockNotice(env = process.env, session = sessionId(env), code = '') {
  try {
    // ITS OWN FILE, not `last-push.json` (PR #749 review): a push rewrites that file whole from what it
    // read before its network round trip, so a mark claimed in between was lost and told again. Only
    // `recordPush` touches this one, and only to delete it when a push lands.
    let told = {};
    try { told = JSON.parse(readFileSync(noticesPath(env), 'utf8')) ?? {}; } catch { /* none told yet */ }
    if (typeof told !== 'object' || Array.isArray(told)) told = {};
    // A LIST of sessions per code, not one: the queue is per machine, and two sessions running at once
    // would otherwise take the mark from each other and both be told on every turn. The last few only.
    const seen = (Array.isArray(told[code]) ? told[code] : [told[code]]).filter((s) => typeof s === 'string');
    if (seen.includes(session)) return false;
    writeJsonWhole(env, noticesPath(env), { ...told, [code]: [...seen, session].slice(-BLOCK_NOTICE_SESSIONS) });
    return true;
  } catch { return false; }
}

/** Which sessions were told which "not published" reason (`claimBlockNotice`); deleted by a landed push. */
export const noticesPath = (env = process.env) => join(queueDir(env), 'notices.json');

/** How many sessions per block kind remember being told -- more than ever run at once on one machine. */
const BLOCK_NOTICE_SESSIONS = 32;

/**
 * How many kb WRITES (a capture, confirm or dispute with its payload) wait in every queue file on this
 * machine. Log lines are not counted: they wait by design (`linesWouldGo`), a write that waits is news.
 */
export function pendingWrites(env = process.env) {
  let n = 0;
  let names = [];
  try { names = readdirSync(queueDir(env)); } catch { return 0; }
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    let text = '';
    try { text = readFileSync(join(queueDir(env), name), 'utf8'); } catch { continue; }
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      try { const l = JSON.parse(raw); if (MUTATIONS.includes(l?.kind) && l.payload) n += 1; } catch { /* torn */ }
    }
  }
  return n;
}

/**
 * Every queue file waiting in the directory — this session's and anybody else's — with its depth
 * and the `at` of its oldest line. Synchronous and read-only: `stat` reports, it never sweeps.
 */
export function queueBacklog(env = process.env) {
  // `due`: would a push take these lines now (`linesWouldGo`)? Only a due backlog that keeps waiting is
  // a problem -- today's log lines wait for a change or for tomorrow by design (VCST-6378).
  const out = { files: 0, lines: 0, oldest: null, due: false };
  const all = [];
  let names = [];
  try { names = readdirSync(queueDir(env)); } catch { return out; }
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    let text = '';
    try { text = readFileSync(join(queueDir(env), name), 'utf8'); } catch { continue; }
    let n = 0;
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      n += 1;
      try {
        const line = JSON.parse(raw);
        all.push(line);
        const at = line?.at;
        if (typeof at === 'string' && (!out.oldest || at < out.oldest)) out.oldest = at;
      } catch { /* a torn line still counts toward depth */ }
    }
    if (n) { out.files += 1; out.lines += n; }
  }
  out.due = linesWouldGo(all, { env });
  return out;
}

/**
 * Read this session's queue back -- used by `stat` for the depth, and by the pusher later.
 *
 * `raw` is the exact bytes that were read. The pusher needs them to release ONLY what it consumed:
 * the queue has writers that hold no lock (the MCP server's verbs, a CLI call, the `Stop` hook's
 * detached push), so the file can grow between this read and a successful push, and deleting it
 * whole destroyed whatever arrived in that window (PR #313 review) -- typically the capture that
 * follows an ask by seconds. See `releaseConsumed`.
 */
export async function readQueue({ env = process.env, path = null } = {}) {
  const file = path ?? queuePath(env);
  if (!existsSync(file)) return { path: file, lines: [], malformed: 0, raw: Buffer.alloc(0) };
  let raw;
  try { raw = await readFile(file); } catch (err) {
    // Rotated away between the existence check and the read: another pusher has it.
    if (err.code === 'ENOENT') return { path: file, lines: [], malformed: 0, raw: Buffer.alloc(0) };
    throw err;
  }
  const text = raw.toString('utf8');
  const lines = [];
  let malformed = 0;
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    try {
      lines.push(JSON.parse(raw));
    } catch {
      // A truncated last line from an interrupted write. Counted, not thrown: one unreadable line
      // must not cost the session its whole log.
      malformed += 1;
    }
  }
  return { path: file, lines, malformed, raw };
}

/**
 * After a successful push, drop exactly the bytes that push read -- never the whole file.
 *
 * ROTATE, THEN INSPECT. The file is renamed away first, which is atomic: from that instant every
 * later append creates a fresh queue file instead of landing in the one being inspected, so there
 * is no window in which a line can be both unread and deleted. The renamed copy is then compared
 * with what the push consumed:
 *
 *   * it STARTS WITH the consumed bytes -> only the tail past them is new, and it is appended back;
 *   * it does NOT -> this is not the file the push read (another pusher already rotated it), so all
 *     of it goes back. Re-publishing a line is safe: log lines merge in `unionLines` and a repeated
 *     evidence item is skipped by `applyQueue`, so a line is never lost and never counted twice.
 *
 * Appending the tail back can put it AFTER lines written in the meantime; `orderQueue` restores
 * write order by each line's own `at` before anything is applied.
 */
export async function releaseConsumed(path, consumed) {
  const aside = `${path}.${process.pid}-${Date.now()}.released`;
  try { await rename(path, aside); } catch (err) {
    if (err.code === 'ENOENT') return { released: 0, kept: 0 };
    throw err;
  }
  const now = await readFile(aside);
  const ours = consumed && now.length >= consumed.length && now.subarray(0, consumed.length).equals(consumed);
  const tail = ours ? now.subarray(consumed.length) : now;
  if (tail.length) await appendFile(path, tail);
  await rm(aside, { force: true });
  return { released: ours ? consumed.length : 0, kept: tail.length };
}

/**
 * Queue lines in WRITE order, by their own `at` (an ISO-ms stamp minted by `log()`). Stable, so
 * lines of one millisecond keep file order; a line with no usable `at` inherits its predecessor's,
 * so it stays where it was rather than jumping to one end.
 */
export function orderQueue(lines) {
  let last = '';
  const keyed = lines.map((line, i) => {
    const at = typeof line?.at === 'string' && line.at ? line.at : last;
    last = at;
    return { line, at, i };
  });
  keyed.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i));
  return keyed.map((k) => k.line);
}

/** How many queued changes are waiting to be pushed -- the number `stat` prints. */
export const pendingMutations = (lines) => lines.filter((l) => MUTATIONS.includes(l.kind)).length;
