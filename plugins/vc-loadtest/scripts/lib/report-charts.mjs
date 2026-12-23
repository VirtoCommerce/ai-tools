// scripts/lib/report-charts.mjs — the look and the inline SVG charts of the run report (lib/report-page.mjs). Pure:
// values in, markup out; no script — a chart's tooltip is the SVG <title>. Colours follow the dataviz status palette:
// good / warning / critical, each always with an icon and a word, never colour alone. A history is ONE blue series;
// the base, the threshold and the usual range are reference marks on the same axis — never a second axis.
export const esc = (v) => String(v ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
export const ms = (v) => (isNum(v) ? `${Math.round(v).toLocaleString("en-US")} ms` : "—");
export const int = (v) => (isNum(v) ? Math.round(v).toLocaleString("en-US") : "—");
export const pct = (v, d = 0) => (isNum(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)} %` : "—");
export const rate = (v) => (isNum(v) ? `${(v * 100).toFixed(3)} %` : "—");

export const STATUS = {
  good: { cls: "s-good", icon: "✓", word: "OK" },
  better: { cls: "s-good", icon: "▼", word: "faster" },
  warn: { cls: "s-warn", icon: "!", word: "slower" },
  bad: { cls: "s-bad", icon: "✕", word: "breached" },
  na: { cls: "s-na", icon: "·", word: "not judged" },
};
export const VERDICT_STATUS = { PASS: "good", DEGRADED: "warn", FAIL: "bad", INCONCLUSIVE: "na" };
const VERDICT_ICON = { PASS: "✓", DEGRADED: "!", FAIL: "✕", INCONCLUSIVE: "?" };
export const chip = (status, text) => `<span class="chip ${STATUS[status].cls}"><b>${STATUS[status].icon}</b>${esc(text ?? STATUS[status].word)}</span>`;
export const vchip = (v, big = false) => `<span class="chip ${STATUS[VERDICT_STATUS[v] || "na"].cls}${big ? " big" : ""}"><b>${VERDICT_ICON[v] || "?"}</b>${esc(v)}</span>`;
const COLOR = { good: "var(--good)", better: "var(--good)", warn: "var(--warn)", bad: "var(--bad)", na: "var(--na)" };
export const statusColor = (s) => COLOR[s] || COLOR.na;

export const CSS = `
:root{color-scheme:light;--page:#f9f9f9;--surface:#fff;--ink:#191919;--ink2:#666;--grid:#e7e7e7;--axis:#c2c2c2;--ring:rgba(11,11,11,.10);
--series:#257de0;--series-soft:#cce3fd;--good:#0aac23;--good-ink:#006c10;--good-bg:#e3f6e6;--warn:#fbb315;--warn-ink:#8a5a00;--warn-bg:#fff4d6;
--bad:#dc3c3d;--bad-ink:#b0262a;--bad-bg:#fde6e6;--na:#9c9c9c;--na-bg:#efefef;--div-neg:#257de0;--div-mid:#efefef;--div-pos:#dc3c3d}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--page:#0b0b0b;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;--axis:#474747;--ring:rgba(255,255,255,.10);
--series:#338ced;--series-soft:#0e3d7e;--good:#0aac23;--good-ink:#53c556;--good-bg:#10301a;--warn:#fbb315;--warn-ink:#fbb315;--warn-bg:#3a2c08;
--bad:#dc3c3d;--bad-ink:#f07071;--bad-bg:#3d1414;--na:#9c9c9c;--na-bg:#2a2a2a;--div-neg:#338ced;--div-mid:#383838;--div-pos:#eb6263}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:28px 24px 80px}h1{font-size:24px;margin:0}h2{font-size:19px;margin:40px 0 4px}h3{font-size:15px;margin:0 0 6px}
.sub{color:var(--ink2);margin:2px 0 14px;font-size:14px}.muted{color:var(--ink2)}.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.card{background:var(--surface);border-radius:12px;box-shadow:0 0 0 1px var(--ring);padding:16px 18px}.card.flat{padding:4px 8px}.card.scroll{overflow:auto}
.grid{display:grid;gap:12px}.g4{grid-template-columns:repeat(4,1fr)}.g2{grid-template-columns:repeat(2,1fr)}
@media (max-width:900px){.g4{grid-template-columns:repeat(2,1fr)}.g2{grid-template-columns:1fr}}
.chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:1px 10px 1px 8px;font-size:12.5px;font-weight:600;white-space:nowrap}
.chip b{font-size:12px}.chip.big{font-size:20px;padding:4px 16px 4px 12px}.chip.big b{font-size:18px}
.s-good{color:var(--good-ink);background:var(--good-bg)}.s-warn{color:var(--warn-ink);background:var(--warn-bg)}.s-bad{color:var(--bad-ink);background:var(--bad-bg)}.s-na{color:var(--ink2);background:var(--na-bg)}
.tile .label{color:var(--ink2);font-size:13px}.tile .value{font-size:28px;font-weight:650;line-height:1.2;margin:2px 0}.tile .delta{font-size:13px}
.d-good{color:var(--good-ink)}.d-warn{color:var(--warn-ink)}.d-bad{color:var(--bad-ink)}
table{width:100%;border-collapse:collapse}th,td{padding:7px 10px;border-bottom:1px solid var(--grid);font-size:13.5px;text-align:left;vertical-align:middle}
th{color:var(--ink2);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}tr:last-child td{border-bottom:0}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace}a{color:var(--series)}
details{background:var(--surface);border-radius:12px;box-shadow:0 0 0 1px var(--ring);margin:10px 0}summary{cursor:pointer;padding:12px 16px;font-weight:600}details>div{padding:0 16px 14px}
.hero{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap}.hero .why{flex:1;min-width:280px}.hero .headline{margin:6px 0 0;font-size:16px}
.why ul{margin:6px 0 0;padding-left:20px}.why li{margin:2px 0}.states{margin:10px 0 0;display:flex;gap:8px;flex-wrap:wrap}
.legend{display:flex;gap:14px;flex-wrap:wrap;color:var(--ink2);font-size:12.5px;margin:6px 0 10px}.legend i{display:inline-block;width:14px;height:0;border-top:2px solid;vertical-align:middle;margin-right:5px}
svg text{fill:var(--ink2);font:11px system-ui,sans-serif}svg .hit:hover{opacity:.8}
`;

/** Sparkline: the history as one blue line, the last point in its status colour, the base dotted. Nulls are gaps. */
export function sparkline(values, { w = 120, h = 32, status = "good", ref = null } = {}) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => isNum(v));
  if (!pts.length) return "";
  const all = [...pts.map(([, v]) => v), ...(isNum(ref) ? [ref] : [])];
  const lo = Math.min(...all) * 0.92;
  const hi = Math.max(...all) * 1.05;
  const x = (i) => (values.length > 1 ? 3 + (i * (w - 8)) / (values.length - 1) : w - 5);
  const y = (v) => h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6);
  const line = pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const r = isNum(ref) ? `<line x1="0" x2="${w}" y1="${y(ref).toFixed(1)}" y2="${y(ref).toFixed(1)}" stroke="var(--axis)" stroke-dasharray="2 3"/>` : "";
  const [li, lv] = pts.at(-1);
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="history">${r}<polyline points="${line}" fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round"/><circle cx="${x(li).toFixed(1)}" cy="${y(lv).toFixed(1)}" r="4" fill="${statusColor(status)}" stroke="var(--surface)" stroke-width="2"/></svg>`;
}

