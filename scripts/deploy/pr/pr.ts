/**
 * vc-deploy.ts pr — deploy a change's PR artifacts
 *
 * Gather ALL the fresh CI pre-release artifacts a change produced (across several
 * vc-module-* repos + vc-platform + vc-frontend) and pin them TOGETHER, in ONE manifest
 * update, onto a test environment's vc-deploy-dev branch — so a ticket's `/qa-test` run and
 * `/qa-verify-fix VCST-XXXX` have the change actually live before they test/verify.
 *
 * A real change is rarely one PR: a feature/fix spans a module + its xAPI + the storefront.
 * Each PR's CI publishes a per-PR pre-release artifact to the vc3prerelease blob
 * (`{Id}_{Version}.zip` for backend, `vc-theme-*.zip` for the storefront). This script
 * resolves every one of them and repins them all at once:
 *   • backend module  → the AzureBlob source of backend/packages.json as {Id,Version,BlobName}
 *                        (removed from GithubReleases so there is no duplicate Id)
 *   • platform        → PlatformVersion (base semver) + PlatformImageTag (the container tag CI pushed).
 *                       vc-platform publishes NO vc3prerelease zip — its PR body carries
 *                       `Image tag: ghcr.io/VirtoCommerce/platform:<tag>`, and that tag is the only
 *                       field vc-deploy-dev's deploy-backend.yml reads for the platform.
 *   • storefront theme→ the artifact URL inside theme/artifact.json
 *
 * INPUT — the artifact set is:
 *   • a tracker ticket's linked PRs across ALL repos, minus a merged PR already in its repo's latest release
 *     (listed "already released", never pinned) — unless --pr is given: then ONLY the --pr PRs, the key giving the
 *     title and the ticket's other PRs listed as "not pinned"; plus
 *   • explicit --module / --platform / --theme flags (overrides, added either way).
 * Each PR yields its LATEST vc3prerelease build (last Artifact URL in the PR body wins). Several builds of one
 * module / the platform / one storefront: an explicit one, then the PR naming the ticket, then an open PR, then
 * the newest (pickCandidate). A build whose base version is BELOW the env's pin is a VERSION DROP: warned on the
 * dry run, and --apply stops unless --allow-downgrade.
 * The explicit --pr/--module path is tracker-agnostic. Ticket-key auto-resolution uses the
 * configured tracker's dev links — Jira today (dev-status API + a PR-URL regex over the issue,
 * via JIRA_EMAIL/JIRA_API_TOKEN); on Azure Boards (or no GitHub dev-links) pass PRs via --pr.
 *
 * DELIVERY — the deploy repo (vc-deploy-dev) is write-restricted (see
 * `reference_deploy_module_pr_to_vcst_qa`): a normal contributor token 403s on a direct push,
 * and PR-merge is denied by the harness anyway. So this script never deploys autonomously:
 *   • DRY-RUN (default): print the resolved artifact table + the combined packages.json /
 *     artifact.json diff + the GitHub web-edit URL(s). Writes NOTHING.
 *   • --apply (gated): commit the combined change to a branch on the TOKEN OWNER'S FORK of
 *     vc-deploy-dev and print the one-click "open PR" compare URL into the env branch (and try
 *     to open the cross-fork PR directly if the token can). On any 403/422 it degrades to the
 *     dry-run diff + web-edit URL. A HUMAN reviews + merges to deploy; NEVER auto-merges.
 *   • --verify: read the env-branch manifest (is each target pinned there?) + the live
 *     /api/platform/modules (is it running yet?) and emit a per-target
 *     PINNED/LIVE/ADVISORY/MISSING table. Pre-release artifacts are often NOT version-bumped
 *     in module.manifest (the -pr suffix lives only in the filename), so a live-version
 *     mismatch is an ADVISORY, not a failure — confirm by behaviour + a cleared browser cache
 *     (`feedback_mcp_browser_cache`).
 *
 * ENV-AWARE: the branch + BACK_URL come from TEST_ENV / .env.<env> — vcst→vcst-qa, else the
 * branch matching the env (never hardcode vcst-qa). --env <name> targets any environment.
 *
 * Usage:
 *   npx tsx scripts/deploy/vc-deploy.ts pr <ticket-key> [options]
 *
 * Options:
 *   --env=<name>               Target env (default: resolved TEST_ENV). Picks the vc-deploy-dev branch + BACK_URL.
 *   --pr=<owner/repo#N|url>     Add a PR's latest artifact to the set (repeatable).
 *   --module=<Id=Version>       Add an explicit backend module pin (repeatable). Version = the -pr blob version.
 *   --platform=<Ver|tag|Ver=tag> Add an explicit Platform pin. A bare release version sets both fields;
 *                               a PR container tag (`3.1053.0-pr-3092-…`, or a full ghcr.io ref) keeps
 *                               PlatformVersion at the base semver and puts the tag in PlatformImageTag.
 *   --theme=<url|version>       Add an explicit storefront theme artifact (a full vc3prerelease URL, or a version).
 *   --apply                     Gated write: commit the bundle to the fork + open/print the cross-fork PR. Omit = dry-run.
 *   --dry-run                   Explicit no-op form of the default (wins over --apply if both given).
 *   --verify                    Report per-target deploy state (env-branch pin + live module version). Read-only.
 *   --skip=<owner/repo#N>       Leave one of the ticket's linked PRs out (repeatable).
 *   --allow-downgrade           Let --apply pin a build older than the env's pin (the deploy PR body says so).
 *   --fork-owner=<login>        Fork account to push --apply to (default: the token owner from `gh api user`).
 *   --message=<text>            Commit / PR title (default "VCST-XXXX: <ticket title>", else
 *                               "VCST-XXXX: deploy N artifacts to <env>" when no summary resolved).
 *                               --apply REFUSES with neither a ticket key nor --message.
 *   --password=<pw>             Admin password for the /api/platform/modules verify (else the env's secrets; none => no sign-in).
 *   --json                      Machine-readable output.
 *
 * Exit codes:
 *   0  clean dry-run plan / apply hand-off prepared / verify all-green / every linked PR already released
 *   1  a gate blocked (no artifacts resolved, a PR has no build yet, verify found a target NOT deployed,
 *      --apply on a version drop without --allow-downgrade)
 *   2  tool error: bad args, missing token, GitHub/JIRA auth or rate-limit
 *
 * Auth: reads go through vc-secrets via the vc-init bridge (`node "$VC_RUN" gh api …`, `… jira request …`), and
 * fall back to GIT_TOKEN / JIRA_EMAIL + JIRA_API_TOKEN from the env (.env.local) when there is no bridge or a call
 * through it fails. Writes use the keyring `gh` (lib/github.ts). The --verify live check needs the env's admin
 * credentials.
 */

import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { OWNER, REPO_ROOT, envFilePath, isLocalUrl, loadEnvFiles, resolveEnvCoords } from '../lib/env.ts';
import { lookedIn } from '../../lib/env-layers.mjs';
import { selectTestEnv } from '../../lib/load-env.mjs';
import { NO_CREDENTIAL, bridgeError, canRead, fetchFile, ghJson, hasBridge, setToken, vcRun, warnFallback } from '../lib/github.ts';
import { DeliverError, deliverPr } from '../lib/deliver.ts';
import type { DeliverResult } from '../lib/deliver.ts';
import { countChangedLines, editPackagesText, editThemeText, pinnedModule, storefrontCmp, tagOf, themeUrlOf } from '../lib/manifest.ts';
import type { Target } from '../lib/manifest.ts';
import { getAdminToken, liveModules, platformHealthy, probeThemeVersion, type AdminAuth } from '../lib/live.ts';
import { Exit, fail } from '../lib/exit.ts';
import { STORYBOOK_WORKFLOW, buildStorybook, editStorybookText, existingStorybookTag, storybookNeed } from './storybook.ts';
import type { StorybookNeed } from './storybook.ts';

