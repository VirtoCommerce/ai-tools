// scripts/lib/report-page.mjs — report.html of one load-test run: ONE self-contained page (D-087), next to the sprint's
// script-update.html. Pure and deterministic: the same inputs give the same bytes — no clock, no random value, no
// environment, no network, no script, no external asset. Built from the run's files (run.json, the judged summary,
// signatures.json, verdict.json) and the line's earlier runs (the trend). A response body or a secret never reaches
// it: the signatures carry normalised messages only. Light and dark theme (the script-update page's CSS).
//
// Written for a person who reads only the top: the verdict and why, five numbers, then the details.
import { CSS } from "../script-check/report-html.mjs";

const esc = (v) => String(v ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const ms = (v) => (isNum(v) ? `${Math.round(v).toLocaleString("en-US")} ms` : "—");
const int = (v) => (isNum(v) ? Math.round(v).toLocaleString("en-US") : "—");
const rate = (v) => (isNum(v) ? `${(v * 100).toFixed(3)} %` : "—");
const signed = (v) => (isNum(v) ? `${v > 0 ? "+" : ""}${v.toFixed(1)} %` : "—");
const pctOf = (now, ref) => (isNum(now) && isNum(ref) && ref > 0 ? ((now - ref) / ref) * 100 : null);

const VERDICT_VIEW = {
  PASS: ["ok", "PASS", "Every threshold met; no operation slower than the base by the minimum effect."],
  DEGRADED: ["warn", "DEGRADED", "Every threshold met, but some operations got slower than the base. A signal, not a sentence: a person decides whether it is a regression."],
  FAIL: ["bad", "FAIL", "A threshold was breached, and stays breached without the stand's own errors."],
  INCONCLUSIVE: ["info", "INCONCLUSIVE", "The run cannot be judged: the conditions were not the planned ones."],
};
const CLASS_VIEW = { product: "bad", script: "bad", "environment-data": "warn", infrastructure: "info", network: "info" };
const PAGE_CSS = `${CSS}
.reasons{margin:8px 0 0;padding-left:22px}.reasons li{margin:3px 0}.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td.worse{color:var(--bad);font-weight:600}td.better{color:var(--ok)}.small{font-size:13px;color:var(--mute)}
header.top{max-width:1160px;margin:0 auto;padding:28px 24px 0}header.top h1{font-size:26px;margin:0 0 4px}
`;

/** Δ cell against a reference: red when worse by the minimum effect, green when better by it. */
function deltaCell(now, ref, params) {
  const d = pctOf(now, ref);
  if (d === null) return '<td class="num">—</td>';
  const big = isNum(params?.minEffectPct) && isNum(params?.minEffectMs) && Math.abs(now - ref) > params.minEffectMs && Math.abs(d) > params.minEffectPct;
  return `<td class="num${big ? (d > 0 ? " worse" : " better") : ""}">${signed(d)}</td>`;
}

/**
 * @param {{ sprint: string|null, run: object, summary: object|null, signatures: object|null, verdict: object,
 *   baseline: { run: object, summary: object }|null, trend: Array<{ sprint: string|null, run: object, summary: object|null, verdict: object|null }>,
 *   line: string, scriptPage?: string|null, stepOrder?: Record<string, string[]> }} input
 */
export function renderRunPage({ sprint, run, summary, signatures, verdict: v, baseline, trend = [], line, scriptPage = null, stepOrder = {} }) {
  const [vcls, vword, meaning] = VERDICT_VIEW[v.verdict] || ["info", v.verdict, ""];
  const vmeaning = v.judged ? meaning : `Profile ${run.profile ?? "?"}: performance is not judged, only errors and k6's own result.`;
  const p = v.parameters || {};
  const ov = summary?.overall || {};
  const base = baseline?.summary || null;
  const title = `Load test${sprint ? ` — sprint ${sprint}` : ""} · ${run.profile ?? "?"}`;

  const reasons = v.reasons.map((r) => `<li>${esc(r.message)}</li>`).join("");
  const compared = v.comparedWith.baseline
    ? `Compared with the base <code>${esc(v.comparedWith.baseline)}</code> (the line's first clean run)${v.comparedWith.recentClean.length ? " and the median of its last 3 clean runs" : ""}.`
    : "Nothing to compare with: this is a new baseline.";
  const card = (value, label, sub = "") => `<div class="card"><b>${value}</b><span>${esc(label)}</span>${sub ? `<div class="small">${sub}</div>` : ""}</div>`;
  const ordersSub = isNum(v.orders.baseline) ? `base ${int(v.orders.baseline)} · ${esc(signed(pctOf(v.orders.completed, v.orders.baseline)))}` : "";
  const p95Sub = base?.overall?.p95 ? `base ${ms(base.overall.p95)} · ${esc(signed(pctOf(ov.p95, base.overall.p95)))}` : "";
  const cards = [
    card(ms(ov.p95), "p95, all requests (plateau)", p95Sub),
    card(rate(ov.errorRate), "failed requests (plateau)"),
    card(int(v.orders.completed), "orders completed (plateau)", ordersSub),
    card(int(summary?.requests), "requests (plateau)"),
    card(v.official ? "yes" : "no", "official run", v.clean ? "clean" : "not clean"),
  ].join("");

  // ── thresholds: the breached first ──
  const thRow = (t) => {
    const isRate = t.key.startsWith("error rate");
    const fmt = (x) => (isRate ? rate(x) : ms(x));
    const met = t.met === null ? `<span class="pill info">${esc(t.note || "not judged")}</span>` : t.met ? '<span class="pill ok">met</span>' : t.adjustedMet ? '<span class="pill warn">breached by the stand only</span>' : '<span class="pill bad">breached</span>';
    const adj = t.adjustedObserved !== undefined ? `<div class="small">${rate(t.adjustedObserved)} without stand and infrastructure errors</div>` : "";
    return `<tr><td>${esc(t.key)}</td><td class="num">${fmt(t.limit)}</td><td class="num">${t.observed === null ? "—" : fmt(t.observed)}${adj}</td><td>${met}</td></tr>`;
  };
  // The breached ones in view; the met and the unjudged folded (a sprint profile has some 70 thresholds).
  const thHead = '<tr><th>Threshold</th><th class="num">Limit</th><th class="num">Observed</th><th></th></tr>';
  const breached = v.thresholds.filter((t) => t.met === false);
  const met = v.thresholds.filter((t) => t.met === true);
  const unjudged = v.thresholds.filter((t) => t.met === null);
  const fold = (rows, label) => (rows.length ? `<details><summary>${esc(label)}</summary><table>${thHead}${rows.map(thRow).join("")}</table></details>` : "");
  const thresholds = v.thresholds.length
    ? `${breached.length ? `<table>${thHead}${breached.map(thRow).join("")}</table>` : '<p><span class="pill ok">every threshold met</span></p>'}${fold(met, `${met.length} threshold(s) met`)}${fold(unjudged, `${unjudged.length} not judged (few measurements or not measured)`)}`
    : `<p class="empty">${v.judged ? "Thresholds not derived in model.json — nothing judged." : "This profile has no thresholds: its performance is not judged."}</p>`;

  // ── operations: the worst change first ──
  const ops = [...v.operations].sort((a, b) => (b.deltaBaselinePct ?? -Infinity) - (a.deltaBaselinePct ?? -Infinity) || a.op.localeCompare(b.op));
  const opRows = ops.map((o) => {
    const notes = [o.degraded && '<span class="pill warn">DEGRADED</span>', o.requestChanged && '<span class="pill info">request changed</span>', o.fewSamples && '<span class="pill info">few measurements</span>'].filter(Boolean).join(" ");
    return `<tr><td><code>${esc(o.op)}</code></td><td class="num">${int(o.samples)}</td><td class="num">${ms(o.p50)}</td><td class="num">${ms(o.p95)}</td><td class="num">${ms(o.baselineP95)}</td>${deltaCell(o.p95, o.baselineP95, p)}<td class="num">${rate(o.errorRate)}</td><td>${notes}</td></tr>`;
  }).join("");
  const operations = ops.length
    ? `<table><tr><th>Operation</th><th class="num">Requests</th><th class="num">p50</th><th class="num">p95</th><th class="num">p95 base</th><th class="num">Δ</th><th class="num">Failed</th><th></th></tr>${opRows}</table>`
    : '<p class="empty">No operation measured on the plateau.</p>';

  // ── user actions (group · step): the summed time of the step's requests ──
  // In the order of the group's path (model.json steps), a step the model does not name last.
  const at = (s) => { const i = (stepOrder[s.group] || []).indexOf(s.step); return i === -1 ? Infinity : i; };
  const steps = Object.values(summary?.steps || {}).sort((a, b) => a.group.localeCompare(b.group) || at(a) - at(b) || a.step.localeCompare(b.step));
  const stepRows = steps.map((s) => {
    const b = base?.steps?.[`${s.group}/${s.step}`]?.p95 ?? null;
    return `<tr><td>${esc(s.group)}</td><td>${esc(s.step)}</td><td class="num">${int(s.samples)}</td><td class="num">${ms(s.p95)}</td><td class="num">${ms(b)}</td>${deltaCell(s.p95, b, p)}</tr>`;
  }).join("");
  const actions = steps.length ? `<table><tr><th>Group</th><th>Step</th><th class="num">Times</th><th class="num">p95</th><th class="num">p95 base</th><th class="num">Δ</th></tr>${stepRows}</table>` : '<p class="empty">No user action measured on the plateau.</p>';

  // ── errors ──
  let errors;
  if (!signatures) errors = '<p class="empty">No job log: the error texts and classes are unknown for this run.</p>';
  else if (!signatures.signatures.length) errors = '<p>No failed request.</p>';
  else {
    const rows = signatures.signatures.slice(0, 30).map((s) => `<tr><td><code>${esc(s.signature)}</code></td><td><span class="pill ${CLASS_VIEW[s.class] || "info"}">${esc(s.class)}${s.known ? " · known" : ""}</span>${s.classDetermined ? "" : '<div class="small">class not determined</div>'}</td><td class="num">${int(s.count)}</td><td class="num">${int(s.plateauCount)}</td><td>${esc(Object.entries(s.statuses).map(([k, n]) => `${k}: ${n}`).join(", "))}</td></tr>`).join("");
    const by = Object.entries(signatures.byClass).filter(([, n]) => n > 0).map(([k, n]) => `<span class="pill ${CLASS_VIEW[k] || "info"}">${esc(k)} ${int(n)}</span>`).join(" ");
    errors = `<p>${by}</p><table><tr><th>Signature</th><th>Class</th><th class="num">Whole run</th><th class="num">Plateau</th><th>Statuses</th></tr>${rows}</table>${signatures.signatures.length > 30 ? `<p class="small">…and ${signatures.signatures.length - 30} more in signatures.json.</p>` : ""}`;
  }

  // ── trend: the line's earlier runs, then this one ──
  const tRows = [...trend, { sprint, run, summary, verdict: v }].map((e) => `<tr${e.run.runId === run.runId ? ' class="chg"' : ""}><td>${esc(e.sprint)}</td><td><code>${esc(e.run.runId)}</code></td><td>${esc(e.run.platform?.version)}</td><td>${esc(e.verdict?.verdict)}</td><td class="num">${ms(e.summary?.overall?.p95)}</td><td class="num">${rate(e.summary?.overall?.errorRate)}</td><td class="num">${int(e.summary?.orders?.completed)}</td></tr>`).join("");
  const trendTable = `<table><tr><th>Sprint</th><th>Run</th><th>Build</th><th>Verdict</th><th class="num">p95 all</th><th class="num">Failed</th><th class="num">Orders</th></tr>${tRows}</table>`;

  // ── conditions and caveats ──
  const gh = run.github || {};
  const cond = [
    ["Build", run.platform?.version],
    ["Window (UTC)", `${run.startedAt ?? "?"} – ${run.endedAt ?? "?"}`],
    ["Profile", `${run.profile ?? "?"} (version ${run.profileVersion ?? "?"})`],
    ["History line", line],
    ["Harness", `${String(gh.sha || "").slice(0, 8)} on ${gh.ref ?? "?"}`],
    ["Load generator", [run.generator?.location, run.generator?.runner].filter(Boolean).join(" · ")],
    ["k6", `${String(run.k6?.version || "").split("\n")[0]} · exit ${run.k6?.exitCode ?? "?"} · threshold factor ${v.thresholdFactor}`],
  ].map(([k, val]) => `<tr><td>${esc(k)}</td><td>${esc(val)}</td></tr>`).join("");
  const caveats = [...v.caveats, ...(v.clean ? [] : [`Not a clean run: ${v.cleanReasons.join("; ")}`])];

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>
<header class="top"><h1>${esc(title)}</h1><p class="sub">Run <code>${esc(run.runId)}</code> · build ${esc(run.platform?.version)} · ${esc(run.startedAt)}${scriptPage ? ` · <a href="${esc(scriptPage)}">what the script update changed</a>` : ""}</p></header>
<main class="details">
<p class="verdict"><span class="pill ${vcls}" style="font-size:16px">${esc(vword)}</span> ${esc(vmeaning)}</p>
<ul class="reasons">${reasons}</ul>
<p class="sub">${compared} Judged on the plateau only: the ramp-up and ramp-down are left out.</p>
<div class="cards">${cards}</div>
<h2>Thresholds</h2>
<p class="sub">From <code>model.json</code> <code>thresholds.${esc(run.profile)}</code>${v.thresholdFactor !== 1 ? `, times the threshold factor ${esc(v.thresholdFactor)}` : ""}. A p95 is not judged where an operation has fewer than ${esc(p.minSamples ?? "?")} measurements.</p>
${thresholds}
<h2>Operations</h2>
<p class="sub">Δ is this run's p95 against the base's. Red: slower by more than ${esc(p.minEffectPct ?? "?")} % and ${esc(p.minEffectMs ?? "?")} ms (the minimum effect); green: faster by as much. «Request changed»: the sprint's script update changed what this operation sends, so part of its Δ is the script, not the product.</p>
${operations}
<h2>User actions</h2>
<p class="sub">One user action = one step of a group, the summed time of its requests (think time excluded).</p>
${actions}
<h2>Errors</h2>
<p class="sub">Every failed request, grouped by operation and error code (or its message without ids and numbers); the class comes from the plugin's table. Product and script errors count against the run; stand data and network errors are subtracted where a threshold is breached.</p>
${errors}
<h2>Trend</h2>
<p class="sub">The runs of this history line, oldest first. A line is the same environment, profile and load; a change of the load starts a new one.</p>
${trendTable}
<h2>Conditions</h2>
<table>${cond}</table>
<h3>Caveats</h3>
${caveats.length ? `<ul>${caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : '<p class="empty">None.</p>'}
</main></body></html>
`;
}
