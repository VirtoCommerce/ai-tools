import { test } from "node:test";
import assert from "node:assert/strict";
import { addedLines, blameLines, firstReview, isWritten, remarkFiles, removedBy, reportFacts, reportNumbers, reportText } from "./report.mjs";

const human = (login) => ({ login, __typename: "User" });
const PR = {
  url: "https://github.com/o/r/pull/1", state: "MERGED", createdAt: "2026-01-01T00:00:00Z", mergedAt: "2026-01-05T00:00:00Z", author: human("author"),
  reviews: { nodes: [
    { submittedAt: "2026-01-03T00:00:00Z", author: human("second"), commit: { oid: "b" } },
    { submittedAt: "2026-01-01T01:00:00Z", author: human("author"), commit: { oid: "x" } },
    { submittedAt: "2026-01-02T00:00:00Z", author: human("first"), commit: { oid: "a" } },
  ] },
  reviewThreads: { nodes: [
    { path: "a.ts", comments: { nodes: [{ author: human("first") }] } },
    { path: "a.ts", comments: { nodes: [{ author: human("second") }] } },
    { path: "b.ts", comments: { nodes: [{ author: human("author") }] } },
    { path: "c.ts", comments: { nodes: [{ author: human("first") }] } },
  ] },
};
const METRICS = { threads: 3, reviewRounds: 2, failedCommits: 1 };

test("only lines a person writes are counted", () => {
  for (const p of ["locales/de.json", "src/Module/Localizations/en.json", "yarn.lock", "client-app/core/api/graphql/types.ts", "a/b.svg", "src/Migrations/2026_Add.Designer.cs"]) assert.equal(isWritten(p), false, p);
  for (const p of ["client-app/shared/cart/types.ts", "src/Module/Service.cs", "a.test.ts"]) assert.equal(isWritten(p), true, p);
});

test("added lines by file, with deletions, new files and a line that looks like a header", () => {
  const diff = ["diff --git a.ts a.ts", "--- a.ts", "+++ a.ts", "@@ -1,2 +1 @@", "-x", "-y", "+z", "@@ -9,0 +8,2 @@", "+++ b.ts", "+q", "diff --git old.ts old.ts", "--- old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-x", "diff --git yarn.lock yarn.lock", "--- yarn.lock", "+++ yarn.lock", "@@ -1 +1 @@", "+x"].join("\n");
  assert.deepEqual([...addedLines(diff)].map(([f, s]) => [f, [...s]]), [["a.ts", [1, 8, 9]]]);
});

test("blame gives the last commit that still had each line", () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  assert.deepEqual([...blameLines(`${a} 1 1 1\nauthor x\n\tcode\n${b} 2 2\n\tcode`)], [[1, a], [2, b]]);
});

test("a line gone in a merge is nobody's rework", () => {
  assert.equal(removedBy("a", [["b", "a"], ["m", "a", "dev"]]), "b");
  assert.equal(removedBy("a", [["m", "a", "dev"]]), null);
});

test("the first review is the earliest one by someone else", () => {
  assert.equal(firstReview(PR).commit.oid, "a");
  assert.equal(firstReview({ ...PR, reviews: { nodes: [PR.reviews.nodes[1]] } }), null);
});

test("remarks by file leave out the author's own threads", () => {
  assert.deepEqual(remarkFiles([PR]), [["a.ts", 2], ["c.ts", 1]]);
});

test("rework is counted over all the pull requests", () => {
  const f = reportFacts({ key: "ABC-1", prs: [PR, PR], metrics: [METRICS, METRICS], rework: [{ lines: 100, reworked: 10, byOthers: 5, addedLater: 1 }, { lines: 300, reworked: 70, byOthers: 15, addedLater: 2 }], journal: null });
  assert.equal(f.rework_percent, 20);
  assert.equal(f.rework_by_others_percent, 25);
  assert.equal(f.outcome, "merged");
  assert.equal(f.minutes_worked, null);
});

test("one pull request without a known first version makes the rework unknown, not smaller", () => {
  const f = reportFacts({ key: "ABC-1", prs: [PR, PR], metrics: [METRICS, METRICS], rework: [{ lines: 100, reworked: 10, byOthers: 5, addedLater: 1 }, { lines: 300, reworked: null, byOthers: null, addedLater: null }], journal: null });
  assert.equal(f.rework_percent, null);
});

test("a task with an open pull request has no outcome yet", () => {
  assert.equal(reportFacts({ key: "ABC-1", prs: [PR, { ...PR, state: "OPEN" }], metrics: [], rework: [], journal: null }).outcome, null);
});

test("the shared copy never carries tokens or cost", () => {
  const facts = { ...reportFacts({ key: "ABC-1", prs: [PR], metrics: [METRICS], rework: [], journal: null }), tokens: 12000000, cost_usd: 34.5 };
  assert.match(reportText(facts), /12M, \$34\.5/);
  const shared = reportText(facts, { shared: true });
  assert.doesNotMatch(shared, /12M|34\.5|12000000|Tokens/);
  assert.match(shared, /^cost_usd: null$/m);
});

test("the numbers are read back from a report, an unknown one as null", () => {
  assert.deepEqual(reportNumbers("---\nlast_merge_at: \"2026-01-05T00:00:00Z\"\nrework_percent: 24\nrework_by_others_percent: null\n---"), { rework: 24, others: null, mergedAt: "2026-01-05T00:00:00Z" });
});
