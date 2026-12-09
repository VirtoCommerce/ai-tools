#!/usr/bin/env node
/**
 * `npm run harness:check` — the computational sensor for the harness requirements
 * (`.claude/knowledge/agents/harness-requirements.md`). Each HR-* check DERIVES its status from the
 * checkout; what it looks at is declared in `config/harness.json`, never in this file.
 *
 * Known gaps are recorded in `scripts/maintenance/.harness-baseline.json` and MAY ONLY SHRINK:
 *   - a gap that is in the baseline is reported as KNOWN and does not fail the run;
 *   - a gap that is NOT in the baseline fails the run (exit 1) — a new violation;
 *   - a baseline entry that is no longer a gap must be removed: `--update-baseline` rewrites the file
 *     with the current gaps, and refuses (exit 2) if that would ADD an entry.
 *
 * Usage:
 *   npm run harness:check                      # table, exit 0 / 1
 *   npm run harness:check -- --json            # one JSON object on stdout
 *   npm run harness:check -- --update-baseline # record a shrink (never a growth)
 *
 * Exit codes: 0 conformant or only known gaps · 1 a new gap · 2 refused (baseline growth, bad config).
 */
import "../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import { readFileSync, existsSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BASELINE = join(ROOT, "scripts", "maintenance", ".harness-baseline.json");
const args = new Set(process.argv.slice(2));

const read = (p) => readFileSync(join(ROOT, p), "utf8");
const exists = (p) => existsSync(join(ROOT, p));
const readJson = (p) => JSON.parse(read(p));

let cfg;
try {
  cfg = readJson("config/harness.json");
} catch (e) {
  console.error(`harness:check: cannot read config/harness.json — ${e.message}`);
  process.exit(2);
}

/** Every hook command string declared by a settings.json or a plugin hooks.json. */
function hookCommands(file) {
  const j = readJson(file);
  const out = [];
  for (const [event, groups] of Object.entries(j.hooks || {})) {
    for (const g of groups) for (const h of g.hooks || []) if (h.command) out.push({ event, command: h.command });
  }
  return out;
}

/** The first `.mjs`/`.js` path a hook command runs, resolved against the repo. */
function hookScript(command, file) {
  const m = command.match(/"([^"]+\.(?:mjs|js))"|(\S+\.(?:mjs|js))/);
  if (!m) return null;
  let p = m[1] || m[2];
  if (p.includes("${CLAUDE_PLUGIN_ROOT}")) p = p.replace("${CLAUDE_PLUGIN_ROOT}", dirname(dirname(file)));
  p = p.replace("$CLAUDE_PROJECT_DIR/", "").replace("${CLAUDE_PROJECT_DIR}/", "");
  return p;
}

const pluginDirs = readdirSync(join(ROOT, "plugins"))
  .filter((d) => statSync(join(ROOT, "plugins", d)).isDirectory() && exists(`plugins/${d}/.claude-plugin/plugin.json`));
const hookFiles = [".claude/settings.json", ...pluginDirs.map((d) => `plugins/${d}/hooks/hooks.json`).filter(exists)];

const results = [];
/** @param {string} id @param {string} title @param {string[]} gaps @param {object} [extra] */
const record = (id, title, gaps, extra = {}) => results.push({ id, title, gaps, ...extra });

// HR-01 — the always-loaded tier stays a map: at or under the target size.
{
  const files = [...cfg.alwaysLoaded.files];
  for (const d of cfg.alwaysLoaded.dirs) for (const f of readdirSync(join(ROOT, d))) if (f.endsWith(".md")) files.push(`${d}/${f}`);
  const chars = files.reduce((n, f) => n + read(f).length, 0);
  const target = cfg.alwaysLoaded.targetChars;
  // The gap id carries no number, so an edit does not rename it; growth is caught by the baseline's ceiling below.
  record("HR-01", "Always-loaded tier is a map, not an encyclopedia", chars > target ? ["always-loaded-over-target"] : [], { measured: { chars, target } });
}

// HR-03 — every registered hook runs a file that exists.
{
  const gaps = [];
  for (const f of hookFiles) for (const { event, command } of hookCommands(f)) {
    const s = hookScript(command, f);
    if (s && !exists(s)) gaps.push(`hook-missing:${f}:${event}:${s}`);
  }
  record("HR-03", "Every registered hook runs a file that exists", gaps);
}

// HR-04 — a duplicated file is byte-identical with its source.
{
  const gaps = [];
  for (const { source, copy } of cfg.mirrors) {
    if (!exists(source)) { gaps.push(`mirror-source-missing:${source}`); continue; }
    if (!exists(copy)) continue; // copy removed: the duplication is gone, which is conformant
    if (read(source) !== read(copy)) gaps.push(`mirror-diverged:${copy}`);
  }
  record("HR-04", "Duplicated files are identical to their source", gaps);
}

