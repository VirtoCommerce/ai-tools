// The task view: one page that shows a task's pull requests as sheets on a desk. Pure: data in, HTML out.

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const DEPLOY_REPO = "VirtoCommerce/vc-deploy-dev";

export function normalizePr(node) {
  const contexts = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  let failed = 0;
  let running = 0;
  for (const c of contexts) {
    if ((c.status && c.status !== "COMPLETED") || c.state === "PENDING" || c.state === "EXPECTED") running++;
    else if (FAILED.has(c.conclusion ?? c.state)) failed++;
  }
  const threads = node.reviewThreads?.nodes ?? [];
  return {
    repo: node.repository?.nameWithOwner ?? "",
    number: node.number,
    title: node.title ?? "",
    url: node.url,
    state: node.state,
    draft: Boolean(node.isDraft),
    base: node.baseRefName,
    head: node.headRefName,
    review: node.reviewDecision ?? null,
    mergeState: node.mergeStateStatus ?? null,
    checks: { total: contexts.length, failed, running },
    threads: { total: threads.length, open: threads.filter((t) => !t.isResolved).length },
    createdAt: node.createdAt ?? "",
    deployedOn: [],
  };
}

export function prStatus(pr) {
  if (pr.state === "MERGED") return "merged";
  if (pr.state === "CLOSED") return "closed";
  if (pr.draft) return "draft";
  if (pr.review === "CHANGES_REQUESTED") return "changes";
  if (pr.review === "APPROVED") return "approved";
  return "review";
}

export function checkStatus({ total, failed, running }) {
  if (!total) return "none";
  if (failed) return "fail";
  if (running) return "running";
  return "ok";
}

// The lamp on a sheet's tab: red needs fixing, amber waits for an answer, green is fine, off is not started or done.
export function signal(p) {
  if (p.state !== "OPEN") return p.state === "MERGED" ? "green" : "off";
  if (p.checks.failed || p.mergeState === "DIRTY") return "red";
  if (p.threads.open || p.review === "CHANGES_REQUESTED" || p.mergeState === "BEHIND") return "amber";
  if (p.draft || p.checks.running) return "off";
  return "green";
}

export const side = (repo) =>
  /\/(vc-module-|vc-platform$)/i.test(repo) ? "backend" : /\/vc-(frontend|theme)/i.test(repo) ? "storefront" : "other";

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export const cleanTitle = (t) => t.replace(/^\s*\w+(\([^)]*\))?!?:\s*/, "").replace(/^\s*\[?[A-Z]+-\d+\]?[:\s-]*/, "").trim() || t;

// A deployment PR is named <KEY>-<env>-deployment[-n]: the newest one per environment says where the task stands there.
export function deployments(prs, key) {
  const re = new RegExp(`^${key}-(.+?)-deployment(?:-\\d+)?$`, "i");
  const latest = new Map();
  for (const p of prs) {
    const env = (p.head ?? "").match(re)?.[1];
    if (!env) continue;
    const prev = latest.get(env);
    if (!prev || prev.createdAt < p.createdAt) latest.set(env, p);
  }
  return [...latest].map(([env, p]) => ({ env, state: p.state, url: p.url })).sort((a, b) => a.env.localeCompare(b.env));
}

