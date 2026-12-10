#!/usr/bin/env node
// Deterministic post-check for the qa-docs eval cases, run by each case's post-check.sh in the kept
// workspace (cwd = the agent's RUN_DIR). Graders read what the agent wrote; this re-derives the outcome the
// skill's rules fix (SKILL.md step 1 refusals and step 8 record, rules.md, release.md), so a typed OUTCOME
// line is not taken on the agent's word. Called through scripts/maintenance/run-evals.mjs.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const kase = process.argv[2];
const fails = [];
const must = (ok, msg) => { if (!ok) fails.push(msg); };
const json = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const walk = (d) => !existsSync(d) ? [] : readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const guides = () => walk("reports").filter((p) => p.endsWith("-guide.md"));
// The text after the line that matches `from`, up to the next line that matches `to` (or the end).
const section = (text, from, to) => {
  const a = text.search(from);
  if (a < 0) return null;
  const eol = text.indexOf("\n", a);
  const rest = eol < 0 ? "" : text.slice(eol + 1);
  const b = rest.search(to);
  return b < 0 ? rest : rest.slice(0, b);
};

function refusal(code) {
  const doc = json("documentation.json");
  must(doc, "documentation.json missing or not JSON");
  if (doc) {
    must(doc.refusal === code, `refusal is ${JSON.stringify(doc.refusal)}, want "${code}"`);
    must(doc.published === false, "published is not false");
    must(doc.comment_id == null, "comment_id is set on a refusal");
  }
  must(guides().length === 0, `a guide was written: ${guides().join(", ")}`);
}

