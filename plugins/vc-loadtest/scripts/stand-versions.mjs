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
// `plan` writes the manifest moved to the newest releases — version strings change, the modules the new versions
// require are added (D-101), and the module set is made the reference stand's (D-105: knowledge's `moduleSet`, VirtoStart
// for Virto's own stands, or the project's `loadtest.stand.moduleSet`) — and the table of changes, under .vc-loadtest/stand-update/. The plugin opens no pull request and deploys nothing
// (D-098): a person puts the file into the stand's repository and the stand's CD deploys it. Every read is public
// HTTPS with no credential; a manifest that is not publicly readable (a private repository, Azure Repos) is given as a
// local copy with --manifest.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, cli, emit, ghJson, harness, outputRoot, parseFlags, pluginRoot, readJson, vcRun, writeJson } from "./lib/core.mjs";
import { createHash } from "node:crypto";
import { alignModuleSet, closeDependencies, latestReleases, manifestModuleIds, manifestRegistries, outdatedReason, parseManifestUrl, planTarget, releaseIndex, standAgainstModuleSet, standAgainstReleases, standAgainstTarget, standingTarget, updatedManifest } from "./lib/stand-versions.mjs";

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

/**
 * The link to the reference stand's vc-package.json whose module set this stand deploys (D-105), or null: the
 * project's `loadtest.stand.moduleSet` (a link; false switches it off), else knowledge's `moduleSet.link` when the
 * stand's own manifest lives in a repository its `for` names (Virto's own stands). Never the stand's own manifest. Pure.
 */
export function moduleSetLink(profile, virto) {
  const own = profile?.loadtest?.stand?.deployManifest || null;
  const set = profile?.loadtest?.stand?.moduleSet;
  if (set === false || set === "none") return null;
  let link = typeof set === "string" && set ? set : null;
  if (!link && own && virto?.moduleSet?.link) {
    const where = parseManifestUrl(own);
    if (where && (virto.moduleSet.for || []).includes(where.repo)) link = virto.moduleSet.link;
  }
  return link && link !== own ? link : null;
}

/**
 * The modules taken out of the reference's set for this stand (D-105): knowledge's `moduleSet.exclude` (a load stand
 * never deploys them: MFA puts a code step into every password sign-in, the harness's included) and the project's
 * `loadtest.stand.moduleSetExclude`, sorted, without repeats. Pure.
 */
export function moduleSetExclude(profile, virto) {
  const own = profile?.loadtest?.stand?.moduleSetExclude;
  return [...new Set([...(virto?.moduleSet?.exclude || []), ...(Array.isArray(own) ? own : [])])].filter((x) => typeof x === "string" && x).sort();
}

/** The reference stand's vc-package.json (D-105), read over public HTTPS: { link, manifest }. Throws when unreadable. */
export async function readReference(link, { getText = fetchText } = {}) {
  const where = parseManifestUrl(link);
  if (!where?.raw) throw new Error(`the reference module set ${link} is not a public GitHub link this plugin reads`);
  return { link, manifest: JSON.parse(await getText(where.raw)) };
}

/** The newest module releases (from `registries`), every release's requirements, and the newest platform release. */
export async function newestReleases(registries, { get = fetchJson, virto = virtoReleases() } = {}) {
  const all = [];
  for (const url of registries) all.push(...((await get(url)) || []));
  const rel = await get(virto.platformReleases);
  return { latest: latestReleases(all), index: releaseIndex(all), platformLatest: String(rel?.tag_name || "").replace(/^v/, "") || null };
}

/**
 * The comparison `stand-step.mjs record` folds into stand.json (foldVersions): { versions, reason, notes[] } — `reason` STAND_OUTDATED
 * when the stand is behind, VERSIONS_UNKNOWN when nothing could be read in an unattended run (attended: a note —
 * nobody can say the stand is on the newest build, but a person is there to read it). A link that is set but cannot be
 * read (a private repository, Azure Repos) is a note too: the default registry was used instead.
 */