const JIRA_BASE = (process.env.JIRA_BASE_URL || 'https://virtocommerce.atlassian.net').replace(/\/$/, '');
const ARTIFACT_RE = /https?:\/\/vc3prerelease\.blob\.core\.windows\.net\/[^\s)"'<>]+?\.zip/gi;
const PR_URL_RE = /github\.com\/(VirtoCommerce)\/([A-Za-z0-9._-]+)\/pull\/(\d+)/gi;
// A vc-platform PR does NOT publish a vc3prerelease zip — its CI pushes a CONTAINER IMAGE and the
// PR body carries `Image tag: ghcr.io/VirtoCommerce/platform:<tag>`. That tag is the only thing
// vc-deploy-dev's deploy-backend.yml reads for the platform (`PlatformImageTag` → docker build-arg),
// so it is what a platform pin actually needs. Matched case-insensitively on the image path since
// PR bodies use `VirtoCommerce` while the manifest's PlatformImage is lowercase.
const PLATFORM_IMAGE_TAG_RE = /ghcr\.io\/[A-Za-z0-9._-]+\/platform:([A-Za-z0-9._-]+)/i;
/** Leading semver of a container tag: `3.1053.0-pr-3092-2588-vcst-5532-2588d613` → `3.1053.0`. */
const SEMVER_PREFIX_RE = /^(\d+\.\d+\.\d+(?:\.\d+)?)/;

/**
 * Build a platform Target from a container tag. `PlatformVersion` keeps the tag's BASE semver while
 * `PlatformImageTag` carries the full pre-release tag — they are different fields with different
 * consumers, and writing the tag into both leaves PlatformVersion a non-semver string that anything
 * parsing it (vc-build module compat, humans reading the manifest) reads as garbage.
 */
export function platformTargetFromTag(tag: string, source: string): Target {
  const base = SEMVER_PREFIX_RE.exec(tag);
  return { kind: 'platform', version: base ? base[1] : tag, imageTag: tag, source };
}
/**
 * `--platform` accepts three forms, so the caller never has to hand-split the two manifest fields:
 *   • `3.1051.0`                                    → both fields (a plain release bump)
 *   • `3.1053.0-pr-3092-2588-vcst-5532-2588d613`     → PlatformVersion 3.1053.0 + that tag
 *   • `3.1053.0=<tag>` or a full `ghcr.io/...:<tag>` → explicit version / tag split
 */
export function parsePlatformFlag(raw: string, source: string): Target {
  const v = raw.trim();
  const fromImage = PLATFORM_IMAGE_TAG_RE.exec(v);
  if (fromImage) return platformTargetFromTag(fromImage[1], source);
  const eq = v.indexOf('=');
  if (eq > 0) return { kind: 'platform', version: v.slice(0, eq).trim(), imageTag: v.slice(eq + 1).trim(), source };
  return platformTargetFromTag(v, source);
}


// ── tracker ticket → linked PRs (Jira impl; port of qa-local-env/resolve-task.mjs) ──
// The configured tracker's dev-link lookup. Jira today; Azure Boards users pass --pr explicitly.
function jiraAuth(): string | null {
  const email = process.env.JIRA_EMAIL, token = process.env.JIRA_API_TOKEN;
  if (!email || !token) return null;
  return 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');
}
async function jiraGet(path: string): Promise<any> {
  const auth = jiraAuth();
  // vc-secrets first: vc-fix's jira.mjs through the bridge, pinned to the profile's tracker.baseUrl.
  if (hasBridge()) {
    try { return JSON.parse(await vcRun(['jira', 'request', '--method', 'GET', '--path', path])); }
    catch (e) {
      if (!auth) throw new Error(`Jira read failed through $VC_RUN (${path}): ${bridgeError(e)} — fix the bridge (/project-init --check), set JIRA_API_TOKEN in .env.local, or pass the PRs via --pr.`);
      warnFallback('Jira read', e);
    }
  }
  if (!auth) throw new Error('Tracker creds missing — store the Jira token in vc-secrets with /project-init, or set JIRA_EMAIL + JIRA_API_TOKEN in .env.local (same account), or pass the PRs via --pr (works with any tracker, incl. Azure Boards).');
  const res = await fetch(`${JIRA_BASE}${path}`, { headers: { Authorization: auth, Accept: 'application/json', 'User-Agent': 'vc-deploy-pr' } });
  if (!res.ok) throw new Error(`JIRA ${path} → ${res.status} ${res.statusText}`);
  return res.json();
}
export interface PrRef { owner: string; repo: string; number: number; source: string; }
/**
 * dev-status `detail` answers only for the `applicationType` the GitHub integration is registered under, and a
 * wrong one is an empty 200, not an error. This instance registers the new GitHub app as
 * `oAuth-com.github.integration.production`, so the type is read from `summary.byInstanceType` instead of
 * transcribed; `GitHub` stays as the fallback for the legacy DVCS connector. `expected` is the PR count the
 * summary reports, so a caller can tell "no PRs" from "PRs we could not reach".
 */
async function devStatusPrUrls(issueId: string): Promise<{ urls: string[]; expected: number | null }> {
  const sum = await jiraGet(`/rest/dev-status/latest/issue/summary?issueId=${issueId}`).catch(() => null);
  const pr = sum?.summary?.pullrequest;
  const types = new Set([...Object.keys(pr?.byInstanceType ?? {}), 'GitHub']);
  const urls = new Set<string>();
  for (const t of types) {
    const ds = await jiraGet(`/rest/dev-status/latest/issue/detail?issueId=${issueId}&applicationType=${encodeURIComponent(t)}&dataType=pullrequest`).catch(() => null);
    for (const d of ds?.detail || []) for (const p of d.pullRequests || []) if (p.url) urls.add(p.url);
  }
  return { urls: [...urls], expected: typeof pr?.overall?.count === 'number' ? pr.overall.count : null };
}
async function prsFromJira(key: string): Promise<{ summary: string | null; prs: PrRef[]; warning?: string }> {
  const issue = await jiraGet(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description,comment`);
  const found = new Map<string, PrRef>();
  const add = (owner: string, repo: string, number: number, source: string) => {
    const id = `${owner}/${repo}#${number}`;
    if (!found.has(id)) found.set(id, { owner, repo, number: Number(number), source });
  };
  const ds = await devStatusPrUrls(issue.id);
  for (const url of ds.urls) {
    PR_URL_RE.lastIndex = 0; const m = PR_URL_RE.exec(url);
    if (m) add(m[1], m[2], +m[3], 'dev-status');
  }
  const blob = JSON.stringify(issue);
  PR_URL_RE.lastIndex = 0; let m: RegExpExecArray | null;
  while ((m = PR_URL_RE.exec(blob)) !== null) add(m[1], m[2], +m[3], 'text');
  const warning = ds.expected !== null && ds.urls.length < ds.expected
    ? `ticket ${key}: Jira's Development panel reports ${ds.expected} PR(s) but only ${ds.urls.length} could be read — pass the missing ones with --pr`
    : undefined;
  return { summary: issue.fields?.summary ?? null, prs: [...found.values()], warning };
}
/**
 * Resolve a single PR's LATEST artifact → a Target (or a reason it has none).
 * Backend modules + the storefront theme publish a vc3prerelease ZIP; vc-platform instead publishes
 * a CONTAINER IMAGE, so its PR body has an empty "Artifact URL:" and an `Image tag:` line — which is
 * checked before giving up, otherwise every platform PR reads as "CI still running" forever.
 */
