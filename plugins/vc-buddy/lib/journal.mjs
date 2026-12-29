// The task journal: what the flow did and when, for the task report and for time estimates. One append-only file per
// session, so parallel sessions never write to the same one; a `task` event says which ticket the events after it
// belong to. Fixed fields only, no free text: the session files are published to a public repository.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { median } from "./metrics.mjs";
import { statePath } from "./state.mjs";

export const STEPS = ["planning", "building", "showing", "self_review", "pull_request", "remarks", "deployment", "testing"];
export const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
// The rules of the flow a hook stops.
const RULES = ["review_before_yes", "ready_before_review", "many_questions", "foreign_merge"];
const MINUTE = 60e3;
// A longer silence inside a turn is a sleeping computer, not work.
const LONGEST_STEP = 60 * MINUTE;

export const journalDir = (env = process.env) => join(dirname(statePath(env)), "journal");
const SESSION = /^[\w-]{8,64}$/;
const count = (v, name) => {
  const n = Number(v);
  if (!/^\d{1,5}$/.test(String(v ?? "")) || !Number.isInteger(n)) throw new Error(`${name} must be a whole number: ${v}`);
  return n;
};

// The event as it is stored, or an error: what is not a known field never reaches the file.
export function makeEvent(type, a = {}, at = new Date().toISOString()) {
  if (type === "task") {
    if (!KEY.test(a.key ?? "")) throw new Error(`not a ticket key: ${a.key}`);
    return { at, type, key: a.key, buddy: /^[\w.-]{1,30}$/.test(a.buddy ?? "") ? a.buddy : null };
  }
  if (type === "step") {
    if (!STEPS.includes(a.step)) throw new Error(`not a step (${STEPS.join(", ")}): ${a.step}`);
    return { at, type, step: a.step };
  }
  if (type === "review") return { at, type, round: count(a.round, "round"), found: count(a.found, "found"), fixed: count(a.fixed, "fixed"), dropped: count(a.dropped, "dropped") };
  if (type === "blocked") {
    if (!RULES.includes(a.rule)) throw new Error(`not a rule: ${a.rule}`);
    return { at, type, rule: a.rule };
  }
  if (type === "promise") return { at, type, minutes: count(a.minutes, "minutes") };
  if (type === "pr") {
    const m = String(a.url ?? "").match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/);
    if (!m || !/^[0-9a-f]{40}$/.test(a.head ?? "")) throw new Error(`not a pull request and its commit: ${a.url} ${a.head}`);
    return { at, type, url: a.url, head: a.head };
  }
  throw new Error(`not a journal event: ${type}`);
}

