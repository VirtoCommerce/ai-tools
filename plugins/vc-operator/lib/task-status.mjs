// The task status: a task's pull requests told in a few chat lines. Pure: data in, text out.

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

// Red: something is broken. Yellow: waiting for an answer. Green: fine. White: not started.
export function signal(p) {
  if (p.checks.failed || p.mergeState === "DIRTY") return "🔴";
  if (p.threads.open || p.review === "CHANGES_REQUESTED" || p.mergeState === "BEHIND") return "🟡";
  if (p.draft || p.checks.running) return "⚪";
  return "🟢";
}

export const cleanTitle = (t) => t.replace(/^\s*\w+(\([^)]*\))?!?:\s*/, "").replace(/^\s*\[?[A-Z]+-\d+\]?[:\s-]*/, "").trim() || t;
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const short = (s, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const md = (s) => String(s).replace(/([\\`*_[\]<>|])/g, "\\$1");
const ref = (p) => `[${p.repo.split("/").pop()} #${p.number}](${p.url})`;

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

// Within one repository a PR whose base is another PR's head lies on it.
export function lyingOn(prs) {
  const byHead = new Map(prs.map((p) => [`${p.repo}:${p.head}`, p]));
  return new Map(prs.map((p) => [p, byHead.get(`${p.repo}:${p.base}`)]).filter(([p, under]) => under && under !== p));
}

export function statusText({ key, jira = null, prs = [], lang = "en" }) {
  const t = TEXT[lang] ?? TEXT.en;
  const envs = deployments(prs.filter((p) => p.repo === DEPLOY_REPO), key);
  const work = prs.filter((p) => p.repo !== DEPLOY_REPO).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number);
  const part = new Map(work.map((p, i) => [p, work.length > 1 ? i + 1 : null]));
  const name = (p) => (part.get(p) ? t.partN(part.get(p)) : t.thePr);
  const live = work.filter((p) => p.state === "OPEN");
  const under = lyingOn(work);

  const broken = live.find((p) => p.checks.failed || p.mergeState === "DIRTY");
  const asked = live.find((p) => p.threads.open || p.review === "CHANGES_REQUESTED");
  const waiting = live.find((p) => prStatus(p) === "review");
  const approved = live.find((p) => prStatus(p) === "approved");
  let turn;
  if (!work.length) turn = t.none;
  else if (broken) turn = t.author(broken.checks.failed ? t.fixChecks(broken.checks.failed, name(broken)) : t.fixConflict(name(broken)));
  else if (asked) turn = t.author(t.answer(asked.threads.open, name(asked)));
  else if (waiting) turn = t.reviewer(name(waiting));
  else if (approved) turn = t.team(name(approved));
  else if (live.length) turn = t.author(t.draft(name(live[0])));
  else if (work.some((p) => p.state === "MERGED")) turn = t.done;
  else turn = t.closed;

  const title = jira?.title || (work[0] ? capital(cleanTitle(work[0].title)) : "");
  const lines = [`**${md(key)}${title ? ` — ${md(title)}` : ""}**${jira?.status ? ` · Jira: ${md(jira.status)}` : ""}`, "", `${work.length && !live.length ? "✅" : "👉"} ${turn}`];

  if (live.length) lines.push("");
  for (const p of live) {
    const facts = [t.checks(p.checks)];
    facts.push(t.threads(p.threads.total, p.threads.open));
    if (p.mergeState === "DIRTY") facts.push(t.conflict(p.base));
    else if (p.mergeState === "BEHIND") facts.push(t.behind(p.base));
    if (under.get(p)) facts.push(t.liesOn(name(under.get(p))));
    for (const env of p.deployedOn) facts.push(t.onEnv(env));
    lines.push(`${signal(p)} **${capital(part.get(p) ? `${name(p)} — ${t.status[prStatus(p)]}` : t.status[prStatus(p)])}** · ${ref(p)} «${md(short(cleanTitle(p.title), 50))}»`);
    lines.push(`   ${facts.filter(Boolean).join(" · ")}`);
  }

  const merged = work.filter((p) => p.state === "MERGED");
  if (merged.length && live.length) lines.push("", `✅ ${t.mergedList} ${merged.map(ref).join(", ")}`);
  else if (merged.length) lines.push("", merged.map((p) => `✅ ${ref(p)} «${md(short(cleanTitle(p.title)))}»`).join("\n"));
  if (envs.length) lines.push("", `🚀 ${t.envs} ${envs.map((e) => `[${e.env}](${e.url}) — ${t.envState[e.state] ?? e.state}`).join(", ")}`);

  return { text: lines.join("\n"), turn };
}

const plural = (n, one, few, many) => {
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};
const s = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

export const TEXT = {
  en: {
    partN: (n) => `part ${n}`,
    thePr: "the pull request",
    none: "No pull requests for this task yet.",
    author: (x) => `The author's move: ${x}.`,
    reviewer: (p) => `The reviewer's move: ${p} waits for a review.`,
    team: (p) => `${capital(p)} is approved and waits to be merged.`,
    fixChecks: (n, p) => `fix ${s(n, "failed check")} in ${p}`,
    fixConflict: (p) => `resolve the conflict in ${p}`,
    answer: (n, p) => (n ? `answer ${s(n, "open comment")} in ${p}` : `make the changes the reviewer asked for in ${p}`),
    draft: (p) => `${p} is a draft, send it for review when ready`,
    done: "Everything is merged.",
    closed: "All pull requests are closed.",
    status: { merged: "merged", closed: "closed", draft: "draft", changes: "changes asked", approved: "approved", review: "in review" },
    checks: ({ total, failed, running }) =>
      !total ? "no checks yet" : failed ? `${failed} of ${total} checks failed` : running ? `checks running (${total - running} of ${total} done)` : "checks passed",
    threads: (t, o) => (!t ? "no comments" : o ? `${s(t, "comment")}, ${o} open` : `${s(t, "comment")}, all resolved`),
    conflict: (b) => `conflicts with ${b}`,
    behind: (b) => `behind ${b}`,
    liesOn: (p) => `stacked on ${p}`,
    onEnv: (e) => `running on ${e}`,
    mergedList: "Already merged:",
    envs: "Test environments:",
    envState: { MERGED: "deployed", OPEN: "deployment waits for a merge", CLOSED: "deployment closed" },
  },
  ru: {
    partN: (n) => `часть ${n}`,
    thePr: "PR",
    none: "По задаче пока нет ни одного PR.",
    author: (x) => `Ход автора: ${x}.`,
    reviewer: (p) => `Ход ревьюера: ${p} ждёт ревью.`,
    team: (p) => `${capital(p)}: одобрено, осталось влить.`,
    fixChecks: (n, p) => `${p} — починить ${n} ${plural(n, "упавшую проверку", "упавшие проверки", "упавших проверок")}`,
    fixConflict: (p) => `${p} — разрешить конфликт`,
    answer: (n, p) => (n ? `${p} — ответить на ${n} ${plural(n, "открытое замечание", "открытых замечания", "открытых замечаний")}` : `${p} — внести правки, о которых просит ревьюер`),
    draft: (p) => `${p} — черновик, отдать на проверку, когда готово`,
    done: "Всё влито.",
    closed: "Все PR закрыты.",
    status: { merged: "влит", closed: "закрыт", draft: "черновик", changes: "просят правки", approved: "одобрен", review: "на проверке" },
    checks: ({ total, failed, running }) =>
      !total ? "проверок пока нет" : failed ? `упало ${failed} из ${total} проверок` : running ? `проверки идут (готово ${total - running} из ${total})` : "проверки прошли",
    threads: (t, o) => (!t ? "замечаний нет" : `${t} ${plural(t, "замечание", "замечания", "замечаний")}, ${o ? `открыто ${o}` : "все закрыты"}`),
    conflict: (b) => `конфликт с ${b}`,
    behind: (b) => `отстаёт от ${b}`,
    liesOn: (p) => `стоит на: ${p}`,
    onEnv: (e) => `работает на ${e}`,
    mergedList: "Уже влиты:",
    envs: "Тестовые среды:",
    envState: { MERGED: "выкачено", OPEN: "выкатка ждёт мержа", CLOSED: "выкатка закрыта" },
  },
};