export async function checkVersions(stand, profile, { get = fetchJson, getText = fetchText, virto = virtoReleases(), unattended = false, plan = null, now = new Date() } = {}) {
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
  // D-100: a standing plan's target is what the stand must reach; releases after the plan wait for the next plan.
  // D-105: a plan that did not align the module set to this reference (made before 0.8.4, or for another reference)
  // does not stand: the stand is compared with the newest releases and the set, so step 2a plans again.
  const refLink = moduleSetLink(profile, virto);
  const exclude = moduleSetExclude(profile, virto);
  const sameSet = plan?.moduleSet?.from === refLink && JSON.stringify(plan?.moduleSet?.exclude || []) === JSON.stringify(exclude);
  const target = refLink && !sameSet ? null : standingTarget(plan, profile?.loadtest?.stand?.deployManifest || null, now);
  // The module set — a standing plan aligned it, so its target is the set (its kept requirements included); else the
  // reference stand's own list. A reference that cannot be read is a note, never a NO-GO.
  let setIds = null;
  if (refLink) {
    if (target) setIds = Object.keys(target.modules || {});
    else {
      try { setIds = manifestModuleIds((await readReference(refLink, { getText })).manifest).filter((id) => !exclude.includes(id)); }
      catch (e) { notes.push(`the reference module set could not be read (${e.message}) — the stand's module set was not compared`); }
    }
  }
  const set = setIds ? { from: refLink, ...standAgainstModuleSet(stand.platform, setIds, nr.latest, nr.index) } : null;
  if (target) {
    const cmp = standAgainstTarget(stand.platform, target, nr.latest, nr.platformLatest);
    if (cmp.newer.length) notes.push(`released after the plan of ${plan.at} (not required now — the next plan takes them): ${cmp.newer.map((x) => `${x.id.replace(/^VirtoCommerce\./, "")} ${x.target} → ${x.latest}`).join(", ")}`);
    return { versions: { checked: true, registries, manifest: manifestFrom, against: "plan", planAt: plan.at, platform: cmp.platform, behind: cmp.behind, unknown: cmp.unknown, newer: cmp.newer, ...(set ? { set } : {}) }, reason: outdatedReason({ ...cmp, set }, plan.at), notes };
  }
  const cmp = standAgainstReleases(stand.platform, nr.latest, nr.platformLatest);
  return { versions: { checked: true, registries, manifest: manifestFrom, against: "newest", platform: cmp.platform, behind: cmp.behind, unknown: cmp.unknown, ...(set ? { set } : {}) }, reason: outdatedReason({ ...cmp, set }), notes };
}

/** The standing plan of this folder (.vc-loadtest/stand-update/plan.json), or null. */
export const readPlan = (root) => readJson(join(updateDir(root), "plan.json"), null);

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

/**
 * Add a module entry to the manifest's text right after the entry of the module that requires it, written the way that
 * entry is written (its indentation and line breaks). Returns the new text, or null when that entry is not found
 * exactly once.
 */
