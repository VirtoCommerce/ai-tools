// Upgrading the PLATFORM and every module with it — the bulk edit a single-module change deliberately isn't.
//
// WHY THIS IS A SEPARATE MODULE. `manifest.mjs` exists to change ONE entry with the smallest
// possible diff, and `verifyEdit` asserts exactly that: one entry changed, nothing else. A
// platform upgrade is the opposite shape — two top-level fields plus dozens of module versions
// plus a few additions, all in one commit, because the pipeline deploys the manifest as a whole
// and a half-upgraded manifest is a rolled-back environment. So the surgery is still surgical
// (values are replaced in place; the hand-maintained formatting of 391 lines survives) but the
// verification has to check a SET of intended changes instead of a single one.
//
// WHAT DRIVES THE TARGET VERSIONS. Not "latest" as a wish: `modules_v3.json` publishes, for each
// module version, the minimum `PlatformVersion` it requires. So the registry itself says which
// module set a given platform can carry, and a module whose current release needs a NEWER
// platform than the target is HELD BACK at its present version rather than dragged along. That
// is measured, not guessed — and it is why the sensible target for the reference environment came
// out as 3.1062.0 rather than the 3.1058.0 the theme's own snapshot declared.
//
// THE ONE HARD RULE ENCODED HERE. Hangfire and Dapper left the platform core in 3.1050:
// `VirtoCommerce.BackgroundJobs` became a separate module, and a manifest that crosses 3.1050
// without it kills roughly 28 modules and the admin UI ("virtoCommerce.customerModule is not
// available"). That is not a preference, it is a precondition, so `planUpgrade` adds it and
// `verifyUpgradeEdit` refuses a plan that crosses the line without it.

import {
  parseManifest, declaredModules, entryId, entryVersion, locateModulesArray, entrySpans,
} from "./manifest.mjs";
import { compareVersions, findModule, isPrerelease } from "./registry.mjs";

/**
 * Modules the platform itself requires from a given version onward. Each is added automatically
 * when an upgrade crosses `since`, with the reason carried into the plan so the operator reads
 * why an entry they did not ask for is in the diff.
 */
export const REQUIRED_AT_PLATFORM = [
  {
    id: "VirtoCommerce.BackgroundJobs",
    since: "3.1050.0",
    why: "Hangfire and Dapper left the platform core in 3.1050. A manifest that crosses that line "
      + "without this module kills ~28 modules and the admin UI.",
  },
];

// ---------------------------------------------------------------------------------------
// text surgery: replace values in place, leave every other byte alone
// ---------------------------------------------------------------------------------------

/**
 * Set a top-level string field. Asserts there is EXACTLY ONE occurrence before touching it: the
 * manifest's module entries carry no `PlatformVersion` of their own, so a second match would mean
 * the file is not the shape this function assumes and a blind replace would corrupt it.
 */
export function setTopLevelString(text, key, value) {
  const re = new RegExp(`("${key}"\\s*:\\s*")([^"]*)(")`, "g");
  const hits = [...String(text).matchAll(re)];
  if (hits.length === 0) throw new Error(`backend/packages.json has no "${key}" field — refusing to invent one`);
  if (hits.length > 1) throw new Error(`backend/packages.json has ${hits.length} "${key}" fields; this editor expects exactly one`);
  if (hits[0][2] === value) return text;
  return text.slice(0, hits[0].index) + hits[0][1] + value + hits[0][3] + text.slice(hits[0].index + hits[0][0].length);
}

/**
 * Set one module entry's `Version`, located by module id inside a named source block. Works on
 * the entry's own `{ ... }` span (found with the same bracket matcher the module add uses), so an
 * entry whose `Version` sits before its `Id` is handled and no neighbour can be hit by accident.
 */
export function setEntryVersionText(text, sourceName, id, version) {
  const { open, close } = locateModulesArray(text, sourceName);
  const want = String(id).toLowerCase();
  for (const span of entrySpans(text, open, close)) {
    const body = text.slice(span.start, span.end + 1);
    let parsed;
    try { parsed = JSON.parse(body); } catch { continue; }
    if (String(entryId(parsed) || "").toLowerCase() !== want) continue;
    const re = /("Version"\s*:\s*")([^"]*)(")/;
    const m = body.match(re);
    if (!m) throw new Error(`the ${id} entry in ${sourceName} has no "Version" field to set (it may be a BlobName-only entry)`);
    if (m[2] === version) return text;
    const newBody = body.slice(0, m.index) + m[1] + version + m[3] + body.slice(m.index + m[0].length);
    return text.slice(0, span.start) + newBody + text.slice(span.end + 1);
  }
  throw new Error(`${id} is not declared in the ${sourceName} source block`);
}

// ---------------------------------------------------------------------------------------
// the plan
// ---------------------------------------------------------------------------------------

