#!/usr/bin/env node
// scripts/stand-versions.mjs — is our stand on the newest releases, and the PR that brings it there (D-097, D-095).
//
//   node stand-versions.mjs plan               the deploy manifest moved to the newest releases, and the table of changes
//   node stand-versions.mjs pr --confirm       open (or update) the PR into the stand's deploy branch — after the
//                                              operator's yes to the plan, never otherwise
//
// The comparison itself runs inside `stand-step.mjs record` (checkVersions below), after every `/loadtest-data` check:
// a stand behind the newest releases is NO-GO STAND_OUTDATED. Where things are comes from model.json `stand`:
//   versions.registry          the module registry (vc-modules modules_v3.json) — the newest module releases
//   versions.platformReleases  the platform's GitHub repository — its newest release
//   deploy.repo / .branch / .path  the stand's deploy manifest (vc-deploy-dev, branch of the stand, backend/packages.json)
// All three are public: read with plain HTTPS, no token. The PR is made with the operator's own git and gh (our stand
// only, D-095) — the plugin never merges it: a person merges, then the stand's CD deploys it.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, cli, emit, harness, outputRoot, parseFlags, readJson, writeJson } from "./lib/core.mjs";
import { latestReleases, outdatedReason, standAgainstReleases, updatedManifest } from "./lib/stand-versions.mjs";

const TIMEOUT = 30_000;

/** model.json `stand.versions` / `stand.deploy`, checked. Throws a Stop naming what is missing. */
export function versionSources(model) {
  const v = model?.stand?.versions || {};
  const d = model?.stand?.deploy || {};
  const missing = [];
  if (!/^https:\/\//.test(String(v.registry || ""))) missing.push("stand.versions.registry (an https URL)");
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(v.platformReleases || ""))) missing.push("stand.versions.platformReleases (owner/repo)");
  return { registry: v.registry, platformReleases: v.platformReleases, deploy: d, missing };
}

/** One public JSON over HTTPS (no credential is ever sent). */
export async function fetchJson(url) {
  const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "vc-loadtest" }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname}: HTTP ${r.status}`);
  return r.json();
}
async function fetchText(url) {
  const r = await fetch(url, { headers: { "user-agent": "vc-loadtest" }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname}: HTTP ${r.status}`);
  return r.text();
}

/** The newest module releases and the newest platform release. */
export async function newestReleases(src, get = fetchJson) {
  const registry = await get(src.registry);
  const rel = await get(`https://api.github.com/repos/${src.platformReleases}/releases/latest`);
  return { latest: latestReleases(registry), platformLatest: String(rel?.tag_name || "").replace(/^v/, "") || null };
}

/**
 * The comparison `stand-step.mjs record` folds into stand.json: { versions, reason } — `reason` STAND_OUTDATED when the
 * stand is behind, VERSIONS_UNKNOWN when the sources are not set or did not answer (a note when attended, a NO-GO
 * when unattended: nobody can say the stand is on the newest build).
 */
export async function checkVersions(stand, model, { get = fetchJson, unattended = false } = {}) {
  const src = versionSources(model);
  const unknown = (why) => ({ versions: { checked: false, why }, reason: unattended ? { code: "VERSIONS_UNKNOWN", message: `could not check the stand's versions (${why}) — unattended run: NO-GO`, fixable: false } : null, note: `the stand's versions were not checked: ${why}` });
  if (src.missing.length) return unknown(`model.json lacks ${src.missing.join(", ")}`);
  if (!stand?.platform?.version) return unknown("the stand check read no versions (systeminfo)");
  let nr;
  try {
    nr = await newestReleases(src, get);
  } catch (e) {
    return unknown(e.message);
  }
  const cmp = standAgainstReleases(stand.platform, nr.latest, nr.platformLatest);
  return { versions: { checked: true, source: { registry: src.registry, platformReleases: src.platformReleases }, platform: cmp.platform, behind: cmp.behind, unknown: cmp.unknown }, reason: outdatedReason(cmp), note: null };
}

// ── the PR ──

const updateDir = (root) => join(harness.stateDir(root), "stand-update");

/**
 * Change only the version strings the plan changes, in the manifest's own text: the PR's diff is those lines and
 * nothing else. Returns the new text, or null when a change cannot be placed exactly once (then nothing is written).
 */
export function editManifestText(text, changes) {
  let out = text;
  for (const c of changes) {
    if (c.id === "platform") {
      for (const key of ["PlatformVersion", "PlatformImageTag"]) {
        const re = new RegExp(`("${key}"\\s*:\\s*")${c.from.replace(/\./g, "\\.")}(")`, "g");
        const hits = out.match(re) || [];
        if (key === "PlatformVersion" && hits.length !== 1) return null;
        out = out.replace(re, `$1${c.to}$2`);
      }
      continue;
    }
    const id = c.id.replace(/\./g, "\\.");
    const re = new RegExp(`("Id"\\s*:\\s*"${id}"\\s*,\\s*"Version"\\s*:\\s*")${c.from.replace(/\./g, "\\.")}(")`, "g");
    if ((out.match(re) || []).length !== 1) return null;
    out = out.replace(re, `$1${c.to}$2`);
  }
  return out;
}

