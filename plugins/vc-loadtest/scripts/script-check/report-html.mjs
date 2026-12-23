// scripts/script-check/report-html.mjs — the colour before/after report of a script update: ONE self-contained HTML
// page (D-052, D-063) for the owner who reviews the sprint's PR. Built from the sprint's journal (decisions.json), the
// branch's classes (classifyBranchDiff — never marked by hand), the branch's diff against the base over every zone,
// and the smoke attempts. No script, no external asset, no value of a secret (the journal never holds one; the diff is
// of the zones a sprint branch may change, which hold none). Light and dark theme. Pure: inputs in, HTML text out.
//
// Colours, the same on the whole page: green = added, blue = changed, grey struck through = removed, a red frame and a
// `CRITICAL: <type>` label = changes comparability, load or thresholds (knowledge/harness-rules.md). The dry-run and
// the smoke attempts show the journeys' outcomes (journey_outcome: completed / skipped / failed and why) as
// information next to their verdict.
import { LOAD_TESTS } from "../lib/branch-rules.mjs";
import { FLOW_CSS, FLOW_HTML, FLOW_JS, scriptJson } from "./report-flow.mjs";

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const NEW_HISTORY_LINE = "new history line: the load itself changed, so the first clean run after it becomes the new base (D-087, D-088)";
export const LINE_CONTINUES = "the load is unchanged: the history line continues; the run report marks the operations whose requests changed (D-088)";

export const CSS = `
:root{--bg:#f7f7f5;--card:#fff;--ink:#1f2328;--mute:#656d76;--line:#d8dee4;--ok:#1a7f37;--okbg:#dafbe1;--bad:#cf222e;--badbg:#ffebe9;--warn:#9a6700;--warnbg:#fff8c5;--info:#0969da;--infobg:#ddf4ff;--rem:#6e7781;--rembg:#eaeef2}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--card:#161b22;--ink:#e6edf3;--mute:#8d96a0;--line:#30363d;--ok:#3fb950;--okbg:#12261e;--bad:#f85149;--badbg:#2d1215;--warn:#d29922;--warnbg:#2e2310;--info:#4493f8;--infobg:#0c2d6b;--rem:#8d96a0;--rembg:#21262d}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main.details{max-width:1160px;margin:0 auto;padding:24px 24px 64px}main.details h2{font-size:19px;margin:36px 0 12px}main.details h2.first{font-size:24px;margin-top:20px;padding-top:20px;border-top:1px solid var(--line)}h3{font-size:16px;margin:22px 0 8px}
.sub{color:var(--mute);margin:0 0 16px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}.card b{display:block;font-size:24px}
.card span{color:var(--mute);font-size:13px}.pill{display:inline-block;border-radius:999px;padding:1px 10px;font-size:12.5px;font-weight:600;white-space:nowrap}
.ok{color:var(--ok);background:var(--okbg)}.bad{color:var(--bad);background:var(--badbg)}.warn{color:var(--warn);background:var(--warnbg)}.info{color:var(--info);background:var(--infobg)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;vertical-align:top;padding:8px 12px;border-bottom:1px solid var(--line);font-size:14px}th{color:var(--mute);font-weight:600;font-size:12.5px;text-transform:uppercase;letter-spacing:.03em}
tr:last-child td{border-bottom:0}code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace}
.op{display:inline-block;margin:2px 4px 2px 0;padding:0 7px;border-radius:6px;font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid var(--line)}
.add{color:var(--ok);background:var(--okbg);border-color:var(--ok)}.chg{color:var(--info);background:var(--infobg);border-color:var(--info)}.rem{color:var(--rem);background:var(--rembg);text-decoration:line-through}
tr.add td{background:var(--okbg)}tr.chg td{background:var(--infobg)}tr.rem td{color:var(--rem);text-decoration:line-through}
.crit{border:2px solid var(--bad);border-radius:12px;padding:4px 18px 16px;background:var(--card);margin-top:18px}.crit h2{color:var(--bad);margin-top:14px}
.tag{display:inline-block;border:2px solid var(--bad);color:var(--bad);border-radius:6px;padding:0 6px;font-size:11.5px;font-weight:700;letter-spacing:.02em;white-space:nowrap;text-decoration:none}
.legend{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:14px 0 0;color:var(--mute);font-size:13px}
details{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:8px 0}details.critfile{border:2px solid var(--bad)}summary{cursor:pointer;padding:10px 14px;font-weight:600}
pre.diff{margin:0;padding:0 0 8px;overflow:auto;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
pre.diff span{display:block;padding:0 14px;white-space:pre}.a{background:var(--okbg)}.d{background:var(--badbg)}.h{color:var(--info)}
.empty{color:var(--mute);font-style:italic}.verdict{font-size:17px;margin:16px 0 0}ul.decide{margin:6px 0 0;padding-left:22px}
`;

