#!/usr/bin/env node
// `npm run kb -- <verb>` -- the CLI door onto the knowledge base (PLAN §4).
//
// Two doors, one module. The MCP server is the primary door (it reaches subagents, where this
// repo's work actually happens); this one is load-bearing for three things MCP cannot do:
// `.mcp.json` is gitignored, so the server does not reach a clone until an operator registers it,
// while `package.json` is tracked and this works on every clone with zero setup; the report, the
// log flush and the unit tests run in a shell, where no MCP client exists; and CI has no MCP
// client at all.
//
// EXIT CODES (PLAN §3.5). 0 answered · 1 the base was read and holds nothing · 2 no base
// configured · 3 could not reach it. The distinction between 1 and 3 is the whole point: the first
// is work to do, the second is a retry, and an agent that confuses them invents facts.
//
// `capture` adds one more use of 1: a capture REFUSED as a duplicate. It is the same shape of
// signal -- the base was read, and there is something for you to do about it (read, then confirm
// or dispute) -- and 0 would say "queued", which it was not.

import { openBase } from './core/base.mjs';
import { EXIT, HEADLINE, exitFor } from './core/exits.mjs';
import { OWN_FLUSH_AFTER_MS, SWEEP_AFTER_MS, flush, postVerbSweepAllowed, sweepIfDue } from './core/push.mjs';
import { accessWhy, liveRateHold, pushConfirmRequired, queueDir } from './core/queue.mjs';

/** Minutes after which a still-queued line means the queue is not draining (`stat`, VCST-6378). */
const STALE_QUEUE_MIN = 6 * 60;
import { heldPath, readHeld, resolveHeld } from './core/hold.mjs';
import { resolveWho } from './core/who.mjs';
import { repoRoot, writeToken } from './core/token.mjs';
import { HOP, RELAYED_PUSH_FLAGS, publishBlock, pushDenial, pushTaskEnv, relayedPushFlags, viaSecrets } from './core/via-secrets.mjs';
import { spawnSync } from 'node:child_process';
import { askLines, captureLines, evidenceLines, noneLines, showLines } from './core/render.mjs';
import { CONTRACT } from './core/contract.mjs';
import { TOPIC_MAX, ask, capture, confirm, dispute, none, reindex, show, stat } from './core/verbs.mjs';
import { liveBuild } from './core/build.mjs';

// ── argument parsing ──────────────────────────────────────────────────────────────────────────

/**
 * Flags that never take the next argument: a value is given only as `--flag=value`, and
 * `=false|0|no|off` means false. Without this list `kb ask --no-sweep "q"` swallowed the question as
 * the flag's value, and `--dry-run=false` was the truthy string "false" — a dry run (VCST-6103).
 */
/**
 * Where a hold has to live to hold. `KB_PUSH_CONFIRM` in a shell reaches that one command; the MCP
 * server, which sweeps and flushes the same queue, gets its env from Claude Code at start — the same
 * route `KB_ENABLED=0` takes (`core/queue.mjs`).
 */
const HOLD_EVERYWHERE = 'To hold it everywhere, set KB_PUSH_CONFIRM=1 in the `env` of .claude/settings.local.json '
  + 'and restart the session: a shell variable does not reach the MCP server.';

const BOOLEAN_FLAGS = new Set(['dry-run', 'no-sweep', 'json', 'help', 'verify', 'auto']);

/** A pacing constant in whole minutes, for prose — derived, so the text cannot drift from the code. */
function minutes(ms) { return Math.round(ms / 60_000); }

function parseArgs(argv) {
  const out = { _: [], flags: {}, repeated: { anchor: [], scope: [], concept: [], 'also-asked': [] } };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    const name = (eq === -1 ? a.slice(2) : a.slice(2, eq));
    if (BOOLEAN_FLAGS.has(name)) { out.flags[name] = eq === -1 || !/^(false|0|no|off)$/i.test(a.slice(eq + 1)); continue; }
    const value = eq === -1 ? (argv[i + 1]?.startsWith('--') ? true : argv[++i] ?? true) : a.slice(eq + 1);
    if (name in out.repeated) out.repeated[name].push(String(value));
    else out.flags[name] = value;
  }
  return out;
}

