#!/usr/bin/env node
// scripts/derive-thresholds.mjs — the §7.4a starting numbers and the per-operation thresholds, derived from the
// migrated legacy line (spec §7.4a, §10 q1; VCST-6058 merged into VCST-6059). It PROPOSES: it prints a model.json
// patch for the harness owner to approve in a PR and writes nothing into the harness (test-data.md GOLDEN RULE: the
// numbers come from the data, never typed in).
//
//   node "$pluginRoot/scripts/derive-thresholds.mjs" [--from <export dir>] [--model <model.json>] [--band-min 2]
//
// Source: the history's `legacy-sprint-closed` line (after migrate-legacy.mjs), or an export folder (--from). No data
// ⇒ it says so and exits 2. The rules, in the order they are applied:
//   1. Band. Only runs of the latest run length: |durationMin − the newest run's| ≤ --band-min (default 2 minutes,
//      printed with the result). The run length changed 136 → 141 → 151 min in January 2026 (§7.6): different load.
//   2. Candidates C0: complete runs with no environment-data and no script errors (the parameter-free part of the
//      clean-run rule). Robust outliers are flagged as median ± 3 × 1.4826 × MAD (the usual scaled-MAD rule).
//   3. (after 4) minOrdersPct = floor(100 × min / max) of the remaining completed orders, low order outliers removed: the lowest
//      normal order count relative to the highest, so a baseline anywhere in the normal range still admits every
//      normal run (26-19's 114 against 148–172 is the outlier it must catch).
//   4. (applied first) cleanErrorLimit = the largest (infrastructure + network errors) / requests of the candidates
//      left after removing the high outliers and then the order outliers of 3, rounded up to two significant digits
//      ("about 12 per 420,000", §7.4a). A rate.
//   5. Clean set C = C0 without the outliers of 3 and 4.
//   6. minSamples = 1 + the largest per-run count of the checkout steps: the operations that appear only in the
//      steps of the order-creating group that no other group has (model.json requestMap). ES collapses sub-names
//      (AddOrUpdateCartPayment_*), so a collapsed count is divided by the number of live sub-names it stands for.
//      Whole-run counts are a little above plateau counts: the rule errs towards "few measurements".
//   7. minEffectPct / minEffectMs: for every clean run with 3 clean predecessors, each operation's p95 minus the
//      median of the predecessors' p95 (the DEGRADED base). minEffectPct = ceil of the largest positive percentage
//      among the slower half of the operations (by median p95), minEffectMs = ceil of the largest positive
//      millisecond deviation among the faster half — together no clean run of the band would have been DEGRADED.
//      Fewer than 4 clean runs, a half with no operation, or no positive deviation ⇒ null (not derived).
//   8. standErrorLimit = the largest per-operation environment-data share among C0 — 0 by construction; the shares
//      of the runs that do have environment-data errors are printed beside it for the owner's decision.
//   9. Thresholds (from the base, never from a single previous run): base_op = the median p95 of the last 3 clean
//      runs; headroom_op = the op's worst clean p95 / base_op, rounded up to 0.01 (per operation: a run-wide offset
//      like GetMenu's 20 ↔ 100 ms must not widen every other operation); p95Ms = ceil(base_op × headroom_op), and
//      above the worst clean p95 (k6 compares with <), for operations with ≥ minSamples measurements. errorRate_op = (the most errors the operation
//      had in a clean run + 1) / its fewest samples in a clean run — one more error than any clean run, at the lowest
//      volume; never 0, which k6 could not meet. Overall errorRate likewise on the run totals. Overall p95Ms = the
//      slowest per-operation p95 of any clean run (+1 ms): ES has no overall p95 and percentiles never combine, but a
//      mixture's p95 cannot exceed its slowest component's — an upper bound, to be replaced from the first clean
//      MVP baseline.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readJson } from "./lib/core.mjs";
import { History, LEGACY_LINE } from "./lib/history.mjs";
import { readExport } from "./lib/legacy.mjs";
import { extractAny } from "./lib/summary.mjs";
import { classErrors } from "./lib/verdict.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const middle = (vals) => {
  const v = vals.filter(isNum).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2) - (v.length % 2 === 0 ? 1 : 0)] : null;
};
const med = (vals) => {
  const v = vals.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
function madBounds(vals) {
  const m = med(vals);
  const mad = med(vals.map((v) => Math.abs(v - m))) * 1.4826;
  return { low: m - 3 * mad, high: m + 3 * mad, median: m, mad };
}
const up2 = (v) => {
  if (!isNum(v) || v <= 0) return 0;
  const e = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.ceil(v / e) * e;
};

/** The entries of the legacy sprint line: [{ run, summary, signatures }], oldest first. */
function legacyEntries(flags, root) {
  if (flags.from) {
    const dir = resolve(root, flags.from);
    if (!existsSync(dir)) throw new Stop(`${dir} does not exist`, 3);
    return readExport(dir).runs.filter((r) => r.run.line === LEGACY_LINE).map((r) => ({ run: r.run, summary: r.judged, signatures: r.signatures }));
  }
  const history = new History({ root });
  history.sync();
  return history.runs(LEGACY_LINE).map((f) => ({ run: f.run, summary: f.summary ? extractAny(f.summary) : null, signatures: f.signatures }));
}

/** Operations only the order-creating group's own steps call (the checkout steps), from model.json. */
function checkoutOps(model) {
  const groups = Object.values(model?.groups || {});
  const creator = groups.find((g) => g.orders === "creates");
  if (!creator) return [];
  const otherSteps = new Set(groups.filter((g) => g !== creator).flatMap((g) => Object.keys(g.requestMap || {})));
  const elsewhere = new Set(groups.flatMap((g) => Object.entries(g.requestMap || {}).filter(([step]) => g !== creator || otherSteps.has(step)).flatMap(([, ops]) => ops)));
  const own = Object.entries(creator.requestMap || {}).filter(([step]) => !otherSteps.has(step)).flatMap(([, ops]) => ops);
  return [...new Set(own.filter((op) => !elsewhere.has(op)))];
}

/** Legacy (collapsed) name → the live names it stands for, from the model's request maps. */
function liveNames(model, legacyOps) {
  const live = [...new Set(Object.values(model?.groups || {}).flatMap((g) => Object.values(g.requestMap || {}).flat()))];
  const map = {};
  for (const l of legacyOps) {
    const subs = live.filter((n) => n === l || (n.startsWith(`${l}_`) && !legacyOps.includes(n)));
    map[l] = subs.length ? subs : [l];
  }
  return map;
}

export function derive(entries, model, { bandMin = 2 } = {}) {
  const sprint = entries.filter((e) => e.summary && e.run.status === "complete");
  if (!sprint.length) return null;
  const latest = sprint.at(-1).run.durationMin;
  const band = isNum(latest) ? sprint.filter((e) => isNum(e.run.durationMin) && Math.abs(e.run.durationMin - latest) <= bandMin) : sprint;
  const excluded = [];
  const c0 = band.filter((e) => {
    const by = e.signatures?.byClass || {};
    if (by["environment-data"] > 0 || by.script > 0) {
      excluded.push({ runId: e.run.runId, reason: `${by["environment-data"] || 0} environment-data, ${by.script || 0} script error(s)` });
      return false;
    }
    return true;
  });
  // 4 before 3: a run with many dropped connections must not widen the orders range it may itself be low in.
  const restRate = (e) => ((e.signatures?.byClass?.infrastructure || 0) + (e.signatures?.byClass?.network || 0)) / (e.summary.requests || Infinity);
  const rb = madBounds(c0.map(restRate));
  const highRest = new Set(c0.filter((e) => rb.mad > 0 && restRate(e) > rb.high).map((e) => e.run.runId));
  const c1 = c0.filter((e) => !highRest.has(e.run.runId));
  const ordersOf = (e) => e.summary.orders.completed;
  const ob = madBounds(c1.map(ordersOf).filter(isNum));
  const lowOrders = new Set(c1.filter((e) => isNum(ordersOf(e)) && ob.mad > 0 && ordersOf(e) < ob.low).map((e) => e.run.runId));
  const clean = c1.filter((e) => !lowOrders.has(e.run.runId));
  const o = clean.map(ordersOf).filter(isNum);
  const minOrdersPct = o.length ? Math.floor((100 * Math.min(...o)) / Math.max(...o)) : null;
  for (const id of highRest) excluded.push({ runId: id, reason: "infrastructure/network errors a high outlier" });
  for (const id of lowOrders) excluded.push({ runId: id, reason: "completed orders a low outlier" });
  const cleanErrorLimit = clean.length ? up2(Math.max(...clean.map(restRate))) : null;

  const legacyOps = [...new Set(clean.flatMap((e) => Object.keys(e.summary.operations)))];
  const names = liveNames(model, legacyOps);
  const checkout = new Set(checkoutOps(model));
  const perLive = (e, op) => (e.summary.operations[op]?.samples ?? 0) / names[op].length;
  const checkoutLegacy = legacyOps.filter((op) => names[op].some((n) => checkout.has(n)));
  const minSamples = checkoutLegacy.length && clean.length ? 1 + Math.ceil(Math.max(...clean.flatMap((e) => checkoutLegacy.map((op) => perLive(e, op))))) : null;
  const judgedOps = legacyOps.filter((op) => isNum(minSamples) && Math.min(...clean.map((e) => perLive(e, op))) >= minSamples);

  // 7. minimum effect
  let minEffectPct = null;
  let minEffectMs = null;
  if (clean.length >= 4 && judgedOps.length) {
    const opMedian = Object.fromEntries(judgedOps.map((op) => [op, med(clean.map((e) => e.summary.operations[op]?.p95))]));
    const split = med(Object.values(opMedian));
    let pctMax = null;
    let msMax = null;
    for (let i = 3; i < clean.length; i++) {
      for (const op of judgedOps) {
        const now = clean[i].summary.operations[op]?.p95;
        const base = middle(clean.slice(i - 3, i).map((e) => e.summary.operations[op]?.p95));
        if (!isNum(now) || !isNum(base) || now <= base) continue;
        if (opMedian[op] >= split) pctMax = Math.max(pctMax ?? 0, ((now - base) / base) * 100);
        else msMax = Math.max(msMax ?? 0, now - base);
      }
    }
    // No operation in a half, or no rise at all, is "not derived" — never a 0 that would flag every wobble.
    minEffectPct = pctMax === null ? null : Math.ceil(pctMax);
    minEffectMs = msMax === null ? null : Math.ceil(msMax);
  }
  // 8. environment-data share
  const shares = band.map((e) => {
    let worst = 0;
    for (const [op, s] of Object.entries(e.summary.operations)) if (s.samples) worst = Math.max(worst, classErrors(e.signatures, op, ["environment-data"]) / s.samples);
    return { runId: e.run.runId, share: worst };
  });
  const standErrorLimit = c0.length ? Math.max(0, ...shares.filter((s) => c0.some((e) => e.run.runId === s.runId)).map((s) => s.share)) : null;

  // 9. thresholds
  const last3 = clean.slice(-3);
  const baseOf = (op) => middle(last3.map((e) => e.summary.operations[op]?.p95));
  const headroom = {};
  for (const op of judgedOps) {
    const b = baseOf(op);
    const worst = Math.max(...clean.map((e) => e.summary.operations[op]?.p95).filter(isNum));
    if (isNum(b) && b > 0 && isFinite(worst)) headroom[op] = Math.ceil((worst / b) * 100) / 100;
  }
  const operations = {};
  for (const op of legacyOps) {
    const errMax = Math.max(...clean.map((e) => e.summary.operations[op]?.errors ?? 0));
    const samplesMin = Math.min(...clean.map((e) => perLive(e, op)).filter((v) => v > 0));
    const entry = {};
    if (isNum(headroom[op])) {
      const worst = Math.max(...clean.map((e) => e.summary.operations[op]?.p95).filter(isNum));
      const t = Math.ceil(baseOf(op) * headroom[op]);
      entry.p95Ms = t > worst ? t : Math.ceil(worst) + 1; // k6 compares with <: the worst clean run must still pass
    }
    if (isFinite(samplesMin) && samplesMin > 0) entry.errorRate = Math.ceil(((errMax + 1) / samplesMin) * 1e6) / 1e6;
    for (const live of names[op]) operations[live] = { ...entry };
  }
  const totalsErr = Math.max(...clean.map((e) => e.summary.overall.errors ?? 0));
  const totalsReq = Math.min(...clean.map((e) => e.summary.requests || Infinity));
  // Every operation, few-sample ones included: the mixture's p95 is bounded by its slowest component's.
  const p95s = clean.flatMap((e) => Object.values(e.summary.operations).map((x) => x.p95)).filter(isNum);
  const profile = model?.sprint || "sprint-closed";
  // The two owner checks of decision D-005 item 7. (a) standErrorLimit is an OWNER CHOICE, not a measurement: a clean
  // run has no environment-data error, so the data cannot pick a value — any value below the smallest share of a run
  // that had env-data errors keeps that run INCONCLUSIVE. (b) Whether the completed-orders rule, with the derived
  // minOrdersPct and the line's baseline (its first clean run, §7.4a, no pin in a migrated line), catches every run
  // whose orders fell below the normal range (26-19: §11a item 7) — a run not caught is a conflict to report to the
  // owner, never a reason to tune the formula.
  const envRuns = shares.filter((s) => s.share > 0).sort((a, b) => a.share - b.share);
  const baselineRun = clean[0] || null;
  const baselineOrders = baselineRun ? ordersOf(baselineRun) : null;
  const orderFloor = isNum(baselineOrders) && isNum(minOrdersPct) ? (baselineOrders * minOrdersPct) / 100 : null;
  const normalMin = o.length ? Math.min(...o) : null;
  const ordersRuleCheck = band.filter((e) => isNum(ordersOf(e)) && isNum(normalMin) && ordersOf(e) < normalMin).map((e) => ({
    runId: e.run.runId, orders: ordersOf(e), baselineRun: baselineRun?.run.runId ?? null, baselineOrders, minOrdersPct, floor: orderFloor,
    caught: isNum(orderFloor) ? ordersOf(e) < orderFloor : null,
    // A run with environment-data errors is INCONCLUSIVE by that rule already; only the others depend on this one.
    otherRule: envRuns.some((r) => r.runId === e.run.runId) ? "environment-data errors" : null,
  }));
  const ownerChecks = {
    standErrorLimit: {
      proposed: standErrorLimit,
      kind: "owner choice, not derived",
      note: envRuns.length
        ? `any value below ${(envRuns[0].share * 100).toFixed(2)} % (${envRuns[0].runId}) keeps every run with environment-data errors INCONCLUSIVE; at 0 a single sign-in failure or out-of-stock error makes a run INCONCLUSIVE`
        : "no run of the band had environment-data errors: 0 is the strictest choice",
    },
    ordersRuleCheck,
    ordersRuleConflicts: ordersRuleCheck.filter((c) => c.caught === false && !c.otherRule).map((c) => `${c.runId}: ${c.orders} orders is not below ${c.floor} (${c.minOrdersPct} % of ${c.baselineOrders}) — the completed-orders rule does not catch it; report to the owner (spec §11a item 7)`),
  };
  return {
    ownerChecks,
    band: { latestDurationMin: latest, bandMin, runs: band.length, of: sprint.length },
    candidates: c0.map((e) => e.run.runId),
    clean: clean.map((e) => e.run.runId),
    excluded,
    environmentDataShares: shares.filter((s) => s.share > 0),
    patch: {
      verdict: { _status: "proposed — derived by derive-thresholds.mjs, approve in a harness PR", minEffectPct, minEffectMs, minSamples, standErrorLimit, cleanErrorLimit, minOrdersPct },
      thresholds: {
        [profile]: {
          _status: "proposed — derived by derive-thresholds.mjs, approve in a harness PR",
          _headroom: headroom,
          _base: Object.fromEntries(judgedOps.map((op) => [op, baseOf(op)])),
          overall: { p95Ms: p95s.length ? Math.ceil(Math.max(...p95s)) + 1 : null, errorRate: clean.length && isFinite(totalsReq) ? Math.ceil(((totalsErr + 1) / totalsReq) * 1e6) / 1e6 : null },
          operations,
        },
      },
    },
  };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const root = outputRoot();
  const modelFile = flags.model ? resolve(root, flags.model) : harness.model(root);
  const model = readJson(modelFile);
  if (!model) throw new Stop(`${modelFile} is missing — the checkout steps come from model.json's request maps (give --model)`, 2);
  const entries = legacyEntries(flags, root);
  const result = entries.length ? derive(entries, model, { bandMin: flags.bandMin !== undefined ? Number(flags.bandMin) : 2 }) : null;
  if (!result) throw new Stop(`no legacy data in the ${LEGACY_LINE} line — run migrate-legacy.mjs first (or give --from <export dir>)`, 2);
  const missing = Object.entries(result.patch.verdict).filter(([k, v]) => !k.startsWith("_") && v === null).map(([k]) => k);
  emit({ status: missing.length ? "partial" : "ok", note: "a PROPOSAL for the harness owner: copy the patch into K6_Platform/load-tests/model.json in a PR; nothing was written", notDerived: missing, ...result });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) cli(main);
