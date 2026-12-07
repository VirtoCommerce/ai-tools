#!/usr/bin/env node
/**
 * pilot-branch.mjs — builds the pilot marketplace tree LOCALLY and prints the git commands a person runs to publish
 * it (spec G17, §9 Pilot, acceptance runbook B1). It never runs git: no commit, no push, no branch.
 *
 *   node pilot-branch.mjs                 build into a new temp dir; print it and the first-push commands
 *   node pilot-branch.mjs --into <dir>    rebuild inside an existing clone of the pilot branch (its .git is kept);
 *                                         refused unless <dir> is empty but for .git or already holds a pilot tree
 *   node pilot-branch.mjs --check <dir>   validate a pilot tree; exit 1 on any defect
 *
 * The tree: `.claude-plugin/marketplace.json` named PILOT_MARKETPLACE that lists vc-governance only, and
 * `plugins/vc-governance/` copied from this checkout with its `plugin.json` `dependencies` REMOVED — every
 * participant already has vc-secrets from ai-tools, and a cross-marketplace dependency needs extra settings (G17).
 * The version is the plugin.json version; a pilot fix is a new 0.1.x.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_ROOT } from "../hooks/lib/catalogue.mjs";
import { checkArgs } from "./lib/args.mjs";

/** The pilot marketplace's name and its branch (spec G17). */
export const PILOT_MARKETPLACE = "ai-tools-pilot";
export const PILOT_BRANCH = "vc-governance-pilot";

