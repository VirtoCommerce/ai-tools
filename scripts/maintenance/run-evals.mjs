#!/usr/bin/env node
// run-evals.mjs — runs one `claude plugin eval` suite with the flags this repo's suites need, then
// re-checks each run's output with the case's own `post-check.sh` (a deterministic script run in the
// kept workspace). A grader reads what the agent wrote; post-check re-derives what the skill's own gate
// says about it, so a typed "GATE: PASS" is not taken on the agent's word.
//
//   npm run evals -- <suite-dir> [--case <name>] [--runs N] [--max-cost-usd N] [--keep]
//
// <suite-dir> is a skill folder holding evals/ (harness-requirements.md §Eval suites says why a skill
// folder, not a plugin). Prints one line per run and exits 1 if any grader score < 1 or any post-check
// fails. Workspaces are removed afterwards unless --keep.
import "../lib/sync-stdio.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, mkdtempSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
const suite = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!suite || !existsSync(join(suite, "evals"))) {
  console.error("usage: npm run evals -- <skill-dir with evals/> [--case <name>] [--runs N] [--max-cost-usd N] [--keep]");
  process.exit(2);
}
const out = mkdtempSync(join(tmpdir(), "evals-"));
const args = ["plugin", "eval", suite, "--runs", opt("runs", "1"), "--ablation", "none", "--trust-plugin", "--no-publish",
  "--keep-temp", "--scaffold", "--allow-tools", "Bash", "Write", "Edit", "--max-cost-usd", opt("max-cost-usd", "10"), "--output-dir", out];
if (opt("case")) args.push("--case", opt("case"));
const ev = spawnSync("claude", args, { stdio: "inherit" });
const aggPath = join(out, "aggregate-result.json");
if (!existsSync(aggPath)) { console.error(`run-evals: no aggregate-result.json (claude exited ${ev.status})`); process.exit(2); }

let bad = 0;
for (const c of JSON.parse(readFileSync(aggPath, "utf8")).cases ?? []) {
  const post = resolve(suite, "evals", c.name, "post-check.sh");
  for (const [i, run] of (c.arms?.with ?? []).entries()) {
    const root = run.tracePath ? dirname(dirname(run.tracePath)) : null;
    const cwd = root && join(root, "home", "cwd");
    let gate = "—";
    if (existsSync(post)) {
      if (!cwd || !existsSync(cwd)) gate = "NO-WORKSPACE";
      else {
        const r = spawnSync("bash", [post], { cwd, encoding: "utf8" });
        gate = r.status === 0 ? "PASS" : `FAIL ${(r.stdout + r.stderr).trim().split("\n").pop()}`;
      }
    }
    const ok = run.score === 1 && (gate === "PASS" || gate === "—");
    if (!ok) bad++;
    console.log(`${ok ? "✓" : "✗"} ${c.name} #${i + 1} score ${run.score} post-check ${gate}`);
    if (root && !argv.includes("--keep")) rmSync(root, { recursive: true, force: true });
  }
}
console.log(`report: ${join(out, "report.html")}`);
process.exit(bad ? 1 : 0);