const USAGE = `kb — the knowledge base (PLAN v1)

  npm run kb -- ask "<question>" [--deployment <env>] [--topic "<what you're working on>"]
                                 [--base <dir>] [--top 3] [--json]
  npm run kb -- show KB-XXXXXXXX [--ask <handle> | --verify] [--topic "<...>"] [--base <dir>] [--json]
  npm run kb -- none [--ask <handle>] [--topic "<...>"]     none of the listed entries answers
  npm run kb -- capture --subject "<one line>" --question "<the question it answers>"
                        --claim "<the claim, in prose>" --deployment <stand, e.g. vcst_qa>
                        --anchor /company/members [--anchor ...] --scope surface=storefront-ui [--scope ...]
                        [--conditions "platform=<v>; setting:<Name>=<v>"]
                        [--defect <VCST-1234 | suspected> [--fixed-in <Module>@<version>]]
                        [--ask <handle kb ask printed>]   ties the capture to that question exactly
                        [--distinct "<why>"]   after a capture was held as similar: what makes it a different fact
                        [--concept <vocabulary id> ...] [--also-asked "<another way to ask it>" ...]   the retrieval card
                        [--topic "<...>"] [--dry-run]   --dry-run: check the payload, log and queue nothing
                        an anchor is a route, endpoint or GraphQL op, never a label or menu path;
                        contract: ${CONTRACT}
  npm run kb -- confirm KB-XXXXXXXX --deployment <stand, e.g. vcst_qa> [--note "<what you saw>"] [--conditions "<k=v; k=v>"] [--topic "<...>"]
                        [--defect <VCST-1234 | suspected | none>] [--fixed-in <Module>@<version>]
                        defect: the behaviour should NOT happen (docs / BL-* checked first); the claim is unchanged
  npm run kb -- dispute KB-XXXXXXXX --deployment <stand, e.g. vcst_qa> --saw "<what you saw instead>" [--conditions "<k=v; k=v>"] [--topic "<...>"]
                        conditions: optional, expected on a dispute -- the build and settings the behaviour may depend on
  npm run kb -- stat [--base <dir>]
  npm run kb -- reindex --base <dir> [--dry-run]     repair: rebuild index.json from every entry
  npm run kb -- calibrate --base <dir> [--set <labelled-set.json>] [--out <ranker.json>]
                                                    fit the verdict on dev, threshold it on calibration
  npm run kb -- push [--dry-run] [--no-sweep]       send the queue to the base as ONE commit
  npm run kb -- held [--release <id|all> | --drop <id|all>]   writes that read like a security problem:
                                                    list them, publish with the next push, or discard

exit: 0 answered · 1 no coverage (or capture refused as a duplicate) · 2 no base · 3 unreachable

capture / confirm / dispute QUEUE their change locally. Nothing is sent by those commands.
\`push\` sends everything queued — this session's lines plus any idle file left by an earlier one —
as one atomic commit. \`--dry-run\` shows exactly what would be written and sends nothing;
\`--no-sweep\` on \`push\` also leaves those idle files out and sends this session's own queue file only.

Every invocation also sweeps IDLE queue files left behind by earlier sessions, at most every
${minutes(SWEEP_AFTER_MS)} minutes, silently and without affecting the exit code. That sweep is why a failed push needs no
hook and no scheduler: the next session picks it up. \`--no-sweep\` on any verb skips it, and so does
\`--dry-run\`. A dry run holds nothing, though: this session's own queue is still published by the
next kb call, CLI or MCP, once its oldest line is ${minutes(OWN_FLUSH_AFTER_MS)} minutes old. KB_PUSH_CONFIRM=1 holds every
push for your yes instead — set in \`.claude/settings.local.json\` \`env\`, then restart the session, so the MCP
server sees it too; a shell variable reaches this command only.

--topic is a short ENGLISH noun phrase for what the work is -- "configurable product checkout" --
so a window of the log can be read by what it was about rather than by whose session it was. Cut at
${TOPIC_MAX} characters. KB_RUN=<handle> in the environment stamps every line this session writes
with an opaque run handle (a ticket, a PR, a branch); it is never parsed, and it is an env var and
not a flag so that it reaches the MCP server too.`;

