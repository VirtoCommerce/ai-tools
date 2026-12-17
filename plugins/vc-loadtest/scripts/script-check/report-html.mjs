// scripts/script-check/report-html.mjs — the before/after report of a script update: ONE self-contained HTML page
// (D-052) for the person who reviews the sprint branch's PR. Built from the sprint's journal (decisions.json), the
// branch's diff against the base and the smoke attempts. No script, no external asset, no value of a secret (the
// journal never holds one; the diff is of graphql/, requests/, scenarios/ only). Pure: inputs in, HTML text out.

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CSS = `
:root{--bg:#f7f7f5;--card:#fff;--ink:#1f2328;--mute:#656d76;--line:#d8dee4;--ok:#1a7f37;--okbg:#dafbe1;--bad:#cf222e;--badbg:#ffebe9;--warn:#9a6700;--warnbg:#fff8c5;--info:#0969da;--infobg:#ddf4ff}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--card:#161b22;--ink:#e6edf3;--mute:#8d96a0;--line:#30363d;--ok:#3fb950;--okbg:#12261e;--bad:#f85149;--badbg:#2d1215;--warn:#d29922;--warnbg:#2e2310;--info:#4493f8;--infobg:#0c2d6b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 24px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 12px}
.sub{color:var(--mute);margin:0 0 20px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}.card b{display:block;font-size:24px}
.card span{color:var(--mute);font-size:13px}.pill{display:inline-block;border-radius:999px;padding:1px 10px;font-size:12.5px;font-weight:600}
.ok{color:var(--ok);background:var(--okbg)}.bad{color:var(--bad);background:var(--badbg)}.warn{color:var(--warn);background:var(--warnbg)}.info{color:var(--info);background:var(--infobg)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;vertical-align:top;padding:8px 12px;border-bottom:1px solid var(--line);font-size:14px}th{color:var(--mute);font-weight:600;font-size:12.5px;text-transform:uppercase;letter-spacing:.03em}
tr:last-child td{border-bottom:0}td.change{min-width:220px}.pill{white-space:nowrap}code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace}
details{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:8px 0}summary{cursor:pointer;padding:10px 14px;font-weight:600}
pre.diff{margin:0;padding:0 0 8px;overflow:auto;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
pre.diff span{display:block;padding:0 14px;white-space:pre}.a{background:var(--okbg)}.d{background:var(--badbg)}.h{color:var(--info)}
.empty{color:var(--mute);font-style:italic}.verdict{font-size:17px;margin:16px 0 0}
`;

const outcomeView = (o) => ({
  "ready-for-run": ["ok", "Ready for the run"],
  "blocked-product": ["bad", "Blocked — the storefront is broken where the run needs it"],
  "blocked-smoke": ["bad", "Blocked — the script could not be made to pass its smoke"],
  following: ["warn", "Updated — waiting for its smoke"],
  walked: ["info", "Walked"],
}[o] || ["info", o || "—"]);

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

/**
 * @param {{ decisions: object, diff?: string, base?: string, repoUrl?: string|null, generatedAt?: string }} input
 * @returns {string} the HTML page
 */
