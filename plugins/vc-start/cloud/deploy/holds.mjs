// Module versions a bump must NOT take, and everything that has to stay behind with them.
//
// The registry's own checks (PlatformVersion, dependency minima, package URLs) cannot see a
// module that loads fine on paper and dies in the pod. These can only be learned from pod logs,
// so they are written down here, each with where it was seen.

import { compareVersions, findModule } from "./registry.mjs";

export const KNOWN_HOLDS = [
  {
    trigger: "VirtoCommerce.AIDocumentProcessing",
    id: "VirtoCommerce.Xapi",
    version: "3.1031.0",
    why: "Xapi 3.1032+ dropped the AutoMapper shim; every AIDocumentProcessing build then fails with "
      + "\"Cannot load dependency lib/netstandard2.1/AutoMapper.dll\", Modules health goes Unhealthy and the "
      + "new pod is never ready (seen on two environments in November 2026).",
  },
];

// Modules a NEW environment must not inherit from its base, each with where it bit. A new stand
// has nobody's mailbox behind its admin account, so anything that gates the first login on a
// delivered code locks the stand before anyone has signed in. `keepModules` keeps one.
export const KNOWN_EXCLUSIONS = [
  {
    id: "VirtoCommerce.MFA",
    why: "the admin login then demands a code sent by email to the admin's address, which on a new stand "
      + "is a mailbox nobody reads — nobody could sign in to a new "
      + "environment (December 2026) until the module was removed by a second deploy.",
  },
];

const lc = (s) => String(s || "").toLowerCase();

/**
 * Which KNOWN_EXCLUSIONS apply to a manifest, and which of them some other declared module
 * still requires (base version or the registry's newest — either one is enough to refuse).
 *
 * @param declared  [{ id, version }] every declared module, any source
 * @param keep      ids the operator chose to keep (case-insensitive)
 * @returns { drop: [{ id, why }], blocked: [{ id, by: [ids] }] }
 */
export function pickExclusions({ declared, registry, keep = [], exclusions = KNOWN_EXCLUSIONS }) {
  const kept = new Set(keep.map(lc));
  const have = new Map(declared.filter((d) => d.id).map((d) => [lc(d.id), d]));
  const drop = [];
  const blocked = [];
  for (const x of exclusions) {
    if (kept.has(lc(x.id)) || !have.has(lc(x.id))) continue;
    const by = [];
    for (const [k, d] of have) {
      if (k === lc(x.id)) continue;
      const mod = findModule(registry, d.id);
      if (!mod) continue;
      const versions = [registryVersion(registry, d.id, d.version), [...(mod.Versions || [])].sort((a, b) => compareVersions(b.Version, a.Version))[0]];
      if (versions.some((rv) => rv && (rv.Dependencies || []).some((dep) => !dep.Optional && lc(dep.Id) === lc(x.id)))) by.push(d.id);
    }
    if (by.length) blocked.push({ id: have.get(lc(x.id)).id, by });
    else drop.push({ id: have.get(lc(x.id)).id, why: x.why });
  }
  return { drop, blocked };
}

function registryVersion(registry, id, version) {
  const mod = findModule(registry, id);
  return mod ? (mod.Versions || []).find((v) => v.Version === version) || null : null;
}

/**
 * Apply KNOWN_HOLDS to an upgrade plan and pull back everything whose planned version needs a
 * newer version of something held (XCatalog 3.1027.0 needs Xapi ≥ 3.1033.0 → it stays at the
 * base version too). Repeats until nothing moves.
 *
 * @param plan       planUpgrade()'s result, bumps already filtered to GithubReleases
 * @param base       Map(lower-case id → { id, version }) of the base branch's GithubReleases modules
 * @param declared   Set of lower-case ids declared anywhere in the manifest (any source)
 * @returns { plan (bumps rewritten), held: [{ id, version, why }] }
 */
export function applyHolds({ plan, base, declared, registry, holds = KNOWN_HOLDS }) {
  const target = new Map();
  for (const [k, b] of base) target.set(k, { id: b.id, version: b.version });
  for (const bump of plan.bumps) target.set(lc(bump.id), { id: bump.id, version: bump.to });

  const held = [];
  const isHeld = new Set();
  for (const h of holds) {
    if (!declared.has(lc(h.trigger)) || !target.has(lc(h.id))) continue;
    target.set(lc(h.id), { id: target.get(lc(h.id)).id, version: h.version });
    isHeld.add(lc(h.id));
    held.push({ id: h.id, version: h.version, why: h.why });
  }

  for (let changed = true, guard = 0; changed && guard < 200; guard++) {
    changed = false;
    for (const [k, t] of target) {
      if (isHeld.has(k)) continue;
      const rv = registryVersion(registry, t.id, t.version);
      if (!rv) continue; // not listed (the registry keeps only recent versions) — cannot judge
      for (const d of rv.Dependencies || []) {
        const got = target.get(lc(d.Id));
        if (!got || !d.Version || compareVersions(got.version, d.Version) >= 0) continue;
        const back = base.get(k)?.version;
        if (!back || back === t.version) continue;
        held.push({ id: t.id, version: back, why: `${t.id} ${t.version} needs ${d.Id} ≥ ${d.Version}, which is held at ${got.version}` });
        target.set(k, { id: t.id, version: back });
        isHeld.add(k);
        changed = true;
        break;
      }
    }
  }

  const bumps = [];
  for (const [k, t] of target) {
    const b = base.get(k);
    if (b && b.version !== t.version) bumps.push({ id: b.id, from: b.version, to: t.version, source: "GithubReleases" });
  }
  return { plan: { ...plan, bumps }, held };
}

/** Dependency minima and per-module platform over a final GithubReleases version set. */
export function checkModuleSet({ versions, registry, platform }) {
  const problems = [];
  const unchecked = [];
  for (const [, t] of versions) {
    const rv = registryVersion(registry, t.id, t.version);
    if (!rv) { unchecked.push(`${t.id} ${t.version}`); continue; }
    if (rv.PlatformVersion && compareVersions(rv.PlatformVersion, platform) > 0) problems.push(`${t.id} ${t.version} needs platform ${rv.PlatformVersion}`);
    for (const d of rv.Dependencies || []) {
      const got = versions.get(lc(d.Id));
      if (got && d.Version && compareVersions(got.version, d.Version) < 0) problems.push(`${t.id} ${t.version} needs ${d.Id} ≥ ${d.Version}, declared ${got.version}`);
    }
  }
  return { problems, unchecked };
}
