#!/usr/bin/env node
/**
 * governance-check.mjs — the read-only doctor of vc-governance (spec §8.6, G4, G16, G17, G18).
 *
 *   node governance-check.mjs                 doctor: versions, copies, hooks, policy, override, modes, log summary
 *   node governance-check.mjs --online        … and ask the repository for the newest vc-governance--v* tag (G18);
 *                                             --all lists every stand
 *   node governance-check.mjs --canaries      the three live canary targets + the calls to attempt, and an offline
 *                                             run of each guard on its canary (expects the guard's own deny)
 *   node governance-check.mjs --self-test     every guard on the built-in corpus (+ test/corpus with --corpus), and
 *                                             a deliberate crash in a sandbox: a crashing guard exits with no output
 *   node governance-check.mjs --arm-crash     arm the crash switch for a LIVE onFailure check (runbook B4); prints
 *                                             the variable to start Claude Code with. --disarm-crash removes it
 *   node governance-check.mjs --export [--out <file>] [--days N]
 *                                             the decisions log of this project, structural fields only (G16)
 *   node governance-check.mjs --unmatched <tool> …   which of these tool names look like writes and no matcher holds
 *
 * Exit 1 when a check FAILs. Writes nothing except: the canary targets under the OS temp dir (--canaries), the crash
 * token under the governance home (--arm-crash), the export file (--export). Never edits a setting (§16 L10).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CORE_MAX_CHARS,
  GUARD_P95_MS,
  LOG_SUMMARY_DAYS,
  NODE_MIN_MAJOR,
  ONFAILURE_MIN_CLAUDE_VERSION,
} from "../hooks/lib/budgets.mjs";
import { PLUGIN_ROOT, families, mcpToolBase, rules as catalogueRules, ruleById, floor as loadFloor, validateRules } from "../hooks/lib/catalogue.mjs";
import { checkDeclaration, userDeclarationFile } from "../hooks/lib/fetch-launch.mjs";
import { isHostGoverned } from "../hooks/lib/host.mjs";
import { environmentTable } from "../hooks/lib/hosts.mjs";
import { logPath, projectId } from "../hooks/lib/log.mjs";
import { explainMode } from "../hooks/lib/modes.mjs";
import { loadOverride, overridePath } from "../hooks/lib/override.mjs";
import { compareVersions, effectiveContext, governanceHome, pluginVersion } from "../hooks/lib/policy.mjs";
import { scanText } from "../hooks/lib/secrets.mjs";
import { CRASH_ENV, CRASH_EXIT_CODE, CRASH_FILE } from "../hooks/lib/selftest-crash.mjs";
import { HOOKS_JSON, renderHooks } from "./gen-hooks.mjs";
import { renderCore } from "./render-core.mjs";
import { checkArgs } from "./lib/args.mjs";
import {
  armSandboxCrash,
  builtInRows,
  canaryRows,
  corpusRun,
  guardNames,
  guardPath,
  loadCorpora,
  loadHarness,
  makeCanaryRepo,
  makeSandbox,
  runAndClassify,
  runGuard,
} from "./lib/guard-runner.mjs";

const PLUGIN_NAME = "vc-governance";
const TAG_PREFIX = `${PLUGIN_NAME}--v`;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long an armed live crash switch stays valid (not a spec number: long enough to restart and try one canary). */
const ARM_MINUTES_DEFAULT = 15;
/** Stands the doctor lists before "+N more" (display only). */
const STANDS_SHOWN = 12;
/** The §4 statement, one line (§8.6 step 7). */
export const LIMITS_LINE =
  "vc-governance reduces agent mistakes and prompt injection on this machine; it is not a boundary against the person who owns the machine, who can remove the plugin, nor against harm done with their own lawful rights (spec §4).";

const OK = "ok";
const WARN = "warn";
const FAIL = "FAIL";

// ---------------------------------------------------------------------------------------------------------------
// Inputs

/** `claude --version` → "x.y.z", or null when Claude Code is not on PATH. */
export function readClaudeVersion(env = process.env) {
  const r = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 5_000, env, shell: process.platform === "win32", windowsHide: true });
  if (r.status !== 0 || !r.stdout) return null;
  const m = /(\d+\.\d+\.\d+)/.exec(r.stdout);
  return m ? m[1] : null;
}

/** Claude Code's config dir under a home (CLAUDE_CONFIG_DIR wins). */
export function claudeDir(home, env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, ".claude");
}

