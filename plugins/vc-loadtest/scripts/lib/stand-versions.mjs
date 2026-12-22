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
    next.PlatformVersion = platformLatest;
    if (next.PlatformImageTag !== undefined) next.PlatformImageTag = platformLatest;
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

/** The NO-GO reason for a stand behind the newest releases, or null. */
export function outdatedReason(cmp) {
  const n = cmp.behind.length + (cmp.platform.behind ? 1 : 0);
  if (!n) return null;
  const list = [...(cmp.platform.behind ? [`platform ${cmp.platform.stand} → ${cmp.platform.latest}`] : []), ...cmp.behind.slice(0, 6).map((b) => `${b.id.replace(/^VirtoCommerce\./, "")} ${b.stand} → ${b.latest}`)];
  return { code: "STAND_OUTDATED", message: `the stand is not on the newest releases: ${n} behind (${list.join(", ")}${n > list.length ? ", …" : ""}) — update it through its vc-package.json (stand-versions.mjs plan)`, fixable: false };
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
