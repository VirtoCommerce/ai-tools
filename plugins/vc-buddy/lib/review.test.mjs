import assert from "node:assert/strict";
import { test } from "node:test";
import { isBot, openThreads, remarks, parsePr, reviewersToAsk } from "./review.mjs";

const thread = (id, login, extra = {}) => ({
  id,
  isResolved: false,
  path: "a.ts",
  line: 3,
  comments: { totalCount: 1, nodes: [{ author: { login, __typename: login.endsWith("[bot]") ? "Bot" : "User" }, body: "fix", url: `u-${id}` }] },
  ...extra,
});

test("a pull request is read from its URL or owner/repo#number", () => {
  assert.deepEqual(parsePr("https://github.com/VirtoCommerce/vc-frontend/pull/2784"), { owner: "VirtoCommerce", name: "vc-frontend", number: 2784 });
  assert.deepEqual(parsePr("VirtoCommerce/vc-module-x-order#62"), { owner: "VirtoCommerce", name: "vc-module-x-order", number: 62 });
  assert.equal(parsePr("2784"), null);
});

test("only open threads are listed, with who opened them and whether a bot did", () => {
  const nodes = [thread("T1", "alice"), thread("T2", "sonarqubecloud[bot]"), thread("T3", "bob", { isResolved: true })];
  const open = openThreads(nodes);
  assert.deepEqual(open.map((t) => [t.id, t.author, t.bot]), [["T1", "alice", false], ["T2", "sonarqubecloud[bot]", true]]);
  assert.ok(isBot({ login: "copilot-pull-request-reviewer", __typename: "User" }));
});

test("after a round, the people whose threads it answered and who asked for changes are asked again, never the author or a bot", () => {
  const threads = openThreads([thread("T1", "alice"), thread("T2", "alice"), thread("T3", "github-actions[bot]"), thread("T4", "carol"), thread("T5", "me")]);
  const latestReviews = [
    { state: "CHANGES_REQUESTED", author: { login: "dave", __typename: "User" } },
    { state: "APPROVED", author: { login: "erin", __typename: "User" } },
    { state: "CHANGES_REQUESTED", author: { login: "coderabbitai", __typename: "Bot" } },
  ];
  assert.deepEqual(reviewersToAsk({ threads, answered: ["T1", "T2", "T3", "T5"], latestReviews, author: "me" }), ["alice", "dave"]);
});

test("remarks keep people's review threads, not bots' or the author's own", () => {
  const nodes = [
    { path: "a.vue", isResolved: true, comments: { nodes: [{ author: { login: "dev" }, body: " Use VcButton here ", url: "c1" }, { author: { login: "op" }, body: "Done in abc" }] } },
    { path: "b.ts", isResolved: false, comments: { nodes: [{ author: { login: "github-advanced-security[bot]" }, body: "x" }] } },
    { path: "c.ts", isResolved: false, comments: { nodes: [{ author: { login: "op" }, body: "note to self" }] } },
  ];
  assert.deepEqual(remarks(nodes, "op"), [{ path: "a.vue", resolved: true, by: "dev", body: "Use VcButton here", url: "c1", replies: ["Done in abc"] }]);
});
