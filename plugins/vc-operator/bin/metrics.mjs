#!/usr/bin/env node
// The factory's numbers from GitHub, for the pull requests labelled ai-factory (skills/factory/SKILL.md).
//   metrics.mjs [--since <YYYY-MM-DD>] [--jira <file.json>] [--lang en|ru]
// --since: pull requests created on or after it (default: 28 days ago). --jira: { "<KEY>": "<the ticket's created
// time>" } for the ticket-to-PR time, read by the agent through the Atlassian connector. Prints { ok, text, summary,
// prs }. Reads only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { metricsText, prMetrics, summarize } from "../lib/metrics.mjs";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};
const QUERY = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
  url title state isDraft createdAt mergedAt closedAt author{login} repository{nameWithOwner}
  reviews(first:100){nodes{state submittedAt author{login __typename}}}
  reviewThreads(first:1){totalCount}
  timelineItems(itemTypes:[READY_FOR_REVIEW_EVENT],first:5){nodes{... on ReadyForReviewEvent{createdAt}}}
  commits(last:100){nodes{commit{statusCheckRollup{state contexts(first:60){nodes{
    ... on CheckRun{name conclusion} ... on StatusContext{context state}}}}}}}}}}`;

function main() {
  const argv = process.argv.slice(2);
  const get = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const since = get("since") ?? new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return out({ ok: false, stop: "usage: metrics.mjs [--since YYYY-MM-DD] [--jira <file>] [--lang en|ru]" }, 1);
  const jira = get("jira") && existsSync(get("jira")) ? JSON.parse(readFileSync(get("jira"), "utf8")) : {};
  const hits = JSON.parse(gh("search", "prs", "--owner", "VirtoCommerce", "--label", "ai-factory", "--created", `>=${since}`, "--limit", "200", "--json", "repository,number"));
  const prs = [];
  for (const h of hits) {
    const [o, r] = h.repository.nameWithOwner.split("/");
    const node = JSON.parse(gh("api", "graphql", "-f", `query=${QUERY}`, "-F", `o=${o}`, "-F", `r=${r}`, "-F", `n=${h.number}`)).data.repository.pullRequest;
    const key = String(node.title).match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0];
    prs.push(prMetrics(node, { ticketCreated: key ? (jira[key] ?? null) : null }));
  }
  const summary = summarize(prs);
  out({ ok: true, text: metricsText(summary, { since, lang: get("lang") === "ru" ? "ru" : "en" }), summary, prs });
}

try {
  main();
} catch (e) {
  out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
}
