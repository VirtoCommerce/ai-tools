// scripts/lib/history.mjs — the run history: the ONE module that knows where it lives (spec §2.4, §7.1; D-016, D-026).
//
// The history is K6_Platform/load-tests/reports/ in the harness repository itself: one folder per sprint, which the
// sprint branch carries and the harness's loadtest-gate merges into main after an official run. Reading is the
// working tree of the harness clone — on a sprint branch it holds every earlier sprint (merged into main before this
// branch began) plus this sprint's own folder. No separate branch, no worktree, no fetch.
//
// Layout:
//   reports/<NN-NN>/run.json         the harness's run.json + the plugin's resetId and stand label
//   reports/<NN-NN>/summary.json     as the harness wrote it
//   reports/<NN-NN>/stand.json       the /loadtest-stand summary (deletions, sales per SKU)
//   reports/<NN-NN>/signatures.json  error signatures with classes (the report computes them)
//   reports/<NN-NN>/verdict.json     the report's verdict (runId, headSha) — the gate reads it
//   reports/<NN-NN>/decisions.json   the sprint's journal (lib/decisions.mjs)
//   reports/<NN-NN>/report.md|.html  the report (report.mjs, lib/report-html.mjs)
//   reports/epochs.json              epochs per user action (lib/epochs.mjs), append-only
//   reports/legacy/<runId>/          the migrated ES history (migrate-legacy.mjs; laid out locally, a person's PR, D-026)
//   reports/pins.json                { lines: { <line>: runId } } — pinned baselines (report --pin; a person's PR, D-024)
// Runs are grouped into LINES by lineKey(run) (§6.1), computed from run.json — the folder says only which sprint.
// Writing a sprint's folder is a commit + push of the sprint branch through the bridge (fix.mjs commitAndPush: the
// branch rules and the oracle check run first); legacy and pins are written and left for a person's PR to main.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SPRINT_RE, sprintOfBranch } from "./branch-rules.mjs";
import { harness, outputRoot, readJson, Stop, writeJson } from "./core.mjs";

export const LEGACY_LINE = "legacy-sprint-closed";
export const LEGACY_DIR = "legacy";
const safe = (s) => String(s ?? "unknown").replace(/[^A-Za-z0-9._-]+/g, "_");

/**
 * The history line a run belongs to (§6.1): only runs with the same profile, profile version, settings-file
 * version and reset id are compared. A migrated legacy run carries `line` itself; a run without a reset id
 * (launched without /loadtest-stand) goes to its own `unknown` line.
 */
export function lineKey(run) {
  if (run.line) return safe(run.line);
  return [safe(run.profile), `pv-${safe(run.profileVersion)}`, `mv-${safe(run.modelVersion)}`, safe(run.resetId || "unknown")].join("__");
}

/** The sprint a run belongs to: the sprint branch it ran on (run.json github.ref), else null. Pure. */
export const sprintOfRun = (run) => sprintOfBranch(run && run.github && run.github.ref) || (run && SPRINT_RE.test(String(run.sprint || "")) ? run.sprint : null);

const defaultGit = (root) => (args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
};

export class History {
  /**
   * @param {{ root?: string, git?: (args: string[]) => {code, stdout, stderr}, push?: (sprint: string, message: string) => object }} opts
   *   push — commits and pushes the sprint branch (report.mjs passes fix.mjs commitAndPush through the bridge)
   */
  constructor({ root = outputRoot(), git = defaultGit(root), push = null } = {}) {
    this.root = root;
    this.dir = join(harness.loadTests(root), "reports");
    this.git = git;
    this.push = push;
  }

  /** Nothing to fetch: the history is the working tree of the branch the clone is on. Kept for the callers. */
  sync() {
    return { local: true, dir: this.dir };
  }

  /** The branch the harness clone is on, and its sprint (null when not a sprint branch). */
  branch() {
    const r = this.git(["rev-parse", "--abbrev-ref", "HEAD"]);
    const b = r.code === 0 ? r.stdout.trim() : null;
    return { branch: b, sprint: sprintOfBranch(b) };
  }

  /** Every run folder: reports/<NN-NN>/ and reports/legacy/<id>/. */
  folders() {
    if (!existsSync(this.dir)) return [];
    const out = [];
    for (const d of readdirSync(this.dir, { withFileTypes: true }).filter((x) => x.isDirectory())) {
      if (SPRINT_RE.test(d.name) && existsSync(join(this.dir, d.name, "run.json"))) out.push(join(this.dir, d.name));
      if (d.name === LEGACY_DIR) for (const l of readdirSync(join(this.dir, d.name), { withFileTypes: true }).filter((x) => x.isDirectory())) out.push(join(this.dir, d.name, l.name));
    }
    return out;
  }

