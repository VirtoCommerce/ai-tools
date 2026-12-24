// scripts/lib/stand-versions.mjs — is the stand on the newest releases (D-097, D-098)? PURE: versions in, a comparison
// and an updated deploy manifest out; no I/O (scripts/stand-versions.mjs and stand-step.mjs fetch the inputs).
//
// The stand's deploy manifest is vc-build's standard `vc-package.json` ({ ManifestVersion, PlatformVersion, Sources:
// [{ Name, ModuleSources?, Modules: [{ Id, Version }] }] } — docs: platform/developer-guide/CLI-tools/package-management);
// its one setting is the manifest's link in project-profile.json `loadtest.stand.deployManifest`. The expected versions
// are the newest RELEASES, as `vc-build update -edge` takes them: every module's newest release in the module registries
// the manifest's own `ModuleSources` name (else the platform's default registry, knowledge/virto-releases.json) — a
// registry entry is [{ Id, Versions: [{ Version, VersionTag }] }], a version with a VersionTag is a pre-release and is
// left out — and the platform's newest release. The stand's versions come from its
// systeminfo (the `check` of /loadtest-data). A stand module newer than the newest release (an alpha build) is not
// behind; a module the registry does not know is listed, never judged.

/** "3.1048.0" / "3.1048.0-alpha.12" → [3, 1048, 0, tag|null]. Pure. */
export function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(String(v ?? "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] || null] : null;
}

/** < 0 when a is older than b; a pre-release is older than its release. null when either does not parse. Pure. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  if (x[3] === y[3]) return 0;
  if (!x[3]) return 1;
  if (!y[3]) return -1;
  return x[3] < y[3] ? -1 : 1;
}

/** The newest release of every module in the registry: Map<id, version>. Pure. */
export function latestReleases(registry) {
  const out = new Map();
  for (const e of Array.isArray(registry) ? registry : []) {
    const id = e?.Id ?? e?.id;
    if (!id) continue;
    for (const v of e.Versions ?? e.versions ?? []) {
      const ver = v?.Version ?? v?.version;
      if (!ver || v?.VersionTag || v?.versionTag || parseVersion(ver)?.[3]) continue;
      const cur = out.get(id);
      if (!cur || compareVersions(ver, cur) > 0) out.set(id, ver);
    }
  }
  return out;
}

/**
 * Every release of every module in the registry, with what it needs: Map<id, Map<version, { platform, deps: [{ id,
 * version }] }>> — pre-releases left out, optional dependencies too (the platform loads a module without them). Pure.
 */
export function releaseIndex(registry) {
  const out = new Map();
  for (const e of Array.isArray(registry) ? registry : []) {
    const id = e?.Id ?? e?.id;
    if (!id) continue;
    const vers = out.get(id) || new Map();
    for (const v of e.Versions ?? e.versions ?? []) {
      const ver = v?.Version ?? v?.version;
      if (!ver || v?.VersionTag || v?.versionTag || parseVersion(ver)?.[3]) continue;
      const deps = (v.Dependencies ?? v.dependencies ?? []).filter((d) => !(d?.Optional ?? d?.optional)).map((d) => ({ id: d.Id ?? d.id, version: d.Version ?? d.version })).filter((d) => d.id);
      vers.set(ver, { platform: v.PlatformVersion ?? v.platformVersion ?? null, deps });
    }
    out.set(id, vers);
  }
  return out;
}

/**
 * The manifest's required dependencies, closed (vc-build installs a module only when every module it requires is there,
 * at its version or newer, on a platform at least its own): a required module the manifest lacks is ADDED at its newest
 * release into the source that holds the module needing it, and its own requirements are followed in turn; a required
 * module older than needed is raised to its newest release. What cannot be met — a module the registry does not know,
 * a newest release still too old, a platform older than a module needs — is a problem: the plan stops on it, so a
 * manifest that cannot deploy is never written. Returns { manifest, added: [{ id, version, requiredBy }], raised:
 * [{ id, from, to, requiredBy }], problems: [text] }. Pure.
 */
export function closeDependencies(manifest, index, latest) {
  const next = JSON.parse(JSON.stringify(manifest));
  const added = [];
  const raised = [];
  const where = () => {
    const m = new Map();
    for (const s of next.Sources || []) for (const mod of s.Modules || []) m.set(mod.Id, { source: s, mod });
    return m;
  };
  // Grow until nothing changes: an added module's own requirements are followed in the next round.
  for (let round = 0; round < 50; round++) {
    let changed = false;
    const have = where();
    for (const [id, { source, mod }] of have) {
      for (const d of index.get(id)?.get(mod.Version)?.deps || []) {
        const got = have.get(d.id);
        const newest = latest.get(d.id);
        if (!newest || compareVersions(newest, d.version) < 0) continue; // cannot be met: a problem below
        if (!got) {
          const entry = { Id: d.id, Version: newest };
          source.Modules.push(entry);
          added.push({ id: d.id, version: newest, requiredBy: id });
          have.set(d.id, { source, mod: entry });
          changed = true;
        } else if (compareVersions(got.mod.Version, d.version) < 0) {
          raised.push({ id: d.id, from: got.mod.Version, to: newest, requiredBy: id });
          got.mod.Version = newest;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const problems = [];
  const have = where();
  for (const [id, { mod }] of have) {
    const rel = index.get(id)?.get(mod.Version);
    if (!rel) continue;
    if (rel.platform && compareVersions(next.PlatformVersion, rel.platform) < 0) problems.push(`${id} ${mod.Version} needs platform ${rel.platform} (the manifest has ${next.PlatformVersion})`);
    for (const d of rel.deps) {
      const got = have.get(d.id);
      const newest = latest.get(d.id);
      if (!got) problems.push(`${id} ${mod.Version} needs ${d.id} ${d.version}, which ${newest ? `has no release that new (newest ${newest})` : "the registry does not know"}`);
      else if (compareVersions(got.mod.Version, d.version) < 0) problems.push(`${id} ${mod.Version} needs ${d.id} ${d.version}; the manifest has ${got.mod.Version} and no newer release is known`);
    }
  }
  return { manifest: next, added, raised, problems: [...new Set(problems)].sort() };
}

/** The module ids a vc-package.json lists, across its sources, in order. Pure. */
export function manifestModuleIds(manifest) {
  const out = [];
  for (const s of manifest?.Sources || []) for (const m of s.Modules || []) if (m?.Id && !out.includes(m.Id)) out.push(m.Id);
  return out;
}

/**
 * The module set of a reference stand (D-105): which modules a stand deploys is taken from the reference stand's own
 * vc-package.json (for Virto's stands, VirtoStart's — knowledge/virto-releases.json `moduleSet`), the versions still
 * from the newest releases. A module the reference lists and the manifest lacks is ADDED at its newest release into
 * the manifest's registry source (the one naming `ModuleSources`, else the last source with modules); a module the
 * manifest lists, the registry knows and the reference does not is REMOVED. A module the registry does not know is the
 * stand's own and stays. A reference module the registry does not know is `skipped` (named, never added). Requirements
 * are closed afterwards (closeDependencies); a removed module some kept one still needs is passed back in `keep` and
 * stays. Each added module names the entry it is written after (`after`: the source's last module before it).
 * `exclude` takes modules out of the reference's set (moduleSetExclude).
 * Returns { manifest, added: [{ id, version, requiredBy: null, after }], removed: [{ id, version }], skipped: [id],
 * problems }. Pure.
 */
export function alignModuleSet(manifest, reference, latest, { keep = [], exclude = [] } = {}) {
  const next = JSON.parse(JSON.stringify(manifest));
  // An excluded module (a load stand's own choice, e.g. MFA, which would put a code step into every sign-in) is not
  // part of the set: never added, and removed like any module the reference lacks.
  const want = new Set(manifestModuleIds(reference).filter((id) => !exclude.includes(id)));
  const removed = [];
  for (const s of next.Sources || []) {
    s.Modules = (s.Modules || []).filter((m) => {
      const drop = m?.Id && !want.has(m.Id) && latest.has(m.Id) && !keep.includes(m.Id);
      if (drop) removed.push({ id: m.Id, version: m.Version });
      return !drop;
    });
  }
  const sources = next.Sources || [];
  const target = sources.find((s) => (s.ModuleSources || []).length) || [...sources].reverse().find((s) => (s.Modules || []).length) || sources[0];
  const have = new Set(manifestModuleIds(next));
  const added = [];
  const skipped = [];
  const problems = [];
  for (const id of want) {
    if (have.has(id)) continue;
    const newest = latest.get(id);
    // The reference's own module (another registry, a blob source): not this stand's to add — named, never a stop.
    if (!newest) { skipped.push(id); continue; }
    if (!target) { problems.push(`the manifest has no source to add ${id} to`); continue; }
    target.Modules = target.Modules || [];
    const after = target.Modules.length ? target.Modules[target.Modules.length - 1].Id : null;
    target.Modules.push({ Id: id, Version: newest });
    added.push({ id, version: newest, requiredBy: null, after });
  }
  return { manifest: next, added, removed, skipped, problems };
}

/**
 * The stand's modules against a module set (D-105): `missing` — in the set, not on the stand; `extra` — on the stand,
 * known to the registry, not in the set (a module the registry does not know is the stand's own, and one a module of
 * the set requires is kept: never extra). Pure.
 */
export function standAgainstModuleSet(stand, setIds, latest, index = new Map()) {
  const version = new Map((stand?.modules || []).map((m) => [m.id, m.version]));
  const set = new Set(setIds || []);
  // A module outside the set that a module of the set requires — directly or through another kept one — is kept by
  // the plan (D-101): not extra. A stand version the index lacks (an alpha) is read as its newest release.
  const deps = (id) => (index.get(id)?.get(version.get(id)) ?? index.get(id)?.get(latest.get(id)))?.deps || [];
  const required = new Set();
  const queue = [...set].filter((id) => version.has(id));
  while (queue.length) for (const d of deps(queue.shift())) if (!set.has(d.id) && !required.has(d.id)) { required.add(d.id); if (version.has(d.id)) queue.push(d.id); }
  const on = new Set(version.keys());
  return {
    // A set module no registry knows cannot be planned (alignModuleSet skips it): not missing.
    missing: [...set].filter((id) => !on.has(id) && latest.has(id)).sort(),
    extra: [...on].filter((id) => !set.has(id) && latest.has(id) && !required.has(id)).sort(),
  };
}

/** The versions a plan moves the stand to (D-100): { platform, modules: { id: version } } of a planned manifest. Pure. */
export function planTarget(manifest) {
  const modules = {};
  for (const s of manifest?.Sources || []) for (const m of s.Modules || []) if (m?.Id) modules[m.Id] = m.Version;
  return { platform: manifest?.PlatformVersion ?? null, modules };
}

/** How long a plan's target stands in for the newest releases (D-100): one two-week sprint. */
export const PLAN_TARGET_DAYS = 14;

/**
 * The plan's target when it still stands (D-100): made for this manifest link, at most PLAN_TARGET_DAYS old. Else null
 * — the check compares with the newest releases again. Pure.
 */
export function standingTarget(plan, link, now = new Date()) {
  if (!plan?.target?.platform || !plan.at || !link || plan.from !== link) return null;
  const age = (now.getTime() - Date.parse(plan.at)) / 86_400_000;
  return Number.isFinite(age) && age >= 0 && age <= PLAN_TARGET_DAYS ? plan.target : null;
}

/**
 * The stand against a plan's target (D-100): what is still below the target (the update is not deployed yet: NO-GO),
 * and what was released after the plan (newer than the target: a note for the next plan, never a NO-GO). A module the
 * target does not name is compared with its newest release, as without a plan. Same shape as standAgainstReleases,
 * plus `newer`. Pure.
 */
export function standAgainstTarget(stand, target, latest, platformLatest) {
  const behind = [];
  const unknown = [];
  const newer = [];
  for (const m of stand?.modules || []) {
    const want = target.modules?.[m.id] ?? latest.get(m.id);
    if (!want) { unknown.push(m.id); continue; }
    const c = compareVersions(m.version, want);
    if (c !== null && c < 0) behind.push({ id: m.id, stand: m.version, latest: want });
    const l = latest.get(m.id);
    if (target.modules?.[m.id] && l && compareVersions(l, target.modules[m.id]) > 0) newer.push({ id: m.id, target: target.modules[m.id], latest: l });
  }
  behind.sort((a, b) => a.id.localeCompare(b.id));
  newer.sort((a, b) => a.id.localeCompare(b.id));
  const pc = compareVersions(stand?.version, target.platform);
  if (platformLatest && compareVersions(platformLatest, target.platform) > 0) newer.unshift({ id: "platform", target: target.platform, latest: platformLatest });
  return { behind, unknown: unknown.sort(), newer, platform: { stand: stand?.version ?? null, latest: target.platform, behind: pc !== null && pc < 0 } };
}

/**
 * The stand against the newest releases: { behind: [{ id, stand, latest }], platform: { stand, latest, behind },
 * unknown: [id] }. `stand` = { version, modules: [{ id, version }] } (systeminfo). Pure.
 */
export function standAgainstReleases(stand, latest, platformLatest) {
  const behind = [];
  const unknown = [];
  for (const m of stand?.modules || []) {
    const l = latest.get(m.id);
    if (!l) { unknown.push(m.id); continue; }
    const c = compareVersions(m.version, l);
    if (c !== null && c < 0) behind.push({ id: m.id, stand: m.version, latest: l });
  }
  behind.sort((a, b) => a.id.localeCompare(b.id));
  const pc = platformLatest ? compareVersions(stand?.version, platformLatest) : null;
  return { behind, unknown: unknown.sort(), platform: { stand: stand?.version ?? null, latest: platformLatest ?? null, behind: pc !== null && pc < 0 } };
}

/**
 * The deploy manifest (vc-deploy-dev backend/packages.json: { PlatformVersion, PlatformImageTag, Sources: [{ Name,
 * Modules: [{ Id, Version }] }] }) moved to the newest releases: every module the manifest lists and the registry
 * knows, raised to its newest release when the manifest's is older (never lowered); the platform likewise. Modules are
 * never added or removed — that is a person's change. Returns { manifest, changes: [{ id, from, to }] }. Pure.
 */
export function updatedManifest(manifest, latest, platformLatest) {
  const next = JSON.parse(JSON.stringify(manifest));
  const changes = [];
  if (platformLatest && compareVersions(next.PlatformVersion, platformLatest) < 0) {
    changes.push({ id: "platform", from: next.PlatformVersion, to: platformLatest });
    // The image tag follows only when it IS the platform version (the text edit changes it only then): a tag of its own
    // ("3.1100.0-linux", a pinned image) is a person's choice and stays.
    if (next.PlatformImageTag !== undefined && next.PlatformImageTag === next.PlatformVersion) next.PlatformImageTag = platformLatest;
    next.PlatformVersion = platformLatest;
  }
  for (const s of next.Sources || []) {
    for (const m of s.Modules || []) {
      const l = latest.get(m.Id);
      if (l && compareVersions(m.Version, l) < 0) {
        changes.push({ id: m.Id, from: m.Version, to: l });
        m.Version = l;
      }
    }
  }
  return { manifest: next, changes };
}

/**
 * The NO-GO reason for a stand behind the newest releases — or, with `planAt`, behind the plan's target (D-100: the
 * update is planned, its deploy has not landed) — or null.
 */
export function outdatedReason(cmp, planAt = null) {
  const short = (id) => id.replace(/^VirtoCommerce\./, "");
  const missing = cmp.set?.missing || [];
  const extra = cmp.set?.extra || [];
  const n = cmp.behind.length + (cmp.platform.behind ? 1 : 0);
  if (!n && !missing.length && !extra.length) return null;
  const list = [...(cmp.platform.behind ? [`platform ${cmp.platform.stand} → ${cmp.platform.latest}`] : []), ...cmp.behind.slice(0, 6).map((b) => `${short(b.id)} ${b.stand} → ${b.latest}`)];
  const more = `${list.join(", ")}${n > list.length ? ", …" : ""}`;
  // D-105: the module set differs from the reference stand's.
  const setText = [
    ...(missing.length ? [`${missing.length} module(s) of the reference stand missing (${missing.map(short).join(", ")})`] : []),
    ...(extra.length ? [`${extra.length} not in it (${extra.map(short).join(", ")})`] : []),
  ].join("; ");
  const parts = [...(n ? [`${n} ${planAt ? "below it" : "behind"} (${more})`] : []), ...(setText ? [setText] : [])].join("; ");
  return planAt
    ? { code: "STAND_OUTDATED", message: `the stand is not yet on the target of the plan made ${planAt}: ${parts} — the update is not deployed yet: merge its pull request and wait for the deploy`, fixable: false }
    : { code: "STAND_OUTDATED", message: `the stand is not on the newest releases${setText ? " and the reference stand's module set" : ""}: ${parts} — update it through its vc-package.json (stand-versions.mjs plan)`, fixable: false };
}

/**
 * A link to the stand's vc-package.json → where it is: GitHub `https://github.com/<o>/<r>/blob/<branch>/<path>` (or the
 * raw form) with its raw URL for reading; Azure Repos `https://dev.azure.com/<org>/<project>/_git/<repo>?path=<path>
 * &version=GB<branch>` (read only from a local copy — reading it needs a token). null for anything else. Pure.
 */
export function parseManifestUrl(url) {
  let u;
  try { u = new URL(String(url || "")); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (u.hostname === "github.com" && parts.length >= 5 && parts[2] === "blob") {
    const [owner, repo, , branch, ...path] = parts;
    return { host: "github", repo: `${owner}/${repo}`, branch, path: path.join("/"), raw: `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${path.map(encodeURIComponent).join("/")}` };
  }
  if (u.hostname === "raw.githubusercontent.com" && parts.length >= 4) {
    const [owner, repo, branch, ...path] = parts;
    return { host: "github", repo: `${owner}/${repo}`, branch, path: path.join("/"), raw: u.href };
  }
  if (u.hostname === "dev.azure.com" && parts.length === 4 && parts[2] === "_git") {
    const path = (u.searchParams.get("path") || "").replace(/^\//, "");
    const version = u.searchParams.get("version") || "";
    if (!path || !/^GB./.test(version)) return null;
    return { host: "azure", repo: `${parts[0]}/${parts[1]}/${parts[3]}`, branch: version.slice(2), path, raw: null };
  }
  return null;
}

/** The module registries a vc-package.json names (its sources' `ModuleSources`), in order, without repeats. Pure. */
export function manifestRegistries(manifest) {
  const out = [];
  for (const s of manifest?.Sources || []) for (const u of s.ModuleSources || []) if (/^https:\/\//.test(String(u)) && !out.includes(u)) out.push(u);
  return out;
}

const VERSION_CODES = new Set(["STAND_OUTDATED", "VERSIONS_UNKNOWN"]);

/**
 * Fold a version check ({ versions, reason }) into stand.json. `record` may run again on the same check (the busy
 * check's recovery), so the previous record's version reason is replaced, never kept: a stand that was NO-GO only for
 * its versions is GO again once they check out. Returns the stand.
 */
export function foldVersions(stand, { versions, reason }) {
  const had = (stand.reasons || []).some((r) => VERSION_CODES.has(r.code));
  stand.reasons = (stand.reasons || []).filter((r) => !VERSION_CODES.has(r.code));
  if (had && !stand.reasons.length) stand.decision = "GO";
  stand.versions = versions;
  if (reason) {
    stand.reasons.push(reason);
    stand.decision = "NO-GO";
  }
  return stand;
}
