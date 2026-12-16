#!/usr/bin/env node
// The task status: collects a task's pull requests from GitHub and tells where they stand in a few chat lines.
//   task-status.mjs --key <KEY> [--jira <file.json>] [--notes <task-notes.md>] [--lang en|ru]
// --jira: { "title", "status" }, read by the agent through the Atlassian connector.
// Prints { ok, text, prs, turn, offers }: show `text` to the operator as it is. Reads only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePr, statusText } from "../lib/task-status.mjs";

const OWNER = "VirtoCommerce";
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};

const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
number title url state isDraft createdAt baseRefName headRefName reviewDecision mergeStateStatus
repository{nameWithOwner}
reviewThreads(first:100){nodes{isResolved}}
timelineItems(itemTypes:[READY_FOR_REVIEW_EVENT],last:1){nodes{... on ReadyForReviewEvent{createdAt}}}
reviews(last:1){nodes{submittedAt}}
commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{
... on CheckRun{status conclusion} ... on StatusContext{state}}}}}}}}}}`;

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const [k, v] = argv[i].includes("=") ? argv[i].split(/=(.*)/s) : [argv[i], argv[++i]];
    o[k.slice(2)] = v;
  }
  return o;
}

function findPrs(key) {
  const hits = JSON.parse(gh("search", "prs", key, "--owner", OWNER, "--limit", "50", "--json", "repository,number"));
  const mark = new RegExp(`\\b${key}\\b`, "i");
  const seen = new Set();
  const prs = [];
  for (const h of hits) {
    const id = `${h.repository.nameWithOwner}#${h.number}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const [owner, name] = h.repository.nameWithOwner.split("/");
    const res = JSON.parse(gh("api", "graphql", "-f", `query=${QUERY}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `number=${h.number}`));
    const node = res.data?.repository?.pullRequest;
    if (node && (mark.test(node.title) || mark.test(node.headRefName))) prs.push(normalizePr(node));
  }
  return prs;
}

// Environments the task notes say the task was deployed to; deploy.mjs status says whether each still serves its builds.
function markDeployed(prs, notes) {
  const envs = [...new Set([...notes.matchAll(/^\s*-?\s*Deploy:\s*(\S+)/gim)].map((m) => m[1]))];
  const open = prs.filter((p) => p.state !== "CLOSED" && p.repo !== "VirtoCommerce/vc-deploy-dev");
  if (!envs.length || !open.length) return;
  const deploy = join(dirname(fileURLToPath(import.meta.url)), "deploy.mjs");
  for (const env of envs) {
    try {
      const refs = open.flatMap((p) => ["--pr", `${p.repo}#${p.number}`]);
      const res = JSON.parse(execFileSync(process.execPath, [deploy, "status", "--env", env, ...refs], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
      for (const b of res.builds ?? []) if (b.pinned) prs.find((p) => p.url === b.pr)?.deployedOn.push(env);
    } catch {
      // An environment that cannot be read is left out.
    }
  }
}

// Whether the task can go on a test environment now, and what stands in the way (deploy.mjs plan).
function deployPlan(key, notes) {
  const deploy = join(dirname(fileURLToPath(import.meta.url)), "deploy.mjs");
  try {
    const res = JSON.parse(execFileSync(process.execPath, [deploy, "plan", "--key", key, ...(notes ? ["--notes", notes] : [])], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    return res.ok ? res : null;
  } catch (e) {
    try {
      return JSON.parse(e.stdout);
    } catch {
      return null;
    }
  }
}

function main() {
  const o = args(process.argv.slice(2));
  const key = String(o.key ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) return out({ ok: false, stop: "usage: task-status.mjs --key <KEY> [--jira <file>] [--notes <file>] [--lang en|ru]" }, 1);
  const jira = o.jira && existsSync(o.jira) ? JSON.parse(readFileSync(o.jira, "utf8")) : null;
  const notes = o.notes && existsSync(o.notes) ? readFileSync(o.notes, "utf8") : "";
  const prs = findPrs(key);
  markDeployed(prs, notes);
  const { text, turn, offers } = statusText({ key, jira, prs, lang: o.lang === "ru" ? "ru" : "en", deploy: deployPlan(key, o.notes) });
  out({ ok: true, text, prs: prs.map((p) => `${p.repo}#${p.number}`), turn, offers });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
  }
}
