// The task status: a task's pull requests told in a few chat lines, with what each one needs. Pure: data in, text out.

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const DEPLOY_REPO = "VirtoCommerce/vc-deploy-dev";
const DAY = 86_400_000;
// After this many days without a review, offer to ask the team.
export const NUDGE_DAYS = 2;

export function normalizePr(node) {
  const contexts = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  let failed = 0;
  let running = 0;
  const failedChecks = [];
  for (const c of contexts) {
    if ((c.status && c.status !== "COMPLETED") || c.state === "PENDING" || c.state === "EXPECTED") running++;
    else if (FAILED.has(c.conclusion ?? c.state)) {
      failed++;
      failedChecks.push({ name: c.name ?? c.context ?? "", url: c.detailsUrl ?? c.targetUrl ?? null, runId: c.checkSuite?.workflowRun?.databaseId ?? null, onBase: null });
    }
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
    failedChecks,
    threads: { total: threads.length, open: threads.filter((t) => !t.isResolved).length },
    createdAt: node.createdAt ?? "",
    readyAt: node.timelineItems?.nodes?.[0]?.createdAt ?? null,
    reviewedAt: node.reviews?.nodes?.[0]?.submittedAt ?? null,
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

export const cleanTitle = (t) => t.replace(/^\s*\w+(\([^)]*\))?!?:\s*/, "").replace(/^\s*\[?[A-Z]+-\d+\]?[:\s-]*/, "").trim() || t;
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const short = (s, n = 50) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const md = (s) => String(s).replace(/([\\`*_[\]<>|])/g, "\\$1");
const doNotMerge = (p) => /do not merge|don't merge|\bdnm\b/i.test(p.title);
const repoName = (p) => p.repo.split("/").pop();
// A markdown link when there is an https address, the bare text otherwise.
const link = (text, url) => (/^https:\/\//.test(String(url ?? "")) ? `[${text}](${url})` : text);

// FE for the storefront, BE (<module>) for the platform side, tests for the autotests, else the repository's name.
export function kind(repo) {
  const name = repo.split("/").pop();
  if (/^vc-(frontend|theme)/i.test(name)) return { side: "fe" };
  if (/^vc-module-/i.test(name)) return { side: "be", label: name.replace(/^vc-module-/i, "") };
  if (/^vc-platform/i.test(name)) return { side: "be", label: "platform" };
  if (/test-automation/i.test(name)) return { side: "tests" };
  return { side: "other", label: name };
}

// Days a pull request has waited for a reviewer: since it was opened or left draft, or since the last review.
export function waitingDays(p, now) {
  const since = [p.readyAt, p.reviewedAt, p.createdAt].filter(Boolean).sort().pop();
  return since ? Math.max(0, Math.floor((now - new Date(since)) / DAY)) : 0;
}

// Red: something is broken. Yellow: waiting for someone. Green: fine. White: draft or checks still running.
export function signal(p, now) {
  if (doNotMerge(p)) return "⚪";
  if (p.checks.failed || p.mergeState === "DIRTY") return "🔴";
  if (p.threads.open || p.review === "CHANGES_REQUESTED" || p.mergeState === "BEHIND") return "🟡";
  if (p.draft || p.checks.running) return "⚪";
  if (prStatus(p) === "review" && waitingDays(p, now) >= NUDGE_DAYS) return "🟡";
  return "🟢";
}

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

// What one open pull request needs, in plain words, and what to offer about it.
function assess(p, { t, now, under, name }) {
  const n = name(p);
  const below = under.get(p);
  const days = waitingDays(p, now);
  if (doNotMerge(p)) return { hint: t.hint.dnm };
  if (p.mergeState === "DIRTY") return { hint: t.hint.conflict(p.base), offer: t.offer.conflict(n) };
  if (p.checks.failed) {
    const fc = p.failedChecks ?? [];
    if (fc.length && fc.every((c) => c.onBase === "failure")) return { hint: t.hint.failsOnBase(p.base) };
    return { hint: p.draft ? t.hint.draftFailed : t.hint.failed, offer: t.offer.fix(n) };
  }
  if (p.draft) {
    if (p.checks.running) return { hint: t.hint.draftRunning };
    if (p.threads.open) return { hint: t.hint.draftThreads, offer: t.offer.answer(n) };
    return { hint: t.hint.draftReady, offer: t.offer.ready(n) };
  }
  if (p.threads.open || p.review === "CHANGES_REQUESTED") return { hint: t.hint.answer, offer: t.offer.answer(n) };
  if (p.review === "APPROVED") {
    if (below?.state === "OPEN") return { hint: t.hint.afterBelow(name(below)) };
    if (p.mergeState === "BEHIND") return { hint: t.hint.behind(p.base), offer: t.offer.update(n, p.base) };
    return { hint: t.hint.mergeable, offer: t.offer.merge(n) };
  }
  if (p.checks.running) return { hint: t.hint.reviewRunning };
  if (days >= NUDGE_DAYS) {
    const msg = t.message(repoName(p), p.number, md(short(cleanTitle(p.title), 80)), p.url, days);
    return { hint: p.reviewedAt ? t.hint.sinceReview(days) : t.hint.noReview(days), offer: `${t.offer.nudge(n, days)}\n   > ${msg}` };
  }
  return { hint: t.hint.inReview(days) };
}

// `deploy` is deploy.mjs plan's answer for the task, when there is one. A story passes its subtasks as `tasks`
// ([{ key, title, status }], each PR carrying its subtask in `task`) and one plan per subtask in `deploys`.
export function statusText({ key, jira = null, prs = [], lang = "en", now = Date.now(), deploy = null, tasks = null, deploys = null }) {
  const t = TEXT[lang] ?? TEXT.en;
  // Jira's "[xAPI] " and "[vc-frontend] " tags say what the part names already say.
  // So is an "Orders: " every subtask starts with.
  if (Array.isArray(tasks)) {
    tasks = tasks.map((x) => ({ ...x, title: String(x.title ?? "").replace(/^(\[[^\]]*\]\s*)+/, "") }));
    const subs = tasks.slice(tasks[0]?.key === key ? 1 : 0);
    const lead = subs[0]?.title.match(/^[^:]{1,30}:\s+/)?.[0];
    if (lead && subs.length > 1 && subs.every((x) => x.title.startsWith(lead)))
      tasks = tasks.map((x) => (subs.includes(x) ? { ...x, title: capital(x.title.slice(lead.length)) } : x));
  }
  const story = Array.isArray(tasks) && tasks.length > 0;
  const group = (p) => (story ? p.task : key);
  const deployPrs = prs.filter((p) => p.repo === DEPLOY_REPO);
  const work = prs.filter((p) => p.repo !== DEPLOY_REPO).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number);
  const live = work.filter((p) => p.state === "OPEN");
  const under = lyingOn(work);

  // Several pull requests in one repository (and one subtask) are numbered in the order they were opened.
  const nth = new Map();
  for (const p of work) {
    const same = work.filter((q) => q.repo === p.repo && group(q) === group(p) && q.state !== "CLOSED");
    if (same.length > 1 && same.includes(p)) nth.set(p, same.indexOf(p) + 1);
  }
  const taskTitle = new Map((tasks ?? []).map((x) => [x.key, x.title || x.key]));
  const part = (p) => t.part(kind(p.repo), nth.get(p));
  const name = (p) => (story ? t.inTask(part(p), md(short(taskTitle.get(p.task) ?? p.task ?? "", 40))) : part(p));
  const assessed = new Map(live.map((p) => [p, assess(p, { t, now, under, name })]));

  const counts = (p) => !doNotMerge(p);
  const broken = live.find((p) => counts(p) && (p.checks.failed || p.mergeState === "DIRTY"));
  const asked = live.find((p) => counts(p) && (p.threads.open || p.review === "CHANGES_REQUESTED"));
  const waiting = live.find((p) => counts(p) && prStatus(p) === "review");
  const approved = live.find((p) => prStatus(p) === "approved");
  const draft = live.find((p) => counts(p) && p.draft);
  let turn;
  if (!work.length) turn = story ? t.noneInStory : t.none;
  else if (broken) turn = t.author(broken.checks.failed ? t.fixChecks(broken.checks.failed, name(broken)) : t.fixConflict(name(broken)));
  else if (asked) turn = t.author(t.answer(asked.threads.open, name(asked)));
  else if (waiting) turn = t.reviewer(name(waiting), waitingDays(waiting, now));
  else if (approved) turn = t.team(name(approved));
  else if (draft) turn = t.author(t.draft(name(draft)));
  else if (live.length) turn = t.nothing;
  else if (work.some((p) => p.state === "MERGED")) turn = t.done;
  else turn = t.closed;

  const title = jira?.title || (work[0] ? capital(cleanTitle(work[0].title)) : "");
  const lines = [`**${link(md(key), jira?.url)}${title ? ` — ${md(title)}` : ""}**${jira?.status ? ` · Jira: ${md(jira.status)}` : ""}`, "", `${work.length && !live.length ? "✅" : "👉"} ${turn}`];

  const parts = (ps, k) => {
    const open = ps.filter((p) => p.state === "OPEN");
    for (const p of open) {
      lines.push("");
      // Only what needs attention: passed checks and resolved comments say nothing.
      const facts = [];
      if (p.checks.failed) facts.push(t.failedNames((p.failedChecks ?? []).map((c) => link(md(c.name), c.url))));
      else if (p.checks.running) facts.push(t.checks(p.checks));
      if (p.threads.open) facts.push(t.threads(p.threads.total, p.threads.open));
      if (under.get(p)) facts.push(t.liesOn(link(part(under.get(p)), under.get(p).url)));
      for (const env of p.deployedOn) facts.push(t.onEnv(env));
      lines.push(`${signal(p, now)} **${capital(part(p))} — ${t.status[prStatus(p)]}** · [${repoName(p)} #${p.number}](${p.url}) «${md(short(cleanTitle(p.title)))}»`);
      if (facts.length) lines.push(`   ${facts.join(" · ")}`);
      lines.push(`   → ${assessed.get(p).hint}`);
    }
    const merged = ps.filter((p) => p.state === "MERGED");
    if (merged.length) {
      const byRepo = new Map();
      for (const p of merged) byRepo.set(p.repo, [...(byRepo.get(p.repo) ?? []), p]);
      const groups = [...byRepo.values()].map((g) => `${t.part(kind(g[0].repo))} ${g.map((p) => `[#${p.number}](${p.url})`).join(", ")}`);
      lines.push("", `✅ ${t.mergedList} ${groups.join(" · ")}`);
    }
    const envs = deployments(deployPrs, k);
    if (envs.length) lines.push("", `🚀 ${t.envs} ${envs.map((e) => `[${e.env}](${e.url}) — ${t.envState[e.state] ?? e.state}`).join(", ")}`);
  };

  if (!story) parts(work, key);
  else {
    const without = [];
    for (const task of tasks) {
      const ps = work.filter((p) => p.task === task.key);
      if (!ps.length) {
        without.push(`«${md(short(task.title || task.key, 60))}» (${link(md(task.key), task.url)})`);
        continue;
      }
      lines.push("", "", `**${md(task.title || task.key)}** (${link(md(task.key), task.url)})${task.status ? ` · Jira: ${md(task.status)}` : ""}`);
      parts(ps, task.key);
    }
    if (without.length) lines.push("", `⏳ ${t.withoutPrs} ${without.join(", ")}`);
  }

  const offers = [...assessed.values()].map((a) => a.offer).filter(Boolean);
  const byUrl = (url) => work.find((p) => p.url === url);
  const label = (url) => (byUrl(url) ? name(byUrl(url)) : url);
  const plans = story ? Object.entries(deploys ?? {}) : [[key, deploy]];
  for (const [k, plan] of plans) {
    if (!plan) continue;
    for (const f of plan.frontendPackagesBehind ?? []) {
      const fe = (plan.builds ?? []).find((b) => b.kind === "theme");
      if (fe) offers.push(t.offer.packages(label(fe.pr), label(f.pr)));
    }
    // A deployment already waiting for its merge is the one to push, not a new one.
    const pending = deployments(deployPrs, k).filter((e) => e.state === "OPEN");
    if (pending.length) for (const e of pending) offers.push(`${t.offer.deployMerge(e.env)}\n   > ${t.deployMessage(e.env, e.url)}`);
    else if (plan.ready) offers.push(t.offer.deploy(plan.builds.map((b) => label(b.pr)).join(", "), plan.suggested));
  }
  if (offers.length) lines.push("", `**${t.offersTitle}**`, "", offers.map((o, i) => `${i + 1}. ${o}`).join("\n\n"));

  return { text: lines.join("\n"), turn, offers: offers.length };
}

const plural = (n, one, few, many) => {
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};
const s = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ruDays = (n) => `${n} ${plural(n, "день", "дня", "дней")}`;
const num = (n) => (n ? ` ${n}` : "");

export const TEXT = {
  en: {
    part: ({ side, label }, n) =>
      side === "fe" ? `FE part${num(n)}` : side === "be" ? `BE part${num(n)} (${label})` : side === "tests" ? `tests${num(n)}` : `part${num(n)} (${label})`,
    none: "No pull requests for this task yet.",
    noneInStory: "No pull requests in any of its subtasks yet.",
    inTask: (p, task) => `${p} of «${task}»`,
    withoutPrs: "No pull requests yet:",
    nothing: "Nothing to do now: the open pull requests are builds for checking, not for merging.",
    author: (x) => `The author's move: ${x}.`,
    reviewer: (p, d) => `The reviewer's move: the ${p} waits for a review${d ? `, ${s(d, "day")} now` : ""}.`,
    team: (p) => `The ${p} is approved and waits to be merged.`,
    fixChecks: (n, p) => `fix ${s(n, "failed check")} in the ${p}`,
    fixConflict: (p) => `resolve the conflict in the ${p}`,
    answer: (n, p) => (n ? `answer ${s(n, "open comment")} in the ${p}` : `make the changes the reviewer asked for in the ${p}`),
    draft: (p) => `the ${p} is a draft; send it for review when it is ready`,
    done: "Everything is merged.",
    closed: "All pull requests are closed.",
    status: { merged: "merged", closed: "closed", draft: "draft", changes: "changes asked", approved: "approved", review: "in review" },
    checks: ({ total, failed, running }) =>
      !total ? "no checks yet" : failed ? `${failed} of ${total} checks failed` : running ? `checks running (${total - running} of ${total} done)` : "checks passed",
    threads: (t, o) => (!t ? "no comments" : o ? `${s(t, "comment")}, ${o} open` : `${s(t, "comment")}, all resolved`),
    failedNames: (names) => `failed: ${names.slice(0, 2).map((x) => `"${x}"`).join(", ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""}`,
    liesOn: (p) => `stacked on the ${p}`,
    onEnv: (e) => `running on ${e}`,
    hint: {
      dnm: "a build for checking, it will not be merged",
      conflict: (b) => `conflicts with ${b}: it cannot be merged until the conflict is resolved`,
      failed: "checks failed: the reviewer will not look until they pass",
      failsOnBase: (b) => `the same check fails on ${b} too: not this task's fault, nothing to fix here`,
      draftFailed: "a draft, and its checks failed: fix them first",
      draftRunning: "a draft, its checks are still running",
      draftThreads: "a draft with open comments",
      draftReady: "a draft, but it looks ready: checks passed, no open comments, it can go to review",
      answer: "the reviewer waits for answers to the comments",
      afterBelow: (p) => `approved; it is merged after the ${p}`,
      behind: (b) => `approved; ${b} has moved on, update it before merging`,
      mergeable: "approved and passing: it can be merged (the team merges it)",
      reviewRunning: "in review, checks are still running",
      noReview: (d) => `waits for a review ${s(d, "day")}, nobody has started it`,
      sinceReview: (d) => `${s(d, "day")} since the last review, the next one has not come`,
      inReview: (d) => (d ? "in review since yesterday" : "sent for review today"),
    },
    offersTitle: "I suggest:",
    offer: {
      nudge: (p, d) => `Ask the team to review the ${p} (${s(d, "day")} waiting). A message to send:`,
      ready: (p) => `Send the ${p} for review: it looks ready.`,
      fix: (p) => `Fix the failed checks in the ${p}.`,
      conflict: (p) => `Resolve the conflict in the ${p}.`,
      answer: (p) => `Answer the comments in the ${p}.`,
      update: (p, b) => `Update the ${p} from ${b}.`,
      merge: (p) => `Remind the team that the ${p} can be merged.`,
      packages: (fe, be) => `Point the ${fe}'s backend-packages.json at the ${be} build, so the storefront is built against the task's module.`,
      deployMerge: (env) => `The deployment to ${env} waits for a merge: ask the team to merge it. A message you can send:`,
      deploy: (parts, last) => `Put it on a test environment: ${parts}. The builds are ready and their checks passed.${last ? ` Last time it was ${last}; you choose.` : " You choose which one."}`,
    },
    message: (repo, n, title, url, d) => `Hi! Could someone review ${repo} #${n} "${title}"? ${url} It has been waiting ${s(d, "day")}. Thanks!`,
    deployMessage: (env, url) => `Hi! Could you merge the deployment to ${env}: ${url}? I want to check the task there. Thanks!`,
    mergedList: "Already merged:",
    envs: "Test environments:",
    envState: { MERGED: "deployed", OPEN: "deployment waits for a merge", CLOSED: "deployment closed" },
  },
  ru: {
    part: ({ side, label }, n) =>
      side === "fe" ? `FE часть${num(n)}` : side === "be" ? `BE часть${num(n)} (${label})` : side === "tests" ? `тесты${num(n)}` : `часть${num(n)} (${label})`,
    none: "По задаче пока нет ни одного PR.",
    noneInStory: "Ни в одной подзадаче пока нет PR.",
    inTask: (p, task) => `${p} в «${task}»`,
    withoutPrs: "Ещё без PR:",
    nothing: "Сейчас делать нечего: открытые PR — сборки для проверки, их не вливают.",
    author: (x) => `Ход автора: ${x}.`,
    reviewer: (p, d) => `Ход ревьюера: ${p} ждёт ревью${d ? ` уже ${ruDays(d)}` : ""}.`,
    team: (p) => `${capital(p)}: одобрено, осталось влить.`,
    fixChecks: (n, p) => `${p} — починить ${n} ${plural(n, "упавшую проверку", "упавшие проверки", "упавших проверок")}`,
    fixConflict: (p) => `${p} — разрешить конфликт`,
    answer: (n, p) => (n ? `${p} — ответить на ${n} ${plural(n, "открытое замечание", "открытых замечания", "открытых замечаний")}` : `${p} — внести правки, о которых просит ревьюер`),
    draft: (p) => `${p} — черновик, отдать на ревью, когда готово`,
    done: "Всё влито.",
    closed: "Все PR закрыты.",
    status: { merged: "влито", closed: "закрыто", draft: "черновик", changes: "просят правки", approved: "одобрено", review: "на ревью" },
    checks: ({ total, failed, running }) =>
      !total ? "проверок пока нет" : failed ? `упало ${failed} из ${total} проверок` : running ? `проверки идут (готово ${total - running} из ${total})` : "проверки прошли",
    threads: (t, o) => (!t ? "замечаний нет" : `${t} ${plural(t, "замечание", "замечания", "замечаний")}, ${o ? `открыто ${o}` : "все закрыты"}`),
    failedNames: (names) => `${names.length === 1 ? "упала проверка" : "упали проверки"} ${names.slice(0, 2).map((x) => `«${x}»`).join(", ")}${names.length > 2 ? ` и ещё ${names.length - 2}` : ""}`,
    liesOn: (p) => `стоит на: ${p}`,
    onEnv: (e) => `работает на ${e}`,
    hint: {
      dnm: "сборка для проверки, вливать её не будут",
      conflict: (b) => `конфликт с ${b}: пока его не разрешить, влить нельзя`,
      failed: "упали проверки: пока не пройдут, ревьюер смотреть не станет",
      failsOnBase: (b) => `та же проверка падает и на ${b}: дело не в этой задаче, чинить здесь нечего`,
      draftFailed: "черновик, и проверки упали: сначала починить их",
      draftRunning: "черновик, проверки ещё идут",
      draftThreads: "черновик с открытыми замечаниями",
      draftReady: "черновик, но выглядит готовым: проверки прошли, открытых замечаний нет — можно отдавать на ревью",
      answer: "ревьюер ждёт ответа на замечания",
      afterBelow: (p) => `одобрено; вольётся после: ${p}`,
      behind: (b) => `одобрено; ${b} ушёл вперёд, перед вливанием подтянуть его`,
      mergeable: "одобрено, проверки прошли — можно вливать (вливает команда)",
      reviewRunning: "на ревью, проверки ещё идут",
      noReview: (d) => `ждёт ревью уже ${ruDays(d)}, никто пока не начал`,
      sinceReview: (d) => `после последнего ревью прошло ${ruDays(d)}, следующего пока нет`,
      inReview: (d) => (d ? "на ревью со вчера" : "отдано на ревью сегодня"),
    },
    offersTitle: "Предлагаю:",
    offer: {
      nudge: (p, d) => `Попросить команду посмотреть: ${p} (ждёт ${ruDays(d)}). Сообщение, которое можно отправить:`,
      ready: (p) => `Перевести из черновика в ревью: ${p} — выглядит готовым.`,
      fix: (p) => `Починить упавшие проверки: ${p}.`,
      conflict: (p) => `Разрешить конфликт: ${p}.`,
      answer: (p) => `Ответить на замечания: ${p}.`,
      update: (p, b) => `Подтянуть ${b}: ${p}.`,
      merge: (p) => `Напомнить команде, что можно вливать: ${p}.`,
      packages: (fe, be) => `Обновить backend-packages.json в ${fe.replace(/^FE часть/, "FE части")} на сборку из ${be.replace(/^BE часть/, "BE части")}: фронт должен собираться против модуля задачи.`,
      deployMerge: (env) => `Выкатка на ${env} ждёт мержа: попросить команду влить её. Сообщение, которое можно отправить:`,
      deploy: (parts, last) => `Выкатить на тестовую среду: ${parts}. Сборки готовы, проверки прошли.${last ? ` В прошлый раз была ${last}, среду выбираешь ты.` : " Среду выбираешь ты."}`,
    },
    message: (repo, n, title, url, d) => `Привет! Посмотрите, пожалуйста, ${repo} #${n} «${title}»: ${url} — ждёт ревью уже ${ruDays(d)}. Спасибо!`,
    deployMessage: (env, url) => `Привет! Влейте, пожалуйста, выкатку на ${env}: ${url} — хочу проверить задачу на среде. Спасибо!`,
    mergedList: "Уже влиты:",
    envs: "Тестовые среды:",
    envState: { MERGED: "выкачено", OPEN: "выкатка ждёт мержа", CLOSED: "выкатка закрыта" },
  },
};
