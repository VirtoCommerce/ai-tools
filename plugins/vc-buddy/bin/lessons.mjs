#!/usr/bin/env node
// What reviewers remarked on the factory's pull requests (labelled ai-factory), grouped by repository, for turning
// recurring remarks into the repository's rules (skills/factory/SKILL.md).
//   lessons.mjs [--since <YYYY-MM-DD>]
// Prints { ok, since, repos: { "<owner/repo>": [{ pr, path, resolved, by, body, url, replies }] } }. Reads only.
import { execFileSync } from "node:child_process";
import { remarks } from "../lib/review.mjs";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};
const QUERY = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
  url author{login}
  reviewThreads(first:100){nodes{isResolved path comments(first:20){nodes{author{login __typename} body url}}}}}}}`;

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--since");
  const since = i >= 0 ? argv[i + 1] : new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(since))) return out({ ok: false, stop: "usage: lessons.mjs [--since YYYY-MM-DD]" }, 1);
  const hits = JSON.parse(gh("search", "prs", "--owner", "VirtoCommerce", "--label", "ai-factory", "--updated", `>=${since}`, "--limit", "200", "--json", "repository,number,title")).filter((h) => !/^chore\(factory\)/i.test(h.title));
  const repos = {};
  for (const h of hits) {
    const [o, r] = h.repository.nameWithOwner.split("/");
    const pr = JSON.parse(gh("api", "graphql", "-f", `query=${QUERY}`, "-F", `o=${o}`, "-F", `r=${r}`, "-F", `n=${h.number}`))?.data?.repository?.pullRequest;
    if (!pr) continue;
    const found = remarks(pr.reviewThreads?.nodes, pr.author?.login).map((x) => ({ pr: pr.url, ...x }));
    if (found.length) (repos[h.repository.nameWithOwner] ??= []).push(...found);
  }
  out({ ok: true, since, repos });
}

try {
  main();
} catch (e) {
  out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
}
