// cloud/deploy/registry.mjs — the module registry, https://raw.githubusercontent.com/VirtoCommerce/vc-modules/master/modules_v3.json:
// the file `packages.json`'s own `ModuleSources` points at. It lists GitHub-RELEASED modules only; a module
// shipped as a prerelease-container build is not in it, and these tools do not install one (that is
// /qa-deploy-pr's job). Absence here says "not a release", not "does not exist".
//
// JSON keys are PascalCase — `.Id`, `.Versions[].Version`, `.VersionTag`, `.PlatformVersion`, `.PackageUrl`,
// `.Dependencies`. Lower-cased paths return undefined SILENTLY, which is how a validator can look like it passed
// while checking nothing.

const timeoutSignal = (ms = 30_000) => AbortSignal.timeout(ms);
async function withRetry(fn, { tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw last;
}

export const REGISTRY_URL = "https://raw.githubusercontent.com/VirtoCommerce/vc-modules/master/modules_v3.json";

// Modules never added or bumped here, with the reason stated where the refusal happens.
export const FORBIDDEN = {
  "VirtoCommerce.ElasticSearch9":
    "standing rule: never change the search engine to fix something. The stack works on ElasticSearch8; " +
    "if products or facets don't resolve, the query or the configuration is wrong, not the engine.",
};

let cache = null;

export async function loadRegistry({ force = false, fetchImpl = fetch } = {}) {
  if (cache && !force) return cache;
  const text = await withRetry(async () => {
    const res = await fetchImpl(REGISTRY_URL, { signal: timeoutSignal() });
    if (!res.ok) throw new Error(`module registry -> ${res.status}`);
    return res.text();
  }, { label: "module registry" });
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed) || !parsed.length) throw new Error("module registry did not parse as a non-empty array");
  return (cache = parsed);
}

export function resetRegistryCache() { cache = null; }

// --- lookups ------------------------------------------------------------------------------

export function findModule(registry, id) {
  const want = String(id).toLowerCase();
  // Accept a bare name ("StateMachine") as well as the full id ("VirtoCommerce.StateMachine").
  return registry.find((m) => m.Id.toLowerCase() === want)
    || registry.find((m) => m.Id.toLowerCase() === `virtocommerce.${want}`)
    || null;
}

export function suggest(registry, id) {
  const want = String(id).toLowerCase().replace(/^virtocommerce\./, "");
  return registry.map((m) => m.Id).filter((x) => x.toLowerCase().includes(want.slice(0, Math.max(4, want.length - 2)))).slice(0, 8);
}

const isStable = (v) => !String(v.VersionTag || "").trim();

// Semver-ish numeric compare over dot-separated integers ("3.1058.0" > "3.902.0" — a string
// compare would get that backwards, and PlatformVersion gating depends on it).
export function compareVersions(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const byVersionDesc = (a, b) => compareVersions(b.Version, a.Version);

// Newest STABLE release, falling back to newest overall when a module has only prereleases.
export function latestVersion(mod, { allowPrerelease = false } = {}) {
  const all = [...(mod.Versions || [])].sort(byVersionDesc);
  const stable = all.filter(isStable);
  if (stable.length) return stable[0];
  return allowPrerelease ? all[0] || null : null;
}

export function pickVersion(mod, wanted, { allowPrerelease = false } = {}) {
  if (!wanted) return latestVersion(mod, { allowPrerelease });
  return (mod.Versions || []).find((v) => v.Version === wanted) || null;
}

// --- the load-bearing bit: which SOURCE block does this version belong in? -----------------
//
// `Version` and `PlatformVersion` are NOT enough to place a module entry. `PackageUrl` is the
// only field that says where the package actually lives, and `VersionTag` is what makes a
// version a prerelease. Declaring a prerelease under GithubReleases makes the installer build
// a github.com release URL that 404s — and ONE 404 rolls back the ENTIRE deploy, every module,
// not just the bad entry.
export function sourceForVersion(v) {
  const url = String(v.PackageUrl || "");
  if (/^https?:\/\/[^/]*blob\.core\.windows\.net\//i.test(url)) {
    const blobName = decodeURIComponent(url.split("/").pop() || "");
    return { source: "AzureBlob", entryKey: "BlobName", entryValue: blobName, url };
  }
  if (/^https?:\/\/github\.com\//i.test(url)) {
    return { source: "GithubReleases", entryKey: "Version", entryValue: v.Version, url };
  }
  return { source: null, entryKey: null, entryValue: null, url, why: url ? `PackageUrl is on an unrecognised host: ${url}` : "the registry has no PackageUrl for this version" };
}

export const isPrerelease = (v) => !isStable(v);

// Non-optional dependencies, flattened to ids.
export function requiredDependencies(v) {
  return (v.Dependencies || []).filter((d) => !d.Optional).map((d) => d.Id);
}
