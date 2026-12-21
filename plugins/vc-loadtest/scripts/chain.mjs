#!/usr/bin/env node
// scripts/chain.mjs — the /loadtest chain's state: script → data (the stand) → run → report.
//
//   node chain.mjs begin --sprint NN-NN [--profile <p>]   start the sprint's chain (the profile of its run: sprint by
//                                                         default), or say which step of the open chain is next
//   node chain.mjs next                                   the first unfinished step and what to run for it
//   node chain.mjs set <step> <status> [--note …]         record a step's outcome
//   node chain.mjs end                                    close the chain
//
// The state lives in .vc-loadtest/state.json `chain`, so a repeated /loadtest continues from the first unfinished
// step; a run already going in CI is never restarted (/loadtest-run --resume waits for it again by id).
import { pathToFileURL } from "node:url";
import { SPRINT_RE } from "./lib/branch-rules.mjs";
import { CHAIN_STEPS, Stop, cli, emit, outputRoot, parseFlags, readState, updateState } from "./lib/core.mjs";

export const STATUSES = Object.freeze(["pending", "running", "done", "skipped", "blocked", "stopped", "failed"]);
const FINISHED = new Set(["done", "skipped"]);
const SKILL = { script: "/loadtest-script", data: "/loadtest-data", run: "/loadtest-run", report: "/loadtest-report" };

/** The first unfinished step of a chain and why it waits, if it does. Pure. */
export function nextStep(chain) {
  if (!chain) return { step: null, reason: "no chain — /loadtest <NN-NN> starts one" };
  // An aborted run used the stand after it was prepared: the retry needs /loadtest-data again first (its own `at`
  // later than the failed run's says it was done).
  const rerunData = chain.run?.status === "failed" && chain.data?.status === "done" && !(String(chain.data?.at || "") > String(chain.run?.at || ""));
  for (const step of CHAIN_STEPS) {
    const s = step === "data" && rerunData ? { status: "pending", note: "the aborted run used the stand — prepare it again before the retry" } : chain[step] || { status: "pending" };
    if (FINISHED.has(s.status)) continue;
    if (step === "script" && s.status === "blocked") return { step: null, blocked: true, reason: s.note || "the script step is blocked: no run is made — the before/after page says why" };
    return { step, skill: SKILL[step], status: s.status, reason: s.note || null };
  }
  return { step: null, done: true, reason: "every step is done — chain.mjs end closes the chain" };
}

function begin(flags) {
  if (!SPRINT_RE.test(String(flags.sprint || ""))) throw new Stop("begin needs --sprint NN-NN (e.g. 26-25)", 3);
  const state = readState();
  const open = state.chain && !state.chain.endedAt ? state.chain : null;
  if (open) {
    if (open.sprint !== flags.sprint) throw new Stop(`the chain of sprint ${open.sprint} is not finished — finish it, or chain.mjs end`, 3);
    return { status: "continuing", sprint: open.sprint, profile: open.profile, ...nextStep(open) };
  }
  const chain = { id: `chain-${Date.now().toString(36)}`, sprint: flags.sprint, profile: flags.profile || "sprint", startedAt: new Date().toISOString(), script: { status: "pending" }, data: { status: "pending" }, run: { status: "pending" }, report: { status: "pending" } };
  updateState((s) => { s.chain = chain; });
  return { status: "started", sprint: chain.sprint, profile: chain.profile, ...nextStep(chain) };
}

function set(flags) {
  const [step, status] = flags._;
  if (!CHAIN_STEPS.includes(step)) throw new Stop(`step must be one of ${CHAIN_STEPS.join(", ")}`, 3);
  if (!STATUSES.includes(status)) throw new Stop(`status must be one of ${STATUSES.join(", ")}`, 3);
  const s = updateState((st) => {
    if (!st.chain || st.chain.endedAt) throw new Stop("no open chain — chain.mjs begin --sprint NN-NN", 2);
    st.chain[step] = { ...(st.chain[step] || {}), status, note: flags.note || null, at: new Date().toISOString() };
  });
  return { status: "ok", step, stepStatus: status, ...nextStep(s.chain) };
}

function end() {
  const s = updateState((st) => {
    if (!st.chain || st.chain.endedAt) throw new Stop("no open chain", 2);
    st.chain.endedAt = new Date().toISOString();
  });
  return { status: "ended", chain: s.chain.id, sprint: s.chain.sprint };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  cli(async () => {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest);
    if (cmd === "begin") return emit(begin(flags));
    if (cmd === "next") return emit({ status: "ok", ...nextStep(readState(outputRoot()).chain) });
    if (cmd === "set") return emit(set(flags));
    if (cmd === "end") return emit(end());
    throw new Stop("usage: chain.mjs <begin|next|set|end> …", 3);
  });
}
