// plugins/vc-test/lib/rounds.mjs — a ticket's round number and the cap of three, decided by script BEFORE any context is
// gathered (spec §3 Rounds, D6; method: skills/qa-test-strategy/rounds.md). A round is one QA verdict on one build, and it
// is seen by up to four sources that must not be counted twice: a `## Round N` section of test-strategy.md, a round
// record (`rounds/round-<N>.json`), a `summary.json` (every git version of it, and the ones the older fast path wrote), and a
// verdict comment in the ticket-context bundle's signals[]. A verdict comment whose sha matches no closed round is a new
// round (a distinct build); a sha-less one is the comment of the newest closed round dated at or before it, and a round
// of its own only when no closed round precedes it (vc-test posts no tracker comment: a summary posted after `close`
// describes the newest tested build).
// CLI: node plugins/vc-test/lib/rounds.mjs count --key <KEY> [--run-dir <RUN_DIR>] [--bundle <bundle.json>]
//   reads test-strategy.md, rounds/round-*.json and summary.json (+ its git versions) of every run folder of the ticket
//   (`priorRunDirs`: every env, wherever QA_OUTPUT_DIR puts them) and of --run-dir; prints
//   { round, mode, closed, open, superseded, escalation, strategy, record, recordRound, bundle }, mode one of first |
//   refresh | resume | cap; `record` is the newest round record, `recordRound` its round, `bundle` its bundle copy
//   resolved against outputRoot() (a refresh or a round ≥ 2 resume needs recordRound = round − 1, rounds.md §Round N).
//   exit 0: a round to run; 2: mode cap (a fourth round is refused, `escalation` says to whom the ticket goes back);
//   1: usage or an unreadable input.
// CLI: node plugins/vc-test/lib/rounds.mjs close --key <KEY> --run-dir <RUN_DIR> --bundle <bundle.json> [--filed B-1=VCST-7001,…]
//   closes the round the last `## Round N` section of <RUN_DIR>/test-strategy.md opened: reads <RUN_DIR>/verdict.json
//   (validated against verdict.schema.json; its `round` must be N), writes <RUN_DIR>/rounds/round-<N>.json and copies --bundle as given (a
//   relative path resolves against outputRoot()) beside it as round-<N>.bundle.json (the bundle is swept after 24 h and
//   round N+1 needs it; skipped when --bundle is that file). Round ≥ 2's --bundle is `bundle`'s rebuild, so round N+1
//   diffs the AC text against round N's, not round 1's. A `Build: none` line (no product PR) records `build: []`.
//   A bug's key is --filed's, else verdict.json's (`filed` wrote it), else an earlier round-<N>.json's (a re-close).
//   Then it archives the round into <RUN_DIR>/rounds/round-<N>/: MOVES scenarios/*.rows.md, fixtures/F-*.json,
//   testing-checklist.md and verdict.json (so round N+1 in the same folder merges none of them and can never close on
//   round N's verdict), COPIES verdict.md (the run's output stays where it is) and DELETES the agents' scratch folders
//   scenarios/*.work and fixtures/*.work (printed as `removed`).
//   Every path the record stores is POSIX-relative to outputRoot(). exit 0; 1: usage, a missing or invalid verdict.json,
//   a verdict.json of another round, no `## Round`, a Build line that is neither `none` nor names a `<repo>#<n> @ <sha>`,
//   or a --filed id that is no bug of the verdict.
// CLI: node plugins/vc-test/lib/rounds.mjs filed --run-dir <RUN_DIR> --bug B-1=VCST-7001
//   records a bug's tracker key in <RUN_DIR>/verdict.json the moment /vc-fix:qa-bug files it, so a run that stops before
//   `close` loses no key (a keyless bug is never re-run as a prior bug). exit 0; 1: usage, no such bug, or a bug that
//   already has another key.
// CLI: node plugins/vc-test/lib/rounds.mjs bundle --key <KEY> --base <bundle copy> --delta <WORK>/delta.json
//        [--prepare <delta prepare.json>] [--ticket-out <ticket.out.json>] [--change-out <change.out.json>]
//   round N's bundle: --base (count's `bundle`, round N−1's copy; a relative path resolves against outputRoot()) with
//   delta.json's `fields` (description, acceptance); with a TICKET output (the TICKET analyst ran this round), `acs[]`
//   replaced by its `acs`; with a CHANGE output, each changed, new or unread PR of --prepare replaced in (or added to)
//   `change.prs[]` as compose would build it, so the floors and clause 3 see round N's change surface (a PR the
//   analyst left out is a gapped entry: the floors fire on doubt). --prepare supplies `ticket.out.json`,
//   `change.out.json` and `deploy.json` from its run dir when they exist. Writes <WORK>/bundle.json and its stamp
//   <WORK>/bundle.round.json ({ key, round, acs: ticket | base, change }) and prints the bundle's path. A bundle already
//   stamped for this round is kept with no output to lay on it (a resume reuses it), and is the base when there is one
//   (round N's TICKET acs and CHANGE entries are never downgraded). exit 0; 1: usage, an unreadable input, a delta of
//   another ticket, of no round ≥ 2 or with no `fields`, a TICKET output with no `acs`, or a CHANGE output with no `prs`.
// CLI: node plugins/vc-test/lib/rounds.mjs delta --key <KEY> --run-dir <RUN_DIR> --prepare <delta prepare.json>
//   round N's refresh over `ticket-context prepare --since`'s output: which PRs changed, which analysts to dispatch
//   (TICKET on new comments or a changed AC, CHANGE per changed or new PR), the prior bugs of every round (in scope and
//   filed only, one PB per bug), the out-of-scope bugs with their status, the carried risks, the read's description
//   and acceptance (`fields`, kept in the file, never printed), and the round recounted with the kept
//   comments as signals, by the rule above (a new comment naming an untested sha is a round; a sha-less one is the
//   newest round's). Writes <WORK>/delta.json (WORK = paths.mjs workDir) and prints it. exit 0; 2: the same build
//   (P3: product PRs, all unchanged — round N−1 already tested it; no product PR is never the same build) or mode cap (`escalation` as `count`); 1: usage or an
//   unreadable input.
// CLI: node plugins/vc-test/lib/rounds.mjs append --run-dir <RUN_DIR> --delta <WORK>/delta.json [--change-map <path>]
//   appends `## Round <N>` to <RUN_DIR>/test-strategy.md without asking (U15): the carried risks, one risk and one
//   `### Prior bugs` row per prior bug, the Artifacts of round N−1, and one `TBD — strategy agent` line for each part the
//   strategy agent writes. A RUN_DIR with no test-strategy.md, or only a `Moved to` pointer (a round back on an earlier
//   folder), first takes the newest prior one, whose folder then keeps the line `Moved to <path> at Round <N>.`
//   (rounds.md §Storage). Round N−1's text is never touched; a last section already
//   numbered N is left as it is. A --change-map that does not exist (another env's WORK) is `Change map: none`.
//   exit 0; 1: usage, an unreadable input, a delta that STOPs, or a file whose last round is not N−1.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { argOf, currentEnv, KEY_RE, outputRoot, workDir } from "./paths.mjs";
import { validate } from "../skills/ticket-context/lib/schema.mjs";
import { prEntry, prKey } from "../skills/ticket-context/lib/compose.mjs";
import { EXCLUDED, excludedReason, mergeExcluded } from "../skills/ticket-context/lib/deploy.mjs";
import { rows as tableRows } from "./strategy-artifacts.mjs";
import { priorRunDirs } from "../scripts/lib/run-dir.mjs";
import { accountExempt, hasAccount } from "../skills/qa-test-strategy/lib/check-strategy.mjs";