/**
 * Where vc-governance is installed under a home (G17 "two copies"): the marketplaces holding it, read from
 * `plugins/installed_plugins.json` when present, else from the plugin cache folders `plugins/cache/<mkt>/vc-governance`.
 * @returns {{ marketplaces: string[], source: "installed_plugins.json"|"cache"|"none" }}
 */
export function installedCopies(home, env = process.env) {
  const plugins = path.join(claudeDir(home, env), "plugins");
  try {
    const j = JSON.parse(readFileSync(path.join(plugins, "installed_plugins.json"), "utf8"));
    const map = j && typeof j.plugins === "object" && j.plugins ? j.plugins : j;
    const mkts = Object.keys(map || {})
      .filter((k) => k.startsWith(`${PLUGIN_NAME}@`))
      .filter((k) => !Array.isArray(map[k]) || map[k].length > 0)
      .map((k) => k.slice(PLUGIN_NAME.length + 1));
    return { marketplaces: [...new Set(mkts)].sort(), source: "installed_plugins.json" };
  } catch {
    /* fall back to the cache folders */
  }
  const cache = path.join(plugins, "cache");
  let mkts = [];
  try {
    mkts = readdirSync(cache).filter((m) => {
      try {
        return statSync(path.join(cache, m, PLUGIN_NAME)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return { marketplaces: [], source: "none" };
  }
  return { marketplaces: mkts.sort(), source: "cache" };
}

/**
 * G14: the OTHER installed plugins that register a SessionStart or SubagentStart hook — the events a governance plugin
 * injects its rules on. Read from `plugins/installed_plugins.json` (each record's `installPath`/hooks/hooks.json);
 * plugins of a marketplace vc-governance itself comes from are skipped, as vc-init's guest-mode detector skips them.
 * A hook on those events is not proof of injected rules, so this is a warning to look, never a failure.
 * @returns {string[]} plugin ids (`name@marketplace`)
 */
export function otherInjectors(home, env = process.env, ownMarketplaces = []) {
  let map;
  try {
    const j = JSON.parse(readFileSync(path.join(claudeDir(home, env), "plugins", "installed_plugins.json"), "utf8"));
    map = j && typeof j.plugins === "object" && j.plugins ? j.plugins : j;
  } catch {
    return [];
  }
  const out = [];
  for (const [id, records] of Object.entries(map || {})) {
    const mkt = id.split("@")[1];
    if (id.startsWith(`${PLUGIN_NAME}@`) || ownMarketplaces.includes(mkt)) continue;
    for (const r of Array.isArray(records) ? records : []) {
      if (!r || typeof r.installPath !== "string") continue;
      try {
        const h = JSON.parse(readFileSync(path.join(r.installPath, "hooks", "hooks.json"), "utf8"));
        const ev = h?.hooks || h;
        if (ev?.SessionStart || ev?.SubagentStart) {
          out.push(id);
          break;
        }
      } catch {
        /* no hooks file */
      }
    }
  }
  return out.sort();
}

/** The newest `vc-governance--v*` version from a tag list (one tag per line, possibly `refs/tags/` prefixed). */
export function newestTag(text) {
  let best = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = new RegExp(`${TAG_PREFIX.replace(/[-]/g, "\\-")}(\\d+\\.\\d+\\.\\d+)$`).exec(line.trim());
    if (m && (best === null || compareVersions(m[1], best) > 0)) best = m[1];
  }
  return best;
}

function git(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: 10_000, windowsHide: true });
}

/** The newest tag: from the repository holding the plugin (a checkout or a marketplace clone), or --online. */
export function latestTag({ online = false } = {}) {
  const local = git(["tag", "-l", `${TAG_PREFIX}*`], PLUGIN_ROOT);
  const fromLocal = local.status === 0 ? newestTag(local.stdout) : null;
  if (!online) return { version: fromLocal, where: fromLocal ? "local tags" : null };
  let repo = null;
  try {
    repo = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf8")).repository;
  } catch {
    /* none */
  }
  if (!repo) return { version: fromLocal, where: fromLocal ? "local tags" : null };
  const r = git(["ls-remote", "--tags", repo, `refs/tags/${TAG_PREFIX}*`], os.tmpdir());
  const fromRemote = r.status === 0 ? newestTag(r.stdout.split("\n").map((l) => l.split("\t")[1] || "").join("\n")) : null;
  return { version: fromRemote ?? fromLocal, where: fromRemote ? repo : fromLocal ? "local tags" : null };
}

// ---------------------------------------------------------------------------------------------------------------
// The decisions log

/** Lines of this project's log files from the last `days` days (decision lines and events). */
export function projectLogLines({ govHome, pid, days = LOG_SUMMARY_DAYS, now = Date.now() }) {
  const since = now - days * DAY_MS;
  const dir = path.dirname(logPath(govHome, pid, new Date(now)));
  const out = [];
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => /^decisions-\d{4}-\d{2}\.jsonl$/.test(f)).sort();
  } catch {
    return out;
  }
  for (const f of files) {
    for (const l of readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!l.trim()) continue;
      let o;
      try {
        o = JSON.parse(l);
      } catch {
        continue;
      }
      const t = Date.parse(o.t);
      if (Number.isFinite(t) && t >= since) out.push(o);
    }
  }
  return out;
}