const outcomeView = (o) => ({
  "ready-for-run": ["ok", "Ready for the run"],
  "blocked-product": ["bad", "Blocked — the storefront is broken where the run needs it"],
  "blocked-smoke": ["bad", "Blocked — the script could not be made to pass its smoke"],
  following: ["warn", "Updated — waiting for its smoke"],
  walked: ["info", "Walked"],
}[o] || ["info", o || "—"]);

/** A run's journey outcomes (smoke.mjs journeyOutcomes) as one cell: per group and result when the summary breaks them down, the failure lines. */
function journeysCell(j) {
  if (!j) return "—";
  const groups = Object.entries(j.byGroup || {}).map(([g, r]) => `${g}: ${Object.entries(r).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  const parts = [...(groups.length ? groups : j.total != null ? [`${j.total} journey(s)`] : []), ...(j.failures || []).map((f) => `${f.group} failed: ${f.message}`)];
  const failed = (j.failures || []).length || Object.values(j.byGroup || {}).some((r) => (r.failed || 0) > 0);
  return parts.length ? `${failed ? '<span class="pill warn">failed journeys</span><br>' : ""}${esc(parts.join("; "))}` : "—";
}

const tag = (type) => `<span class="tag">CRITICAL: ${esc(type)}</span>`;
const limit = (v) => (v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ") : "—");
const shortPath = (p) => (String(p).startsWith(LOAD_TESTS) ? String(p).slice(LOAD_TESTS.length) : String(p));

/** A unified diff → per-file blocks of classed lines. Pure. */
export function diffBlocks(diff) {
  const files = [];
  let cur = null;
  for (const line of String(diff || "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      cur = { path: (/ b\/(.+)$/.exec(line) || [])[1] || line, lines: [] };
      files.push(cur);
      continue;
    }
    if (!cur || /^(index |--- |\+\+\+ |new file|deleted file|similarity|rename )/.test(line)) continue;
    const cls = line.startsWith("@@") ? "h" : line.startsWith("+") ? "a" : line.startsWith("-") ? "d" : "";
    cur.lines.push({ cls, text: line });
  }
  return files;
}

/** The critical types each file carries, from the classes (file → Set of types). Pure. */
export function criticalFiles(classes) {
  const out = new Map();
  for (const c of (classes && classes.changes) || []) {
    if (c.class !== "critical") continue;
    const file = String(c.path).split("#")[0];
    if (!out.has(file)) out.set(file, new Set());
    out.get(file).add(c.critical);
  }
  return out;
}

/** The step map of one group, before and after, every operation coloured by its change. Pure. */
function stepMapTable(group, s, renamed) {
  const steps = [...new Set([...(s.before.steps || []), ...(s.after.steps || [])])];
  const rows = steps.map((step) => {
    const b = (s.before.requestMap || {})[step] || [];
    const a = (s.after.requestMap || {})[step] || [];
    const stepCls = !(s.before.steps || []).includes(step) ? "add" : !(s.after.steps || []).includes(step) ? "rem" : "";
    const before = b.map((o) => `<span class="op${a.includes(o) ? "" : " rem"}">${esc(o)}</span>`).join("") || '<span class="empty">—</span>';
    const after = a.map((o) => {
      if (b.includes(o)) return `<span class="op">${esc(o)}</span>`;
      const from = renamed.get(o);
      return from ? `<span class="op chg" title="renamed from ${esc(from)}">${esc(from)} → ${esc(o)}</span>` : `<span class="op add">${esc(o)}</span>`;
    }).join("") || '<span class="empty">—</span>';
    return `<tr${stepCls ? ` class="${stepCls}"` : ""}><td><b>${esc(step)}</b></td><td>${before}</td><td>${after}</td></tr>`;
  }).join("");
  return `<h3>${esc(group)}</h3><table><tr><th>Step</th><th>Before</th><th>After</th></tr>${rows}</table>`;
}

const KIND_VIEW = Object.freeze({ added: ["add", "added"], renamed: ["chg", "renamed"], removed: ["rem", "removed"], "selection-set-changed": ["chg", "document changed"], "variables-changed": ["chg", "variables changed"], "different-documents": ["chg", "two documents"] });

/**
 * @param {{ decisions: object, diff?: string, classes?: object|null, base?: string, repoUrl?: string|null, generatedAt?: string, flow?: object|null }} input
 *   flow: the interactive map's data (report-flow.mjs flowData), drawn first when given
 * @returns {string} the HTML page
 */
export function renderReport({ decisions: d, diff = "", classes = null, base = "main", repoUrl = null, generatedAt = new Date().toISOString(), flow = null }) {
  const c = classes || { changes: [], thresholds: [], delays: [], newOps: [], steps: {}, versions: null };
  const entries = d.entries || [];
  const follow = entries.filter((e) => e.bin === "follow");
  const findings = entries.filter((e) => e.bin === "finding");
  const allAttempts = (d.smokes && d.smokes.attempts) || [];
  // A discarded attempt (the branch moved under it) and a blocked-secret one are listed, never counted.
  const attempts = allAttempts.filter((a) => !a.discarded && !a.blockedSecret);
  const last = attempts[attempts.length - 1];
  const [ocls, otext] = outcomeView(d.outcome);
  const where = (e) => [e.group, e.step].filter(Boolean).join(" · ") || "—";
  const link = (path) => (repoUrl && d.branch ? `<a href="${esc(`${repoUrl}/blob/${d.branch}/${path}`)}"><code>${esc(path)}</code></a>` : `<code>${esc(path)}</code>`);
  const crit = (type) => (c.changes || []).filter((x) => x.class === "critical" && x.critical === type);
  const critCount = (c.changes || []).filter((x) => x.class === "critical").length;

  // ── the critical block, first after the verdict ──
  const v = c.versions;
  const versionRows = v ? [["modelVersion", v.before.modelVersion, v.after.modelVersion], ...Object.keys(v.after.profiles || {}).map((p) => [`profileVersion ${p}`, v.before.profiles?.[p], v.after.profiles[p]])].map(([k, a, b]) => `<tr${a !== b ? ' class="chg"' : ""}><td>${esc(k)}</td><td><code>${esc(a)}</code></td><td><code>${esc(b)}</code></td><td>${a !== b ? tag("comparability") : "same"}</td></tr>`).join("") : "";
  const stepCrit = crit("comparability").filter((x) => x.zone === "step-map" || x.zone === "group-steps");
  const thRows = (c.thresholds || []).map((t) => {
    const cls = t.action.startsWith("renamed") ? "chg" : t.action === "removed" ? "rem" : "add";
    return `<tr class="${cls}"><td>${esc(t.profile)}</td><td><code>${esc(t.from ? `${t.from} → ${t.op}` : t.op)}</code></td><td>${esc(limit(t.before))}</td><td>${esc(t.after ? limit(t.after) : "—")}</td><td>${esc(t.action)} ${t.action === "new — unjudged" ? "" : tag("thresholds")}</td></tr>`;
  }).join("");
  const pauseRows = (c.delays || []).some((p) => p.status === "new") ? [...(c.delays || []).filter((p) => p.status === "new"), ...(c.delays || []).filter((p) => p.status !== "new")].map((p) => `<tr${p.status === "new" ? ' class="add"' : ""}><td><code>${esc(p.name)}</code></td><td>${esc(`${p.min ?? "?"}–${p.max ?? "?"} s`)}</td><td>${p.status === "new" ? `estimate ${tag("load")}` : "existing"}</td></tr>`).join("") : "";
  const flowCrit = crit("comparability").filter((x) => x.zone === "pages" || x.zone === "journeys");
  const varCrit = crit("comparability").filter((x) => x.zone === "variants");
  const codeCrit = [...varCrit, ...crit("security"), ...crit("load").filter((x) => x.zone !== "pauses")].map((x) => `<li>${tag(x.critical)} <code>${esc(x.path)}</code> — ${esc(x.detail)}</li>`).join("");
  const decide = [
    (c.thresholds || []).some((t) => t.action.startsWith("renamed")) && "Keep the carried-over thresholds until the first clean run re-derives them?",
    (c.delays || []).some((p) => p.status === "new") && "Do the new pauses keep the run above <code>verdict.minOrdersPct</code> (completed orders)?",
    flowCrit.length && "Do the changed pages and journeys follow the storefront (the walks' HAR shows the new path)?",
    varCrit.length && "Do the changed operation variants (harness Rule 5) follow forms the walks' HAR shows — and is a new series wanted?",
    v && v.newHistoryLine && "The load changes: is a new base (no comparison with the earlier sprints) what you want?",
    crit("security").length && "Is the change to how the run takes its accounts and password needed?",
    (c.newOps || []).length && "The new operations have no threshold: derive one from a clean run.",
  ].filter(Boolean);
  const critical = critCount || (c.newOps || []).length ? `<section class="crit">
<h2>Critical changes — owner approval needed</h2>
${v ? `<p>${v.newHistoryLine ? `<b>${esc(NEW_HISTORY_LINE)}.</b>` : `${esc(LINE_CONTINUES[0].toUpperCase() + LINE_CONTINUES.slice(1))}.`}</p><table><tr><th>Version</th><th>Before</th><th>After</th><th></th></tr>${versionRows}</table>` : stepCrit.length ? `<p><b>The step map changes</b> — steps and requests do not start a new history line; the run report marks the operations they touch. (The versions were not computed${c.versionsError ? `: ${esc(c.versionsError)}` : " here"}.)</p>` : ""}
${stepCrit.length ? `<h3>Step map ${tag("comparability")}</h3><ul>${stepCrit.map((x) => `<li>${esc(x.detail)}</li>`).join("")}</ul>` : ""}
${flowCrit.length ? `<h3>Pages and journeys ${tag("comparability")}</h3><ul>${flowCrit.map((x) => `<li><code>${esc(x.path)}</code> — ${esc(x.detail.replace(`${x.path} `, ""))}</li>`).join("")}</ul>` : ""}
${thRows ? `<h3>Thresholds</h3><table><tr><th>Profile</th><th>Operation</th><th>Before</th><th>After</th><th>Action</th></tr>${thRows}</table>` : ""}
${pauseRows ? `<h3>Pauses</h3><p class="sub">A new pause (<code>model.json</code> <code>methodology.think</code>) is an estimate, not a measurement: it changes the load, and it is in the <code>modelVersion</code> hash — a new history line.</p><table><tr><th>Pause</th><th>min–max</th><th></th></tr>${pauseRows}</table>` : ""}
${codeCrit ? `<h3>Code the run's series, credentials or load depend on</h3><ul>${codeCrit}</ul>` : ""}
${decide.length ? `<h3>To decide</h3><ul class="decide">${decide.map((q) => `<li>${q}</li>`).join("")}</ul>` : ""}
</section>` : '<p class="sub" style="margin-top:18px">No critical change: the update keeps the step map, the pages, the journeys, the pauses and the thresholds.</p>';

  // ── step map, operations, findings, dry-run and smoke, the diff ──
  const renamed = new Map([...(c.thresholds || []).filter((t) => t.from).map((t) => [t.op, t.from]), ...follow.filter((e) => e.kind === "renamed" && e.from).map((e) => [e.op, e.from])]);
  const stepMaps = Object.entries(c.steps || {}).filter(([, s]) => JSON.stringify(s.before) !== JSON.stringify(s.after)).map(([g, s]) => stepMapTable(g, s, renamed)).join("");
  const changeCell = (e) => {
    if (e.applied === true) return `<span class="pill ok">changed</span><br>${(e.change?.files || []).map((f) => `${link(f.path)}${f.lines?.length ? ` <span class="sub">lines ${esc(f.lines.slice(0, 6).join(", "))}${f.lines.length > 6 ? "…" : ""}</span>` : ""}`).join("<br>")}`;
    if (e.applied === false) return `<span class="pill warn">left as is</span><br><span class="sub">${esc(e.change?.reason || "")}</span>`;
    return '<span class="pill info">not applied yet</span>';
  };
  const opLabel = (e) => {
    const [cls, word] = KIND_VIEW[e.kind] || ["", e.kind || e.detector || ""];
    return `<span class="op ${cls}">${esc(e.kind === "renamed" && e.from ? `${e.from} → ${e.op}` : e.op || "")}</span><br><span class="sub">${esc(word)}</span>`;
  };
  const rowsFollow = follow.map((e) => `<tr><td>${esc(e.id)}</td><td>${esc(where(e))}</td><td>${opLabel(e)}</td><td>${esc(e.message)}</td><td>${changeCell(e)}</td></tr>`).join("");
  const rowsFind = findings.map((e) => `<tr><td>${esc(e.id)}</td><td>${esc(e.detector || "")}${e.stopsJourney ? ' <span class="pill bad">stops the run</span>' : ""}${e.seenSince ? ` <span class="pill info">seen since ${esc(e.seenSince)}</span>` : ""}</td><td>${esc(where(e))}</td><td><code>${esc(e.op || "")}</code></td><td>${esc(e.message)}</td></tr>`).join("");
  const notCalled = (a) => (a.reasons || []).filter((r) => /was changed but not called/.test(r));
  const result = (a) => (a.discarded ? '<span class="pill warn">discarded</span>' : a.blockedSecret ? '<span class="pill warn">CI secret wrong — not counted</span>' : a.pass === true ? '<span class="pill ok">passed</span>' : a.pass === false ? '<span class="pill bad">failed</span>' : '<span class="pill info">running</span>');
  const called = (a) => (a.pass === undefined || a.discarded || a.blockedSecret ? "—" : notCalled(a).length ? `<span class="pill bad">no</span> ${esc(notCalled(a).join("; "))}` : '<span class="pill ok">yes</span>');
  const rowsSmoke = allAttempts.map((a) => `<tr><td>${esc(a.n)}</td><td><code>${esc(a.runId)}</code></td><td><code>${esc(String(a.sha || "").slice(0, 10))}</code></td><td>${result(a)}</td><td>${called(a)}</td><td>${journeysCell(a.journeys)}</td><td>${a.esIndex ? `<code>${esc(a.esIndex)}</code>` : "debug"}</td><td>${esc((a.reasons || []).join("; ")) || "—"}${a.errors && Object.keys(a.errors).length ? `<br><span class="sub">errors: ${esc(Object.entries(a.errors).map(([k, n]) => `${k} ${n}`).join(", "))}</span>` : ""}</td></tr>`).join("");
  const dr = d.dryRun;
  const drGroup = (g) => {
    const j = g.journeys;
    const jr = j ? ` · journeys ${["completed", "skipped", "failed"].map((k) => `${k} ${j[k] || 0}`).join(", ")}${Object.keys(j.reasons || {}).filter((k) => k !== "completed").length ? ` (${Object.entries(j.reasons).filter(([k]) => k !== "completed").map(([k, n]) => `${k} ×${n}`).join("; ")})` : ""}` : "";
    const nc = g.steps && (g.steps.notEntered || []).length ? ` · not covered: ${g.steps.notEntered.join(", ")}` : "";
    return `${esc(g.group)} ${g.ok ? "✓" : `✗ ${esc((g.problems || []).join("; "))}`} (${esc(g.requests)} requests${esc(jr)}${esc(nc)})`;
  };
  const cf = criticalFiles(c);
  const blocks = diffBlocks(diff).map((f) => {
    const types = cf.get(shortPath(f.path));
    return `<details${types ? ' class="critfile"' : ""}${f.lines.length <= 80 && !types ? " open" : ""}><summary><code>${esc(shortPath(f.path))}</code> ${types ? [...types].map(tag).join(" ") : ""}</summary><pre class="diff">${f.lines.map((l) => `<span class="${l.cls}">${esc(l.text)}</span>`).join("")}</pre></details>`;
  }).join("");
  const noise = d.noise ? `${d.noise.total} request(s) the script never makes (images, fonts, third-party hosts, CORS) — counted, not judged.` : "";
  const walks = Object.entries(d.walks || {}).map(([g, ws]) => `${esc(g)}: ${ws.map((w) => `walk ${esc(w.walk)} — ${esc(w.steps)} steps, ${esc(w.calls)} calls`).join("; ")}`).join("<br>");
  const status = [
    `<span>Verdict: <b>${esc(otext)}</b></span>`,
    `<span>Dry-run without the stand: <b>${dr ? (dr.pass ? "passed" : "failed") : "not run"}</b></span>`,
    `<span>Smoke on the stand: <b>${last ? (last.pass === true ? `passed at attempt ${attempts.length} of 3` : last.pass === false ? `failed (attempt ${attempts.length} of 3)` : "running") : "not run"}</b></span>`,
    critCount ? `<span><b>${critCount}</b> critical ${critCount === 1 ? "change" : "changes"} to approve</span>` : "<span>No critical change</span>",
  ].join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Load-test script update — sprint ${esc(d.sprint)}</title><style>${CSS}${FLOW_CSS}</style></head>
<body>
<header class="f-top"><div class="f-wrap">
<h1>Load-test script update — sprint ${esc(d.sprint)}</h1>
<p>The plugin walked the storefront like a real user, compared the requests it saw with the load script and updated the script. The map shows each kind of user's path through the storefront, where they choose and how often, and every request each step sends — coloured where this update changed it.</p>
<div class="f-status">${status}</div>
</div></header>
${flow ? `${FLOW_HTML}\n<script type="application/json" id="f-data">${scriptJson(flow)}</script>\n<script>${FLOW_JS}</script>` : ""}
<main class="details">
<h2 class="first">Details for the reviewer</h2>
<p class="sub">Branch <code>${esc(d.branch)}</code> against <code>${esc(base)}</code> · check <code>${esc(d.checkId || "—")}</code> · generated ${esc(generatedAt)}</p>
<p class="verdict"><span class="pill ${ocls}">${esc(otext)}</span>${d.smokes?.passedSha ? ` — the official run goes at <code>${esc(String(d.smokes.passedSha).slice(0, 12))}</code>` : ""}${critCount ? ` · <span class="tag">${critCount} CRITICAL</span>` : ""}</p>
<div class="legend"><span class="op add">added</span><span class="op chg">changed</span><span class="op rem">removed</span><span class="tag">CRITICAL: type</span><span>= changes comparability, load or thresholds — owner approval needed</span></div>
${critical}
<div class="cards" style="margin-top:18px">
<div class="card"><b>${follow.length}</b><span>differences followed</span></div>
<div class="card"><b>${follow.filter((e) => e.applied === true).length}</b><span>changed in the script</span></div>
<div class="card"><b>${follow.filter((e) => e.applied === false).length}</b><span>left as is (reason given)</span></div>
<div class="card"><b>${findings.length}</b><span>findings${findings.some((e) => e.stopsJourney) ? ` (${findings.filter((e) => e.stopsJourney).length} stop the run)` : ""}</span></div>
<div class="card"><b>${dr ? (dr.pass ? "✓" : "✗") : "—"}</b><span>dry-run${dr ? ` at ${esc(String(dr.sha || "").slice(0, 8))}` : ""}</span></div>
<div class="card"><b>${last ? (last.pass === true ? "✓" : last.pass === false ? "✗" : "…") : "—"}</b><span>smoke${attempts.length ? ` (attempt ${attempts.length} of 3)` : ""}</span></div>
</div>
<h2>Step map, before and after</h2>
<p class="sub">Each group's steps (<code>model.json</code> <code>groups.&lt;G&gt;.steps</code>) and the operations each step sends (<code>requestMap</code>).</p>
${stepMaps || '<p class="empty">The step map is unchanged.</p>'}
<h2>Operations — what the live site does now, and what the script did</h2>
<p class="sub">Every difference between the browser walks and the script's files that the script follows, with the walk's evidence. The script follows the storefront <em>when it works correctly</em>; a broken behaviour is a finding below, never a change.</p>
${follow.length ? `<table><tr><th>#</th><th>Where</th><th>Operation</th><th>Before → now (HAR)</th><th>In the script</th></tr>${rowsFollow}</table>` : '<p class="empty">No difference: the script already matches the live site.</p>'}
<h2>Findings — left in the script as they are</h2>
<p class="sub">Errors and suspicious behaviour of the storefront seen in the walks. The script keeps its form there; a finding that stops the run blocks the official run until the product is fixed.</p>
${findings.length ? `<table><tr><th>#</th><th>Detector</th><th>Where</th><th>Operation</th><th>What was seen</th></tr>${rowsFind}</table>` : '<p class="empty">No findings.</p>'}
<h2>Dry-run and smoke</h2>
<p class="sub">The dry-run runs every group once in Node on the walks' answers, before any smoke. The smoke is a short debug run in CI (its results go to a <code>debug__</code> index, never to the statistics): every check and every product or script LOADTEST_ERROR counts; stock and network errors do not.</p>
${dr ? `<p>Dry-run at <code>${esc(String(dr.sha || "").slice(0, 10))}</code>: ${dr.pass ? '<span class="pill ok">passed</span>' : '<span class="pill bad">failed</span>'}${dr.dirty ? ' <span class="pill warn">uncommitted changes</span>' : ""} — ${(dr.groups || []).map(drGroup).join(" · ")}</p>` : '<p class="empty">No dry-run yet.</p>'}
${allAttempts.length ? `<p class="sub">The journeys column shows each attempt's journey outcomes (harness v2 <code>journey_outcome</code>); it is information next to the verdict, not part of it.</p><table><tr><th>Attempt</th><th>Run</th><th>Sha</th><th>Result</th><th>Changed operations called</th><th>Journeys</th><th>Index</th><th>Why</th></tr>${rowsSmoke}</table>` : '<p class="empty">No smoke yet.</p>'}
<h2>The change, file by file</h2>
<p class="sub">The branch against <code>${esc(base)}</code>, every zone a sprint branch may change. A file with a red frame carries a critical change.</p>
${blocks || '<p class="empty">The branch changes no file.</p>'}
<h2>The walks</h2>
<p class="sub">${walks || "—"}<br>${esc(noise)}${d.independence ? `<br>Independence of the two walks: ${esc(typeof d.independence === "string" ? d.independence : JSON.stringify(d.independence))}` : ""}</p>
</main></body></html>
`;
}
