#!/usr/bin/env node
// The task view: collects a task's pull requests from GitHub and writes one page that shows them.
//   task-view.mjs --key <KEY> [--jira <file.json>] [--notes <task-notes.md>] [--lang en|ru] [--out <dir>]
// --jira: { "title", "status", "assignee", "url" }, read by the agent through the Atlassian connector.
// --out: where the page goes, by default next to the plugin's state. Prints { ok, file, url, prs, turn }. Writes nothing but the page.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statePath } from "../lib/state.mjs";
import { buildModel, normalizePr, renderHtml } from "../lib/task-view.mjs";

const OWNER = "VirtoCommerce";
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};

const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
number title url state isDraft createdAt mergedAt baseRefName headRefName reviewDecision mergeStateStatus
repository{nameWithOwner}
reviewThreads(first:100){nodes{isResolved}}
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

export function findPrs(key) {
  const hits = JSON.parse(gh("search", "prs", key, "--owner", OWNER, "--limit", "50", "--json", "repository,number"));
  const seen = new Set();
  const prs = [];
  const mark = new RegExp(`\\b${key.replace(/[^\w-]/g, "")}\\b`, "i");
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
  if (!envs.length || !prs.length) return;
  const deploy = join(dirname(fileURLToPath(import.meta.url)), "deploy.mjs");
  for (const env of envs) {
    try {
      const refs = prs.filter((p) => p.state !== "CLOSED").flatMap((p) => ["--pr", `${p.repo}#${p.number}`]);
      const res = JSON.parse(execFileSync(process.execPath, [deploy, "status", "--env", env, ...refs], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
      for (const b of res.builds ?? []) if (b.pinned) prs.find((p) => p.url === b.pr)?.deployedOn.push(env);
    } catch {
      // An environment that cannot be read is left off the page.
    }
  }
}

function main() {
  const o = args(process.argv.slice(2));
  const key = String(o.key ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) return out({ ok: false, stop: "usage: task-view.mjs --key <KEY> [--jira <file>] [--notes <file>] [--lang en|ru] [--out <dir>]" }, 1);
  const jira = o.jira && existsSync(o.jira) ? JSON.parse(readFileSync(o.jira, "utf8")) : null;
  const notes = o.notes && existsSync(o.notes) ? readFileSync(o.notes, "utf8") : "";
  const prs = findPrs(key);
  markDeployed(prs, notes);
  const model = buildModel({ key, jira, prs, lang: o.lang === "ru" ? "ru" : "en" });
  const dir = o.out || join(dirname(statePath()), "views");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${key}.html`);
  writeFileSync(file, renderHtml(model));
  out({ ok: true, file, url: pathToFileURL(file).href, prs: prs.map((p) => `${p.repo}#${p.number}`), turn: model.turn.text });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
  }
}
