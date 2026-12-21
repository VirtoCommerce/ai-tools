#!/usr/bin/env node
// scripts/stand-versions.mjs — is the stand on the newest releases, and the updated vc-package.json that brings it
// there (D-097, D-098).
//
//   node stand-versions.mjs plan [--manifest <local copy of vc-package.json>]
//
// The comparison itself runs inside `stand-step.mjs record` (checkVersions below), after every `/loadtest-data` check:
// a stand behind the newest releases is NO-GO STAND_OUTDATED. One setting, in project-profile.json (written by
// /loadtest-init): `loadtest.stand.deployManifest` — the link to the stand's vc-package.json (vc-build's standard deploy
// manifest) in its repository. The module registries come from that manifest's own `ModuleSources`; the platform's
// newest release from knowledge/virto-releases.json (product knowledge: where Virto publishes releases).
//
// `plan` writes the manifest moved to the newest releases — only version strings change, nothing added or removed —
// and the table of changes, under .vc-loadtest/stand-update/. The plugin opens no pull request and deploys nothing
// (D-098): a person puts the file into the stand's repository and the stand's CD deploys it. Every read is public
// HTTPS with no credential; a manifest that is not publicly readable (a private repository, Azure Repos) is given as a
// local copy with --manifest.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, cli, emit, harness, outputRoot, parseFlags, pluginRoot, readJson, writeJson } from "./lib/core.mjs";
import { latestReleases, manifestRegistries, outdatedReason, parseManifestUrl, standAgainstReleases, updatedManifest } from "./lib/stand-versions.mjs";

const TIMEOUT = 30_000;

/** Where Virto publishes its releases (knowledge/virto-releases.json). */
export const virtoReleases = () => readJson(join(pluginRoot(), "knowledge", "virto-releases.json"));

