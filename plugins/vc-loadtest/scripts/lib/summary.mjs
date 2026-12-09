// scripts/lib/summary.mjs — the numbers the verdict judges, in one shape, from either source (spec §7.1, §7.4a).
//
//   extractSummary(summary.json)       a live run: the harness's handleSummary (`kind: vc-loadtest-summary`). Only the
//                                      plateau is judged (§7.1): per operation `http_req_duration{name:Op,phase:plateau}`
//                                      (trend: med, p(90), p(95), p(99), count …) and `op_errors{name:Op,phase:plateau}`
//                                      (rate: passes = failed requests); per group the same with `scenario:`; overall
//                                      `http_req_duration{phase:plateau}` / `op_errors{phase:plateau}`; orders
//                                      `orders_completed{phase:plateau}`; per user action
//                                      `step_duration{scenario:G,step:S,phase:plateau}` → steps["G/S"] (§6.1a).
//   extractLegacy(statistic rows)      a migrated ES run (`<index>__statistic`: Name, Samples, Errors, Average, Min, Max,
//                                      Median, 90p, 95p, 99p). Its percentiles cover the WHOLE run, ramp-up included,
//                                      and were computed by ES — marked `wholeRun: true, percentilesBy: "elasticsearch"`.
//                                      There is no overall p95: percentiles are never averaged or combined (§7.4).
// Units: milliseconds; error rates are fractions (0.05 = 5 %).
export const SUMMARY_KIND = "vc-loadtest-summary";
export const LEGACY_SUMMARY_KIND = "vc-loadtest-legacy-summary";
export const KNOWN_SUMMARY_VERSIONS = Object.freeze([1]);
export const ORDER_OP = "CreateOrderFromCart";

/** `metric{k:v,k:v}` → { metric, tags }. Pure. */
export function parseMetricKey(key) {
  const m = /^([^{]+)(?:\{(.*)\})?$/.exec(key);
  if (!m) return { metric: key, tags: {} };
  const tags = {};
  for (const part of (m[2] || "").split(",").filter(Boolean)) {
    const i = part.indexOf(":");
    if (i > 0) tags[part.slice(0, i)] = part.slice(i + 1);
  }
  return { metric: m[1], tags };
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function trendStats(values = {}) {
  return { samples: num(values.count), avg: num(values.avg), min: num(values.min), p50: num(values.med), p90: num(values["p(90)"]), p95: num(values["p(95)"]), p99: num(values["p(99)"]), max: num(values.max) };
}

function rateStats(values = {}) {
  const errors = num(values.passes);
  const total = errors !== null && num(values.fails) !== null ? errors + values.fails : null;
  return { errors, errorSamples: total, errorRate: num(values.rate) };
}

/**
 * A live summary.json → the judged shape. `plateauMs` (from the model's profile) gives RPS; without it RPS is null.
 * Throws on a kind or schemaVersion it does not know (§2.4: the report names an unknown version, never judges it).
 */
export function extractSummary(summary, { plateauMs = null } = {}) {
  if (!summary || summary.kind !== SUMMARY_KIND) throw new Error(`not a ${SUMMARY_KIND} file (kind ${JSON.stringify(summary?.kind)})`);
  if (!KNOWN_SUMMARY_VERSIONS.includes(summary.schemaVersion)) {
    const e = new Error(`summary.json schemaVersion ${summary.schemaVersion} is not one this plugin knows (${KNOWN_SUMMARY_VERSIONS.join(", ")})`);
    e.code = "UNKNOWN_SCHEMA";
    throw e;
  }
  const operations = {};
  const groups = {};
  const steps = {};
  const overall = { samples: null, p95: null, errors: null, errorRate: null };
  let ordersCompleted = null;
  for (const [key, m] of Object.entries(summary.metrics || {})) {
    const { metric, tags } = parseMetricKey(key);
    if (tags.phase !== "plateau") continue;
    const v = m?.values || {};
    if (metric === "step_duration") {
      // A user action = (group, step) (§6.1a, D-021): the summed time of the step's calls, one sample per instance.
      if (tags.step && tags.scenario) steps[`${tags.scenario}/${tags.step}`] = { group: tags.scenario, step: tags.step, ...trendStats(v) };
      continue;
    }
    const target = tags.name ? (operations[tags.name] ||= {}) : tags.scenario ? (groups[tags.scenario] ||= {}) : null;
    if (metric === "http_req_duration") {
      if (target) Object.assign(target, trendStats(v));
      else if (Object.keys(tags).length === 1) Object.assign(overall, { samples: num(v.count), p95: num(v["p(95)"]), p50: num(v.med), p99: num(v["p(99)"]) });
    } else if (metric === "op_errors") {
      const r = rateStats(v);
      if (target) Object.assign(target, r);
      else if (Object.keys(tags).length === 1) Object.assign(overall, { errors: r.errors, errorRate: r.errorRate, errorSamples: r.errorSamples });
    } else if (metric === "orders_completed" && Object.keys(tags).length === 1) {
      ordersCompleted = num(v.count) ?? 0;
    }
  }
  const seconds = plateauMs ? plateauMs / 1000 : null;
  for (const o of [...Object.values(operations), ...Object.values(groups)]) {
    if (o.samples === undefined || o.samples === null) o.samples = o.errorSamples ?? null;
    o.rps = seconds && o.samples !== null ? o.samples / seconds : null;
  }
  return {
    kind: SUMMARY_KIND,
    schemaVersion: summary.schemaVersion,
    source: "k6",
    phase: "plateau",
    wholeRun: false,
    percentilesBy: "k6",
    profile: summary.profile ?? null,
    thresholdFactor: summary.thresholdFactor ?? 1,
    operations,
    groups,
    steps,
    overall,
    requests: overall.samples,
    orders: { completed: ordersCompleted },
    state: summary.state ?? null,
  };
}

/**
 * Legacy `<index>__statistic` rows → the same shape. Completed orders = CreateOrderFromCart Samples − Errors (an ES
 * run has no orders counter). `durationMs` (meta.json's sample window) gives RPS over the whole run.
 */
export function extractLegacy(rows, { durationMs = null } = {}) {
  const operations = {};
  let samples = 0;
  let errors = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.Name) continue;
    const s = num(Number(r.Samples)) ?? 0;
    const e = num(Number(r.Errors)) ?? 0;
    samples += s;
    errors += e;
    operations[r.Name] = {
      samples: s,
      errors: e,
      errorRate: s ? e / s : null,
      avg: num(r.Average), min: num(r.Min), max: num(r.Max), p50: num(r.Median), p90: num(r["90p"]), p95: num(r["95p"]), p99: num(r["99p"]),
      rps: durationMs ? s / (durationMs / 1000) : null,
    };
  }
  const order = operations[ORDER_OP];
  return {
    kind: LEGACY_SUMMARY_KIND,
    schemaVersion: 1,
    source: "elasticsearch",
    phase: "whole-run",
    wholeRun: true,
    percentilesBy: "elasticsearch",
    profile: "sprint-closed",
    thresholdFactor: 1,
    operations,
    groups: {},
    steps: {},
    overall: { samples, p95: null, errors, errorRate: samples ? errors / samples : null },
    requests: samples,
    orders: { completed: order ? order.samples - order.errors : null },
    state: null,
  };
}

/** Whatever a run folder's summary.json is (live or the legacy file legacy.mjs writes) → the judged shape. */
export function extractAny(summary, opts = {}) {
  if (summary?.kind === LEGACY_SUMMARY_KIND) return extractLegacy(summary.statistic, { durationMs: summary.durationMs ?? null });
  return extractSummary(summary, opts);
}
