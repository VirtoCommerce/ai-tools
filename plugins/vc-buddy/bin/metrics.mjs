#!/usr/bin/env node
// The factory's numbers from GitHub, for the pull requests labelled ai-factory (skills/factory/SKILL.md).
//   metrics.mjs [--since <YYYY-MM-DD>] [--jira <file.json>] [--lang en|ru]
//   metrics.mjs --keys [--since <YYYY-MM-DD>]   only the ticket keys those pull requests name, for --jira
// --since: pull requests created on or after it (default: 28 days ago). --jira: { "<KEY>": "<the ticket's created
// time>" } for the ticket-to-PR time, read by the agent through the Atlassian connector. Prints { ok, text, summary,
// prs }. Reads only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { metricsText, PR_QUERY, prMetrics, reworkTrend, summarize } from "../lib/metrics.mjs";
import { join, dirname } from "node:path";
import { reportNumbers } from "../lib/report.mjs";
import { statePath } from "../lib/state.mjs";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};
const KEY = /\b[A-Z][A-Z0-9]+-\d+\b/;
const FACTORY = /^chore\(factory\)/i;

// The task's report: the shared one, else this computer's own (bin/report.mjs).
function readReport(key) {
  try {
    return gh("api", `repos/VirtoCommerce/ai-tools/contents/${key}/report.md?ref=vc-buddy-reports`, "-H", "Accept: application/vnd.github.raw");
  } catch {
    const file = join(dirname(statePath()), "reports", `${key}.md`);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  }
}

function main() {
  const argv = process.argv.slice(2);
  const get = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const since = get("since") ?? new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return out({ ok: false, stop: "usage: metrics.mjs [--since YYYY-MM-DD] [--jira <file>] [--lang en|ru]" }, 1);
  const jira = get("jira") && existsSync(get("jira")) ? JSON.parse(readFileSync(get("jira"), "utf8")) : {};
  // The factory's own rule changes (chore(factory): …) are about the factory, not its work.
  const hits = JSON.parse(gh("search", "prs", "--owner", "VirtoCommerce", "--label", "ai-factory", "--created", `>=${since}`, "--limit", "200", "--json", "repository,number,title")).filter((h) => !FACTORY.test(h.title));
  if (argv.includes("--keys")) return out({ ok: true, since, keys: [...new Set(hits.map((h) => h.title.match(KEY)?.[0]).filter(Boolean))] });
  const prs = [];
  const unread = [];
  for (const h of hits) {
    const [o, r] = h.repository.nameWithOwner.split("/");
    const node = JSON.parse(gh("api", "graphql", "-f", `query=${PR_QUERY}`, "-F", `o=${o}`, "-F", `r=${r}`, "-F", `n=${h.number}`))?.data?.repository?.pullRequest;
    if (!node) {
      unread.push(`${h.repository.nameWithOwner}#${h.number}`);
      continue;
    }
    const key = String(node.title).match(KEY)?.[0];
    prs.push(prMetrics(node, { ticketCreated: key ? (jira[key] ?? null) : null }));
  }
  const keys = [...new Set(hits.map((h) => h.title.match(KEY)?.[0]).filter(Boolean))];
  const summary = { ...summarize(prs), rework: reworkTrend(keys.map(readReport).filter(Boolean).map(reportNumbers)) };
  out({ ok: true, text: metricsText(summary, { since, lang: get("lang") === "ru" ? "ru" : "en" }), summary, prs, unread });
}

try {
  main();
} catch (e) {
  out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
}
