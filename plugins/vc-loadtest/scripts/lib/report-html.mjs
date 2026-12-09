// scripts/lib/report-html.mjs — report.html and report.md of a sprint, built by a script from the run folder (spec §7.4).
//
// Never written by the model: the same folder (and the same earlier folders) always give the same bytes — nothing
// here reads a clock, a random value, the environment or the network. Inputs are the files of reports/<NN-NN>/
// (run.json, summary.json, stand.json, verdict.json, signatures.json, decisions.json), reports/epochs.json, and the
// earlier sprints' folders for the trend (lib/history.mjs). A blocked sprint (no run) has decisions.json only.
//
// The first page is written for a person who reads only its top (§7.4 items 1–6): the verdict and why, official or
// not, what it is compared with, the three user actions that got worst and the three that got best, completed orders
// per minute, the findings, the script changes and the new epochs, the conditions in one line. report.md is that
// first page as text (the Jira comment's body). The further pages (items 7–15) follow in the HTML only.
import { join } from "node:path";
import { actionKey, aggregatesComparable, epochOf } from "./epochs.mjs";
import { readJson } from "./core.mjs";
import { extractAny } from "./summary.mjs";

const OFFICIAL = new Set(["PASS", "DEGRADED", "FAIL"]);
const BLOCKED = new Set(["blocked-product", "blocked-debug"]);
const TREND_RUNS = 8;

