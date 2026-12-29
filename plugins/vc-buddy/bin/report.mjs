#!/usr/bin/env node
// The report of one task: numbers from its pull requests and its journal, never an opinion (skills/factory/SKILL.md).
//   report.mjs <KEY> [--publish]     writes it to the plugin's data folder; --publish also puts the shared copy (no
//                                    tokens, no cost) and this machine's sessions on the vc-buddy-reports branch of ai-tools
//   report.mjs pending [--publish]   the same for every finished task of this machine that has no final report yet
// Prints { ok, file, url, facts } (pending: { ok, reports, open }).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { KEY, readSessions, sliceTask, taskKeys, taskNumbers } from "../lib/journal.mjs";
import { PR_QUERY, prMetrics } from "../lib/metrics.mjs";
import { addedLines, blameLines, firstReview, remarkFiles, removedBy, reportFacts, reportText } from "../lib/report.mjs";
import { statePath } from "../lib/state.mjs";

const HOME = "VirtoCommerce/ai-tools";
const BRANCH = "vc-buddy-reports";
const DATA = dirname(statePath());
const run = (cmd, args, input) => execFileSync(cmd, args, { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], maxBuffer: 256 << 20 });
const gh = (...args) => run("gh", args);
const send = (method, path, body) => JSON.parse(run("gh", ["api", "-X", method, path, "--input", "-"], JSON.stringify(body)));
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};

function findPrs(key, known) {
  const hits = JSON.parse(gh("search", "prs", key, "--owner", "VirtoCommerce", "--match", "title", "--limit", "50", "--json", "repository,number,title,url"));
  const mine = hits.filter((h) => new RegExp(`\\b${key}\\b`).test(h.title) && !/\/vc-deploy-dev$/.test(h.repository.nameWithOwner) && !/^chore\(factory\)/i.test(h.title));
  const refs = new Map([...mine.map((h) => h.url), ...known].map((u) => [u, u.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/)]));
  return [...refs.values()].map(([, o, r, n]) => JSON.parse(gh("api", "graphql", "-f", `query=${PR_QUERY}`, "-F", `o=${o}`, "-F", `r=${r}`, "-F", `n=${n}`)).data.repository.pullRequest);
}

// How many of the lines a pull request sent to its first review were changed or deleted before its last version.
function reworkOf(pr, sent) {
  const none = { lines: null, reworked: null, byOthers: null, addedLater: null };
  const first = firstReview(pr)?.commit?.oid ?? sent;
  if (!first) return none;
  const repo = pr.repository.nameWithOwner;
  const dir = join(DATA, "report-repos", `${repo.replace("/", "-")}.git`);
  if (!existsSync(dir)) run("git", ["clone", "--quiet", "--bare", "--filter=blob:none", `https://github.com/${repo}.git`, dir]);
  const git = (...a) => run("git", ["-C", dir, "-c", "core.quotePath=false", ...a]);
  git("fetch", "--quiet", "origin", first, pr.headRefOid, pr.baseRefOid);
  const own = (oid) => addedLines(git("diff", "-U0", "--no-prefix", "--no-color", git("merge-base", pr.baseRefOid, oid).trim(), oid));
  const before = own(first);
  const after = own(pr.headRefOid);
  const lines = [...before.values()].reduce((n, s) => n + s.size, 0);
  const finalLines = [...after.values()].reduce((n, s) => n + s.size, 0);
  try {
    git("merge-base", "--is-ancestor", first, pr.headRefOid);
  } catch {
    // Rewritten by a force push: the two versions share no history to follow a line through.
    return { ...none, lines };
  }
  const authors = new Map((pr.commits?.nodes ?? []).map(({ commit }) => [commit.oid, commit.author?.user?.login ?? null]));
  const revs = git("rev-list", "--parents", `${first}..${pr.headRefOid}`).trim().split("\n").filter(Boolean).map((l) => l.split(" "));
  const renamed = new Map(git("diff", "-M", "--name-status", "--diff-filter=R", first, pr.headRefOid).split("\n").filter(Boolean).map((l) => l.split("\t").slice(1)));
  let reworked = 0;
  let byOthers = 0;
  let kept = 0;
  for (const [file, numbers] of before) {
    if (renamed.has(file)) {
      const text = (oid, path) => git("show", `${oid}:${path}`).split("\n");
      const left = new Map();
      for (const l of text(pr.headRefOid, renamed.get(file))) left.set(l.trim(), (left.get(l.trim()) ?? 0) + 1);
      const old = text(first, file);
      for (const n of numbers) {
        const l = old[n - 1]?.trim() ?? "";
        if (left.get(l)) {
          left.set(l, left.get(l) - 1);
          kept++;
        } else reworked++;
      }
      continue;
    }
    const last = first === pr.headRefOid ? new Map() : blameLines(git("blame", "-w", "--reverse", "--porcelain", `${first}..${pr.headRefOid}`, "--", file));
    for (const n of numbers) {
      const seen = last.get(n);
      if (!seen || seen === pr.headRefOid) {
        kept++;
        continue;
      }
      const by = removedBy(seen, revs);
      if (!by) continue;
      reworked++;
      const who = authors.get(by);
      if (who && who !== pr.author?.login) byOthers++;
    }
  }
  return { lines, reworked, byOthers, addedLater: Math.max(0, finalLines - kept) };
}