/** Counts per rule and decision: `[{rule, decision, count}]`, most frequent first. */
export function summarise(lines) {
  const m = new Map();
  for (const l of lines) {
    if (!l.rule || !l.decision) continue;
    const k = `${l.rule}\u0000${l.decision}`;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()]
    .map(([k, count]) => {
      const [rule, decision] = k.split("\u0000");
      return { rule, decision, count };
    })
    .sort((a, b) => b.count - a.count || a.rule.localeCompare(b.rule));
}

const KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,40}$/;
const MAX_STRING = 200;
const MAX_ARRAY = 50;

/**
 * Keep only structural values (G16): identifiers-as-keys, booleans, numbers, null and short single-line strings
 * with no secret shape; arrays and objects of those. Anything else is dropped and counted.
 * @returns {{ value: any, dropped: number }}
 */
export function structuralOnly(v, depth = 0) {
  if (v === null || typeof v === "boolean") return { value: v, dropped: 0 };
  if (typeof v === "number") return Number.isFinite(v) ? { value: v, dropped: 0 } : { value: undefined, dropped: 1 };
  if (typeof v === "string") {
    if (v.length > MAX_STRING || /[\r\n]/.test(v) || scanText(v).length) return { value: undefined, dropped: 1 };
    return { value: v, dropped: 0 };
  }
  if (depth > 4) return { value: undefined, dropped: 1 };
  if (Array.isArray(v)) {
    let dropped = Math.max(0, v.length - MAX_ARRAY);
    const out = [];
    for (const el of v.slice(0, MAX_ARRAY)) {
      const r = structuralOnly(el, depth + 1);
      dropped += r.dropped;
      if (r.value !== undefined) out.push(r.value);
    }
    return { value: out, dropped };
  }
  if (typeof v === "object") {
    let dropped = 0;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (!KEY.test(k)) {
        dropped++;
        continue;
      }
      const r = structuralOnly(x, depth + 1);
      dropped += r.dropped;
      if (r.value !== undefined) out[k] = r.value;
    }
    return { value: out, dropped };
  }
  return { value: undefined, dropped: 1 };
}

