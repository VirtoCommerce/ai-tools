// The task status: a task's pull requests told in a few chat lines, with what each one needs. Pure: data in, text out.

import { prOfBuild } from "./deploy.mjs";

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const DEPLOY_REPO = "VirtoCommerce/vc-deploy-dev";
const DAY = 86_400_000;
// Moves the agent makes on its own, without a yes: they touch only the task's own pull requests (and a deployment
// to the environment the operator already chose) and can be undone by another push.
// After this many days without a review, offer to ask the team.
export const NUDGE_DAYS = 2;

// A repository that requires no review gives no reviewDecision: the reviewers' latest reviews say it instead.
function ownReviews(latest) {
  const states = latest.map((r) => r.state);
  if (states.includes("CHANGES_REQUESTED")) return "CHANGES_REQUESTED";
  return states.includes("APPROVED") ? "APPROVED" : null;
}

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
    mergedBy: node.mergedBy?.login ?? null,
    draft: Boolean(node.isDraft),
    base: node.baseRefName,
    head: node.headRefName,
    review: node.reviewDecision || ownReviews(node.latestReviews?.nodes ?? []),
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
// A message to copy and send: in a code block, so the chat neither turns its link into a card nor reflows it.
const copyable = (msg) => `\n\n   \`\`\`text\n${msg.split("\n").map((l) => `   ${l}`).join("\n")}\n   \`\`\``;
// A markdown link when there is an https address, the bare text otherwise.
const link = (text, url) => (/^https:\/\//.test(String(url ?? "")) ? `[${text}](${url})` : text);

// FE for the storefront, BE (<module>) for the platform side, tests for the autotests, else the repository's name.
// Storefront end-to-end checks fail while the task's new tests sit unmerged in its tests part: CI runs the tests from
// the main branch, which still checks the old behaviour. Expected, nothing to fix: they pass once the tests go in.
const E2E_CHECK = /auto-?tests|e2e|playwright/i;
export const failedNow = (p) => Boolean(p.checks.failed) && !p.waitsTests;
function markWaitsForTests(prs) {
  const testsOpen = prs.some((p) => p.state === "OPEN" && kind(p.repo).side === "tests");
  return prs.map((p) =>
    testsOpen && p.state === "OPEN" && kind(p.repo).side === "fe" && p.checks.failed && (p.failedChecks ?? []).length && p.failedChecks.every((c) => E2E_CHECK.test(c.name))
      ? { ...p, waitsTests: true }
      : p,
  );
}

// "a", "a and b", "a, b and c".
const and = (xs, word) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}`);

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
  if (failedNow(p) || p.mergeState === "DIRTY") return "🔴";
  if (p.waitsTests) return "⚪";
  if (p.threads.open || p.review === "CHANGES_REQUESTED" || p.mergeState === "BEHIND") return "🟡";
  if (p.draft || p.checks.running) return "⚪";
  if (prStatus(p) === "review" && waitingDays(p, now) >= NUDGE_DAYS) return "🟡";
  return "🟢";
}

// A deployment PR is named <KEY>-<env>-deployment[-n]: the newest one per environment says where the task stands there.
// The build files a deployment pull request adds: the storefront's artifact URL and the modules' blob names.
export function pinsOf(diff) {
  return [...String(diff).matchAll(/^\+.*?(?:\/packages\/|"BlobName":\s*")([A-Za-z0-9._-]+\.zip)/gm)].map((m) => m[1]);
}

export function deployments(prs, key) {
  const re = new RegExp(`^${key}-(.+?)-deployment(?:-\\d+)?$`, "i");
  const latest = new Map();
  for (const p of prs) {
    const env = (p.head ?? "").match(re)?.[1];
    if (!env) continue;
    const prev = latest.get(env);
    if (!prev || prev.createdAt < p.createdAt) latest.set(env, p);
  }
  return [...latest].map(([env, p]) => ({ env, key, state: p.state, url: p.url, pins: p.pins ?? null, site: p.storefront ?? null })).sort((a, b) => a.env.localeCompare(b.env));
}

// Within one repository a PR whose base is another PR's head lies on it.
export function lyingOn(prs) {
  const byHead = new Map(prs.map((p) => [`${p.repo}:${p.head}`, p]));
  return new Map(prs.map((p) => [p, byHead.get(`${p.repo}:${p.base}`)]).filter(([p, under]) => under && under !== p));
}

// What one open pull request needs, in plain words, and what to offer about it.
function assess(p, { t, now, under, name, tested = false }) {
  const n = name(p);
  const below = under.get(p);
  const days = waitingDays(p, now);
  if (doNotMerge(p)) return { hint: t.hint.dnm };
  if (p.mergeState === "DIRTY") return { hint: t.hint.conflict(p.base), act: ["conflict", n] };
  if (p.waitsTests) return { hint: t.hint.waitTests };
  if (failedNow(p)) {
    const fc = p.failedChecks ?? [];
    if (fc.length && fc.every((c) => c.onBase === "failure")) return { hint: t.hint.failsOnBase(p.base) };
    return { hint: p.draft ? t.hint.draftFailed : t.hint.failed, act: ["fix", n] };
  }
  if (p.draft) {
    if (p.checks.running) return { hint: t.hint.draftRunning };
    if (p.threads.open) return { hint: t.hint.draftThreads, act: ["answer", n] };
    // A part stacked on an open one stays a draft until that one is merged and it targets the base branch.
    if (below?.state === "OPEN") return { hint: t.hint.draftStacked(name(below)) };
    // No check has started yet: nothing says it is green.
    if (!p.checks.total) return { hint: t.hint.draftNoChecks };
    return { hint: t.hint.draftReady, act: ["ready", n] };
  }
  if (p.threads.open || p.review === "CHANGES_REQUESTED") return { hint: t.hint.answer, act: ["answer", n] };
  if (p.review === "APPROVED") {
    if (below?.state === "OPEN") return { hint: t.hint.afterBelow(name(below)) };
    if (p.mergeState === "BEHIND") return { hint: t.hint.behind(p.base), act: ["update", n, p.base] };
    return { hint: tested ? t.hint.testedMergeable : t.hint.mergeable };
  }
  if (p.checks.running) return { hint: t.hint.reviewRunning };
  if (days >= NUDGE_DAYS) {
    const msg = t.message(short(cleanTitle(p.title), 80).replace(/`/g, "'"), p.url, days);
    return { hint: p.reviewedAt ? t.hint.sinceReview(days) : t.hint.noReview(days), offer: `${t.offer.nudge(n, days)}${copyable(msg)}` };
  }
  return { hint: t.hint.inReview(days) };
}

