// scripts/lib/verdict.mjs — the judge of spec §7.4a. PURE: numbers in, verdict.json out; no I/O, no clock.
//
// Inputs (all already read and extracted by the caller):
//   run         run.json (live: the harness's + the plugin's labels; legacy: legacy.mjs's, `legacy: true`)
//   summary     summary.mjs's judged shape, or null (no summary.json — an aborted run)
//   summaryError the error extractAny threw, if any (code UNKNOWN_SCHEMA ⇒ INCONCLUSIVE, never judged)
//   signatures  signatures.mjs's signatures.json, or null (no log: error classes unknown)
//   stand       stand.json or null
//   thresholds  model.json thresholds[<profile>] — missing on a judged profile ⇒ INCONCLUSIVE "not derived"; whether
//               a profile is judged comes from its name (UNJUDGED_PROFILES: smoke), never from this entry
//   params      model.json verdict { minEffectPct, minEffectMs, minSamples, standErrorLimit, cleanErrorLimit, minOrdersPct }
//   history     the SAME line's other runs, oldest first: [{ run, summary (judged shape), signatures, stand }]
//   pinnedRunId the line's pinned baseline (History.pinned), or null
//   legacyReference the last run of the legacy line ({ run, summary }) — a reference delta only, never the verdict
//
// The rules, as decided in §7.4a, and the definitions this file had to make where the spec names a quantity
// without its formula (each one stated once, here):
//   - Precedence: INCONCLUSIVE > FAIL > DEGRADED > PASS. A breach that would be a FAIL is still listed when the run
//     is INCONCLUSIVE — the conditions were not the planned ones, so it is not a sentence on the product.
//   - Thresholds are model.json's numbers times the run's thresholdFactor (what k6 applied), on the plateau. Never
//     taken from a previous run. A p95 threshold is not judged for an operation with fewer than minSamples
//     measurements ("few measurements"); its error rate is. A threshold k6 compares with `<`, so "met" is `<`.
//   - Error-rate breaches are re-checked with the operation's environment-data and infrastructure errors removed
//     (plateau records for a live run; the whole run for a legacy one): still breached ⇒ FAIL, else INCONCLUSIVE.
//   - "Share of environment-data errors" (standErrorLimit) = the largest, over operations, of the operation's
//     environment-data errors / its samples — the 12 % of 26-18's order step is that number (18/157 → 11.5 %).
//   - cleanErrorLimit is a RATE: (infrastructure + network errors) / requests ("about 12 per 420,000", §7.4a).
//     Product errors (known or not) are not counted there; the per-operation threshold judges them.
//   - The base: the pinned baseline, else the line's first clean run; plus the per-operation median of the line's
//     last 3 clean runs' p95 (a median picks a value, it never averages a percentile). DEGRADED needs the run to be
//     worse than BOTH by more than minEffectPct AND minEffectMs; with fewer than 3 clean runs, the baseline only.
//   - A legacy run has no /loadtest-stand: the stand rule does not apply to it (a caveat says so).
//   - An unjudged profile (smoke): performance is not judged; script errors ⇒ INCONCLUSIVE, product errors that the
//     class table does not mark known ⇒ FAIL, k6 exit 99 ⇒ FAIL; never clean, never official.
//   - Missing verdict parameters or thresholds on a judged profile ⇒ INCONCLUSIVE "verdict parameters not derived"
//     (test-data.md GOLDEN RULE: a null is never replaced by a guess). The tables are still computed for the report.
import { SPRINT_BRANCH_RE } from "./branch-rules.mjs";