export function append(session, event, dir = journalDir()) {
  if (!SESSION.test(session ?? "")) throw new Error("no session id: run this inside a Claude Code session");
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${session}.jsonl`), `${JSON.stringify(event)}\n`);
}

// A hook stopped the session: kept only in a session that has a journal, and never an error.
export function logBlocked(session, rule, dir = journalDir()) {
  try {
    if (SESSION.test(session ?? "") && existsSync(join(dir, `${session}.jsonl`))) append(session, makeEvent("blocked", { rule }), dir);
  } catch {
    // the journal is never in the way
  }
}

const lines = (text) => text.split("\n").flatMap((l) => {
  try {
    return l.trim() ? [JSON.parse(l)] : [];
  } catch {
    // a line cut short by a crash or still being written
    return [];
  }
});

// What a session's transcript says about it: when the agent worked, what it asked, whom it started, what it used.
// A wait for a person (a prompt, an answer to a question) or for a background command is not work; a wait for a
// background agent is.
export function readTranscript(text) {
  const work = [];
  const questions = [];
  const agents = [];
  const tools = new Map();
  const tokens = new Map();
  const models = new Map();
  let prev = null;
  let costUsd = null;
  for (const e of lines(text)) {
    if (e.type === "cost-state" && typeof e.totalCostUSD === "number") costUsd = e.totalCostUSD;
    if ((e.type !== "user" && e.type !== "assistant") || !e.timestamp || e.isSidechain) continue;
    const at = Date.parse(e.timestamp);
    const content = Array.isArray(e.message?.content) ? e.message.content : [];
    let working = e.type === "assistant";
    if (e.type === "assistant") {
      const { id, model, usage } = e.message ?? {};
      if (id && usage) tokens.set(id, usage);
      if (id && model && !model.startsWith("<")) models.set(id, model);
      for (const c of content) {
        if (c.type !== "tool_use") continue;
        tools.set(c.id, c.name);
        if (c.name === "AskUserQuestion") questions.push(e.timestamp);
        if (c.name === "Agent" || c.name === "Task") agents.push({ at: e.timestamp, type: /^vc-buddy:[\w-]+$/.test(c.input?.subagent_type ?? "") ? c.input.subagent_type : "other" });
      }
    } else {
      const results = content.filter((c) => c.type === "tool_result");
      if (results.length) working = !results.some((c) => ["AskUserQuestion", "ExitPlanMode"].includes(tools.get(c.tool_use_id)));
      else {
        const id = String(e.message?.content ?? "").match(/<task-notification>[\s\S]*?<tool-use-id>([\w-]+)</)?.[1];
        working = ["Agent", "Task"].includes(tools.get(id));
      }
    }
    if (prev !== null && working && at > prev && at - prev <= LONGEST_STEP) {
      const last = work.at(-1);
      if (last && last[1] === prev) last[1] = at;
      else work.push([prev, at]);
    }
    prev = Math.max(prev ?? at, at);
  }
  return { work, questions, agents, model: mostFrequent([...models.values()]), tokens: sumTokens([...tokens.values()]), costUsd };
}

const mostFrequent = (xs) => {
  const n = new Map();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};
const sumTokens = (us) => us.reduce((n, u) => n + (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), 0);

const readOr = (file, or) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return or;
  }
};

// Keeps what the transcript says next to the session's journal: Claude deletes old transcripts.
export function collect(session, transcript, dir = journalDir()) {
  if (!SESSION.test(session ?? "") || !existsSync(join(dir, `${session}.jsonl`))) return null;
  const text = readOr(transcript, null);
  if (text === null) return null;
  const stats = readTranscript(text);
  const agentsDir = join(transcript.replace(/\.jsonl$/, ""), "subagents");
  if (existsSync(agentsDir)) {
    for (const f of readdirSync(agentsDir).filter((n) => n.endsWith(".jsonl"))) {
      stats.tokens += sumTokens([...new Map(lines(readOr(join(agentsDir, f), "")).filter((e) => e.message?.id && e.message.usage).map((e) => [e.message.id, e.message.usage])).values()]);
    }
  }
  const file = join(dir, `${session}.stats.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ transcript, ...stats }));
  renameSync(`${file}.tmp`, file);
  return stats;
}

export const sessionHash = (session) => createHash("sha256").update(session).digest("hex").slice(0, 12);

// Every session of this machine, named by a hash: the id itself never leaves it.
export function readSessions(dir = journalDir()) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => {
    const id = basename(f, ".jsonl");
    const stats = JSON.parse(readOr(join(dir, `${id}.stats.json`), "null"));
    return { id: sessionHash(id), events: lines(readOr(join(dir, f), "")), work: [], questions: [], agents: [], model: null, tokens: null, costUsd: null, ...stats };
  });
}