/**
 * History line chart: x = runs, one blue line, each point coloured by that run's status; dashed red threshold (named
 * instead when far above the data, so the movement stays readable), dotted base, the usual range of earlier clean
 * runs as a soft band. The axis is zoomed to the data; one axis.
 */
export function historyChart({ labels, values, statuses, threshold = null, base = null, band = null, w = 360, h = 170, fmt = ms, title = "" }) {
  const L = 50, R = 22, T = 16, B = 24;
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => isNum(v));
  if (!pts.length) return '<p class="muted">Not measured.</p>';
  const seen = [...pts.map(([, v]) => v), ...(isNum(base) ? [base] : []), ...(band || []).filter(isNum)];
  let lo = Math.min(...seen), hi = Math.max(...seen);
  const showThr = isNum(threshold) && threshold <= hi * 1.6;
  if (showThr) hi = Math.max(hi, threshold);
  const pad = (hi - lo) * 0.18 || hi * 0.1 || 1;
  const min = Math.max(0, lo - pad), max = hi + pad;
  const x = (i) => (labels.length > 1 ? L + (i * (w - L - R)) / (labels.length - 1) : (L + w - R) / 2);
  const y = (v) => T + (1 - (v - min) / (max - min)) * (h - T - B);
  const ticks = [min, (min + max) / 2, max].map((t) => `<line x1="${L}" x2="${w - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="var(--grid)"/><text x="${L - 6}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${esc(fmt(t).replace(" ms", ""))}</text>`).join("");
  const step = Math.ceil(labels.length / 6);
  const xl = labels.map((l, i) => ((labels.length - 1 - i) % step === 0 ? `<text x="${x(i).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(l)}</text>` : "")).join("");
  const bandRect = band && band.every(isNum) ? `<rect x="${L}" y="${y(band[1]).toFixed(1)}" width="${w - L - R}" height="${Math.max(1, y(band[0]) - y(band[1])).toFixed(1)}" fill="var(--series-soft)" opacity=".55"><title>usual range of the earlier clean runs: ${esc(fmt(band[0]))} – ${esc(fmt(band[1]))}</title></rect>` : "";
  const bs = isNum(base) ? `<line x1="${L}" x2="${w - R}" y1="${y(base).toFixed(1)}" y2="${y(base).toFixed(1)}" stroke="var(--ink2)" stroke-dasharray="2 3"><title>base ${esc(fmt(base))}</title></line>` : "";
  const thr = showThr ? `<line x1="${L}" x2="${w - R}" y1="${y(threshold).toFixed(1)}" y2="${y(threshold).toFixed(1)}" stroke="var(--bad)" stroke-width="1.5" stroke-dasharray="6 4"><title>threshold ${esc(fmt(threshold))}</title></line>` : "";
  const off = isNum(threshold) && !showThr ? `<text x="${w - R}" y="${T - 4}" text-anchor="end" style="fill:var(--bad-ink)">threshold ${esc(fmt(threshold))} ↑ above the chart</text>` : "";
  const line = pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const dots = pts.map(([i, v]) => `<g class="hit"><circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${i === values.length - 1 ? 5.5 : 4}" fill="${statusColor(statuses[i])}" stroke="var(--surface)" stroke-width="2"/><circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="12" fill="transparent"><title>${esc(labels[i])}: ${esc(fmt(v))}</title></circle></g>`).join("");
  return `<svg width="100%" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">${ticks}${bandRect}${xl}${bs}${thr}${off}<polyline points="${line}" fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round"/>${dots}</svg>`;
}