/** An official run runs on main or on the sprint branch loadtest/sprint-NN-NN (§3a, D-014). */
const officialRef = (ref) => { const r = String(ref).replace(/^refs\/heads\//, ""); return r === "main" || SPRINT_BRANCH_RE.test(r); };

export const VERDICT_SCHEMA_VERSION = 1;
export const KNOWN_RUN_VERSIONS = Object.freeze([1]);
export const PARAM_KEYS = Object.freeze(["minEffectPct", "minEffectMs", "minSamples", "standErrorLimit", "cleanErrorLimit", "minOrdersPct"]);
export const NEW_BASELINE = "nothing to compare with, this is a new baseline";
export const CONDITIONS_DIFFER = "conditions do not match";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
export const paramsDerived = (p) => !!p && PARAM_KEYS.every((k) => isNum(p[k]));
const thresholdsDerived = (t) => !!t && t._status !== "not-derived" && isNum(t.overall?.p95Ms) && isNum(t.overall?.errorRate);
const factorOf = (run, summary) => (isNum(run?.k6?.thresholdFactor) ? run.k6.thresholdFactor : isNum(summary?.thresholdFactor) ? summary.thresholdFactor : 1);
const pct = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? ((a - b) / b) * 100 : null);
const round = (v, d = 1) => (isNum(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/** Error counts of one class set for an operation: plateau records for a live run, the whole run for a legacy one. */
export function classErrors(signatures, op, classes) {
  if (!signatures) return 0;
  const table = signatures.source === "log" && signatures.perOpPlateau ? signatures.perOpPlateau : signatures.perOp || {};
  const row = table[op] || {};
  return classes.reduce((n, c) => n + (row[c] || 0), 0);
}

function totalClass(signatures, classes) {
  if (!signatures) return 0;
  const table = signatures.source === "log" && signatures.perOpPlateau ? signatures.perOpPlateau : signatures.perOp || {};
  return Object.keys(table).reduce((n, op) => n + classErrors(signatures, op, classes), 0);
}

/** The largest per-operation environment-data share (see the header). */
export function envDataShare(summary, signatures) {
  let worst = 0;
  let worstOp = null;
  for (const [op, o] of Object.entries(summary?.operations || {})) {
    const env = classErrors(signatures, op, ["environment-data"]);
    if (env && o.samples) {
      const share = env / o.samples;
      if (share > worst) [worst, worstOp] = [share, op];
    }
  }
  return { share: worst, op: worstOp };
}

/**
 * Is a run clean (§7.4a "only clean runs are used for statistics")? `baselineOrders` — the line baseline's completed
 * orders, or null when the line has none yet (then the orders clause cannot be checked and does not exclude).
 */
export function cleanCheck({ run, summary, signatures, stand }, params, baselineOrders = null, { judged = true } = {}) {
  const reasons = [];
  if (!judged) reasons.push("an unjudged profile (smoke) is never clean");
  if (!run || run.status !== "complete" || !summary) reasons.push("the run is not complete");
  if (factorOf(run, summary) !== 1) reasons.push(`threshold factor ${factorOf(run, summary)} ≠ 1 — never clean, never official`);
  if (run && !run.legacy && stand?.decision !== "GO") reasons.push("the stand check before it did not give GO");
  if (!signatures) reasons.push("no error signatures — the classes are unknown");
  const by = signatures?.byClass || {};
  if (by["environment-data"] > 0) reasons.push(`${by["environment-data"]} environment-data error(s)`);
  if (by.script > 0) reasons.push(`${by.script} script error(s)`);
  if (!isNum(params?.cleanErrorLimit) || !isNum(params?.minOrdersPct)) reasons.push("verdict parameters not derived");
  else if (summary) {
    const rest = (by.infrastructure || 0) + (by.network || 0);
    const rate = summary.requests ? rest / summary.requests : null;
    if (rate !== null && rate > params.cleanErrorLimit) reasons.push(`${rest} infrastructure/network errors (${(rate * 1e6).toFixed(1)} per million requests) above cleanErrorLimit`);
    const orders = summary.orders?.completed;
    if (isNum(baselineOrders) && baselineOrders > 0 && isNum(orders) && orders < (params.minOrdersPct / 100) * baselineOrders) {
      reasons.push(`${orders} completed orders, below ${params.minOrdersPct} % of the baseline's ${baselineOrders}`);
    }
  }
  return { clean: reasons.length === 0, reasons };
}

/** The line's base: the baseline entry (pinned, else first clean) and its last 3 clean runs. */
export function resolveBase(history, pinnedRunId, params) {
  let baseline = pinnedRunId ? history.find((e) => e.run?.runId === pinnedRunId) || null : null;
  const clean = [];
  for (const e of history) {
    const c = cleanCheck(e, params, baseline?.summary?.orders?.completed ?? null, { judged: isJudgedProfile(e.run?.profile ?? e.summary?.profile) });
    if (!c.clean) continue;
    clean.push(e);
    if (!baseline) baseline = e;
  }
  return { baseline, pinned: Boolean(pinnedRunId && baseline && baseline.run.runId === pinnedRunId), recentClean: clean.slice(-3), cleanCount: clean.length };
}

/** Median of exactly three values = the middle one; of two = the lower (never an average of percentiles). */
export const middle = (values) => {
  const v = values.filter(isNum).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2) - (v.length % 2 === 0 ? 1 : 0)] : null;
};

/** The legacy line names AddOrUpdateCartPayment_* as one operation: fall back to the base name. */
function legacyOp(ops, op) {
  if (ops[op]) return ops[op];
  const base = op.replace(/_[^_]+$/, "");
  return base !== op ? ops[base] || null : null;
}

export const UNJUDGED_PROFILES = Object.freeze(["smoke"]);
export const isJudgedProfile = (profile) => !UNJUDGED_PROFILES.includes(String(profile ?? ""));

export function judge({ run, summary, summaryError = null, signatures, stand = null, thresholds, params, history = [], pinnedRunId = null, legacyReference = null }) {
  const inconclusive = [];
  const fail = [];
  const info = [];
  const caveats = [];
  const legacy = run?.legacy === true;
  // Judged is a property of the PROFILE, never of whether model.json happens to carry thresholds for it: smoke is
  // the one unjudged profile (§6.1); a judged profile without thresholds is INCONCLUSIVE "not derived", never PASS.
  const judged = isJudgedProfile(run?.profile ?? summary?.profile);
  thresholds = thresholds ?? null;
  const factor = factorOf(run, summary);
  const by = signatures?.byClass || {};

  if (!KNOWN_RUN_VERSIONS.includes(run?.schemaVersion)) inconclusive.push({ code: "UNKNOWN_SCHEMA", message: `run.json schemaVersion ${run?.schemaVersion} is not one this plugin knows — not judged` });
  if (summaryError?.code === "UNKNOWN_SCHEMA") inconclusive.push({ code: "UNKNOWN_SCHEMA", message: summaryError.message });
  if (signatures && signatures.schemaVersion !== 1) inconclusive.push({ code: "UNKNOWN_SCHEMA", message: `signatures schemaVersion ${signatures.schemaVersion} is not known` });
  if (run?.status !== "complete" || !summary) inconclusive.push({ code: "ABORTED", message: run?.status === "complete" ? "no usable summary.json" : `the run was interrupted (${run?.status ?? "no status"})` });
  if (legacy) caveats.push("legacy run from ES: no stand check, percentiles over the whole run (ramp-up included) computed by ES, no per-sub-name errors");
  else if (stand?.decision !== "GO") inconclusive.push({ code: "STAND_NOT_GO", message: stand ? `the stand check before the run gave ${stand.decision}` : "no /loadtest-stand check before the run" });
  if (!signatures) caveats.push("no job log: error classes unknown, nothing could be subtracted");
  if (by.script > 0) inconclusive.push({ code: "SCRIPT_ERRORS", message: `${by.script} script error(s): the script calls what the deployed schema does not have` });
  if (factor !== 1) caveats.push(`threshold factor ${factor}: not an official run, never clean`);
  if (run?.github?.ref && !officialRef(run.github.ref)) caveats.push(`run from ${run.github.ref}, not main or a sprint branch: not official`);
  if (run?.generator?.location) caveats.push(`load generator: ${run.generator.location}${run.generator.runner ? ` (${run.generator.runner})` : ""} — closed model on a shared runner`);

  const p = params || {};
  const derived = paramsDerived(p) && (!judged || thresholdsDerived(thresholds));
  if (judged && !derived) inconclusive.push({ code: "PARAMS_NOT_DERIVED", message: "verdict parameters not derived" });

  const base = resolveBase(history, pinnedRunId, p);
  const baselineOrders = base.baseline?.summary?.orders?.completed ?? null;
  const medianSet = base.recentClean.length >= 3 ? base.recentClean : [];
  if (!base.baseline) info.push({ code: "NEW_BASELINE", message: NEW_BASELINE });

  // Per operation.
  const operations = [];
  const opThresholds = (judged && thresholds?.operations) || {};
  for (const op of Object.keys(opThresholds)) if (summary && !summary.operations?.[op]) caveats.push(`${op}: a threshold is set but the run never called it — not measured`);
  const worse = (now, ref) => isNum(now) && isNum(ref) && now - ref > p.minEffectMs && pct(now, ref) > p.minEffectPct;
  for (const [op, o] of Object.entries(summary?.operations || {}).sort(([a], [b]) => a.localeCompare(b))) {
    const fewSamples = isNum(p.minSamples) && isNum(o.samples) ? o.samples < p.minSamples : false;
    const b = base.baseline?.summary?.operations?.[op]?.p95 ?? null;
    const m = medianSet.length ? middle(medianSet.map((e) => e.summary?.operations?.[op]?.p95)) : null;
    let degraded = false;
    const degradedJudged = Boolean(judged && derived && !fewSamples && base.baseline && isNum(o.p95));
    if (degradedJudged && worse(o.p95, b)) degraded = medianSet.length ? worse(o.p95, m) : true;
    operations.push({
      op, samples: o.samples ?? null, p50: o.p50 ?? null, p95: o.p95 ?? null, p99: o.p99 ?? null, rps: round(o.rps, 2),
      errors: o.errors ?? null, errorRate: o.errorRate ?? null, fewSamples,
      baselineP95: b, medianP95: m, deltaBaselinePct: round(pct(o.p95, b)), deltaMedianPct: round(pct(o.p95, m)), degraded, degradedJudged,
    });
  }

  // Thresholds.
  const rows = [];
  if (judged && summary && thresholds) {
    const envInfra = ["environment-data", "infrastructure"];
    const check = (key, limit, observed, { errors = null, samples = null, sub = 0, kind }) => {
      if (!isNum(limit)) return;
      const lim = limit * factor;
      const row = { key, limit: lim, observed: observed ?? null, met: isNum(observed) ? observed < lim : null };
      if (row.met === false && kind === "rate" && isNum(errors) && samples) {
        row.adjustedObserved = Math.max(0, errors - sub) / samples;
        row.adjustedMet = row.adjustedObserved < lim;
      }
      rows.push(row);
    };
    const ov = summary.overall || {};
    if (isNum(thresholds.overall?.p95Ms)) {
      if (isNum(ov.p95)) check("p95 overall", thresholds.overall.p95Ms, ov.p95, { kind: "p95" });
      else rows.push({ key: "p95 overall", limit: thresholds.overall.p95Ms * factor, observed: null, met: null, note: "not measurable (legacy whole-run data has no overall p95)" });
    }
    check("error rate overall", thresholds.overall?.errorRate, ov.errorRate, { errors: ov.errors, samples: ov.errorSamples ?? ov.samples, sub: totalClass(signatures, envInfra), kind: "rate" });
    for (const [op, lim] of Object.entries(opThresholds).sort(([a], [b]) => a.localeCompare(b))) {
      const o = summary.operations?.[op];
      const row = operations.find((r) => r.op === op);
      if (!o) {
        rows.push({ key: `threshold ${op}`, limit: null, observed: null, met: null, note: "not measured — the run never called it" });
        continue;
      }
      if (isNum(lim.p95Ms)) {
        if (row?.fewSamples) rows.push({ key: `p95 ${op}`, limit: lim.p95Ms * factor, observed: o?.p95 ?? null, met: null, note: "few measurements — p95 not judged" });
        else check(`p95 ${op}`, lim.p95Ms, o?.p95, { kind: "p95" });
      }
      if (isNum(lim.errorRate) && !isNum(o.errorRate)) {
        rows.push({ key: `error rate ${op}`, limit: lim.errorRate * factor, observed: null, met: null, note: "not measured — no op_errors for this operation" });
        caveats.push(`${op}: error rate not measured (no op_errors metric) — its threshold is not judged`);
      } else if (isNum(lim.errorRate)) check(`error rate ${op}`, lim.errorRate, o.errorRate, { errors: o?.errors, samples: o?.errorSamples ?? o?.samples, sub: classErrors(signatures, op, envInfra), kind: "rate" });
    }
    for (const r of rows.filter((x) => x.met === false)) {
      if (r.adjustedMet === true) inconclusive.push({ code: "BREACH_ONLY_ENV", message: `${r.key} breached only because of environment-data/infrastructure errors (${fmtRate(r.observed)} → ${fmtRate(r.adjustedObserved)} without them, limit ${fmtRate(r.limit)})` });
      else fail.push({ code: "THRESHOLD", message: `${r.key}: ${r.key.startsWith("p95") ? `${Math.round(r.observed)} ms` : fmtRate(r.adjustedObserved ?? r.observed)} against the limit ${r.key.startsWith("p95") ? `${Math.round(r.limit)} ms` : fmtRate(r.limit)}` });
    }
    // Environment-data share and completed orders.
    const share = envDataShare(summary, signatures);
    if (isNum(p.standErrorLimit) && share.share > p.standErrorLimit) {
      inconclusive.push({ code: "ENV_DATA_SHARE", message: `${(share.share * 100).toFixed(1)} % of ${share.op} failed on environment data (limit ${(p.standErrorLimit * 100).toFixed(1)} %): the stand ran out, the load mix was not the planned one` });
    }
    const orders = summary.orders?.completed;
    if (isNum(p.minOrdersPct) && isNum(baselineOrders) && baselineOrders > 0 && isNum(orders) && orders < (p.minOrdersPct / 100) * baselineOrders) {
      inconclusive.push({ code: "ORDERS_LOW", message: `${orders} completed orders on the plateau, below ${p.minOrdersPct} % of the baseline's ${baselineOrders}: the scenarios did not reach checkout` });
    }
  } else if (!judged && summary) {
    caveats.push(`profile ${run?.profile ?? summary.profile}: performance not judged, not part of the trend`);
    const unknownProduct = signatures ? signatures.signatures.filter((s) => s.class === "product" && !s.known).reduce((n, s) => n + s.count, 0) : 0;
    if (unknownProduct > 0) fail.push({ code: "PRODUCT_ERRORS", message: `${unknownProduct} product error(s) not marked known` });
    if (run?.k6?.exitCode === 99) fail.push({ code: "K6_THRESHOLD", message: `k6 breached a threshold (exit 99${factor !== 1 ? `, threshold factor ${factor}` : ""})` });
  }

  const degraded = fail.length || inconclusive.length ? [] : operations.filter((o) => o.degraded);
  const verdict = inconclusive.length ? "INCONCLUSIVE" : fail.length ? "FAIL" : degraded.length ? "DEGRADED" : "PASS";
  const reasons = [...inconclusive, ...fail, ...degraded.map((o) => ({ code: "DEGRADED", message: `${o.op} p95 ${Math.round(o.p95)} ms: ${o.deltaBaselinePct} % vs baseline${o.medianP95 !== null ? `, ${o.deltaMedianPct} % vs the median of 3 clean runs` : ""}` })), ...info];
  if (verdict === "PASS" && !reasons.length) reasons.push({ code: "PASS", message: "every threshold met, no operation worse than the base by the minimum effect" });
  for (const o of operations.filter((x) => x.fewSamples)) caveats.push(`${o.op}: few measurements (${o.samples}) — p95 not judged`);

  const cc = cleanCheck({ run, summary, signatures, stand }, p, baselineOrders, { judged });
  let reference = null;
  if (legacyReference?.summary && !legacy) {
    reference = {
      runId: legacyReference.run?.runId ?? null,
      note: CONDITIONS_DIFFER,
      operations: operations.map((o) => {
        const l = legacyOp(legacyReference.summary.operations || {}, o.op);
        return { op: o.op, p95: o.p95, legacyP95: l?.p95 ?? null, deltaPct: round(pct(o.p95, l?.p95)) };
      }).filter((r) => r.legacyP95 !== null),
    };
  }
  return {
    schemaVersion: VERDICT_SCHEMA_VERSION,
    runId: run?.runId ?? null,
    verdict,
    reasons,
    clean: cc.clean,
    cleanReasons: cc.reasons,
    official: factor === 1 && judged && !legacy && (!run?.github?.ref || officialRef(run.github.ref)),
    judged,
    line: run?.line ?? null,
    comparedWith: { baseline: base.baseline?.run?.runId ?? null, pinned: base.pinned, recentClean: medianSet.map((e) => e.run.runId), historyRuns: history.length, cleanRuns: base.cleanCount },
    operations,
    thresholds: rows,
    orders: { completed: summary?.orders?.completed ?? null, baseline: baselineOrders, pct: round(pct(summary?.orders?.completed, baselineOrders) === null ? null : (summary.orders.completed / baselineOrders) * 100) },
    errors: { byClass: signatures?.byClass ?? null, knownProduct: signatures?.knownProduct ?? null, envDataShare: round(envDataShare(summary, signatures).share * 100, 2) },
    parameters: PARAM_KEYS.reduce((o, k) => ({ ...o, [k]: isNum(p[k]) ? p[k] : null }), {}),
    thresholdFactor: factor,
    reference,
    caveats,
  };
}

function fmtRate(r) {
  return isNum(r) ? `${(r * 100).toFixed(2)} %` : "n/a";
}

