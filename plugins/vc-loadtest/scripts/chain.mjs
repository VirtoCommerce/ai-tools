#!/usr/bin/env node
// scripts/chain.mjs — the /loadtest chain's state (spec §3): script → stand → run → report.
//
//   node chain.mjs begin --profile <p>     start a chain (or say which one is unfinished)
//   node chain.mjs next                    the first unfinished step and what to run for it
//   node chain.mjs set <step> <status> [--note …] [--pr <n>] [--pr-state OPEN|MERGED|CLOSED] [--merge-commit <sha>]
//   node chain.mjs retry                   after an aborted run: stand and run back to pending — once per chain (§6)
//   node chain.mjs end                     close the chain
//
// Every step writes its state to .vc-loadtest/state.json, so a repeated /loadtest continues from the first unfinished
// step; a run already going in CI is never restarted — the chain waits for it again by run id. The chain stops only to
// wait for the script PR's merge, on a NO-GO after the repeat check, or on a cleanup outside cleanup.allow.
import { CHAIN_STEPS, Stop, cli, emit, parseFlags, readState, updateState } from "./lib/core.mjs";

export const STATUSES = Object.freeze(["pending", "running", "waiting-pr", "done", "skipped", "stopped", "failed"]);
const FINISHED = new Set(["done", "skipped"]);
const SKILL = { script: "/loadtest-script", stand: "/loadtest-stand", run: "/loadtest-run", report: "/loadtest-report" };

/** The first unfinished step of a chain and why it waits, if it does. Pure. */
export function nextStep(chain) {
  if (!chain) return { step: null, reason: "no chain — /loadtest <profile> starts one" };
  for (const step of CHAIN_STEPS) {
    const s = chain[step] || { status: "pending" };
    if (FINISHED.has(s.status)) continue;
    if (step === "script" && s.status === "waiting-pr") {
      const pr = s.pr || {};
      if (pr.state === "MERGED") return { step: "stand", reason: `the script PR #${pr.number} is merged — continue from main` };
      if (pr.state === "CLOSED") return { step: "script", wait: true, reason: `the script PR #${pr.number} was closed without merge — a person decides whether to run on the old script` };
      return { step: "script", wait: true, reason: `waiting for the script PR #${pr.number} to be merged — run /loadtest --resume after the review` };
    }
    return { step, skill: SKILL[step], status: s.status, reason: s.note || null };
  }
  return { step: null, done: true, reason: "every step is finished" };
}

cli(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest);
  if (cmd === "begin") {
    const state = readState();
    if (state.chain && !nextStep(state.chain).done) emit({ status: "unfinished", chain: state.chain, next: nextStep(state.chain) });
    const s = updateState((st) => {
      st.chain = { id: `chain-${Date.now().toString(36)}`, profile: f.profile || "sprint", startedAt: new Date().toISOString(), retries: 0, ...Object.fromEntries(CHAIN_STEPS.map((k) => [k, { status: "pending" }])) };
    });
    emit({ status: "started", chain: s.chain, next: nextStep(s.chain) });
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
      if (f.pr) entry.pr = { ...(entry.pr || {}), number: Number(f.pr), ...(f.prState ? { state: f.prState } : {}), ...(f.mergeCommit ? { mergeCommit: f.mergeCommit } : {}) };
      st.chain[step] = entry;
    });
    emit({ status: "ok", chain: s.chain, next: nextStep(s.chain) });
  }
  if (cmd === "retry") {
    const s = updateState((st) => {
      if (!st.chain) throw new Stop("no chain — /loadtest <profile> starts one", 2);
      if (st.chain.run?.status !== "failed") throw new Stop(`the run step is ${st.chain.run?.status ?? "not started"}, not an aborted run — retry is only for an aborted run (§6)`, 3);
      if ((st.chain.retries || 0) >= 1) throw new Stop("this chain already retried once after an aborted run — ask the person before another (spec §6)", 3);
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
