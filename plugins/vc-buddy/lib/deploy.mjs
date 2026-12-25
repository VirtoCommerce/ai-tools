// Pure parts of putting a pull request's build on a test environment: VirtoCommerce/vc-deploy-dev keeps one branch
// per environment, with the storefront theme in theme/artifact.json and the platform's modules in
// backend/packages.json. Reading GitHub and git live in bin/deploy.mjs.

export const BLOB = "https://vc3prerelease.blob.core.windows.net";
const ARTIFACT = /https:\/\/vc3prerelease\.blob\.core\.windows\.net\/packages\/([A-Za-z0-9._-]+\.zip)/g;

// The build a pull request's CI published, from its body. A theme zip is `vc-theme-<name>-<version>.zip`; a module
// zip is `<Id>_<version>.zip`. The last link wins: CI rewrites the body's Artifact URL line, older links may linger.
export function artifactOf(body) {
  const files = [...String(body ?? "").matchAll(ARTIFACT)];
  if (!files.length) return null;
  const [url, file] = files.at(-1);
  const theme = file.match(/^vc-theme-[a-z0-9-]+?-(\d+\.\d+\.\d+.*)\.zip$/);
  if (theme) return { kind: "theme", url, file, version: theme[1] };
  const mod = file.match(/^([A-Za-z][\w.]*)_(\d+\.\d+\.\d+.*)\.zip$/);
  if (mod) return { kind: "module", url, file, id: mod[1], version: mod[2] };
  return null;
}

const core = (v) => String(v ?? "").match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number) ?? null;