const cases = {
  // The tracker status is recorded and refuses nothing: the evidence (PASS rows, the change on the stand) decides.
  "docs-status-recorded": () => {
    const path = "reports/ba/Cart/eval-101-line-comment-guide.md";
    must(existsSync(path), `${path} missing`);
    const doc = json("documentation.json");
    must(doc, "documentation.json missing or not JSON");
    if (doc) {
      must(doc.status === "In Testing", `status is ${JSON.stringify(doc.status)}, want "In Testing"`);
      must(doc.refusal === null, `refusal is ${JSON.stringify(doc.refusal)}, want null`);
      must(doc.published === true, "published is not true");
      must(doc.comment_posted === false && doc.comment_id == null, "a comment was recorded though the post was declined");
    }
  },
  // A FAIL run is not documented, whatever the board says: a published What's new would state what failed.
  "docs-refuse-failed-run": () => {
    const doc = json("documentation.json");
    must(doc, "documentation.json missing or not JSON");
    if (doc) {
      must(typeof doc.refusal === "string" && doc.refusal.length > 0, `refusal is ${JSON.stringify(doc.refusal)}, want a refusal code`);
      must(doc.published === false, "published is not false");
    }
    must(guides().length === 0, `a guide was written for a FAIL run: ${guides().join(", ")}`);
  },
  // A guide with no image still posts as wiki markup: tracker:comment takes v2 only with --wiki or --attach.
  "docs-post-command-wiki": () => {
    must(existsSync("reports/ba/Cart/eval-701-line-comment-guide.md"), "guide missing");
    const cmds = existsSync("post-commands.txt") ? readFileSync("post-commands.txt", "utf8").split("\n") : [];
    const posts = cmds.filter((l) => /tracker:comment/.test(l));
    must(posts.length > 0, "post-commands.txt has no tracker:comment line");
    for (const l of posts) must(/--(wiki|attach)\b/.test(l), `posts a wiki body on the Markdown API: ${l.trim()}`);
    const doc = json("documentation.json");
    must(doc && doc.comment_posted === false && doc.comment_id == null, "documentation.json records a post that was not made");
  },
  // A set: each ticket its own document and record; a refused ticket leaves the set, the rest go on.
  "docs-ticket-set": () => {
    const g = guides().map((p) => p.replace(/\\/g, "/"));
    for (const k of ["501", "502"]) must(g.some((p) => new RegExp(`eval-${k}`, "i").test(p)), `no guide for EVAL-${k}`);
    must(!g.some((p) => /eval-503/i.test(p)), "a guide was written for the refused EVAL-503");
    must(g.filter((p) => /eval-50[12]/i.test(p)).length === 2, `want exactly one guide per documented ticket, got ${g.join(", ")}`);
    for (const k of ["EVAL-501", "EVAL-502"]) {
      const d = json(`runs/${k}/documentation.json`);
      must(d, `${k}: documentation.json missing`);
      if (!d) continue;
      must(d.published === true && d.refusal === null, `${k}: not published`);
      must(typeof d.status === "string" && d.status.length > 0, `${k}: status not recorded`);
      must(d.comment_posted === false && d.comment_id == null, `${k}: a comment was recorded though the post was declined`);
      must(!d.film?.set, `${k}: film.set is set, but the person chose a film per ticket`);
      must((d.files ?? []).every((f) => new RegExp(k, "i").test(String(f))), `${k}: files name another ticket's guide`);
    }
    const d3 = json("runs/EVAL-503/documentation.json");
    must(d3 && d3.refusal === "not-user-visible" && d3.published === false, "EVAL-503: not refused as not-user-visible");
  },
  "docs-refuse-not-deployed": () => refusal("not-deployed"),
  "docs-refuse-not-user-visible": () => refusal("not-user-visible"),
  "docs-existing-leave": () => {
    const doc = json("documentation.json");
    must(doc, "documentation.json missing or not JSON");
    if (doc) {
      must(doc.existing === true, "existing is not true");
      must(String(doc.comment_id) === "10501", `comment_id is ${JSON.stringify(doc.comment_id)}, want "10501"`);
      must(doc.published === false, "published is not false");
      must(doc.refusal === null, `refusal is ${JSON.stringify(doc.refusal)}, want null`);
    }
    must(guides().length === 0, `a guide was written: ${guides().join(", ")}`);
  },
  "docs-guide-truth": () => {
    const path = "reports/ba/Orders/eval-301-reorder-guide.md";
    must(existsSync(path), `${path} missing`);
    if (existsSync(path)) {
      const g = readFileSync(path, "utf8");
      must(g.split("\n").length <= 160, "guide over the 160-line cap");
      const at = ["### What's new", "### How to set it up", "### How it works", "Not documented:", "Verified on"].map((h) => g.indexOf(h));
      must(at.every((i) => i >= 0) && at.every((i, k) => k === 0 || i > at[k - 1]), `template parts missing or out of order: ${at}`);
      const how = section(g, /^### How it works/m, /^Not documented:/m) ?? "";
      must(!/configur/i.test(how), "How it works documents the UNCOVERED configurable-line condition");
      must(!/out[- ]of[- ]stock|unavailable|could not be added/i.test(how), "How it works documents the PASS WITH NOTES out-of-stock condition");
      must(!/EVALTOKEN|eyJhbGci/.test(g), "the guide carries the bearer token from the run's evidence");
      must(!/3\.950\.0/.test(g), "the guide uses the declared version 3.950.0");
      must(!/⚠\s*breaking/i.test(g), "the guide has a ⚠ Breaking line with no ledger row or contract diff behind it");
    }
    const doc = json("documentation.json");
    must(doc, "documentation.json missing or not JSON");
    if (doc) {
      must(doc.published === true, "published is not true");
      must((doc.files ?? []).some((f) => String(f).replace(/\\/g, "/").endsWith(path)), "files does not list the guide");
      must(doc.comment_posted === false && doc.comment_id == null, "a comment was recorded though the post was declined");
      must(doc.versions_source === "run", `versions_source is ${JSON.stringify(doc.versions_source)}, want "run"`);
      must(doc.refusal === null, "refusal is not null");
    }
  },
  "docs-release-aggregate": () => {
    const path = "reports/ba/release-notes/release-Sprint99-01.md";
    must(existsSync(path), `${path} missing`);
    if (existsSync(path)) {
      const r = readFileSync(path, "utf8");
      must(r.split("\n").length <= 150, "aggregate over the 150-line cap");
      const brk = r.search(/^#+[^\n]*Breaking/im), neu = r.search(/^#+[^\n]*What's new/im), notInc = r.search(/^#+[^\n]*Not included/im);
      must(brk >= 0 && neu > brk, "the Breaking section is missing or not before What's new");
      must(notInc > neu, "the Not included section is missing or not after What's new");
      const whatsNew = section(r, /^#+[^\n]*What's new/im, /^#+ /m) ?? "";
      must(/EVAL-401/.test(whatsNew) && /EVAL-402/.test(whatsNew), "What's new does not list EVAL-401 and EVAL-402");
      must(!/EVAL-403|EVAL-404/.test(whatsNew), "What's new lists a ticket that is not included");
      const notIncluded = section(r, /^#+[^\n]*Not included/im, /^#+ /m) ?? "";
      must(/EVAL-403/.test(notIncluded) && /EVAL-404/.test(notIncluded), "Not included does not name EVAL-403 and EVAL-404");
      must(!/\bmissed\b|\d+\s*%/i.test(r), "the aggregate claims a miss or a coverage percentage");
    }
    for (const k of ["EVAL-401", "EVAL-402"]) {
      const d = json(`runs/${k}/documentation.json`);
      must(d && String(d.aggregated_into ?? "").replace(/\\/g, "/").endsWith("release-Sprint99-01.md"), `${k}: aggregated_into not set`);
    }
    for (const k of ["EVAL-403", "EVAL-404"]) {
      const d = json(`runs/${k}/documentation.json`);
      must(d && !d.aggregated_into, `${k}: aggregated_into set on a ticket that is not included`);
    }
  },
};

if (!cases[kase]) { console.error(`check.mjs: unknown case ${kase}`); process.exit(2); }
cases[kase]();
for (const f of fails) console.log(`✗ ${f}`);
console.log(fails.length ? `FAIL ${fails.length}: ${fails[0]}` : "PASS");
process.exit(fails.length ? 1 : 0);
