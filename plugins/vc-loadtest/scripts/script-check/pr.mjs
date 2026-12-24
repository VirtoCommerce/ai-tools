// scripts/script-check/pr.mjs — ONE pull request per sprint (D-063, knowledge/harness-rules.md).
//
// The sprint branch loadtest/sprint-<NN-NN> carries everything of the update — script, pages, journeys, step map, pauses,
// carried-over thresholds and the report — and goes to the harness's default branch in one PR. It is opened with
// `node "$VC_RUN" gh pr create -R <repo> --body-file …`, or, when a PR of that branch is already open
// (`gh pr list --head`), its description is updated with `gh pr edit`. The plugin never merges it (the bridge refuses
// `gh pr merge` too). The description is built from the journal (decisions.json) and the branch's classes
// (classifyBranchDiff): the smoke verdict and passedSha, the link to reports/<NN-NN>/script-update.html, the section
// "Critical — owner approval needed", then a short list of the rest. No secret is in any of its inputs.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOAD_TESTS, sprintBranch } from "../lib/branch-rules.mjs";
import { harness, Stop } from "../lib/core.mjs";
import { NEW_HISTORY_LINE } from "./report-html.mjs";
const cell = (v) => String(v ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ");
const limit = (v) => (v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ") : "—");

/** The PR's title. */
export const prTitle = (sprint) => `Load-test script update — sprint ${sprint}`;

/**
 * The PR description, Markdown. Pure.
 * @param {{ decisions: object, classes: object|null, sprint: string, repoUrl?: string|null, phase?: string|null }} input
 */
export function prBody({ decisions: d = {}, classes, sprint, repoUrl = null, phase = null }) {
  const branch = sprintBranch(sprint);
  const c = classes || { changes: [], thresholds: [], delays: [], newOps: [], versions: null };
  const crit = (t) => (c.changes || []).filter((x) => x.class === "critical" && x.critical === t);
  const passed = d.smokes && d.smokes.passedSha;
  const page = `${LOAD_TESTS}reports/${sprint}/script-update.html`;
  const lines = [];
  lines.push(`## Load-test script update — sprint ${sprint}`, "");
  lines.push(passed ? `**Smoke: passed** at \`${String(passed).slice(0, 12)}\` — the official run goes at that sha.` : `**Smoke: not passed** (phase ${phase || d.outcome || "—"}) — no official run until it passes.`);
  lines.push(`**Report:** ${repoUrl ? `[${page}](${repoUrl}/blob/${branch}/${page})` : `\`${page}\``} — the colour before/after page of this update.`, "");
  lines.push("## Critical — owner approval needed", "");
  const v = c.versions;
  const anyCrit = (c.changes || []).some((x) => x.class === "critical") || (c.newOps || []).length;
  if (!anyCrit) lines.push("Nothing: the update changes no step map, page, journey, pause or threshold.", "");
  if (v && v.newHistoryLine) lines.push(`- **loadVersion** \`${v.before.loadVersion ?? v.before.modelVersion}\` → \`${v.after.loadVersion ?? v.after.modelVersion}\` — ${NEW_HISTORY_LINE}.`);
  else if (crit("comparability").some((x) => x.zone !== "variants")) lines.push(`- **The step map changes** — steps and requests do not start a new history line (D-088); the run report marks the operations they touch.`);
  for (const x of crit("comparability").filter((y) => y.zone === "model" && y.path.includes("profileVersion"))) lines.push(`- ${x.detail}`);
  const steps = crit("comparability").filter((x) => x.zone === "step-map" || x.zone === "group-steps");
  if (steps.length) lines.push(`- Step map: ${steps.length} change(s) — ${steps.map((x) => x.detail.split(" — ")[0]).join(", ")} (the page shows each step before and after).`);
  const flow = crit("comparability").filter((x) => x.zone === "pages" || x.zone === "journeys");
  const vars = crit("comparability").filter((x) => x.zone === "variants");
  if (vars.length) lines.push(`- Operation variants (harness Rule 5): ${vars.map((x) => `\`${x.path}\` — ${x.detail.split(" — ")[0]}`).join("; ")} — which series a request lands in.`);
  if (flow.length) lines.push(`- Pages and journeys: ${flow.map((x) => `\`${x.path}\` (${x.kind})`).join(", ")} — the user's path and the requests of each action; the walks' HAR is the evidence.`);
  if (lines[lines.length - 1] !== "") lines.push("");
  const th = (c.thresholds || []).filter((t) => t.action !== "new — unjudged");
  if (th.length) {
    lines.push("### Thresholds (`CRITICAL: thresholds`)", "", "| Profile | Operation | Before | After | Action |", "|---|---|---|---|---|");
    for (const t of th) lines.push(`| ${cell(t.profile)} | ${cell(t.from ? `${t.from} → ${t.op}` : t.op)} | ${cell(limit(t.before))} | ${cell(t.after ? limit(t.after) : "—")} | ${cell(t.action)} |`);
    lines.push("");
  }
  if ((c.newOps || []).length) lines.push(`### New operations without a threshold`, "", `${c.newOps.map((o) => `\`${o}\``).join(", ")} — judged by the overall threshold until a threshold is derived from a clean run.`, "");
  const pauses = (c.delays || []).filter((x) => x.status === "new");
  if (pauses.length) {
    lines.push("### New pauses (`CRITICAL: load`) — estimates, not measured, in `methodology.think` (a new history line)", "", "| Pause | min–max, s |", "|---|---|");
    for (const p of pauses) lines.push(`| \`${cell(p.name)}\` | ${cell(`${p.min ?? "?"}–${p.max ?? "?"}`)} |`);
    lines.push("");
  }
  const load = crit("load").filter((x) => x.zone !== "pauses");
  const sec = crit("security");
  if (load.length || sec.length) {
    lines.push("### Code the run's load or credentials depend on", "");
    for (const x of [...sec.map((y) => ["security", y]), ...load.map((y) => ["load", y])]) lines.push(`- \`CRITICAL: ${x[0]}\` — ${x[1].detail}`);
    lines.push("");
  }
  if (anyCrit) {
    lines.push("**To decide:**");
    if (th.some((t) => t.action.startsWith("renamed"))) lines.push("- keep the carried-over numbers until the first clean run re-derives them?");
    if (pauses.length) lines.push("- do the new pauses keep the run above `verdict.minOrdersPct`?");
    if (flow.length) lines.push("- do the changed pages and journeys follow the storefront's new path?");
    if (v && v.newHistoryLine) lines.push("- the load changes: is a new base (no comparison with the earlier sprints) what you want?");
    if (sec.length) lines.push("- is the change to how the run takes its accounts and password needed?");
    lines.push("");
  }
  lines.push("## Other changes", "");
  const script = (c.changes || []).filter((x) => x.class === "script");
  const files = script.filter((x) => x.zone === "script");
  const count = (k) => files.filter((x) => x.kind === k).length;
  if (files.length) lines.push(`- Script: ${files.length} file(s) — ${count("added")} added, ${count("changed")} changed, ${count("removed")} removed.`);
  for (const x of script.filter((y) => y.zone !== "script")) lines.push(`- ${x.path}: ${x.detail}`);
  const follow = (d.entries || []).filter((e) => e.bin === "follow");
  const findings = (d.entries || []).filter((e) => e.bin === "finding");
  if (follow.length) lines.push(`- Followed from the browser walks: ${follow.length} — ${follow.filter((e) => e.applied === true).length} changed, ${follow.filter((e) => e.applied === false).length} left with a reason.`);
  if (findings.length) lines.push(`- Findings (storefront behaviour the script did not follow): ${findings.length}${findings.some((e) => e.stopsJourney) ? `, ${findings.filter((e) => e.stopsJourney).length} stop the run` : ""}.`);
  if (lines[lines.length - 1] === "") lines.push("- None.");
  lines.push("", "---", "Opened by vc-loadtest `/loadtest-script`. The plugin never merges this PR: the harness's owner reviews and merges it.");
  return `${lines.join("\n")}\n`;
}

