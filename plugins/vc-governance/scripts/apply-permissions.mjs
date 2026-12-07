#!/usr/bin/env node
/**
 * apply-permissions.mjs — the harness layer (spec §8.4): add vc-governance's deny rules to a project's
 * `.claude/settings.local.json` `permissions.deny`. ADD-ONLY: it appends the exact strings that are missing, keeps the
 * existing array and its order, and never removes or rewrites a rule (the same merge as vc-init's
 * `skills/project-init/lib/permissions.mjs` mergeDenyRules, copied: plugins are self-contained, plugins/CLAUDE.md).
 *
 * The rules: `templates/permissions.json` `deny`, then one `WebFetch(domain:<host>)` per off-limits host (G12) of the
 * policy in force for the project and its env files (hosts.mjs). The person runs it — the agent cannot write the file
 * through a file tool (G11) — and governance-check prints the command:
 *
 *   node <plugin>/scripts/apply-permissions.mjs [--project-dir <dir>] [--settings <file>] [--check] [--json]
 *
 *   --project-dir  the project (default: CLAUDE_PROJECT_DIR, else the current directory)
 *   --settings     the settings file (default: <project-dir>/.claude/settings.local.json)
 *   --check        write nothing; exit 1 and list the missing rules when any is missing
 *   --json         one JSON object on stdout
 *
 * Exit: 0 done (or nothing missing), 1 rules missing under --check, 2 the file cannot be read or is not a settings
 * object (it is left untouched).
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { effectiveContext } from "../hooks/lib/policy.mjs";
import { environmentTable } from "../hooks/lib/hosts.mjs";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The static deny rules this plugin ships. Throws on a malformed template (a packaging bug). */
export function templateDenyRules(root = PLUGIN_ROOT) {
  const t = JSON.parse(readFileSync(path.join(root, "templates", "permissions.json"), "utf8"));
  if (!Array.isArray(t.deny) || t.deny.some((r) => typeof r !== "string" || !r)) throw new Error("templates/permissions.json: deny must be a list of rule strings");
  return t.deny;
}

/** The off-limits hosts for a project under its policy in force, sorted. */
export function offLimitsHosts({ projectDir, env = process.env } = {}) {
  const { policy } = effectiveContext({ cwd: projectDir, projectDir, env });
  const table = environmentTable({ policy, projectDir });
  return [...table.entries()].filter(([, row]) => row.access === "off-limits").map(([host]) => host).sort();
}

/** Every rule this script merges. */
export function denyRules({ projectDir, env, root = PLUGIN_ROOT } = {}) {
  return [...templateDenyRules(root), ...offLimitsHosts({ projectDir, env }).map((h) => `WebFetch(domain:${h})`)];
}

/**
 * Merge `rules` into `settings.permissions.deny`, add-only. Returns `{ settings, added }` (a new object). A
 * `permissions.deny` that is not a list is an error: rewriting it could drop a rule.
 */
export function mergeDenyRules(settings, rules) {
  const out = { ...(settings || {}) };
  const permissions = { ...(out.permissions || {}) };
  if (permissions.deny !== undefined && !Array.isArray(permissions.deny)) {
    throw new Error("permissions.deny is not a list — fix it by hand; the file was not touched");
  }
  const deny = [...(permissions.deny || [])];
  const added = [];
  for (const r of rules) {
    if (!deny.includes(r)) {
      deny.push(r);
      added.push(r);
    }
  }
  permissions.deny = deny;
  out.permissions = permissions;
  return { settings: out, added };
}

function readSettings(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return {};
    throw new Error(`${file} cannot be read (${e.code || e.name})`);
  }
  if (!text.trim()) return {};
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON — fix it by hand; it was not touched`);
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${file} is not a settings object — it was not touched`);
  if (v.permissions !== undefined && (typeof v.permissions !== "object" || v.permissions === null || Array.isArray(v.permissions))) {
    throw new Error(`${file}: permissions is not an object — it was not touched`);
  }
  return v;
}

function writeAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

function parseArgs(argv) {
  const o = { check: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") o.check = true;
    else if (a === "--json") o.json = true;
    else if (a === "--project-dir" || a === "--settings") {
      const v = argv[++i];
      if (!v) throw new Error(`${a} needs a value`);
      o[a === "--project-dir" ? "projectDir" : "settings"] = v;
    } else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("usage: node apply-permissions.mjs [--project-dir <dir>] [--settings <file>] [--check] [--json]");
    return 0;
  }
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    console.error(`apply-permissions: ${e.message}`);
    return 2;
  }
  const projectDir = path.resolve(o.projectDir || env.CLAUDE_PROJECT_DIR || process.cwd());
  const file = path.resolve(o.settings || path.join(projectDir, ".claude", "settings.local.json"));
  let settings;
  let merged;
  try {
    settings = readSettings(file);
    merged = mergeDenyRules(settings, denyRules({ projectDir, env }));
  } catch (e) {
    if (o.json) console.log(JSON.stringify({ ok: false, file, error: e.message }));
    else console.error(`apply-permissions: ${e.message}`);
    return 2;
  }
  const { added } = merged;
  if (!o.check && added.length) writeAtomic(file, `${JSON.stringify(merged.settings, null, 2)}\n`);
  if (o.json) console.log(JSON.stringify({ ok: true, file, check: o.check, missing: o.check ? added : [], added: o.check ? [] : added }));
  else if (!added.length) console.log(`${file}: every vc-governance deny rule is present`);
  else for (const r of added) console.log(`${o.check ? "missing" : "added"}  ${r}`);
  return o.check && added.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