// The part of a session that belongs to one ticket. What came before the session's first ticket is that ticket's: a
// task from plain words starts before its ticket is filed.
export function sliceTask(session, key) {
  const marks = session.events.filter((e) => e.type === "task");
  if (!marks.some((m) => m.key === key)) return null;
  const spans = [];
  for (let i = 0; i < marks.length; i++) {
    if (marks[i].key !== key) continue;
    spans.push([i === 0 ? -Infinity : Date.parse(marks[i].at), marks[i + 1] ? Date.parse(marks[i + 1].at) : Infinity]);
  }
  const inside = (at) => spans.some(([a, b]) => Date.parse(at) >= a && Date.parse(at) < b);
  const whole = marks.every((m) => m.key === key);
  return {
    id: session.id,
    events: session.events.filter((e) => inside(e.at)),
    work: clip(session.work, spans),
    questions: session.questions.filter(inside),
    agents: session.agents.filter((a) => inside(a.at)),
    model: session.model,
    // Tokens and cost are counted per session: a session with several tickets cannot say which one used them.
    tokens: whole ? session.tokens : null,
    costUsd: whole ? session.costUsd : null,
  };
}

const clip = (work, spans) => work.flatMap(([a, b]) => spans.map(([x, y]) => [Math.max(a, x), Math.min(b, y)]).filter(([x, y]) => y > x));
const total = (work) => work.reduce((n, [a, b]) => n + b - a, 0);
const union = (work) => {
  let end = -Infinity;
  let n = 0;
  for (const [a, b] of [...work].sort((p, q) => p[0] - q[0])) {
    n += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  return n;
};
const minutes = (ms) => Math.round(ms / MINUTE);

// The numbers of one ticket from all its session slices. Null means the journal does not say.
export function taskNumbers(slices) {
  const steps = Object.fromEntries(STEPS.map((s) => [s, null]));
  for (const s of slices) {
    const marks = s.events.filter((e) => e.type === "step");
    marks.forEach((m, i) => {
      const span = [Date.parse(m.at), marks[i + 1] ? Date.parse(marks[i + 1].at) : Infinity];
      steps[m.step] = (steps[m.step] ?? 0) + total(clip(s.work, [span]));
    });
  }
  const events = slices.flatMap((s) => s.events).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const rounds = events.filter((e) => e.type === "review");
  const promises = events.filter((e) => e.type === "promise");
  const all = slices.flatMap((s) => s.work);
  const sum = (xs) => (xs.length && xs.every((x) => typeof x === "number") ? xs.reduce((a, b) => a + b, 0) : null);
  return {
    steps: Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, v === null ? null : minutes(v)])),
    minutesWorked: all.length ? minutes(total(all)) : null,
    minutesByClock: all.length ? minutes(union(all)) : null,
    promisedMinutes: sum(promises.map((p) => p.minutes)),
    review: rounds.length ? { rounds: rounds.length, found: sum(rounds.map((r) => r.found)), fixed: sum(rounds.map((r) => r.fixed)), dropped: sum(rounds.map((r) => r.dropped)) } : null,
    questions: slices.length ? slices.reduce((n, s) => n + s.questions.length, 0) : null,
    agents: slices.length ? slices.reduce((n, s) => n + s.agents.length, 0) : null,
    tokens: sum(slices.map((s) => s.tokens)),
    costUsd: sum(slices.map((s) => s.costUsd)),
    buddy: events.filter((e) => e.type === "task" && e.buddy).at(-1)?.buddy ?? null,
    model: mostFrequent(slices.map((s) => s.model).filter(Boolean)),
    // The commit each pull request had when it first went to people: a later force push would lose it.
    sent: Object.fromEntries([...events].reverse().filter((e) => e.type === "pr").map((e) => [e.url, e.head])),
  };
}

export const taskKeys = (sessions) => [...new Set(sessions.flatMap((s) => s.events.filter((e) => e.type === "task").map((e) => e.key)))];

// How long a step usually takes, from past tasks. Fewer than three tasks say nothing.
export function usualMinutes(step, sessions, except = null) {
  const past = taskKeys(sessions).filter((k) => k !== except).map((k) => taskNumbers(sessions.map((s) => sliceTask(s, k)).filter(Boolean)).steps[step]).filter((m) => m);
  return { minutes: past.length >= 3 ? Math.round(median(past)) : null, tasks: past.length };
}
