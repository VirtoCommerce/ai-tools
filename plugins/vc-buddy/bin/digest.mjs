#!/usr/bin/env node
// The operator's tasks in one compact view (skills/task/digest.md).
//   digest.mjs --jira <file.json> [--lang en|ru]
// --jira: { "tasks": [ <one task as task-status.mjs --jira takes it, plus its "key"> ] }, the operator's open tasks
// the agent read through the Atlassian connector. Runs each task's status and prints { ok, text, tasks }: only where
// each task stands, no moves. Reads only.
import { existsSync, readFileSync } from "node:fs";
import { digestText } from "../lib/task-status.mjs";
import { taskStatus } from "./task-status.mjs";

const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};

function main() {
  const argv = process.argv.slice(2);
  const get = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const file = get("jira");
  if (!file || !existsSync(file)) return out({ ok: false, stop: "usage: digest.mjs --jira <file.json> [--lang en|ru]" }, 1);
  const lang = get("lang") === "ru" ? "ru" : "en";
  const tasks = (JSON.parse(readFileSync(file, "utf8")).tasks ?? []).filter((x) => /^[A-Z][A-Z0-9]+-\d+$/.test(String(x?.key ?? "")));
  const results = tasks.map((jira) => {
    try {
      return { key: jira.key, ...taskStatus({ key: jira.key, jira, lang }) };
    } catch (e) {
      return { key: jira.key, error: String(e.stderr || e.message).trim().slice(0, 300) };
    }
  });
  const items = results.map((r, i) => r.digest ?? { key: r.key, title: tasks[i].about || tasks[i].title, url: tasks[i].url ?? null, status: tasks[i].status ?? null, error: true });
  const { text } = digestText({ items, lang });
  out({
    ok: true,
    text,
    tasks: results.map((r) => (r.error ? { key: r.key, error: r.error } : { key: r.key, failedChecks: r.failedChecks })),
  });
}

try {
  main();
} catch (e) {
  out({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 500) }, 3);
}
