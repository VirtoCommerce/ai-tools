import { test } from "node:test";
import assert from "node:assert/strict";
import { median, metricsText, prMetrics, reworkTrend, summarize } from "./metrics.mjs";

const node = (over = {}) => ({
  url: "u",
  state: "MERGED",
  isDraft: false,
  author: { login: "op" },
  repository: { nameWithOwner: "VirtoCommerce/vc-frontend" },
  createdAt: "2026-12-01T10:00:00Z",
  mergedAt: "2026-12-03T10:00:00Z",
  reviews: { nodes: [
    { state: "COMMENTED", submittedAt: "2026-12-01T16:00:00Z", commit: { oid: "a" }, author: { login: "dev" } },
    { state: "COMMENTED", submittedAt: "2026-12-01T11:00:00Z", author: { login: "copilot-pull-request-reviewer" } },
    { state: "CHANGES_REQUESTED", submittedAt: "2026-12-02T10:00:00Z", commit: { oid: "a" }, author: { login: "dev" } },
    { state: "APPROVED", submittedAt: "2026-12-03T09:00:00Z", commit: { oid: "b" }, author: { login: "dev" } },
  ] },
  reviewThreads: { nodes: [
    { comments: { nodes: [{ author: { login: "dev" } }] } },
    { comments: { nodes: [{ author: { login: "copilot-pull-request-reviewer" } }] } },
  ] },
  timelineItems: { nodes: [] },
  commits: { nodes: [
    { commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes: [{ name: "build", conclusion: "FAILURE" }, { name: "lint", conclusion: "SUCCESS" }] } } } },
    { commit: { statusCheckRollup: { state: "SUCCESS", contexts: { nodes: [] } } } },
  ] },
  ...over,
});

test("a pull request's numbers: review wait from ready, human rounds, failed CI", () => {
  const m = prMetrics(node(), { ticketCreated: "2026-11-30T10:00:00Z" });
  assert.equal(m.hoursTicketToPr, 24);
  assert.equal(m.hoursToFirstReview, 6, "bots do not count as the first review");
  assert.equal(m.hoursToMerge, 48);
  assert.equal(m.reviewRounds, 2, "two versions of the code were reviewed");
  assert.equal(m.threads, 1, "a bot's thread is not a remark");
  assert.equal(m.failedCommits, 1);
  assert.deepEqual(m.failedChecks, ["build"]);
  const draft = prMetrics(node({ isDraft: false, timelineItems: { nodes: [{ createdAt: "2026-12-01T15:00:00Z" }] } }));
  assert.equal(draft.hoursToFirstReview, 1, "a draft waits for review from the moment it is ready");
});

test("a cancelled check is not a failed one", () => {
  const commit = (...nodes) => ({ commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes } } } });
  const cancelled = { name: "auto-tests", conclusion: "CANCELLED" };
  const only = prMetrics(node({ commits: { nodes: [commit(cancelled, { name: "lint", conclusion: "SUCCESS" })] } }));
  assert.equal(only.failedCommits, 0, "a newer push cancelled the run");
  assert.deepEqual(only.failedChecks, []);
  const both = prMetrics(node({ commits: { nodes: [commit(cancelled, { name: "build", conclusion: "FAILURE" })] } }));
  assert.equal(both.failedCommits, 1);
  assert.deepEqual(both.failedChecks, ["build"]);
  assert.equal(prMetrics(node({ commits: { nodes: [commit()] } })).failedCommits, 1, "a failed commit whose checks were not read still counts");
});

test("the summary counts, takes medians and ranks the failing checks", () => {
  const a = prMetrics(node());
  const b = prMetrics(node({ url: "v", state: "OPEN", mergedAt: null, commits: { nodes: [] } }));
  const s = summarize([a, b]);
  assert.deepEqual([s.prs, s.merged, s.open, s.closed], [2, 1, 1, 0]);
  assert.equal(s.medianHoursToMerge, 48);
  assert.equal(s.ciFailedShare, 0.5);
  assert.deepEqual(s.topFailedChecks, [{ name: "build", prs: 1 }]);
  assert.equal(median([3, 1, 2, null]), 2);
  assert.equal(median([]), null);
  const text = metricsText(s, { since: "2026-12-01", lang: "ru" });
  assert.match(text, /^\*\*Фабрика с 2026-12-01:\*\* 2 PR, влито 1, открыто 1, закрыто без мержа 0\./);
  assert.match(text, /От PR до мержа: 2 дн/);
  assert.match(text, /Падал CI хотя бы раз: 50% PR; чаще всего: build \(1\)/);
  assert.match(text, /От тикета до PR: —/);
});

test("a pull request nobody has reviewed yet is counted as waiting, not left out", () => {
  const waiting = prMetrics(node({ state: "OPEN", mergedAt: null, reviews: { nodes: [] } }), { now: Date.parse("2026-12-04T10:00:00Z") });
  assert.equal(waiting.hoursToFirstReview, null);
  assert.equal(waiting.hoursWaitingForReview, 72);
  const s = summarize([prMetrics(node()), waiting]);
  assert.equal(s.waitingForReview, 1);
  assert.match(metricsText(s, { since: "2026-12-01", lang: "ru" }), /До первого ревью: 6 ч; ещё ждут ревью: 1, дольше всех 3 дн/);
  assert.match(metricsText(summarize([prMetrics(node())]), { since: "2026-12-01" }), /1 PR, 1 merged/);
});

test("the rework trend runs from the oldest merged task to the newest and skips unknown ones", () => {
  const t = reworkTrend([{ rework: 10, mergedAt: "2026-02-01T00:00:00Z" }, { rework: 30, mergedAt: "2026-01-01T00:00:00Z" }, { rework: null, mergedAt: "2026-01-15T00:00:00Z" }, { rework: 5, mergedAt: null }]);
  assert.deepEqual(t, { tasks: 2, median: 20, last: [30, 10] });
});
