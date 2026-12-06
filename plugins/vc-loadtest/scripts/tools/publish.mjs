#!/usr/bin/env node
// scripts/tools/publish.mjs — the `loadtest-publish` bridge tool (spec §2.4, §7.2).
//
//   node "$VC_RUN" loadtest-publish find-issue --project VCST --sprint 26-20
//   node "$VC_RUN" loadtest-publish comment --key VCST-1 --body-file test-results/<runId>/comment.md [--comment-id N] [--run-id <id>]
//   node "$VC_RUN" loadtest-publish attach --key VCST-1 --file test-results/<runId>/report.html
//
// Jira only, on the host of the profile's tracker.baseUrl (no pin needed — the host is not the caller's), with the
// JIRA_API_TOKEN the bridge injected from the existing jira group. ONE comment per run (.claude/rules/reports.md §0):
// with --run-id the comment must carry the run's marker line; an edit of a comment without it is refused, and a create
// that finds the marker already on the issue amends that comment instead of adding a second one. Files only under
// test-results/ or .vc-loadtest/ of the trusted project (the bridge checked the shape; this checks the real path).
// Prints one JSON line; exit 0 ok, 1 failed, 2 setup, 3 refused.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { createJira, mdToWiki, pinnedOrigin, runMarker } from "../lib/jira.mjs";
import { EX, fail, out, parseArgs, requirePins } from "./guard.mjs";

requirePins("loadtest-publish");
const { verb, flags } = parseArgs(process.argv.slice(2), ["--json"]);
const root = resolve(process.env.VC_FIX_HOME || process.cwd());

let profile = null;
try {
  const p = process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json");
  profile = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
} catch (e) {
  fail(`project-profile.json is not valid JSON (${e.message})`, EX.SETUP);
}
if (!profile) fail("no project-profile.json — run /project-init (vc-init)", EX.SETUP);
// JIRA_EMAIL may sit in the env files: load the project's own env (TEST_ENV, else the profile's loadtest.env), never a fixed name.
const envName = process.env.TEST_ENV || profile.loadtest?.env || null;
if (envName) {
  try {
    const { loadLayeredEnv } = await import("../lib/load-layered-env.mjs");
    loadLayeredEnv(envName);
  } catch {
    /* non-fatal: JIRA_EMAIL may come from the environment */
  }
}
const pin = pinnedOrigin(profile);
if (pin.error) fail(pin.error, EX.SETUP);
const token = process.env.JIRA_API_TOKEN || "";
const email = process.env.JIRA_EMAIL || process.env.JIRA_USER || "";
if (!token) fail("no JIRA_API_TOKEN — it reaches this tool only through the bridge's loadtest-publish task (vc-secrets jira-token); /project-init --check", EX.SETUP);
if (!email) fail("no JIRA_EMAIL — set it in .env.local (an identifier, not a secret)", EX.SETUP);
const jira = createJira({ origin: pin.origin, email, token });

/** A file under test-results/ or .vc-loadtest/ of the project, by its real path. */
function runFile(flag) {
  const rel = flags[flag];
  if (!rel) fail(`${flag} is required`, EX.REFUSED);
  const abs = resolve(root, rel);
  if (!existsSync(abs)) fail(`${flag} ${rel} does not exist under ${root}`);
  const real = realpathSync(abs);
  const inside = ["test-results", ".vc-loadtest"].some((d) => {
    const base = existsSync(join(root, d)) ? realpathSync(join(root, d)) : join(root, d);
    const r = relative(base, real);
    return r && !r.startsWith("..") && !r.startsWith(sep) && !/^[A-Za-z]:/.test(r);
  });
  if (!inside) fail(`${flag} ${rel} is not under test-results/ or .vc-loadtest/`, EX.REFUSED);
  return real;
}

const key = () => {
  const k = flags["--key"];
  if (!/^[A-Z][A-Z0-9]{0,15}-[0-9]{1,8}$/.test(String(k || ""))) fail("--key ABC-123 is required", EX.REFUSED);
  return k;
};

try {
  if (verb === "find-issue") {
    const project = flags["--project"];
    const sprint = flags["--sprint"];
    if (!/^[A-Z][A-Z0-9]{0,15}$/.test(String(project || "")) || !/^[0-9]{2}-[0-9]{2}$/.test(String(sprint || ""))) fail("--project KEY and --sprint NN-NN are required", EX.REFUSED);
    const title = `[QA testing] Load test Sprint ${sprint}`;
    // Text search is fuzzy and ignores the brackets: search the phrase, keep only the exact title (spec §7.2).
    const jql = `project = "${project}" AND summary ~ "\\"Load test Sprint ${sprint}\\"" AND sprint in openSprints() ORDER BY created DESC`;
    const found = await jira.search(jql);
    const issues = found.filter((i) => String(i.summary || "").trim() === title);
    out({ status: "ok", title, count: issues.length, issues, near: found.filter((i) => !issues.includes(i)).slice(0, 5) });
  } else if (verb === "comment") {
    const k = key();
    const body = readFileSync(runFile("--body-file"), "utf8");
    const runId = flags["--run-id"] || null;
    if (runId && !body.includes(runMarker(runId))) fail(`the body has no "${runMarker(runId)}" line — /loadtest-report writes it; refusing to post an unmarked run comment`, EX.REFUSED);
    const wiki = mdToWiki(body);
    let id = flags["--comment-id"] || null;
    if (id) {
      const existing = await jira.getComment(k, id);
      if (runId && !existing.body.includes(runMarker(runId))) fail(`comment ${id} on ${k} is not this run's (no "${runMarker(runId)}") — refusing to overwrite it`, EX.REFUSED);
      await jira.editComment(k, id, wiki);
      out({ status: "ok", action: "updated", key: k, id });
    }
    if (runId) {
      const mine = (await jira.comments(k)).find((c) => c.body.includes(runMarker(runId)));
      if (mine) {
        await jira.editComment(k, mine.id, wiki);
        out({ status: "ok", action: "updated", key: k, id: mine.id, found: "by marker" });
      }
    }
    id = (await jira.addComment(k, wiki)).id;
    out({ status: "ok", action: "created", key: k, id });
  } else if (verb === "attach") {
    const k = key();
    const attached = await jira.attach(k, runFile("--file"));
    out({ status: "ok", key: k, attachments: attached });
  } else {
    fail(`unknown verb ${JSON.stringify(verb)} (find-issue, comment, attach)`, EX.REFUSED);
  }
} catch (e) {
  fail(e?.message || String(e));
}