const CAP = 3;
const ESCALATE_TO = "the developer, the PO and the QA lead";
const lf = (s) => String(s).replace(/\r\n?/g, "\n");
const day = (s) => (/^\d{4}-\d{2}-\d{2}/.exec(String(s ?? ""))?.[0]) ?? null;

// A build's 7-hex prefix: 7-40 hex characters with at least one digit and one a-f letter (so a word such as `defaced`
// or a bare number is not one), bounded by non-alphanumerics.
export function hexKeys(text) {
  const out = new Set();
  for (const m of String(text ?? "").matchAll(/(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/gi)) {
    if (/\d/.test(m[0]) && /[a-f]/i.test(m[0])) out.add(m[0].slice(0, 7).toLowerCase());
  }
  return out;
}
const overlap = (a, b) => { let n = 0; for (const k of a) if (b.has(k)) n++; return n; };
const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
// A verdict word ends at a non-word, non-hyphen character: "Passing", "Failed", "Fail-safe" and "PASSWORD" are not verdicts.
const END = "(?![\\p{L}\\p{N}_-])";
const verdictWord = (s) => new RegExp(`^(PASS WITH NOTES|PASS|FAIL|BLOCKED)${END}`, "iu").exec(String(s ?? "").trim().replace(/[_]+/g, " "))?.[1].toUpperCase() ?? null;

// ── test-strategy.md: one entry per `## Round N` section ─────────────────────────────────────────────────────────
const reconBlock = (sec) => /^### Reconciliation.*\n([\s\S]*?)(?=\n### |(?![\s\S]))/m.exec(sec)?.[1] ?? "";
const riskBlock = (sec) => /^### Risks[ \t]*\n([\s\S]*?)(?=\n### |(?![\s\S]))/m.exec(sec)?.[1] ?? "";
const UNRESULTED = /^[\s—–-]*$/;

export function strategySections(md, path = null) {
  const text = lf(md);
  const starts = [...text.matchAll(/^## Round (\d+)\b/gm)].map((m) => ({ n: Number(m[1]), at: m.index }));
  return starts.map((s, i) => {
    const sec = text.slice(s.at, i + 1 < starts.length ? starts[i + 1].at : undefined);
    const buildLine = /^Build:[ \t]*(.*)$/m.exec(sec)?.[1] ?? "";
    const previous = /Previous:[ \t]*(.*)$/m.exec(buildLine)?.[1] ?? /^Previous:[ \t]*(.*)$/m.exec(sec)?.[1] ?? "";
    const build = buildLine.replace(/\s*·\s*Previous:.*$/, "").replace(/\s*·\s*Stand:.*$/, "").trim();
    const risks = new Map(tableRows(riskBlock(sec)).filter((c) => /^R\d+$/.test(c[0] ?? "")).map((c) => [c[0], { text: c[1] ?? "", source: c[2] ?? "" }]));
    const recon = tableRows(reconBlock(sec)).filter((c) => (c[0] ?? "") !== "");
    return {
      path, n: s.n, date: /^## Round \d+[^\n]*?(\d{4}-\d{2}-\d{2})/.exec(sec)?.[1] ?? null,
      build, keys: hexKeys(build), risks,
      previous: { n: Number(/^Round\s+(\d+)/i.exec(previous)?.[1] ?? 0) || null, verdict: verdictWord(previous.replace(/^Round\s+\d+\s+/i, "")) },
      resulted: recon.some((c) => !UNRESULTED.test(c[3] ?? "")),
      fails: recon.filter((c) => /^R\d+/.test(c[0]) && /^FAIL\b/i.test(c[3] ?? "")).map((c) => /^R\d+/.exec(c[0])[0]),
    };
  });
}

// ── candidates ───────────────────────────────────────────────────────────────────────────────────────────────────
function recordCandidate({ path, json }) {
  const shas = (json.build ?? []).map((b) => String(b?.sha ?? ""));
  return { kind: "record", path, n: json.round ?? null, date: day(json.closedAt), keys: hexKeys(shas.join(" ")), verdict: verdictWord(json.verdict), json,
    build: (json.build ?? []).map((b) => `${b.repo ?? "?"}#${b.number ?? "?"} @ ${String(b.sha ?? "").slice(0, 7)}`).join(" · ") || null,
    titles: (json.bugs ?? []).map((b) => String(b.title ?? b.id ?? "")).filter(Boolean) };
}

// A summary's build, minus `previous_round` (it names the PREVIOUS round's sha: counted, it would merge two rounds).
function summaryCandidate({ path, json, committedAt = null }) {
  const b = json?.build && typeof json.build === "object" ? { ...json.build } : (json?.build ?? null);
  if (b && typeof b === "object") delete b.previous_round;
  const text = b == null ? "" : typeof b === "string" ? b : JSON.stringify(b);
  const pick = b && typeof b === "object" ? [b.head, b.theme, b.platform].find((v) => typeof v === "string" && v) : typeof b === "string" ? b : null;
  return { kind: "summary", path, date: day(json?.date) ?? day(committedAt), keys: hexKeys(text), text: text || `summary:${path}`, verdict: verdictWord(json?.verdict),
    build: pick ?? null, bugs: (json?.bugs_filed ?? []).map((x) => `${x.key}${x.severity ? ` (${x.severity})` : ""}`), committedAt };
}

// ── grouping: one group = one round, however many sources saw it ─────────────────────────────────────────────────
// Sections are the spine and are never merged with each other (a multi-PR ticket keeps the unchanged PRs' shas from
// round to round). A record joins the section of its own round number, else the one it shares most shas with; a
// summary joins the group it shares most with, or
// the group a no-hex summary's identical build text names.
function group({ sections, records, summaries }) {
  const groups = [];
  for (const s of sections) groups.push({ strategy: s, record: null, summaries: [], keys: new Set(s.keys), text: null });
  for (const r of records) {
    // the section with the record's own round number first (a Build line `close` could not parse leaves the record no
    // sha to group by), then the one it shares most shas with
    const free = groups.filter((g) => !g.record && g.strategy);
    const sameN = free.filter((g) => r.n != null && g.strategy.n === r.n).sort((a, b) => overlap(r.keys, b.keys) - overlap(r.keys, a.keys));
    const cands = sameN.length ? [[sameN[0], 1]] : free.map((g) => [g, overlap(r.keys, g.keys)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (cands.length) cands[0][0].record = r;
    else groups.push({ strategy: null, record: r, summaries: [], keys: new Set(r.keys), text: null });
  }
  for (const s of summaries) {
    const byKey = s.keys.size ? groups.map((g) => [g, overlap(s.keys, g.keys)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]) : [];
    const target = byKey[0]?.[0] ?? (s.keys.size ? null : groups.find((g) => g.text === s.text));
    if (target) target.summaries.push(s);
    else groups.push({ strategy: null, record: null, summaries: [s], keys: new Set(s.keys), text: s.keys.size ? null : s.text });
  }
  return groups;
}

const isClosed = (g) => !!(g.record || g.summaries.length || g.strategy?.resulted);
const dateOf = (g) => [g.record?.date, ...g.summaries.map((s) => s.date), ...(g.signalDate ? [g.signalDate] : []), g.strategy?.date].filter(Boolean).sort().at(-1) ?? null;

/** Failed items of a closed group (strings) and the normalised source texts they rest on (Map norm -> display). */
function failuresOf(g) {
  const items = [];
  const sources = new Map();
  const add = (text) => { const k = norm(text); if (k && !sources.has(k)) sources.set(k, String(text).trim()); };
  const s = g.strategy;
  if (s?.resulted) {
    for (const r of s.fails) {
      const risk = s.risks.get(r);
      items.push(risk ? `${r} — ${risk.text}` : r);
      for (const tok of (risk?.source ?? "").split("·").map((t) => t.trim().replace(/:\d+(?:-\d+)?$/, ""))) if (tok && !/^carried from\b/i.test(tok)) add(tok);
    }
  }
  for (const t of g.record?.titles ?? []) { items.push(t); add(t); }
  if (!items.length) for (const b of g.summaries[0]?.bugs ?? []) { items.push(b); add(b.replace(/\s*\(.*\)$/, "")); }
  return { items, sources };
}

const VERDICT_COMMENT = new RegExp(`^(QA Complete|PASS WITH NOTES|PASS|FAIL)${END}`, "iu");

export function countRounds({ strategies = [], records = [], summaries = [], signals = [] } = {}) {
  // sections: the same section seen in two folders (the file moves with the newest round) counts once
  const seen = new Map();
  for (const f of strategies) for (const s of strategySections(f.md, f.path ?? null)) { const k = `${s.n}|${s.date}|${s.build}`; if (!seen.has(k)) seen.set(k, s); }
  const sections = [...seen.values()];
  const groups = group({ sections, records: records.map(recordCandidate), summaries: summaries.map(summaryCandidate) });

  // verdicts of earlier rounds are on the next section's `Previous:` line
  for (const g of groups) {
    if (!g.strategy) continue;
    const next = sections.find((s) => s.previous.n === g.strategy.n && s.previous.verdict);
    g.previousVerdict = next?.previous.verdict ?? null;
  }

  let closed = groups.filter(isClosed);

  // verdict comments (Ruling G — rounds count distinct builds): one naming a sha joins the closed round that shares it,
  // else it is a new round; a sha-less one joins the newest closed round dated at or before it, else it is its own round
  const verdicts = signals.filter((x) => String(x.source ?? "").startsWith("comment:") && VERDICT_COMMENT.test(String(x.text ?? "").replace(/^[#*_>\s]+/, "")))
    .map((x) => {
      const [, id, created] = /^comment:([^@]+)@?(.*)$/.exec(x.source);
      const text = String(x.text).replace(/^[#*_>\s]+/, "");
      return { id, day: day(created), keys: hexKeys(x.text), word: verdictWord(/^QA Complete/i.test(text) ? text.replace(/^QA Complete[\s*_—–:-]*/i, "") : text) };
    }).sort((a, b) => String(a.day).localeCompare(String(b.day)));
  for (const v of verdicts) {
    let own = null;
    if (v.keys.size) own = closed.map((g) => [g, overlap(v.keys, new Set([...g.keys, ...g.summaries.flatMap((s) => [...s.keys])]))]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    else {
      // sha-less: the newest closed round dated at or before it (an undated comment: the newest closed round)
      const before = closed.filter((g) => !v.day || (dateOf(g) && dateOf(g) <= v.day));
      own = before.sort((a, b) => String(dateOf(a)).localeCompare(String(dateOf(b)))).at(-1) ?? null;
    }
    if (own) { (own.comments ??= []).push(v); continue; }
    const g = { strategy: null, record: null, summaries: [], keys: new Set(v.keys), text: null, comments: [v], signalDate: v.day };
    groups.push(g); closed.push(g);
  }

  closed = closed.sort((a, b) => String(dateOf(a)).localeCompare(String(dateOf(b))) || (a.strategy?.n ?? 99) - (b.strategy?.n ?? 99));
  const out = closed.map((g, i) => {
    const sum = g.summaries[0];
    return {
      n: i + 1,
      build: g.strategy?.build || g.record?.build || sum?.build || null,
      date: dateOf(g),
      verdict: g.record?.verdict ?? sum?.verdict ?? g.previousVerdict ?? g.comments?.find((c) => c.word)?.word ?? null,
      sources: [...new Set([
        ...(g.strategy ? [`strategy:${g.strategy.path ?? "?"}#Round ${g.strategy.n}`] : []),
        ...(g.record ? [`record:${g.record.path}`] : []),
        ...g.summaries.map((s) => `summary:${s.path}${s.committedAt ? `@${s.committedAt.slice(0, 10)}` : ""}`),
        ...(g.comments ?? []).map((c) => `comment:${c.id}`),
      ])],
    };
  });

  // open: the last section, while no source closed it — unless a later close superseded it (a legacy summary that
  // never filled the section's Reconciliation)
  const last = [...sections].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.n - b.n).at(-1);
  const lastGroup = last ? groups.find((g) => g.strategy === last) : null;
  let open = null;
  let superseded = [];
  if (lastGroup && !isClosed(lastGroup)) {
    if (closed.some((g) => last.date && dateOf(g) > last.date)) superseded = [last.n];
    else open = last.n;
  }

  const mode = open != null ? "resume" : !out.length ? "first" : out.length >= CAP ? "cap" : "refresh";
  const result = { round: open ?? out.length + 1, mode, closed: out, open, superseded };
  const newestStrategy = sections.length ? [...sections].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.n - b.n).at(-1).path : null;
  const recs = records.slice().sort((a, b) => (a.json?.round ?? 0) - (b.json?.round ?? 0) || String(a.json?.closedAt).localeCompare(String(b.json?.closedAt)));
  result.strategy = newestStrategy;
  result.record = recs.at(-1)?.path ?? null;
  // the newest record's round and its bundle copy: refresh and resume need round ROUND−1's (rounds.md §Round N)
  result.recordRound = recs.at(-1)?.json?.round ?? null;
  result.bundle = recs.at(-1)?.json?.bundle ?? null;

  if (mode === "cap") {
    const per = closed.map((g) => failuresOf(g));
    const rounds = new Map();
    per.forEach((f, i) => { for (const [k, text] of f.sources) { const e = rounds.get(k) ?? { text, at: new Set() }; e.at.add(i); rounds.set(k, e); } });
    result.escalation = {
      rounds: out,
      failed: per.map((f, i) => ({ n: i + 1, items: f.items })),
      repeated: [...rounds.values()].filter((e) => e.at.size > 1).map((e) => e.text),
      to: ESCALATE_TO,
    };
  }
  return result;
}

// ── closing a round: the machine record ──────────────────────────────────────────────────────────────────────────
const VERDICT_SCHEMA = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "verdict.schema.json"), "utf8"));
export const validateVerdict = (verdict) => validate(verdict, VERDICT_SCHEMA);

/** Every `<repo>#<n> @ <hex>` of a Build line, the sha being the first hex after `@`. `PR#n` (the old template's
 *  spelling) names no repo: it is skipped, so `close` refuses the line instead of recording a repo no PR matches. */
export function parseBuild(build) {
  return [...String(build ?? "").matchAll(/([\w.-]+(?:\/[\w.-]+)?)#(\d+)\s*@\s*([0-9a-f]{7,40})(?![0-9a-z])/gi)]
    .filter((m) => !/^PR$/i.test(m[1]))
    .map((m) => ({ repo: m[1], number: Number(m[2]), sha: m[3].toLowerCase() }));
}

/** The R ids of a section whose Reconciliation Result is empty, a dash, or BLOCKED. */
function unresultedOf(md, n) {
  const text = lf(md);
  const starts = [...text.matchAll(/^## Round (\d+)\b/gm)];
  const i = starts.findIndex((m) => Number(m[1]) === n);
  if (i < 0) return [];
  const sec = text.slice(starts[i].index, starts[i + 1]?.index);
  return tableRows(reconBlock(sec))
    .filter((c) => /^R\d+/.test(c[0] ?? "") && (UNRESULTED.test(c[3] ?? "") || /^BLOCKED(?![\p{L}\p{N}_-])/iu.test(c[3] ?? "")))
    .map((c) => /^R\d+/.exec(c[0])[0]);
}

/**
 * The record `rounds/round-<N>.json` that closes a round. `strategyMd` is test-strategy.md; the round it closes is its last
 * section (`round` names it, the last section's own number when omitted); `verdict` is verdict.json; `filed` maps a bug id
 * to the tracker key it was just filed under; `bundlePath` is the stored, outputRoot-relative path of the round's bundle copy;
 * `prior` is an earlier record of the same round (a re-close), whose bug keys are kept.
 */
export function closeRound({ round, strategyMd, verdict, filed = {}, env, closedAt = new Date().toISOString(), bundlePath, prior = null }) {
  const errors = validateVerdict(verdict);
  if (errors.length) throw new Error(`verdict.json is invalid: ${errors.join("; ")}`);
  const sections = strategySections(strategyMd);
  const section = round == null ? sections.at(-1) : sections.find((s) => s.n === round);
  if (!section) throw new Error(round == null ? "test-strategy.md has no `## Round N` section" : `test-strategy.md has no \`## Round ${round}\` section`);
  // a verdict.json left by another round (an interrupted verdict step) must never become this round's record
  if (verdict.round !== section.n) throw new Error(`verdict.json is Round ${verdict.round}'s, not Round ${section.n}'s — dispatch the verdict agent for Round ${section.n}, then close again`);
  const ids = new Set(verdict.bugs.map((b) => b.id));
  for (const id of Object.keys(filed)) if (!ids.has(id)) throw new Error(`--filed ${id}: the verdict has no such bug`);
  // `Build: none` is a round with no product PR (a supported state): build []. Any other line that parses to nothing is
  // refused — a record with no sha and no `none` could not be told apart from a typo, and would count the round twice.
  const build = parseBuild(section.build);
  if (!build.length && !/^none$/i.test(section.build)) throw new Error(`Round ${section.n}'s Build line "${section.build}" names no \`<repo>#<n> @ <sha>\` and is not \`none\` — fix the line, then close again`);
  return {
    round: section.n, env, closedAt, verdict: verdict.verdict,
    build,
    bugs: verdict.bugs.map((b) => ({ ...b, key: filed[b.id] ?? b.key ?? (prior?.round === section.n ? prior.bugs?.find((x) => x?.id === b.id)?.key : null) ?? null })),
    unresulted: unresultedOf(strategyMd, section.n),
    bundle: bundlePath,
  };
}

/**
 * Round N's bundle (Ruling P): round N−1's bundle copy with the delta read's description and acceptance; when the
 * TICKET analyst ran this round, its `acs`; when the CHANGE analyst ran, the delta read's changed, new and unread PRs
 * (`prepare.prs`) as compose builds them (`deploy` is that read's deploy.json) — so every round-N agent and gate, the
 * floors and clause 3 included, reads round N's ACs and change surface from one consistent file. An unchanged PR keeps
 * round N−1's entry.
 */
export function rebuildBundle({ base, delta, ticketOut = null, changeOut = null, prepare = null, deploy = null }) {
  if (!base || typeof base !== "object") throw new Error("the base bundle is not a JSON object");
  if (!delta?.fields || typeof delta.fields !== "object") throw new Error("the delta has no `fields` (description, acceptance)");
  if (ticketOut && !Array.isArray(ticketOut.acs)) throw new Error("the TICKET output has no `acs` list");
  if (changeOut && !Array.isArray(changeOut.prs)) throw new Error("the CHANGE output has no `prs` list");
  if (changeOut && !Array.isArray(prepare?.prs)) throw new Error("a CHANGE output needs the delta read's prepare.json (--prepare)");
  const out = structuredClone(base);
  out.fields = { ...(out.fields ?? {}), description: String(delta.fields.description ?? ""), acceptance: String(delta.fields.acceptance ?? "") };
  if (ticketOut) out.acs = structuredClone(ticketOut.acs);
  if (changeOut) {
    const agent = new Map(changeOut.prs.map((a) => [prKey(a.repo, a.number), a]));
    const dep = new Map((deploy?.prs ?? []).map((d) => [d.ref, d]));
    const prs = out.change?.prs ?? [];
    const gaps = [];
    for (const p of prepare.prs.filter((x) => !x.context_only && (x.gap || x.delta === "changed" || x.delta === "new"))) {
      const ref = p.ref ?? `${p.repo}#${p.number}`;
      let e = prEntry({ ...p, ref }, agent.get(prKey(p.repo, p.number)), dep.get(ref), gaps);
      if (!e) {
        // the analyst left a moved PR out: its diff since the last tested build is unread, so the floors fire on doubt
        const gap = { where: `pr:${ref}`, reason: "not-found", detail: `Round ${delta.round}'s CHANGE output has no entry for this ${p.delta} PR: its diff since the last tested build is unread` };
        gaps.push(gap);
        e = prEntry({ ...p, ref, gap }, undefined, dep.get(ref), gaps);
      }
      const i = prs.findIndex((x) => prKey(x.repo, x.number) === prKey(p.repo, p.number));
      if (i >= 0) prs[i] = e; else prs.push(e);
    }
    out.change = { ...(out.change ?? {}), prs, ...(deploy?.chain_deployed ? { chain_deployed: deploy.chain_deployed } : {}) };
    const listed = new Set((out.gaps ?? []).map((g) => g.where));
    out.gaps = [...(out.gaps ?? []), ...gaps.filter((g) => !listed.has(g.where))];
  }
  // the operator's "not deployed on purpose" decisions: round N−1's, then this round's deploy (a later one wins per PR)
  const excluded = mergeExcluded(base.deploy?.excluded ?? [], deploy?.excluded ?? []);
  if (excluded.length) {
    out.deploy = { excluded };
    const why = new Map(excluded.map((e) => [String(e.pr).toLowerCase(), e.reason]));
    for (const p of out.change?.prs ?? []) {
      const reason = why.get(`${p.repo}#${p.number}`.toLowerCase());
      if (reason !== undefined) Object.assign(p, { deployed: EXCLUDED, deployed_reason: excludedReason(reason) });
    }
  }
  return out;
}

/**
 * What `bundle` does with <WORK>/bundle.json. `stamp` is its sidecar (`{ key, round, acs, change }`, null when absent
 * or its bundle is gone). A bundle already stamped for this ticket's round is kept when there is no analyst output to
 * lay on it (a resume reuses it), and is the base of the rebuild when there is ("layer"), so round N's TICKET acs and
 * CHANGE entries are never replaced by round N−1's. Otherwise round N−1's copy is the base ("write").
 */
export function bundlePlan({ stamp, key, round, ticketOut, changeOut = false }) {
  const mine = !!stamp && stamp.key === key && Number(stamp.round) === Number(round);
  if (!mine) return "write";
  return ticketOut || changeOut ? "layer" : "keep";
}

/** Archive a closed round into <runDir>/rounds/round-<n>/: move its row files, its shared fixtures' id files, checklist
 *  and verdict.json, copy verdict.md, and delete the agents' scratch folders (`scenarios/*.work`, `fixtures/*.work`). */
export function archiveRound({ runDir, n }) {
  const arc = join(runDir, "rounds", `round-${n}`);
  const moved = [], copied = [], removed = [];
  const rowsDir = join(runDir, "scenarios");
  const fixturesDir = join(runDir, "fixtures");
  const listOf = (dir, rel, keep) => (existsSync(dir) ? readdirSync(dir).filter(keep).map((f) => `${rel}/${f}`) : []);
  const rowFiles = listOf(rowsDir, "scenarios", (f) => f.endsWith(".rows.md"));
  // a scratch folder is an agent's working state, never evidence: it goes with the round, so round N+1 starts clean
  for (const rel of [...listOf(rowsDir, "scenarios", (f) => f.endsWith(".work")), ...listOf(fixturesDir, "fixtures", (f) => f.endsWith(".work"))]) {
    rmSync(join(runDir, rel), { recursive: true, force: true });
    removed.push(rel);
  }
  const fixtureFiles = listOf(fixturesDir, "fixtures", (f) => /^F-\d+\.json$/.test(f)); // round N+1 provides its own
  // verdict.json moves: left behind, the next round's `close` could read it as its own
  for (const rel of [...rowFiles, ...fixtureFiles, "testing-checklist.md", "verdict.json"].filter((r) => existsSync(join(runDir, r)))) {
    mkdirSync(dirname(join(arc, rel)), { recursive: true });
    renameSync(join(runDir, rel), join(arc, rel));
    moved.push(rel);
  }
  for (const rel of ["verdict.md"].filter((r) => existsSync(join(runDir, r)))) {
    mkdirSync(arc, { recursive: true });
    copyFileSync(join(runDir, rel), join(arc, rel));
    copied.push(rel);
  }
  return { archive: arc, moved, copied, removed };
}

// ── round N: the delta and the appended section ──────────────────────────────────────────────────────────────────
const asRecord = (r) => (r && typeof r === "object" && "json" in r ? r : { path: null, json: r });
const idNum = (id) => Number(/\d+/.exec(String(id ?? ""))?.[0] ?? 0);
const SEVERITY = ["Medium", "High", "Critical"];
const byRound = (a, b) => (a.round ?? 0) - (b.round ?? 0) || String(a.closedAt).localeCompare(String(b.closedAt));

/** The first non-blank line of a comment body: a Jira v2 string (a wiki heading marker dropped) or a v3 ADF document. */
function firstLine(body) {
  if (typeof body === "string") return (lf(body).split("\n").map((l) => l.trim()).find(Boolean) ?? "").replace(/^h[1-6]\.\s*/i, "");
  const texts = [];
  const walk = (n) => { if (!n || typeof n !== "object") return; if (typeof n.text === "string") texts.push(n.text); for (const c of n.content ?? []) walk(c); };
  for (const blockNode of body?.content ?? []) {
    texts.length = 0;
    walk(blockNode);
    const t = texts.join("").trim();
    if (t) return t.split("\n")[0].trim();
  }
  return "";
}

/** The kept comments of a delta read (prepare's ticket_json) as countRounds signals. */
export function commentSignals(ticket) {
  return (ticket?.fields?.comment?.comments ?? []).map((c) => ({ text: firstLine(c?.body), source: `comment:${c?.id}@${c?.created ?? ""}` })).filter((s) => s.text);
}

/** Every in-scope bug of every record that has a tracker key (filed in its round, or carried as a prior bug), one entry
 *  per bug (B2): a bug declined at human point 2 has no key and is never re-run. A re-observed bug — the same tracker
 *  key, or a bug whose `priorBug` names an entry — joins its first sighting; otherwise `id@round` is the identity.
 *  PB-n in round, then id order. */
export function priorBugsOf(records) {
  const out = [];
  const byKey = new Map(), byPb = new Map(), byId = new Map();
  for (const rec of records.map((r) => asRecord(r).json).filter(Boolean).sort(byRound)) {
    for (const b of (rec.bugs ?? []).filter((x) => x?.scope === "in" && x.key).sort((x, y) => idNum(x.id) - idNum(y.id))) {
      const hit = (b.key && byKey.get(b.key)) || (b.priorBug && byPb.get(b.priorBug)) || byId.get(`${b.id}@${rec.round}`);
      if (hit) {
        for (const f of ["key", "spec", "package"]) hit[f] ??= b[f] ?? null;
        if (SEVERITY.indexOf(b.severity) > SEVERITY.indexOf(hit.severity)) hit.severity = b.severity;
        if (hit.key) byKey.set(hit.key, hit);
        continue;
      }
      const e = { pb: `PB-${out.length + 1}`, key: b.key ?? null, id: b.id, title: b.title, severity: b.severity, foundIn: rec.round ?? null, spec: b.spec ?? null, package: b.package ?? null };
      out.push(e);
      byPb.set(e.pb, e);
      byId.set(`${b.id}@${rec.round}`, e);
      if (e.key) byKey.set(e.key, e);
    }
  }
  return out;
}

const shortBuild = (build) => (build ?? []).map((b) => `${b.repo}#${b.number} @ ${String(b.sha ?? "").slice(0, 8)}`).join(", ") || "none";

/**
 * Round N's delta over `ticket-context prepare --since`'s output. `records` are every round record of the ticket
 * (`{ path, json }` or the bare record), `strategies` / `summaries` what `count` reads, `ticket` the parsed
 * `prepare.ticket_json` (the comments posted after the round closed). A context-only PR is no build; a PR that could
 * not be read (`delta: null`) is not "the same build" — the build is never assumed unread.
 */
export function deltaOf({ records = [], strategies = [], summaries = [], prepare, ticket = null }) {
  if (!prepare?.delta) throw new Error("not a --since delta prepare.json (it has no `delta`)");
  const recs = records.map(asRecord);
  const recount = countRounds({ strategies, records: recs, summaries, signals: commentSignals(ticket) });
  const prs = (prepare.prs ?? []).filter((p) => !p.context_only)
    .map((p) => ({ ref: p.ref ?? `${p.repo}#${p.number}`, repo: p.repo, number: p.number, delta: p.delta ?? null, from: p.from ?? null, to: p.head_sha ?? null }));
  const moved = prs.filter((p) => p.delta === "changed" || p.delta === "new");
  const newest = recs.map((r) => r.json).filter(Boolean).sort(byRound).at(-1) ?? null;
  const comments = Number(prepare.delta.comments ?? 0);
  const acceptanceChanged = !!prepare.delta.acceptance_changed;
  return {
    round: recount.round, mode: recount.mode, ...(recount.escalation ? { escalation: recount.escalation } : {}),
    // no product PR is no build to call the same (`every` holds on an empty list)
    since: prepare.delta.since ?? null, sameBuild: prs.length > 0 && prs.every((p) => p.delta === "unchanged"), prs, comments, acceptanceChanged,
    // the delta read's text, which `bundle` lays over round N−1's bundle copy: round N's BUNDLE, copied by `close`
    fields: { description: String(prepare.fields?.description ?? ""), acceptance: String(prepare.fields?.acceptance ?? "") },
    priorBugs: priorBugsOf(recs), outOfScope: (prepare.delta.bug_status ?? []).map((b) => ({ key: b.key, status: b.status ?? null })),
    carried: newest ? (newest.unresulted ?? []).map((r) => ({ r, round: newest.round })) : [],
    previous: newest ? { round: newest.round, verdict: newest.verdict ?? null, build: shortBuild(newest.build) } : null,
    strategy: recount.strategy ?? null,
    dispatch: { ticket: comments > 0 || acceptanceChanged, change: moved.map((p) => p.ref) },
  };
}

const TBD = "TBD — strategy agent";
const cell = (s) => String(s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
/** Table lines of a block, with their cells (the header and separator rows dropped). */
const rawRows = (text) => text.split("\n").filter((l) => /^\|/.test(l) && !/^[\s|:-]+$/.test(l)).slice(1).map((line) => ({ line, cells: line.split("|").slice(1, -1).map((c) => c.trim()) }));
const blockOf = (sec, heading) => new RegExp(`^### ${heading}[ \\t]*\\n([\\s\\S]*?)(?=\\n### |(?![\\s\\S]))`, "m").exec(sec)?.[1] ?? "";
const RISKS_HEAD = "| R | What a customer would see if this is wrong | Source | L×I | Level |\n|---|---|---|---|---|";
const APPROACH_HEAD = "| R | Technique / approach | Oracle {authority} | Layer · tool | Lane · agent · account | Effort |\n|---|---|---|---|---|---|";
const SCENARIOS_HEAD = "| S | Class | What it does | Bug it hunts | Why likely | Score | Proof | Writes |\n|---|---|---|---|---|---|---|---|";
const PRIOR_HEAD = "| PB | Bug | Severity | Found | Reproduction | R |\n|---|---|---|---|---|---|";
const RECON_HEAD = "| R | Planned | Ran (item ids · charter · lane · case ids) | Result | Deviation — reason |\n|---|---|---|---|---|";

/** A carried Approach row with no valid account (drafted before clause 15) gets a TBD the strategy agent fills. */
const withAccount = ({ line, cells }) => {
  const lane = cells[4] ?? "";
  if (accountExempt(lane) || hasAccount(lane)) return line; // the gate's own test (check-strategy.mjs clause 15)
  return `| ${cells.map((c, i) => (i === 4 ? `${lane} · ${TBD}` : c)).join(" | ")} |`;
};

/** How a prior bug is reproduced (P4): its .spec through the runner, else its package on a browser lane, else nothing. */
function proofOf(b) {
  if (b.spec) return { repro: `spec ${b.spec}`, layer: "spec · Playwright runner", lane: "node · playwright test · spec", effort: "low" };
  if (b.package) return { repro: `package ${b.package}`, layer: "the package's layer · Playwright", lane: `chrome · qa-frontend-expert · ${TBD}`, effort: "medium" };
  return { repro: "none", layer: "—", lane: "none · BLOCKED — no reproduction recorded", effort: "low" };
}

/**
 * test-strategy.md with `## Round <N>` appended (U15, written without asking). Round N−1's text is the returned text's
 * prefix, byte for byte; a last section already numbered N returns the file unchanged. Throws when the last section is
 * neither N nor N−1.
 */
export function appendRound({ strategyMd, delta, env, date, changeMapPath = null }) {
  const md = String(strategyMd);
  const text = lf(md);
  const n = Number(delta?.round);
  const starts = [...text.matchAll(/^## Round (\d+)\b/gm)];
  const last = starts.length ? Number(starts.at(-1)[1]) : null;
  if (last === n) return md;
  if (!Number.isInteger(n) || n < 2 || last !== n - 1) throw new Error(`test-strategy.md's last section is ${last == null ? "none" : `Round ${last}`}; the delta is for Round ${delta?.round}: expected Round ${n - 1}`);
  const prev = text.slice(starts.at(-1).index);
  const p = n - 1;

  const riskRows = rawRows(blockOf(prev, "Risks")).filter((r) => /^R\d+$/.test(r.cells[0] ?? ""));
  const approachRows = rawRows(blockOf(prev, "Approach per risk"));
  const reconIds = rawRows(blockOf(prev, "Reconciliation.*")).map((r) => /^R(\d+)/.exec(r.cells[0] ?? "")?.[1]).filter(Boolean).map(Number);
  let next = Math.max(0, ...riskRows.map((r) => idNum(r.cells[0])), ...reconIds) + 1;

  const risks = [], approach = [], prior = [];
  const carriedText = new Map();
  for (const { r } of delta.carried ?? []) {
    const row = riskRows.find((x) => x.cells[0] === r);
    if (!row) {
      risks.push(`| ${r} | ${TBD} (Round ${p} ${r} is in no Risks row) | carried from Round ${p} ${r} | — | ${TBD} |`);
      approach.push(`| ${r} | ${TBD} | — | — | ${TBD} | — |`);
      continue;
    }
    const [, what = "", source = "", li = "", level = ""] = row.cells;
    const tokens = source.split("·").map((t) => t.trim()).filter((t) => t && !/^carried from Round\b/i.test(t));
    risks.push(`| ${r} | ${what} | ${[...tokens, `carried from Round ${p} ${r}`].join(" · ")} | ${li} | ${level} |`);
    carriedText.set(what, r);
    const prevRow = approachRows.find((x) => x.cells[0] === r);
    approach.push(prevRow ? withAccount(prevRow) : `| ${r} | ${TBD} | — | — | ${TBD} | — |`);
  }
  for (const b of delta.priorBugs ?? []) {
    const what = `${cell(b.title)} is fixed, and nothing next to it broke`;
    const ref = b.key ?? `${b.id} (Round ${b.foundIn})`;
    const proof = proofOf(b);
    let r = carriedText.get(what);
    if (!r) {
      r = `R${next++}`;
      risks.push(`| ${r} | ${what} | ${ref} | — | ${b.severity} |`);
      approach.push(`| ${r} | FLOW · REGRESSION | ${b.key ?? b.id}'s expected result {OBSERVED} | ${proof.layer} | ${proof.lane} | ${proof.effort} |`);
    }
    prior.push(`| ${b.pb} | ${b.key ?? b.id} — ${cell(b.title)} | ${b.severity} | Round ${b.foundIn} | ${proof.repro} | ${r} |`);
  }

  // Round N−1's Artifacts, the Prior bugs row replaced; a decision naming one of its scenarios (S-n) is round N's to write.
  const artifacts = rawRows(blockOf(prev, "Artifacts")).filter((x) => x.cells[0] !== "Prior bugs")
    .map((x) => (/\bS-\d+/.test(x.cells[1] ?? "") ? `| ${x.cells[0]} | ${TBD} |` : x.line));
  const nPrior = (delta.priorBugs ?? []).length;
  artifacts.push(`| Prior bugs | ${nPrior ? `RUN — ${nPrior} bug${nPrior > 1 ? "s" : ""}` : "SKIP — no prior bug"} |`);

  const depth = /^Status:.*?Depth label:[ \t]*(.*)$/m.exec(prev)?.[1].trim() || TBD;
  const build = (delta.prs ?? []).map((x) => `${x.repo}#${x.number} @ ${x.to ?? "?"}`).join(" · ") || "none";
  const pv = delta.previous;
  const section = [
    `## Round ${n} of 3 — ${date}`, "",
    `Status: AUTO (round ${n} refresh, U15) · Depth label: ${depth}`,
    `Blocked: ${TBD}`,
    `Build: ${build} · Stand: ${env} · Deployed: ${TBD} · Previous: Round ${pv?.round ?? p} ${pv?.verdict ?? "?"}, ${pv?.build ?? "none"}`,
    `Floors fired: ${TBD}`,
    `Change map: ${changeMapPath ?? "none"}`, "",
    `**Mission.** ${TBD}`, "",
    "### Inputs", TBD, "",
    "### Risks", RISKS_HEAD, ...risks, "",
    `Project risks: ${TBD}`, "",
    "### Strategy mix", TBD, "",
    "### Approach per risk", APPROACH_HEAD, ...approach, "",
    // No scorer runs in round N: every scenario is `S-n added`, so the runner derives its steps from the row instead of
    // round 1's scenarios.json entry with the same S-n (briefs/scenario-run.md).
    "### Scenarios", SCENARIOS_HEAD, "", `Shared store: ${TBD}`, `Changed rows: ${TBD}`, "",
    "### Prior bugs", PRIOR_HEAD, ...prior, "",
    "### Artifacts", "| Artifact | Decision |", "|---|---|", ...artifacts, "",
    "### Data", TBD, "",
    "### Out of scope", TBD, "",
    "### Criteria", TBD, "",
    "### Amendments", "",
    "### Reconciliation (filled at close-out)", RECON_HEAD, "",
  ];
  const eol = /\r\n/.test(md) ? "\r\n" : "\n";
  return md + (/\n$/.test(md) ? "" : eol) + eol + section.join(eol);
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const posix = (file, root) => { const rel = relative(root, file); return (isAbsolute(rel) || rel.startsWith("..") ? file : rel).split(sep).join("/"); };
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });

/** Every committed version of a file (newest first): `[{ committedAt, text }]`; [] outside a work tree. */
function gitVersions(file) {
  try {
    const cwd = dirname(file);
    const prefix = git(cwd, ["rev-parse", "--show-prefix"]).trim();
    const name = prefix + file.slice(cwd.length + 1).split(sep).join("/");
    return git(cwd, ["log", "--all", "--format=%H%x09%cI", "--", file.slice(cwd.length + 1)]).split("\n").filter(Boolean).map((l) => {
      const [sha, committedAt] = l.split("\t");
      try { return { committedAt, text: git(cwd, ["show", `${sha}:${name}`]) }; } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

function readInputs({ key, runDir, root }) {
  const dirs = new Map();
  for (const r of priorRunDirs({ ticket: key })) dirs.set(resolve(r.dir), r.dir);
  if (runDir) dirs.set(resolve(runDir), runDir);
  const strategies = [], records = [], summaries = [];
  const json = (file, text) => { try { return JSON.parse(text); } catch (e) { throw new Error(`${file}: ${e.message}`); } };
  for (const dir of dirs.values()) {
    const p = (f) => join(dir, f);
    if (existsSync(p("test-strategy.md"))) strategies.push({ path: posix(p("test-strategy.md"), root), md: readFileSync(p("test-strategy.md"), "utf8") });
    const rdir = p("rounds");
    if (existsSync(rdir)) for (const n of readdirSync(rdir).filter((f) => /^round-\d+\.json$/.test(f)).sort()) records.push({ path: posix(join(rdir, n), root), json: json(join(rdir, n), readFileSync(join(rdir, n), "utf8")) });
    if (existsSync(p("summary.json"))) {
      const file = p("summary.json");
      const path = posix(file, root);
      const working = readFileSync(file, "utf8");
      summaries.push({ path, json: json(file, working), committedAt: null });
      for (const v of gitVersions(file)) { try { summaries.push({ path, json: JSON.parse(v.text), committedAt: v.committedAt }); } catch { /* an old, non-JSON version */ } }
    }
  }
  return { strategies, records, summaries };
}

function usage(msg) {
  console.error(`${msg}\nusage: rounds.mjs count --key <KEY> [--run-dir <RUN_DIR>] [--bundle <bundle.json>]\n       rounds.mjs close --key <KEY> --run-dir <RUN_DIR> --bundle <bundle.json> [--filed B-1=VCST-7001,B-2=…]
       rounds.mjs filed --run-dir <RUN_DIR> --bug B-1=VCST-7001
       rounds.mjs delta --key <KEY> --run-dir <RUN_DIR> --prepare <delta prepare.json>
       rounds.mjs bundle --key <KEY> --base <round N−1's bundle copy> --delta <WORK>/delta.json [--prepare <delta prepare.json>] [--ticket-out <ticket.out.json>] [--change-out <change.out.json>]
       rounds.mjs append --run-dir <RUN_DIR> --delta <WORK>/delta.json [--change-map <path>]`);
  process.exit(1);
}

function count(argv, key) {
  const bundlePath = argOf(argv, "bundle");
  let signals = [];
  if (bundlePath !== undefined) {
    try { signals = JSON.parse(readFileSync(bundlePath, "utf8")).signals ?? []; } catch (e) { usage(`${bundlePath}: ${e.message}`); }
  }
  let inputs;
  try { inputs = readInputs({ key, runDir: argOf(argv, "run-dir"), root: outputRoot() }); } catch (e) { console.error(e.message); process.exit(1); }
  const result = countRounds({ ...inputs, signals });
  if (result.bundle) result.bundle = resolve(outputRoot(), result.bundle);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.mode === "cap" ? 2 : 0);
}

const fail = (msg) => { console.error(msg); process.exit(1); };

function close(argv) {
  const runDir = argOf(argv, "run-dir");
  const bundle = argOf(argv, "bundle");
  if (!runDir) usage("--run-dir is required");
  if (!bundle) usage("--bundle is required");
  const filed = {};
  for (const pair of (argOf(argv, "filed") ?? "").split(",").filter(Boolean)) {
    const m = /^(B-\d+)=(.+)$/.exec(pair.trim());
    if (!m) usage(`--filed expects B-<n>=<KEY>[,…], got "${pair}"`);
    filed[m[1]] = m[2];
  }
  const read = (file) => { try { return readFileSync(file, "utf8"); } catch (e) { return fail(`${file}: ${e.message}`); } };
  const strategyFile = join(runDir, "test-strategy.md");
  const verdictFile = join(runDir, "verdict.json");
  const strategyMd = read(strategyFile);
  const n = strategySections(strategyMd).at(-1)?.n;
  if (n == null) fail(`${strategyFile}: no "## Round N" section`);
  const rdir = join(runDir, "rounds");
  if (!existsSync(verdictFile) && existsSync(join(rdir, `round-${n}`, "verdict.json"))) fail(`Round ${n} is already closed: its verdict.json is archived in ${join(rdir, `round-${n}`)}`);
  let verdict;
  try { verdict = JSON.parse(read(verdictFile)); } catch (e) { fail(`${verdictFile}: ${e.message}`); }
  const root = outputRoot();
  const bundleFile = resolve(root, bundle); // a record's `bundle` is stored relative to the output root
  if (!existsSync(bundleFile)) fail(`${bundleFile}: not found`);
  const copy = join(rdir, `round-${n}.bundle.json`);
  const recordFile = join(rdir, `round-${n}.json`);
  let prior = null;
  if (existsSync(recordFile)) { try { prior = JSON.parse(readFileSync(recordFile, "utf8")); } catch { prior = null; } }
  let record;
  try { record = closeRound({ round: n, strategyMd, verdict, filed, env: currentEnv(), bundlePath: posix(copy, root), prior }); } catch (e) { fail(e.message); }
  mkdirSync(rdir, { recursive: true });
  // copied as given: round ≥ 2's BUNDLE is already `rounds.mjs bundle`'s rebuild (round N's text and ACs)
  if (resolve(bundleFile) !== resolve(copy)) copyFileSync(bundleFile, copy);
  writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`);
  let arc;
  try { arc = archiveRound({ runDir, n }); } catch (e) { fail(`archiving round ${n}: ${e.message}`); }
  console.log(JSON.stringify({ record: posix(join(rdir, `round-${n}.json`), root), bundle: record.bundle, round: n, verdict: record.verdict, unresulted: record.unresulted,
    archive: posix(arc.archive, root), moved: arc.moved, removed: arc.removed }));
  process.exit(0);
}

const readJsonFile = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch (e) { return fail(`${file}: ${e.code ?? e.message}`); } };

function filedCmd(argv) {
  const runDir = argOf(argv, "run-dir");
  const pair = argOf(argv, "bug");
  if (!runDir) usage("--run-dir is required");
  const m = /^(B-\d+)=(\S+)$/.exec(String(pair ?? "").trim());
  if (!m) usage(`--bug expects B-<n>=<KEY>, got "${pair ?? ""}"`);
  const file = join(runDir, "verdict.json");
  const verdict = readJsonFile(file);
  const bug = (verdict.bugs ?? []).find((b) => b.id === m[1]);
  if (!bug) fail(`${file}: no bug ${m[1]}`);
  if (bug.key && bug.key !== m[2]) fail(`${file}: ${m[1]} is already filed as ${bug.key}`);
  bug.key = m[2];
  const errors = validateVerdict(verdict);
  if (errors.length) fail(`${file}: ${errors.join("; ")}`);
  writeFileSync(file, `${JSON.stringify(verdict, null, 2)}\n`);
  console.log(JSON.stringify({ bug: m[1], key: m[2] }));
  process.exit(0);
}

function deltaCmd(argv, key) {
  const runDir = argOf(argv, "run-dir");
  const prepPath = argOf(argv, "prepare");
  if (!runDir) usage("--run-dir is required");
  if (!prepPath) usage("--prepare is required (ticket-context prepare --since's prepare.json)");
  const root = outputRoot();
  const prepare = readJsonFile(prepPath);
  if (!prepare?.delta) fail(`${prepPath}: not a --since delta read (no \`delta\`)`);
  // The kept comments are read here and only their first lines become signals; no comment text is printed.
  const ticket = prepare.ticket_json ? readJsonFile(resolve(root, String(prepare.ticket_json))) : null;
  let inputs;
  try { inputs = readInputs({ key, runDir, root }); } catch (e) { fail(e.message); }
  const d = { key, ...deltaOf({ ...inputs, prepare, ticket }) };
  if (d.sameBuild) d.stop = `round ${d.round - 1} already tested this build (P3): no PR changed and none is new — amend that round instead`;
  writeFileSync(join(workDir(key), "delta.json"), `${JSON.stringify(d, null, 2)}\n`);
  const { fields, ...shown } = d; // the ticket's text stays in the file (B3: none reaches the orchestrator)
  console.log(JSON.stringify(shown, null, 2));
  process.exit(d.sameBuild || d.mode === "cap" ? 2 : 0);
}

function bundleCmd(argv, key) {
  const basePath = argOf(argv, "base");
  const deltaPath = argOf(argv, "delta");
  const prepPath = argOf(argv, "prepare");
  if (!basePath) usage("--base is required (count's `bundle`: round N−1's bundle copy)");
  if (!deltaPath) usage("--delta is required (<WORK>/delta.json)");
  const root = outputRoot();
  const delta = readJsonFile(deltaPath);
  if (delta.key != null && delta.key !== key) fail(`${deltaPath} is ${delta.key}'s delta, not ${key}'s`);
  if (!Number.isInteger(Number(delta.round)) || Number(delta.round) < 2) fail(`${deltaPath}: no round ≥ 2 (round ${delta.round})`);
  // the analysts' outputs and deploy.json sit in the delta read's run dir (ticket-context `save`, `merge-change`, `deploy`)
  const prepare = prepPath ? readJsonFile(prepPath) : null;
  const prepDir = prepare ? resolve(String(prepare.run_dir ?? dirname(resolve(prepPath)))) : null; // as ticket-context's own steps resolve it
  const beside = (name) => (prepDir && existsSync(join(prepDir, name)) ? join(prepDir, name) : null);
  const ticketPath = argOf(argv, "ticket-out") ?? beside("ticket.out.json");
  const changePath = argOf(argv, "change-out") ?? beside("change.out.json");
  const deployPath = beside("deploy.json");
  const work = workDir(key);
  const file = join(work, "bundle.json");
  // the round stamp is a sidecar: bundle.schema.json allows no extra top-level key
  const stampFile = join(work, "bundle.round.json");
  let stamp = null;
  if (existsSync(file) && existsSync(stampFile)) { try { stamp = JSON.parse(readFileSync(stampFile, "utf8")); } catch { stamp = null; } }
  const plan = bundlePlan({ stamp, key, round: delta.round, ticketOut: !!ticketPath, changeOut: !!changePath });
  if (plan === "keep") {
    console.error(`kept ${file}: already Round ${delta.round}'s (acs from ${stamp.acs === "ticket" ? "its TICKET analyst" : "the base"}${stamp.change ? ", PRs from its CHANGE analyst" : ""})`);
    console.log(file);
    process.exit(0);
  }
  let bundle;
  try {
    bundle = rebuildBundle({ base: readJsonFile(plan === "layer" ? file : resolve(root, basePath)), delta,
      ticketOut: ticketPath ? readJsonFile(ticketPath) : null, changeOut: changePath ? readJsonFile(changePath) : null,
      prepare, deploy: deployPath ? readJsonFile(deployPath) : null });
  } catch (e) { fail(e.message); }
  const layered = plan === "layer";
  writeFileSync(file, `${JSON.stringify(bundle, null, 2)}\n`);
  writeFileSync(stampFile, `${JSON.stringify({ key, round: Number(delta.round), acs: ticketPath ? "ticket" : layered ? stamp.acs : "base",
    change: !!changePath || (layered && !!stamp.change) })}\n`);
  console.log(file);
  process.exit(0);
}

function appendCmd(argv) {
  const runDir = argOf(argv, "run-dir");
  const deltaPath = argOf(argv, "delta");
  if (!runDir) usage("--run-dir is required");
  if (!deltaPath) usage("--delta is required (<WORK>/delta.json)");
  const delta = readJsonFile(deltaPath);
  if (delta.mode === "cap" || delta.sameBuild) fail(`${deltaPath}: this delta STOPs the run (${delta.mode === "cap" ? "a fourth round" : "the same build"}) — nothing to append`);
  const root = outputRoot();
  const file = join(runDir, "test-strategy.md");
  let src = file;
  // A file with no `## Round` is the `Moved to` pointer an earlier move left: a round back on this folder takes the
  // newest strategy, exactly as a folder with none does.
  if (!existsSync(file) || !/^## Round \d+/m.test(readFileSync(file, "utf8"))) {
    if (!delta.strategy) fail(`${file}: ${existsSync(file) ? "has no `## Round` section" : "not found"}, and the delta names no prior test-strategy.md`);
    src = resolve(root, delta.strategy);
    if (src === resolve(file)) fail(`${file}: has no \`## Round\` section, and it is the newest strategy the delta names`);
  }
  let md;
  try { md = readFileSync(src, "utf8"); } catch (e) { fail(`${src}: ${e.code ?? e.message}`); }
  const cm = argOf(argv, "change-map");
  let out;
  try { out = appendRound({ strategyMd: md, delta, env: currentEnv(), date: new Date().toISOString().slice(0, 10), changeMapPath: cm && existsSync(cm) ? cm : null }); } catch (e) { fail(e.message); }
  mkdirSync(runDir, { recursive: true });
  if (out !== md || src !== file) writeFileSync(file, out);
  // The file moves with the newest round; the older folder keeps one line (rounds.md §Storage).
  if (src !== file) writeFileSync(src, `Moved to ${posix(file, root)} at Round ${delta.round}.\n`);
  console.log(JSON.stringify({ strategy: posix(file, root), round: delta.round, appended: out !== md, moved_from: src !== file ? posix(src, root) : null }));
  process.exit(0);
}

function main() {
  const argv = process.argv.slice(2);
  if (!["count", "close", "filed", "delta", "append", "bundle"].includes(argv[0])) usage(`unknown command "${argv[0] ?? ""}"`);
  if (argv[0] === "append") return appendCmd(argv);
  if (argv[0] === "filed") return filedCmd(argv);
  const key = argOf(argv, "key");
  if (!key || !KEY_RE.test(key)) usage(`--key must be a ticket key, got "${key ?? ""}"`);
  if (argv[0] === "close") close(argv); else if (argv[0] === "delta") deltaCmd(argv, key); else if (argv[0] === "bundle") bundleCmd(argv, key); else count(argv, key);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
