// Pure parts of the factory metrics (bin/metrics.mjs): per pull request, then for all of them.
import { isBot } from "./review.mjs";

// What the metrics and the task report read about a pull request.
export const PR_QUERY = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
  url number title state isDraft createdAt mergedAt closedAt baseRefOid headRefOid author{login} repository{nameWithOwner}
  reviews(first:100){nodes{state submittedAt commit{oid} author{login __typename}}}
  reviewThreads(first:100){nodes{path comments(first:1){nodes{author{login __typename}}}}}
  timelineItems(itemTypes:[READY_FOR_REVIEW_EVENT],first:5){nodes{... on ReadyForReviewEvent{createdAt}}}
  commits(last:100){nodes{commit{oid author{user{login}} statusCheckRollup{state contexts(first:60){nodes{
    ... on CheckRun{name conclusion} ... on StatusContext{context state}}}}}}}}}}`;

const HOUR = 3600e3;
const hours = (a, b) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / HOUR) : null);
export const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
// A cancelled run is not a failure, but GitHub gives its commit the state FAILURE all the same.
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"]);

// One pull request (the graphql node bin/metrics.mjs reads) as the numbers the factory is judged by.
export function prMetrics(pr, { ticketCreated = null, now = Date.now() } = {}) {
  const author = pr.author?.login ?? null;
  const reviews = (pr.reviews?.nodes ?? []).filter((r) => !isBot(r.author) && r.author?.login !== author && r.submittedAt);
  const readyAt = (pr.timelineItems?.nodes ?? []).map((n) => n.createdAt).filter(Boolean).sort()[0] ?? (pr.isDraft ? null : pr.createdAt);
  const firstReview = reviews.map((r) => r.submittedAt).sort()[0] ?? null;
  const failedNames = new Set();
  let failedCommits = 0;
  for (const c of pr.commits?.nodes ?? []) {
    const roll = c.commit?.statusCheckRollup;
    if (!roll || !FAILED.has(roll.state)) continue;
    const checks = roll.contexts?.nodes ?? [];
    const failed = checks.filter((x) => FAILED.has(x.conclusion ?? x.state));
    if (!failed.length && checks.some((x) => x.conclusion === "CANCELLED")) continue;
    failedCommits++;
    for (const x of failed) failedNames.add(x.name ?? x.context);
  }
  return {
    url: pr.url,
    repo: pr.repository?.nameWithOwner ?? null,
    state: pr.state,
    hoursTicketToPr: hours(ticketCreated, pr.createdAt),
    hoursToFirstReview: hours(readyAt, firstReview),
    // Still waiting for its first review: how long so far (an open, ready pull request nobody has reviewed yet).
    hoursWaitingForReview: !firstReview && readyAt && pr.state === "OPEN" && !pr.isDraft ? hours(readyAt, new Date(now).toISOString()) : null,
    hoursToMerge: pr.mergedAt ? hours(pr.createdAt, pr.mergedAt) : null,
    // A round is a version of the code people reviewed: replies in a thread add reviews, not rounds.
    reviewRounds: new Set(reviews.map((r) => r.commit?.oid ?? r.submittedAt.slice(0, 10))).size,
    threads: (pr.reviewThreads?.nodes ?? []).filter((x) => { const a = x.comments?.nodes?.[0]?.author; return a && !isBot(a) && a.login !== author; }).length,
    failedCommits,
    failedChecks: [...failedNames].filter(Boolean),
  };
}

// All of them: counts, medians, the share that ever failed CI and the checks that failed most.
export function summarize(ms) {
  const byCheck = new Map();
  for (const m of ms) for (const n of m.failedChecks) byCheck.set(n, (byCheck.get(n) ?? 0) + 1);
  return {
    prs: ms.length,
    merged: ms.filter((m) => m.state === "MERGED").length,
    open: ms.filter((m) => m.state === "OPEN").length,
    closed: ms.filter((m) => m.state === "CLOSED").length,
    medianHoursTicketToPr: median(ms.map((m) => m.hoursTicketToPr)),
    medianHoursToFirstReview: median(ms.map((m) => m.hoursToFirstReview)),
    waitingForReview: ms.filter((m) => m.hoursWaitingForReview !== null).length,
    longestWaitHours: Math.max(0, ...ms.map((m) => m.hoursWaitingForReview ?? 0)),
    medianHoursToMerge: median(ms.map((m) => m.hoursToMerge)),
    medianReviewRounds: median(ms.map((m) => m.reviewRounds)),
    medianThreads: median(ms.map((m) => m.threads)),
    ciFailedShare: ms.length ? ms.filter((m) => m.failedCommits > 0).length / ms.length : null,
    topFailedChecks: [...byCheck].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, prs]) => ({ name, prs })),
  };
}

// Rework from the task reports (lib/report.mjs, reportNumbers), oldest task first: is less of the code redone over time?
export function reworkTrend(reports) {
  const known = reports.filter((r) => r.rework !== null && r.mergedAt).sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
  return { tasks: known.length, median: median(known.map((r) => r.rework)), last: known.slice(-8).map((r) => r.rework) };
}

const fmtH = (h, lang) => {
  if (h === null) return "—";
  if (h < 48) return lang === "ru" ? `${Math.round(h)} ч` : `${Math.round(h)} h`;
  return lang === "ru" ? `${Math.round(h / 24)} дн` : `${Math.round(h / 24)} d`;
};
const pct = (x) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const num = (x) => (x === null ? "—" : String(Math.round(x * 10) / 10));

// A few lines for the chat, in the reader's language.
export function metricsText(s, { since, lang = "en" }) {
  const ru = lang === "ru";
  const top = s.topFailedChecks.map((c) => `${c.name} (${c.prs})`).join(", ") || "—";
  return [
    ru ? `**Фабрика с ${since}:** ${s.prs} PR, влито ${s.merged}, открыто ${s.open}, закрыто без мержа ${s.closed}.` : `**The factory since ${since}:** ${s.prs} ${s.prs === 1 ? "PR" : "PRs"}, ${s.merged} merged, ${s.open} open, ${s.closed} closed unmerged.`,
    "",
    ru ? `- От тикета до PR: ${fmtH(s.medianHoursTicketToPr, lang)} (медиана)` : `- Ticket to PR: ${fmtH(s.medianHoursTicketToPr, lang)} (median)`,
    (ru ? `- До первого ревью: ${fmtH(s.medianHoursToFirstReview, lang)}` : `- To the first review: ${fmtH(s.medianHoursToFirstReview, lang)}`) +
      (s.waitingForReview ? (ru ? `; ещё ждут ревью: ${s.waitingForReview}, дольше всех ${fmtH(s.longestWaitHours, lang)}` : `; still waiting: ${s.waitingForReview}, the longest ${fmtH(s.longestWaitHours, lang)}`) : ""),
    ru ? `- От PR до мержа: ${fmtH(s.medianHoursToMerge, lang)}` : `- PR to merge: ${fmtH(s.medianHoursToMerge, lang)}`,
    ru ? `- Раундов ревью: ${num(s.medianReviewRounds)}, замечаний: ${num(s.medianThreads)} на PR` : `- Review rounds: ${num(s.medianReviewRounds)}, comments: ${num(s.medianThreads)} per PR`,
    ru ? `- Падал CI хотя бы раз: ${pct(s.ciFailedShare)} PR; чаще всего: ${top}` : `- CI failed at least once: ${pct(s.ciFailedShare)} of PRs; most often: ${top}`,
    ...(s.rework?.tasks ? [ru ? `- Переделано после первого ревью: ${num(s.rework.median)}% строк (медиана, отчётов: ${s.rework.tasks}); от старых задач к новым: ${s.rework.last.map((x) => `${x}%`).join(" → ")}` : `- Redone after the first review: ${num(s.rework.median)}% of the lines (median, reports: ${s.rework.tasks}); oldest to newest: ${s.rework.last.map((x) => `${x}%`).join(" → ")}`] : []),
  ].join("\n");
}