const esc = (s) => String(s ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const ms = (v) => (isNum(v) ? `${Math.round(v).toLocaleString("en-US")} ms` : "—");
const pct = (v) => (isNum(v) ? `${v > 0 ? "+" : ""}${v.toFixed(1)} %` : "—");
const rate = (v) => (isNum(v) ? `${(v * 100).toFixed(3)} %` : "—");
const delta = (now, ref) => (isNum(now) && isNum(ref) && ref > 0 ? ((now - ref) / ref) * 100 : null);

/** The judged summary, or null (an unknown or missing summary never throws here: the verdict already said why). */
function judged(raw) {
  if (!raw) return null;
  try { return extractAny(raw); } catch { return null; }
}

/** Read one folder's files (a missing file is null). */
export function readFolderFiles(dir) {
  const f = (n) => readJson(join(dir, n));
  return { run: f("run.json"), summary: f("summary.json"), stand: f("stand.json"), verdict: f("verdict.json"), signatures: f("signatures.json"), decisions: f("decisions.json") };
}

/**
 * The per-action comparison with the baseline sprint, inside one epoch only (§6.1a): an action whose epoch began
 * after the baseline is "new epoch", not a Δ. Sorted, so the page is stable.
 */
export function actionDeltas({ sprint, steps, baseSprint, baseSteps, epochs, params }) {
  const out = [];
  for (const [key, s] of Object.entries(steps || {}).sort(([a], [b]) => a.localeCompare(b))) {
    const b = (baseSteps || {})[key];
    const epoch = epochOf(epochs, s.group, s.step, sprint);
    const sameEpoch = !!b && (!epoch || (baseSprint && epoch <= baseSprint));
    const d = sameEpoch ? delta(s.p95, b.p95) : null;
    const beyond = isNum(d) && params && isNum(params.minEffectPct) && isNum(params.minEffectMs)
      ? Math.abs(d) > params.minEffectPct && Math.abs(s.p95 - b.p95) > params.minEffectMs
      : isNum(d);
    out.push({ action: key, group: s.group, step: s.step, samples: s.samples, p50: s.p50, p95: s.p95, p99: s.p99, baseP95: b ? b.p95 : null, deltaPct: d, beyond, epoch, newEpoch: !!b && !sameEpoch, noBase: !b });
  }
  return out;
}

/** Which calls explain an action's change: its followed changes and findings in the journal. */
const explainers = (decisions, a) => ((decisions && decisions.entries) || []).filter((e) => e.group === a.group && e.step === a.step).map((e) => `${e.id} ${e.op || e.detector || e.kind}`);

/** Everything the pages show, computed once. Pure. */
export function reportModel({ sprint, folder, epochs, earlier = [] }) {
  const { run, stand, verdict, signatures, decisions } = folder;
  const summary = judged(folder.summary);
  const v = verdict || null;
  const outcome = decisions && BLOCKED.has(decisions.outcome) && !run ? decisions.outcome : null;
  const head = outcome ? "BLOCKED" : v ? v.verdict : "NO VERDICT";
  const official = !outcome && v && OFFICIAL.has(v.verdict) && v.official !== false;
  const whyNot = outcome ? (outcome === "blocked-product" ? "blocked: a finding stops a user journey — the storefront, not the script; no run was made" : "blocked: the debug smoke did not pass in three attempts; no run was made")
    : !v ? "no verdict.json in the folder"
      : !OFFICIAL.has(v.verdict) ? `${v.verdict} is not a measurement and is not merged`
        : v.official === false ? "not an official run (a smoke or a threshold factor)" : null;
  // The baseline sprint: the earlier folder of the verdict's baseline run, else the latest earlier sprint with a run.
  const baseId = v && v.comparedWith && v.comparedWith.baseline;
  const withRun = earlier.filter((e) => e.run);
  const base = withRun.find((e) => e.run.runId === baseId) || withRun[withRun.length - 1] || null;
  const baseSummary = base ? judged(base.summary) : null;
  const steps = (summary && summary.steps) || {};
  const actions = actionDeltas({ sprint, steps, baseSprint: base && base.sprint, baseSteps: baseSummary && baseSummary.steps, epochs, params: v && v.params });
  const judgedA = actions.filter((a) => isNum(a.deltaPct) && a.beyond);
  const worst = [...judgedA].filter((a) => a.deltaPct > 0).sort((a, b) => b.deltaPct - a.deltaPct || a.action.localeCompare(b.action)).slice(0, 3);
  const best = [...judgedA].filter((a) => a.deltaPct < 0).sort((a, b) => a.deltaPct - b.deltaPct || a.action.localeCompare(b.action)).slice(0, 3);
  const plateauMin = v && isNum(v.plateauMs) && v.plateauMs > 0 ? v.plateauMs / 60000 : null;
  const opm = (s) => (plateauMin && s && s.orders && isNum(s.orders.completed) ? s.orders.completed / plateauMin : null);
  const newEpochs = ((epochs && epochs.epochs) || []).filter((e) => e.since === sprint).sort((a, b) => a.action.localeCompare(b.action));
  const comparable = aggregatesComparable(epochs || { epochs: [] }, sprint, steps);
  const entries = (decisions && decisions.entries) || [];
  const isObs = (e) => /^O[0-9]/.test(String(e.detector || ""));
  const findings = entries.filter((e) => e.bin === "finding" && !isObs(e));
  // Observations (O1–O3, D-027/D-028): context, never a blocker — one line per detector and operation, with counts.
  const obsMap = new Map();
  for (const e of entries.filter((x) => x.bin === "finding" && isObs(x))) {
    const k = `${e.detector}|${e.op || ""}`;
    const o = obsMap.get(k) || { detector: e.detector, op: e.op || null, count: 0, ids: [], actions: new Set(), message: e.message, seenSince: e.seenSince || null };
    o.count++;
    o.ids.push(e.id);
    o.actions.add(`${e.group || "*"}/${e.step || "*"}`);
    obsMap.set(k, o);
  }
  const observations = [...obsMap.values()].map((o) => ({ ...o, actions: [...o.actions].sort() })).sort((a, b) => a.detector.localeCompare(b.detector) || String(a.op).localeCompare(String(b.op)));
  const changes = entries.filter((e) => e.bin === "follow");
  const trend = [...withRun.slice(-(TREND_RUNS - 1)), ...(run ? [{ sprint, run, summary: folder.summary, verdict: v }] : [])].map((e) => ({ sprint: e.sprint, runId: e.run.runId, verdict: e.verdict && e.verdict.verdict, steps: (judged(e.summary) || {}).steps || {} }));
  return { sprint, run, summary, stand, verdict: v, signatures, decisions, outcome, head, official, whyNot, base, actions, worst, best, ordersPerMin: opm(summary), baseOrdersPerMin: opm(baseSummary), newEpochs, comparable, findings, observations, changes, trend, epochs };
}

// ── the first page ──

function comparedLine(m) {
  if (m.outcome) return "nothing measured — the sprint is blocked before the run";
  if (!m.base) return "nothing to compare with: this is a new baseline";
  const fresh = m.newEpochs.map((e) => e.action);
  const tail = fresh.length ? `; in a new epoch since ${m.sprint}: ${fresh.join(", ")} (§6.1a)` : "";
  const agg = m.comparable.comparable ? "" : `; run-wide aggregates are not comparable (${Math.round(m.comparable.share * 100)} % of the plateau's actions are in a new epoch)`;
  return `compared with ${m.base.sprint} (run ${m.base.run.runId}) on every user action${tail}${agg}`;
}

function conditionsLine(m) {
  const r = m.run || {};
  return [`platform ${r.platform?.version ?? "?"}`, `storefront ${r.storefront?.version ?? r.theme?.version ?? "?"}`, `profile ${r.profile ?? "?"} (${r.profileVersion ?? "?"})`, `reset id ${r.resetId ?? "unknown"}`, `stand ${m.stand ? m.stand.decision : "not checked"}`].join(" · ");
}

const actionLine = (m, a) => `${a.action}: p95 ${ms(a.p95)} (${pct(a.deltaPct)} vs ${ms(a.baseP95)})${explainers(m.decisions, a).length ? ` — ${explainers(m.decisions, a).join(", ")}` : ""}`;

/** The first page as lines of text: report.md, and the HTML's top. */
export function firstPage(m) {
  const v = m.verdict;
  const why = m.outcome ? m.whyNot : v ? (v.reasons || []).filter((r) => r.code !== "NEW_BASELINE").map((r) => r.message).join("; ") || "within the thresholds" : "—";
  const L = [];
  L.push(`# Load test ${m.sprint}: ${m.head}`, "");
  L.push(`**${m.head}** — ${why}`, "");
  L.push(m.official ? "Official: the harness's loadtest-gate merges this sprint branch." : `Not official — ${m.whyNot}.`, "");
  L.push(`Compared: ${comparedLine(m)}.`, "");
  if (!m.outcome) {
    L.push("**Worst user actions**", "");
    L.push(...(m.worst.length ? m.worst.map((a) => `- ${actionLine(m, a)}`) : ["- none beyond the minimum effect"]), "");
    L.push("**Best user actions**", "");
    L.push(...(m.best.length ? m.best.map((a) => `- ${actionLine(m, a)}`) : ["- none beyond the minimum effect"]), "");
    L.push(`Completed orders per minute (plateau): ${isNum(m.ordersPerMin) ? m.ordersPerMin.toFixed(1) : "—"}${isNum(m.baseOrdersPerMin) ? ` (base ${m.baseOrdersPerMin.toFixed(1)}, ${pct(delta(m.ordersPerMin, m.baseOrdersPerMin))})` : ""}.`, "");
  }
  L.push(`**Findings: ${m.findings.length}**${m.findings.some((f) => f.stopsJourney) ? " (a journey stopped)" : ""}`, "");
  L.push(...m.findings.map((f) => `- ${f.id} ${f.detector || ""} ${f.group || ""}/${f.step || "*"}${f.op ? ` ${f.op}` : ""}: ${f.message}${f.stopsJourney ? " — stops the journey" : ""}${f.seenSince ? ` (seen since ${f.seenSince})` : ""}`), ...(m.findings.length ? [""] : []));
  if (m.observations.length) {
    L.push(`**Observations (context, not blockers): ${m.observations.reduce((a, o) => a + o.count, 0)}**`, "");
    L.push(...m.observations.map((o) => `- ${o.detector} ${o.op || "*"} ×${o.count} in ${o.actions.length} action(s): ${o.message.replace(/^[^:]*: /, "")}${o.seenSince ? ` (seen since ${o.seenSince})` : ""}`), "");
  }
  L.push(`**Script changes: ${m.changes.length}**, new epochs: ${m.newEpochs.length}`, "");
  // The first page sums the changes up; every change, with its reason, is in report.html §Script changes.
  const applied = m.changes.filter((c) => c.applied === true);
  const ops = [...new Set(applied.map((c) => c.op).filter(Boolean))].sort();
  if (applied.length) L.push(`- applied ${applied.length}: ${ops.join(", ")}`);
  const notWhy = new Map();
  for (const c of m.changes.filter((x) => x.applied !== true)) {
    const r = c.applied === false ? String((c.change && c.change.reason) || "—").replace(/\b[A-Z][A-Za-z]+(?=[ :'"]|$)/g, "<op>").replace(/\(Group[^)]*\)/g, "").replace(/\s+/g, " ").slice(0, 120) : "pending";
    notWhy.set(r, (notWhy.get(r) || 0) + 1);
  }
  L.push(...[...notWhy.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => `- not applied ${n}: ${r}`));
  L.push(...m.newEpochs.map((e) => `- new epoch ${e.action}: ${e.reason}${e.decisions.length ? ` (${e.decisions.join(", ")})` : ""}`), ...(m.changes.length || m.newEpochs.length ? [""] : []));
  L.push(`Conditions: ${conditionsLine(m)}.`);
  return L;
}

// ── the further pages ──

function table(head, rows) {
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** One small SVG per user action: p95 over the trend's runs, a dashed break where the action's epoch began. */
export function trendSvg(m, action) {
  const pts = m.trend.map((t) => ({ sprint: t.sprint, p95: (t.steps[action] || {}).p95 }));
  const vals = pts.map((p) => p.p95).filter(isNum);
  if (!vals.length) return "";
  const W = 260; const H = 70; const pad = 6;
  const max = Math.max(...vals); const min = Math.min(...vals); const span = max - min || 1;
  const x = (i) => (pts.length === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (pts.length - 1));
  const y = (v) => H - pad - ((v - min) / span) * (H - 2 * pad);
  const line = pts.map((p, i) => (isNum(p.p95) ? `${x(i).toFixed(1)},${y(p.p95).toFixed(1)}` : null)).filter(Boolean).join(" ");
  const [g, ...rest] = action.split("/");
  const breaks = pts.map((p, i) => ((m.epochs?.epochs || []).some((e) => e.group === g && e.step === rest.join("/") && e.since === p.sprint) ? `<line x1="${x(i).toFixed(1)}" y1="0" x2="${x(i).toFixed(1)}" y2="${H}" class="break"/>` : "")).join("");
  const dots = pts.map((p, i) => (isNum(p.p95) ? `<circle cx="${x(i).toFixed(1)}" cy="${y(p.p95).toFixed(1)}" r="2"><title>${esc(p.sprint)}: ${esc(ms(p.p95))}</title></circle>` : "")).join("");
  return `<figure><figcaption>${esc(action)}</figcaption><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="p95 of ${esc(action)} over ${pts.length} runs">${breaks}<polyline points="${line}"/>${dots}</svg></figure>`;
}

const CSS = "body{font:14px/1.45 system-ui,sans-serif;max-width:1100px;margin:24px auto;padding:0 16px;color:#1b1b1b}h1{font-size:30px;margin:0 0 4px}.v{font-size:44px;font-weight:700}.PASS{color:#1a7f37}.DEGRADED{color:#9a6700}.FAIL,.BLOCKED{color:#cf222e}.INCONCLUSIVE{color:#57606a}table{border-collapse:collapse;margin:8px 0 18px;width:100%}th,td{border:1px solid #d0d7de;padding:3px 6px;text-align:left;vertical-align:top}th{background:#f6f8fa}section.first{border-bottom:3px solid #1b1b1b;padding-bottom:12px;margin-bottom:20px}figure{display:inline-block;margin:4px 8px}figcaption{font-size:12px}svg polyline{fill:none;stroke:#0969da;stroke-width:1.5}svg circle{fill:#0969da}svg .break{stroke:#cf222e;stroke-dasharray:3 3}";

/** report.html and report.md for one sprint folder. Pure: same inputs ⇒ same bytes. */
export function renderReport(input) {
  const m = reportModel(input);
  const md = `${firstPage(m).join("\n")}\n`;
  const v = m.verdict || {};
  const H = [];
  H.push("<!DOCTYPE html>", `<html lang="en"><head><meta charset="utf-8"><title>Load test ${esc(m.sprint)}: ${esc(m.head)}</title><style>${CSS}</style></head><body>`);
  H.push(`<section class="first"><h1>Load test ${esc(m.sprint)}</h1><div class="v ${esc(m.head)}">${esc(m.head)}</div>`);
  const fp = firstPage(m).slice(2).filter((l) => l !== "");
  let inList = false;
  for (const l of fp) {
    const li = l.startsWith("- ");
    if (li && !inList) H.push("<ul>");
    if (!li && inList) H.push("</ul>");
    inList = li;
    H.push(li ? `<li>${esc(l.slice(2))}</li>` : `<p>${esc(l).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</p>`);
  }
  if (inList) H.push("</ul>");
  H.push("</section>");
  if (!m.outcome) {
    H.push("<h2>7. Thresholds (SLO)</h2>");
    H.push((v.thresholds || []).length ? table(["Threshold", "Limit", "Observed", "Met"], v.thresholds.map((t) => {
      const isRate = String(t.key).startsWith("error rate");
      return [esc(t.key), esc(isRate ? rate(t.limit) : ms(t.limit)), esc(isRate ? rate(t.observed) : ms(t.observed)), esc(t.met === null ? t.note || "not judged" : t.met ? "yes" : t.adjustedMet ? "no — environment only" : "NO")];
    })) : "<p>No thresholds judged.</p>");
    H.push("<h2>8. Per user action</h2>");
    H.push(table(["Action", "Samples", "p50", "p95", "p99", "Base p95", "Δ p95", "Epoch"], m.actions.map((a) => [esc(a.action), esc(a.samples), esc(ms(a.p50)), esc(ms(a.p95)), esc(ms(a.p99)), esc(ms(a.baseP95)), esc(a.newEpoch ? "new epoch" : a.noBase ? "no base" : `${pct(a.deltaPct)}${a.beyond ? "" : " (within noise)"}`), esc(a.epoch ? `since ${a.epoch}` : "—")])));
    H.push("<h2>8. Per operation</h2>");
    H.push(table(["Operation", "Samples", "p50", "p95", "p99", "RPS", "Errors", "Δ baseline", "Δ median 3 clean", "Note"], (v.operations || []).map((o) => [esc(o.op), esc(o.samples), esc(ms(o.p50)), esc(ms(o.p95)), esc(ms(o.p99)), esc(o.rps ?? "—"), esc(rate(o.errorRate)), esc(pct(o.deltaBaselinePct)), esc(pct(o.deltaMedianPct)), esc([o.degraded ? "DEGRADED" : "", o.fewSamples ? "few measurements" : ""].filter(Boolean).join(", ") || (o.degradedJudged ? "within the minimum effect" : "not judged"))])));
    H.push("<h2>9. Why</h2><p>Dependency breakdown, exceptions and Profiler come from App Insights — Post-MVP (§7.3).</p>");
    H.push("<h2>10. Errors by signature</h2>");
    const sig = (m.signatures && m.signatures.signatures) || [];
    H.push(sig.length ? table(["Signature", "Class", "Count"], sig.map((s) => [esc(s.signature), esc(`${s.class}${s.classDetermined === false ? " (not determined)" : ""}`), esc(s.count)])) : `<p>${m.signatures ? "No errors." : "No job log: error classes unknown."}</p>`);
  }
  H.push("<h2>11. Findings</h2>");
  H.push(m.findings.length ? table(["Id", "Detector", "Action", "Operation", "What", "Stops", "Evidence", "Seen since"], m.findings.map((f) => [esc(f.id), esc(f.detector), esc(`${f.group || "*"}/${f.step || "*"}`), esc(f.op), esc(f.message), esc(f.stopsJourney ? "yes" : "no"), esc(((f.evidence && f.evidence.harEntries) || []).join(", ")), esc(f.seenSince)])) : "<p>None.</p>");
  H.push("<h3>Observations — context, not blockers (O1 null root without errors, O2 empty-cart state, O3 cancelled by the page)</h3>");
  H.push(m.observations.length ? table(["Detector", "Operation", "Count", "Actions", "Example", "Journal ids", "Seen since"], m.observations.map((o) => [esc(o.detector), esc(o.op), esc(String(o.count)), esc(o.actions.join(", ")), esc(o.message), esc(o.ids.join(", ")), esc(o.seenSince)])) : "<p>None.</p>");
  H.push("<h2>12. Journal</h2>");
  H.push(m.changes.length ? table(["Id", "Kind", "Action", "Operation", "Applied", "Change"], m.changes.map((c) => [esc(c.id), esc(c.kind || c.detector), esc(`${c.group || "*"}/${c.step || "*"}`), esc(c.op), esc(c.applied === true ? "yes" : c.applied === false ? "no" : "pending"), esc(c.change ? (c.change.files || []).map((f) => `${f.path}:${(f.lines || []).join("-")}`).join(", ") || c.change.reason : "—")])) : "<p>No script change.</p>");
  const att = (m.decisions && m.decisions.debug && m.decisions.debug.attempts) || [];
  H.push(att.length ? table(["Debug attempt", "Sha", "Result", "Run", "Reasons"], att.map((a) => [esc(a.n), esc(String(a.sha || "").slice(0, 10)), esc(a.result), a.url ? `<a href="${esc(a.url)}">${esc(a.runId)}</a>` : esc(a.runId), esc((a.reasons || []).join("; "))])) : "<p>No debug attempt recorded.</p>");
  if (!m.outcome) {
    H.push(`<h2>13. Trend — the last ${m.trend.length} run(s), p95 per user action</h2><p>A dashed red line marks the start of a new epoch.</p>`);
    H.push(m.actions.map((a) => trendSvg(m, a.action)).join(""));
  }
  H.push("<h2>14. Conditions</h2>");
  const r = m.run || {};
  H.push(table(["Build", "Reset id", "Profile (version)", "Settings version", "Generator", "k6", "Window (UTC)", "Harness"], [[esc(r.platform?.version), esc(r.resetId), esc(`${r.profile ?? "—"} (${r.profileVersion ?? "—"})`), esc(r.modelVersion), esc(r.generator?.location), esc(`${r.k6?.version ?? "—"} exit ${r.k6?.exitCode ?? "—"}`), esc(`${r.startedAt ?? "—"} – ${r.endedAt ?? "—"}`), esc(`${String(r.github?.sha ?? "").slice(0, 10)} on ${r.github?.ref ?? "—"}`)]]));
  H.push(`<p>Stand check: ${esc(m.stand ? m.stand.decision : "none")}. Pods, restarts, CPU (App Insights): Post-MVP.</p>`);
  H.push("<h2>15. Caveats</h2><ul>");
  H.push(...[...(v.caveats || []), ...(v.clean === false ? [`not a clean run: ${(v.cleanReasons || []).join("; ")}`] : []), ...(m.decisions && m.decisions.independence ? Object.entries(m.decisions.independence).sort(([a], [b]) => a.localeCompare(b)).map(([g, i]) => `${g}: walks ${i}`) : [])].map((c) => `<li>${esc(c)}</li>`));
  H.push("</ul></body></html>", "");
  return { html: H.join("\n"), md, model: m };
}