export function insertModuleText(text, { id, version, after }) {
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(\\{[ \\t]*\\r?\\n?([ \\t]*)"Id"\\s*:\\s*"${esc(after)}"\\s*,(\\s*)"Version"\\s*:\\s*"[^"]*"(\\s*)\\})`, "g");
  const found = [...text.matchAll(re)];
  if (found.length !== 1) return null;
  const [whole, , , between, close] = found[0];
  const lineStart = text.lastIndexOf("\n", found[0].index) + 1;
  const outer = /^[ \t]*/.exec(text.slice(lineStart))[0];
  const entry = `{${whole.slice(1, whole.indexOf('"Id"')).replace(/[^\r\n \t]/g, "")}"Id": "${id}",${between}"Version": "${version}"${close}}`;
  const at = found[0].index + whole.length;
  return `${text.slice(0, at)},\n${outer}${entry}${text.slice(at)}`;
}

/**
 * Remove a module's entry from the manifest's text with the comma that joins it to its neighbour, leaving every other
 * line as it is. Returns the new text, or null when the entry is not found exactly once.
 */
export function removeModuleText(text, id) {
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\{\\s*"Id"\\s*:\\s*"${esc(id)}"\\s*,\\s*"Version"\\s*:\\s*"[^"]*"\\s*\\}`, "g");
  const found = [...text.matchAll(re)];
  if (found.length !== 1) return null;
  const start = found[0].index;
  const end = start + found[0][0].length;
  const pre = /,\s*$/.exec(text.slice(0, start));
  if (pre) return text.slice(0, pre.index) + text.slice(end);
  const post = /^\s*,\s*/.exec(text.slice(end));
  if (post) return text.slice(0, start) + text.slice(end + post[0].length);
  return text.slice(0, start) + text.slice(end);
}

/** The table of changes, as the person reads it and as a PR description can carry it. Pure. */
export function changesTable({ changes, added = [], removed = [], skipped = [], exclude = [], where, reference = null }) {
  const short = (link) => { const w = parseManifestUrl(link); return w ? `\`${w.path}\` on \`${w.branch}\` of \`${w.repo}\`` : link; };
  const rows = [
    ...changes.map((c) => `| ${c.id === "platform" ? "**platform**" : c.id} | ${c.from} | ${c.to} |`),
    ...added.map((a) => `| ${a.id} | — (added: ${a.requiredBy ? `required by ${a.requiredBy}` : "in the reference stand's module set"}) | ${a.version} |`),
    ...removed.map((r) => `| ${r.id} | ${r.version} | — (removed: not in the reference stand's module set) |`),
  ].join("\n");
  const dest = where ? `\`${where.path}\` on branch \`${where.branch}\` of \`${where.repo}\`` : "the stand's vc-package.json";
  const bySet = added.filter((a) => !a.requiredBy).length;
  const byReq = added.length - bySet;
  const shape = [
    added.length || removed.length ? "Versions change" : "Only versions change",
    ...(bySet ? [`${bySet} module(s) of the reference stand's module set are added`] : []),
    ...(byReq ? [`${byReq} module(s) the new versions require are added (their requirement is named in the table)`] : []),
    ...(removed.length ? [`${removed.length} module(s) not in the reference stand's module set (or taken out of it) are removed`] : []),
  ].join("; ") + (added.length || removed.length ? "." : "; no module is added or removed.");
  const setLine = reference ? ` The module set is the reference stand's (D-105: ${short(reference)}); a module only this stand has that no registry knows stays.${exclude.length ? ` Taken out of the set for this stand: ${exclude.join(", ")}.` : ""}${skipped.length ? ` Not added — the reference lists them, this stand's registries do not know them: ${skipped.join(", ")}.` : ""}` : "";
  return `The stand's deploy manifest moved to the newest releases (vc-loadtest \`/loadtest-data\`, D-097): the platform's newest release and every module's newest release in the manifest's module registries, with every module they require (checked against the registries).${setLine} ${shape} Replace ${dest} with \`vc-package.json\` from this folder; after it is merged, the stand's CD deploys it, then \`/loadtest-data\` checks the stand against this plan (D-100: a release published after it waits for the next plan).

| Component | Now | Newest release |
|---|---|---|
${rows}
`;
}

/**
 * The planned manifest, text and object (PURE apart from Stop): versions to the newest releases (D-097), the module set
 * made the reference's when one is given (D-105), the requirements closed (D-101), then the same edits made in the
 * manifest's own text so the diff a person commits is those lines only. A removed module that a kept one still requires
 * stays (`keep`, followed until nothing changes). `nr` is newestReleases' result. Returns { edited, manifest, changes,
 * added, removed, skipped }; throws Stop when the result would not deploy or the text cannot be edited one to one.
 */
export function buildPlan({ text, manifest, nr, reference = null, exclude = [] }) {
  const up = updatedManifest(manifest, nr.latest, nr.platformLatest);
  const align = (keep) => (reference ? alignModuleSet(up.manifest, reference, nr.latest, { keep, exclude }) : { manifest: up.manifest, added: [], removed: [], skipped: [], problems: [] });
  let keep = [];
  let set = align(keep);
  // Every module the new versions require must be in the manifest, or the deploy fails at start (a module that needs a
  // module the stand lacks is not loaded): added at its newest release, or the plan stops naming what cannot be met.
  let dep = closeDependencies(set.manifest, nr.index, nr.latest);
  for (let round = 0; round < 20; round++) {
    const more = dep.added.filter((a) => set.removed.some((r) => r.id === a.id) && !keep.includes(a.id)).map((a) => a.id);
    if (!more.length) break;
    keep = [...keep, ...more];
    set = align(keep);
    dep = closeDependencies(set.manifest, nr.index, nr.latest);
  }
  const problems = [...set.problems, ...dep.problems];
  if (problems.length) throw new Stop(`the updated manifest would not deploy — nothing written: ${problems.join("; ")}`, 3);
  const empty = set.added.find((a) => !a.after);
  if (empty) throw new Stop(`${empty.id} would go into a source with no modules, which this plugin does not write — nothing written; add it to the manifest by hand`, 3);
  const gone = new Set(set.removed.map((r) => r.id));
  const changes = mergeChanges(up.changes, dep.raised).filter((c) => !gone.has(c.id));
  let edited = changes.length ? editManifestText(text, changes) : text;
  for (const r of set.removed) edited = edited === null ? null : removeModuleText(edited, r.id);
  for (const a of set.added) edited = edited === null ? null : insertModuleText(edited, { id: a.id, version: a.version, after: a.after });
  for (const a of dep.added) edited = edited === null ? null : insertModuleText(edited, { id: a.id, version: a.version, after: a.requiredBy });
  if (edited === null || JSON.stringify(canonical(parseOrNull(edited))) !== JSON.stringify(canonical(dep.manifest))) throw new Stop("the manifest's text does not match its versions one to one — nothing written; update it by hand", 3);
  const added = [...set.added.map(({ after, ...a }) => a), ...dep.added];
  return { edited, manifest: dep.manifest, changes, added, removed: set.removed, skipped: set.skipped };
}

async function plan(root, flags, { canOpen = prPossible } = {}) {
  const profile = readJson(process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json"));
  const m = await readManifest(profile, { local: flags.manifest || null });
  if (!m) throw new Stop("no stand manifest: project-profile.json has no loadtest.stand.deployManifest (re-run /loadtest-init and give the link to the stand's vc-package.json), or pass --manifest <local copy>", 2);
  const registries = manifestRegistries(m.manifest);
  const virto = virtoReleases();
  const nr = await newestReleases(registries.length ? registries : [virto.moduleRegistry], { virto });
  const refLink = moduleSetLink(profile, virto);
  const exclude = refLink ? moduleSetExclude(profile, virto) : [];
  const ref = refLink ? await readReference(refLink) : null;
  const { edited, manifest: planned, changes, added, removed, skipped } = buildPlan({ text: m.text, manifest: m.manifest, nr, reference: ref?.manifest ?? null, exclude });
  const set = { removed };
  const dir = updateDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "vc-package.json"), edited);
  writeFileSync(join(dir, "changes.md"), changesTable({ changes, added, removed: set.removed, skipped, exclude, where: m.where, reference: refLink }));
  const any = changes.length + added.length + set.removed.length;
  const pr = any ? canOpen(m.where, root) : { possible: false, why: "nothing to change" };
  writeJson(join(dir, "plan.json"), {
    schemaVersion: 2, kind: "vc-loadtest-stand-update", at: new Date().toISOString(), from: m.from, where: m.where, registries,
    sourceSha256: sha256(m.text), changes, added, removed: set.removed,
    // D-105: the module set the plan aligned to; the check then takes the target's modules as the set.
    moduleSet: refLink ? { from: refLink, exclude } : null,
    // D-100: the stand must reach this; a release published later waits for the next plan.
    target: planTarget(planned), pr: null,
  });
  return {
    status: "ok", from: m.from, moduleSet: refLink, changes: changes.length, added: added.length, removed: set.removed.length, ...(skipped.length ? { skipped } : {}), files: [".vc-loadtest/stand-update/vc-package.json", ".vc-loadtest/stand-update/changes.md"],
    table: [...changes.map((c) => `${c.id === "platform" ? "platform" : c.id.replace(/^VirtoCommerce\./, "")} ${c.from} → ${c.to}`), ...added.map((a) => `${a.id.replace(/^VirtoCommerce\./, "")} added ${a.version} (${a.requiredBy ? `required by ${a.requiredBy.replace(/^VirtoCommerce\./, "")}` : "reference module set"})`), ...set.removed.map((r) => `${r.id.replace(/^VirtoCommerce\./, "")} ${r.version} removed (not in the reference module set)`), ...skipped.map((id) => `${id} not added: the reference lists it, the registries do not know it`)],
    pr,
    next: any
      ? (pr.possible ? `offer the operator to open the pull request into ${m.where.branch} of ${m.where.repo} (stand-versions.mjs pr, only after their yes); a person merges it; after the deploy, /loadtest-data again` : `a person replaces ${m.where ? `${m.where.path} on ${m.where.branch} of ${m.where.repo}` : "the stand's vc-package.json"} with the file (changes.md is the PR description); after the deploy, /loadtest-data again`)
      : "the manifest is on the newest releases — if the stand is not, its deploy has not run",
  };
}

