// scripts/lib/summary.mjs — the numbers the verdict judges, in one shape (spec §7.1, §7.4a).
//
//   extractSummary(summary.json)       the harness's handleSummary (`kind: vc-loadtest-summary`). Only the
//                                      plateau is judged (§7.1): per operation `http_req_duration{name:Op,phase:plateau}`
//                                      (trend: med, p(90), p(95), p(99), count …) and `op_errors{name:Op,phase:plateau}`
//                                      (rate: passes = failed requests); per group the same with `scenario:`; overall
//                                      `http_req_duration{phase:plateau}` / `op_errors{phase:plateau}`; orders
//                                      `orders_completed{phase:plateau}`; per user action
//                                      `step_duration{scenario:G,step:S,phase:plateau}` → steps["G/S"] (§6.1a).
// Units: milliseconds; error rates are fractions (0.05 = 5 %).
export const SUMMARY_KIND = "vc-loadtest-summary";
export const KNOWN_SUMMARY_VERSIONS = Object.freeze([1]);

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
  // k6 writes 0 for every statistic of an empty trend: no measurement is "—", never "0 ms".
  if (values.count === 0) return { samples: 0, avg: null, min: null, p50: null, p90: null, p95: null, p99: null, max: null };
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