/** One public resource over HTTPS (no credential is ever sent). */
async function fetchPublic(url, as = "json") {
  const r = await fetch(url, { headers: { accept: as === "json" ? "application/json" : "*/*", "user-agent": "vc-loadtest" }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname}: HTTP ${r.status}`);
  return as === "json" ? r.json() : r.text();
}
export const fetchJson = (url) => fetchPublic(url, "json");
export const fetchText = (url) => fetchPublic(url, "text");

/**
 * The stand's vc-package.json: { where, text, manifest } — from a local copy, else read from the profile's link when it
 * is publicly readable; null when there is none (no link set). Throws when the link is set but cannot be read.
 */
export async function readManifest(profile, { local = null, getText = fetchText } = {}) {
  const link = profile?.loadtest?.stand?.deployManifest || null;
  const where = link ? parseManifestUrl(link) : null;
  if (local) {
    const text = readFileSync(local, "utf8");
    return { where, text, manifest: JSON.parse(text), from: local };
  }
  if (!link) return null;
  if (!where) throw new Error(`loadtest.stand.deployManifest is not a link this plugin reads (${link}) — re-run /loadtest-init`);
  if (!where.raw) throw new Error(`the manifest on ${where.host === "azure" ? "Azure Repos" : where.host} is read with a token — give a local copy: plan --manifest <file>`);
  const text = await getText(where.raw);
  return { where, text, manifest: JSON.parse(text), from: link };
}

/** The newest module releases (from `registries`) and the newest platform release. */
export async function newestReleases(registries, { get = fetchJson, virto = virtoReleases() } = {}) {
  const all = [];
  for (const url of registries) all.push(...((await get(url)) || []));
  const rel = await get(virto.platformReleases);
  return { latest: latestReleases(all), platformLatest: String(rel?.tag_name || "").replace(/^v/, "") || null };
}

/**
 * The comparison `stand-step.mjs record` folds into stand.json (foldVersions): { versions, reason, notes[] } — `reason` STAND_OUTDATED
 * when the stand is behind, VERSIONS_UNKNOWN when nothing could be read in an unattended run (attended: a note —
 * nobody can say the stand is on the newest build, but a person is there to read it). A link that is set but cannot be
 * read (a private repository, Azure Repos) is a note too: the default registry was used instead.
 */
export async function checkVersions(stand, profile, { get = fetchJson, getText = fetchText, virto = virtoReleases(), unattended = false } = {}) {
  const unknown = (why) => ({ versions: { checked: false, why }, reason: unattended ? { code: "VERSIONS_UNKNOWN", message: `could not check the stand's versions (${why}) — unattended run: NO-GO`, fixable: false } : null, notes: [`the stand's versions were not checked: ${why}`] });
  if (!stand?.platform?.version) return unknown("the stand check read no versions (systeminfo)");
  let registries;
  let manifestFrom = null;
  try {
    const m = await readManifest(profile, { getText });
    registries = m ? manifestRegistries(m.manifest) : [];
    manifestFrom = m?.from ?? null;
  } catch (e) {
    registries = [];
    manifestFrom = `unreadable: ${e.message}`;
  }
  const notes = manifestFrom?.startsWith("unreadable: ") ? [`the stand's vc-package.json could not be read (${manifestFrom.slice(12)}) — its module registries were not used; checked against the default registry (${virto.moduleRegistry})`] : [];
  if (!registries.length) registries = [virto.moduleRegistry];
  let nr;
  try {
    nr = await newestReleases(registries, { get, virto });
  } catch (e) {
    return unknown(e.message);
  }
  const cmp = standAgainstReleases(stand.platform, nr.latest, nr.platformLatest);
  return { versions: { checked: true, registries, manifest: manifestFrom, platform: cmp.platform, behind: cmp.behind, unknown: cmp.unknown }, reason: outdatedReason(cmp), notes };
}

// ── the updated manifest ──

const updateDir = (root) => join(harness.stateDir(root), "stand-update");

/**
 * Change only the version strings the plan changes, in the manifest's own text: the diff a person commits is those
 * lines and nothing else. Returns the new text, or null when a change cannot be placed exactly once.
 */
export function editManifestText(text, changes) {
  let out = text;
  for (const c of changes) {
    if (c.id === "platform") {
      for (const key of ["PlatformVersion", "PlatformImageTag"]) {
        const re = new RegExp(`("${key}"\\s*:\\s*")${c.from.replace(/\./g, "\\.")}(")`, "g");
        if (key === "PlatformVersion" && (out.match(re) || []).length !== 1) return null;
        out = out.replace(re, `$1${c.to}$2`);
      }
      continue;
    }
    const re = new RegExp(`("Id"\\s*:\\s*"${c.id.replace(/\./g, "\\.")}"\\s*,\\s*"Version"\\s*:\\s*")${c.from.replace(/\./g, "\\.")}(")`, "g");
    if ((out.match(re) || []).length !== 1) return null;
    out = out.replace(re, `$1${c.to}$2`);
  }
  return out;
}

/** The table of changes, as the person reads it and as a PR description can carry it. Pure. */
export function changesTable({ changes, where }) {
  const rows = changes.map((c) => `| ${c.id === "platform" ? "**platform**" : c.id} | ${c.from} | ${c.to} |`).join("\n");
  const dest = where ? `\`${where.path}\` on branch \`${where.branch}\` of \`${where.repo}\`` : "the stand's vc-package.json";
  return `The stand's deploy manifest moved to the newest releases (vc-loadtest \`/loadtest-data\`, D-097): the platform's newest release and every module's newest release in the manifest's module registries. Only versions change; no module is added or removed. Replace ${dest} with \`vc-package.json\` from this folder; after it is merged, the stand's CD deploys it, then \`/loadtest-data\` checks the stand again.

| Component | Now | Newest release |
|---|---|---|
${rows}
`;
}

async function plan(root, flags) {
  const profile = readJson(process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json"));
  const m = await readManifest(profile, { local: flags.manifest || null });
  if (!m) throw new Stop("no stand manifest: project-profile.json has no loadtest.stand.deployManifest (re-run /loadtest-init and give the link to the stand's vc-package.json), or pass --manifest <local copy>", 2);
  const registries = manifestRegistries(m.manifest);
  const virto = virtoReleases();
  const nr = await newestReleases(registries.length ? registries : [virto.moduleRegistry], { virto });
  const { changes } = updatedManifest(m.manifest, nr.latest, nr.platformLatest);
  const edited = changes.length ? editManifestText(m.text, changes) : m.text;
  if (edited === null) throw new Stop("the manifest's text does not match its versions one to one — nothing written; update it by hand", 3);
  const dir = updateDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "vc-package.json"), edited);
  writeFileSync(join(dir, "changes.md"), changesTable({ changes, where: m.where }));
  writeJson(join(dir, "plan.json"), { schemaVersion: 1, kind: "vc-loadtest-stand-update", at: new Date().toISOString(), from: m.from, where: m.where, registries, changes });
  return {
    status: "ok", from: m.from, changes: changes.length, files: [".vc-loadtest/stand-update/vc-package.json", ".vc-loadtest/stand-update/changes.md"],
    table: changes.map((c) => `${c.id === "platform" ? "platform" : c.id.replace(/^VirtoCommerce\./, "")} ${c.from} → ${c.to}`),
    next: changes.length ? `a person replaces ${m.where ? `${m.where.path} on ${m.where.branch} of ${m.where.repo}` : "the stand's vc-package.json"} with the file (changes.md is the PR description); after the deploy, /loadtest-data again` : "the manifest is on the newest releases — if the stand is not, its deploy has not run",
  };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  cli(async () => {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest);
    if (cmd === "plan") return emit(await plan(outputRoot(), flags));
    throw new Stop("usage: stand-versions.mjs plan [--manifest <local copy of vc-package.json>]", 3);
  });
}