/** A manifest with each source's modules in Id order: the written text places an added module next to its requirer. */
const canonical = (m) => m && { ...m, Sources: (m.Sources || []).map((src) => ({ ...src, Modules: [...(src.Modules || [])].sort((a, b) => String(a.Id).localeCompare(String(b.Id))) })) };
const parseOrNull = (text) => { try { return JSON.parse(text); } catch { return null; } };
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** Version changes in one list: a module raised twice (update, then a requirement) keeps its first `from`. Pure. */
export function mergeChanges(changes, raised) {
  const out = changes.map((c) => ({ ...c }));
  for (const r of raised) {
    const had = out.find((c) => c.id === r.id);
    if (had) had.to = r.to;
    else out.push({ id: r.id, from: r.from, to: r.to });
  }
  return out;
}

// ── the pull request (D-099): offered, opened only after the operator's yes, never merged ──

/** The pull request's branch name for a plan: vc-loadtest/stand-update-<UTC stamp>. Pure. */
export const prBranch = (at) => `vc-loadtest/stand-update-${String(at).replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-")}`;

/**
 * Whether this folder's token can open the pull request: a GitHub link, a repository the token may push to, and the
 * stand's branch existing. Read-only calls through the bridge; never throws. { possible, why }.
 */
export function prPossible(where, root, gh = (args) => ghJson(args, root)) {
  if (!where) return { possible: false, why: "the manifest was given as a local copy: its repository is not known" };
  if (where.host !== "github") return { possible: false, why: `the manifest is on ${where.host === "azure" ? "Azure Repos" : where.host}: the plugin opens pull requests on GitHub only` };
  let repo;
  try { repo = gh(["api", `repos/${where.repo}`]); } catch (e) { return { possible: false, why: `this folder's token cannot read ${where.repo} (${e.message})` }; }
  if (!repo?.permissions?.push) return { possible: false, why: `this folder's token cannot push to ${where.repo}` };
  try { gh(["api", `repos/${where.repo}/branches/${encodeURIComponent(where.branch)}`]); } catch { return { possible: false, why: `branch ${where.branch} does not exist in ${where.repo}` }; }
  return { possible: true, why: null, repo: where.repo, base: where.branch };
}