/** The storefront repos whose PRs publish a storefront build, and a fork of either (a customer theme). */
export const STOREFRONT_REPO_RE = /^vc-frontend(-next)?$/i;
/** A storefront build's product: its zip name before the version (`vc-theme-b2b-vue`, `vc-frontend-next`, a fork's). */
export const storefrontProduct = (urlOrFile: string): string =>
  decodeURIComponent(urlOrFile.split('/').pop() || '').replace(/\.zip$/i, '').replace(/-\d+\.\d+\.\d+.*$/, '').toLowerCase();

export function artifactFromPrBody(
  ref: PrRef,
  body: string,
  state: string,
  /** The PR's repo is a fork of a storefront repo (a customer theme): its zip is a storefront build. */
  storefrontFork = false,
): { target?: Target; state?: string; note: string; unrecognised?: true } {
  const urls = (body || '').match(ARTIFACT_RE) || [];
  const src = `PR ${ref.owner}/${ref.repo}#${ref.number}`;
  const imageTag = PLATFORM_IMAGE_TAG_RE.exec(body || '')?.[1];
  // Platform pin, tag-only (the normal vc-platform case — no zip is ever published).
  if (urls.length === 0) {
    if (imageTag) {
      const t = platformTargetFromTag(imageTag, src);
      return { target: t, state, note: `${src} [${state}] → Platform ${t.version} (image tag ${t.imageTag})` };
    }
    return { state, note: `${src} [${state}]: no vc3prerelease Artifact URL or platform image tag yet (CI still running?)` };
  }
  const url = urls[urls.length - 1]; // last wins (bodies sometimes list older→newer)
  const file = decodeURIComponent(url.split('/').pop() || '');
  if (STOREFRONT_REPO_RE.test(ref.repo) || /^(vc-theme|vc-frontend)/i.test(file)) {
    return { target: { kind: 'theme', themeUrl: url, source: src }, state, note: `${src} [${state}] → theme ${file}` };
  }
  // A platform build that ALSO published a zip: keep the zip's version as PlatformVersion but prefer
  // the body's image tag for PlatformImageTag — the tag is what the deploy actually pulls.
  const platform = (version: string) => {
    const t: Target = { kind: 'platform', version, imageTag: imageTag ?? version, source: src };
    const suffix = t.imageTag !== version ? ` (image tag ${t.imageTag})` : '';
    return { target: t, state, note: `${src} [${state}] → Platform ${version}${suffix}` };
  };
  const fm = file.replace(/\.zip$/i, '').match(/^(VirtoCommerce\.[A-Za-z0-9.]+)_(\d.*)$/);
  if (fm) {
    if (fm[1] === 'VirtoCommerce.Platform') return platform(fm[2]);
    return { target: { kind: 'module', id: fm[1], version: fm[2], blobName: file, source: src }, state, note: `${src} [${state}] → ${fm[1]}=${fm[2]}` };
  }
  // vc-platform repo build whose file isn't the VirtoCommerce.Platform pattern.
  if (ref.repo.toLowerCase() === 'vc-platform') {
    const pv = file.replace(/\.zip$/i, '').match(/_(\d.*)$/);
    if (pv) return platform(pv[1]);
  }
  if (storefrontFork) return { target: { kind: 'theme', themeUrl: url, source: src }, state, note: `${src} [${state}] → theme ${file} (storefront fork)` };
  return { state, note: `${src} [${state}]: artifact not recognised (${file}) — not a module, platform or storefront build`, unrecognised: true };
}
/** What the PR itself says, beyond its build: used to pick between PRs that build the same thing and to explain
 *  a version drop. `state` is `merged` for a merged PR (GitHub reports it as `closed`). */
export interface PrMeta { title: string; headRef: string; headSha: string; baseRef: string; state: string; mergeSha: string | null; }
export const prMetaOf = (pr: any): PrMeta => ({
  title: String(pr?.title ?? ''), headRef: String(pr?.head?.ref ?? ''), headSha: String(pr?.head?.sha ?? ''),
  baseRef: String(pr?.base?.ref ?? ''), state: pr?.merged_at ? 'merged' : String(pr?.state ?? ''),
  mergeSha: pr?.merged_at ? (pr.merge_commit_sha ?? null) : null,
});
const prApi = (ref: PrRef) => `https://api.github.com/repos/${ref.owner}/${ref.repo}`;
type Resolved = { target?: Target; state?: string; note: string; unrecognised?: true; meta?: PrMeta };

/** Network wrapper: fetch the PR (unless the caller already has it), then delegate the (pure, unit-tested) body
 *  parse. An artifact the name does not place is re-read once as a storefront build when the repo is a fork of a
 *  storefront repo. */
async function artifactFromPr(ref: PrRef, fetched?: any): Promise<Resolved> {
  const pr = fetched ?? await ghJson(`${prApi(ref)}/pulls/${ref.number}`);
  if (!pr) return { note: `${ref.owner}/${ref.repo}#${ref.number}: not found` };
  const meta = prMetaOf(pr);
  const a = artifactFromPrBody(ref, pr.body || '', meta.state);
  if (!a.unrecognised) return { ...a, meta };
  const repo = await ghJson(prApi(ref)).catch(() => null);
  const upstream = [repo?.parent?.full_name, repo?.source?.full_name].filter(Boolean).map((n: string) => n.split('/').pop()!);
  return { ...(upstream.some((n) => STOREFRONT_REPO_RE.test(n)) ? artifactFromPrBody(ref, pr.body || '', meta.state, true) : a), meta };
}

/**
 * The repo's latest release already holds this merged PR's merge commit ⇒ the change is live wherever that
 * release is, and its (older) PR build must not be pinned. A ticket's Development panel links every PR that
 * ever mentioned the key, merged ones of other tickets included (VCST-7005: VCST-6670 linked #28 and #37 of
 * VCST-6255/6256 next to its own #40). `compare/<tag>...<sha>` is `behind`/`identical` when the commit is an
 * ancestor of the tag. A squash-merged release, no release or an unreadable compare answers null (not known),
 * and the PR then goes through the choice and the version-drop check like any other.
 */
async function releasedIn(ref: PrRef, meta: PrMeta): Promise<string | null> {
  if (!meta.mergeSha) return null;
  const rel = await ghJson(`${prApi(ref)}/releases/latest`).catch(() => null);
  if (!rel?.tag_name) return null;
  const cmp = await ghJson(`${prApi(ref)}/compare/${encodeURIComponent(rel.tag_name)}...${meta.mergeSha}`).catch(() => null);
  return cmp && (cmp.status === 'behind' || cmp.status === 'identical') ? String(rel.tag_name) : null;
}

/**
 * Several builds of one module / the platform / one storefront product: which is pinned. An explicit target
 * (--pr, --module, --platform, --theme) first, then a ticket PR whose title or branch names the ticket, then an
 * open PR, then a merged or closed one. A tie goes to an override (--module, --platform, --theme: a target with no
 * PR number), the later one of several; between PRs, to the newer one (the higher number). An override is what the
 * operator typed over a PR build, so a --pr build of the same module never displaces it. "Last read wins" pinned a
 * merged PR of another ticket instead of the ticket's own (VCST-7005).
 */
export interface Candidate { target: Target; explicit: boolean; meta?: PrMeta; number?: number; }
export function rankOf(c: Candidate, key?: string): { rank: number; why: string } {
  if (c.explicit || !c.meta) return { rank: 0, why: 'named explicitly' };
  const k = key ? new RegExp(`(^|[^A-Za-z0-9])${key.replace(/[-]/g, '\\-')}($|[^0-9])`, 'i') : null;
  if (k && (k.test(c.meta.title) || k.test(c.meta.headRef))) return { rank: 1, why: `names ${key}` };
  return c.meta.state === 'open' ? { rank: 2, why: 'open PR' } : { rank: 3, why: `${c.meta.state} PR` };
}
export function pickCandidate(cs: Candidate[], key?: string): { winner: Candidate; why: string } {
  let best = cs[0];
  for (const c of cs.slice(1)) {
    const a = rankOf(best, key).rank, b = rankOf(c, key).rank;
    const wins = c.number === undefined || (best.number !== undefined && c.number >= best.number);
    if (b < a || (b === a && wins)) best = c;
  }
  return { winner: best, why: rankOf(best, key).why };
}

