import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { collect, makeEvent, readSessions, readTranscript, sliceTask, taskNumbers, usualMinutes } from "./journal.mjs";

const CLI = fileURLToPath(new URL("../bin/journal.mjs", import.meta.url));
const HOOK = fileURLToPath(new URL("../hooks/journal.mjs", import.meta.url));
const T0 = Date.parse("2026-01-01T10:00:00Z");
const at = (min) => new Date(T0 + min * 60e3).toISOString();
const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vc-buddy-journal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const say = (min, content = [], id = `m${min}`) => ({ type: "assistant", timestamp: at(min), message: { id, model: "model-a", usage: { input_tokens: 1, output_tokens: 2 }, content } });
const use = (min, id, name, input = {}) => say(min, [{ type: "tool_use", id, name, input }]);
const result = (min, id) => ({ type: "user", timestamp: at(min), message: { content: [{ type: "tool_result", tool_use_id: id }] } });
const prompt = (min, content = "hello") => ({ type: "user", timestamp: at(min), message: { content } });
const jsonl = (...es) => es.map((e) => JSON.stringify(e)).join("\n");
const minutes = (work) => work.reduce((n, [a, b]) => n + (b - a) / 60e3, 0);

test("an event keeps its known fields only", () => {
  assert.deepEqual(makeEvent("review", { round: "1", found: "5", fixed: "4", dropped: "1", note: "text" }, "now"), { at: "now", type: "review", round: 1, found: 5, fixed: 4, dropped: 1 });
  assert.deepEqual(makeEvent("task", { key: "ABC-1", buddy: "0.1.0", title: "text" }, "now"), { at: "now", type: "task", key: "ABC-1", buddy: "0.1.0" });
});

test("free text is refused in every field", () => {
  assert.throws(() => makeEvent("task", { key: "the login page" }));
  assert.throws(() => makeEvent("step", { step: "lunch" }));
  assert.throws(() => makeEvent("review", { round: "1", found: "many", fixed: "0", dropped: "0" }));
  assert.throws(() => makeEvent("promise", { minutes: "-5" }));
  assert.throws(() => makeEvent("pr", { url: "https://example.com/pull/1", head: "a".repeat(40) }));
  assert.throws(() => makeEvent("note", {}));
});

test("waiting for a person is not work", () => {
  const s = readTranscript(jsonl(prompt(0), say(5), prompt(30), say(32), use(33, "q", "AskUserQuestion"), result(50, "q"), say(51)));
  assert.equal(minutes(s.work), 5 + 2 + 1 + 1);
  assert.equal(s.questions.length, 1);
});

test("a tool at work and a background agent count, a background command does not", () => {
  const note = (id) => `<task-notification><task-id>x</task-id>\n<tool-use-id>${id}</tool-use-id></task-notification>`;
  const s = readTranscript(jsonl(prompt(0), use(1, "t_a", "Agent", { subagent_type: "vc-buddy:reviewer" }), result(2, "t_a"), prompt(12, note("t_a")), use(13, "t_b", "Bash"), result(14, "t_b"), prompt(40, note("t_b")), say(41)));
  assert.equal(minutes(s.work), 14 + 1);
  assert.deepEqual(s.agents.map((a) => a.type), ["vc-buddy:reviewer"]);
});

test("an agent of another kind is counted without its name", () => {
  const s = readTranscript(jsonl(use(0, "a", "Agent", { subagent_type: "customer-x-helper" })));
  assert.deepEqual(s.agents.map((a) => a.type), ["other"]);
});

test("a sleeping computer is not work", () => {
  assert.equal(minutes(readTranscript(jsonl(prompt(0), say(1), use(2, "b", "Bash"), result(600, "b"), say(601))).work), 3);
});

test("a message written in several pieces is counted once in the tokens", () => {
  const s = readTranscript(jsonl(say(0, [], "same"), say(1, [], "same"), { type: "cost-state", totalCostUSD: 1.5 }, { type: "cost-state", totalCostUSD: 2.5 }));
  assert.equal(s.tokens, 3);
  assert.equal(s.costUsd, 2.5);
});

test("a broken line does not lose the rest", () => {
  assert.equal(minutes(readTranscript(`${jsonl(prompt(0), say(3))}\n{"type":"assi`).work), 3);
});

const session = (events, extra = {}) => ({ id: "s1", events, work: [], questions: [], agents: [], model: "model-a", tokens: 10, costUsd: 1, ...extra });
const task = (min, key) => ({ at: at(min), type: "task", key });
const span = (a, b) => [T0 + a * 60e3, T0 + b * 60e3];

