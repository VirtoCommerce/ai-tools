#!/usr/bin/env node
// A review round on a pull request (skills/task/pull-request.md, phase 8):
//   review.mjs threads --pr <url | owner/repo#n>                       the open threads, with who opened each
//   review.mjs reply --pr <..> --thread <id> --body-file <file> [--resolve]
//                                                                      answers in the thread; --resolve closes it
//   review.mjs rerequest --pr <..> --threads <id,id,..>                asks the people whose threads the round
//                                                                      answered (and who asked for changes) to look again
// Prints JSON. Writes only to the pull request named.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { openThreads, parsePr, reviewersToAsk } from "../lib/review.mjs";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};
const graphql = (query, vars) =>
  JSON.parse(gh("api", "graphql", "-f", `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`])));

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) o._.push(argv[i]);
    else if (argv[i] === "--resolve") o.resolve = true;
    else {
      const [k, v] = argv[i].includes("=") ? argv[i].split(/=(.*)/s) : [argv[i], argv[++i]];
      o[k.slice(2)] = v;
    }
  }
  return o;
}

const READ = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
id url author{login}
reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:50){totalCount nodes{author{login __typename} body url}}}}
latestReviews(first:30){nodes{state author{login __typename}}}}}}`;

function read(pr) {
  const p = JSON.parse(gh("api", "graphql", "-f", `query=${READ}`, "-F", `owner=${pr.owner}`, "-F", `name=${pr.name}`, "-F", `number=${pr.number}`)).data.repository.pullRequest;
  const nodes = p.reviewThreads.nodes;
  // `every`: resolved ones too, for whose a thread was once the round has closed it.
  return { url: p.url, author: p.author?.login ?? null, threads: openThreads(nodes), every: openThreads(nodes.map((t) => ({ ...t, isResolved: false }))), latestReviews: p.latestReviews.nodes };
}

function main() {
  const o = args(process.argv.slice(2));
  const [cmd] = o._;
  const pr = parsePr(o.pr);
  if (!pr || !["threads", "reply", "rerequest"].includes(cmd)) return out({ ok: false, stop: "usage: review.mjs threads|reply|rerequest --pr <url | owner/repo#n> …" }, 1);

  if (cmd === "threads") {
    const r = read(pr);
    return out({ ok: true, pr: r.url, author: r.author, threads: r.threads });
  }

  if (cmd === "reply") {
    if (!o.thread || !o["body-file"] || !existsSync(o["body-file"])) return out({ ok: false, stop: "reply needs --thread <id> and --body-file <file>" }, 1);
    const body = readFileSync(o["body-file"], "utf8").trim();
    if (!body) return out({ ok: false, stop: "the reply is empty" }, 1);
    // The thread must belong to this pull request: an id from another one is refused.
    if (!read(pr).threads.some((t) => t.id === o.thread)) return out({ ok: false, stop: `no open thread ${o.thread} on ${o.pr}` }, 1);
    const reply = graphql(
      "mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{url}}}",
      { id: o.thread, body },
    ).data.addPullRequestReviewThreadReply.comment.url;
    if (o.resolve) graphql("mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}", { id: o.thread });
    return out({ ok: true, reply, resolved: Boolean(o.resolve) });
  }

  // rerequest: once the round's replies are posted.
  const answered = String(o.threads ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const r = read(pr);
  const reviewers = reviewersToAsk({ threads: r.every, answered, latestReviews: r.latestReviews, author: r.author });
  if (!reviewers.length) return out({ ok: true, pr: r.url, reviewers: [] });
  gh("api", "-X", "POST", `repos/${pr.owner}/${pr.name}/pulls/${pr.number}/requested_reviewers`, ...reviewers.flatMap((x) => ["-f", `reviewers[]=${x}`]));
  return out({ ok: true, pr: r.url, reviewers });
}

main();