/** The base version a build would move the stand to is LOWER than what it runs now: pinning it rolls the stand
 *  back and removes what shipped in between (VCST-7005: a PR build 31 commits behind dev took 3.1026 → 3.1018). */
export const isDowngrade = (current: string | null | undefined, proposed: string | null | undefined): boolean =>
  !!current && !!proposed && /^\d/.test(current) && /^\d/.test(proposed) && storefrontCmp(proposed, current) < 0;

export function parsePrRef(ref: string): PrRef | null {
  const url = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(ref);
  if (url) return { owner: url[1], repo: url[2], number: +url[3], source: '--pr' };
  const short = /^(?:([^/\s]+)\/)?([a-z0-9._-]+)#(\d+)$/i.exec(ref);
  return short ? { owner: short[1] || OWNER, repo: short[2], number: +short[3], source: '--pr' } : null;
}


// ── main ─────────────────────────────────────────────────────────────────────
export async function runPr(args: string[]): Promise<void> {
  const flag = (n: string) => args.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
  const flags = (n: string) => args.filter((a) => a.startsWith(`--${n}=`)).map((a) => a.split('=').slice(1).join('='));
  const has = (n: string) => args.includes(`--${n}`);
  const asJson = has('json');
  const apply = has('apply') && !has('dry-run');
  const verify = has('verify');
  // The target env: `--env=<name>`, `--env <name>` (as the argument hint writes it — that form used to be
  // ignored, deploying to the session's env instead), or a bare env-shaped token
  // (`/qa-deploy-pr VCST-6314 vcptcore_dev`). A ticket key always has a dash, an env name never does, so a
  // mistyped env fails here instead of falling back to the session's env.
  const envAt = args.indexOf('--env');
  const positionals = args.filter((a, i) => !a.startsWith('--') && !(envAt !== -1 && i === envAt + 1));
  const envArgs = [...new Set([flag('env'), envAt !== -1 ? args[envAt + 1] : undefined, ...positionals.filter((a) => /^[a-z0-9_]+$/.test(a))].filter((a): a is string => !!a))];
  if (envArgs.length > 1) fail(`two envs named: ${envArgs.join(', ')} — name one.`);
  const named = envArgs[0];
  // The ticket key fills QA_ENV_PATH's <ticket> folders, so the ticket's own stand is an env here too.
  const ticketArg = positionals.find((a) => /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(a))?.toUpperCase();
  if (named !== undefined && !existsSync(envFilePath(named, ticketArg))) {
    fail(`unknown env "${named}": there is no ${basename(envFilePath(named, ticketArg))} in ${lookedIn(named, { root: REPO_ROOT, ticket: ticketArg })}.`);
  }
  const key = positionals.find((a) => a !== named)?.toUpperCase();

  // The session env as every entry point resolves it (TEST_ENV, else this session's binding, else
  // .env.test-env, else vcst): reading TEST_ENV alone sent a checkout whose env is set only in
  // .env.test-env to vcst / vcst-qa. selectTestEnv writes only TEST_ENV to process.env, so loadEnvFiles' ambientWins
  // still lets only what the environment passed beat the files.
  const sessionEnv = selectTestEnv('vcst');
  loadEnvFiles(sessionEnv);
  const env = named || sessionEnv;
  const c = resolveEnvCoords(env, flag('password'), ticketArg);
  // A local stand runs the ticket's own build on this machine: no vc-deploy-dev branch, nothing to deploy. Say so
  // before any tracker or GitHub call.
  if (isLocalUrl(c.backUrl)) fail(`${env} is a local stand (BACK_URL ${c.backUrl}): there is nothing to deploy — it runs the ticket's own build. Name a cloud stand's env.`);
  setToken(process.env.GIT_TOKEN || process.env.GITHUB_TOKEN || process.env.GITHUB_PERSONAL_ACCESS_TOKEN);
  if (!canRead()) fail(NO_CREDENTIAL);

  // ── 1. resolve the artifact set ──
  const targets: Target[] = [];
  const resolveNotes: string[] = [];
  const unrecognised: string[] = []; // PRs with a build nothing here can place: reported, and --apply stops on them
  let summary: string | null = null;
  const themeRefs = new Map<Target, PrRef>(); // each storefront PR, whose Storybook may need deploying too
  // --skip=<owner/repo#N>: leave one of the ticket's linked PRs out (a build nothing here can place, or a
  // storefront PR not meant for this env). Without it, the only way past such a PR was dropping the ticket key.
  const skip = flags('skip').map((s) => { const p = parsePrRef(s); if (!p) fail(`--skip could not be parsed: "${s}" (want owner/repo#N or a PR URL).`); return p; });
  const skipped = (r: PrRef) => skip.some((s) => s.owner.toLowerCase() === r.owner.toLowerCase() && s.repo.toLowerCase() === r.repo.toLowerCase() && s.number === r.number);

  const origin = new Map<Target, { ref: PrRef; meta?: PrMeta; explicit: boolean }>(); // the PR each target came from
  const released: string[] = [];   // ticket PRs already in a release: nothing of theirs to deploy
  const explicitPrs = flags('pr').map((ref) => { const p = parsePrRef(ref); if (!p) fail(`--pr could not be parsed: "${ref}" (want owner/repo#N or a PR URL).`); return p; });
  const samePr = (a: PrRef, b: PrRef) => a.owner.toLowerCase() === b.owner.toLowerCase() && a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number;
  const take = (a: Resolved, ref: PrRef, explicit: boolean) => {
    // A merged PR with no build (a docs or tooling repo linked to the ticket) has nothing to deploy and never will:
    // reporting it as "CI still running?" raised the "NO CI build yet" warning on every run.
    if (!a.target && !a.unrecognised && a.meta?.state === 'merged') { resolveNotes.push(`PR ${ref.owner}/${ref.repo}#${ref.number} [merged]: publishes no build — nothing to deploy`); return; }
    resolveNotes.push(a.note);
    if (a.target) { targets.push(a.target); origin.set(a.target, { ref, meta: a.meta, explicit }); }
    if (a.target?.kind === 'theme') themeRefs.set(a.target, ref);
    if (a.unrecognised) unrecognised.push(a.note);
  };
  if (key) {
    if (!/^[A-Z][A-Z0-9]{1,9}-\d+$/.test(key)) fail(`"${key}" is not a ticket key. Usage: vc-deploy.ts pr <ticket-key> [--pr ...] [--module Id=Ver] [--platform Ver] [--theme url] [--skip owner/repo#N]`);
    // A tracker lookup failure is only FATAL when the ticket is the sole source of targets. With an
    // explicit --pr/--module/--platform/--theme the run is tracker-agnostic by design (Azure Boards,
    // no dev-links, dead creds) — the key then only labels the branch / commit message.
    const explicit = explicitPrs.length + flags('module').length + flags('theme').length + (flag('platform') ? 1 : 0) > 0;
    const r = await prsFromJira(key).catch((e) => {
      if (!explicit) fail(e.message);
      resolveNotes.push(`ticket ${key}: tracker lookup FAILED (${e.message}) — using the explicit targets only`);
      return { summary: null, prs: [] as PrRef[] };
    });
    summary = r.summary;
    if ('warning' in r && r.warning) resolveNotes.push(r.warning);
    for (const ref of r.prs) {
      // A previous deploy PR for this ticket is linked to it too; it is the delivery, not an artifact.
      if (ref.owner === c.deployOwner && ref.repo === c.deployRepo) continue;
      const id = `PR ${ref.owner}/${ref.repo}#${ref.number}`;
      // --pr names the PRs to deploy: the key then only gives the title, and the ticket's other PRs are listed,
      // never pulled in (VCST-7005). --module/--platform/--theme still add to the ticket's PRs, as overrides.
      if (explicitPrs.length) { if (!explicitPrs.some((p) => samePr(p, ref))) resolveNotes.push(`${id}: linked to ${key}, not pinned (--pr names the PRs to deploy)`); continue; }
      if (skipped(ref)) { resolveNotes.push(`${id}: left out (--skip)`); continue; }
      const pr = await ghJson(`${prApi(ref)}/pulls/${ref.number}`);
      if (!pr) { resolveNotes.push(`${ref.owner}/${ref.repo}#${ref.number}: not found`); continue; }
      const tag = await releasedIn(ref, prMetaOf(pr));
      if (tag) { const n = `${id} [merged]: already released in ${tag} — left out (its change is live wherever ${tag} is)`; resolveNotes.push(n); released.push(n); continue; }
      take(await artifactFromPr(ref, pr), ref, false);
    }
  }
  for (const parsed of explicitPrs) take(await artifactFromPr(parsed), parsed, true);
  for (const raw of flags('module')) {
    const i = raw.indexOf('='); if (i < 0) fail(`--module wants Id=Version, got "${raw}"`);
    const id = raw.slice(0, i).trim(), version = raw.slice(i + 1).trim();
    targets.push({ kind: 'module', id, version, blobName: `${id}_${version}.zip`, source: '--module' });
  }
  const platformFlag = flag('platform');
  if (platformFlag) targets.push(parsePlatformFlag(platformFlag, '--platform'));
  for (const raw of flags('theme')) {
    const themeUrl = /^https?:\/\//.test(raw) ? raw : `https://vc3prerelease.blob.core.windows.net/packages/vc-theme-b2b-vue-${raw}.zip`;
    targets.push({ kind: 'theme', themeUrl, source: '--theme' });
  }

  // De-dup: several builds of one module, of the platform or of one storefront product → pickCandidate (explicit,
  // then the PR naming the ticket, then open, then newest). An env runs ONE storefront: an explicit --theme always
  // wins; otherwise, of several storefront products (a ticket with a vc-frontend and a vc-frontend-next PR) the one
  // the env runs is pinned, and when none is, the run stops rather than guess.
  const groups = new Map<string, Candidate[]>();
  for (const t of targets) {
    const g = t.kind === 'module' ? `module:${t.id}` : t.kind === 'platform' ? 'platform' : `theme:${storefrontProduct(t.themeUrl!)}`;
    const o = origin.get(t);
    const cand: Candidate = { target: t, explicit: o ? o.explicit : true, meta: o?.meta, number: o?.ref.number };
    groups.set(g, [...(groups.get(g) ?? []), cand]);
  }
  const byModule = new Map<string, Target>();
  let platformT: Target | undefined; let themeT: Target | undefined;
  const themeTargets: Target[] = [];
  for (const [g, cs] of groups) {
    const { winner, why } = pickCandidate(cs, key);
    if (cs.length > 1) resolveNotes.push(`${g.replace(/^module:/, '')}: ${cs.length} builds — pinned ${winner.target.source} (${why}); left out ${cs.filter((x) => x !== winner).map((x) => x.target.source).join(', ')}`);
    const t = winner.target;
    if (t.kind === 'module') byModule.set(t.id!, t);
    else if (t.kind === 'platform') platformT = t;
    else themeTargets.push(t);
  }
  const theme = themeTargets.length ? await fetchFile(c, c.themePath).catch((e) => fail(e.message)) : null;
  const explicitTheme = themeTargets.filter((t) => t.source === '--theme').pop();
  if (explicitTheme) {
    themeT = explicitTheme;
    if (themeTargets.length > 1) resolveNotes.push(`storefront: --theme is pinned; the PR storefront build(s) are left out`);
  } else if (themeTargets.length === 1) themeT = themeTargets[0];
  else if (themeTargets.length > 1) {
    const running = storefrontProduct(editThemeText(theme!.text, '', { anyUrl: true }).from ?? '');
    const match = themeTargets.filter((t) => storefrontProduct(t.themeUrl!) === running);
    if (match.length !== 1) fail(`${themeTargets.length} storefront builds resolved (${themeTargets.map((t) => `${storefrontProduct(t.themeUrl!)} from ${t.source}`).join(', ')}) and ${env} runs ${running || 'none recognised'} — pass the one to pin with --theme=<url>, or leave the others out with --skip=<owner/repo#N>.`);
    themeT = match[0];
    resolveNotes.push(`storefront: ${env} runs ${running}, so ${themeT.source} is pinned; the other storefront build(s) are left out`);
  }
  const themeRef = themeT ? themeRefs.get(themeT) : undefined;
  const modules = [...byModule.values()];
  const bundle = [...modules, ...(platformT ? [platformT] : []), ...(themeT ? [themeT] : [])];

  // Storybook: only for a storefront PR that changes what Storybook renders (--storybook forces,
  // --no-storybook skips). The image is built on --apply only — a dry-run never dispatches CI.
  let sbNeed: StorybookNeed | null = null;
  let sbTag: { tag: string; runUrl: string } | null = null;
  if (themeRef && !has('no-storybook')) {
    sbNeed = await storybookNeed(themeRef).catch((e) => { resolveNotes.push(`Storybook: could not read PR files (${e.message})`); return null; });
    if (sbNeed && has('storybook') && !sbNeed.needed) { sbNeed.needed = true; sbNeed.reasons = ['--storybook']; }
    if (sbNeed?.needed) sbTag = await existingStorybookTag(themeRef, sbNeed).catch(() => null);
    if (sbNeed) resolveNotes.push(sbNeed.needed
      ? `Storybook: needed (${sbNeed.reasons.join(', ')}; ${sbNeed.files.length} file(s)) → ${sbTag ? `reusing ${sbTag.tag} (${sbTag.runUrl})` : `--apply builds ${STORYBOOK_WORKFLOW} on ${sbNeed.headRef}`}`
      : 'Storybook: not needed — the PR changes no stories, ui-kit, styles or Storybook config (--storybook forces it)');
  }
  const sbFile = sbNeed?.needed ? await fetchFile(c, c.storybookPath).catch(() => null) : null;
  if (sbNeed?.needed && !sbFile) { resolveNotes.push(`Storybook: ${c.branch} has no ${c.storybookPath} — not deployed on this env`); sbNeed.needed = false; }

  if (!asJson) {
    console.log(`\nDeploy PR artifacts → ${env} (${c.deployOwner}/${c.deployRepo}@${c.branch})`);
    if (key) console.log(`Ticket:  ${key}${summary ? ` — ${summary}` : ''}`);
    if (resolveNotes.length) { console.log('Resolved PR artifacts:'); for (const n of resolveNotes) console.log(`  · ${n}`); }
  }
  // The note says "no vc3prerelease Artifact URL or platform image tag yet": matching "... URL yet" never fired.
  const noArtifactPr = resolveNotes.some((n) => /no vc3prerelease Artifact URL/.test(n));
  if (bundle.length === 0) {
    // Every linked PR is already released and nothing else is pending: there is nothing to deploy, which is an
    // answer, not a blocked gate.
    if (released.length && !unrecognised.length && !noArtifactPr) {
      if (asJson) console.log(JSON.stringify({ env, branch: c.branch, key, summary, bundle: [], released, nothingToApply: true }, null, 2));
      else console.log(`\nNothing to deploy — every linked PR is already released (listed above). Check the stand runs that release: npm run preflight -- --for ticket --ticket ${key} --env ${env}`);
      throw new Exit(0);
    }
    if (!asJson) console.error(`[deploy-pr] No artifacts resolved${unrecognised.length ? ` — ${unrecognised.length} PR build(s) not recognised, listed above` : ''}. Pass --pr / --module / --platform / --theme, or a JIRA key whose PRs have published CI builds.`);
    throw new Exit(1);
  }

  // ── 2. read current manifest(s) ──
  const pkg = await fetchFile(c, c.packagesPath).catch((e) => fail(e.message));

  // ── 3. compute the combined diff + a per-target row (minimal text surgery, fallback to reserialize) ──
  interface Row { target: Target; current: string; proposed: string; }
  const rows: Row[] = [];
  for (const t of modules) { const cur = pinnedModule(pkg.json, t.id!); rows.push({ target: t, current: cur ? `${cur.version} (${cur.source})` : 'absent', proposed: `${t.version} (AzureBlob)` }); }
  if (platformT) {
    // Show the TAG, not just the version — for a PR pre-release they differ, and the tag is what
    // actually gets deployed. Hiding it made the table read as a no-op re-pin of the same version.
    const curTag = pkg.json.PlatformImageTag !== undefined ? String(pkg.json.PlatformImageTag) : null;
    const curVer = String(pkg.json.PlatformVersion ?? 'absent');
    const newTag = tagOf(platformT);
    rows.push({
      target: platformT,
      current: curTag && curTag !== curVer ? `${curVer} → tag ${curTag}` : curVer,
      proposed: newTag !== platformT.version ? `${platformT.version} → tag ${newTag}` : platformT.version!,
    });
  }
  const pkgTouched = modules.length > 0 || !!platformT;
  const pkgEdit = pkgTouched ? editPackagesText(pkg.text, pkg.json, modules, platformT) : { text: pkg.text, minimal: true };
  const newPkgText = pkgEdit.text;
  const pkgMinimal = pkgEdit.minimal;
  const pkgChanged = countChangedLines(pkg.text, newPkgText);

  let newThemeText: string | null = null;
  let themeForeign: string | null = null;   // the non-vc-theme build this pin replaces (e.g. vc-frontend-next)
  if (themeT && theme) {
    const te = editThemeText(theme.text, themeT.themeUrl!, { anyUrl: true });
    rows.push({ target: themeT, current: te.from ? te.from.split('/').pop()! : 'absent', proposed: themeT.themeUrl!.split('/').pop()! });
    if (te.from) newThemeText = te.text;
    // Another storefront PRODUCT (vc-frontend ↔ vc-frontend-next ↔ a customer theme), not just another build of it.
    if (te.from && storefrontProduct(te.from) !== storefrontProduct(themeT.themeUrl!)) themeForeign = te.from.split('/').pop()!;
    if (!asJson) {
      if (!te.from) console.error(`[deploy-pr] ⚠ ${c.themePath} has no single "URL" field to replace — --apply stops; edit it by hand.`);
      else if (themeForeign) console.error(`[deploy-pr] ⚠ ${env} runs a different storefront (${themeForeign}) — this pin REPLACES it. Restore it after verification.`);
    }
  }

  // ── version drop: a build older than what the env pins rolls the stand back (VCST-7005) ──
  // Compared on the base version by the storefront's rule (a PR tail dropped), so 3.1026.0-pr-40 over 3.1026.0 is
  // not a drop. A storefront of another product is a replacement, already warned above, not a drop.
  const downgrades: { target: Target; label: string; from: string; to: string; behind?: string }[] = [];
  for (const t of modules) { const cur = pinnedModule(pkg.json, t.id!); if (isDowngrade(cur?.version, t.version)) downgrades.push({ target: t, label: t.id!, from: cur!.version, to: t.version! }); }
  if (platformT && isDowngrade(String(pkg.json.PlatformVersion ?? ''), platformT.version)) downgrades.push({ target: platformT, label: 'Platform', from: String(pkg.json.PlatformVersion), to: platformT.version! });
  if (themeT && theme && !themeForeign) {
    const verOf = (f: string) => f.replace(/\.zip$/i, '').slice(storefrontProduct(f).length + 1);
    const cur = editThemeText(theme.text, '', { anyUrl: true }).from?.split('/').pop();
    const next = themeT.themeUrl!.split('/').pop()!;
    if (cur && isDowngrade(verOf(cur), verOf(next))) downgrades.push({ target: themeT, label: 'Theme', from: verOf(cur), to: verOf(next) });
  }
  for (const d of downgrades) {
    // Name the cause when the build is a PR's: its branch is behind its base, so CI built it from old code.
    const o = origin.get(d.target);
    if (!o?.meta?.baseRef || !o.meta.headSha) continue;
    const cmp = await ghJson(`${prApi(o.ref)}/compare/${encodeURIComponent(o.meta.baseRef)}...${o.meta.headSha}`).catch(() => null);
    if (cmp?.behind_by) d.behind = `the PR branch is ${cmp.behind_by} commit(s) behind ${o.meta.baseRef}`;
  }
  const dropLine = (d: (typeof downgrades)[number]) => `${d.label} ${d.from} → ${d.to} (${d.target.source})${d.behind ? ` — ${d.behind}` : ''}`;
  const allowDowngrade = has('allow-downgrade');

  const webEditPkg = `https://github.com/${c.deployOwner}/${c.deployRepo}/edit/${c.branch}/${c.packagesPath}`;
  const webEditTheme = `https://github.com/${c.deployOwner}/${c.deployRepo}/edit/${c.branch}/${c.themePath}`;
  // What --apply would actually change. A target already pinned edits nothing; the dry run must not offer an
  // apply that then stops on "nothing to commit". Storybook changes unless its tag is known and already pinned.
  const pkgChanges = pkgTouched && newPkgText !== pkg.text;
  const themeChanges = newThemeText !== null && newThemeText !== theme!.text;
  const sbChanges = !!(sbNeed?.needed && sbFile && (!sbTag || editStorybookText(sbFile.text, '').from !== sbTag.tag));
  const nothingToApply = !pkgChanges && !themeChanges && !sbChanges;

  if (!asJson) {
    console.log(`\n${'Artifact'.padEnd(42)}  ${'Current'.padEnd(26)}  Proposed`);
    console.log('─'.repeat(104));
    for (const r of rows) {
      const label = r.target.kind === 'module' ? r.target.id! : r.target.kind === 'platform' ? 'Platform' : 'Theme';
      console.log(`${label.padEnd(42)}  ${r.current.padEnd(26)}  ${r.proposed}`);
    }
    if (sbNeed?.needed && sbFile) console.log(`${'Storybook'.padEnd(42)}  ${String(editStorybookText(sbFile.text, '').from ?? 'absent').padEnd(26)}  ${sbTag ? sbTag.tag : `(built on --apply from ${sbNeed.headRef} @ ${sbNeed.headSha.slice(0, 8)})`}`);
    console.log('─'.repeat(104));
    if (pkgTouched) console.log(`packages.json: ${pkgChanged} line(s) change${!pkgMinimal ? `  ⚠ could not do a minimal edit (manifest shape unexpected) — fell back to a full reserialize; JSON is semantically identical, review the PR with "Hide whitespace changes" enabled` : ' (minimal)'}`);
    if (noArtifactPr) console.log('⚠ Some linked PRs have NO CI build yet — they are omitted. Re-run once their CI publishes.');
    for (const n of unrecognised) console.log(`⚠ NOT DEPLOYABLE AS IS: ${n} — --apply stops; leave the PR out with --skip=<owner/repo#N> (and pin what it should deploy with --module/--platform/--theme).`);
    if (themeT && newThemeText === null) console.log(`⚠ NOT DEPLOYABLE AS IS: the storefront build cannot be placed in ${c.themePath} — --apply stops; edit it by hand: ${webEditTheme}`);
    for (const d of downgrades) console.log(`⚠ VERSION DROP: ${dropLine(d)} — pinning it rolls ${env} back and removes what shipped in between. ${allowDowngrade ? '--allow-downgrade given: --apply pins it anyway.' : '--apply stops; rebase the PR so CI publishes a newer build, or pass --allow-downgrade.'}`);
  }

  // ── VERIFY (read-only live/branch state) ──
  if (verify) {
    let token: AdminAuth | null = null, live: Record<string, string> | null = null;
    if (c.backUrl) { token = await getAdminToken(c); if (token) live = await liveModules(c, token); }
    const vrows: { label: string; pinned: string; liveVer: string; verdict: string }[] = [];
    let anyMissing = false;
    for (const t of modules) {
      const cur = pinnedModule(pkg.json, t.id!);
      const pinned = cur && (cur.blobName === t.blobName || cur.version === t.version) ? 'yes' : 'no';
      const lv = live ? (live[t.id!.toLowerCase()] ?? '—') : '?';
      let verdict = 'MISSING';
      if (pinned === 'yes') verdict = live ? (lv === t.version ? 'LIVE' : 'ADVISORY (pinned; live version differs — pre-release not bumped)') : 'PINNED';
      if (verdict === 'MISSING') anyMissing = true;
      vrows.push({ label: t.id!, pinned, liveVer: lv, verdict });
    }
    if (platformT) {
      // The IMAGE TAG is the load-bearing field (deploy-backend.yml reads only PlatformImageTag), so
      // checking PlatformVersion alone reported PINNED for a branch still running the old container.
      const wantTag = tagOf(platformT);
      const ok = String(pkg.json.PlatformImageTag ?? pkg.json.PlatformVersion) === wantTag;
      const healthy = c.backUrl ? await platformHealthy(c) : false;
      vrows.push({ label: 'Platform', pinned: ok ? 'yes' : 'no', liveVer: healthy ? 'healthy' : '?', verdict: ok ? (healthy ? 'LIVE' : 'PINNED') : 'MISSING' });
      if (!ok) anyMissing = true;
    }
    if (themeT && theme) {
      const file = themeT.themeUrl!.split('/').pop()!;
      const has = (themeUrlOf(theme.text) ?? '').split('/').pop() === file;
      // Live: the storefront's version (meta tag, else bundle) is the zip name minus its product prefix.
      const want = file.replace(/\.zip$/i, '').slice(storefrontProduct(file).length + 1);
      const tv = await probeThemeVersion(c.frontUrl ?? '');
      const live = tv.ok ? tv.version : null;
      const isLive = !!live && (live === want || want.startsWith(`${live}-`) || live.startsWith(`${want}-`));
      vrows.push({ label: 'Theme', pinned: has ? 'yes' : 'no', liveVer: live ?? '?', verdict: !has ? 'MISSING' : isLive ? 'LIVE' : 'PINNED' });
      if (!has) anyMissing = true;
    }
    if (sbNeed?.needed && sbFile) {
      // A storybook-ci tag ends with the 8-char head SHA it was built from.
      const cur = editStorybookText(sbFile.text, '').from ?? '';
      const ok = cur.endsWith(`-${sbNeed.headSha.slice(0, 8)}`);
      vrows.push({ label: 'Storybook', pinned: ok ? 'yes' : 'no', liveVer: '—', verdict: ok ? 'PINNED' : 'MISSING' });
      if (!ok) anyMissing = true;
    }
    if (asJson) { console.log(JSON.stringify({ env, branch: c.branch, verify: vrows, allDeployed: !anyMissing }, null, 2)); throw new Exit(anyMissing ? 1 : 0); }
    console.log(`\nVerify — is the bundle deployed on ${env}? (branch pin + live /api/platform/modules)`);
    console.log(`${'Artifact'.padEnd(42)}  ${'Pinned'.padEnd(8)}  ${'Live'.padEnd(16)}  Verdict`);
    console.log('─'.repeat(96));
    for (const r of vrows) console.log(`${r.label.padEnd(42)}  ${r.pinned.padEnd(8)}  ${r.liveVer.padEnd(16)}  ${r.verdict}`);
    console.log('─'.repeat(96));
    if (!live && c.backUrl) console.log('(live column unavailable — admin token/creds not resolved; branch-pin only)');
    console.log(anyMissing ? '\n⛔ Not all artifacts are deployed — run without --verify to prepare the deploy.' : '\n✅ All artifacts pinned on the env branch.');
    throw new Exit(anyMissing ? 1 : 0);
  }

  // ── DRY-RUN (default) ──
  // Title convention: "<TICKET>: <ticket title>" — matches vc-ci / /qa-hotfix-check manifest commits,
  // so the deploy PR reads as the change it delivers rather than as plumbing. Falls back to the
  // artifact count when the tracker gave us no summary (explicit --pr/--module run, or ticket unreadable).
  const titleText = (summary ?? '').replace(/\s+/g, ' ').trim();
  const title = flag('message')
    || (key && titleText
      ? `${key}: ${titleText.length > 120 ? titleText.slice(0, 119).trimEnd() + '…' : titleText}`
      : `${key ? key + ': ' : ''}deploy ${bundle.length} artifact${bundle.length > 1 ? 's' : ''} to ${env}`);
  // A keyless title ("deploy 1 artifact to <env>") says nothing on the shared deploy branch — the
  // team rejected it (#6903, #6908, #6919). Writes need the ticket key or an explicit --message.
  const keyless = !key && !flag('message');
  if (keyless && apply) fail('No ticket key — the deploy commit/PR title would be "' + title + '". Pass the ticket key first (vc-deploy.ts pr VCST-XXXX --pr ...) or --message="VCST-XXXX: ...".');
  if (!apply) {
    if (keyless && !asJson) console.error('[deploy-pr] ⚠ no ticket key — --apply will refuse until you pass one (or --message).');
    if (asJson) { console.log(JSON.stringify({ env, branch: c.branch, key, summary, title, bundle, rows, released, downgrades: downgrades.map(({ target, ...d }) => ({ ...d, source: target.source })), webEditPkg: pkgChanges ? webEditPkg : null, webEditTheme: themeChanges ? webEditTheme : null, nothingToApply, apply: false }, null, 2)); throw new Exit(0); }
    console.log('\nDry-run — nothing was written.');
    if (nothingToApply) {
      console.log(`  Nothing to apply — every target is already pinned on ${c.branch}${unrecognised.length || (themeT && newThemeText === null) ? ', or cannot be placed (see the warnings above)' : ''}. --apply would open no PR.`);
      console.log(`  Check that the stand runs it: npm run deploy:pr -- ${args.filter((a) => a !== '--dry-run' && a !== '--json').join(' ')} --verify`);
      throw new Exit(0);
    }
    console.log(`  PR title would be: ${title}`);
    if (pkgChanges) console.log(`  packages.json web-edit: ${webEditPkg}`);
    if (themeChanges) console.log(`  artifact.json web-edit: ${webEditTheme}`);
    if (sbNeed?.needed && !sbTag) console.log(`  Storybook: --apply first runs ${STORYBOOK_WORKFLOW} on ${sbNeed.headRef} (~2 min; also re-tags the image's :latest), then pins the tag it pushed.`);
    console.log(`\nTo open the deploy PR (gated; direct same-repo PR if you have write, else a fork PR — never merges):`);
    const applyArgs = args.filter((a) => a !== '--dry-run' && a !== '--apply' && a !== '--json' && a !== '--verify');
    if (!applyArgs.some((a) => a.startsWith('--env='))) applyArgs.push(`--env=${env}`);
    console.log(`  npm run deploy:pr:apply -- ${applyArgs.join(' ')}`);
    console.log(`\n⚠ vc-deploy-dev merge is a HUMAN action — this never merges. Revert the pin after verification.`);
    throw new Exit(0);
  }

  // ── APPLY (gated write; DIRECT same-repo PR when the account has write, else a fork PR) ──
  // A part of the change that cannot be pinned stops the run: a deploy PR without it reads as "deployed" and
  // the test runs on half the change (VCST-6999: the theme was left out of vc-deploy-dev#7145 silently).
  const unplaceable = [...unrecognised, ...(themeT && newThemeText === null ? [`storefront build ${themeT.themeUrl!.split('/').pop()} — ${c.themePath} has no single "URL" field`] : [])];
  if (unplaceable.length) {
    const how = [
      ...(unrecognised.length ? ['Leave such a PR out with --skip=<owner/repo#N>, and pin what it should deploy with --module Id=Ver / --platform / --theme=<url>.'] : []),
      ...(unplaceable.length > unrecognised.length ? [`Edit ${c.themePath} by hand: ${webEditTheme}`] : []),
    ];
    fail(`not applied — part of the change cannot be pinned:\n  ${unplaceable.join('\n  ')}\n${how.join('\n')}`);
  }
  // A version drop removes shipped features from a shared stand without a word in the deploy PR's title.
  if (downgrades.length && !allowDowngrade) fail(`not applied — it would roll ${env} back:\n  ${downgrades.map(dropLine).join('\n  ')}\nRebase the PR so CI publishes a newer build, or pass --allow-downgrade to pin it anyway (the deploy PR then says so).`);
  // Storybook first: its build is the slow, fallible step, and a failure here must not leave a
  // deploy PR that carries the theme without the Storybook the run said it would deploy.
  let newSbText: string | null = null, sbFrom: string | null = null;
  if (sbNeed?.needed && sbFile && themeRef) {
    if (!sbTag) {
      if (!asJson) console.log(`\nBuilding Storybook: ${STORYBOOK_WORKFLOW} on ${sbNeed.headRef} …`);
      sbTag = await buildStorybook(themeRef, sbNeed, asJson ? undefined : (l) => console.log(l)).catch((e) => fail(`Storybook: ${e.message} (re-run with --no-storybook to deploy without it)`));
      if (!asJson) console.log(`  ✓ ${sbTag.tag} (${sbTag.runUrl})`);
    }
    const se = editStorybookText(sbFile.text, sbTag.tag);
    if (!se.from) fail(`${c.storybookPath} has no "Tag" field to replace — review it by hand`);
    newSbText = se.text; sbFrom = se.from;
  }
  const headBranch = `${key || 'deploy'}-${c.branch}-deployment`; // vc-ci "<TICKET>-<branch>-deployment" convention
  const body = [
    `Deploy ${bundle.length} PR artifact(s) to **${env}** (\`${c.branch}\`) for QA verification.`, '',
    ...rows.map((r) => `- \`${r.target.kind === 'module' ? r.target.id : r.target.kind}\`: ${r.current} → ${r.proposed}${r.target.source.startsWith('PR') ? ` (${r.target.source})` : ''}`),
    ...(newSbText && sbTag ? [`- \`storybook\`: ${sbFrom} → ${sbTag.tag} (${sbTag.runUrl})`] : []),
    ...(key ? ['', `Ref: https://virtocommerce.atlassian.net/browse/${key}`] : []),
    ...(pkgMinimal ? [] : ['', '> Manifest shape was unexpected — this fell back to a full reserialize; JSON is semantically identical, review with **"Hide whitespace changes"** enabled.']),
    ...(themeForeign ? ['', `> ⚠ This replaces a different storefront (\`${themeForeign}\`) the env was running — restore it when the verification is done.`] : []),
    ...(downgrades.length ? ['', `> ⚠ **Version drop** (pinned with --allow-downgrade) — this rolls the env back:`, ...downgrades.map((d) => `> - ${dropLine(d)}`)] : []),
    '', '**DO NOT MERGE until reviewed.** Revert this pin after the change is verified on the env.',
  ].join('\n');

  // Only files whose text actually changes: an unchanged file used to be committed anyway, which opened
  // an EMPTY deploy PR that reads as "deployed" and deploys nothing (vc-deploy-dev#7202).
  const files = [
    ...(pkgChanges ? [{ path: c.packagesPath, text: newPkgText }] : []),
    ...(themeChanges ? [{ path: c.themePath, text: newThemeText! }] : []),
    ...(newSbText !== null && newSbText !== sbFile!.text ? [{ path: c.storybookPath, text: newSbText }] : []),
  ];
  if (files.length === 0) fail(`nothing to commit — every target is already pinned on ${c.branch}, or could not be placed (see the warnings above). No branch or PR was created.`);
  let r: DeliverResult;
  try { r = await deliverPr({ coords: c, headBranch, title, body, files, forkOwner: flag('fork-owner'), log: asJson ? undefined : (l) => console.log(l) }); }
  catch (e) { if (e instanceof DeliverError) fail(e.message); throw e; }
  if (r.kind === 'handoff') { console.error(`[deploy-pr] ${r.reason}`); return handoff(); }
  if (r.kind === 'stale' || r.kind === 'unreadable') fail(`unexpected ${r.kind} result for ${r.path}`); // pr mode passes no snapshot
  if (r.kind === 'partial') {
    console.error(`[deploy-pr] ⚠ PARTIAL commit — the branch is now in an inconsistent state (push rights?).`);
    for (const p of r.committed) console.error(`  ${p}: committed`);
    for (const p of r.failed) console.error(`  ${p}: FAILED`);
    console.error(`[deploy-pr] Inspect/fix directly on ${r.writeOwner}/${c.deployRepo}@${r.headBranch}, or delete that branch and re-run:`);
    console.error(`  ${r.compareUrl}`);
    throw new Exit(1);
  }
  const pr = r.kind === 'pr' ? { ok: true, url: r.url, note: r.note } : { ok: false, note: r.note };
  if (asJson) { console.log(JSON.stringify({ env, branch: c.branch, account: r.account, direct: r.direct, perm: r.perm, headBranch: r.headBranch, bundle, pr, compareUrl: r.compareUrl, applied: true }, null, 2)); throw new Exit(0); }
  console.log(`\n✅ Committed to ${r.direct ? c.deployOwner : r.account}/${c.deployRepo}@${r.headBranch} (${pkgMinimal ? 'minimal diff' : 'reserialized'})`);
  if (pr.ok) console.log(`✅ PR ${pr.note}: ${pr.url}\n   A human reviews + merges it to deploy. NEVER auto-merged.`);
  else { console.log(`⚠ PR not opened (${pr.note}) — the branch is pushed; open it:\n   ${r.compareUrl}`); }
  console.log(`\nAfter merge, confirm live:  npm run deploy:pr -- ${key || ''} --env=${env} --verify`);
  console.log(`Revert the pin after verification (this is a temporary QA repin).`);
  throw new Exit(0);

  // couldn't write directly or via a fork → degrade to prepare-only
  function handoff(): never {
    console.log('\n— Falling back to prepare-only (hand this diff to DevOps) —');
    if (pkgTouched) console.log(`  packages.json web-edit: ${webEditPkg}`);
    if (newThemeText) console.log(`  artifact.json web-edit: ${webEditTheme}`);
    console.log('  (apply the Proposed column above on the env branch; a human merges to deploy.)');
    throw new Exit(0);
  }
}


