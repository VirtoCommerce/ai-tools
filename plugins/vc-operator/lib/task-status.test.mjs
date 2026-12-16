import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, deployments, lyingOn, normalizePr, signal, statusText } from "./task-status.mjs";

const pr = (o) => ({
  repo: "VirtoCommerce/vc-frontend",
  number: 1,
  title: "feat(VCST-1): thing",
  url: "https://github.com/VirtoCommerce/vc-frontend/pull/1",
  state: "OPEN",
  draft: false,
  base: "dev",
  head: "feat/a",
  review: null,
  mergeState: "CLEAN",
  checks: { total: 5, failed: 0, running: 0 },
  threads: { total: 0, open: 0 },
  createdAt: "2026-12-01T00:00:00Z",
  deployedOn: [],
  ...o,
});

test("normalizePr counts failed and running checks and open threads", () => {
  const contexts = [
    { status: "COMPLETED", conclusion: "FAILURE" },
    { status: "IN_PROGRESS", conclusion: null },
    { status: "COMPLETED", conclusion: "SUCCESS" },
    { state: "PENDING" },
    { state: "ERROR" },
  ];
  const p = normalizePr({
    number: 7,
    state: "OPEN",
    repository: { nameWithOwner: "VirtoCommerce/vc-frontend" },
    reviewThreads: { nodes: [{ isResolved: true }, { isResolved: false }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] },
  });
  assert.deepEqual(p.checks, { total: 5, failed: 2, running: 2 });
  assert.deepEqual(p.threads, { total: 2, open: 1 });
});

test("the first line after the title names the most urgent move", () => {
  const broken = pr({ number: 2, checks: { total: 5, failed: 2, running: 0 }, createdAt: "2026-12-02" });
  const asked = pr({ number: 1, threads: { total: 3, open: 1 } });
  assert.equal(statusText({ key: "VCST-1", prs: [asked, broken] }).turn, "The author's move: fix 2 failed checks in part 2.");
  assert.equal(statusText({ key: "VCST-1", prs: [asked] }).turn, "The author's move: answer 1 open comment in the pull request.");
  assert.equal(statusText({ key: "VCST-1", prs: [pr({})] }).turn, "The reviewer's move: the pull request waits for a review.");
  assert.equal(statusText({ key: "VCST-1", prs: [pr({ state: "MERGED" })] }).turn, "Everything is merged.");
  assert.equal(statusText({ key: "VCST-1", prs: [] }).turn, "No pull requests for this task yet.");
});

test("Russian plurals agree with the number", () => {
  const turn = (n) => statusText({ key: "VCST-1", prs: [pr({ checks: { total: 30, failed: n, running: 0 } })], lang: "ru" }).turn;
  assert.equal(turn(1), "Ход автора: PR — починить 1 упавшую проверку.");
  assert.equal(turn(3), "Ход автора: PR — починить 3 упавшие проверки.");
  assert.equal(turn(11), "Ход автора: PR — починить 11 упавших проверок.");
  assert.equal(turn(21), "Ход автора: PR — починить 21 упавшую проверку.");
});

test("each open pull request gets a lamp, its status and its numbers; merged ones fold into one line", () => {
  const { text } = statusText({
    key: "VCST-1",
    jira: { title: "Reorder", status: "In Progress" },
    prs: [
      pr({ number: 1, state: "MERGED", repo: "VirtoCommerce/vc-module-order", url: "https://x/1" }),
      pr({ number: 2, head: "feat/b", review: "APPROVED", threads: { total: 4, open: 0 }, createdAt: "2026-12-02" }),
      pr({ number: 3, base: "feat/b", head: "feat/c", draft: true, checks: { total: 9, failed: 0, running: 4 }, createdAt: "2026-12-03" }),
    ],
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "**VCST-1 — Reorder** · Jira: In Progress");
  assert.match(text, /🟢 \*\*Part 2 — approved\*\* · \[vc-frontend #2\]/);
  assert.match(text, /checks passed · 4 comments, all resolved/);
  assert.match(text, /⚪ \*\*Part 3 — draft\*\*/);
  assert.match(text, /checks running \(5 of 9 done\) · no comments · stacked on part 2/);
  assert.match(text, /✅ Already merged: \[vc-module-order #1\]\(https:\/\/x\/1\)$/m);
});

test("the lamp is red for broken, yellow for waiting on an answer, green when fine", () => {
  assert.equal(signal(pr({ mergeState: "DIRTY" })), "🔴");
  assert.equal(signal(pr({ threads: { total: 1, open: 1 } })), "🟡");
  assert.equal(signal(pr({ draft: true })), "⚪");
  assert.equal(signal(pr({})), "🟢");
});

test("a PR whose base is another PR's head in the same repository is stacked on it", () => {
  const a = pr({ number: 1, head: "feat/a" });
  const b = pr({ number: 2, head: "feat/b", base: "feat/a" });
  const other = pr({ number: 3, repo: "VirtoCommerce/vc-module-x", head: "feat/x", base: "feat/a" });
  const under = lyingOn([a, b, other]);
  assert.equal(under.get(b), a);
  assert.equal(under.has(other), false);
});

test("deployment PRs become environments, newest per environment, and are not listed as parts", () => {
  const dep = (env, n, state, at) => pr({ repo: "VirtoCommerce/vc-deploy-dev", number: n, head: `VCST-1-${env}-deployment${n > 10 ? `-${n}` : ""}`, state, createdAt: at, url: `https://d/${n}` });
  const prs = [pr({}), dep("vcst-qa", 5, "CLOSED", "2026-12-01"), dep("vcst-qa", 11, "MERGED", "2026-12-03"), dep("vcst-dev", 6, "OPEN", "2026-12-02")];
  assert.deepEqual(
    deployments(prs, "VCST-1").map((e) => `${e.env}:${e.state}`),
    ["vcst-dev:OPEN", "vcst-qa:MERGED"],
  );
  const { text } = statusText({ key: "VCST-1", prs });
  assert.match(text, /🚀 Test environments: \[vcst-dev\]\(https:\/\/d\/6\) — deployment waits for a merge, \[vcst-qa\]\(https:\/\/d\/11\) — deployed/);
  assert.doesNotMatch(text, /Part \d/);
});

test("titles lose the conventional prefix and the key, and cannot break the markdown", () => {
  assert.equal(cleanTitle("feat(VCST-12): reorder button"), "reorder button");
  assert.equal(cleanTitle("[VCST-12] reorder button"), "reorder button");
  const { text } = statusText({ key: "VCST-1", prs: [pr({ title: "fix: a [link](http://evil) *bold*" })] });
  assert.match(text, /«a \\\[link\\\]\(http:\/\/evil\) \\\*bold\\\*»/);
});