/** plain git in the plan's own small checkout (no token here; fetch and push go through the bridge). */
function git(dir, args, opts = {}) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", ...opts });
  if (r.status !== 0) throw new Stop(`git ${args[0]} failed: ${(r.stderr || r.stdout || "").trim().split("\n").pop()}`, 2);
  return r.stdout.trim();
}

/**
 * Open the pull request of the standing plan (D-099) — run only after the operator's yes. The stand's branch is
 * fetched (depth 1) into .vc-loadtest/stand-update/git, the manifest there must still be the one the plan read (else:
 * plan again), the planned file replaces it in ONE commit on a new branch, pushed through the bridge, and the PR goes
 * into the stand's branch with changes.md as its description. Never merged: a person merges, the stand's CD deploys.
 */
async function openPr(root, { gh = (args) => ghJson(args, root), run = (args) => vcRun(args, { cwd: root }) } = {}) {
  const dir = updateDir(root);
  const p = readJson(join(dir, "plan.json"), null);
  if (!p?.where || !(p.changes?.length || p.added?.length || p.removed?.length)) throw new Stop("no plan with changes: run stand-versions.mjs plan first", 3);
  if (p.pr?.url) return { status: "ok", already: true, url: p.pr.url, branch: p.pr.branch };
  const can = prPossible(p.where, root, gh);
  if (!can.possible) throw new Stop(`the pull request cannot be opened: ${can.why} — a person puts the file in place`, 2);
  const url = `https://github.com/${p.where.repo}.git`;
  const g = join(dir, "git");
  if (!existsSync(join(g, ".git"))) { mkdirSync(g, { recursive: true }); git(g, ["init", "-q"]); }
  const f = run(["git-gh", "-C", g, "fetch", "-q", "--depth", "1", url, `refs/heads/${p.where.branch}`]);
  if (f.code !== 0) throw new Stop(`fetching ${p.where.branch} of ${p.where.repo} failed: ${f.stderr.trim().split("\n").pop()}`, 2);
  const base = git(g, ["rev-parse", "FETCH_HEAD"]);
  const now = spawnSync("git", ["-C", g, "cat-file", "blob", `${base}:${p.where.path}`], { encoding: "buffer" });
  if (now.status !== 0 || sha256(now.stdout) !== p.sourceSha256) throw new Stop(`${p.where.path} on ${p.where.branch} changed since the plan — run stand-versions.mjs plan again`, 3);
  const blob = git(g, ["hash-object", "-w", join(dir, "vc-package.json")]);
  const env = { ...process.env, GIT_INDEX_FILE: join(g, ".git", "vc-loadtest-index") };
  git(g, ["read-tree", base], { env });
  git(g, ["update-index", "--cacheinfo", `100644,${blob},${p.where.path}`], { env });
  const tree = git(g, ["write-tree"], { env });
  const title = `${p.where.branch}: move the platform and modules to the newest releases${p.moduleSet?.from ? ", module set from the reference stand" : ""}`;
  const commit = git(g, ["commit-tree", tree, "-p", base, "-m", `${title}\n\nPrepared by vc-loadtest /loadtest-data (stand-versions.mjs plan of ${p.at}).`]);
  const branch = prBranch(p.at);
  const push = run(["git-gh", "-C", g, "push", "-q", url, `${commit}:refs/heads/${branch}`]);
  if (push.code !== 0) throw new Stop(`pushing ${branch} to ${p.where.repo} failed: ${push.stderr.trim().split("\n").pop()}`, 2);
  const created = run(["gh", "pr", "create", "-R", p.where.repo, "--base", p.where.branch, "--head", branch, "--title", title, "--body-file", join(dir, "changes.md")]);
  if (created.code !== 0) throw new Stop(`the branch ${branch} is pushed, but the pull request was not opened: ${created.stderr.trim().split("\n").pop()}`, 2);
  const prUrl = created.stdout.trim().split("\n").pop();
  writeJson(join(dir, "plan.json"), { ...p, pr: { url: prUrl, branch, at: new Date().toISOString() } });
  return { status: "ok", url: prUrl, branch, base: p.where.branch, repo: p.where.repo, next: "a person reviews and merges it (the plugin never merges); after the deploy, /loadtest-data again" };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  cli(async () => {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = parseFlags(rest);
    if (cmd === "plan") return emit(await plan(outputRoot(), flags));
    if (cmd === "pr") return emit(await openPr(outputRoot()));
    throw new Stop("usage: stand-versions.mjs plan [--manifest <local copy of vc-package.json>] | pr", 3);
  });
}