/** Bullet: grey track to the threshold (red end), the value bar in its status colour, a tick for the base. */
export function bullet({ value, limit, base, status, w = 240, h = 18 }) {
  if (!isNum(value)) return "";
  const max = Math.max(isNum(limit) ? limit : 0, value, isNum(base) ? base : 0) * 1.1 || 1;
  const sx = (v) => (v / max) * w;
  const track = isNum(limit) ? `<rect x="0" y="5" width="${sx(limit).toFixed(1)}" height="8" rx="4" fill="var(--grid)"/><line x1="${sx(limit).toFixed(1)}" x2="${sx(limit).toFixed(1)}" y1="1" y2="17" stroke="var(--bad)" stroke-width="2"/>` : "";
  const b = isNum(base) ? `<line x1="${sx(base).toFixed(1)}" x2="${sx(base).toFixed(1)}" y1="2" y2="16" stroke="var(--ink)" stroke-width="2"/>` : "";
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${track}<rect x="0" y="6" width="${Math.max(3, sx(value)).toFixed(1)}" height="6" rx="3" fill="${statusColor(status)}"/>${b}<title>p95 ${esc(ms(value))}${isNum(base) ? ` · base ${esc(ms(base))}` : ""}${isNum(limit) ? ` · threshold ${esc(ms(limit))}` : ""}</title></svg>`;
}

/** A heat cell: Δ % against the base — blue faster, red slower, grey about the same; the number stays in ink. */
export function heatCell(d, title = "") {
  if (!isNum(d)) return `<td class="num muted"${title ? ` title="${esc(title)}"` : ""}>—</td>`;
  const a = Math.min(1, Math.abs(d) / 60);
  const col = d > 0 ? "var(--div-pos)" : "var(--div-neg)";
  return `<td class="num" style="background:color-mix(in oklab, ${col} ${Math.round(a * 70)}%, var(--div-mid))"${title ? ` title="${esc(title)}"` : ""}>${pct(d)}</td>`;
}

/** Bars per run on a zero baseline, with the base dotted and a floor dashed red. */
export function barsChart({ labels, values, statuses, ref = null, floor = null, w = 360, h = 170, fmt = int, title = "" }) {
  const L = 44, R = 10, T = 12, B = 24;
  const nums = values.filter(isNum);
  if (!nums.length) return '<p class="muted">Not measured.</p>';
  const max = Math.max(...nums, isNum(ref) ? ref : 0) * 1.12 || 1;
  const bw = (w - L - R) / labels.length;
  const y = (v) => T + (1 - v / max) * (h - T - B);
  const step = Math.ceil(labels.length / 8);
  const bars = values.map((v, i) => `${isNum(v) ? `<rect x="${(L + i * bw + bw * 0.18).toFixed(1)}" y="${y(v).toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${(h - B - y(v)).toFixed(1)}" rx="3" fill="${statusColor(statuses[i])}"><title>${esc(labels[i])}: ${esc(fmt(v))}</title></rect>` : ""}${(labels.length - 1 - i) % step === 0 ? `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(labels[i])}</text>` : ""}`).join("");
  const r = isNum(ref) ? `<line x1="${L}" x2="${w - R}" y1="${y(ref).toFixed(1)}" y2="${y(ref).toFixed(1)}" stroke="var(--ink2)" stroke-dasharray="2 3"><title>base ${esc(fmt(ref))}</title></line>` : "";
  const f = isNum(floor) ? `<line x1="${L}" x2="${w - R}" y1="${y(floor).toFixed(1)}" y2="${y(floor).toFixed(1)}" stroke="var(--bad)" stroke-dasharray="6 4" stroke-width="1.5"><title>floor ${esc(fmt(floor))}</title></line>` : "";
  const ticks = [0, max / 2, max].map((t) => `<line x1="${L}" x2="${w - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="var(--grid)"/><text x="${L - 6}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${esc(fmt(t))}</text>`).join("");
  return `<svg width="100%" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">${ticks}${bars}${r}${f}</svg>`;
}
