// scripts/lib/report-page.mjs — report.html of one load-test run: ONE self-contained page (D-087, D-090), next to the
// sprint's script-update.html. Pure and deterministic: the same inputs give the same bytes — no clock, no random value,
// no environment, no network, no script, no outside asset. Built from the run's files (run.json, the judged summary,
// signatures.json, verdict.json) and the line's earlier runs. A response body or a secret never reaches it: the
// signatures carry normalised messages only. Light and dark theme.
//
// The order is the owner's (D-090): the verdict and a short summary at the very top; below it the numbers and the
// charts against the earlier runs (key-number tiles, operations against the base and the threshold, the heat table
// of every run, the history charts, the user actions); at the bottom, folded, what is rarely read (errors by
// signature, every threshold, conditions and caveats).
import { CSS, VERDICT_STATUS, barsChart, bullet, chip, esc, heatCell, historyChart, int, ms, pct, rate, sparkline, vchip } from "./report-charts.mjs";

/** The mark of this page: a report.html without it is the k6 web dashboard the harness's artifact carries. */
export const PAGE_GENERATOR = "vc-loadtest report";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const delta = (now, ref) => (isNum(now) && isNum(ref) ? (ref > 0 ? ((now - ref) / ref) * 100 : now === 0 && ref === 0 ? 0 : null) : null);
const RANK = { bad: 0, warn: 1, better: 2, good: 3, na: 4 };
const MAX_RUNS = 12;
const IN_VIEW = 10; // operations shown unfolded: every flagged one, then the biggest moves, up to this many

/** By both minimum effects (the verdict's DEGRADED rule, both directions). Pure. */
function moved(now, ref, p) {
  if (!isNum(now) || !isNum(ref) || ref <= 0 || !isNum(p.minEffectPct) || !isNum(p.minEffectMs)) return 0;
  const d = now - ref;
  if (d > p.minEffectMs && (d / ref) * 100 > p.minEffectPct) return 1;
  if (-d > p.minEffectMs && (-d / ref) * 100 > p.minEffectPct) return -1;
  return 0;
}

/** An earlier run's operation against the base: the same rule the verdict uses, for the history's colours. */
function pastStatus(o, baseP95, p) {
  if (!o || !isNum(o.p95)) return "na";
  if (isNum(p.minSamples) && isNum(o.samples) && o.samples < p.minSamples) return "na";
  const m = moved(o.p95, baseP95, p);
  return m > 0 ? "warn" : m < 0 ? "better" : "good";
}

/** This run's operation: breached threshold, DEGRADED, faster, few measurements, or OK. */
function currentStatus(o, v) {
  const breached = v.thresholds.some((t) => t.met === false && !t.adjustedMet && (t.key === `p95 ${o.op}` || t.key === `error rate ${o.op}`));
  if (breached) return "bad";
  if (o.degraded) return "warn";
  if (o.fewSamples || !isNum(o.p95)) return "na";
  return o.degradedJudged && moved(o.p95, o.baselineP95, v.parameters || {}) < 0 ? "better" : "good";
}

const rpsOf = (summary, plateauMs) => (isNum(summary?.requests) && isNum(plateauMs) && plateauMs > 0 ? summary.requests / (plateauMs / 1000) : null);

/** The one sentence at the top: what happened, in words. Pure. */
export function headline(v, ops) {
  const slower = ops.filter((o) => o.status === "warn");
  const faster = ops.filter((o) => o.status === "better");
  const breached = v.thresholds.filter((t) => t.met === false && !t.adjustedMet);
  const fasterTail = faster.length ? ` ${faster.length} faster: ${faster.map((o) => o.op).join(", ")}.` : "";
  if (v.verdict === "INCONCLUSIVE") return `The run cannot be judged: ${v.reasons.find((r) => r.code !== "NEW_BASELINE")?.message ?? "see the reasons"}.`;
  if (v.verdict === "FAIL") return breached.length ? `${breached.length} threshold${breached.length > 1 ? "s" : ""} breached: ${breached.slice(0, 3).map((t) => t.key).join(", ")}${breached.length > 3 ? " …" : ""}.` : `${v.reasons[0]?.message ?? "failed"}.`;
  if (v.verdict === "DEGRADED") {
    const o = slower[0];
    const one = o ? `${o.op} got slower: p95 ${ms(o.p95)} against ${ms(o.baselineP95)} at the base (${pct(o.deltaBaselinePct)})` : "Some operations got slower than the base";
    return `${slower.length > 1 ? `${slower.length} operations got slower — ${slower.map((x) => x.op).join(", ")}. First: ${one}` : one}. Every threshold is met.${fasterTail}`;
  }
  if (!v.judged) return v.reasons[0]?.message ? `${v.reasons[0].message[0].toUpperCase()}${v.reasons[0].message.slice(1)}.` : "Not judged.";
  if (!v.comparedWith.baseline) return "Every threshold is met. This is the first clean run of its line: it becomes the base the next runs are compared with.";
  return `Every threshold is met; no operation got slower than the base.${fasterTail}`;
}