export function renderReport({ decisions: d, diff = "", base = "main", repoUrl = null, generatedAt = new Date().toISOString() }) {
  const entries = d.entries || [];
  const follow = entries.filter((e) => e.bin === "follow");
  const findings = entries.filter((e) => e.bin === "finding");
  const allAttempts = (d.smokes && d.smokes.attempts) || [];
  // A discarded attempt (the branch moved under it) is listed, never counted.
  const attempts = allAttempts.filter((a) => !a.discarded);
  const last = attempts[attempts.length - 1];
  const [ocls, otext] = outcomeView(d.outcome);
  const where = (e) => [e.group, e.step].filter(Boolean).join(" · ") || "—";
  const link = (path) => (repoUrl && d.branch ? `<a href="${esc(`${repoUrl}/blob/${d.branch}/${path}`)}"><code>${esc(path)}</code></a>` : `<code>${esc(path)}</code>`);
  const changeCell = (e) => {
    if (e.applied === true) return `<span class="pill ok">changed</span><br>${(e.change?.files || []).map((f) => `${link(f.path)}${f.lines?.length ? ` <span class="sub">lines ${esc(f.lines.slice(0, 6).join(", "))}${f.lines.length > 6 ? "…" : ""}</span>` : ""}`).join("<br>")}`;
    if (e.applied === false) return `<span class="pill warn">left as is</span><br><span class="sub">${esc(e.change?.reason || "")}</span>`;
    return `<span class="pill info">not applied yet</span><br><span class="sub">${esc(e.fixability === "mechanical" && e.kind !== "removed" ? "fix applies it" : "the agent wires it in the smoke loop")}</span>`;
  };
  const rowsFollow = follow.map((e) => `<tr><td>${esc(e.id)}</td><td>${esc(where(e))}</td><td><code>${esc(e.op || "")}</code><br><span class="sub">${esc(e.kind || e.detector || "")}</span></td><td>${esc(e.message)}</td><td class="change">${changeCell(e)}</td></tr>`).join("");
  const rowsFind = findings.map((e) => `<tr><td>${esc(e.id)}</td><td>${esc(e.detector || "")}${e.stopsJourney ? ' <span class="pill bad">stops the run</span>' : ""}${e.seenSince ? ` <span class="pill info">seen since ${esc(e.seenSince)}</span>` : ""}</td><td>${esc(where(e))}</td><td><code>${esc(e.op || "")}</code></td><td>${esc(e.message)}</td></tr>`).join("");
  const rowsSmoke = allAttempts.map((a) => `<tr><td>${esc(a.n)}</td><td><code>${esc(a.runId)}</code></td><td><code>${esc(String(a.sha || "").slice(0, 10))}</code></td><td>${a.discarded ? '<span class="pill warn">discarded</span>' : a.pass === true ? '<span class="pill ok">passed</span>' : a.pass === false ? '<span class="pill bad">failed</span>' : '<span class="pill info">running</span>'}</td><td>${esc((a.reasons || []).join("; ")) || "—"}${a.errors && Object.keys(a.errors).length ? `<br><span class="sub">errors: ${esc(Object.entries(a.errors).map(([k, v]) => `${k} ${v}`).join(", "))}</span>` : ""}</td></tr>`).join("");
  const blocks = diffBlocks(diff).map((f) => `<details${f.lines.length <= 80 ? " open" : ""}><summary><code>${esc(f.path)}</code></summary><pre class="diff">${f.lines.map((l) => `<span class="${l.cls}">${esc(l.text)}</span>`).join("")}</pre></details>`).join("");
  const noise = d.noise ? `${d.noise.total} request(s) the script never makes (images, fonts, third-party hosts, CORS) — counted, not judged.` : "";
  const walks = Object.entries(d.walks || {}).map(([g, ws]) => `${esc(g)}: ${ws.map((w) => `walk ${esc(w.walk)} — ${esc(w.steps)} steps, ${esc(w.calls)} calls`).join("; ")}`).join("<br>");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Load-test script update — sprint ${esc(d.sprint)}</title><style>${CSS}</style></head>
<body><main>
<h1>Load-test script update — sprint ${esc(d.sprint)}</h1>
<p class="sub">Branch <code>${esc(d.branch)}</code> against <code>${esc(base)}</code> · check <code>${esc(d.checkId || "—")}</code> · generated ${esc(generatedAt)}</p>
<p class="verdict"><span class="pill ${ocls}">${esc(otext)}</span>${d.smokes?.passedSha ? ` — the official run goes at <code>${esc(String(d.smokes.passedSha).slice(0, 12))}</code>` : ""}</p>
<div class="cards" style="margin-top:18px">
<div class="card"><b>${follow.length}</b><span>differences followed</span></div>
<div class="card"><b>${follow.filter((e) => e.applied === true).length}</b><span>changed in the script</span></div>
<div class="card"><b>${follow.filter((e) => e.applied === false).length}</b><span>left as is (reason given)</span></div>
<div class="card"><b>${follow.filter((e) => e.applied !== true && e.applied !== false).length}</b><span>not applied yet</span></div>
<div class="card"><b>${findings.length}</b><span>findings${findings.some((e) => e.stopsJourney) ? ` (${findings.filter((e) => e.stopsJourney).length} stop the run)` : ""}</span></div>
<div class="card"><b>${last ? (last.pass === true ? "✓" : last.pass === false ? "✗" : "…") : "—"}</b><span>smoke${attempts.length ? ` (attempt ${attempts.length} of 3)` : ""}</span></div>
</div>
<h2>What the live site does now, and what the script did</h2>
<p class="sub">Every difference between the browser walk and the script's files that the script follows. The script follows the storefront <em>when it works correctly</em>; a broken behaviour is a finding below, never a change.</p>
${follow.length ? `<table><tr><th>#</th><th>Where</th><th>Operation</th><th>Before → now</th><th>In the script</th></tr>${rowsFollow}</table>` : '<p class="empty">No difference: the script already matches the live site.</p>'}
<h2>Findings — left in the script as they are</h2>
<p class="sub">Errors and suspicious behaviour of the storefront seen in the walks. The script keeps its form there; a finding that stops the run blocks the official run until the product is fixed.</p>
${findings.length ? `<table><tr><th>#</th><th>Detector</th><th>Where</th><th>Operation</th><th>What was seen</th></tr>${rowsFind}</table>` : '<p class="empty">No findings.</p>'}
<h2>The change, before / after</h2>
${blocks || '<p class="empty">The branch changes no script file.</p>'}
<h2>Smoke</h2>
<p class="sub">A short run of the changed script in CI: every check() and every LOADTEST_ERROR line count; stock and network errors do not.</p>
${allAttempts.length ? `<table><tr><th>Attempt</th><th>Run</th><th>Sha</th><th>Result</th><th>Why</th></tr>${rowsSmoke}</table>` : '<p class="empty">Not run yet.</p>'}
<h2>The walks</h2>
<p class="sub">${walks || "—"}<br>${esc(noise)}${d.independence ? `<br>Independence of the two walks: ${esc(typeof d.independence === "string" ? d.independence : JSON.stringify(d.independence))}` : ""}</p>
</main></body></html>
`;
}