// ── printing ──────────────────────────────────────────────────────────────────────────────────

const out = (s = '') => process.stdout.write(`${s}\n`);

/** Every verb's human output comes from `core/render.mjs`, which the MCP server also uses. */
const emit = (lines) => { for (const line of lines) out(line); };

/** A queued write this machine cannot publish says so, in the MCP reply's words (kb-capture-contract.md §Not written). */
const withPublishNote = (lines, r) => {
  const block = r?.state === 'queued' && !r.logWrite?.held ? publishBlock() : null;
  return block ? [...lines, `  ⚠ NOT PUBLISHED YET — ${block.why}`] : lines;
};

// ── verbs ─────────────────────────────────────────────────────────────────────────────────────

/**
 * WHICH DOOR THIS IS, stamped on every line this process writes (PLAN §7).
 *
 * PLAN §4 claims the CLI is load-bearing for three things MCP cannot do. That is an argument, not a
 * measurement, and two doors are twice the surface to keep working -- so the log records which one
 * was actually used, and a month of lines says whether the CLI is carrying real traffic or has
 * quietly become test and CI infrastructure only.
 */
const VIA = 'cli';

/** Set by `main` once the base is resolved; read by the post-answer sweep. */
let sweepBase = null;

async function main(argv) {
  const args = parseArgs(argv);
  const verb = args._[0];
  if (!verb || args.flags.help) { out(USAGE); return verb ? EXIT.ANSWER : EXIT.NO_BASE; }

  // A PUSH FROM A SHELL THAT CANNOT SEE THE TOKEN: it is in vc-secrets, which hands it only to a process
  // it launches. So the push relaunches itself as the declared `kb-push` task (core/via-secrets.mjs), its
  // flags in the environment. A flag the task cannot carry (`--base`) keeps it here, where it reports
  // `no-token` and keeps the queue — as before. The relaunched push reads its flags back.
  if (verb === 'push' || verb === 'flush') {
    if (process.env[HOP]) Object.assign(args.flags, relayedPushFlags(process.env));
    else {
      const via = viaSecrets('tasks', 'kb-push');
      const portable = Object.keys(args.flags).every((f) => RELAYED_PUSH_FLAGS.includes(f)) && args._.length === 1;
      if (via && portable) {
        process.stderr.write('kb push: the token is in vc-secrets — pushing through its task kb-push\n');
        const r = spawnSync(process.execPath, [via.shim, 'task', 'kb-push'], {
          cwd: repoRoot(), stdio: 'inherit', env: pushTaskEnv(process.env, args.flags),
        });
        return r.status ?? EXIT.NO_BASE;
      }
    }
  }

  // WHO THIS PROCESS IS, resolved ONCE and before any verb runs, so the first line of a cold
  // machine carries an identity like every line after it. Everything downstream reads the cache
  // this fills, synchronously and off the filesystem — the network is touched here or nowhere.
  //
  // It is awaited rather than fired and forgotten: a handle that arrives after the lines it was
  // meant for is a handle nobody can use. The cost is bounded twice over — `WHO_TIMEOUT_MS`, and
  // a cache shared by every session on the machine, so it is one call per token per week and
  // nothing at all for the sweeps. A lookup that fails costs the line its `who` and costs the
  // verb nothing, which is the trade this whole field is written under.
  await resolveWho({ dir: queueDir() });

  const json = Boolean(args.flags.json);
  const opened = openBase({ baseArg: args.flags.base ? String(args.flags.base) : null });
  // The sweep targets THE BASE THIS INVOCATION READ, never the default: a run pointed at a local
  // fixture must not push fixture-derived lines to the public base, and the cheapest way to
  // guarantee that is to hand the sweep the same locator the verb used. A `--dry-run` or
  // `--no-sweep` invocation gets no sweep at all (VCST-6103): the preview must send nothing.
  sweepBase = postVerbSweepAllowed(args.flags) ? opened.locator : null;

  if (verb === 'stat') {
    const r = await stat(opened);
    if (json) { out(JSON.stringify(r, null, 2)); return exitFor(r.state); }
    out(`base      ${r.base}`);
    out(`chosen by ${r.how}`);
    out(`reader    ${r.reader ?? `none — ${r.readerWhy}`}`);
    out(`session   ${r.session}`);
    // The one place an operator can ask "what will my lines say about me?" before writing any.
    out(`who       ${r.who ?? 'none — no write token, or the lookup has not succeeded here'}`);
    // A token kept in vc-secrets reaches only the processes vc-secrets launches, never this shell.
    if (viaSecrets('tasks', 'kb-push')) out('token     in vc-secrets — not visible to this shell; `npm run kb -- push` and the Stop hook push through its task kb-push');
    out(`queue     ${r.queue}  (${r.queueDepth} line(s), ${r.pending} pending change(s)`
      + `${r.malformedQueueLines ? `, ${r.malformedQueueLines} malformed` : ''})`);
    if (r.backlog?.lines) {
      const age = r.backlog.oldest ? Math.round((Date.now() - Date.parse(r.backlog.oldest)) / 60000) : null;
      out(`backlog   ${r.backlog.lines} line(s) in ${r.backlog.files} queue file(s)${age === null ? '' : `, oldest ${age} min old`}`);
      // A queue that should have drained in minutes and has not in hours is lines nobody else has seen
      // (VCST-6378): said loudly, because this is the only copy of them.
      // Only a backlog a push WOULD take (`due`) is a warning: today's log lines alone wait by design.
      if (age !== null && age >= STALE_QUEUE_MIN && r.backlog.due) out(`  WARNING the oldest queued line is ${Math.round(age / 60)} h old and due to go — these writes have not reached the base; see "last push" below`);
      else if (r.backlog.lines && !r.backlog.due) out('  (log lines only: they go with the next change to the base, or with the first push of tomorrow)');
    }
    const p = r.push ?? {};
    if (liveRateHold(p.rateLimitedUntil)) out(`  RATE LIMITED — GitHub asked for no push before ${p.rateLimitedUntil}; the queue waits`);
    // Said only while the denial holds for the token this machine would push with (review round 1).
    const denied = pushDenial(process.env);
    if (denied) out(`  NO WRITE ACCESS since ${denied.at} — ${accessWhy(denied.code)}`);
    out(`last push ${p.last ? `${p.last.state} at ${p.last.at}${p.last.commit ? ` ${p.last.commit.slice(0, 7)}` : ''}${p.last.why ? ` — ${p.last.why}` : ''}` : 'none recorded on this machine'}`);
    // Sticky until a push LANDS: a later "nothing to do" must not hide that the queue never drained.
    if (p.lastFailure && p.lastFailure.at !== p.last?.at) out(`  FAILED  ${p.lastFailure.state} at ${p.lastFailure.at}${p.lastFailure.why ? ` — ${p.lastFailure.why}` : ''}`);
    if (r.state === 'answer') {
      out(`index     ${r.entries} entr(ies), ${r.active} active, from ${r.indexes.join(', ')}`);
      const d = r.disputes;
      out(`disputed  ${d.disputedEntries} entr(ies) disputed${d.contestedEntries ? ` · ${d.contestedEntries} contested on another build (soft, still to judge)` : ''} · ${d.settledEntries} settled by a judge`);
    } else out(`index     ${r.state} — ${r.why}`);
    return exitFor(r.state);
  }

  if (verb === 'calibrate') {
    // OFFLINE AND OPERATOR-ONLY (VCST-6122 Decision 6). It reads the base and the labelled set and
    // PRINTS the ranker; it writes `ranker.json` only where `--out` points, because ranker.json is
    // base data and base data changes only with the operator's yes. The test split is never read.
    const { readFile, writeFile } = await import('node:fs/promises');
    const { loadIndex, retrievable } = await import('./core/index-load.mjs');
    const { prepareVocabulary, readVocabulary } = await import('./core/query.mjs');
    const { prepareRetrieval } = await import('./core/retrieve.mjs');
    const { calibrate } = await import('./core/calibrate.mjs');
    const { labelledRows } = await import('./bench/verdict-bench.mjs');
    if (!opened.reader) { out(`kb calibrate: ${HEADLINE['no-base']}`); return EXIT.NO_BASE; }
    const cat = await loadIndex(opened.reader);
    if (cat.state !== 'ok') { out(`kb calibrate: ${HEADLINE[cat.state] ?? cat.state}`); if (cat.why) out(`  ${cat.why}`); return exitFor(cat.state); }
    const setPath = typeof args.flags.set === 'string' ? args.flags.set : new URL('./bench/rank-labelled-set.v2.json', import.meta.url);
    const set = JSON.parse(await readFile(setPath, 'utf8'));
    const prep = prepareRetrieval(retrievable(cat.rows), prepareVocabulary(await readVocabulary(opened.reader)));
    // Every body, once: the head re-rank reads them, and an offline verb can afford what ask cannot.
    const { parseEntry } = await import('./core/frontmatter.mjs');
    const bodies = new Map();
    await Promise.all(retrievable(cat.rows).map(async (row) => {
      const r = await opened.reader.readEntry(row.path);
      if (r.ok) { try { bodies.set(row.id, parseEntry(r.text, row.path).body); } catch { /* an unreadable body only weakens the re-rank */ } }
    }));
    const ranker = calibrate(prep, labelledRows(set), { snapshot: set.snapshot ?? null, bodies });
    const text = `${JSON.stringify(ranker, null, 2)}
`;
    if (typeof args.flags.out === 'string') { await writeFile(args.flags.out, text); out(`kb calibrate: wrote ${args.flags.out}`); }
    else out(text.trimEnd());
    out(`  ${ranker.rank}: answer threshold ${ranker.thresholds.answer ?? 'unreachable (the base never answers alone)'}; dev ${ranker.fit.dev.positives}/${ranker.fit.dev.rows} positive; calibration answers at threshold ${ranker.fit.calibration.answeredAtThreshold}/${ranker.fit.calibration.rows}`);
    return EXIT.ANSWER;
  }

  if (verb === 'reindex') {
    // The repair verb the drift messages name. It REPORTS what moved rather than only succeeding:
    // a row that vanished is either the drift being fixed or an entry that stopped parsing, and
    // only the operator can tell those apart.
    const r = await reindex(opened, { write: !args.flags['dry-run'] });
    if (json) { out(JSON.stringify(r, null, 2)); return exitFor(r.state); }
    if (r.state !== 'answer') { out(`kb reindex: ${HEADLINE[r.state] ?? r.state}`); if (r.why) out(`  ${r.why}`); return exitFor(r.state); }
    out(`kb reindex: ${r.wrote ? 'rebuilt' : 'would rebuild'} ${r.written.map((w) => `${w.file} (${w.count})`).join(', ')}`);
    out(`  ${r.entries} entr(ies) read from ${opened.locator}`);
    if (r.added.length) out(`  + ${r.added.length} not previously indexed: ${r.added.join(', ')}`);
    if (r.removed.length) out(`  - ${r.removed.length} indexed but not present: ${r.removed.join(', ')}`);
    for (const t of r.retrusted) out(`  ~ ${t.id} trust ${t.was} → ${t.now}`);
    for (const p of r.problems) out(`  ! ${p.path} — ${p.why}`);
    // A problem is not a crash, and it is not "no coverage" either. The index was rebuilt; some
    // entries could not be put in it, and the operator has to look. Exit 1 is the "there is work
    // for you" code, which is exactly what this is.
    return r.problems.length ? EXIT.NO_COVERAGE : EXIT.ANSWER;
  }

  if (verb === 'ask') {
    const question = args._.slice(1).join(' ').trim();
    if (!question) { out('ask needs a question'); return EXIT.NO_COVERAGE; }
    // `--deployment` is OPTIONAL on ask and is never defaulted from this process -- only a name the
    // caller passes is mapped onto the stand's one name (`stand()` in core/verbs.mjs).
    const r = await ask(question, opened, {
      top: Number(args.flags.top) || 3, via: VIA, deployment: args.flags.deployment, topic: args.flags.topic, builds: liveBuild,
    });
    if (json) { out(JSON.stringify(r, null, 2)); return exitFor(r.state); }
    emit(askLines(r));
    return exitFor(r.state);
  }

  if (verb === 'show') {
    const id = args._[1];
    if (!id) { out('show needs an id'); return EXIT.NO_COVERAGE; }
    const r = await show(id, opened, {
      via: VIA, topic: args.flags.topic, ask: typeof args.flags.ask === 'string' ? args.flags.ask : null, verify: Boolean(args.flags.verify),
      deployment: typeof args.flags.deployment === 'string' ? args.flags.deployment : null, builds: liveBuild,
    });
    if (json) { out(JSON.stringify(r, null, 2)); return exitFor(r.state); }
    emit(showLines(r));
    return exitFor(r.state);
  }

  if (verb === 'none') {
    // The pair of an `ambiguous` ask that ends in nothing (VCST-6122 Decision 1a). Exit 1 -- the base
    // holds nothing on this, which is what the caller has just concluded -- so a script can branch on
    // it the way it branches on a miss.
    const r = await none({ via: VIA, ask: typeof args.flags.ask === 'string' ? args.flags.ask : null, topic: args.flags.topic });
    if (json) { out(JSON.stringify(r, null, 2)); return r.state === 'recorded' ? EXIT.NO_COVERAGE : exitFor(r.state); }
    emit(noneLines(r));
    return r.state === 'recorded' ? EXIT.NO_COVERAGE : exitFor(r.state);
  }

  if (verb === 'capture') {
    const r = await capture({
      subject: args.flags.subject, question: args.flags.question, claim: args.flags.claim,
      deployment: args.flags.deployment, method: args.flags.method, conditions: args.flags.conditions,
      defect: args.flags.defect, fixedIn: args.flags['fixed-in'], ask: args.flags.ask, distinct: args.flags.distinct,
      anchors: args.repeated.anchor, scope: args.repeated.scope,
      concepts: args.repeated.concept, questions: args.repeated['also-asked'],
    }, opened, { via: VIA, topic: args.flags.topic, dryRun: Boolean(args.flags['dry-run']), builds: liveBuild });
    if (json) out(JSON.stringify(r, null, 2));
    // The CLI has no input schema, so a refusal here also prints the contract card (VCST-6156).
    else emit(withPublishNote(captureLines(r, { card: true }), r));
    // A refusal is not a failure -- it is the design working (the ranking missed an entry that
    // exists, and instead of a duplicate the base gets a confirmation) -- but it is not a queued
    // capture either, and 0 would say it was.
    if (r.state === 'invalid' || r.state === 'refused') return EXIT.NO_COVERAGE;
    return r.state === 'queued' || r.state === 'dry-run' ? EXIT.ANSWER : r.state === 'disabled' ? EXIT.NO_BASE : exitFor(r.state);
  }

  if (verb === 'confirm' || verb === 'dispute') {
    const fn = verb === 'confirm' ? confirm : dispute;
    const r = await fn(args._[1], {
      deployment: args.flags.deployment, note: args.flags.note, saw: args.flags.saw, method: args.flags.method,
      conditions: args.flags.conditions, defect: args.flags.defect, fixedIn: args.flags['fixed-in'],
    }, opened, { via: VIA, topic: args.flags.topic, builds: liveBuild });
    if (json) out(JSON.stringify(r, null, 2));
    else emit(withPublishNote(evidenceLines(verb, r), r));
    if (r.state === 'invalid') return EXIT.NO_COVERAGE;
    return r.state === 'queued' ? EXIT.ANSWER : r.state === 'disabled' ? EXIT.NO_BASE : exitFor(r.state);
  }

  if (verb === 'held') {
    const action = args.flags.release ? 'release' : args.flags.drop ? 'drop' : null;
    if (!action) {
      const rows = readHeld();
      if (json) { out(JSON.stringify(rows, null, 2)); return EXIT.ANSWER; }
      out(`kb held: ${rows.length} write(s) waiting for you  (${heldPath()})`);
      for (const { term, line } of rows) {
        const p = line.payload ?? {};
        out(`  ${line.id}  ${line.kind}, matched "${term}"`);
        out(`    ${line.subject ?? p.item?.note ?? ''}`);
        if (p.body) out(`    ${p.body}`);
      }
      return EXIT.ANSWER;
    }
    const id = args.flags[action];
    // `--release` with no id parses as `true`: never "everything" by accident.
    const taken = id === true ? [] : resolveHeld(id, action);
    out(taken.length
      ? `kb held: ${taken.length} write(s) ${action === 'release' ? 'released — they go with the next push' : 'discarded'}: ${taken.map((r) => r.line.id).join(', ')}`
      : `kb held: nothing matches; name an entry id from \`npm run kb -- held\`, or all`);
    return taken.length ? EXIT.ANSWER : EXIT.NO_COVERAGE;
  }

  if (verb === 'push' || verb === 'flush') {
    // The one verb that sends anything. Everything else in this CLI is local.
    const { token, from } = writeToken();
    // KB_PUSH_CONFIRM=1: a terminal is the one place a person can say yes, so only there is a gate
    // offered. Anywhere else (the hook's detached child, a pipe) there is no gate and the push HOLDS.
    const gate = pushConfirmRequired() && process.stdin.isTTY ? confirmPlan : null;
    const r = await flush({
      base: opened.locator,
      token,
      dryRun: Boolean(args.flags['dry-run']),
      sweep: !args.flags['no-sweep'],
      gate,
      // `--auto`: the Stop hook's push, which lets log-only lines wait for company (VCST-6378). A person
      // typing `kb push` means now.
      auto: Boolean(args.flags.auto),
    });
    if (json) { out(JSON.stringify(r, null, 2)); }
    else if (r.state === 'pushed') {
      out(`kb push: ${r.commit.slice(0, 7)} on ${opened.locator}`);
      out(`  parent ${r.parent.slice(0, 7)}, ${r.attempts} attempt(s), token from ${from}`);
      for (const w of r.plan.writes) out(`  + ${w.path}  (${w.text.length} B)`);
      for (const d of r.plan.deletions) out(`  - ${d}  (retention)`);
      if (r.converted) out(`  ${r.converted} queued capture(s) converted to confirm at push time`);
      if (r.dropped) out(`  ${r.dropped} line(s) dropped by the secret gate`);
      for (const p of r.problems ?? []) out(`  ! ${p.id ?? ''} ${p.why}`);
    } else if (r.state === 'dry-run') {
      out(`kb push (dry run): would commit on parent ${r.plan.parent.slice(0, 7)}`);
      out(`  message: ${r.plan.message}`);
      for (const w of r.plan.writes) out(`  + ${w.path}  (${w.text.length} B)`);
      for (const d of r.plan.deletions) out(`  - ${d}  (retention)`);
      if (r.plan.converted) out(`  ${r.plan.converted} queued capture(s) would convert to confirm`);
      for (const p of r.plan.problems ?? []) out(`  ! ${p.id ?? ''} ${p.why}`);
      out('  nothing was sent, and nothing was changed.');
      // DELIBERATELY not a prediction of WHEN (VCST-6103 review): what the next sweep takes depends
      // on this session's queue age, other sessions' idle files, their reach records and the stamp,
      // and a forecast restating those rules drifts from `sweepIfDue` the day they change. This
      // sentence is true under all of them. `r.held` is the same fact for a `--json` reader.
      //
      // And `r.held` is THIS process's env only (VCST-6103 review): the MCP server that sweeps the same
      // queue reads its own, set when Claude Code started it. So neither line may promise a hold the
      // next publisher does not share; both name the one place that reaches it.
      if (r.held) out(`  Held in this process only (KB_PUSH_CONFIRM=1 here). ${HOLD_EVERYWHERE}`);
      else out(`  NOT held: any later kb call (CLI or MCP) may publish what is listed here. ${HOLD_EVERYWHERE}`);
    } else if (r.dryRun) {
      out(`kb push (dry run): could not build the plan — ${r.why ?? ''}`);
      out('  nothing was sent, and nothing was changed.');
    } else {
      out(`kb push: ${r.state} — ${r.why ?? ''}`);
      if (r.state === 'failed') out('  the queue is intact; the next session sweeps it.');
    }
    return r.state === 'pushed' || r.state === 'nothing' || r.state === 'dry-run' ? EXIT.ANSWER
      : r.state === 'no-base' || r.state === 'foreign-base' || r.state === 'disabled' || r.state === 'held' ? EXIT.NO_BASE
        : r.state === 'failed' ? EXIT.UNREACHABLE : EXIT.NO_COVERAGE;
  }

  out(`unknown verb: ${verb}`);
  out('');
  out(USAGE);
  return EXIT.NO_BASE;
}