  all() {
    return this.folders().map((d) => this.readFolder(d)).filter((r) => r.run);
  }

  lines() {
    return [...new Set(this.all().map((r) => lineKey(r.run)))].sort();
  }

  /** Every run of a line, oldest first (by startedAt, then runId), each with whatever files it has. */
  runs(line) {
    return this.all()
      .filter((r) => lineKey(r.run) === safe(line))
      .sort((a, b) => String(a.run.startedAt || "").localeCompare(String(b.run.startedAt || "")) || String(a.run.runId).localeCompare(String(b.run.runId)));
  }

  readFolder(dir) {
    const f = (n) => readJson(join(dir, n));
    return { dir, run: f("run.json"), summary: f("summary.json"), stand: f("stand.json"), signatures: f("signatures.json"), verdict: f("verdict.json"), decisions: f("decisions.json") };
  }

  /** The folder of one run id, whatever line it is in, or null. */
  find(runId) {
    const hit = this.all().find((r) => r.run.runId === runId);
    return hit ? { line: lineKey(hit.run), ...hit } : null;
  }

  pinned(line) {
    return (readJson(join(this.dir, "pins.json")) || { lines: {} }).lines?.[safe(line)] ?? null;
  }

  /** Pin a baseline in reports/pins.json — locally, for a person's PR to main; refused on a sprint branch (D-024). */
  pin(line, runId) {
    const { branch, sprint } = this.branch();
    if (sprint) throw new Stop(`${branch} is a sprint branch: a pin is a person's decision and goes to main in their own PR, never with a sprint (D-024) — check out main and pin there`, 3);
    if (!this.runs(line).some((r) => r.run.runId === runId)) throw new Stop(`run ${runId} is not in the history line ${line}`, 3);
    const pins = readJson(join(this.dir, "pins.json")) || { schemaVersion: 1, kind: "vc-loadtest-pins", lines: {} };
    pins.lines[safe(line)] = runId;
    pins.pinnedAt = { ...(pins.pinnedAt || {}), [safe(line)]: new Date().toISOString() };
    writeJson(join(this.dir, "pins.json"), pins);
    return join(this.dir, "pins.json");
  }

  /**
   * Write a run's files: reports/<sprint>/ for a run of a sprint branch, reports/legacy/<runId>/ for a migrated one.
   * `files`: { "run.json": obj, … } — JSON values; a string value is written as it is (report.md, report.html).
   */
  write(run, files, { sprint = null } = {}) {
    const sp = sprint || sprintOfRun(run);
    let dir;
    if (run.line) dir = join(this.dir, LEGACY_DIR, safe(run.runId));
    else if (sp) dir = join(this.dir, sp);
    else throw new Stop(`run ${run.runId} did not run on a sprint branch (github.ref ${JSON.stringify(run.github?.ref ?? null)}) — only a sprint's run goes into the history (spec §3a)`, 3);
    mkdirSync(dir, { recursive: true });
    for (const [name, value] of Object.entries(files)) {
      if (!/^[a-z-]+\.(json|md|html)$/.test(name)) throw new Stop(`the history keeps a run's json, report.md and report.html, not ${name}`, 3);
      if (value === undefined || value === null) continue;
      writeFileSync(join(dir, name), typeof value === "string" ? value : `${JSON.stringify(value, null, 1)}\n`);
    }
    return dir;
  }

  /**
   * One commit of the sprint's report folder and epochs.json on the sprint branch, then its push (through the bridge).
   * Not on a sprint branch (legacy, pins): nothing is committed — the files wait in the working tree for a person's PR.
   */
  commitAndPush(message, { sprint = null } = {}) {
    const here = this.branch();
    const sp = sprint || here.sprint;
    if (!sp || here.sprint !== sp) return { committed: false, pushed: false, note: `written to ${this.dir} on ${here.branch || "?"}, not committed — a person's PR to main carries it (D-024, D-026)` };
    if (!this.push) throw new Stop("no publisher for the sprint branch (History.push) — internal error", 1);
    const r = this.push(sp, message);
    return { committed: true, pushed: true, sha: r.sha, branch: r.branch };
  }
}