const PLUGIN_NAME = "vc-governance";
const REL_PLUGIN = path.join("plugins", PLUGIN_NAME);
const REPO_ROOT = path.resolve(PLUGIN_ROOT, "..", "..");
/** Never copied into the tree: editor and builder scratch files, dependencies. */
const SKIP = [/^node_modules$/, /\.tmp\.\d+/, /^\.DS_Store$/];

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The plugin.json the pilot ships: this build's, without `dependencies`. */
export function pilotPluginJson(src = readJson(path.join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"))) {
  const out = { ...src };
  delete out.dependencies;
  return out;
}

/** The pilot marketplace.json, from the plugin's manifest and the repository marketplace's owner. */
export function pilotMarketplace(plugin, owner) {
  return {
    name: PILOT_MARKETPLACE,
    description: `Pilot channel of ${PLUGIN_NAME} (0.1.x builds). Lists ${PLUGIN_NAME} only; install vc-secrets from ai-tools.`,
    version: plugin.version,
    owner,
    plugins: [{ name: PLUGIN_NAME, source: `./plugins/${PLUGIN_NAME}`, description: plugin.description, version: plugin.version }],
  };
}

function isPilotTree(dir) {
  try {
    return readJson(path.join(dir, ".claude-plugin", "marketplace.json")).name === PILOT_MARKETPLACE;
  } catch {
    return false;
  }
}

/**
 * Build the tree in `dir` (created when absent). With `into`, every entry but `.git` is replaced.
 * @returns {{ dir: string, version: string }}
 */
export function buildTree(dir, { into = false } = {}) {
  if (into) {
    const entries = existsSync(dir) ? readdirSync(dir).filter((e) => e !== ".git") : null;
    if (!entries) throw new Error(`${dir} does not exist`);
    if (!existsSync(path.join(dir, ".git"))) throw new Error(`${dir} is not a git clone (no .git)`);
    if (entries.length && !isPilotTree(dir)) throw new Error(`${dir} holds files that are not a pilot tree — refusing to replace them`);
    for (const e of entries) rmSync(path.join(dir, e), { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  const plugin = pilotPluginJson();
  const rootMarket = readJson(path.join(REPO_ROOT, ".claude-plugin", "marketplace.json"));
  const dest = path.join(dir, REL_PLUGIN);
  cpSync(PLUGIN_ROOT, dest, { recursive: true, filter: (src) => !SKIP.some((re) => re.test(path.basename(src))) });
  writeFileSync(path.join(dest, ".claude-plugin", "plugin.json"), JSON.stringify(plugin, null, 2) + "\n");
  mkdirSync(path.join(dir, ".claude-plugin"), { recursive: true });
  writeFileSync(path.join(dir, ".claude-plugin", "marketplace.json"), JSON.stringify(pilotMarketplace(plugin, rootMarket.owner), null, 2) + "\n");
  return { dir, version: plugin.version };
}

/** Validate a pilot tree: `{ ok, problems: string[], version }`. Runs the tree's own hooks.json drift check. */
export function checkTree(dir) {
  const problems = [];
  let market;
  try {
    market = readJson(path.join(dir, ".claude-plugin", "marketplace.json"));
  } catch {
    return { ok: false, problems: [".claude-plugin/marketplace.json missing or not JSON"], version: null };
  }
  if (market.name !== PILOT_MARKETPLACE) problems.push(`marketplace name is "${market.name}", not "${PILOT_MARKETPLACE}"`);
  const list = Array.isArray(market.plugins) ? market.plugins : [];
  if (list.length !== 1 || list[0].name !== PLUGIN_NAME) problems.push(`marketplace must list ${PLUGIN_NAME} only (lists: ${list.map((p) => p.name).join(", ") || "nothing"})`);
  const entry = list.find((p) => p.name === PLUGIN_NAME);
  let plugin = null;
  if (entry) {
    const src = path.join(dir, String(entry.source || ""));
    try {
      plugin = readJson(path.join(src, ".claude-plugin", "plugin.json"));
    } catch {
      problems.push(`${entry.source}/.claude-plugin/plugin.json missing or not JSON`);
    }
    if (plugin) {
      if (plugin.name !== PLUGIN_NAME) problems.push(`plugin.json name is "${plugin.name}"`);
      if (Object.prototype.hasOwnProperty.call(plugin, "dependencies")) problems.push("plugin.json declares dependencies — the pilot build declares none (G17)");
      if (!/^0\.1\.\d+$/.test(String(plugin.version))) problems.push(`version ${plugin.version} is not a 0.1.x pilot build`);
      if (entry.version && entry.version !== plugin.version) problems.push(`marketplace entry version ${entry.version} ≠ plugin.json ${plugin.version}`);
      const gen = path.join(src, "scripts", "gen-hooks.mjs");
      if (!existsSync(path.join(src, "hooks", "hooks.json"))) problems.push("hooks/hooks.json missing");
      else if (existsSync(gen)) {
        const r = spawnSync(process.execPath, [gen, "--check"], { encoding: "utf8", windowsHide: true });
        if (r.status !== 0) problems.push(`hooks/hooks.json differs from the tree's catalogue (${(r.stderr || r.stdout).trim().split("\n")[0]})`);
      }
    }
  }
  return { ok: problems.length === 0, problems, version: plugin ? plugin.version : null };
}

function uncommitted() {
  const r = spawnSync("git", ["status", "--porcelain", "--", "."], { cwd: PLUGIN_ROOT, encoding: "utf8", windowsHide: true });
  return r.status === 0 ? r.stdout.split("\n").filter(Boolean).length : null;
}

function printCommands({ dir, version, into }) {
  const repo = String(pilotPluginJson().repository || "").replace(/\/$/, "");
  const url = repo ? `${repo}.git` : "<repository url>";
  const msg = `"${PLUGIN_NAME} ${version} (pilot build)"`;
  console.log(`\nA PERSON runs these (this script runs no git; the agent never pushes):`);
  if (into) {
    console.log(`  git -C "${dir}" add -A`);
    console.log(`  git -C "${dir}" commit -m ${msg}`);
    console.log(`  git -C "${dir}" push origin ${PILOT_BRANCH}`);
  } else {
    console.log(`  # first publication (the branch does not exist yet):`);
    console.log(`  git -C "${dir}" init -b ${PILOT_BRANCH}`);
    console.log(`  git -C "${dir}" add -A`);
    console.log(`  git -C "${dir}" commit -m ${msg}`);
    console.log(`  git -C "${dir}" push ${url} ${PILOT_BRANCH}`);
    console.log(`  # a later 0.1.x (the branch exists): clone it, rebuild into the clone, push`);
    console.log(`  git clone --branch ${PILOT_BRANCH} --single-branch ${url} <work>`);
    console.log(`  node "${path.join(PLUGIN_ROOT, "scripts", "pilot-branch.mjs")}" --into <work>`);
  }
  console.log(`Participants: /plugin marketplace add VirtoCommerce/ai-tools#${PILOT_BRANCH}, then /plugin install ${PLUGIN_NAME}@${PILOT_MARKETPLACE}.`);
}

const USAGE = "usage: node pilot-branch.mjs [--into <dir> | --check [<dir>]]";

function main(argv) {
  const bad = checkArgs(argv, { flags: ["--check"], values: ["--into"], positional: argv.includes("--check") ? 1 : 0, usage: USAGE });
  if (bad !== null) return bad;
  const ci = argv.indexOf("--check");
  if (ci >= 0) {
    const dir = path.resolve(argv[ci + 1] || ".");
    const r = checkTree(dir);
    for (const p of r.problems) console.log(`  FAIL ${p}`);
    console.log(r.ok ? `pilot tree ok: ${dir} (${PLUGIN_NAME} ${r.version})` : `pilot tree has ${r.problems.length} problem(s): ${dir}`);
    return r.ok ? 0 : 1;
  }
  const ii = argv.indexOf("--into");
  const into = ii >= 0;
  const dir = into ? path.resolve(argv[ii + 1] || "") : mkdtempSync(path.join(os.tmpdir(), `${PILOT_BRANCH}-`));
  const dirty = uncommitted();
  const { version } = buildTree(dir, { into });
  const r = checkTree(dir);
  console.log(`pilot tree built: ${dir}`);
  console.log(`  marketplace ${PILOT_MARKETPLACE}, ${PLUGIN_NAME} ${version}, no dependencies`);
  if (dirty) console.log(`  WARNING: ${dirty} uncommitted change(s) under ${REL_PLUGIN} were copied — build from a clean checkout of the merged commit`);
  for (const p of r.problems) console.log(`  FAIL ${p}`);
  if (!r.ok) return 1;
  printCommands({ dir, version, into });
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`pilot-branch: ${e.message}`);
    process.exitCode = 1;
  }
}