/**
 * Show the exact commit and ask. Everything that would be written is listed with its size, and the
 * entry BODIES are printed in full: they are the free prose the gate cannot judge, and the reason
 * this mode exists.
 */
async function confirmPlan(plan) {
  const { createInterface } = await import('node:readline/promises');
  const say = (s) => process.stdout.write(`${s}\n`);
  say(`kb push: about to commit on ${plan.parent.slice(0, 7)} — ${plan.message}`);
  for (const w of plan.writes) {
    say(`  + ${w.path}  (${w.text.length} B)`);
    if (/(^|\/)entries\//.test(w.path)) say(w.text.replace(/^/gm, '    | '));
  }
  for (const d of plan.deletions) say(`  - ${d}  (retention)`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question('publish this to the PUBLIC base? [y/N] ')).trim()); } finally { rl.close(); }
}

/**
 * The answer is delivered first; the sweep happens after, and cannot change the exit code.
 *
 * This is the whole retry mechanism (PLAN §7): a push that failed is picked up by the next `kb`
 * invocation, with no hook and no `.claude/settings.json` edit — which keeps the riskiest file in
 * the repo out of this design entirely.
 */
async function sweep() {
  try {
    if (!sweepBase) return;
    await sweepIfDue({ base: sweepBase, token: writeToken().token });
  } catch { /* best effort, always: a sweep that broke an `ask` would be a bad trade */ }
}

main(process.argv.slice(2)).then(async (code) => {
  process.exitCode = code;
  await sweep();
}, (err) => {
  // A genuine crash is not one of the four states -- it must not be mistaken for any of them, and
  // least of all for "the base holds nothing".
  process.stderr.write(`kb: ${err?.stack ?? err}\n`);
  process.exitCode = EXIT.UNREACHABLE;
});