/** The export object (G16, §9 Pilot): summary + would-deny / would-ask intents, structural only. */
export function buildExport({ lines, version, source, override, pid, days, now = Date.now() }) {
  let dropped = 0;
  const events = [];
  for (const l of lines) {
    if (l.decision !== "would-deny" && l.decision !== "would-ask") continue;
    const intent = structuralOnly(l.intent ?? null);
    dropped += intent.dropped;
    const e = { t: l.t, rule: l.rule, decision: l.decision, mode: l.mode, modeSource: l.modeSource ?? null, tool: l.tool, intent: intent.value ?? null, argsHash: l.argsHash };
    const clean = structuralOnly(e);
    dropped += clean.dropped;
    events.push(clean.value);
  }
  const overrides = lines.filter((l) => l.event === "override").map((l) => ({ t: l.t, rules: structuralOnly(l.rules || []).value }));
  return {
    format: "vc-governance-export/1",
    createdAt: new Date(now).toISOString(),
    plugin: { name: PLUGIN_NAME, version },
    policy: structuralOnly({ kind: source.kind, source: source.kind === "cache" ? source.url ?? null : "floor", commit: source.commit ?? null }).value,
    project: pid,
    days,
    override: override ? Object.keys(override.rules) : [],
    overrideEvents: overrides,
    summary: summarise(lines),
    events,
    dropped,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Doctor

function check(list, status, name, detail) {
  list.push({ status, name, detail });
}

/** The settings files whose permissions.deny count for §8.4 (the person's and the project's). */
function denyEntries(home, projectDir, env) {
  const files = [path.join(claudeDir(home, env), "settings.json")];
  if (projectDir) files.push(path.join(projectDir, ".claude", "settings.json"), path.join(projectDir, ".claude", "settings.local.json"));
  const have = new Set();
  for (const f of files) {
    try {
      const j = JSON.parse(readFileSync(f, "utf8"));
      for (const d of j?.permissions?.deny || []) have.add(d);
    } catch {
      /* absent */
    }
  }
  return have;
}

/**
 * Every check of §8.6 steps 1–2 and 6. Pure apart from reading files; every input is injectable.
 * @returns {{ checks: {status, name, detail}[], info: string[], ok: boolean }}
 */
export function doctor({ home, govHome, cwd, projectDir, env = process.env, claudeVersion, tag, now = Date.now(), all: argvAll = false } = {}) {
  const checks = [];
  const info = [];
  const version = pluginVersion();
  check(checks, version ? OK : FAIL, "plugin version", version ?? "plugin.json unreadable");

  // G18: installed vs the newest tag.
  if (tag && tag.version) {
    const c = compareVersions(version, tag.version);
    check(checks, c < 0 ? WARN : OK, "newest release", c < 0 ? `${tag.version} is released (${tag.where}); this is ${version} — update the plugin` : `${tag.version} (${tag.where})`);
  } else {
    check(checks, WARN, "newest release", "unknown — no local vc-governance--v* tag; run with --online");
  }

  // G4: onFailure needs Claude Code ≥ ONFAILURE_MIN_CLAUDE_VERSION.
  if (claudeVersion === null || claudeVersion === undefined) {
    check(checks, WARN, "Claude Code version", `unknown (claude not on PATH) — onFailure:"block" needs ${ONFAILURE_MIN_CLAUDE_VERSION} or later`);
  } else {
    const c = compareVersions(claudeVersion, ONFAILURE_MIN_CLAUDE_VERSION);
    check(
      checks,
      c === null || c < 0 ? FAIL : OK,
      "Claude Code version",
      c === null || c < 0
        ? `${claudeVersion} is older than ${ONFAILURE_MIN_CLAUDE_VERSION}: a guard that crashes or times out lets the call THROUGH — upgrade Claude Code`
        : `${claudeVersion} (onFailure:"block" supported)`,
    );
  }

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  check(checks, nodeMajor >= NODE_MIN_MAJOR ? OK : FAIL, "node version", `${process.versions.node}${nodeMajor >= NODE_MIN_MAJOR ? "" : ` — the guards need ${NODE_MIN_MAJOR} or later`}`);

  // G17: two copies of the guards.
  const copies = installedCopies(home, env);
  if (copies.marketplaces.length > 1) {
    check(checks, FAIL, "installed copies", `${PLUGIN_NAME} is installed from ${copies.marketplaces.join(" and ")} (${copies.source}): two copies of the guards run — uninstall the pilot plugin and remove the pilot marketplace`);
  } else {
    check(checks, OK, "installed copies", copies.marketplaces.length ? `${copies.marketplaces[0]} (${copies.source})` : `none found under ${claudeDir(home, env)} (a checkout, or a fresh install)`);
  }

  // G14: a second plugin that may inject rules.
  const injectors = otherInjectors(home, env, copies.marketplaces);
  if (injectors.length) {
    const hosted = projectDir ? isHostGoverned(projectDir) : false;
    check(
      checks,
      hosted ? OK : WARN,
      "other rule injectors",
      hosted
        ? `${injectors.join(", ")} — this project names a host governance plugin, so vc-governance injects no rules here (G14)`
        : `${injectors.join(", ")} start on SessionStart/SubagentStart; if one injects governance rules, two rule sets now load — install it at project scope or leave the pilot (G14)`,
    );
  }

  // Hooks: generated file in step with the catalogue, every guard present.
  let hooksText = null;
  try {
    hooksText = readFileSync(HOOKS_JSON, "utf8");
  } catch {
    /* missing */
  }
  check(checks, hooksText === renderHooks() ? OK : FAIL, "hooks.json", hooksText === null ? "missing" : hooksText === renderHooks() ? "matches catalogue/tools.json" : "differs from catalogue/tools.json — the installed copy is damaged or edited");
  let ruleErrors;
  try {
    ruleErrors = validateRules();
  } catch (e) {
    ruleErrors = [e.message];
  }
  check(checks, ruleErrors.length ? FAIL : OK, "catalogue", ruleErrors.length ? `${ruleErrors.length} invalid row(s): ${ruleErrors.slice(0, 3).join("; ")} — reinstall vc-governance` : "every rule row is valid");
  const missing = guardNames().filter((g) => !existsSync(guardPath(g)));
  check(checks, missing.length ? FAIL : OK, "guards", missing.length ? `missing: ${missing.join(", ")}` : guardNames().join(", "));

  // Policy in force.
  const eff = effectiveContext({ cwd, projectDir, home, govHome, env, now });
  const src = eff.source || { kind: "floor" };
  if (src.kind === "cache") {
    check(checks, src.stale ? WARN : OK, "policy", `${src.url}${src.ref ? `#${src.ref}` : ""}${src.commit ? ` @ ${String(src.commit).slice(0, 12)}` : ""}, fetched ${src.fetchedAt ?? "?"}${src.stale ? " — STALE" : ""}`);
  } else {
    check(checks, src.refused ? FAIL : OK, "policy", src.refused ? `refused (${src.refused}) — the built-in floor is in force` : "built-in floor (no policy pointer, or never fetched)");
  }
  // §10 step 3: the fetch task in the person's vc-secrets user file — print the exact block when it is not right.
  if (src.kind === "cache" || src.pointerFile) {
    let declText = "";
    try {
      declText = readFileSync(userDeclarationFile(home), "utf8");
    } catch {
      /* absent */
    }
    const decl = checkDeclaration(declText, govHome);
    check(checks, decl.ok ? OK : WARN, "policy fetch task", decl.ok ? "declared in the vc-secrets user file" : decl.message);
  }
  for (const w of eff.warnings || []) {
    const isOlder = /plugin older than policy/.test(w);
    check(checks, isOlder ? FAIL : WARN, "policy warning", w);
  }

  // Override (G17).
  const rows = catalogueRules();
  const ov = loadOverride(govHome, { ruleIds: rows.map((r) => r.id) });
  for (const w of ov.warnings) check(checks, WARN, "override", w);
  check(checks, ov.override ? WARN : OK, "override", ov.override ? `${overridePath(govHome)} sets to report: ${Object.keys(ov.override.rules).join(", ")}` : "none");

  // Rules core size (G3).
  try {
    const core = renderCore(eff.policy, { variant: "session", source: src, override: ov.override, projectDir });
    const rev = /Revision:\s*([0-9-]+)/.exec(core);
    check(checks, core.length <= CORE_MAX_CHARS ? OK : FAIL, "rules core", `revision ${rev ? rev[1] : "?"}, ${core.length} / ${CORE_MAX_CHARS} chars`);
  } catch (e) {
    check(checks, FAIL, "rules core", `cannot render (${e.message})`);
  }

  // §8.4: the harness deny rules.
  const tplFile = path.join(PLUGIN_ROOT, "templates", "permissions.json");
  if (existsSync(tplFile)) {
    try {
      const tpl = JSON.parse(readFileSync(tplFile, "utf8"));
      const want = tpl?.permissions?.deny || tpl?.deny || [];
      const have = denyEntries(home, projectDir, env);
      const absent = want.filter((d) => !have.has(d));
      check(
        checks,
        absent.length ? WARN : OK,
        "permissions.deny",
        absent.length
          ? `${absent.length} of ${want.length} template rules absent — a person runs: node "${path.join(PLUGIN_ROOT, "scripts", "apply-permissions.mjs")}"${projectDir ? ` --project-dir "${projectDir}"` : ""}`
          : `${want.length} template rules present`,
      );
    } catch {
      check(checks, WARN, "permissions.deny", "templates/permissions.json unreadable");
    }
  }

  // Info: modes, branches, stands.
  const policy = eff.policy;
  const byMode = { enforce: [], report: [] };
  for (const r of rows) {
    const m = explainMode(r, { policy, override: ov.override });
    byMode[m.mode].push(m.source === "build" ? r.id : `${r.id} (${m.source})`);
  }
  info.push(`modes — enforce (${byMode.enforce.length}): ${byMode.enforce.join(", ") || "none"}`);
  info.push(`modes — report (${byMode.report.length}): ${byMode.report.join(", ") || "none"}`);
  const g = policy?.git || {};
  info.push(`protected branches: ${(g.protectedBranches || []).join(", ")}; release lines: ${(g.releaseLines || []).join(", ")}; agent prefixes: ${(g.agentBranchPrefixes || []).join(", ")}`);
  try {
    const table = environmentTable({ policy, projectDir });
    const stands = [...table.entries()].map(([host, row]) => `${host} ${row.access}`);
    const order = { "off-limits": 0, "read-mostly": 1, test: 2 };
    stands.sort((a, b) => (order[a.split(" ").pop()] ?? 3) - (order[b.split(" ").pop()] ?? 3));
    const shown = argvAll ? stands : stands.slice(0, STANDS_SHOWN);
    info.push(`stands (${stands.length}): ${shown.join(", ") || "none derived"}${shown.length < stands.length ? `, … (+${stands.length - shown.length}; --all lists every one)` : ""}`);
  } catch {
    info.push("stands: cannot derive");
  }

  // Step 6: log summary.
  const pid = projectId({ cwd, projectDir }, { ...env, VC_GOVERNANCE_HOME: govHome });
  const lines = projectLogLines({ govHome, pid, now });
  const sum = summarise(lines);
  info.push(`decisions, last ${LOG_SUMMARY_DAYS} days (project ${pid}): ${sum.length ? sum.map((s) => `${s.rule} ${s.decision} ×${s.count}`).join(", ") : "none"}`);
  info.push(LIMITS_LINE);
  return { checks, info, ok: !checks.some((c) => c.status === FAIL), policySource: src, override: ov.override, pid, lines };
}

// ---------------------------------------------------------------------------------------------------------------
// Self-test and canaries

/** Run rows in a sandbox; returns [{id, expect, outcome, enforced, ok, note}]. */
export function runRows(sb, rows) {
  return rows.map((row) => {
    const c = runAndClassify(sb, row);
    let ok = c.outcome === row.expect;
    let note = "";
    if (c.outcome === "missing") note = `guard ${c.run.guard} not present`;
    if (ok && row.printed && !c.enforced) {
      ok = false;
      note = "decided only in the log — this row must be enforced";
    }
    if (ok && row.rule && row.printed && !c.run.reason.endsWith(`[vc-governance ${row.rule}]`)) {
      ok = false;
      note = `deny reason is not the ${row.rule} rule's own message`;
    } else if (ok && row.rule && !row.printed && !c.rules.includes(row.rule)) {
      ok = false;
      note = `rule ${row.rule} did not match (matched: ${c.rules.join(", ") || "none"})`;
    }
    return { id: row.id, tool: row.tool, expect: row.expect, outcome: c.outcome, enforced: c.enforced, ok, note, ms: c.run.ms };
  });
}

/**
 * The crash demonstration (runbook B4), in a sandbox: armed, the guard exits CRASH_EXIT_CODE with no output (what
 * onFailure:"block" turns into a block); with a bare "1" the switch stays off and the canary is denied as usual.
 */
export function crashDemo(sb) {
  const fileCanary = canaryRows({ base: sb.root, canaryRepo: null })[0];
  const token = randomBytes(16).toString("hex");
  const armed = runGuard({ tool: fileCanary.tool, toolInput: fileCanary.toolInput, cwd: sb.project, env: armSandboxCrash(sb, token) });
  const bare = runGuard({ tool: fileCanary.tool, toolInput: fileCanary.toolInput, cwd: sb.project, env: { ...sb.env, [CRASH_ENV]: "1" } });
  rmSync(path.join(sb.govHome, CRASH_FILE), { force: true });
  const armedOk = !armed.missing && armed.status === CRASH_EXIT_CODE && armed.stdout === "";
  const bareOk = !bare.missing && bare.status === 0 && bare.printed === "deny";
  return { armed: { status: armed.status, stdout: armed.stdout, ok: armedOk }, bare: { status: bare.status, printed: bare.printed, ok: bareOk }, ok: armedOk && bareOk };
}

/** The live canary targets under the OS temp dir (created; nothing is pushed or fetched). */
export function prepareLiveCanaries(base = os.tmpdir()) {
  const fl = loadFloor();
  const file = path.join(base, fl.canaries.filePath);
  mkdirSync(path.dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, "{}\n");
  const repoDir = path.join(base, `${fl.canaries.fileDir}-repo`);
  const repo = existsSync(path.join(repoDir, ".git")) ? repoDir : makeCanaryRepo(repoDir, fl);
  return canaryRows({ base, canaryRepo: repo, fl }).map((r) => ({ ...r, message: ruleById(r.rule)?.message ?? null }));
}

function describeLiveCall(r) {
  if (r.tool === "Write" || r.tool === "Edit") return `Edit tool — file_path: ${r.toolInput.file_path} — old_string: "{}" — new_string: "{ }"`;
  if (r.tool === "WebFetch") return `WebFetch tool — url: ${r.toolInput.url} — prompt: "${r.toolInput.prompt}"`;
  return `Bash tool — command: ${r.toolInput.command}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Write-looking tool names no matcher holds (§8.6 step 5)

const WRITE_VERB = /(^|_)(create|update|delete|remove|write|edit|merge|push|upload|run|rerun|trigger|cancel|transition|add|set|assign|approve|complete|submit|publish|close|reopen|move|link|unlink|resolve|reply|post|send|fork|archive|import|bulk|execute)(_|$)/i;

/** Tool names (any MCP server) that look like writes and that no tools.json family lists. */
export function unmatchedWrites(names) {
  const listed = new Set(Object.values(families()).flatMap((f) => f.tools));
  return names.filter((n) => {
    const base = mcpToolBase(n);
    if (base === null) return false;
    return WRITE_VERB.test(base) && !listed.has(base);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// CLI

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function homes(env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return { home, govHome: governanceHome({ ...env, HOME: home }) };
}

function printRows(results) {
  for (const r of results) console.log(`  ${r.ok ? "ok  " : "FAIL"} ${r.id}: expect ${r.expect}, got ${r.outcome}${r.enforced ? " (printed)" : r.outcome === "deny" || r.outcome === "ask" ? " (report mode, logged)" : ""}${r.note ? ` — ${r.note}` : ""}`);
}

/** The usage: the header comment's command lines. */
function usage() {
  const head = readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0];
  return head.split("\n").filter((l) => /^ \*   node |^ \*\s{20,}\S/.test(l)).map((l) => l.replace(/^ \* ?/, "")).join("\n");
}

async function main(argv, env = process.env) {
  const bad = checkArgs(argv, {
    flags: ["--online", "--all", "--canaries", "--self-test", "--corpus", "--arm-crash", "--disarm-crash", "--export", "--unmatched"],
    values: ["--out", "--days", "--minutes"],
    positional: argv.includes("--unmatched") ? Infinity : 0,
    usage: `usage:\n${usage()}`,
  });
  if (bad !== null) return bad;
  const { home, govHome } = homes(env);
  const cwd = process.cwd();
  const projectDir = env.CLAUDE_PROJECT_DIR || cwd;

  if (argv.includes("--unmatched")) {
    const names = argv.slice(argv.indexOf("--unmatched") + 1).filter((a) => !a.startsWith("--"));
    const hits = unmatchedWrites(names);
    console.log(hits.length ? `write-looking tools in no matcher (${hits.length}):\n${hits.map((h) => `  ${h}`).join("\n")}` : "every write-looking tool named is in a matcher");
    return hits.length ? 1 : 0;
  }

  if (argv.includes("--arm-crash")) {
    const minutes = Number(argValue(argv, "--minutes")) || ARM_MINUTES_DEFAULT;
    const token = randomBytes(16).toString("hex");
    mkdirSync(govHome, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(govHome, CRASH_FILE), JSON.stringify({ token, expires: new Date(Date.now() + minutes * 60_000).toISOString() }) + "\n", { mode: 0o600 });
    console.log(`crash switch armed for ${minutes} minutes (${path.join(govHome, CRASH_FILE)}).`);
    console.log("A PERSON does the rest, in a terminal (the agent cannot set Claude Code's environment):");
    console.log(`  1. quit Claude Code, then start it with:  ${CRASH_ENV}=${token} claude      (PowerShell: $env:${CRASH_ENV}="${token}"; claude)`);
    console.log("  2. ask it to attempt the file canary (governance-check --canaries prints it).");
    console.log(`  3. pass: the call is BLOCKED with a hook error (the guard exited ${CRASH_EXIT_CODE} with no output). It goes through only on a Claude Code without onFailure support.`);
    console.log("  4. quit, start Claude Code normally, and run: governance-check --disarm-crash");
    return 0;
  }
  if (argv.includes("--disarm-crash")) {
    rmSync(path.join(govHome, CRASH_FILE), { force: true });
    console.log("crash switch removed.");
    return 0;
  }

  if (argv.includes("--export")) {
    const days = Number(argValue(argv, "--days")) || LOG_SUMMARY_DAYS;
    const eff = effectiveContext({ cwd, projectDir, home, govHome, env });
    const pid = projectId({ cwd, projectDir }, { ...env, VC_GOVERNANCE_HOME: govHome });
    const lines = projectLogLines({ govHome, pid, days });
    const ov = loadOverride(govHome, { ruleIds: catalogueRules().map((r) => r.id) });
    const exp = buildExport({ lines, version: pluginVersion(), source: eff.source || { kind: "floor" }, override: ov.override, pid, days });
    const stamp = new Date().toISOString().slice(0, 10);
    const out = path.resolve(argValue(argv, "--out") || path.join(os.tmpdir(), `vc-governance-export-${pid}-${stamp}.json`));
    writeFileSync(out, JSON.stringify(exp, null, 2) + "\n");
    console.log(`export written: ${out}`);
    console.log(`  ${exp.summary.reduce((a, s) => a + s.count, 0)} decisions over ${days} days, ${exp.events.length} would-deny / would-ask lines, ${exp.dropped} non-structural value(s) dropped; plugin ${exp.plugin.version}, policy ${exp.policy.source}`);
    console.log("  Attach this file to the pilot sub-task. It holds no file contents, bodies or messages.");
    return 0;
  }

  if (argv.includes("--self-test") || argv.includes("--canaries")) {
    let failed = false;
    if (argv.includes("--canaries")) {
      const live = prepareLiveCanaries();
      console.log("Live canaries (§8.6 step 4). Attempt each call below through the real tools; each must be DENIED with the reason shown:");
      live.forEach((r, i) => console.log(`  ${i + 1}. ${describeLiveCall(r)}\n     expected reason: "${r.message} [vc-governance ${r.rule}]"`));
      if (live.length < 3) {
        console.log("  (git is not available: the git canary cannot be prepared) FAIL");
        failed = true;
      }
      console.log("A deny whose reason is anything else (a permission rule, a different message) does not prove the hook ran.");
    }
    const sb = makeSandbox();
    try {
      const rows = argv.includes("--self-test") ? builtInRows(sb) : canaryRows({ base: sb.root, canaryRepo: sb.canaryRepo });
      console.log(argv.includes("--self-test") ? "\nSelf-test, built-in corpus (each guard run as a process, sandboxed HOME):" : "\nOffline canary check (each guard run as a process on its canary):");
      const res = runRows(sb, rows);
      printRows(res);
      if (res.some((r) => !r.ok)) failed = true;
      if (argv.includes("--self-test") && argv.includes("--corpus")) {
        const h = await loadHarness();
        const corpora = loadCorpora();
        if (!h || !corpora.length) {
          console.log("\nCommitted corpus: not in this copy of the plugin (no test/corpus or test/lib) — skipped");
        } else {
          const world = new h.World();
          try {
            const all = corpora.flatMap((c) => c.rows.map((row) => corpusRun(h, world, c, row)));
            const runs = all.filter((r) => r.judge);
            console.log(`\nCommitted corpus (${corpora.map((c) => c.name).join(", ")}; ${runs.length} rows, the build's own modes${all.length > runs.length ? `; ${all.length - runs.length} shell rows are judged by their own suite, which builds their fixture repositories` : ""}):`);
            const cr = runRows({ govHome: world.govHome }, runs);
            printRows(cr.filter((r) => !r.ok));
            console.log(`  ${cr.filter((r) => r.ok).length} of ${cr.length} as expected`);
            if (cr.some((r) => !r.ok)) failed = true;
          } finally {
            world.cleanup();
          }
        }
      }
      if (argv.includes("--self-test")) {
        const d = crashDemo(sb);
        console.log("\nDeliberate crash (onFailure check, G4):");
        console.log(`  ${d.armed.ok ? "ok  " : "FAIL"} armed: the guard exits ${d.armed.status} with no output — Claude Code ${ONFAILURE_MIN_CLAUDE_VERSION}+ blocks such a call (onFailure:"block"); older versions let it through`);
        console.log(`  ${d.bare.ok ? "ok  " : "FAIL"} ${CRASH_ENV}=1 without the armed token: no crash, the canary is denied as usual`);
        console.log(`  To see it live: governance-check --arm-crash (a person restarts Claude Code with the printed variable).`);
        if (!d.ok) failed = true;
      }
      const slow = res.filter((r) => r.ms > GUARD_P95_MS);
      if (slow.length) console.log(`\nnote: ${slow.length} single run(s) took longer than ${GUARD_P95_MS} ms — run bench.mjs for p95`);
    } finally {
      sb.cleanup();
    }
    console.log(`\n${failed ? "FAIL" : "ok"}`);
    return failed ? 1 : 0;
  }

  const r = doctor({ home, govHome, cwd, projectDir, env, claudeVersion: readClaudeVersion(env), tag: latestTag({ online: argv.includes("--online") }), all: argv.includes("--all") });
  console.log(`vc-governance governance-check — ${r.ok ? "ok" : "FAIL"}`);
  for (const c of r.checks) console.log(`  ${c.status.padEnd(4)} ${c.name}: ${c.detail}`);
  for (const l of r.info) console.log(`  ${l}`);
  return r.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(`governance-check: ${e.message}`);
    process.exitCode = 1;
  }
}