/**
 * Open the sprint's PR, or update its description. `gh` runs through the bridge (`run`), injected for the reference
 * cases. Returns { status: "opened" | "updated", number, url, bodyFile }.
 */
export function openOrUpdatePr({ root, repo, base, sprint, body, run }) {
  const branch = sprintBranch(sprint);
  const dir = join(harness.stateDir(root), "pr");
  mkdirSync(dir, { recursive: true });
  const bodyFile = join(dir, `sprint-${sprint}.md`);
  writeFileSync(bodyFile, body);
  const list = run(["gh", "pr", "list", "-R", repo, "--head", branch, "--state", "open", "--json", "number,url"]);
  if (list.code !== 0) throw new Stop(`gh pr list failed: ${(list.stderr || "").trim().split("\n").pop()}`);
  let open = [];
  try { open = JSON.parse(list.stdout || "[]"); } catch { open = []; }
  if (open.length) {
    const e = run(["gh", "pr", "edit", String(open[0].number), "-R", repo, "--body-file", bodyFile]);
    if (e.code !== 0) throw new Stop(`gh pr edit ${open[0].number} failed: ${(e.stderr || "").trim().split("\n").pop()}`);
    return { status: "updated", number: open[0].number, url: open[0].url, bodyFile };
  }
  const c = run(["gh", "pr", "create", "-R", repo, "--base", base, "--head", branch, "--title", prTitle(sprint), "--body-file", bodyFile]);
  if (c.code !== 0) throw new Stop(`gh pr create failed: ${(c.stderr || "").trim().split("\n").pop()}`);
  const url = (c.stdout || "").trim().split("\n").pop();
  return { status: "opened", number: Number((/\/pull\/(\d+)/.exec(url) || [])[1]) || null, url, bodyFile };
}