// HR-05 — every distributed plugin that ships skills has a behavioural eval suite.
{
  const gaps = [];
  for (const d of pluginDirs) {
    const skills = exists(`plugins/${d}/skills`) && readdirSync(join(ROOT, "plugins", d, "skills")).length > 0;
    if (!skills) continue;
    // A suite lives at plugins/<p>/evals/ or, for a skill evaluated on its own, plugins/<p>/skills/<s>/evals/.
    const casesIn = (ev) => (existsSync(ev) ? readdirSync(ev).filter((c) => c !== "results" && existsSync(join(ev, c, "prompt.md"))) : []);
    const skillsDir = join(ROOT, "plugins", d, "skills");
    const cases = [
      ...casesIn(join(ROOT, "plugins", d, "evals")),
      ...readdirSync(skillsDir).flatMap((s) => casesIn(join(skillsDir, s, "evals"))),
    ];
    if (cases.length === 0) gaps.push(`no-evals:plugins/${d}`);
  }
  record("HR-05", "Every plugin with skills has a behavioural eval suite", gaps);
}

// HR-06 — every doer agent has an independent reviewer agent.
{
  const gaps = [];
  for (const { doer, reviewer } of cfg.doerReviewer) {
    if (!exists(doer)) gaps.push(`doer-missing:${doer}`);
    if (!exists(reviewer)) gaps.push(`reviewer-missing:${reviewer}`);
  }
  record("HR-06", "Every doer agent has an independent reviewer", gaps);
}

// HR-07 — the telemetry collector is registered exactly once, by its owner.
{
  const owners = hookFiles.filter((f) => hookCommands(f).some(({ command }) => command.includes(cfg.collector.script)));
  const gaps = [];
  if (!owners.includes(cfg.collector.owner)) gaps.push(`collector-unregistered:${cfg.collector.owner}`);
  for (const o of owners) if (o !== cfg.collector.owner) gaps.push(`collector-double:${o}`);
  record("HR-07", "Telemetry collector registered exactly once", gaps);
}

// HR-08 — the memory loop is wired: the kb server is enabled and its Stop flush is registered.
{
  const s = readJson(".claude/settings.json");
  const gaps = [];
  if (!(s.enabledMcpjsonServers || []).includes(cfg.memory.mcpServer)) gaps.push(`memory-server-off:${cfg.memory.mcpServer}`);
  if (!hookCommands(".claude/settings.json").some(({ event, command }) => event === "Stop" && command.includes(cfg.memory.stopHook))) gaps.push(`memory-flush-unregistered:${cfg.memory.stopHook}`);
  record("HR-08", "Memory loop (kb) is wired", gaps);
}

// ── baseline ratchet ──────────────────────────────────────────────────────────────────────────────
const current = results.flatMap((r) => r.gaps).sort();
const saved = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
const baseline = saved.known || [];
const alwaysLoaded = results.find((r) => r.id === "HR-01").measured.chars;
// HR-01 ratchet: while over target, the always-loaded tier may not grow past the recorded ceiling.
const ceiling = saved.alwaysLoadedCeiling ?? Infinity;
if (alwaysLoaded > ceiling) {
  const r = results.find((x) => x.id === "HR-01");
  r.gaps.push(`always-loaded-grew:${alwaysLoaded}>${ceiling}`);
  current.push(`always-loaded-grew:${alwaysLoaded}>${ceiling}`);
}

if (args.has("--update-baseline")) {
  // The first run records the gaps that exist today; every later run may only remove entries.
  const added = current.filter((g) => !baseline.includes(g));
  if (added.length && existsSync(BASELINE)) {
    console.error(`harness:check: refused — the baseline may only shrink; new gaps: ${added.join(", ")}`);
    process.exit(2);
  }
  const known = current.filter((g) => !g.startsWith("always-loaded-grew:"));
  const newCeiling = Math.min(alwaysLoaded, ceiling);
  writeFileSync(BASELINE, JSON.stringify({ $comment: "Known harness gaps (npm run harness:check). May only shrink: fix a gap, then npm run harness:check -- --update-baseline. alwaysLoadedCeiling: the always-loaded tier may not grow past it while over target.", alwaysLoadedCeiling: newCeiling, known }, null, 2) + "\n");
  console.log(`harness:check: baseline rewritten (${baseline.length} → ${current.length})`);
  process.exit(0);
}

const fresh = current.filter((g) => !baseline.includes(g));
const stale = baseline.filter((g) => !current.includes(g));
for (const r of results) {
  r.status = r.gaps.length === 0 ? "PASS" : r.gaps.every((g) => baseline.includes(g)) ? "KNOWN" : "FAIL";
}

if (args.has("--json")) {
  console.log(JSON.stringify({ ok: fresh.length === 0, results, fresh, stale }));
} else {
  for (const r of results) {
    console.log(`${r.status.padEnd(5)} ${r.id}  ${r.title}${r.measured ? `  (${r.measured.chars}/${r.measured.target} chars)` : ""}`);
    for (const g of r.gaps) console.log(`        ${baseline.includes(g) ? "known" : "NEW  "} ${g}`);
  }
  if (stale.length) console.log(`\nFixed since the baseline — run \`npm run harness:check -- --update-baseline\`:\n  ${stale.join("\n  ")}`);
  if (fresh.length) console.log(`\n${fresh.length} new gap(s). Fix them; the baseline only shrinks.`);
}
process.exit(fresh.length ? 1 : 0);