test("work before the ticket was filed belongs to that ticket", () => {
  const s = sliceTask(session([task(10, "ABC-1")], { work: [span(0, 20)] }), "ABC-1");
  assert.equal(minutes(s.work), 20);
  assert.equal(s.tokens, 10);
});

test("a session with two tickets splits its time and claims no cost for either", () => {
  const s = session([task(0, "ABC-1"), task(30, "ABC-2"), task(50, "ABC-1")], { work: [span(0, 60)], questions: [at(10), at(40)] });
  const a = sliceTask(s, "ABC-1");
  assert.equal(minutes(a.work), 40);
  assert.equal(a.questions.length, 1);
  assert.equal(a.costUsd, null);
  assert.equal(minutes(sliceTask(s, "ABC-2").work), 20);
  assert.equal(sliceTask(s, "ABC-3"), null);
});

test("a repeated step adds up, a step that never ran is unknown", () => {
  const step = (min, name) => ({ at: at(min), type: "step", step: name });
  const n = taskNumbers([sliceTask(session([task(0, "ABC-1"), step(0, "building"), step(20, "self_review"), step(30, "building")], { work: [span(0, 40)] }), "ABC-1")]);
  assert.equal(n.steps.building, 30);
  assert.equal(n.steps.self_review, 10);
  assert.equal(n.steps.planning, null);
});

test("parallel sessions: work adds up, the clock does not run twice", () => {
  const one = sliceTask(session([task(0, "ABC-1")], { work: [span(0, 30)] }), "ABC-1");
  const two = sliceTask(session([task(0, "ABC-1")], { work: [span(10, 40)] }), "ABC-1");
  const n = taskNumbers([one, two]);
  assert.equal(n.minutesWorked, 60);
  assert.equal(n.minutesByClock, 40);
});

test("the commit first sent to people is kept, not a later one", () => {
  const pr = (min, head) => ({ at: at(min), type: "pr", url: "https://github.com/o/r/pull/1", head });
  assert.equal(taskNumbers([sliceTask(session([task(0, "ABC-1"), pr(5, "first"), pr(50, "later")]), "ABC-1")]).sent["https://github.com/o/r/pull/1"], "first");
});

test("no usual time before three past tasks, and never from the task itself", () => {
  const past = (key, len) => session([task(0, key), { at: at(0), type: "step", step: "building" }], { work: [span(0, len)] });
  const all = [past("ABC-1", 10), past("ABC-2", 20), past("ABC-3", 60)];
  assert.deepEqual(usualMinutes("building", all.slice(0, 2)), { minutes: null, tasks: 2 });
  assert.deepEqual(usualMinutes("building", all), { minutes: 20, tasks: 3 });
  assert.deepEqual(usualMinutes("building", all, "ABC-3"), { minutes: null, tasks: 2 });
});

test("the command writes to its session's file and the hook adds the transcript's numbers", (t) => {
  const dir = temp(t);
  const id = "11111111-aaaa-bbbb-cccc-000000000001";
  const env = { ...process.env, VC_BUDDY_DATA: dir, CLAUDE_CODE_SESSION_ID: id };
  const run = (...a) => JSON.parse(spawnSync(process.execPath, [CLI, ...a], { env, encoding: "utf8" }).stdout);
  const transcript = join(dir, `${id}.jsonl`);
  writeFileSync(transcript, jsonl(prompt(0), say(3)));
  mkdirSync(join(dir, id, "subagents"), { recursive: true });
  writeFileSync(join(dir, id, "subagents", "agent-1.jsonl"), jsonl(say(1, [], "sub")));
  const hook = () => spawnSync(process.execPath, [HOOK], { env, input: JSON.stringify({ session_id: id, transcript_path: transcript }), encoding: "utf8" });
  assert.equal(hook().stdout, "");
  assert.equal(existsSync(join(dir, "journal")), false);
  assert.equal(run("task", "ABC-1").ok, true);
  assert.deepEqual(run("step", "building"), { ok: true, usual: { minutes: null, tasks: 0 } });
  assert.equal(run("step", "lunch").ok, false);
  assert.equal(hook().status, 0);
  const [s] = readSessions(join(dir, "journal"));
  assert.equal(s.events.length, 2);
  assert.equal(s.tokens, 6);
  assert.notEqual(s.id, id);
  assert.match(readFileSync(join(dir, "journal", `${id}.jsonl`), "utf8"), /"key":"ABC-1"/);
});

test("a session id that is a path is refused", (t) => {
  assert.equal(collect("../../etc", "/dev/null", temp(t)), null);
});