/**
 * @param {{ sprint: string|null, run: object, summary: object|null, signatures: object|null, verdict: object,
 *   baseline: { run: object, summary: object }|null, trend: Array<{ sprint: string|null, run: object, summary: object|null, verdict: object|null }>,
 *   line: string, scriptPage?: string|null, stepOrder?: Record<string, string[]> }} input
 */
export function renderRunPage({ sprint, run, summary, signatures, verdict: v, baseline, trend = [], line, scriptPage = null, stepOrder = {} }) {
  const p = v.parameters || {};
  const base = baseline?.summary || null;
  const past = trend.slice(-(MAX_RUNS - 1));
  const series = [...past, { sprint, run, summary, verdict: v, current: true }];
  const labels = series.map((e) => e.sprint || String(e.run.runId).slice(-6));
  const previous = past.at(-1) || null;
  const title = `Load test${sprint ? ` — sprint ${sprint}` : ""} · ${run.profile ?? "?"}`;
  const ops = v.operations.map((o) => ({ ...o, status: currentStatus(o, v) }));
  const byOp = Object.fromEntries(ops.map((o) => [o.op, o]));
  const sorted = [...ops].sort((a, b) => RANK[a.status] - RANK[b.status] || (b.deltaBaselinePct ?? -Infinity) - (a.deltaBaselinePct ?? -Infinity) || a.op.localeCompare(b.op));
  // In view: every flagged operation, then the biggest moves against the base; the rest folded (a run has ~45 operations).
  const flaggedOps = sorted.filter((o) => ["bad", "warn", "better"].includes(o.status));
  const movers = sorted.filter((o) => !flaggedOps.includes(o) && isNum(o.deltaBaselinePct)).sort((a, b) => Math.abs(b.deltaBaselinePct) - Math.abs(a.deltaBaselinePct));
  const inView = new Set([...flaggedOps, ...movers].slice(0, Math.max(IN_VIEW, flaggedOps.length)).map((o) => o.op));
  const shown = sorted.filter((o) => inView.has(o.op));
  const rest = sorted.filter((o) => !inView.has(o.op));
  const runStatus = (e) => (e.current ? VERDICT_STATUS[v.verdict] : VERDICT_STATUS[e.verdict?.verdict] || "na");
  // The usual range: min–max of the earlier clean runs (the current one excluded).
  const cleanPast = past.filter((e) => e.verdict?.clean);
  const band = (get) => { const xs = cleanPast.map(get).filter(isNum); return xs.length >= 2 ? [Math.min(...xs), Math.max(...xs)] : null; };

  // ── 1. the verdict and the summary ──
  const breached = v.thresholds.filter((t) => t.met === false && !t.adjustedMet);
  const judgedRows = v.thresholds.filter((t) => t.met !== null);
  const slowerN = ops.filter((o) => o.status === "warn").length;
  const fasterN = ops.filter((o) => o.status === "better").length;
  const by = signatures?.byClass || {};
  const unknownProduct = signatures ? signatures.signatures.filter((s) => s.class === "product" && !s.known).reduce((n, s) => n + (s.plateauCount ?? s.count), 0) : null;
  const states = [
    run.status === "complete" && summary ? chip("good", "Run completed") : chip("bad", `Run ${run.status ?? "interrupted"}`),
    !v.judged ? chip("na", "Performance not judged") : !judgedRows.length ? chip("na", "Thresholds not derived") : breached.length ? chip("bad", `Thresholds: ${breached.length} of ${judgedRows.length} breached`) : chip("good", `Thresholds: ${judgedRows.length} of ${judgedRows.length} met`),
    !v.judged ? "" : !v.comparedWith.baseline ? chip("na", "New base") : slowerN ? chip("warn", `vs base: ${slowerN} slower${fasterN ? `, ${fasterN} faster` : ""}`) : chip("good", `vs base: none slower${fasterN ? `, ${fasterN} faster` : ""}`),
    !signatures ? chip("na", "Errors: no log") : by.script > 0 || unknownProduct > 0 ? chip("bad", `Errors: ${unknownProduct} product, ${by.script || 0} script`) : chip("good", "Errors: 0 product, 0 script"),
    v.official ? chip(v.clean ? "good" : "warn", v.clean ? "Official, clean" : "Official, not clean") : chip("na", "Not official"),
  ].filter(Boolean).join(" ");
  const reasons = v.reasons.filter((r) => r.code !== "PASS").map((r) => `<li>${esc(r.message)}</li>`).join("");
  const compared = v.comparedWith.baseline
    ? `Compared with the base <code>${esc(v.comparedWith.baseline)}</code> (the line's first clean run)${v.comparedWith.recentClean.length ? " and the median of its last 3 clean runs" : ""}.`
    : "Nothing to compare with yet.";
  const hero = `<header class="card hero"><div>${vchip(v.verdict, true)}</div><div class="why">
<h1>${esc(title)}</h1>
<p class="headline">${esc(headline(v, ops))}</p>
${reasons ? `<ul class="muted">${reasons}</ul>` : ""}
<p class="states">${states}</p>
<p class="sub" style="margin:10px 0 0">Run <code>${esc(run.runId)}</code> · build ${esc(run.platform?.version)} · ${esc(run.startedAt)} · ${compared} Judged on the plateau only.${scriptPage ? ` <a href="${esc(scriptPage)}">What the script update changed</a>.` : ""}</p>
</div></header>`;

  // ── 2. key numbers: value, Δ to the base and the previous run, the history ──
  const plateauOf = (e) => (e.current ? v.plateauMs : e.verdict?.plateauMs);
  const kpis = [
    { label: "p95, all requests", get: (e) => e.summary?.overall?.p95, fmt: ms, worseUp: true },
    { label: "Failed requests", get: (e) => e.summary?.overall?.errorRate, fmt: rate, worseUp: true },
    { label: "Orders completed", get: (e) => e.summary?.orders?.completed, fmt: int, worseUp: false },
    { label: "Throughput", get: (e) => rpsOf(e.summary, plateauOf(e)), fmt: (x) => (isNum(x) ? `${x.toFixed(1)} req/s` : "—"), worseUp: false },
  ];
  const baseEntry = baseline ? { ...baseline, verdict: { plateauMs: past.find((e) => e.run.runId === baseline.run.runId)?.verdict?.plateauMs } } : null;
  const tiles = kpis.map((k) => {
    const now = k.get(series.at(-1));
    const db = baseEntry ? delta(now, k.get(baseEntry)) : null;
    const dp = previous ? delta(now, k.get(previous)) : null;
    const worse = isNum(db) && (k.worseUp ? db : -db) > (p.minEffectPct ?? 25);
    const cls = !isNum(db) ? "" : worse ? "d-warn" : "d-good";
    const icon = !isNum(db) ? "" : worse ? "! " : "✓ ";
    return `<div class="card tile"><div class="label">${esc(k.label)}</div><div class="value">${esc(k.fmt(now))}</div>
<div class="delta ${cls}">${icon}${isNum(db) ? `${pct(db, 1)} vs base` : "no base yet"}${isNum(dp) ? ` · ${pct(dp, 1)} vs ${esc(previous.sprint || "previous")}` : ""}</div>
<div style="margin-top:6px">${sparkline(series.map(k.get), { status: worse ? "warn" : "good", ref: baseEntry ? k.get(baseEntry) : null, w: 220, h: 36 })}</div></div>`;
  }).join("");

  // ── 3. operations: status, p95 against the base and the threshold, Δ, history ──
  const limitOf = (op) => v.thresholds.find((t) => t.key === `p95 ${op}`)?.limit ?? null;
  const opRow = (o) => {
    const notes = [o.requestChanged && chip("na", "request changed"), o.fewSamples && chip("na", "few measurements")].filter(Boolean).join(" ");
    const dcls = o.status === "warn" ? "d-warn" : o.status === "bad" ? "d-bad" : o.status === "better" ? "d-good" : "";
    return `<tr><td>${chip(o.status)}</td><td><code>${esc(o.op)}</code> ${notes}</td><td class="num"><b>${ms(o.p95)}</b></td><td>${bullet({ value: o.p95, limit: limitOf(o.op), base: o.baselineP95, status: o.status })}</td><td class="num ${dcls}">${pct(o.deltaBaselinePct)}</td><td class="num">${rate(o.errorRate)}</td><td>${sparkline(series.map((e) => (e.current ? o.p95 : e.summary?.operations?.[o.op]?.p95)), { status: o.status, ref: o.baselineP95, w: 110, h: 26 })}</td></tr>`;
  };
  const opHead = '<tr><th></th><th>Operation</th><th class="num">p95</th><th>against base and threshold</th><th class="num">Δ base</th><th class="num">Failed</th><th>History</th></tr>';
  const restLabel = (n) => `${n} more operation${n > 1 ? "s" : ""}, none flagged`;
  const opsBlock = ops.length
    ? `<div class="card flat"><table>${opHead}${shown.map(opRow).join("")}</table></div>${rest.length ? `<details><summary>${esc(restLabel(rest.length))}</summary><div><table>${opHead}${rest.map(opRow).join("")}</table></div></details>` : ""}`
    : '<p class="muted">No operation measured on the plateau.</p>';

  // ── 4. every run at once: Δ p95 against the base ──
  let heat = "";
  if (base && series.length > 1) {
    const head = `<tr><th>Δ p95 vs base</th>${series.map((e) => `<th class="num">${esc(e.sprint || e.run.runId)}<div>${vchip(e.current ? v.verdict : e.verdict?.verdict || "INCONCLUSIVE")}</div></th>`).join("")}</tr>`;
    const heatRow = (o) => `<tr><td><code>${esc(o.op)}</code></td>${series.map((e) => {
      const x = e.current ? o : e.summary?.operations?.[o.op];
      const few = isNum(p.minSamples) && isNum(x?.samples) && x.samples < p.minSamples;
      return heatCell(few ? null : delta(x?.p95, o.baselineP95), `${e.sprint || e.run.runId}: ${ms(x?.p95)}${few ? " (few measurements)" : ""}`);
    }).join("")}</tr>`;
    const heatRest = rest.filter((o) => isNum(o.baselineP95));
    const rows = shown.filter((o) => isNum(o.baselineP95)).map(heatRow).join("");
    heat = `<h2>Every run at once</h2><p class="sub">Each cell: that run's p95 against the base ${esc(baseline.sprint || v.comparedWith.baseline)}. Blue = faster, red = slower, grey ≈ unchanged; hover for the value. A run that is not clean is shown, never used as a base.</p>
<div class="card flat scroll"><table>${head}${rows}</table></div>${heatRest.length ? `<details><summary>${esc(restLabel(heatRest.length))}</summary><div class="scroll" style="overflow:auto"><table>${head}${heatRest.map(heatRow).join("")}</table></div></details>` : ""}`;
  }

  // ── 5. history charts: the whole run, orders, and every flagged operation ──
  let history = "";
  if (series.length > 1) {
    const flagged = flaggedOps.slice(0, 6);
    const opChart = (o) => `<div class="card"><h3>${esc(o.op)} p95 ${chip(o.status)}</h3>${historyChart({
      labels, values: series.map((e) => (e.current ? o.p95 : e.summary?.operations?.[o.op]?.p95)),
      statuses: series.map((e) => (e.current ? o.status : pastStatus(e.summary?.operations?.[o.op], o.baselineP95, p))),
      threshold: limitOf(o.op), base: o.baselineP95, band: band((e) => e.summary?.operations?.[o.op]?.p95), title: o.op,
    })}</div>`;
    const baseOrders = base?.orders?.completed;
    const floor = isNum(baseOrders) && isNum(p.minOrdersPct) ? (baseOrders * p.minOrdersPct) / 100 : null;
    history = `<h2>History</h2><p class="sub">Each point is a run of this line, coloured by its verdict (an operation's chart: by its own change against the base).</p>
<div class="legend"><span><i style="border-color:var(--series)"></i>this line's runs</span><span><i style="border-color:var(--ink2);border-top-style:dotted"></i>base</span><span><i style="border-color:var(--bad);border-top-style:dashed"></i>threshold / floor</span><span><i style="border-top:8px solid var(--series-soft);height:8px"></i>usual range of the earlier clean runs</span></div>
<div class="grid g2">
<div class="card"><h3>p95, all requests</h3>${historyChart({ labels, values: series.map((e) => e.summary?.overall?.p95), statuses: series.map(runStatus), threshold: v.thresholds.find((t) => t.key === "p95 overall")?.limit ?? null, base: base?.overall?.p95, band: band((e) => e.summary?.overall?.p95), title: "p95 all requests" })}</div>
<div class="card"><h3>Orders completed on the plateau</h3>${barsChart({ labels, values: series.map((e) => e.summary?.orders?.completed), statuses: series.map((e) => (isNum(floor) && e.summary?.orders?.completed < floor ? "bad" : "good")), ref: baseOrders, floor, title: "orders" })}${isNum(floor) ? `<p class="sub">Dashed red: ${esc(p.minOrdersPct)} % of the base — below it the run did not reach checkout often enough to be judged.</p>` : ""}</div>
${flagged.map(opChart).join("")}
</div>`;
  }

  // ── 6. user actions (group · step), in the order of the group's path ──
  const at = (s) => { const i = (stepOrder[s.group] || []).indexOf(s.step); return i === -1 ? Infinity : i; };
  const steps = Object.values(summary?.steps || {}).sort((a, b) => a.group.localeCompare(b.group) || at(a) - at(b) || a.step.localeCompare(b.step));
  const stepStatus = (s) => { const m = moved(s.p95, base?.steps?.[`${s.group}/${s.step}`]?.p95 ?? null, p); return !isNum(s.p95) ? "na" : m > 0 ? "warn" : m < 0 ? "better" : "good"; };
  const stepRow = (s) => {
    const b = base?.steps?.[`${s.group}/${s.step}`]?.p95 ?? null;
    const st = stepStatus(s);
    return `<tr><td>${chip(st)}</td><td>${esc(s.group)}</td><td>${esc(s.step)}</td><td class="num">${int(s.samples)}</td><td class="num"><b>${ms(s.p95)}</b></td><td class="num">${ms(b)}</td><td class="num ${st === "warn" ? "d-warn" : st === "better" ? "d-good" : ""}">${pct(delta(s.p95, b))}</td><td>${sparkline(series.map((e) => (e.current ? s.p95 : e.summary?.steps?.[`${s.group}/${s.step}`]?.p95)), { status: st, ref: b, w: 110, h: 26 })}</td></tr>`;
  };
  // In view: the actions that moved against the base; the rest folded, in path order.
  const stepHead = '<tr><th></th><th>Group</th><th>Step</th><th class="num">Times</th><th class="num">p95</th><th class="num">p95 base</th><th class="num">Δ</th><th>History</th></tr>';
  const movedSteps = steps.filter((s) => ["warn", "better"].includes(stepStatus(s)));
  const calmSteps = steps.filter((s) => !movedSteps.includes(s));
  const actions = !steps.length ? '<p class="muted">No user action measured on the plateau.</p>'
    : `${movedSteps.length ? `<div class="card flat"><table>${stepHead}${movedSteps.map(stepRow).join("")}</table></div>` : `<p>${chip("good", "No user action moved against the base")}</p>`}${calmSteps.length ? `<details><summary>${esc(`${calmSteps.length} ${movedSteps.length ? "more " : ""}user action${calmSteps.length > 1 ? "s" : ""}, none moved`)}</summary><div><table>${stepHead}${calmSteps.map(stepRow).join("")}</table></div></details>` : ""}`;

  // ── 7. folded: errors, every threshold, conditions ──
  const CLASS_STATUS = { product: "bad", script: "bad", "environment-data": "warn", infrastructure: "na", network: "na" };
  let errors;
  if (!signatures) errors = '<p class="muted">No job log: the error texts and classes are unknown for this run.</p>';
  else if (!signatures.signatures.length) errors = "<p>No failed request.</p>";
  else {
    const rows = signatures.signatures.slice(0, 40).map((s) => `<tr><td><code>${esc(s.signature)}</code></td><td>${chip(s.known ? "warn" : CLASS_STATUS[s.class] || "na", `${s.class}${s.known ? " · known" : ""}`)}${s.classDetermined ? "" : '<div class="muted" style="font-size:12px">class not determined</div>'}</td><td class="num">${int(s.count)}</td><td class="num">${int(s.plateauCount)}</td><td>${esc(Object.entries(s.statuses).map(([k, n]) => `${k}: ${n}`).join(", "))}</td></tr>`).join("");
    errors = `<table><tr><th>Signature</th><th>Class</th><th class="num">Whole run</th><th class="num">Plateau</th><th>Statuses</th></tr>${rows}</table>${signatures.signatures.length > 40 ? `<p class="muted">…and ${signatures.signatures.length - 40} more in signatures.json.</p>` : ""}`;
  }
  const errSummary = !signatures ? "unknown — no job log" : signatures.total ? Object.entries(signatures.byClass).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ") : "none";
  const thRow = (t) => {
    const isRate = t.key.startsWith("error rate");
    const fmt = (x) => (isRate ? rate(x) : ms(x));
    const met = t.met === null ? chip("na", t.note || "not judged") : t.met ? chip("good", "met") : t.adjustedMet ? chip("warn", "breached by the stand only") : chip("bad", "breached");
    const adj = t.adjustedObserved !== undefined ? `<div class="muted" style="font-size:12px">${rate(t.adjustedObserved)} without stand and infrastructure errors</div>` : "";
    return `<tr><td>${esc(t.key)}</td><td class="num">${fmt(t.limit)}</td><td class="num">${t.observed === null ? "—" : fmt(t.observed)}${adj}</td><td>${met}</td></tr>`;
  };
  const thHead = '<tr><th>Threshold</th><th class="num">Limit</th><th class="num">Observed</th><th></th></tr>';
  const notMet = v.thresholds.filter((t) => t.met === false);
  const met = v.thresholds.filter((t) => t.met === true);
  const unjudged = v.thresholds.filter((t) => t.met === null);
  const fold = (rows, label) => (rows.length ? `<details><summary>${esc(label)}</summary><div><table>${thHead}${rows.map(thRow).join("")}</table></div></details>` : "");
  const breachedBlock = notMet.length ? `<h2>Breached thresholds</h2><p class="sub">From <code>model.json</code> <code>thresholds.${esc(run.profile)}</code>${v.thresholdFactor !== 1 ? `, times the threshold factor ${esc(v.thresholdFactor)}` : ""}.</p><div class="card flat"><table>${thHead}${notMet.map(thRow).join("")}</table></div>` : "";
  const gh = run.github || {};
  const cond = [
    ["Build", run.platform?.version], ["Window (UTC)", `${run.startedAt ?? "?"} – ${run.endedAt ?? "?"}`],
    ["Profile", `${run.profile ?? "?"} (version ${run.profileVersion ?? "?"})`], ["History line", line],
    ["Harness", `${String(gh.sha || "").slice(0, 8)} on ${gh.ref ?? "?"}`],
    ["Load generator", [run.generator?.location, run.generator?.runner].filter(Boolean).join(" · ")],
    ["k6", `${String(run.k6?.version || "").split("\n")[0]} · exit ${run.k6?.exitCode ?? "?"} · threshold factor ${v.thresholdFactor}`],
    ["Verdict parameters", `minimum effect ${p.minEffectPct ?? "?"} % and ${p.minEffectMs ?? "?"} ms · p95 judged from ${p.minSamples ?? "?"} measurements · orders floor ${p.minOrdersPct ?? "?"} % of the base`],
  ].map(([k, val]) => `<tr><td>${esc(k)}</td><td>${esc(val)}</td></tr>`).join("");
  const caveats = [...v.caveats, ...(v.clean ? [] : [`Not a clean run: ${v.cleanReasons.join("; ")}`])];

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="generator" content="${PAGE_GENERATOR}"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">
${hero}
<h2>Key numbers</h2><p class="sub">This run against the base and the previous run; the line is this history line's runs, the dotted line the base.</p>
<div class="grid g4">${tiles}</div>
${breachedBlock}
<h2>Operations</h2><p class="sub">The flagged ones first. Bar = this run's p95 (colour = status), black tick = base, red end = threshold. Red Δ: slower than the base by more than ${esc(p.minEffectPct ?? "?")} % and ${esc(p.minEffectMs ?? "?")} ms (the minimum effect); green: faster by as much. «Request changed»: this sprint's script update changed what the operation sends, so part of its Δ is the script.</p>
${opsBlock}
${heat}
${history}
<h2>User actions</h2><p class="sub">One user action = one step of a group, the summed time of its requests (think time excluded), in the order of the group's path.</p>
${actions}
<h2>Details</h2><p class="sub">Folded: open what you need.</p>
<details><summary>Errors by signature (${esc(errSummary)})</summary><div><p class="muted">Every failed request, grouped by operation and error code (or its message without ids and numbers); the class comes from the plugin's table. Product and script errors count against the run; stand data and network errors are subtracted where a threshold is breached.</p>${errors}</div></details>
${fold(met, `${met.length} threshold(s) met`)}
${fold(unjudged, `${unjudged.length} not judged (few measurements or not measured)`)}
<details><summary>Conditions and caveats (${caveats.length})</summary><div><table>${cond}</table>${caveats.length ? `<ul>${caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}</div></details>
</div></body></html>
`;
}
