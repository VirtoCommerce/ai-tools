// scripts/script-check/report-flow.mjs — the interactive part of the script-update page: the user's path of every
// group as blocks and arrows (flow.mjs reads it from the harness's code), the requests each step sends with what this
// update added, removed or replaced, the user's choices with their probabilities, and what each step changes on the
// stand. Written for a reader who does not read code. The data is embedded in the page as JSON and drawn by a small
// inline script: nothing is loaded from outside, every text is escaped where it is drawn.
//
// readFlow() reads the branch's files from the working tree; flowData() is pure: the model after the update, the flows, the branch's step map before and after
// (classifyBranchDiff), the journal's entries and the GraphQL documents in; the page's data out.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deriveFlows } from "./flow.mjs";

/** A plain sentence per step the harness has; any other step gets none. */
const STEP_WORDS = Object.freeze({
  home: "Opens the storefront",
  "sign-in": "Signs in with an account of the test pool",
  "clear cart": "Empties the cart",
  "keyword search": "Types a word in the search box",
  "search results page": "Looks through the products found",
  "category page": "Opens a catalog section from the menu and scrolls it",
  "keyword search or category page": "Finds products by keyword search or in a catalog section",
  "product page": "Opens a product from the list",
  "add to cart": "Puts the product in the cart",
  checkout: "Chooses the address, delivery and payment",
  "place order": "Places the order",
  "orders page": "Opens the list of their orders",
  "order page": "Opens one order",
  "sign-out": "Signs out",
});

/** What a mutation changes on the stand, in words, from its name. */
export function effectOf(op) {
  if (/^CreateOrder/i.test(op)) return "order";
  if (/Cart|LineItem|AddItem|Coupon/i.test(op)) return "the cart";
  if (/SearchQuery|SearchHistory/i.test(op)) return "search history";
  if (/HistoricalEvent|RecentlyBrowsed/i.test(op)) return "browsing history";
  if (/Address/i.test(op)) return "the customer's addresses";
  if (/Wishlist|SavedForLater|List/i.test(op)) return "saved lists";
  return "stand data";
}

