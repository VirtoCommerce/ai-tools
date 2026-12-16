import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, cleanTitle, deployments, normalizePr, prStatus, renderHtml, signal, stacks } from "./task-view.mjs";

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
  const p = normalizePr({
    number: 7,
    state: "OPEN",
    repository: { nameWithOwner: "VirtoCommerce/vc-frontend" },
    reviewThreads: { nodes: [{ isResolved: true }, { isResolved: false }] },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                nodes: [
                  { status: "COMPLETED", conclusion: "FAILURE" },
                  { status: "IN_PROGRESS", conclusion: null },
                  { status: "COMPLETED", conclusion: "SUCCESS" },
                  { state: "PENDING" },
                  { state: "ERROR" },
                ],
              },
            },
          },
        },
      ],
    },
  });
  assert.deepEqual(p.checks, { total: 5, failed: 2, running: 2 });
  assert.deepEqual(p.threads, { total: 2, open: 1 });
});

test("a PR whose base is another PR's head lies on it", () => {
  const a = pr({ number: 1, head: "feat/a" });
  const b = pr({ number: 2, head: "feat/b", base: "feat/a", createdAt: "2026-12-02" });
  const other = pr({ number: 3, repo: "VirtoCommerce/vc-module-x", head: "feat/b", base: "feat/a" });
  assert.deepEqual(
    stacks([b, a, other]).map((s) => s.map((p) => p.number)),
    [[1, 2], [3]],
  );
});

test("the headline names the most urgent thing", () => {
  const broken = pr({ number: 2, checks: { total: 5, failed: 2, running: 0 }, createdAt: "2026-12-02" });
  const asked = pr({ number: 1, threads: { total: 3, open: 1 } });
  const m = buildModel({ key: "VCST-1", prs: [asked, broken], lang: "en" });
  assert.equal(m.turn.tone, "danger");
  assert.equal(m.turn.text, "Part 2: fix 2 failed checks");
  assert.deepEqual(m.turn.also, ["Part 1: answer 1 open comment"]);
  assert.equal(buildModel({ key: "VCST-1", prs: [pr({ review: "APPROVED" })] }).turn.tone, "success");
  assert.equal(buildModel({ key: "VCST-1", prs: [pr({ state: "MERGED" })] }).turn.tone, "done");
  assert.equal(buildModel({ key: "VCST-1", prs: [] }).turn.tone, "idle");
});

test("Russian plurals agree with the number", () => {
  const m = (n) => buildModel({ key: "VCST-1", prs: [pr({ checks: { total: 30, failed: n, running: 0 } })], lang: "ru" }).turn.text;
  assert.equal(m(1), "PR: починить 1 упавшую проверку");
  assert.equal(m(3), "PR: починить 3 упавшие проверки");
  assert.equal(m(11), "PR: починить 11 упавших проверок");
  assert.equal(m(21), "PR: починить 21 упавшую проверку");
});

test("the lamp is red for broken, amber for waiting on an answer, green when fine", () => {
  assert.equal(signal(pr({ mergeState: "DIRTY" })), "red");
  assert.equal(signal(pr({ threads: { total: 1, open: 1 } })), "amber");
  assert.equal(signal(pr({ draft: true })), "off");
  assert.equal(signal(pr({})), "green");
  assert.equal(signal(pr({ state: "MERGED", checks: { total: 5, failed: 3, running: 0 } })), "green");
  assert.equal(prStatus(pr({ review: "CHANGES_REQUESTED" })), "changes");
});

test("deployment PRs become environments, newest per environment, and leave the desk", () => {
  const dep = (env, n, state, at) => pr({ repo: "VirtoCommerce/vc-deploy-dev", number: n, head: `VCST-1-${env}-deployment${n > 10 ? `-${n}` : ""}`, state, createdAt: at });
  const prs = [pr({}), dep("vcst-qa", 5, "CLOSED", "2026-12-01"), dep("vcst-qa", 11, "MERGED", "2026-12-03"), dep("vcst-dev", 6, "OPEN", "2026-12-02")];
  assert.deepEqual(
    deployments(prs, "VCST-1").map((e) => `${e.env}:${e.state}`),
    ["vcst-dev:OPEN", "vcst-qa:MERGED"],
  );
  const m = buildModel({ key: "VCST-1", prs });
  assert.equal(m.columns.flatMap((c) => c.stacks.flat()).length, 1);
});

test("titles lose the conventional prefix and the key", () => {
  assert.equal(cleanTitle("feat(VCST-12): reorder button"), "reorder button");
  assert.equal(cleanTitle("VCST-12: reorder button"), "reorder button");
  assert.equal(cleanTitle("[VCST-12] reorder button"), "reorder button");
});

test("the page escapes everything it got from GitHub and Jira", () => {
  const html = renderHtml(
    buildModel({
      key: "VCST-1",
      jira: { title: "<img src=x onerror=alert(1)>", status: "In <b>", url: 'https://x/"onmouseover="y' },
      prs: [pr({ title: "<script>alert(1)</script>", head: "<b>", base: "<i>" })],
    }),
  );
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!html.includes('"onmouseover="'));
  assert.ok(html.includes("&lt;script&gt;"));
});
