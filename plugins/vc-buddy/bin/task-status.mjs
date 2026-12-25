#!/usr/bin/env node
// The task status: collects a task's pull requests from GitHub and tells where they stand in a few chat lines.
//   task-status.mjs --key <KEY> [--jira <file.json>] [--notes <task-notes.md>] [--lang en|ru]
// --jira: { "title", "about", "status", "url", "children": [{ "key", "title", "about", "status", "url", "needs", "waits" }] }; `about` is
// one plain sentence on what the task does, shown in place of the Jira title., read by the agent through the Atlassian
// connector; with children (a story's subtasks) the status covers their pull requests, grouped by subtask.
// Prints { ok, text, prs, turn, offers, failedChecks }: `failedChecks` (pr, name, url, runId, onBase) are for the
// agent to read before it shows `text` (skills/task/task-status.md). Reads only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { storefrontUrl } from "../lib/deploy.mjs";
import { readState, useDeployMerge } from "../lib/state.mjs";
import { normalizePr, pinsOf, statusText } from "../lib/task-status.mjs";

const OWNER = "VirtoCommerce";
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};

const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
number title url state isDraft mergedBy{login} createdAt baseRefName headRefName reviewDecision mergeStateStatus
repository{nameWithOwner}
reviewThreads(first:100){nodes{isResolved}}
timelineItems(itemTypes:[READY_FOR_REVIEW_EVENT],last:1){nodes{... on ReadyForReviewEvent{createdAt}}}
reviews(last:1){nodes{submittedAt}}
latestReviews(first:20){nodes{state}}
commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{
... on CheckRun{name status conclusion detailsUrl checkSuite{workflowRun{databaseId}}} ... on StatusContext{context state targetUrl}}}}}}}}}}`;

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

// Whether each failed check fails on the PR's base branch too: then it is not the task's fault.
function markOnBase(prs) {
  for (const p of prs) {
    for (const c of p.failedChecks) {
      if (!c.name || p.state !== "OPEN") continue;
      try {
        const q = `repos/${p.repo}/commits/${encodeURIComponent(p.base)}/check-runs?check_name=${encodeURIComponent(c.name)}&per_page=1`;
        c.onBase = gh("api", q, "--jq", ".check_runs[0].conclusion // empty").trim() || null;
      } catch {
        c.onBase = null;
      }
    }
  }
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

// A deployment the operator merged themselves shows they have the rights on that environment: the next one there
// asks them to merge it, without a team message.
function recordMerges(prs) {
  const merged = prs.filter((p) => p.repo === "VirtoCommerce/vc-deploy-dev" && p.state === "MERGED" && p.mergedBy && p.base);
  if (!merged.length) return;
  try {
    const me = gh("api", "user", "--jq", ".login").trim().toLowerCase();
    for (const p of merged) if (p.mergedBy.toLowerCase() === me) useDeployMerge(p.base);
  } catch {
    // Who is signed in cannot be read: nothing is remembered.
  }
}

// The builds an open deployment pull request puts on its environment: the artifact files its diff adds.
function markPins(prs) {
  for (const p of prs.filter((x) => x.repo === "VirtoCommerce/vc-deploy-dev" && x.state !== "CLOSED")) {
    try {
      const diff = gh("pr", "diff", p.url);
      p.pins = pinsOf(diff);
    } catch {
      // A diff that cannot be read leaves the deployment unchecked.
    }
    // Where a merged deployment can be seen: the environment's storefront (its branch's infra/environments.yml).
    if (p.state === "MERGED" && p.base) p.storefront = storefrontOf(p.base);
  }
}

const sites = new Map();
function storefrontOf(env) {
  if (!sites.has(env)) {
    try {
      sites.set(env, storefrontUrl(gh("api", "-H", "Accept: application/vnd.github.raw", `repos/VirtoCommerce/vc-deploy-dev/contents/infra/environments.yml?ref=${encodeURIComponent(env)}`)));
    } catch {
      sites.set(env, null);
    }
  }
  return sites.get(env);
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

// One task's status, from GitHub and the Jira data the agent wrote (`jira`), as statusText returns it, with its
// failed checks for the agent to read. `notesFile`: the task notes, when run in the task's worktree.
export function taskStatus({ key, jira = null, notesFile = null, lang = "en" }) {
  const notes = notesFile && existsSync(notesFile) ? readFileSync(notesFile, "utf8") : "";
  const children = (Array.isArray(jira?.children) ? jira.children : []).filter((c) => /^[A-Z][A-Z0-9]+-\d+$/.test(String(c?.key ?? "")));
  let prs;
  let view;
  if (!children.length) {
    prs = findPrs(key);
    view = { deploy: deployPlan(key, notesFile) };
  } else {
    // A story: its own pull requests first, then each subtask's; a PR naming two of them counts once.
    const tasks = [{ key, title: jira?.title || key, about: jira?.about, status: null, url: jira?.url }, ...children];
    const seen = new Set();
    prs = [];
    for (const task of tasks)
      for (const p of findPrs(task.key)) {
        if (seen.has(p.url)) continue;
        seen.add(p.url);
        prs.push({ ...p, task: task.key });
      }
    const deploys = {};
    for (const task of tasks)
      if (prs.some((p) => p.task === task.key && p.state === "OPEN" && p.repo !== "VirtoCommerce/vc-deploy-dev")) deploys[task.key] = deployPlan(task.key, notesFile);
    view = { tasks: tasks.filter((x, i) => i > 0 || prs.some((p) => p.task === key)), deploys };
  }
  markDeployed(prs, notes);
  markPins(prs);
  markOnBase(prs);
  recordMerges(prs);
  const result = statusText({ key, jira, prs, lang, merges: readState().deployMerges, ...view });
  const failedChecks = prs.flatMap((p) => p.failedChecks.map((c) => ({ pr: p.url, ...c })));
  return { ...result, prs: prs.map((p) => `${p.repo}#${p.number}`), failedChecks };
}

function main() {
  const o = args(process.argv.slice(2));
  const key = String(o.key ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) return out({ ok: false, stop: "usage: task-status.mjs --key <KEY> [--jira <file>] [--notes <file>] [--lang en|ru]" }, 1);
  const jira = o.jira && existsSync(o.jira) ? JSON.parse(readFileSync(o.jira, "utf8")) : null;
  const { text, turn, offers, doing, prs, failedChecks } = taskStatus({ key, jira, notesFile: o.notes ?? null, lang: o.lang === "ru" ? "ru" : "en" });
  out({ ok: true, text, prs, turn, offers, doing, failedChecks });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
  }
}
