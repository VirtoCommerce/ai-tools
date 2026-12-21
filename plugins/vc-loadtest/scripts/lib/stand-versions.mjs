// scripts/lib/stand-versions.mjs — is the stand on the newest releases (D-097)? PURE: versions in, a comparison and
// an updated deploy manifest out; no I/O (scripts/stand-versions.mjs and stand-step.mjs fetch the inputs).
//
// The expected versions are the newest RELEASES: every module's in the module registry (vc-modules modules_v3.json, the
// file the platform itself reads: [{ Id, Versions: [{ Version, VersionTag }] }] — a version with a VersionTag is a
// pre-release and is left out) and the platform's newest GitHub release. The stand's versions come from its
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
  return { code: "STAND_OUTDATED", message: `the stand is not on the newest releases: ${n} behind (${list.join(", ")}${n > list.length ? ", …" : ""}) — update it through the deploy manifest (stand-versions.mjs plan / pr)`, fixable: false };
}