/** The newest STABLE version of a registry module, with the platform it requires. */
export function currentRelease(registry, id) {
  const mod = findModule(registry, id);
  if (!mod) return null;
  // TWO tests, not one, and deliberately stricter here than elsewhere in this skill.
  // `isPrerelease` reads the version's `VersionTag` FIELD, which is how the registry marks its
  // prereleases - so it must be handed the version OBJECT, not the string (passing the string
  // classified every prerelease as stable, which this module's own tests caught). But an
  // UNTAGGED prerelease also occurs, carrying its marker only in the version string, and this is
  // the bulk-upgrade path: offering a prerelease here would put it in the GithubReleases block
  // with a plain Version, where the deploy 404s and rolls the WHOLE environment back. A
  // prerelease belongs in the AzureBlob block, which is /qa-deploy-pr's job.
  const stable = (mod.Versions || mod.versions || [])
    .filter((v) => !isPrerelease(v) && !/-/.test(String(v.Version || v.version || "")));
  if (!stable.length) return null;
  const sorted = [...stable].sort((a, b) => compareVersions(a.Version || a.version, b.Version || b.version));
  const top = sorted[sorted.length - 1];
  return {
    version: top.Version || top.version,
    needsPlatform: top.PlatformVersion || top.platformVersion || null,
    // The URL the installer will actually fetch. Worth carrying: one 404 rolls back the WHOLE
    // deploy, not just the offending module.
    packageUrl: top.PackageUrl || top.packageUrl || null,
  };
}

/**
 * The lowest platform that lets EVERY declared module sit at its current release - i.e. the
 * highest `PlatformVersion` any of them requires. Offered as the default target because the
 * alternative is picking a number by feel: on the reference environment this returned 3.1062.0,
 * while the theme's own snapshot still said 3.1058.0 and would have left two modules behind.
 * Returns null when nothing can be determined.
 */
export function suggestTarget(manifest, registry) {
  let best = null;
  for (const d of declaredModules(manifest)) {
    if (!d.id) continue;
    const rel = currentRelease(registry, d.id);
    if (!rel?.needsPlatform) continue;
    if (!best || compareVersions(rel.needsPlatform, best) > 0) best = rel.needsPlatform;
  }
  if (best && manifest.PlatformVersion && compareVersions(best, manifest.PlatformVersion) < 0) return manifest.PlatformVersion;
  return best;
}

/**
 * Work out the whole upgrade against `target`, without touching a byte.
 *
 * Every module already declared is offered its current stable release; one whose release needs a
 * platform NEWER than the target is held back (with the reason) instead of being dragged along,
 * because that is precisely the mismatch that surfaces as a self-reported version banner or a
 * failed boot. Anything in REQUIRED_AT_PLATFORM that the upgrade's range crosses is added.
 *
 * Returns `{ platform, bumps, held, additions, unknown, requiredAdded }` — all data, no I/O.
 */
export function planUpgrade({ manifest, registry, target, extraAdditions = [] } = {}) {
  if (!manifest || !Array.isArray(manifest.Sources)) throw new Error("planUpgrade needs a parsed manifest");
  if (!target) throw new Error("planUpgrade needs a target platform version");
  const from = manifest.PlatformVersion || null;
  if (from && compareVersions(target, from) < 0) {
    throw new Error(`refusing to plan a DOWNGRADE: the environment is on ${from} and the target is ${target}. `
      + "Platform migrations are not reversible by re-pointing a manifest, so a downgrade is not something this command can do.");
  }

  const bumps = [];
  const held = [];
  const unknown = [];
  for (const d of declaredModules(manifest)) {
    if (!d.id) { unknown.push({ id: null, why: "an entry with no readable id (BlobName-only)" }); continue; }
    const rel = currentRelease(registry, d.id);
    if (!rel) { unknown.push({ id: d.id, why: "not in the registry — left exactly as it is" }); continue; }
    if (rel.needsPlatform && compareVersions(rel.needsPlatform, target) > 0) {
      held.push({ id: d.id, at: d.version, available: rel.version, needsPlatform: rel.needsPlatform, source: d.source });
      continue;
    }
    if (rel.version !== d.version) bumps.push({ id: d.id, from: d.version, to: rel.version, source: d.source });
  }

  // Modules the platform requires once the target crosses their threshold.
  const declaredIds = new Set(declaredModules(manifest).map((d) => String(d.id || "").toLowerCase()));
  const additions = [];
  const requiredAdded = [];
  for (const req of REQUIRED_AT_PLATFORM) {
    if (compareVersions(target, req.since) < 0) continue;
    if (declaredIds.has(req.id.toLowerCase())) continue;
    const rel = currentRelease(registry, req.id);
    if (!rel) throw new Error(`${req.id} is required at platform ${req.since} but is not in the registry — this upgrade cannot be planned safely.`);
    additions.push({ id: req.id, version: rel.version, why: req.why, required: true });
    requiredAdded.push(req.id);
  }
  for (const id of extraAdditions) {
    if (declaredIds.has(String(id).toLowerCase())) continue;
    if (additions.some((a) => a.id.toLowerCase() === String(id).toLowerCase())) continue;
    const rel = currentRelease(registry, id);
    if (!rel) { unknown.push({ id, why: "asked for, but not in the registry — not added" }); continue; }
    if (rel.needsPlatform && compareVersions(rel.needsPlatform, target) > 0) {
      held.push({ id, at: null, available: rel.version, needsPlatform: rel.needsPlatform, source: "GithubReleases" });
      continue;
    }
    additions.push({ id, version: rel.version, why: "requested", required: false });
  }

  return { platform: { from, to: target }, bumps, held, additions, unknown, requiredAdded };
}