// Stacks: within one repository a PR whose base is another PR's head lies on it. Each stack lists bottom to top.
export function stacks(prs) {
  const byHead = new Map(prs.map((p) => [`${p.repo}:${p.head}`, p]));
  const parent = (p) => byHead.get(`${p.repo}:${p.base}`);
  const order = (a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number;
  const out = [];
  for (const root of prs.filter((p) => !parent(p)).sort(order)) {
    const stack = [];
    const walk = (p) => {
      stack.push(p);
      prs.filter((c) => parent(c) === p).sort(order).forEach(walk);
    };
    walk(root);
    out.push(stack);
  }
  return out;
}

export const STAGE = { draft: 0, review: 1, changes: 1, approved: 2, merged: 3 };

export function buildModel({ key, jira = null, prs = [], lang = "en", now = new Date() }) {
  const t = TEXT[lang] ?? TEXT.en;
  const envs = deployments(prs.filter((p) => p.repo === DEPLOY_REPO), key);
  const work = prs.filter((p) => p.repo !== DEPLOY_REPO);
  const order = [...work].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number);
  const part = new Map(order.map((p, i) => [p, work.length > 1 ? i + 1 : null]));
  const name = (p) => (part.get(p) ? t.partN(part.get(p)) : t.thePr);
  const live = work.filter((p) => p.state === "OPEN");

  const broken = live.find((p) => p.checks.failed || p.mergeState === "DIRTY");
  const asked = live.find((p) => p.threads.open || p.review === "CHANGES_REQUESTED");
  const waiting = live.find((p) => prStatus(p) === "review");
  const approved = live.find((p) => prStatus(p) === "approved");
  let turn;
  if (!work.length) turn = { tone: "idle", who: t.who.nobody, text: t.none };
  else if (broken)
    turn = { tone: "danger", who: t.who.author, text: broken.checks.failed ? t.fixChecks(broken.checks.failed, name(broken)) : t.fixConflict(name(broken)) };
  else if (asked) turn = { tone: "warning", who: t.who.author, text: t.answer(asked.threads.open, name(asked)) };
  else if (waiting) turn = { tone: "accent", who: t.who.reviewer, text: t.awaitReview(name(waiting)) };
  else if (approved) turn = { tone: "success", who: t.who.team, text: t.awaitMerge(name(approved)) };
  else if (live.length) turn = { tone: "idle", who: t.who.author, text: t.draft(name(live[0])) };
  else if (work.some((p) => p.state === "MERGED")) turn = { tone: "done", who: t.who.nobody, text: t.done };
  else turn = { tone: "idle", who: t.who.nobody, text: t.closed };

  const also = [];
  for (const p of live) {
    if (p !== broken && p.checks.failed) also.push(t.fixChecks(p.checks.failed, name(p)));
    if (p !== broken && p.mergeState === "DIRTY") also.push(t.fixConflict(name(p)));
  }
  const answering = !broken && asked;
  for (const p of live) if (p !== answering && p.threads.open) also.push(t.answer(p.threads.open, name(p)));
  turn.also = also;

  const columns = ["backend", "storefront", "other"]
    .map((s) => ({ side: s, stacks: stacks(work.filter((p) => side(p.repo) === s)) }))
    .filter((c) => c.stacks.length);
  const below = new Map();
  for (const c of columns) for (const s of c.stacks) s.forEach((p, i) => i && below.set(p, s[i - 1]));

  return {
    key,
    lang,
    t,
    title: jira?.title || (order[0] ? capital(cleanTitle(order[0].title)) : key),
    jira,
    turn,
    pieces: order.filter((p) => p.state !== "CLOSED").map((p) => ({ p, stage: STAGE[prStatus(p)], label: name(p) })),
    columns,
    paired: columns.filter((c) => c.side !== "other").length === 2,
    envs,
    part,
    below,
    builtAt: now,
  };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ICON = {
  check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  bubble: '<path d="M5 5.5h14A1.5 1.5 0 0 1 20.5 7v8.5A1.5 1.5 0 0 1 19 17h-7l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z"/>',
  rocket: '<path d="M14.5 4.5c3 0 5 2 5 5-1.6 3.7-4.6 6.6-8 8l-5-5c1.4-3.4 4.3-6.4 8-8zM8 14.5L5 19.5l5-3"/><circle cx="14.5" cy="9.5" r="1.3"/>',
  layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/>',
  warn: '<path d="M12 4.5l8.5 15h-17z"/><path d="M12 10v4M12 16.8v.2"/>',
  clip: '<path d="M8.5 12.5l6.2-6.2a3 3 0 0 1 4.3 4.3l-8 8a5 5 0 0 1-7.1-7.1l7.4-7.4"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  people: '<circle cx="9" cy="9" r="3.2"/><circle cx="16.5" cy="10" r="2.6"/><path d="M3.5 19c.9-3 3-4.5 5.5-4.5s4.6 1.5 5.5 4.5M14.5 15c2.6-.4 4.9.8 6 3.5"/>',
  flag: '<path d="M6 20.5V4.5M6 5h10.5l-2 3.5 2 3.5H6"/>',
  pencil: '<path d="M4.5 19.5l1-4L15.5 5.5l3 3-10 10z"/>',
};
const icon = (name, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
const WHO_ICON = { danger: "user", warning: "user", accent: "eye", success: "people", done: "flag", idle: "pencil" };

function badges(p, t) {
  const out = [];
  if (p.state !== "OPEN") {
    for (const env of p.deployedOn) out.push(`<span class="b good">${icon("rocket")}${esc(env)}</span>`);
    return out.join("");
  }
  const ck = checkStatus(p.checks);
  const c = p.checks;
  if (ck === "fail") out.push(`<span class="b bad" title="${esc(t.checksFailed(c.failed, c.total))}">${icon("x")}${c.failed}/${c.total}</span>`);
  else if (ck === "running") out.push(`<span class="b" title="${esc(t.checksRunning(c.running, c.total))}">${icon("clock")}${c.total - c.running}/${c.total}</span>`);
  else if (ck === "ok") out.push(`<span class="b good" title="${esc(t.checksOk(c.total))}">${icon("check")}${c.total}/${c.total}</span>`);
  const th = p.threads;
  if (th.total) out.push(`<span class="b ${th.open ? "warn" : "good"}" title="${esc(t.threads(th.total, th.open))}">${icon("bubble")}${th.open ? `${th.open}/${th.total}` : th.total}</span>`);
  if (p.state === "OPEN" && p.mergeState === "DIRTY") out.push(`<span class="b bad">${icon("warn")}${esc(t.badgeConflict)}</span>`);
  for (const env of p.deployedOn) out.push(`<span class="b good">${icon("rocket")}${esc(env)}</span>`);
  return out.join("");
}

function details(p, m) {
  const t = m.t;
  const ck = checkStatus(p.checks);
  if (p.state !== "OPEN") {
    const rows = p.deployedOn.map((env) => `<li class="good">${icon("rocket")}${esc(t.onEnv(env))}</li>`);
    const under = m.below.get(p);
    if (under) rows.push(`<li class="mute">${icon("layers")}${esc(t.liesOn(m.part.get(under)))}</li>`);
    return rows.join("");
  }
  const rows = [
    ck === "fail"
      ? `<li class="bad">${icon("x")}${esc(t.checksFailed(p.checks.failed, p.checks.total))}</li>`
      : ck === "running"
        ? `<li>${icon("clock")}${esc(t.checksRunning(p.checks.running, p.checks.total))}</li>`
        : ck === "ok"
          ? `<li class="good">${icon("check")}${esc(t.checksOk(p.checks.total))}</li>`
          : `<li class="mute">${icon("clock")}${esc(t.checksNone)}</li>`,
    `<li class="${p.threads.open ? "warn" : p.threads.total ? "good" : "mute"}">${icon("bubble")}${esc(t.threads(p.threads.total, p.threads.open))}</li>`,
  ];
  if (p.state === "OPEN" && p.mergeState === "DIRTY") rows.push(`<li class="bad">${icon("warn")}${esc(t.conflict(p.base))}</li>`);
  else if (p.state === "OPEN" && p.mergeState === "BEHIND") rows.push(`<li class="warn">${icon("warn")}${esc(t.behind(p.base))}</li>`);
  for (const env of p.deployedOn) rows.push(`<li class="good">${icon("rocket")}${esc(t.onEnv(env))}</li>`);
  const under = m.below.get(p);
  if (under) rows.push(`<li class="mute">${icon("layers")}${esc(t.liesOn(m.part.get(under)))}</li>`);
  return rows.join("");
}

function sheet(p, i, m) {
  const t = m.t;
  const st = prStatus(p);
  const part = m.part.get(p);
  const stamp = st === "merged" || st === "closed" ? `<span class="stamp ${st}">${esc(t.status[st])}</span>` : "";
  return `<a class="sheet s-${st}" style="--i:${i}" href="${esc(p.url)}" target="_blank" rel="noopener">
<span class="tab"><i class="lamp l-${signal(p)}"></i>${esc(t.status[st])}</span>${stamp}
<span class="top"><span class="where">${part ? `${esc(t.partN(part))} · ` : ""}${esc(p.repo.split("/").pop())} #${p.number}</span>
<span class="name">${esc(cleanTitle(p.title))}</span><span class="badges">${badges(p, t)}</span></span>
${(() => { const d = details(p, m); return d ? `<ul>${d}</ul>` : ""; })()}</a>`;
}

const worst = (lamps) => ["red", "amber", "off", "green"].find((l) => lamps.includes(l)) ?? "off";

function board(m) {
  const t = m.t;
  const reached = m.pieces.length ? Math.min(...m.pieces.map((x) => x.stage)) : -1;
  const cells = t.steps
    .map((label, i) => {
      const here = m.pieces.filter((x) => x.stage === i);
      const chips =
        here.length > 2
          ? `<span class="pawn" title="${esc(here.map((x) => x.label).join(", "))}"><i class="lamp l-${worst(here.map((x) => signal(x.p)))}"></i>${esc(t.parts(here.length))}</span>`
          : here.map((x) => `<a class="pawn" href="${esc(x.p.url)}" target="_blank" rel="noopener"><i class="lamp l-${signal(x.p)}"></i>${esc(x.label)}</a>`).join("");
      return `<li class="${i <= reached ? "passed" : ""}"><span class="station">${i < reached ? icon("check") : i + 1}</span><span class="label">${esc(label)}</span><span class="pawns">${chips}</span></li>`;
    })
    .join("");
  return `<ol class="board">${cells}</ol>`;
}

export function renderHtml(m) {
  const t = m.t;
  const cols = m.columns
    .map((c, ci) => {
      const piles = c.stacks
        .map(
          (s) => `<div class="pile" tabindex="0" style="--n:${s.length}" title="${s.length > 1 ? esc(t.stackHint) : ""}">
${s.map((p, i) => sheet(p, i, m)).join("")}
<span class="shelf"><span>${esc(t.base(s[0].base))}</span></span></div>`,
        )
        .join("");
      const clip = m.paired && ci === 1 ? `<div class="clip" aria-hidden="true"><span class="wire"></span>${icon("clip")}<span class="wire"></span><em>${esc(t.paired)}</em></div>` : "";
      return `${clip}<section class="col"><h2>${esc(t.side[c.side])}${c.stacks.some((s) => s.length > 1) ? ` <small>${esc(t.stackOf(Math.max(...c.stacks.map((s) => s.length))))}</small>` : ""}</h2>${piles}</section>`;
    })
    .join("");
  const envs = m.envs.length
    ? `<section class="envs"><h2>${esc(t.envsTitle)}</h2>${m.envs
        .map(
          (e) =>
            `<a class="env e-${e.state.toLowerCase()}" href="${esc(e.url)}" target="_blank" rel="noopener">${icon(e.state === "MERGED" ? "rocket" : e.state === "OPEN" ? "clock" : "x")}<b>${esc(e.env)}</b><span>${esc(t.envState[e.state] ?? e.state)}</span></a>`,
        )
        .join("")}</section>`
    : "";
  const jira = m.jira
    ? `<a class="chip" href="${esc(m.jira.url)}" target="_blank" rel="noopener">Jira: ${esc(m.jira.status ?? "")}</a>${m.jira.assignee ? `<span class="chip quiet">${esc(m.jira.assignee)}</span>` : ""}`
    : "";
  const time = m.builtAt.toLocaleString(m.lang === "ru" ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "long" });
  return `<!doctype html><html lang="${m.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.key)} — ${esc(m.title)}</title><style>${CSS}</style></head><body><div class="page">
<header><div class="ids"><span class="key">${esc(m.key)}</span>${jira}</div><h1>${esc(m.title)}</h1></header>
<section class="turn t-${m.turn.tone}"><span class="avatar">${icon(WHO_ICON[m.turn.tone])}</span><div>
<span class="who">${esc(m.turn.who)}</span><p class="big">${esc(m.turn.text)}</p>${m.turn.also.length ? `<p class="also">${m.turn.also.map(esc).join(" · ")}</p>` : ""}</div></section>
${m.pieces.length ? board(m) : ""}
<main class="desk">${cols || `<p class="empty">${esc(t.none)}</p>`}</main>
${envs}
<footer>${esc(t.built(time))}</footer></div></body></html>`;
}

const CSS = `
:root{color-scheme:light dark;--desk:#dfe6ee;--desk2:#d3dce6;--paper:#fdfdfb;--paper2:#f3f5f7;--ink:#1b2735;--soft:#5d6c7d;--faint:#8f9cab;--line:#c9d3de;
--green:#23845a;--amber:#b7790a;--red:#c8382e;--blue:#2a63cf;--slate:#7a8797;--lift:0 1px 1px rgba(27,39,53,.06),0 6px 14px -6px rgba(27,39,53,.22),0 22px 40px -24px rgba(27,39,53,.45)}
@media (prefers-color-scheme:dark){:root{--desk:#141b24;--desk2:#19222d;--paper:#232e3b;--paper2:#1e2833;--ink:#e8eef5;--soft:#a3b2c3;--faint:#748397;--line:#334253;
--green:#4cc28c;--amber:#e8ac3c;--red:#f16b60;--blue:#79a3f2;--slate:#7f8d9e;--lift:0 1px 1px rgba(0,0,0,.35),0 8px 18px -8px rgba(0,0,0,.6),0 26px 44px -26px rgba(0,0,0,.9)}}
*{box-sizing:border-box}html{background:var(--desk)}
body{margin:0;color:var(--ink);font:16px/1.5 "Segoe UI Variable Text","SF Pro Text","Inter",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums;
background:radial-gradient(ellipse 120% 70% at 50% -10%,var(--desk2),transparent 70%)}
.page{max-width:1180px;margin:0 auto;padding:36px clamp(16px,4vw,44px) 44px}
a{color:inherit}.ids{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.key{font-weight:600;font-size:14px;color:var(--soft);letter-spacing:.02em;margin-right:4px}
.chip{font-size:13px;padding:3px 11px;border-radius:999px;background:var(--paper);border:1px solid var(--line);text-decoration:none}.chip.quiet{color:var(--soft)}
h1{font:650 clamp(28px,3.6vw,42px)/1.12 "Segoe UI Variable Display","SF Pro Display","Inter",system-ui,sans-serif;margin:10px 0 26px;max-width:30ch;letter-spacing:-.015em}
.turn{display:flex;gap:20px;align-items:center;background:var(--paper);border-radius:20px;padding:22px 26px;box-shadow:var(--lift);--tone:var(--slate)}
.t-danger{--tone:var(--red)}.t-warning{--tone:var(--amber)}.t-accent{--tone:var(--blue)}.t-success,.t-done{--tone:var(--green)}
.avatar{flex:none;width:58px;height:58px;border-radius:50%;display:grid;place-items:center;color:var(--tone);background:color-mix(in srgb,var(--tone) 14%,transparent);box-shadow:0 0 0 6px color-mix(in srgb,var(--tone) 7%,transparent)}
.avatar .ic{width:30px;height:30px}
.who{display:inline-block;font-size:14px;font-weight:600;color:var(--tone);margin-bottom:2px}
.big{font-size:clamp(20px,2.3vw,26px);font-weight:600;margin:0;line-height:1.25;letter-spacing:-.005em}.also{margin:8px 0 0;color:var(--soft);font-size:14px}
.board{list-style:none;display:grid;grid-template-columns:repeat(4,1fr);padding:0;margin:30px 0 40px;position:relative}
.board li{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;color:var(--faint)}
.board li::before{content:"";position:absolute;top:17px;left:-50%;width:100%;height:4px;border-radius:2px;background:var(--line)}.board li:first-child::before{display:none}
.board li.passed::before{background:var(--green)}
.station{position:relative;z-index:1;width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font-weight:650;font-size:15px;background:var(--paper);border:3px solid var(--line);color:var(--faint)}
.passed .station{border-color:var(--green);color:var(--green)}.passed .station .ic{width:20px;height:20px}
.label{font-size:14px;font-weight:600}.passed .label{color:var(--ink)}
.pawns{display:flex;flex-direction:column;gap:6px;align-items:center;min-height:8px;margin-top:2px}
.pawn{display:inline-flex;gap:7px;align-items:center;font-size:13px;font-weight:600;color:var(--ink);text-decoration:none;background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:4px 12px 4px 9px;box-shadow:0 4px 10px -6px rgba(0,0,0,.35)}
.pawn:hover{border-color:var(--soft)}
.desk{display:flex;gap:0 34px;align-items:flex-start;flex-wrap:wrap}
.col h2,.envs h2{font-size:14px;font-weight:600;margin:0 0 22px;color:var(--soft)}.col h2 small{font-weight:400;color:var(--faint);font-size:13px}
.pile{--gap:152px;display:grid;width:max-content;padding-bottom:30px;margin-bottom:22px;position:relative;outline:none}
.pile:hover,.pile:focus-within{--gap:300px}
.sheet{grid-area:1/1;position:relative;margin:calc(var(--i) * var(--gap)) 0 0 calc(var(--i) * 34px);z-index:calc(var(--i) + 1);align-self:start;width:344px;min-height:var(--h,214px);background:var(--paper);border-radius:4px 16px 16px 16px;box-shadow:var(--lift);padding:30px 20px 16px;text-decoration:none;display:flex;flex-direction:column;gap:12px;transition:margin .4s cubic-bezier(.3,.7,.2,1),transform .2s ease}
.sheet{transform:rotate(var(--tilt,0deg))}.sheet:nth-of-type(2n){--tilt:.7deg}.sheet:nth-of-type(2n+1){--tilt:-.5deg}.pile:hover .sheet,.pile:focus-within .sheet{--tilt:0deg}
.sheet ul{transition:opacity .3s ease}.pile:not(:hover,:focus-within) .sheet:not(:last-of-type) ul{opacity:0}
.sheet:hover{transform:translateY(-4px)}.sheet:focus-visible{outline:3px solid var(--blue);outline-offset:4px}
.sheet::after{content:"";position:absolute;inset:0;border-radius:inherit;border:1px solid var(--line);pointer-events:none}
.tab{position:absolute;z-index:2;top:-14px;left:16px;display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:650;padding:4px 13px 4px 10px;border-radius:9px 9px 9px 2px;color:#fff;background:var(--slate);box-shadow:0 3px 8px -4px rgba(0,0,0,.4)}
.s-merged .tab,.s-approved .tab{background:var(--green)}.s-review .tab{background:var(--blue)}.s-changes .tab{background:var(--amber)}
.lamp{display:inline-block;flex:none;width:12px;height:12px;border-radius:50%;background:#9aa6b4;border:2px solid rgba(255,255,255,.9)}
.lamp.l-red{background:#ff4d40;box-shadow:0 0 10px 1px #ff4d40}.lamp.l-amber{background:#ffbf2e;box-shadow:0 0 10px 1px #ffbf2e}
.lamp.l-green{background:#3fd486;box-shadow:0 0 10px 1px #3fd486}
.top{display:flex;flex-direction:column;gap:6px}.where{font-size:13px;color:var(--soft)}
.name{font-size:17px;font-weight:650;line-height:1.28;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;padding-right:74px}
.badges{display:flex;gap:6px;flex-wrap:wrap;margin-top:2px}
.b{display:inline-flex;align-items:center;gap:5px;font-size:13px;font-weight:600;padding:2px 9px 2px 7px;border-radius:999px;background:var(--paper2);color:var(--soft)}
.b .ic{width:15px;height:15px}.b.good{color:var(--green)}.b.warn{color:var(--amber);background:color-mix(in srgb,var(--amber) 13%,transparent)}.b.bad{color:var(--red);background:color-mix(in srgb,var(--red) 13%,transparent)}
.sheet ul{list-style:none;padding:12px 0 0;margin:0;display:grid;gap:6px;border-top:1px dashed var(--line)}.sheet li{display:flex;gap:9px;align-items:center;font-size:14px}
.ic{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.good{color:var(--green)}.warn{color:var(--amber)}.bad{color:var(--red);font-weight:600}.mute{color:var(--soft)}
.s-merged,.s-closed{background:var(--paper2);--h:128px}.s-merged .top,.s-merged ul,.s-closed .top,.s-closed ul{opacity:.72}
.stamp{position:absolute;top:24px;right:14px;transform:rotate(-14deg);border:3px double currentColor;color:var(--green);border-radius:10px;padding:1px 9px;font-weight:800;font-size:15px;letter-spacing:.08em;text-transform:uppercase;opacity:.85}
.stamp.closed{color:var(--slate)}
.shelf{position:absolute;left:-12px;right:-12px;bottom:8px;height:8px;border-radius:4px;background:var(--line)}
.shelf span{position:absolute;left:14px;top:-9px;font-size:12px;font-weight:600;color:var(--soft);background:var(--desk);border:1px solid var(--line);border-radius:999px;padding:0 9px;line-height:22px}
.clip{display:flex;align-items:center;gap:6px;color:var(--soft);margin-top:96px;position:relative;font-size:13px}
.clip .ic{width:34px;height:34px;stroke-width:1.6;transform:rotate(45deg);color:var(--soft)}
.clip .wire{width:14px;border-top:2px dashed var(--line)}.clip em{position:absolute;top:44px;left:50%;transform:translateX(-50%);font-style:normal}
.envs{margin-top:8px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}.envs h2{margin:0 8px 0 0;width:100%}
.env{display:inline-flex;align-items:center;gap:8px;text-decoration:none;background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:8px 14px;font-size:14px}
.env b{font-weight:650}.env span{color:var(--soft)}.e-merged .ic{color:var(--green)}.e-open .ic{color:var(--amber)}.e-closed{opacity:.6}
.empty{color:var(--soft);font-size:18px}footer{margin-top:30px;font-size:13px;color:var(--faint)}
@media (max-width:760px){.turn{flex-direction:column;align-items:flex-start}.board{grid-template-columns:1fr 1fr;row-gap:24px}.board li::before{display:none}.clip{margin:0 0 18px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;

const plural = (n, one, few, many) => {
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};
const s = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

export const TEXT = {
  en: {
    who: { author: "Author's move", reviewer: "Reviewer's move", team: "Team's move", nobody: "All done" },
    partN: (n) => `Part ${n}`,
    parts: (n) => `${n} parts`,
    thePr: "The pull request",
    none: "No pull requests for this task yet",
    fixChecks: (n, p) => `${p}: fix ${s(n, "failed check")}`,
    fixConflict: (p) => `${p}: resolve the conflict`,
    answer: (n, p) => (n ? `${p}: answer ${s(n, "open comment")}` : `${p}: make the changes the reviewer asked for`),
    awaitReview: (p) => `${p} is waiting for a review`,
    awaitMerge: (p) => `${p} is approved and waits to be merged`,
    draft: (p) => `${p} is a draft, not sent for review yet`,
    done: "Everything is merged",
    closed: "All pull requests are closed",
    steps: ["In progress", "In review", "Approved", "Merged"],
    status: { merged: "Merged", closed: "Closed", draft: "Draft", changes: "Changes asked", approved: "Approved", review: "In review" },
    badgeConflict: "conflict",
    checksFailed: (f, t) => `${f} of ${t} checks failed`,
    checksRunning: (r, t) => `${r} of ${t} checks still running`,
    checksOk: (t) => `All ${t} checks passed`,
    checksNone: "No checks yet",
    threads: (t, o) => (!t ? "No comments" : o ? `${s(t, "comment")}, ${o} open` : `${s(t, "comment")}, all resolved`),
    conflict: (b) => `Conflicts with ${b}`,
    behind: (b) => `Behind ${b}`,
    onEnv: (e) => `Running on ${e}`,
    liesOn: (n) => (n ? `Lies on part ${n}` : "Lies on the one below"),
    base: (b) => `base: ${b}`,
    side: { backend: "Backend", storefront: "Storefront", other: "Other" },
    stackOf: (n) => `a stack of ${n}, hover to spread`,
    stackHint: "Hover to spread the stack",
    paired: "paired",
    envsTitle: "Test environments",
    envState: { MERGED: "deployed", OPEN: "deployment waits for a merge", CLOSED: "deployment closed" },
    built: (t) => `Built ${t}. Ask the agent to refresh it.`,
  },
  ru: {
    who: { author: "Ход автора", reviewer: "Ход ревьюера", team: "Ход команды", nobody: "Всё готово" },
    partN: (n) => `Часть ${n}`,
    parts: (n) => `${n} ${plural(n, "часть", "части", "частей")}`,
    thePr: "PR",
    none: "По задаче пока нет ни одного PR",
    fixChecks: (n, p) => `${p}: починить ${n} ${plural(n, "упавшую проверку", "упавшие проверки", "упавших проверок")}`,
    fixConflict: (p) => `${p}: разрешить конфликт`,
    answer: (n, p) => (n ? `${p}: ответить на ${n} ${plural(n, "открытое замечание", "открытых замечания", "открытых замечаний")}` : `${p}: внести правки, о которых просит ревьюер`),
    awaitReview: (p) => `${p} ждёт ревью`,
    awaitMerge: (p) => `${p} одобрена, осталось влить`,
    draft: (p) => `${p} ещё черновик, на проверку не отдана`,
    done: "Всё влито",
    closed: "Все PR закрыты",
    steps: ["В работе", "На проверке", "Одобрено", "Влито"],
    status: { merged: "Влит", closed: "Закрыт", draft: "Черновик", changes: "Просят правки", approved: "Одобрен", review: "На проверке" },
    badgeConflict: "конфликт",
    checksFailed: (f, t) => `Упало ${f} из ${t} проверок`,
    checksRunning: (r, t) => `Ещё идут ${r} из ${t} проверок`,
    checksOk: (t) => `Все ${t} ${plural(t, "проверка прошла", "проверки прошли", "проверок прошли")}`,
    checksNone: "Проверок пока нет",
    threads: (t, o) => (!t ? "Замечаний нет" : `${t} ${plural(t, "замечание", "замечания", "замечаний")}, ${o ? `открыто ${o}` : "все закрыты"}`),
    conflict: (b) => `Конфликт с ${b}`,
    behind: (b) => `Отстаёт от ${b}`,
    onEnv: (e) => `Работает на ${e}`,
    liesOn: (n) => (n ? `Лежит на части ${n}` : "Лежит на нижнем"),
    base: (b) => `основа: ${b}`,
    side: { backend: "Бэкенд", storefront: "Витрина", other: "Другое" },
    stackOf: (n) => `стопка из ${n}, наведи, чтобы разложить`,
    stackHint: "Наведи, чтобы разложить стопку",
    paired: "пара",
    envsTitle: "Тестовые среды",
    envState: { MERGED: "выкачено", OPEN: "выкатка ждёт мержа", CLOSED: "выкатка закрыта" },
    built: (t) => `Собрано ${t}. Чтобы обновить, скажи агенту «обнови».`,
  },
};