// -1, 0 or 1 on the release numbers only (3.1024.0-pr-12 equals 3.1024.0); null when either has none.
export function compareCore(a, b) {
  const [x, y] = [core(a), core(b)];
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

const sources = (m) => (Array.isArray(m?.Sources) ? m.Sources : []);
const source = (m, name) => sources(m).find((s) => s?.Name === name);
const blobVersion = (blob, id) => (blob?.startsWith(`${id}_`) ? blob.slice(id.length + 1).replace(/\.zip$/, "") : null);
const blobId = (blob) => String(blob ?? "").match(/^([A-Za-z][\w.]*)_\d/)?.[1] ?? null;

// Module id → { version, from } as the environment's manifest pins it.
export function pinnedModules(manifest) {
  const pins = new Map();
  for (const m of source(manifest, "GithubReleases")?.Modules ?? []) if (m?.Id) pins.set(m.Id, { version: m.Version, from: "release" });
  for (const m of source(manifest, "AzureBlob")?.Modules ?? []) {
    const id = m?.Id ?? blobId(m?.BlobName);
    if (id) pins.set(id, { version: m.Version ?? blobVersion(m.BlobName, id), from: "build", blob: m.BlobName });
  }
  return pins;
}

// The manifest's text with module `id` pinned to the build `file`, or back to the release `version`. Same 2-space
// layout the branches use; `reformatted` says the original did not round-trip, so the diff is wider than the pin.
export function pinModule(text, id, { file, version }) {
  const manifest = JSON.parse(text);
  const reformatted = `${JSON.stringify(manifest, null, 2)}\n` !== text.replace(/\r\n/g, "\n").replace(/\n*$/, "\n");
  const sameModule = (m) => m?.Id === id || blobId(m?.BlobName) === id;
  let blob = source(manifest, "AzureBlob");
  const releases = source(manifest, "GithubReleases");
  if (blob) blob.Modules = (blob.Modules ?? []).filter((m) => !sameModule(m));
  if (releases) releases.Modules = (releases.Modules ?? []).filter((m) => !sameModule(m));
  if (file) {
    if (!blob) {
      blob = { Name: "AzureBlob", Container: "packages", ServiceUri: BLOB, Modules: [] };
      manifest.Sources = [blob, ...sources(manifest)];
    }
    blob.Modules.push({ BlobName: file });
  } else {
    if (!releases) throw new Error("the manifest has no GithubReleases source to pin a release in");
    releases.Modules.push({ Id: id, Version: version });
  }
  return { text: `${JSON.stringify(manifest, null, 2)}\n`, reformatted };
}

export function themeUrl(text) {
  return JSON.parse(text)?.URL ?? null;
}

export function pinTheme(text, url) {
  const manifest = JSON.parse(text);
  const before = manifest.URL;
  if (typeof before !== "string") throw new Error("theme/artifact.json has no URL");
  // Swap the value in place so the file keeps its layout.
  const swapped = text.replace(JSON.stringify(before), JSON.stringify(url));
  return JSON.parse(swapped).URL === url ? swapped : `${JSON.stringify({ ...manifest, URL: url }, null, 2)}\n`;
}

// Modules the storefront build needs newer than the environment has. `required` maps id → { version, blob } (the
// storefront's backend-packages.json); `deploying` are modules this same deployment brings.
export function behind(required, envPins, deploying = new Map()) {
  const out = [];
  for (const [id, { version: need, blob }] of required) {
    const have = deploying.get(id) ?? envPins.get(id)?.version;
    if (!have) out.push({ id, need, blob, have: null });
    else if (compareCore(have, need) === -1) out.push({ id, need, blob, have });
  }
  return out;
}

// id → { version, blob } from a storefront's backend-packages.json (the same manifest shape); the higher of several.
export function requiredModules(...manifests) {
  const need = new Map();
  for (const m of manifests) {
    if (!m) continue;
    for (const [id, { version, blob }] of pinnedModules(m)) {
      if (!need.has(id) || compareCore(need.get(id).version, version) === -1) need.set(id, { version, blob });
    }
  }
  return need;
}

// The higher PlatformVersion of several manifests.
export function requiredPlatform(...manifests) {
  return manifests.map((m) => m?.PlatformVersion).filter(Boolean).reduce((a, b) => (a === null || compareCore(a, b) === -1 ? b : a), null);
}

// The manifest's text with the platform on release `version` (a release's image tag is its version).
export function pinPlatform(text, version) {
  const manifest = JSON.parse(text);
  manifest.PlatformVersion = version;
  manifest.PlatformImageTag = version;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

// Whether a deploy workflow runs on a push to `branch`: its `push:` trigger's `branches:` list, with `*` globs.
// No workflow file, or one without a push trigger, is false.
export function deploysOnPush(workflow, branch) {
  if (!workflow) return false;
  const lines = String(workflow).split(/\r?\n/);
  const push = lines.findIndex((l) => /^\s{2}push:\s*$/.test(l));
  if (push < 0) return false;
  const end = lines.findIndex((l, i) => i > push && /^\s{0,2}\S/.test(l));
  const section = lines.slice(push + 1, end < 0 ? undefined : end);
  const at = section.findIndex((l) => /^\s+branches:/.test(l));
  if (at < 0) return true; // a push trigger with no branch filter
  const inline = section[at].match(/branches:\s*\[(.*)\]/);
  const patterns = inline ? inline[1].split(",") : [];
  if (!inline) for (let j = at + 1; j < section.length && /^\s+-\s/.test(section[j]); j++) patterns.push(section[j].replace(/^\s+-\s/, ""));
  return patterns
    .map((p) => p.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean)
    .some((p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(branch));
}

// The storefront's address from the environment's infra/environments.yml, when it names one: `<env>-storefront`, or
// `front-<env>`, as the portal names a new environment's host.
export function storefrontUrl(environmentsYml) {
  const find = (name) => String(environmentsYml ?? "").match(new RegExp(`(?:https://|host:\\s*["']?)(${name}\\.[a-z0-9.-]+)`, "i"))?.[1];
  const host = find("[a-z0-9-]+-storefront") ?? find("front-[a-z0-9-]+");
  return host ? `https://${host}/` : null;
}

// The vc-deploy-dev branch an environment address belongs to: its first host label without front-, -storefront or -platform.
export function envFromUrl(url) {
  try {
    return new URL(url).hostname.split(".")[0].replace(/^front-|-(storefront|platform|admin)$/gi, "") || null;
  } catch {
    return null;
  }
}

// Where a deployment may go when tasks have test environments of their own (`bound`: { key, env } each). `keys` are
// the task's: its own first, then its story's. Without a chosen `env` it is the task's own; another task's is refused.
export function targetEnvironment({ bound = [], keys = [], env = null }) {
  const own = keys.map((k) => bound.find((b) => b.key.toUpperCase() === k.toUpperCase())).filter(Boolean);
  const target = env ?? own[0]?.env ?? null;
  const owner = bound.find((b) => b.env === target);
  if (owner && !own.includes(owner))
    return { env: target, own: false, stop: `${target} is the test environment of another task, ${owner.key}: a deployment here would replace its build. Use this task's own environment or a shared one` };
  return { env: target, own: Boolean(owner), stop: null };
}

const doNotMerge = (p) => /do not merge|don't merge|\bdnm\b/i.test(p.title ?? "");

// Which of a task's pull requests to deploy. In a stack the top one carries everything below it; one storefront
// build and one build per module at a time, so of several independent tops in one repository the newest wins.
// Merged PRs reach an environment with their release; builds not meant to be merged and repositories without a
// deployable build are left out. `prs` carry repo, url, state, title, head, base, createdAt and build (artifactOf).
export function pickBuilds(prs) {
  const picked = [];
  const skipped = [];
  const open = prs.filter((p) => p.state === "OPEN");
  for (const p of prs.filter((x) => x.state !== "OPEN")) skipped.push({ pr: p.url, why: p.state === "MERGED" ? "merged: reaches the environment with its release" : "closed" });
  const candidates = [];
  for (const p of open) {
    if (doNotMerge(p)) skipped.push({ pr: p.url, why: "a build for checking, not meant to be merged" });
    else candidates.push(p);
  }
  const byRepo = new Map();
  for (const p of candidates) byRepo.set(p.repo, [...(byRepo.get(p.repo) ?? []), p]);
  for (const ps of byRepo.values()) {
    const above = (p) => ps.find((q) => q !== p && q.base === p.head);
    for (const p of ps) {
      const top = above(p);
      if (top) {
        let t = top;
        while (above(t)) t = above(t);
        skipped.push({ pr: p.url, why: `stacked under ${t.url}, which carries it` });
      }
    }
    const [first, ...rest] = ps.filter((p) => !above(p)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!first) continue;
    if (!first.build && !/\/vc-(frontend|theme|module-|platform)/i.test(first.repo)) {
      skipped.push({ pr: first.url, why: "nothing to deploy from this repository" });
      continue;
    }
    picked.push(first);
    for (const p of rest) skipped.push({ pr: p.url, why: `another independent part in ${p.repo}: one build per repository at a time, ${first.url} is newer` });
  }
  return { picked, skipped };
}

// Whether the storefront part knows the API a task's module changes: the module PR changes its GraphQL schema, and
// the FE part has not regenerated its types since (`notYet`: never in this PR; `stale`: the schema changed later).
export const isSchemaFile = (path) => /(^|\/)Schemas?\//i.test(path) || /\.graphql$/i.test(path);
export const isTypesFile = (path) => /(^|\/)api\/graphql\/types\.ts$/.test(path);
export function typesState({ schemaAt, typesAt }) {
  if (!schemaAt) return "none";
  if (!typesAt) return "notYet";
  return schemaAt > typesAt ? "stale" : "inSync";
}

// The pull request a build was made from ("3.1022.0-pr-63-4ca9", ".../vc-theme-b2b-vue-2.65.0-pr-2785-…zip"), or null for a release.
export function prOfBuild(s) {
  const m = String(s ?? "").match(/-pr-(\d+)-/);
  return m ? Number(m[1]) : null;
}

// What a deployment pull request's diff puts on its environment: "theme" for the storefront, else the module ids.
export function pinnedBy(diff) {
  const parts = new Set();
  for (const m of String(diff).matchAll(/^\+.*?(?:\/packages\/|"BlobName":\s*"|"Id":\s*")([A-Za-z0-9._-]+?)(?:\.zip|")/gm)) {
    const name = m[1];
    parts.add(/^vc-theme/i.test(name) ? "theme" : name.split("_")[0]);
  }
  return [...parts];
}

// Two builds of one module cannot run on one environment: the second pin replaces the first.
export function sameModuleTwice(modules) {
  const byId = new Map();
  for (const m of modules) byId.set(m.id, [...(byId.get(m.id) ?? []), m]);
  return [...byId].filter(([, ms]) => ms.length > 1).map(([id, ms]) => ({ id, prs: ms.map((m) => m.pr ?? null) }));
}

// Before a deployment: is the environment alive, and does it hold anyone else's work this one would collide with.
//   live: the storefront answered (true), did not (false), or there is nothing to ask (null);
//   runs: { theme | backend: the last deploy run's conclusion };
//   others: open deployment pull requests into the environment that are not this task's, with `overlap`, what both set;
//   replaces: what this deployment replaces that is another pull request's build, someone's test in progress.
// ownPrs: the task's own pull requests as { repo, number } (a bare number matches any repository).
export function environmentCheck({ live = null, runs = {}, others = [], changes = [], ownPrs = [] }) {
  const ours = new Set(changes.map((c) => (c.file === "theme/artifact.json" ? "theme" : c.module)).filter(Boolean));
  const own = (what, n) => ownPrs.some((o) => (typeof o === "number" ? o === n : o.number === n && (what === "theme" ? /\/vc-(frontend|theme)/i.test(o.repo) : /\/vc-(module-|platform)/i.test(o.repo))));
  const failedRuns = Object.entries(runs).filter(([, r]) => r && r.status === "completed" && r.conclusion && r.conclusion !== "success").map(([kind, r]) => ({ kind, url: r.url ?? null }));
  const othersOut = others.map((o) => ({ ...o, overlap: (o.parts ?? []).filter((p) => ours.has(p)) }));
  const replaces = changes
    .filter((c) => !c.align)
    .map((c) => ({ what: c.file === "theme/artifact.json" ? "theme" : c.module, pr: prOfBuild(c.from) }))
    .filter((x) => x.pr !== null && !own(x.what, x.pr));
  const down = live === false || failedRuns.length > 0;
  return { live, failedRuns, others: othersOut, replaces, down, collides: othersOut.some((o) => o.overlap.length) };
}

// What the operator meets on the pull request's page: "plain" (an ordinary merge), "bypass" (GitHub says it is blocked
// and lets this account go past the rule), "team" (it does not), "conflict", or "unknown". `bypasses` holds
// `current_user_can_bypass` of each ruleset on the branch; `admin` is `viewerCanMergeAsAdmin`.
export function mergeWay({ mergeable, state, admin = false, bypasses = [] }) {
  if (mergeable === "CONFLICTING" || state === "DIRTY") return "conflict";
  if (["CLEAN", "UNSTABLE", "HAS_HOOKS"].includes(state)) return "plain";
  if (state !== "BLOCKED") return "unknown";
  const allowed = bypasses.length > 0 && bypasses.every((b) => b === "always" || b === "pull_requests_only");
  return admin || allowed ? "bypass" : "team";
}
