#!/usr/bin/env node
// scripts/chain.mjs — the /loadtest chain's state (spec §3): script → stand → run → report.
//
//   node chain.mjs begin --sprint NN-NN [--profile <p>]  start the sprint's chain on loadtest/sprint-NN-NN (made and
//                                          pushed, or continued from origin), or say which chain is unfinished
//   node chain.mjs next                    the first unfinished step and what to run for it
//   node chain.mjs set <step> <status> [--note …]
//   node chain.mjs retry                   after an aborted run: stand and run back to pending — once per chain (§6)
//   node chain.mjs end                     close the chain
//
// Every step writes its state to .vc-loadtest/state.json, so a repeated /loadtest continues from the first unfinished
// step; a run already going in CI is never restarted — the chain waits for it again by run id. No step asks a person
// (spec §3a, D-014): the chain ends in a report — official (PASS / DEGRADED / FAIL, merged by the harness's
// loadtest-gate), INCONCLUSIVE (not merged), or a blocked report (blocked-product / blocked-debug: no run at all).
import { pathToFileURL } from "node:url";
import { sprintBranch, SPRINT_RE } from "./lib/branch-rules.mjs";
import { CHAIN_STEPS, Stop, cli, emit, outputRoot, parseFlags, readState, updateState } from "./lib/core.mjs";
import { beginSprint, defaultFixDeps } from "./script-check/fix.mjs";

export const STATUSES = Object.freeze(["pending", "running", "done", "skipped", "blocked", "stopped", "failed"]);
const FINISHED = new Set(["done", "skipped"]);
const SKILL = { script: "/loadtest-script", stand: "/loadtest-stand", run: "/loadtest-run", report: "/loadtest-report" };

/** The first unfinished step of a chain and why it waits, if it does. Pure. */
export function nextStep(chain) {
  if (!chain) return { step: null, reason: "no chain — /loadtest <profile> starts one" };
  for (const step of CHAIN_STEPS) {
    const s = chain[step] || { status: "pending" };
    if (FINISHED.has(s.status)) continue;
    // A blocked script (a stopping finding, or the debug smoke failed three times): no stand, no run — the report.
    if (step === "script" && s.status === "blocked") return { step: "report", skill: SKILL.report, blocked: true, reason: s.note || "the script step is blocked — /loadtest-report writes the blocked report; no run is made" };
    return { step, skill: SKILL[step], status: s.status, reason: s.note || null };
  }
  return { step: null, done: true, reason: "every step is finished" };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) cli(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest);
  if (cmd === "begin") {
    const state = readState();
    if (!SPRINT_RE.test(String(f.sprint || ""))) throw new Stop("begin needs --sprint NN-NN (the sprint branch is loadtest/sprint-NN-NN)", 2);
    if (state.chain && !nextStep(state.chain).done) {
      if (state.chain.sprint && state.chain.sprint !== f.sprint) throw new Stop(`the chain of sprint ${state.chain.sprint} is unfinished — finish it (/loadtest) or end it (chain.mjs end) before sprint ${f.sprint}`, 3);
      emit({ status: "unfinished", chain: state.chain, next: nextStep(state.chain) });
    }
    const b = beginSprint(f.sprint, defaultFixDeps(outputRoot()));
    const s = updateState((st) => {
      st.chain = { id: `chain-${Date.now().toString(36)}`, sprint: f.sprint, branch: sprintBranch(f.sprint), branchSha: b.sha, profile: f.profile || "sprint", startedAt: new Date().toISOString(), retries: 0, ...Object.fromEntries(CHAIN_STEPS.map((k) => [k, { status: "pending" }])) };
    });
    emit({ status: "started", branch: b.branch, created: b.created, chain: s.chain, next: nextStep(s.chain) });
  }
  if (cmd === "next") {
    const state = readState();
    emit({ status: "ok", chain: state.chain, next: nextStep(state.chain) });
  }
  if (cmd === "set") {
    const [step, status] = f._;
    if (!CHAIN_STEPS.includes(step)) throw new Stop(`step must be one of ${CHAIN_STEPS.join(", ")}`, 3);
    if (!STATUSES.includes(status)) throw new Stop(`status must be one of ${STATUSES.join(", ")}`, 3);
    const s = updateState((st) => {
      if (!st.chain) throw new Stop("no chain — /loadtest <profile> starts one", 2);
      const entry = { ...(st.chain[step] || {}), status, at: new Date().toISOString() };
      if (f.note) entry.note = f.note;
      st.chain[step] = entry;
    });
    emit({ status: "ok", chain: s.chain, next: nextStep(s.chain) });
  }
  if (cmd === "retry") {
    const s = updateState((st) => {
      if (!st.chain) throw new Stop("no chain — /loadtest <profile> starts one", 2);
      if (st.chain.run?.status !== "failed") throw new Stop(`the run step is ${st.chain.run?.status ?? "not started"}, not an aborted run — retry is only for an aborted run (§6)`, 3);
      if ((st.chain.retries || 0) >= 1) throw new Stop("this chain already retried once after an aborted run — the second abort is reported as INCONCLUSIVE (not merged); /loadtest-report (spec §6, §3a)", 3);
      st.chain.retries = (st.chain.retries || 0) + 1;
      st.chain.stand = { status: "pending", note: "retry after an aborted run: prepare the stand again" };
      // No runId: the aborted run is not resumed. Its id goes to the retry, so the report amends the same comment (§7.2).
      st.chain.retryOf = st.chain.run?.runId || st.lastRunId || null;
      st.chain.run = { status: "pending", note: `retry ${st.chain.retries}` };
    });
    emit({ status: "ok", chain: s.chain, next: nextStep(s.chain) });
  }
  if (cmd === "end") {
    const s = updateState((st) => {
      if (st.chain) st.history = [...(st.history || []).slice(-19), { ...st.chain, endedAt: new Date().toISOString() }];
      st.chain = null;
    });
    emit({ status: "ended", previous: s.history?.slice(-1)[0] ?? null });
  }
  throw new Stop("usage: chain.mjs <begin|next|set|retry|end> …", 3);
});