const sharedPath = (path) => `repos/${HOME}/contents/${path}`;
const sharedFile = (path) => {
  try {
    return JSON.parse(gh("api", `${sharedPath(path)}?ref=${BRANCH}`));
  } catch {
    return null;
  }
};
const readShared = (path) => {
  const f = sharedFile(path);
  return f?.content ? Buffer.from(f.content, "base64").toString("utf8") : null;
};

// Other people's sessions on the same task, from the shared branch.
function sharedSessions(key, mine) {
  const list = sharedFile(`${key}/sessions`);
  if (!Array.isArray(list)) return [];
  const ids = new Set(mine.map((s) => s.id));
  return list.filter((f) => f.name.endsWith(".json") && !ids.has(f.name.slice(0, -5))).map((f) => JSON.parse(readShared(f.path)));
}

// The branch holds reports only: it starts from nothing, not from main.
function ensureBranch() {
  try {
    gh("api", `repos/${HOME}/git/ref/heads/${BRANCH}`);
  } catch (e) {
    if (!/HTTP 404/.test(String(e.stderr))) throw e;
    const tree = send("POST", `repos/${HOME}/git/trees`, { tree: [{ path: "README.md", mode: "100644", type: "blob", content: "# vc-buddy task reports\n\nWritten by the vc-buddy plugin, one folder per ticket. Not merged into main.\n" }] });
    const commit = send("POST", `repos/${HOME}/git/commits`, { message: "chore: start the vc-buddy task reports", tree: tree.sha, parents: [] });
    send("POST", `repos/${HOME}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
  }
}

function putShared(path, text) {
  const old = sharedFile(path);
  if (old?.content && Buffer.from(old.content, "base64").toString("utf8") === text) return;
  send("PUT", sharedPath(path), { message: `chore: ${path}`, branch: BRANCH, content: Buffer.from(text).toString("base64"), ...(old?.sha ? { sha: old.sha } : {}) });
}

function report(key, publish) {
  const slicesHere = readSessions().map((s) => sliceTask(s, key)).filter(Boolean);
  const slices = [...slicesHere, ...sharedSessions(key, slicesHere)];
  const journal = slices.length ? taskNumbers(slices) : null;
  const prs = findPrs(key, Object.keys(journal?.sent ?? {}));
  if (!prs.length) return { ok: false, stop: `no pull request names ${key}` };
  const facts = reportFacts({ key, prs, metrics: prs.map((p) => prMetrics(p)), rework: prs.map((p) => reworkOf(p, journal?.sent[p.url])), journal });
  const files = remarkFiles(prs);
  const file = join(DATA, "reports", `${key}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, reportText(facts, { files }));
  let url = null;
  let notPublished;
  if (publish) {
    try {
      ensureBranch();
      for (const s of slicesHere) putShared(`${key}/sessions/${s.id}.json`, `${JSON.stringify({ ...s, tokens: null, costUsd: null })}\n`);
      putShared(`${key}/report.md`, reportText(facts, { files, shared: true }));
      url = `https://github.com/${HOME}/blob/${BRANCH}/${key}/report.md`;
    } catch (e) {
      notPublished = String(e.stderr || e.message).trim().slice(0, 300);
    }
  }
  return { ok: true, file, url, ...(notPublished ? { notPublished } : {}), facts };
}

function main() {
  const argv = process.argv.slice(2);
  const publish = argv.includes("--publish");
  const [what] = argv.filter((a) => !a.startsWith("--"));
  if (what === "pending") {
    const done = (key) => {
      const f = join(DATA, "reports", `${key}.md`);
      return existsSync(f) && /^outcome: "(merged|closed)"$/m.test(readFileSync(f, "utf8"));
    };
    const reports = [];
    const open = [];
    for (const key of taskKeys(readSessions()).filter((k) => !done(k))) {
      const r = report(key, false);
      if (!r.ok || !r.facts.outcome) open.push(key);
      else reports.push(publish ? report(key, true) : r);
    }
    return out({ ok: true, reports, open });
  }
  if (!KEY.test(what ?? "")) return out({ ok: false, stop: "usage: report.mjs <KEY> [--publish] | pending [--publish]" }, 1);
  const r = report(what, publish);
  out(r, r.ok ? 0 : 1);
}

try {
  main();
} catch (e) {
  out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
}