// `deploy` is deploy.mjs plan's answer for the task, when there is one. A story passes its subtasks as `tasks`
// ([{ key, title, status }], each PR carrying its subtask in `task`) and one plan per subtask in `deploys`.
export function statusText({ key, jira = null, prs = [], lang = "en", now = Date.now(), deploy = null, tasks = null, deploys = null, merges = [] }) {
  const t = TEXT[lang] ?? TEXT.en;
  // Jira's "[xAPI] " and "[vc-frontend] " tags say what the part names already say.
  // So is an "Orders: " every subtask starts with.
  if (Array.isArray(tasks)) {
    tasks = tasks.map((x) => ({ ...x, title: String(x.title ?? "").replace(/^(\[[^\]]*\]\s*)+/, "") }));
    const subs = tasks.slice(tasks[0]?.key === key ? 1 : 0);
    const lead = subs[0]?.title.match(/^[^:]{1,30}:\s+/)?.[0];
    if (lead && subs.length > 1 && subs.every((x) => x.title.startsWith(lead)))
      tasks = tasks.map((x) => (subs.includes(x) ? { ...x, title: capital(x.title.slice(lead.length)) } : x));
    tasks = tasks.map((x) => (x.about ? { ...x, title: String(x.about) } : x));
  }
  const story = Array.isArray(tasks) && tasks.length > 0;
  const group = (p) => (story ? p.task : key);
  const deployPrs = prs.filter((p) => p.repo === DEPLOY_REPO);
  const work = markWaitsForTests(prs.filter((p) => p.repo !== DEPLOY_REPO).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number));
  const live = work.filter((p) => p.state === "OPEN");
  const under = lyingOn(work);

  // Several pull requests in one repository (and one subtask) are numbered in the order they were opened.
  const nth = new Map();
  for (const p of work) {
    const same = work.filter((q) => q.repo === p.repo && group(q) === group(p) && q.state !== "CLOSED");
    if (same.length > 1 && same.includes(p)) nth.set(p, same.indexOf(p) + 1);
  }
  // Subtasks are numbered in Jira's order; the story's own pull requests, if any, sit under the story itself.
  const subtasks = story ? tasks.filter((x) => x.key !== key) : [];
  const numberOf = new Map(subtasks.map((x, i) => [x.key, i + 1]));
  const part = (p) => t.part(kind(p.repo), nth.get(p));
  const name = (p) => (!story ? part(p) : numberOf.has(p.task) ? t.inTask(part(p), numberOf.get(p.task)) : t.inStory(part(p)));
  // The team merges only once the whole task is tested; Jira says when it is.
  const tested = /^(tested|test passed|qa passed|ready (to|for) (merge|release))$/i.test(String(jira?.status ?? "").trim());
  const byUrl = (url) => work.find((p) => p.url === url);
  const allKeys = story ? [...new Set([key, ...tasks.map((x) => x.key)])] : [key];
  const assessed = new Map(live.map((p) => [p, { ...assess(p, { t, now, under, name, tested }), p }]));

  const counts = (p) => !doNotMerge(p);
  const broken = live.find((p) => counts(p) && (failedNow(p) || p.mergeState === "DIRTY"));
  const asked = live.find((p) => counts(p) && (p.threads.open || p.review === "CHANGES_REQUESTED"));
  const waiting = live.find((p) => counts(p) && prStatus(p) === "review");
  const approved = live.find((p) => prStatus(p) === "approved");
  const draft = live.find((p) => counts(p) && p.draft);
  let turn;
  if (!work.length) turn = story ? t.noneInStory : t.none;
  else if (broken) turn = t.author(failedNow(broken) ? t.fixChecks(broken.checks.failed, name(broken)) : t.fixConflict(name(broken)));
  else if (asked) turn = t.author(t.answer(asked.threads.open, name(asked)));
  else if (waiting) turn = t.reviewer(name(waiting), waitingDays(waiting, now));
  else if (approved) turn = t.team(name(approved));
  else if (draft) turn = t.author(t.draft(name(draft)));
  else if (live.length) turn = t.nothing;
  else if (work.some((p) => p.state === "MERGED")) turn = t.done;
  else turn = t.closed;

  // `about`: one plain sentence the agent wrote on what the task does; the Jira title only when there is none.
  const title = jira?.about || jira?.title || (work[0] ? capital(cleanTitle(work[0].title)) : "");
  const lines = [`**${link(md(key), jira?.url)}${title ? ` — ${md(title)}` : ""}**${jira?.status ? ` · Jira: ${md(jira.status)}` : ""}`, ""];

  // The summary up front: what is going on, in a line or a few, by what needs doing.
  const order = (p) => (story ? (numberOf.get(p.task) ?? 0) : 0);
  const list = (ps) => [...ps].sort((a, b) => order(a) - order(b)).map(name).join(", ");
  const onBase = (p) => (p.failedChecks ?? []).length > 0 && p.failedChecks.every((c) => c.onBase === "failure");
  const active = live.filter(counts);
  const failing = active.filter((p) => failedNow(p) && !onBase(p));
  const baseFails = active.filter((p) => failedNow(p) && onBase(p));
  const waitTests = active.filter((p) => p.waitsTests);
  const conflicts = active.filter((p) => p.mergeState === "DIRTY");
  const answers = active.filter((p) => p.threads.open || p.review === "CHANGES_REQUESTED");
  // What the summary promises is exactly what the agent does next: each open part's one move (assess).
  const moving = (what) => active.filter((p) => assessed.get(p)?.act?.[0] === what);
  const clean = (p) => !failedNow(p) && (p.waitsTests || !p.checks.running) && !p.threads.open && p.review !== "CHANGES_REQUESTED" && p.mergeState !== "DIRTY";
  const readyDrafts = moving("ready");
  const running = active.filter((p) => !failedNow(p) && !p.waitsTests && p.checks.running);
  const reviewing = active.filter((p) => prStatus(p) === "review" && clean(p));
  const approvedAll = live.filter((p) => prStatus(p) === "approved");
  // An open deployment is stale when a part it carries has a newer build than the one it puts on the environment.
  const planOf = (k) => (story ? deploys?.[k] : deploy);
  // What a deployment puts in a build's place: an environment runs one storefront and one build of each module. The
  // pinned build there is this build ("same"), an older build of the same pull request or of a part this one is
  // stacked on ("older"), or a part stacked on this one, which carries it ("covered"); anything else is someone
  // else's or unknown (null).
  const slot = (file) => (/^vc-theme/i.test(file) ? "theme" : String(file).split("_")[0]);
  const place = (e, b) => {
    if (!e.pins || !b.file) return null;
    const pinned = e.pins.find((f) => slot(f) === slot(b.file));
    if (!pinned) return null;
    if (pinned === b.file) return "same";
    const nx = prOfBuild(pinned);
    if (nx === null) return null;
    if (nx === prOfBuild(b.file)) return "older";
    // The same place means the same storefront or module, so the same repository as this build's pull request.
    const py = byUrl(b.pr);
    const px = py && work.find((p) => p.repo === py.repo && p.number === nx);
    if (!px) return null;
    // A part stacked on this one carries it; the one it is stacked on is older.
    const onTop = (a, b) => { const seen = new Set(); for (let x = under.get(a); x && !seen.has(x); x = under.get(x)) { if (x === b) return true; seen.add(x); } return false; };
    if (onTop(px, py)) return "covered";
    if (onTop(py, px)) return "older";
    if (group(px) === group(py)) return px.number < py.number ? "older" : "covered";
    return null;
  };
  const staleOf = (e, plan) => (plan?.builds ?? []).filter((b) => place(e, b) === "older");
  // A story goes on a test environment as one deployment under its own key; it carries a subtask when it holds one of
  // that subtask's builds in any form above (a deployment whose files are unknown counts as carrying it).
  const carries = (e, plan) => !e.pins || (plan?.builds ?? []).some((b) => place(e, b) !== null);
  // A merged deployment that holds every build of the plan, or a later subtask's that carries it: on the environment.
  const onEnvironment = (k, plan) => (plan?.builds ?? []).length > 0 && deploymentsOf(k, plan).some((e) => e.state === "MERGED" && e.pins && plan.builds.every((b) => ["same", "covered"].includes(place(e, b))));
  const deploymentsOf = (k, plan) => [...deployments(deployPrs, k), ...(story && k !== key ? deployments(deployPrs, key).filter((e) => carries(e, plan)) : [])];
  const pendingDeploys = [...(allKeys
    .flatMap((k) => deploymentsOf(k, planOf(k)).map((e) => ({ ...e, stale: staleOf(e, planOf(k)).length > 0 })))
    .filter((e) => e.state === "OPEN")
    .reduce((m, e) => m.set(e.url, { ...e, stale: e.stale || !!m.get(e.url)?.stale }), new Map())).values()];
  const longest = Math.max(0, ...reviewing.map((p) => waitingDays(p, now)));
  // A subtask not started yet: what it waits for (`needs`: the subtasks it builds on, `waits`: anything else the
  // ticket names, in plain words), or that it can start now on top of the code its subtasks already have.
  const notStarted = subtasks.filter((x) => !work.some((p) => p.task === x.key)).map((x) => {
    const needs = (x.needs ?? []).filter((k) => numberOf.has(k));
    const missing = needs.filter((k) => !work.some((p) => p.task === k && p.state !== "CLOSED"));
    const waits = [...missing.map((k) => t.subtaskRef(numberOf.get(k))), ...(x.waits ?? []).map(String)];
    const base = work.filter((p) => needs.includes(p.task) && p.state === "OPEN" && counts(p));
    const fe = base.filter((p) => kind(p.repo).side === "fe");
    const top = fe.filter((p) => !fe.some((q) => q.base === p.head)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const be = base.filter((p) => kind(p.repo).side === "be");
    return { x, n: numberOf.get(x.key), known: Array.isArray(x.needs) || Array.isArray(x.waits), needs, waits, top, be };
  });
  const startable = notStarted.filter((s) => s.known && !s.waits.length);
  const sum = [];
  for (const [what, say] of [["fix", t.sum.failing], ["conflict", t.sum.conflict], ["answer", t.sum.answer]]) if (moving(what).length) sum.push(say(list(moving(what))));
  if (readyDrafts.length) sum.push(t.sum.ready(list(readyDrafts)));
  if (baseFails.length) sum.push(t.sum.onBase(list(baseFails)));
  if (waitTests.length) sum.push(t.sum.waitTests(list(waitTests)));
  if (startable.length) sum.push(t.sum.canStart(startable.map((s) => s.n)));
  const fine = !sum.length;
  if (approvedAll.length && fine && approvedAll.length === active.length) sum.push(t.sum.allApproved);
  else if (approvedAll.length) sum.push(t.sum.approved(list(approvedAll)));
  if (reviewing.length) sum.push(fine && !approvedAll.length ? t.sum.allWaiting(longest) : t.sum.waiting(list(reviewing), longest));
  if (running.length) sum.push(t.sum.running(list(running)));
  for (const e of pendingDeploys) sum.push(e.stale ? t.sum.deployStale(e.env) : t.sum.deployWaits(e.env));
  if (!live.length || !sum.length) sum.push(turn);
  // The same facts for the digest of several tasks: where the task stands, with no move offered or promised.
  const facts = [];
  if (story) {
    const live1 = (x) => work.filter((p) => p.task === x.key && p.state !== "CLOSED");
    const started = subtasks.filter((x) => live1(x).length).length;
    const done = subtasks.filter((x) => live1(x).length && live1(x).every((p) => p.state === "MERGED")).length;
    facts.push(t.fact.subtasks(started - done, done, subtasks.length - started));
  }
  if (failing.length) facts.push(t.fact.failing(list(failing)));
  if (conflicts.length) facts.push(t.fact.conflict(list(conflicts)));
  if (answers.length) facts.push(t.fact.answer(list(answers)));
  if (readyDrafts.length) facts.push(t.fact.ready(list(readyDrafts)));
  if (baseFails.length) facts.push(t.sum.onBase(list(baseFails)));
  if (waitTests.length) facts.push(t.sum.waitTests(list(waitTests)));
  if (startable.length) facts.push(t.sum.canStart(startable.map((s) => s.n)));
  if (story) for (const x of notStarted.filter((q) => q.known && q.waits.length)) facts.push(t.fact.waits(x.n, x.waits));
  if (approvedAll.length) facts.push(tested ? t.fact.tested(list(approvedAll)) : t.fact.approved(list(approvedAll)));
  if (reviewing.length) facts.push(t.fact.review(list(reviewing), longest));
  if (running.length) facts.push(t.sum.running(list(running)));
  for (const e of pendingDeploys) facts.push(e.stale ? t.fact.deployStale(e.env) : t.sum.deployWaits(e.env));
  const seenOn = [...new Map(allKeys.flatMap((k) => deployments(deployPrs, k)).filter((e) => e.state === "MERGED").map((e) => [e.env, e])).values()];
  if (seenOn.length) facts.push(`${t.envs} ${seenOn.map((e) => link(e.env, e.site ?? e.url)).join(", ")}`);
  if (!work.length) facts.push(t.fact.none);
  else if (!live.length) facts.push(work.some((p) => p.state === "MERGED") ? t.fact.merged : t.fact.closed);
  const lamp = !work.length ? "⚪" : !live.length ? "✅" : failing.length || conflicts.length ? "🔴" : answers.length || pendingDeploys.length || longest >= NUDGE_DAYS ? "🟡" : "🟢";
  lines.push(sum.length === 1 ? `${work.length && !live.length ? "✅" : "👉"} **${t.sum.title}** ${capital(sum[0])}` : `👉 **${t.sum.title}**\n${sum.map((x) => `- ${capital(x)}`).join("\n")}`);

  const parts = (ps, k) => {
    const open = ps.filter((p) => p.state === "OPEN");
    for (const p of open) {
      lines.push("");
      // Only what needs attention: passed checks and resolved comments say nothing.
      const facts = [];
      // Which checks failed says nothing to the operator: one link to the PR's checks, the agent reads the rest.
      if (failedNow(p)) facts.push(t.failed(`${p.url}/checks`));
      else if (p.checks.running) facts.push(t.checks({ ...p.checks, failed: 0 }));
      if (p.threads.open) facts.push(t.threads(p.threads.total, p.threads.open));
      if (under.get(p)) facts.push(t.liesOn(link(part(under.get(p)), under.get(p).url)));
      for (const env of p.deployedOn) facts.push(t.onEnv(env));
      // `jira.parts[url]`: one plain line the agent wrote on what this part does; the PR title only without it.
      const about = jira?.parts?.[p.url];
      lines.push(`${signal(p, now)} **${capital(part(p))} — ${t.status[prStatus(p)]}** · [${repoName(p)} #${p.number}](${p.url}) ${about ? `— ${md(about)}` : `«${md(short(cleanTitle(p.title)))}»`}`);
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
    // Only where the task can be looked at: a deployment waiting for its merge is in the summary and the next step.
    const envs = deployments(deployPrs, k).filter((e) => e.state === "MERGED");
    if (envs.length) lines.push("", `🚀 ${t.envs} ${envs.map((e) => link(e.env, e.site ?? e.url)).join(", ")}`);
  };

  if (!story) parts(work, key);
  else {
    // A story: one line per subtask, in Jira's order: its parts, each a link with a word on where it is. What to do
    // about them is in the summary and the next step; the details are one click away.
    const state = (p) => {
      if (p.state === "MERGED") return t.short.merged;
      if (doNotMerge(p)) return t.short.dnm;
      if (failedNow(p)) return onBase(p) ? t.short.failsOnBase : t.short.failed;
      if (p.mergeState === "DIRTY") return t.short.conflict;
      if (p.threads.open || p.review === "CHANGES_REQUESTED") return t.short.comments;
      if (p.draft) return assessed.get(p)?.act?.[0] === "ready" ? t.short.draftReady : t.short.draft;
      if (p.checks.running && !p.waitsTests) return t.short.running;
      return t.status[prStatus(p)];
    };
    const lamp = (p) => (p.state === "MERGED" ? "✅" : signal(p, now));
    const row = (ps) => ps.map((p) => `${lamp(p)} ${link(capital(part(p)), p.url)} ${state(p)}`).join(", ");
    const rows = [];
    const own = work.filter((p) => p.task === key && p.state !== "CLOSED");
    if (own.length) rows.push(`- ${t.storyHead}: ${row(own)}`);
    for (const x of subtasks) {
      const ps = work.filter((p) => p.task === x.key && p.state !== "CLOSED");
      const s0 = notStarted.find((q) => q.x === x);
      const what = ps.length ? row(ps) : !s0?.known ? t.notStarted.plain : s0.waits.length ? `${t.notStarted.plain}, ${t.notStarted.waits(s0.waits)}` : `${t.notStarted.plain}, ${t.notStarted.ready(s0.needs.map((k) => numberOf.get(k)))}`;
      rows.push(`${numberOf.get(x.key)}. ${md(short(x.title || x.key, 80))} (${link(md(x.key), x.url)}) — ${what}`);
    }
    lines.push("", t.structure(subtasks.length), "", rows.join("\n"));
    const envs = allKeys.flatMap((k) => deployments(deployPrs, k)).filter((e) => e.state === "MERGED");
    if (envs.length) lines.push("", `🚀 ${t.envs} ${[...new Map(envs.map((e) => [e.env, e])).values()].map((e) => link(e.env, e.site ?? e.url)).join(", ")}`);
  }

  // The same move for several parts is one suggestion naming them all.
  const acts = new Map();
  for (const a of assessed.values()) {
    if (!a.act) continue;
    const [what, n, extra] = a.act;
    const id = `${what}:${extra ?? ""}`;
    acts.set(id, { what, extra, ps: [...(acts.get(id)?.ps ?? []), a.p] });
  }
  // Moves on the task's own pull requests that change nothing anyone else owns are done without asking, and said in
  // one line each; the operator is asked only for what is theirs (an environment, a message, starting more work).
  const doing = [];
  const offers = [];
  let byAgent = 0;
  for (const x of acts.values()) doing.push({ what: x.what, prs: x.ps.map((p) => p.url), extra: x.extra ?? null, text: t.doing[x.what](list(x.ps), x.extra) });
  offers.push(...[...assessed.values()].map((a) => a.offer).filter(Boolean));
  // Who moves next: what the agent can do on a yes, a message only the operator can send, or nothing but waiting.
  let toSend = offers.length - byAgent;
  const staleWait = [];
  const toDeploy = [];
  const byDeployment = new Map();
  const label = (url) => (byUrl(url) ? name(byUrl(url)) : url);
  const plans = story ? Object.entries(deploys ?? {}) : [[key, deploy]];
  for (const [k, plan] of plans) {
    if (!plan) continue;
    for (const f of plan.frontendTypes ?? []) {
      offers.push(t.offer.types[f.state](label(f.fe), label(f.pr)));
      byAgent++;
    }
    // A deployment already waiting for its merge is the one to push, not a new one: the subtask's own, or the story's
    // one deployment when it carries this subtask's modules.
    const pending = deploymentsOf(k, plan).filter((e) => e.state === "OPEN");
    // Before asking for its merge: does it still carry the parts' newest builds? A push since makes it stale.
    for (const e of pending) {
      const d = byDeployment.get(e.url) ?? { e, stale: [], parts: [], waits: false };
      const stale = staleOf(e, plan);
      d.stale.push(...stale.map((b) => b.pr));
      // What the new deployment carries: every build it holds now or holds older (not the ones a stacked part carries).
      d.parts.push(...(plan.builds ?? []).filter((b) => ["same", "older"].includes(place(e, b))).map((b) => b.pr));
      d.waits ||= stale.length > 0 && !plan.ready;
      byDeployment.set(e.url, d);
    }
    if (pending.length) continue;
    if (plan.ready && !onEnvironment(k, plan)) toDeploy.push(plan);
  }
  // One line per open deployment: wait for the new builds, replace it, or ask for its merge.
  // An open deployment no plan speaks for (its parts merged or closed since) still waits for its merge.
  for (const e of pendingDeploys) if (!byDeployment.has(e.url)) byDeployment.set(e.url, { e, stale: [], parts: [], waits: false });
  for (const { e, stale, parts, waits } of byDeployment.values()) {
    if (waits) staleWait.push(e.env);
    else if (stale.length) doing.push({ what: "deployStale", prs: stale, parts: [...new Set(parts)], key: e.key, extra: e.env, deployment: e.url, text: t.doing.deployStale(e.env, stale.map(label).join(", ")) });
    else if (merges.includes(e.env)) offers.push(t.offer.deployMergeSelf(e.env, link(t.deployLink, e.url)));
    else {
      offers.push(`${t.offer.deployMerge(e.env, link(t.deployLink, e.url))}${copyable(t.deployMessage(e.env, e.url))}`);
      toSend++;
    }
  }
  // Putting several subtasks on a test environment is one move: one environment, one deployment. An environment runs
  // one build of each module, so subtasks that build the same module go in separate deployments.
  const groups = [];
  for (const plan of toDeploy) {
    const ids = (plan.builds ?? []).map((b) => b.id).filter(Boolean);
    const g = groups.find((x) => !ids.some((id) => x.ids.has(id)));
    if (g) {
      g.plans.push(plan);
      ids.forEach((id) => g.ids.add(id));
    } else groups.push({ plans: [plan], ids: new Set(ids) });
  }
  for (const g of groups) {
    // An environment runs one storefront: the last subtask's, which is built on top of the ones before it.
    const all = g.plans.flatMap((plan) => plan.builds);
    const theme = all.filter((b) => b.kind === "theme").at(-1);
    const builds = [...new Set(all.filter((b) => b.kind !== "theme" || b === theme).map((b) => b.pr))];
    offers.push(t.offer.deploy(builds.map(label).join(", "), g.plans.find((plan) => plan.suggested)?.suggested) + (groups.length > 1 ? ` ${t.offer.deployApart}` : ""));
    byAgent++;
  }
  const modules = live.filter((p) => /\/vc-module-/.test(p.repo) && prStatus(p) === "approved");
  if (tested && modules.length) {
    offers.push(t.offer.afterTest(list(modules)));
    byAgent++;
  }
  for (const s of startable) {
    // A BE part whose build is on an environment already needs no new deployment for the subtask to start.
    const be = s.be.filter((p) => !onEnvironment(p.task, { builds: (planOf(p.task)?.builds ?? []).filter((b) => b.pr === p.url) }));
    offers.push(t.offer.start(s.n, md(short(s.x.title || s.x.key, 80)), s.top && name(s.top), be.length && list(be), be.some(failedNow)));
    byAgent++;
  }
  let next = null;
  if (byAgent) next = t.next.agent;
  else if (toSend) next = t.next.send;
  else if (staleWait.length) next = t.next.staleBuild([...new Set(staleWait)].join(", "));
  else if (reviewing.length) next = t.next.waitReview(Math.max(1, NUDGE_DAYS - longest));
  else if (running.length) next = t.next.waitChecks;
  else if (approvedAll.length && approvedAll.length === active.length) next = t.next.test;
  else if (baseFails.length) next = t.next.waitBase;
  // Every open task ends with a next step, also in a state none of the cases above foresaw.
  if (!next && live.length) next = t.next.fallback;
  // One closing block: what the agent is doing already, then who moves now and the moves themselves.
  const doingList = doing.map((d, i) => `- ${i === doing.length - 1 ? d.text.replace(/;$/, ".") : d.text}`).join("\n");
  const asks = offers.map((o, i) => `${i + 1}. ${o}`).join("\n\n");
  const who = byAgent ? t.next.agent : t.next.send;
  if (doing.length && offers.length) lines.push("", `➡️ **${t.next.title}**`, "", t.next.doing, doingList, "", `${t.next.yours} ${who}`, "", asks);
  else if (doing.length) lines.push("", `➡️ **${t.next.title}**`, "", t.next.doingOnly, doingList);
  else if (offers.length) lines.push("", `➡️ **${t.next.title}** ${who}`, "", asks);
  else if (next) lines.push("", `➡️ **${t.next.title}** ${next}`);

  return { text: lines.join("\n"), turn, offers: offers.length, doing, digest: { key, title, url: jira?.url ?? null, status: jira?.status ?? null, lamp, facts: facts.map(capital) } };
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
    inTask: (p, n) => `${p} in subtask ${n}`,
    inStory: (p) => `${p} of the story itself`,
    structure: (all) => `**Subtasks:** the task is split into ${all} pieces in Jira, each done on its own.`,
    short: { merged: "merged", dnm: "a build for checking", failsOnBase: "fails on the main branch too", failed: "checks failed", conflict: "conflict", comments: "has comments", draftReady: "draft, ready for review", draft: "draft", running: "checks running" },
    subtaskRef: (n) => `subtask ${n}`,
    notStarted: {
      plain: "not started",
      waits: (what) => `waits for ${and(what, "and")}`,
      ready: (ns) => (ns.length ? `can start: ${ns.length > 1 ? "subtasks" : "subtask"} ${and(ns.map(String), "and")} it builds on already have code` : "can start"),
    },
    storyHead: "The story itself",
    next: {
      title: "What next:",
      agent: "decisions, I'll ask one at a time:",
      send: "send the team this message (I can't send messages):",
      waitReview: (d) => `nothing to do: we wait for the review. If nobody looks within ${s(d, "day")}, the task status will offer a message for the team.`,
      waitChecks: "nothing to do: the checks are still running; I'll write when they end.",
      test: "everything is approved: I can test the whole task: say “run the testing”.",
      waitBase: "nothing to do here: the failing check is being fixed in the main branch.",
      staleBuild: (env) => `nothing to do yet: the new build is still being made; then I'll update the deployment to ${env}.`,
      fallback: "nothing for you to do right now; ask me again later.",
      doing: "I'm doing these myself:",
      doingOnly: "I'm doing these myself, nothing needed from you:",
      yours: "From you:",
    },
    digest: {
      title: "Your tasks:",
      count: (n) => `${s(n, "task")} in progress.`,
      empty: "No tasks of yours in progress.",
      unread: "could not read its pull requests just now; ask me again in a minute",
    },
    fact: {
      subtasks: (active, done, idle) => `subtasks: ${[active && `in progress ${active}`, done && `merged ${done}`, idle && `not started ${idle}`].filter(Boolean).join(", ")}`,
      waits: (n, what) => `subtask ${n} waits for ${and(what, "and")}`,
      failing: (ps) => `checks fail in ${ps}`,
      conflict: (ps) => `a conflict with the base branch in ${ps}`,
      answer: (ps) => `the reviewer left comments in ${ps}`,
      ready: (ps) => `${ps}: still a draft, but ready for review`,
      tested: (ps) => `tested, waits for the team to merge: ${ps}`,
      approved: (ps) => `approved: ${ps}`,
      review: (ps, d) => `in review ${d ? `for ${s(d, "day")}` : "since today"}: ${ps}`,
      deployStale: (env) => `a deployment to ${env} waits for a merge, but carries an older build`,
      none: "no pull requests yet",
      merged: "all merged",
      closed: "pull requests closed",
    },
    sum: {
      title: "In short:",
      failing: (ps) => `checks fail in ${ps}: I'm finding out why and fixing it`,
      conflict: (ps) => `a conflict with the base branch in ${ps}: I'm resolving it`,
      answer: (ps) => `the reviewer left comments in ${ps}: I'm answering them`,
      ready: (ps) => `${ps} is ready: I'm sending it for review`,
      onBase: (ps) => `${ps}: the check fails on the base branch too, not this task's fault`,
      approved: (ps) => `${ps} approved: merged once the whole task is tested`,
      allApproved: "everything is approved: next, the whole task is tested on a test environment, then merged",
      allWaiting: (d) => `all fine, waiting for the review${d >= NUDGE_DAYS ? `: ${s(d, "day")} now, worth a reminder` : ""}`,
      waiting: (ps, d) => `${ps} waits for a review${d >= NUDGE_DAYS ? `, ${s(d, "day")} now` : ""}`,
      running: (ps) => `checks still running in ${ps}`,
      waitTests: (ps) => `the autotests of ${ps} fail, as they should until the task's new tests go in`,
      canStart: (ns) => `${ns.length > 1 ? "Subtasks" : "Subtask"} ${and(ns.map(String), "and")} can start: what ${ns.length > 1 ? "they build" : "it builds"} on is ready`,
      deployWaits: (env) => `the deployment to ${env} waits for a merge`,
      deployStale: (env) => `the deployment to ${env} carries an older build: I'll replace it with the new one`,
    },
    nothing: "Nothing to do now: the open pull requests are builds for checking, not for merging.",
    author: (x) => `On me now: ${x}.`,
    reviewer: (p, d) => `The reviewer's move: the ${p} waits for a review${d ? `, ${s(d, "day")} now` : ""}.`,
    team: (p) => `The ${p} is approved; it is merged once the whole task is tested.`,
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
    failed: (url) => `${link("checks", url)} failed`,
    liesOn: (p) => `stacked on the ${p}`,
    onEnv: (e) => `running on ${e}`,
    hint: {
      dnm: "a build for checking, it will not be merged",
      conflict: (b) => `conflicts with ${b}: it cannot be merged until the conflict is resolved`,
      failed: "checks failed: the reviewer will not look until they pass",
      failsOnBase: (b) => `the same check fails on ${b} too: not this task's fault, nothing to fix here`,
      waitTests: "the autotests wait for the task's new tests: they go in with the task, then the checks pass",
      draftFailed: "a draft, and its checks failed: fix them first",
      draftRunning: "a draft, its checks are still running",
      draftNoChecks: "a draft, its checks have not started yet",
      draftThreads: "a draft with open comments",
      draftReady: "a draft, but it looks ready: checks passed, no open comments, it can go to review",
      draftStacked: (p) => `a draft until the ${p} is merged; then it goes to review`,
      answer: "the reviewer waits for answers to the comments",
      afterBelow: (p) => `approved; it is merged after the ${p}`,
      behind: (b) => `approved; ${b} has moved on, update it before merging`,
      mergeable: "merged once the whole task is tested",
      testedMergeable: "the task is tested: it can be merged (the team merges)",
      reviewRunning: "in review, checks are still running",
      noReview: (d) => `waits for a review ${s(d, "day")}, nobody has started it`,
      sinceReview: (d) => `${s(d, "day")} since the last review, the next one has not come`,
      inReview: (d) => (d ? "in review since yesterday" : "sent for review today"),
    },
    offer: {
      nudge: (p, d) => `Ask the developers to review the ${p} (${s(d, "day")} waiting). A message for their chat:`,
      start: (n, title, fe, be, broken) =>
        `Start subtask ${n} «${title}»${fe || be ? ":" : "."}${fe ? ` I'll build it on top of ${fe}` : ""}${be ? `${fe ? " and" : ""} put ${be} on a test environment${broken ? " once its build is fixed" : ""}, so the new storefront works with its data` : ""}${fe || be ? "." : ""}`,
      afterTest: (ps) => `The task is tested: the team merges and releases ${ps}. When the release is out, tell me: I'll put it on the environment and update the storefront to it (its module list and types).`,
      types: {
        notYet: (fe, be) => `Bring the ${fe} up to the ${be}'s changes: the storefront doesn't know them yet. I'll put the ${be} on a test environment and update the storefront from it.`,
        stale: (fe, be) => `The ${be} changed after the ${fe} was updated for it: I'll update the storefront again.`,
      },
      deployMerge: (env, l) => `Merge the update of ${env}, so that the task gets there: ${l}. If GitHub does not let you, send this to the developers:`,
      deployMergeSelf: (env, l) => `Merge the update of ${env}, so that the task gets there: ${l}.`,
      deployApart: "It builds a module another subtask builds too, and an environment runs one of them: a separate deployment.",
      deploy: (parts, last) => `Put it on a test environment: ${parts}. The builds are ready and their checks passed.${last ? ` Last time it was ${last}; you choose.` : " You choose which one."}`,
    },
    doing: {
      fix: (p) => `fixing the failed checks in the ${p};`,
      conflict: (p) => `resolving the conflict in the ${p};`,
      answer: (p) => `answering the comments in the ${p}, then asking the reviewers to look again;`,
      ready: (p) => `sending the ${p} for review;`,
      update: (p, b) => `updating the ${p} from ${b};`,
      deployStale: (env, ps) => `updating the deployment to ${env}: it carries an older build of ${ps}; once the new one is open, I'll ask you to merge it;`,
    },
    message: (title, url, d) => `Hi! Could someone review "${title}"? It has been waiting ${s(d, "day")}.\n${url}\nThanks!`,
    deployLink: "the deployment",
    deployMessage: (env, url) => `Hi! Could you merge the deployment to ${env}? I want to check the task there.\n${url}\nThanks!`,
    mergedList: "Already merged:",
    envs: "See it on:",
  },
  ru: {
    part: ({ side, label }, n) =>
      side === "fe" ? `FE часть${num(n)}` : side === "be" ? `BE часть${num(n)} (${label})` : side === "tests" ? `тесты${num(n)}` : `часть${num(n)} (${label})`,
    none: "По задаче пока нет ни одного PR.",
    noneInStory: "Ни в одной подзадаче пока нет PR.",
    inTask: (p, n) => `${p} в подзадаче ${n}`,
    inStory: (p) => `${p} самой истории`,
    structure: (all) => `**Подзадачи:** задачу в Jira разбили на ${all} ${plural(all, "кусок", "куска", "кусков")}, каждый делается отдельно.`,
    short: { merged: "влито", dnm: "сборка для проверки", failsOnBase: "падает и на основной ветке", failed: "упали проверки", conflict: "конфликт", comments: "есть замечания", draftReady: "черновик, готов к ревью", draft: "черновик", running: "проверки идут" },
    subtaskRef: (n) => `подзадачу ${n}`,
    notStarted: {
      plain: "не начата",
      waits: (what) => `ждёт ${and(what, "и")}`,
      ready: (ns) => (ns.length ? `можно начинать: код ${ns.length > 1 ? "подзадач" : "подзадачи"} ${and(ns.map(String), "и")}, на который она опирается, уже есть` : "можно начинать"),
    },
    storyHead: "Сама история",
    next: {
      title: "Что дальше:",
      agent: "решения, спрошу по одному:",
      send: "отправь команде сообщение (сам я писать не могу):",
      waitReview: (d) => `делать ничего не нужно, ждём ревью. Если за ${ruDays(d)} никто не посмотрит, статус задачи предложит сообщение команде.`,
      waitChecks: "делать ничего не нужно: проверки ещё идут, напишу, когда закончатся.",
      test: "всё одобрено, могу протестировать задачу целиком: скажи «запускай тестирование».",
      waitBase: "здесь делать нечего: падающую проверку чинят в основной ветке.",
      staleBuild: (env) => `пока ничего не нужно: новая сборка ещё собирается, потом обновлю выкатку на ${env}.`,
      fallback: "сейчас от тебя ничего не нужно; спроси меня чуть позже.",
      doing: "Делаю сам:",
      doingOnly: "Делаю сам, от тебя ничего не нужно:",
      yours: "От тебя:",
    },
    digest: {
      title: "Твои задачи:",
      count: (n) => `${n} в работе.`,
      empty: "Задач в работе у тебя нет.",
      unread: "не получилось прочитать её PR — спроси меня ещё раз через минуту",
    },
    fact: {
      subtasks: (active, done, idle) => `подзадачи: ${[active && `в работе ${active}`, done && `влито ${done}`, idle && `не начато ${idle}`].filter(Boolean).join(", ")}`,
      waits: (n, what) => `подзадача ${n} ждёт ${and(what, "и")}`,
      failing: (ps) => `падают проверки — ${ps}`,
      conflict: (ps) => `конфликт с основной веткой — ${ps}`,
      answer: (ps) => `ревьюер оставил замечания — ${ps}`,
      ready: (ps) => `ещё черновик, но готово к ревью — ${ps}`,
      tested: (ps) => `проверено, ждёт, когда команда вольёт — ${ps}`,
      approved: (ps) => `одобрено — ${ps}`,
      review: (ps, d) => `на ревью ${d ? ruDays(d) : "с сегодня"} — ${ps}`,
      deployStale: (env) => `выкатка на ${env} ждёт мержа, но в ней уже старая сборка`,
      none: "PR пока нет",
      merged: "всё влито",
      closed: "PR закрыты",
    },
    sum: {
      title: "Коротко:",
      failing: (ps) => `падают проверки — ${ps}: выясняю, в чём дело, и чиню`,
      conflict: (ps) => `конфликт с основной веткой — ${ps}: разрешаю сам`,
      answer: (ps) => `ревьюер оставил замечания — ${ps}: отвечаю на них`,
      ready: (ps) => `готово к ревью — ${ps}: отправляю`,
      onBase: (ps) => `${ps}: проверка падает и в основной ветке, дело не в задаче`,
      approved: (ps) => `одобрено — ${ps}: вольют, когда задачу проверят целиком`,
      allApproved: "всё одобрено: дальше задачу проверяют целиком на тестовой среде, потом вливают",
      allWaiting: (d) => `всё в порядке, ждём ревью${d >= NUDGE_DAYS ? ` — уже ${ruDays(d)}, стоит напомнить команде` : ""}`,
      waiting: (ps, d) => `ждёт ревью${d >= NUDGE_DAYS ? ` уже ${ruDays(d)}` : ""} — ${ps}`,
      running: (ps) => `проверки ещё идут — ${ps}`,
      waitTests: (ps) => `автотесты падают — ${ps}: так и должно быть, пока не вольют новые тесты задачи`,
      canStart: (ns) => `Можно начинать ${ns.length > 1 ? "подзадачи" : "подзадачу"} ${and(ns.map(String), "и")}: то, на что ${ns.length > 1 ? "они опираются" : "она опирается"}, уже готово`,
      deployWaits: (env) => `выкатка на ${env} ждёт мержа`,
      deployStale: (env) => `в выкатке на ${env} старая сборка: заменю её на новую`,
    },
    nothing: "Сейчас делать нечего: открытые PR — сборки для проверки, их не вливают.",
    author: (x) => `Сейчас за мной: ${x}.`,
    reviewer: (p, d) => `Ход ревьюера: ${p} ждёт ревью${d ? ` уже ${ruDays(d)}` : ""}.`,
    team: (p) => `${capital(p)}: одобрено, вольют после проверки всей задачи.`,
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
    failed: (url) => `упали ${link("проверки", url)}`,
    liesOn: (p) => `стоит на: ${p}`,
    onEnv: (e) => `работает на ${e}`,
    hint: {
      dnm: "сборка для проверки, вливать её не будут",
      conflict: (b) => `конфликт с ${b}: пока его не разрешить, влить нельзя`,
      failed: "упали проверки: пока не пройдут, ревьюер смотреть не станет",
      failsOnBase: (b) => `та же проверка падает и на ${b}: дело не в этой задаче, чинить здесь нечего`,
      waitTests: "автотесты ждут новых тестов задачи: их вольют вместе с задачей, тогда проверки пройдут",
      draftFailed: "черновик, и проверки упали: сначала починить их",
      draftRunning: "черновик, проверки ещё идут",
      draftNoChecks: "черновик, проверки ещё не запускались",
      draftThreads: "черновик с открытыми замечаниями",
      draftReady: "черновик, но выглядит готовым: проверки прошли, открытых замечаний нет — можно отдавать на ревью",
      draftStacked: (p) => `черновик, пока не вольют: ${p}; потом уйдёт на ревью`,
      answer: "ревьюер ждёт ответа на замечания",
      afterBelow: (p) => `одобрено; вольётся после: ${p}`,
      behind: (b) => `одобрено; ${b} ушёл вперёд, перед вливанием подтянуть его`,
      mergeable: "вольют, когда задачу проверят целиком",
      testedMergeable: "задача проверена — можно вливать (вливает команда)",
      reviewRunning: "на ревью, проверки ещё идут",
      noReview: (d) => `ждёт ревью уже ${ruDays(d)}, никто пока не начал`,
      sinceReview: (d) => `после последнего ревью прошло ${ruDays(d)}, следующего пока нет`,
      inReview: (d) => (d ? "на ревью со вчера" : "отдано на ревью сегодня"),
    },
    offer: {
      nudge: (p, d) => `Попросить разработчиков посмотреть: ${p} (ждёт ${ruDays(d)}). Сообщение для их чата:`,
      start: (n, title, fe, be, broken) =>
        `Начать подзадачу ${n} «${title}»${fe || be ? ":" : "."}${fe ? ` построю её поверх: ${fe}` : ""}${be ? `${fe ? "; " : " "}${be} выкачу на тестовую среду${broken ? ", как только починю её сборку" : ""}, чтобы новый фронт сразу работал с её данными` : ""}${fe || be ? "." : ""}`,
      afterTest: (ps) => `Задача проверена: команда вливает и выпускает ${ps}. Когда выйдет релиз, скажи мне — поставлю его на среду и обновлю под него фронт (список модулей и типы).`,
      types: {
        notYet: (fe, be) => `Подтянуть ${fe} к изменениям ${be.replace(/^BE часть/, "BE части")}: фронт о них ещё не знает. Выкачу ${be} на тестовую среду и обновлю по ней фронт.`,
        stale: (fe, be) => `${capital(be)} поменялась после того, как под неё обновили фронт: обновлю ${fe} ещё раз.`,
      },
      deployMerge: (env, l) => `Влей обновление ${env}, чтобы задача попала на среду: ${l}. Если GitHub не даёт, отправь разработчикам:`,
      deployMergeSelf: (env, l) => `Влей обновление ${env}, чтобы задача попала на среду: ${l}.`,
      deployApart: "Тот же модуль меняет и другая подзадача, а на среде может работать только одна его сборка, поэтому это отдельная выкатка.",
      deploy: (parts, last) => `Выкатить на тестовую среду: ${parts}. Сборки готовы, проверки прошли.${last ? ` В прошлый раз была ${last}, среду выбираешь ты.` : " Среду выбираешь ты."}`,
    },
    doing: {
      fix: (p) => `чиню упавшие проверки: ${p};`,
      conflict: (p) => `разрешаю конфликт: ${p};`,
      answer: (p) => `отвечаю на замечания и прошу ревьюеров посмотреть ещё раз: ${p};`,
      ready: (p) => `перевожу из черновика в ревью: ${p};`,
      update: (p, b) => `подтягиваю ${b}: ${p};`,
      deployStale: (env, ps) => `обновляю выкатку на ${env}: в ней старая сборка — ${ps}; когда откроется новая, попрошу её влить;`,
    },
    message: (title, url, d) => `Привет! Посмотрите, пожалуйста, «${title}» — ждёт ревью уже ${ruDays(d)}.\n${url}\nСпасибо!`,
    deployLink: "выкатка",
    deployMessage: (env, url) => `Привет! Влейте, пожалуйста, выкатку на ${env} — хочу проверить задачу на среде.\n${url}\nСпасибо!`,
    mergedList: "Уже влиты:",
    envs: "Посмотреть можно на:",
  },
};

// Several tasks in one view (a task that could not be read stays in it, with `error`): per task a lamp, its full name as a link, its Jira status, and a few lines on where it
// stands. Only facts: what to do about a task is in its own status (skills/task/digest.md).
export function digestText({ items = [], lang = "en" }) {
  const t = TEXT[lang] ?? TEXT.en;
  if (!items.length) return { text: t.digest.empty };
  const lines = [`**${t.digest.title}** ${t.digest.count(items.length)}`];
  items.forEach((d, i) => {
    lines.push("", `${i + 1}. ${d.error ? "❔" : d.lamp} ${link(md(d.title || d.key), d.url)} (${md(d.key)})${d.status ? ` · Jira: ${md(d.status)}` : ""}`);
    for (const f of d.error ? [capital(t.digest.unread)] : d.facts) lines.push(`   - ${f}`);
  });
  return { text: lines.join("\n") };
}