// ---------------------------------------------------------------------------------------
// the edit, and the check that it is the edit we planned
// ---------------------------------------------------------------------------------------

/** Apply a plan to the manifest TEXT. Values only; formatting, comments and order survive. */
export function applyUpgradeText(text, plan, { addEntryText } = {}) {
  let out = setTopLevelString(text, "PlatformVersion", plan.platform.to);
  // The image tag is what actually pulls the container; a manifest that bumps only the version
  // field deploys the OLD image while claiming the new one.
  out = setTopLevelString(out, "PlatformImageTag", plan.platform.to);
  for (const b of plan.bumps) out = setEntryVersionText(out, b.source, b.id, b.to);
  if (plan.additions.length) {
    if (typeof addEntryText !== "function") throw new Error("applyUpgradeText needs addEntryText to add modules");
    for (const a of plan.additions) out = addEntryText(out, "GithubReleases", { Id: a.id, Version: a.version });
  }
  return out;
}

/**
 * Re-parse both texts and assert the result is EXACTLY the planned change:
 * the two platform fields at the target, every bump applied, every addition present, every held
 * module untouched — and nothing else moved, nothing removed, no source block reshuffled.
 *
 * This is the safety net that `verifyEdit` is for a single entry. A clever text edit that
 * mangled a neighbour has to fail here, not five minutes later as a rolled-back deploy.
 */
export function verifyUpgradeEdit(beforeText, afterText, plan) {
  const before = parseManifest(beforeText);
  const after = parseManifest(afterText);

  if (after.PlatformVersion !== plan.platform.to) throw new Error(`PlatformVersion is ${after.PlatformVersion}, expected ${plan.platform.to}`);
  if (after.PlatformImageTag !== plan.platform.to) throw new Error(`PlatformImageTag is ${after.PlatformImageTag}, expected ${plan.platform.to}`);

  const names = (m) => (m.Sources || []).map((s) => s.Name).join(",");
  if (names(before) !== names(after)) throw new Error(`the source blocks changed (${names(before)} -> ${names(after)})`);

  const map = (m) => {
    const o = {};
    for (const d of declaredModules(m)) if (d.id) o[d.id.toLowerCase()] = { v: d.version, source: d.source };
    return o;
  };
  const B = map(before);
  const A = map(after);

  const removed = Object.keys(B).filter((k) => !A[k]);
  if (removed.length) throw new Error(`${removed.length} module(s) would be REMOVED (${removed.slice(0, 5).join(", ")}) — no upgrade does that`);

  // Keyed lower-case for lookup, but every MESSAGE uses the id's real casing: somebody reading
  // this after a failed deploy needs the module's actual name, not a normalised one.
  const wantBump = new Map(plan.bumps.map((b) => [b.id.toLowerCase(), { want: b.to, name: b.id }]));
  const wantAdd = new Map(plan.additions.map((a) => [a.id.toLowerCase(), { want: a.version, name: a.id }]));

  for (const [id, { want, name }] of wantBump) {
    if (!A[id]) throw new Error(`${name} was to be bumped to ${want} but is not in the result`);
    if (A[id].v !== want) throw new Error(`${name} is ${A[id].v} in the result, expected ${want}`);
  }
  for (const [id, { want, name }] of wantAdd) {
    if (!A[id]) throw new Error(`${name} was to be added at ${want} but is not in the result`);
    if (A[id].v !== want) throw new Error(`${name} is ${A[id].v} in the result, expected ${want}`);
  }

  // Nothing we did not plan may have moved.
  const unexpected = [];
  for (const [id, a] of Object.entries(A)) {
    const b = B[id];
    if (!b) { if (!wantAdd.has(id)) unexpected.push(`${id} appeared unplanned`); continue; }
    if (b.v === a.v) continue;
    if (wantBump.get(id)?.want !== a.v) unexpected.push(`${id} changed ${b.v} -> ${a.v} without being planned`);
  }
  if (unexpected.length) throw new Error(`the edit changed more than the plan: ${unexpected.slice(0, 5).join("; ")}`);

  // The precondition, checked on the RESULT rather than trusted from the plan.
  for (const req of REQUIRED_AT_PLATFORM) {
    if (compareVersions(plan.platform.to, req.since) < 0) continue;
    if (!A[req.id.toLowerCase()]) throw new Error(`${req.id} is required at platform ${req.since} and is absent from the result. ${req.why}`);
  }

  return {
    ok: true,
    platform: plan.platform,
    bumped: wantBump.size,
    added: wantAdd.size,
    held: plan.held.length,
    modules: Object.keys(A).length,
  };
}