/** The PR body: what changes and why, as a table. Pure. */
export function prBody({ changes, deploy, behindOnStand = null }) {
  const rows = changes.map((c) => `| ${c.id === "platform" ? "**platform**" : c.id.replace(/^VirtoCommerce\./, "")} | ${c.from} | ${c.to} |`).join("\n");
  return `Moves the load-test stand (\`${deploy.branch}\`) to the newest releases: the platform's newest GitHub release and every module's newest release in the module registry (\`modules_v3.json\`). Only versions change; no module is added or removed.

Prepared by vc-loadtest \`/loadtest-data\` (D-097) after its check found the stand${behindOnStand !== null ? ` ${behindOnStand} behind` : " behind"}. After the merge the stand's CD deploys it; then \`/loadtest-data\` checks it again.

| Component | Now | Newest release |
|---|---|---|
${rows}

🤖 Generated with [Claude Code](https://claude.com/claude-code)
`;
}

async function plan(root, model) {
  const src = versionSources(model);
  const d = src.deploy;
  if (src.missing.length || !d.repo || !d.branch || !d.path) throw new Stop(`model.json lacks ${[...src.missing, ...(!d.repo || !d.branch || !d.path ? ["stand.deploy { repo, branch, path }"] : [])].join(", ")} — a harness PR sets them`, 2);
  const url = `https://raw.githubusercontent.com/${d.repo}/${encodeURIComponent(d.branch)}/${d.path}`;
  const text = await fetchText(url);
  const manifest = JSON.parse(text);
  const nr = await newestReleases(src);
  const { changes } = updatedManifest(manifest, nr.latest, nr.platformLatest);
  const dir = updateDir(root);
  mkdirSync(dir, { recursive: true });
  const edited = changes.length ? editManifestText(text, changes) : text;
  if (edited === null) throw new Stop("the manifest's text does not match its versions one to one — not edited; update it by hand", 3);
  writeFileSync(join(dir, "manifest.json"), edited);
  const stand = readJson(join(harness.stateDir(root), "stand.json"));
  const behind = stand?.versions?.checked ? stand.versions.behind.length + (stand.versions.platform?.behind ? 1 : 0) : null;
  writeFileSync(join(dir, "body.md"), prBody({ changes, deploy: d, behindOnStand: behind }));
  writeJson(join(dir, "plan.json"), { schemaVersion: 1, kind: "vc-loadtest-stand-update", at: new Date().toISOString(), deploy: d, base: text, changes });
  return { status: "ok", deploy: `${d.repo}@${d.branch}:${d.path}`, changes: changes.length, table: changes.map((c) => `${c.id === "platform" ? "platform" : c.id.replace(/^VirtoCommerce\./, "")} ${c.from} → ${c.to}`), next: changes.length ? "show the table, ask the operator; on yes: stand-versions.mjs pr --confirm" : "the deploy manifest is on the newest releases — if the stand is not, its deploy has not run" };
}

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) throw new Stop(`${cmd} ${args[0]} failed: ${(r.stderr || r.stdout || "").trim().split("\n").pop()}`, 1);
  return (r.stdout || "").trim();
}

async function pr(root, flags) {
  if (!flags.confirm) throw new Stop("pr opens a pull request in the deploy repository: only after the operator's yes to the plan — then pass --confirm", 3);
  const dir = updateDir(root);
  const p = readJson(join(dir, "plan.json"));
  if (!p?.changes?.length) throw new Stop("no plan with changes — run stand-versions.mjs plan first", 2);
  const d = p.deploy;
  const work = join(dir, "repo");
  rmSync(work, { recursive: true, force: true });
  sh("git", ["clone", "--quiet", "--depth", "1", "--branch", d.branch, `https://github.com/${d.repo}.git`, work], root);
  // The branch moved since the plan: the yes was to another file — plan again.
  if (readFileSync(join(work, d.path), "utf8") !== p.base) throw new Stop(`${d.repo}@${d.branch}:${d.path} changed since the plan — run plan again and ask again`, 3);
  const stamp = p.at.replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const branch = `loadtest/stand-update-${stamp}`;
  sh("git", ["checkout", "--quiet", "-b", branch], work);
  writeFileSync(join(work, d.path), readFileSync(join(dir, "manifest.json"), "utf8"));
  sh("git", ["add", d.path], work);
  sh("git", ["commit", "--quiet", "-m", `${d.branch}: newest releases — ${p.changes.length} version(s)`, "-m", p.changes.map((c) => `${c.id}: ${c.from} -> ${c.to}`).join("\n")], work);
  sh("git", ["push", "--quiet", "origin", branch], work);
  const url = sh("gh", ["pr", "create", "-R", d.repo, "--base", d.branch, "--head", branch, "--title", `${d.branch}: newest releases (${p.changes.length} versions)`, "--body-file", join(dir, "body.md")], work).split("\n").pop();
  rmSync(work, { recursive: true, force: true });
  return { status: "ok", pr: url, branch, changes: p.changes.length, next: "a person reviews and merges it; after the deploy, /loadtest-data checks the stand again" };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  cli(async () => {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest, { bool: ["confirm"] });
    const root = outputRoot();
    const model = readJson(harness.model(root));
    if (!model) throw new Stop(`${harness.model(root)} is missing`, 2);
    if (cmd === "plan") return emit(await plan(root, model));
    if (cmd === "pr") return emit(await pr(root, flags));
    throw new Stop("usage: stand-versions.mjs <plan | pr --confirm>", 3);
  });
}