/** Is a GraphQL document a mutation (its first operation keyword, comments skipped)? */
export const isMutation = (text) => /^mutation\b/.test(String(text || "").replace(/^(\s*#[^\n]*\n)*\s*/, ""));

/** The document an operation name sends: `AddOrUpdateCartPayment_UpdateMethod` → `AddOrUpdateCartPayment`. */
function documentOf(op, docs) {
  if (docs.has(op)) return op;
  const base = String(op).replace(/_[^_]*$/, "");
  return docs.has(base) ? base : null;
}

/**
 * One step's requests, before and after, in the after order; a removed request stays where it was.
 * @returns {Array<{ n: string, c: "same"|"add"|"del"|"old"|"rep", from?: string }>}
 */
export function stepRequests(before, after, renamed) {
  const b = before || [];
  const a = after || [];
  const out = [];
  const usedFrom = new Set();
  for (const o of a) {
    if (b.includes(o)) { out.push({ n: o, c: "same" }); continue; }
    const from = renamed.get(o);
    if (from && b.includes(from) && !a.includes(from) && !usedFrom.has(from)) {
      usedFrom.add(from);
      out.push({ n: from, c: "old" }, { n: o, c: "rep", from });
    } else out.push({ n: o, c: "add" });
  }
  // A removed request goes after the request that came before it in the old list (or first).
  b.forEach((o, i) => {
    if (a.includes(o) || usedFrom.has(o)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k--) {
      const j = out.findIndex((x) => x.n === b[k] && x.c !== "rep");
      if (j >= 0) { at = j + 1; break; }
    }
    out.splice(at, 0, { n: o, c: "del" });
  });
  return out;
}

/**
 * The page's data.
 * @param {{ model: object, flows: { groups: object }, steps?: object|null, renamed?: Map<string,string>, entries?: object[], documents?: Record<string,string> }} input
 *   steps: classifyBranchDiff's steps (per group: before/after steps and requestMap), null when the base was not read;
 *   documents: GraphQL document name → its text.
 */
export function flowData({ model, flows, steps = null, renamed = new Map(), entries = [], documents = {} }) {
  const docs = new Map(Object.entries(documents));
  const mutations = new Set([...docs].filter(([, t]) => isMutation(t)).map(([n]) => n));
  const think = (model.methodology && model.methodology.think) || {};
  const groups = [];
  const stepData = {};
  const writes = {};
  const words = {};
  for (const [g, grp] of Object.entries(model.groups || {})) {
    const f = (flows.groups || {})[g] || { items: [], derived: false, note: "no flow" };
    const s = steps && steps[g];
    const afterMap = grp.requestMap || {};
    const beforeMap = s ? s.before.requestMap || {} : afterMap;
    const beforeSteps = s ? s.before.steps || [] : grp.steps || [];
    const names = [...new Set(grp.steps || [])];
    for (const step of names) {
      const reqs = stepRequests(beforeMap[step], afterMap[step], renamed);
      for (const r of reqs) {
        const doc = documentOf(r.n, docs);
        if (doc && mutations.has(doc)) writes[r.n] = effectOf(r.n);
      }
      const here = (e) => e.step === step && (!e.group || e.group === g);
      stepData[`${g}\n${step}`] = {
        reqs,
        isNew: Boolean(s) && !beforeSteps.includes(step),
        pauses: ((f.pauses || {})[step] || []).filter((k) => Array.isArray(think[k])).map((k) => [k, think[k][0], think[k][1]]),
        notes: entries.filter((e) => e.bin === "follow" && here(e)).map((e) => String(e.message || "")).filter(Boolean),
        findings: entries.filter((e) => e.bin === "finding" && here(e)).map((e) => String(e.message || "")).filter(Boolean),
      };
      if (STEP_WORDS[step]) words[step] = STEP_WORDS[step];
    }
    groups.push({
      id: g,
      title: grp.title || "",
      share: typeof grp.share === "number" ? grp.share : null,
      items: f.items,
      derived: f.derived,
      note: f.note || null,
      removed: s ? [...new Set(beforeSteps)].filter((x) => !names.includes(x)) : [],
    });
  }
  return { groups, steps: stepData, writes, words, hasBase: Boolean(steps) };
}

/** The user-path map's data: the branch's model, journeys, pages and GraphQL documents as they are in the working tree. */
export function readFlow(loadTests, classes, entries) {
  const model = JSON.parse(readFileSync(join(loadTests, "model.json"), "utf8"));
  const files = {};
  for (const dir of ["journeys", "pages"]) {
    const p = join(loadTests, dir);
    if (existsSync(p)) for (const f of readdirSync(p)) if (/\.ts$/.test(f)) files[`${dir}/${f}`] = readFileSync(join(p, f), "utf8");
  }
  const core = join(loadTests, "core", "Journey.ts");
  if (existsSync(core)) files["core/Journey.ts"] = readFileSync(core, "utf8");
  const documents = {};
  const gq = join(loadTests, "graphql");
  if (existsSync(gq)) for (const f of readdirSync(gq)) if (/\.graphql$/.test(f)) documents[f.replace(/\.graphql$/, "")] = readFileSync(join(gq, f), "utf8");
  // An operation renamed by this update (a carried threshold or a followed rename) is drawn as «old → new».
  const renamed = new Map([...((classes && classes.thresholds) || []).filter((t) => t.from).map((t) => [t.op, t.from]), ...entries.filter((e) => e.bin === "follow" && e.kind === "renamed" && e.from).map((e) => [e.op, e.from])]);
  const steps = classes && classes.steps && Object.keys(classes.steps).length ? classes.steps : null;
  return flowData({ model, flows: deriveFlows({ files, model }), steps, renamed, entries, documents });
}

/** JSON safe inside a <script> element. */
export const scriptJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export const FLOW_CSS = `
:root{color-scheme:light dark;--f-bg:#f6f7fb;--f-ink:#10131a;--f-mut:#4a5262;--f-zone:#eef2ff;--f-card:#ffffff;--f-bd:#d3d9e8;--f-line:#8a93a8;--f-cobt:#1240e0;--f-addb:#e2f4ea;--f-addi:#0b5e37;--f-addl:#9ed5b8;--f-delb:#fce9e9;--f-deli:#9b1f1f;--f-dell:#f0b4b4;--f-repb:#fff1d6;--f-repi:#7a4a00;--f-repl:#edc277;--f-samb:#eef0f4;--f-sami:#3f4757;--f-cob:#1240e0;--f-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--f-bg:#0a0d18;--f-ink:#e8ebf5;--f-mut:#a6aec2;--f-zone:#11172e;--f-card:#141a33;--f-bd:#2a3354;--f-line:#66708c;--f-cobt:#8ea6ff;--f-addb:#0f3324;--f-addi:#86e0b0;--f-addl:#2c6b4a;--f-delb:#3a1518;--f-deli:#ffa3a3;--f-dell:#7a2d30;--f-repb:#38290b;--f-repi:#ffcd73;--f-repl:#7a5a1c;--f-samb:#1a2140;--f-sami:#c2c9da}}
[hidden]{display:none!important}
.f-top{background:var(--f-cob);color:#fff}
.f-wrap{max-width:1400px;margin:0 auto;padding-inline:max(16px,3vw)}
.f-top .f-wrap{padding-block:28px 26px}
.f-top h1{font-size:clamp(26px,3.4vw,40px);line-height:1.1;margin:0;letter-spacing:-.01em}
.f-top p{margin:10px 0 0;max-width:78ch;color:#dfe6ff}
.f-status{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.f-status span{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:5px 12px;font-size:14px}
.f-status b{font-weight:650}
.f-app{padding-block:22px 8px}
.f-app button{font:inherit;color:inherit}
.f-app :focus-visible{outline:3px solid var(--f-cobt);outline-offset:2px}
.f-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.f-groups button{text-align:left;background:var(--f-card);border:1px solid var(--f-bd);border-radius:12px;padding:12px 14px;cursor:pointer;display:grid;gap:6px;min-height:44px}
.f-groups button:hover{border-color:var(--f-cobt)}
.f-groups button[aria-pressed=true]{border:2px solid var(--f-cobt);padding:11px 13px;background:var(--f-zone)}
.f-groups .f-gid{color:var(--f-cobt)}
.f-groups b{font-size:17px;line-height:1.2}
.f-bar{height:6px;border-radius:3px;background:var(--f-samb)}.f-bar i{display:block;height:6px;border-radius:3px;background:var(--f-cobt)}
.f-groups small{color:var(--f-mut);font-size:13px}
.f-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:14px}
@media(max-width:700px){.f-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
.f-tiles div{background:var(--f-card);border:1px solid var(--f-bd);border-radius:12px;padding:10px 16px}
.f-tiles b{display:block;font-size:28px;line-height:1.15}
.f-tiles span{font-size:14px;color:var(--f-mut)}
.f-tiles .add b{color:var(--f-addi)}.f-tiles .del b{color:var(--f-deli)}.f-tiles .rep b{color:var(--f-repi)}
.f-tools{display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;margin-top:14px;font-size:14px;color:var(--f-mut)}
.f-play{background:var(--f-cobt);color:var(--f-bg);border:0;border-radius:10px;padding:10px 16px;font-weight:650;cursor:pointer;min-height:44px}
.f-tools label{display:flex;align-items:center;gap:8px;color:var(--f-ink);cursor:pointer;min-height:44px}
.f-tools input{width:18px;height:18px;margin:0}
.f-legend{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.f-note{font-size:14px;color:var(--f-mut);margin-top:6px}
.f-note.f-warn{color:var(--f-repi)}
.f-main{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start;margin-top:14px}
@media(max-width:1050px){.f-main{grid-template-columns:minmax(0,1fr)}}
.f-scroll{overflow-x:auto;border:1px solid var(--f-bd);border-radius:16px;background:var(--f-zone)}
.f-flow{--f-w:330px;position:relative;width:max-content;min-width:100%;padding:28px 36px 36px}
.f-flow>.f-seq{width:max-content;margin:0 auto}
.f-flow>svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.f-seq{display:flex;flex-direction:column;align-items:flex-start;gap:34px;position:relative}
.f-brs{display:flex;gap:28px;align-items:flex-start}
.f-br{display:flex;flex-direction:column;align-items:flex-start;gap:34px}
.f-loop{border:2px dashed var(--f-line);border-radius:18px;padding:44px 64px 22px 30px;margin-left:-32px;position:relative}
.f-loop>.f-seq{gap:30px}
.f-pill,.f-end,.f-join{margin-left:calc(var(--f-w) / 2);transform:translateX(-50%)}
.f-br.f-skip>.f-pill{margin-left:0;transform:none}
.f-pill.f-abs{position:absolute;margin:0;transform:none;z-index:2}
.f-loop>.f-lt{position:absolute;left:18px;top:12px;font-size:13px;font-weight:650;color:var(--f-cobt);background:var(--f-zone);padding-right:6px}
.f-node{position:relative;z-index:1;width:var(--f-w);background:var(--f-card);border:1px solid var(--f-bd);border-radius:12px;padding:12px 14px;text-align:left;cursor:pointer;display:block;box-shadow:0 1px 2px rgba(16,19,26,.06)}
.f-node:hover{border-color:var(--f-cobt)}
.f-node[aria-pressed=true]{border:2px solid var(--f-cobt);padding:11px 13px;box-shadow:0 0 0 4px color-mix(in srgb,var(--f-cobt) 18%,transparent)}
.f-node.on{outline:3px solid #f5a300;outline-offset:3px}
.f-node .f-t{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.f-node .f-t b{font-size:16px;line-height:1.25}
.f-node .f-d{font-size:13px;color:var(--f-mut);margin:2px 0 6px}
.f-node .f-fx{font-size:13px;font-weight:650;color:var(--f-cobt);margin:0 0 6px}
.f-node .f-fx.order{color:var(--f-addi)}
.f-badge{flex:none;font-size:12px;font-weight:650;border-radius:999px;padding:1px 8px;background:var(--f-repb);color:var(--f-repi)}
.f-badge.new{background:var(--f-addb);color:var(--f-addi)}.f-badge.f-bad{background:var(--f-delb);color:var(--f-deli)}
.f-ch{display:inline-block;font:11.5px/16px var(--f-mono);padding:2px 6px;margin:2px 4px 2px 0;border-radius:6px;border:1px solid var(--f-bd);background:var(--f-samb);color:var(--f-sami);overflow-wrap:anywhere}
.f-ch.w::before{content:"";display:inline-block;width:6px;height:6px;border-radius:1px;background:currentColor;margin-right:5px;vertical-align:1px}
.f-ch.add{background:var(--f-addb);color:var(--f-addi);border-color:var(--f-addl)}
.f-ch.del{background:var(--f-delb);color:var(--f-deli);border-color:var(--f-dell);text-decoration:line-through}
.f-ch.rep,.f-ch.old{background:var(--f-repb);color:var(--f-repi);border-color:var(--f-repl)}
.f-ch.old{text-decoration:line-through}
.f-ch.more{font-family:inherit}
.f-only .f-ch.same{display:none}
.f-dia{position:relative;z-index:1;width:250px;margin-left:calc((var(--f-w) - 250px) / 2);min-height:100px;display:grid;place-items:center;text-align:center;padding:14px 44px;background:var(--f-cobt);color:var(--f-bg);clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);font-weight:650;font-size:14.5px;line-height:1.2}
.f-pill{position:relative;z-index:1;border-radius:999px;padding:5px 14px;background:var(--f-card);border:1.5px solid var(--f-cobt);color:var(--f-cobt);font-weight:650;font-size:14px;white-space:nowrap}
.f-pill.skip{border-style:dashed;color:var(--f-mut);border-color:var(--f-line);font-weight:500}
.f-join{position:relative;z-index:1;width:10px;height:10px;border-radius:50%;background:var(--f-cobt);margin-left:calc(var(--f-w) / 2 - 5px);transform:none}
.f-join.f-tail{margin-top:-10px}
.f-end{position:relative;z-index:1;border-radius:999px;padding:6px 16px;background:var(--f-ink);color:var(--f-bg);font-weight:650;font-size:14px}
.f-aside{display:grid;gap:16px}
@media(min-width:1051px){.f-aside{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto}}
.f-panel{background:var(--f-card);border:1px solid var(--f-bd);border-radius:16px;padding:18px 20px;display:grid;gap:12px}
.f-panel .f-k{font-size:13px;color:var(--f-mut)}
.f-panel .f-h{font-size:22px;font-weight:700;line-height:1.15}
.f-panel .f-gtag{font:600 12px var(--f-mono);color:var(--f-cobt)}
.f-box{border-radius:12px;padding:10px 12px;font-size:14.5px;border:1px solid var(--f-repl);background:var(--f-repb)}
.f-box.f-bad{border-color:var(--f-dell);background:var(--f-delb)}
.f-box ul{margin:4px 0 0;padding-left:18px}
.f-reqs{display:grid;gap:3px;font:12.5px/1.45 var(--f-mono)}
.f-reqs div{display:flex;justify-content:space-between;gap:8px;padding:3px 6px;border-radius:6px}
.f-reqs .add{background:var(--f-addb);color:var(--f-addi)}.f-reqs .del{background:var(--f-delb);color:var(--f-deli)}.f-reqs .del span:first-child,.f-reqs .old span:first-child{text-decoration:line-through}.f-reqs .rep,.f-reqs .old{background:var(--f-repb);color:var(--f-repi)}
.f-reqs em{font:500 11.5px system-ui,sans-serif;font-style:normal;color:var(--f-mut);white-space:nowrap}
.f-panel ul.f-used{margin:0;padding-left:18px;font-size:15px}
@media(prefers-reduced-motion:reduce){.f-app *{transition:none!important;animation:none!important}}
`;

/** The interactive block: groups, totals, tools, the drawing and the side panel. */
export const FLOW_HTML = `<div class="f-wrap f-app" id="f-app">
<div class="f-groups" id="f-groups" role="group" aria-label="Kind of user"></div>
<div class="f-tiles" id="f-tiles"></div>
<div class="f-tools">
<button class="f-play" id="f-play" type="button">Play a visit</button>
<label><input type="checkbox" id="f-only"> Changed requests only</label>
<span class="f-legend"><span class="f-ch add">+ added</span><span class="f-ch del">removed</span><span class="f-ch old">replaced</span><span class="f-ch rep">→ replaced by</span><span class="f-ch same">unchanged</span><span class="f-ch w">changes data</span></span>
</div>
<div class="f-note" id="f-note"></div>
<div class="f-main">
<div class="f-scroll"><div class="f-flow" id="f-flow"></div></div>
<aside class="f-aside" id="f-panel" aria-live="polite"></aside>
</div>
</div>`;

/** The renderer. Reads #f-data; draws with escaped text only. */
export const FLOW_JS = String.raw`(() => {
const el = document.getElementById('f-data');
if (!el) return;
const DATA = JSON.parse(el.textContent);
const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap = s => String(s).replace(/^./, c => c.toUpperCase());
const G = DATA.groups;
if (!G.length) return;
const sd = (g, s) => DATA.steps[g.id + '\n' + s] || {reqs: [], pauses: [], notes: [], findings: [], isNew: false};
const keysOf = items => items.flatMap(i => i.s ? [i.s] : i.loop ? keysOf(i.items) : i.b.flatMap(b => keysOf(b.items)));
const changed = d => d.isNew || d.reqs.some(r => r.c !== 'same');
const stats = g => {
  const t = {add: 0, del: 0, rep: 0, same: 0};
  for (const k of new Set(keysOf(g.items))) for (const r of sd(g, k).reqs) { if (r.c === 'old') continue; t[r.c]++; }
  return t;
};
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const effects = rs => [...new Set(rs.filter(r => r.c !== 'del' && r.c !== 'old' && DATA.writes[r.n]).map(r => DATA.writes[r.n]))];

const flow = document.getElementById('f-flow'), panel = document.getElementById('f-panel');
let cur = G[0], nid = 0, edges = [], loops = [], nodes = {};

const node = (k, inBranch) => {
  const id = 'f' + nid++, d = sd(cur, k);
  nodes[id] = k;
  const fx = effects(d.reqs), order = fx.includes('order'), fxs = fx.filter(x => x !== 'order');
  const chips = d.reqs.map(r => '<span class="f-ch ' + r.c + (DATA.writes[r.n] ? ' w' : '') + '"' + (r.c === 'old' ? ' title="replaced"' : r.c === 'rep' ? ' title="replaces ' + esc(r.from) + '"' : '') + '>' + (r.c === 'rep' ? '→ ' : r.c === 'add' ? '+ ' : '') + esc(r.n) + '</span>').join('');
  const same = d.reqs.filter(r => r.c === 'same').length;
  const badge = d.isNew ? '<span class="f-badge new">new step</span>' : d.findings.length ? '<span class="f-badge f-bad">finding</span>' : changed(d) ? '<span class="f-badge">changed</span>' : '';
  return '<button type="button" class="f-node" id="' + id + '" data-k="' + esc(k) + '" aria-pressed="false"><span class="f-t"><b>' + esc(cap(k)) + '</b>' + badge + '</span>'
    + (DATA.words[k] ? '<div class="f-d">' + esc(DATA.words[k]) + '</div>' : '')
    + (order ? '<div class="f-fx order">Creates an order on the stand</div>' : '')
    + (fxs.length ? '<div class="f-fx">Changes: ' + esc(fxs.join(', ')) + '</div>' : '')
    + '<div>' + (chips || '<span class="f-ch more">no request</span>') + (same ? '<span class="f-ch more f-hint" hidden>' + plural(same, 'unchanged request', 'unchanged requests') + '</span>' : '') + '</div></button>';
};
// A step's or label's way out when it is not simply the next block: 'jump' (a branch's exit that goes past what follows
// it) or 'loopno' (a repeat's check saying no). Keyed by the id the line starts from.
let outKind = {}, floats = [];
const yesNo = (p, yes) => (p == null ? '' : (yes ? p : 100 - p) + '% · ') + (yes ? 'yes' : 'no');
const seq = (items, ctx) => {
  let html = '', first = null, lasts = [];
  const add = part => {
    if (first === null) first = part.first;
    if (part.first) for (const l of lasts) edges.push({a: l, b: part.first, k: lasts.length > 1 ? 'merge' : ''});
    lasts = part.lasts; html += part.html;
  };
  for (const it of items) {
    if (it.s) { const id = 'f' + nid; add({html: node(it.s), first: id, lasts: [id]}); }
    else if (it.loop) {
      // A repeat is a check: «Another pass?». A for or while loop checks before each pass, a do-while after it. The
      // passes meet in a dot, and the line back runs into the dot where the repeat is entered.
      const lid = 'f' + nid++, jid = 'f' + nid++, did = 'f' + nid++, inner = {cont: [], brk: []};
      const atEnd = it.test === 'end', pid = 'f' + nid++;
      const body = seq(it.items, inner);
      const tail = 'f' + nid++;
      let h = '<span class="f-join" id="' + jid + '"></span>';
      const dia = '<div class="f-dia f-test" id="' + did + '">Another pass?</div>';
      if (!atEnd) {
        h += dia + '<span class="f-pill" id="' + pid + '">' + esc(yesNo(it.p, true)) + '</span>' + body.html.replace(/^<div class="f-seq">|<\/div>$/g, '') + '<span class="f-join f-tail" id="' + tail + '"></span>';
        edges.push({a: jid, b: did}, {a: did, b: pid, k: 'split', i: 0}, {a: pid, b: body.first});
        const ins = [...body.lasts, ...inner.cont];
        for (const l of ins) edges.push({a: l, b: tail, k: ins.length > 1 ? 'merge' : ''});
        const nid2 = 'f' + nid++;
        floats.push('<span class="f-pill f-abs" id="' + nid2 + '">' + esc(yesNo(it.p, false)) + '</span>');
        outKind[did] = {k: 'loopno', box: lid, label: nid2};
        loops.push({top: true, box: lid, entry: jid, tail});
        add({html: '<div class="f-loop" id="' + lid + '"><span class="f-lt">↻ ' + esc(it.loop) + '</span><div class="f-seq">' + h + '</div></div>', first: jid, lasts: [did, ...inner.brk]});
      } else {
        h += body.html.replace(/^<div class="f-seq">|<\/div>$/g, '') + dia + '<span class="f-pill" id="' + pid + '">' + esc(yesNo(it.p, false)) + '</span>';
        edges.push({a: jid, b: body.first});
        const ins = [...body.lasts, ...inner.cont];
        for (const l of ins) edges.push({a: l, b: did, k: ins.length > 1 ? 'merge' : ''});
        edges.push({a: did, b: pid, k: 'split', i: 0});
        const yid = 'f' + nid++;
        floats.push('<span class="f-pill f-abs" id="' + yid + '">' + esc(yesNo(it.p, true)) + '</span>');
        loops.push({top: false, box: lid, entry: jid, dia: did, label: yid});
        add({html: '<div class="f-loop" id="' + lid + '"><span class="f-lt">↻ ' + esc(it.loop) + '</span><div class="f-seq">' + h + '</div></div>', first: jid, lasts: [pid, ...inner.brk]});
      }
    } else {
      const did = 'f' + nid++, outs = [];
      let bh = '';
      for (const [bi, b] of it.b.entries()) {
        const pid = 'f' + nid++, inner = b.items.length ? seq(b.items, ctx) : null;
        edges.push({a: did, b: pid, k: 'split', i: bi});
        if (inner) edges.push({a: pid, b: inner.first});
        const own = inner ? inner.lasts : [pid];
        // A branch that ends the pass, leaves the repeat or the visit goes there, not to the next block.
        const to = b.exit === 'next pass' && ctx ? ctx.cont : b.exit === 'leaves the loop' && ctx ? ctx.brk : b.exit === 'skips to sign-out' ? toSignOut : b.exit === 'ends the visit' ? toEnd : outs;
        for (const o of own) { if (to !== outs && !outKind[o]) outKind[o] = {k: 'jump'}; to.push(o); }
        bh += '<div class="f-br' + (bi && !b.items.length ? ' f-skip' : '') + '"><span class="f-pill' + (b.items.length ? '' : ' skip') + '" id="' + pid + '">' + esc(b.label) + '</span>' + (inner ? inner.html.replace(/^<div class="f-seq">|<\/div>$/g, '') : '') + '</div>';
      }
      add({html: '<div class="f-dia" id="' + did + '">' + esc(it.q) + '</div><div class="f-brs">' + bh + '</div>', first: did, lasts: outs});
    }
  }
  return {html: '<div class="f-seq">' + html + '</div>', first, lasts};
};
let toSignOut = [], toEnd = [];
const signOutOf = items => { const s = items.filter(i => i.s && /sign.?out/i.test(i.s)); return s.length ? s[s.length - 1].s : null; };

const render = () => {
  nid = 0; edges = []; loops = []; nodes = {}; outKind = {}; floats = []; toSignOut = []; toEnd = [];
  // A repeat's frame sits left of the axis it holds: room for the deepest one.
  const depth = items => Math.max(0, ...items.map(it => it.loop ? 1 + depth(it.items) : it.b ? Math.max(0, ...it.b.map(b => depth(b.items))) : 0));
  flow.style.paddingLeft = (36 + 32 * depth(cur.items)) + 'px'; flow.style.paddingRight = '';
  const body = seq(cur.items, null);
  const endId = 'f' + nid++;
  for (const l of body.lasts) edges.push({a: l, b: endId});
  const so = signOutOf(cur.items), soId = so && Object.keys(nodes).filter(id => nodes[id] === so).pop();
  for (const l of toSignOut) edges.push({a: l, b: soId || endId, k: 'jump'});
  for (const l of toEnd) edges.push({a: l, b: endId, k: 'jump'});
  flow.innerHTML = '<svg aria-hidden="true"><defs><marker id="f-hd" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--f-line)"/></marker><marker id="f-hl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--f-cobt)"/></marker></defs><g id="f-lines"></g></svg>'
    + body.html.replace(/<\/div>$/, '<span class="f-end" id="' + endId + '">End of the visit</span></div>') + floats.join('');
  document.querySelectorAll('#f-groups button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === cur.id)));
  const t = stats(cur);
  document.getElementById('f-tiles').innerHTML = '<div class="add"><b>+' + t.add + '</b><span>' + (t.add === 1 ? 'request added' : 'requests added') + '</span></div><div class="del"><b>−' + t.del + '</b><span>' + (t.del === 1 ? 'request removed' : 'requests removed') + '</span></div><div class="rep"><b>' + t.rep + '</b><span>' + (t.rep === 1 ? 'request replaced' : 'requests replaced') + '</span></div><div><b>' + t.same + '</b><span>unchanged</span></div>';
  const notes = [];
  if (!DATA.hasBase) notes.push('<span class="f-note f-warn">The base branch could not be read, so no request is marked as changed.</span>');
  if (cur.note) notes.push('<span class="f-note f-warn">Choices and repeats are not drawn: ' + esc(cur.note) + '.</span>');
  if (cur.removed.length) notes.push('<span class="f-note f-warn">Steps this update removed: ' + esc(cur.removed.join(', ')) + '.</span>');
  document.getElementById('f-note').innerHTML = notes.join('<br>') || 'Click a block to see what the user does there and every request it sends. A diamond is a choice with its probability. A dashed frame repeats: its «Another pass?» sends the user back to the dot at its top, or on out of the frame.';
  const only = document.getElementById('f-only').checked;
  flow.classList.toggle('f-only', only);
  flow.querySelectorAll('.f-hint').forEach(h => { h.hidden = !only; });
  const ids = Object.keys(nodes);
  pick(ids.find(id => changed(sd(cur, nodes[id]))) || ids[0]);
  draw();
};
const box = (el, c) => { const r = el.getBoundingClientRect(); return {l: r.left - c.left, t: r.top - c.top, r: r.right - c.left, b: r.bottom - c.top, cx: (r.left + r.right) / 2 - c.left, cy: (r.top + r.bottom) / 2 - c.top}; };
const draw = () => {
  const c = flow.getBoundingClientRect(), g = document.getElementById('f-lines');
  if (!g) return;
  const at = id => box(document.getElementById(id), c);
  const line = (d, blue) => '<path d="' + d + '" fill="none" stroke="var(' + (blue ? '--f-cobt' : '--f-line') + ')" stroke-width="2" marker-end="url(#' + (blue ? 'f-hl' : 'f-hd') + ')"/>';
  const place = (id, x, y) => { const el = document.getElementById(id); el.style.left = (x - el.offsetWidth / 2) + 'px'; el.style.top = y + 'px'; };
  // What a line running straight down at x from y1 to y2 would cross, leaving out the blocks it runs between.
  const blocks = [...flow.querySelectorAll('.f-node,.f-dia,.f-pill:not(.f-abs),.f-end,.f-join')];
  const crossesAcross = (xa, xb, y, skip) => blocks.some(el => { if (skip.includes(el)) return false; const r = box(el, c); return r.t - 4 < y && y < r.b + 4 && r.l < xb && r.r > xa; });
  const crosses = (x, y1, y2, skip) => blocks.some(el => { if (skip.includes(el)) return false; const r = box(el, c); return r.l - 6 < x && x < r.r + 6 && r.t < y2 && r.b > y1; });
  let p = '', lane = 0;
  for (const e of edges) {
    const A = document.getElementById(e.a), B = document.getElementById(e.b);
    if (!A || !B || !A.offsetParent || !B.offsetParent) continue;
    const a = box(A, c), b = box(B, c), x1 = a.cx, y1 = a.b, x2 = b.cx, y2 = b.t - 2, ok = outKind[e.a];
    let d;
    if (ok && ok.k === 'loopno' && e.k !== 'split') {
      // A repeat's «no»: out of the check's right corner, down inside the frame's right edge, out under the frame.
      const fr = at(ok.box), x = fr.r - 22;
      place(ok.label, x, a.cy + 12);
      d = 'M' + a.r + ' ' + a.cy + 'H' + x + 'V' + (fr.b + 14) + 'H' + x2 + 'V' + y2;
    } else if (e.k === 'split' && e.i === 0 && Math.abs(x1 - x2) < 3) d = 'M' + x1 + ' ' + y1 + 'V' + y2;
    // A choice's other answers leave by its right corner.
    else if (e.k === 'split' && e.i > 0 && x2 > a.r) d = 'M' + a.r + ' ' + a.cy + 'H' + x2 + 'V' + y2;
    else {
      // Down from the block, across above the next one. A line that would cut through a block, and every exit that goes
      // past what follows it, leaves by the block's right side and runs down a lane right of everything between its
      // two ends (a repeat both ends are inside is not in the way).
      const jump = e.k === 'jump' || (ok && ok.k === 'jump');
      const straight = Math.abs(x1 - x2) < 1 ? !crosses(x1, y1, y2, [A, B]) : !crosses(x1, y1, y2 - 16, [A, B]) && !crossesAcross(Math.min(x1, x2), Math.max(x1, x2), y2 - 16, [A, B]);
      if (!jump && straight) d = Math.abs(x1 - x2) < 1 ? 'M' + x1 + ' ' + y1 + 'V' + y2 : 'M' + x1 + ' ' + y1 + 'V' + (y2 - 16) + 'H' + x2 + 'V' + y2;
      else if (jump && straight && Math.abs(x1 - x2) >= 1 && !A.classList.contains('f-node')) d = 'M' + x1 + ' ' + y1 + 'V' + (y2 - 16) + 'H' + x2 + 'V' + y2;
      else {
        let r = Math.max(x1, x2);
        for (const el of [...blocks, ...flow.querySelectorAll('.f-loop')]) {
          if (el === A || el === B || (el.classList.contains('f-loop') && el.contains(A) && el.contains(B))) continue;
          const q = box(el, c);
          if (q.t < y2 && q.b > a.t) r = Math.max(r, q.r);
        }
        const x = r + 18 + 12 * lane++;
        const pr = parseFloat(flow.style.paddingRight) || 36;
        if (x + 24 > c.width) flow.style.paddingRight = (pr + x + 24 - c.width) + 'px';
        const ys = crossesAcross(a.r, x, a.cy, [A, B]) ? y1 + 12 : a.cy, xs = ys === a.cy ? a.r : x1;
        d = 'M' + xs + ' ' + (ys === a.cy ? a.cy : y1) + (ys === a.cy ? '' : 'V' + ys) + 'H' + x + 'V' + (y2 - 16) + 'H' + x2 + 'V' + y2;
      }
    }
    p += line(d);
  }
  for (const L of loops) {
    const fr = at(L.box), en = at(L.entry);
    if (L.top) {
      // Back from the dot where the passes meet, along the frame's left edge, into the dot where the repeat starts.
      const t = at(L.tail), x = fr.l + 14;
      p += line('M' + t.l + ' ' + t.cy + 'H' + x + 'V' + en.cy + 'H' + (en.l - 1), true);
    } else {
      // A do-while's «yes»: out of the check's right corner, up the frame's right edge, into the dot it started from.
      const dia = at(L.dia), x = fr.r - 22;
      place(L.label, x, dia.cy - 40);
      p += line('M' + dia.r + ' ' + dia.cy + 'H' + x + 'V' + en.cy + 'H' + (en.r + 1), true);
    }
  }
  g.innerHTML = p;
};
const pick = id => {
  if (!id) { panel.innerHTML = ''; return; }
  flow.querySelectorAll('.f-node').forEach(n => n.setAttribute('aria-pressed', String(n.id === id)));
  const k = nodes[id], d = sd(cur, k);
  const used = G.filter(g => keysOf(g.items).includes(k)).map(g => g.id + ' · ' + g.title + (g.share != null ? ' (' + g.share + '% of users)' : ''));
  const word = r => r.c === 'add' ? 'added' : r.c === 'del' ? 'removed' : r.c === 'old' ? 'replaced' : r.c === 'rep' ? 'new' : DATA.writes[r.n] ? 'changes ' + DATA.writes[r.n] : '';
  const rows = d.reqs.map(r => '<div class="' + r.c + '"><span>' + (r.c === 'rep' ? '→ ' : '') + esc(r.n) + '</span><em>' + esc(word(r)) + '</em></div>').join('');
  const pause = d.pauses.length ? 'Waits ' + d.pauses.map(p => p[1] + '–' + p[2] + ' s (' + p[0] + ')').join(', ') + '.' : '';
  const n = d.reqs.filter(r => r.c !== 'old').length;
  panel.innerHTML = '<div class="f-panel"><span class="f-k">Selected step</span><span class="f-gtag">' + esc(cur.id + ' · ' + cur.title) + '</span><span class="f-h">' + esc(cap(k)) + '</span>'
    + (DATA.words[k] || pause ? '<div>' + esc(DATA.words[k] ? DATA.words[k] + '. ' : '') + esc(pause) + '</div>' : '')
    + (d.isNew ? '<div class="f-box">This step is new in this update.</div>' : '')
    + (d.notes.length ? '<div class="f-box"><b>What the live site does now</b><ul>' + d.notes.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : changed(d) ? '' : '<div class="f-k">The update changed nothing in this step.</div>')
    + (d.findings.length ? '<div class="f-box f-bad"><b>Findings — left in the script as they are</b><ul>' + d.findings.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '')
    + '<div><span class="f-k">All requests of the step · ' + n + '</span><div class="f-reqs">' + (rows || '<div>none</div>') + '</div></div>'
    + '<div><span class="f-k">Groups with this step</span><ul class="f-used">' + used.map(u => '<li>' + esc(u) + '</li>').join('') + '</ul></div></div>';
};
const pickBranch = bs => { const known = bs.filter(b => b.p != null); if (!known.length) return bs[Math.floor(Math.random() * bs.length)]; let r = Math.random() * 100; for (const b of known) { if ((r -= b.p) < 0) return b; } return known[known.length - 1]; };
let timer = null;
const play = () => {
  clearTimeout(timer);
  const want = [];
  // Two passes of every repeat. A branch's exit ends the pass ('next'), the repeat ('loop') or the visit ('visit').
  const so = signOutOf(cur.items);
  const walk = items => {
    for (const it of items) {
      if (it.s) want.push({s: it.s});
      else if (it.loop) { for (let n = 0; n < 2; n++) { const r = walk(it.items); if (r === 'visit') return r; if (r === 'loop') break; } }
      else {
        const b = pickBranch(it.b), i = it.b.indexOf(b);
        want.push({q: it, i});
        const r = walk(b.items);
        if (r) return r;
        if (b.exit === 'next pass') return 'next';
        if (b.exit === 'leaves the loop') return 'loop';
        if (b.exit === 'skips to sign-out' || b.exit === 'ends the visit') { if (b.exit === 'skips to sign-out' && so) want.push({s: so}); return 'visit'; }
      }
    }
    return false;
  };
  walk(cur.items);
  // The drawing in document order, each diamond's branch labels found by position.
  const all = [...flow.querySelectorAll('.f-node,.f-pill')];
  const hit = (n, w) => w.s ? n.dataset.k === w.s : n.classList.contains('f-pill') && n.textContent === w.q.b[w.i].label;
  const seqEls = [];
  let pos = 0;
  for (const w of want) {
    let j = all.findIndex((n, x) => x >= pos && hit(n, w));
    if (j < 0) j = all.findIndex(n => hit(n, w));
    if (j >= 0) { seqEls.push(all[j]); pos = j + 1; }
  }
  let i = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const step = () => {
    flow.querySelectorAll('.on').forEach(n => n.classList.remove('on'));
    if (i >= seqEls.length) return;
    const e = seqEls[i];
    e.classList.add('on');
    if (e.classList.contains('f-node')) pick(e.id);
    e.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth'});
    i++; timer = setTimeout(step, reduce ? 350 : 700);
  };
  step();
};

document.getElementById('f-groups').innerHTML = G.map(g => { const t = stats(g), n = t.add + t.del + t.rep; return '<button type="button" data-id="' + esc(g.id) + '" aria-pressed="false"><b><span class="f-gid">' + esc(g.id) + '</span>' + (g.title ? ' · ' + esc(g.title) : '') + '</b>' + (g.share != null ? '<span class="f-bar"><i style="width:' + Math.max(0, Math.min(100, Number(g.share))) + '%"></i></span>' : '') + '<small>' + (g.share != null ? g.share + '% of users · ' : '') + (n ? plural(n, 'request change', 'request changes') : 'no request change') + '</small></button>'; }).join('');
document.getElementById('f-groups').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; cur = G.find(g => g.id === b.dataset.id) || cur; clearTimeout(timer); history.replaceState(null, '', '#' + encodeURIComponent(cur.id)); render(); });
flow.addEventListener('click', e => { const n = e.target.closest('.f-node'); if (n) pick(n.id); });
document.getElementById('f-only').addEventListener('change', e => { flow.classList.toggle('f-only', e.target.checked); flow.querySelectorAll('.f-hint').forEach(h => { h.hidden = !e.target.checked; }); draw(); });
document.getElementById('f-play').addEventListener('click', play);
const fromHash = () => { const id = decodeURIComponent(location.hash.slice(1)); const g = G.find(x => x.id === id); if (g) cur = g; else { const firstChanged = G.find(x => { const t = stats(x); return t.add + t.del + t.rep; }); if (firstChanged) cur = firstChanged; } render(); };
addEventListener('hashchange', fromHash);
new ResizeObserver(draw).observe(flow);
fromHash();
})();`;
