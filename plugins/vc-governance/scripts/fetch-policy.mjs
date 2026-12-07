#!/usr/bin/env node
/**
 * fetch-policy.mjs — read the client's policy file from its repository over REST (spec G22).
 *
 * Run ONLY as the vc-secrets task `vc-governance-policy`, which hands it the read-only token in TOKEN_ENV.
 * hooks/lib/fetch-launch.mjs copies this file to `<govHome>/bin/fetch-policy.mjs` (a stable path: the plugin's own
 * path changes with every update) and launches it there, so this file is SELF-CONTAINED: it imports nothing from the
 * plugin, and the hook checks its sha256 against the plugin's copy before every launch.
 *
 * The process that holds the token does as little as possible: two GETs and a JSON parse. It does not decide
 * whether the policy is acceptable — the hook does that (policy.mjs validatePolicy, G23) before the fetched policy
 * replaces the cache, so a policy the plugin refuses never displaces the last good one. What this script writes is
 * the request's `out` file (`{ policy, meta }`), atomically: a temporary file in the same directory and a rename.
 *
 * Input (one JSON object, from argv[2] or the REQUEST_ENV variable the hook sets — vc-secrets' `task <name>` passes
 * no arguments of its own, and the launched task keeps the caller's environment, plugins/vc-secrets/README.md
 * "The child also keeps your ambient environment"):
 *   { "url": "<https url of the policy repository>", "ref": "<branch|null>", "path": "policy.json",
 *     "out": "<absolute path of the staging file>", "timeoutMs": <bound> }
 *
 * Output: exactly one JSON line on stdout, `{ status, message, provider?, commit?, blob? }`, status one of
 *   fetched | no-token | no-access (401/403/404, or Azure's 203 sign-in page) | offline (network error, timeout,
 *   any other HTTP status) | invalid (the file is not a JSON object with a `schema`) | misconfigured (bad request).
 * The token is never printed: no message carries it, and the line is scrubbed for it before it is written.
 *
 * GitHub: GET /repos/{o}/{r}/commits/{ref} (Accept: application/vnd.github.sha) pins the commit, then
 *   GET /repos/{o}/{r}/contents/{path}?ref=<commit> reads the file at exactly that commit.
 * Azure Repos: the Items API, one call, `$format=json&includeContent=true`, which returns the blob and commit ids.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The vc-secrets task that runs this script (declared in the person's USER declaration file). */
export const TASK_NAME = "vc-governance-policy";
/** The vc-secrets secret holding the read-only token. Named here and nowhere else. */
export const SECRET_NAME = "vc-governance-policy-token";
/** The environment variable the task declaration maps the secret to. */
export const TOKEN_ENV = "VC_GOVERNANCE_POLICY_TOKEN";
/** The environment variable carrying the request JSON from the hook. */
export const REQUEST_ENV = "VC_GOVERNANCE_FETCH";
/**
 * Tests only: replaces the code host's API origin. Honoured only for a loopback http(s) origin, so the token can
 * never be sent to another host through it.
 */
export const TEST_API_BASE_ENV = "VC_GOVERNANCE_TEST_API_BASE";

export const STATUS = Object.freeze({
  fetched: "fetched",
  noToken: "no-token",
  noAccess: "no-access",
  offline: "offline",
  invalid: "invalid",
  misconfigured: "misconfigured",
});

const GITHUB_API = "https://api.github.com";
const AZURE_API_VERSION = "7.1";
const POLICY_SCHEMA_RE = /^[a-z][a-z0-9-]*\/[0-9]+$/;
const SHA_RE = /^[0-9a-f]{40}$/i;

/** True for an http(s) origin on 127.0.0.1, ::1 or localhost. */
export function isLoopbackOrigin(value) {
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * The repository a policy URL names: GitHub `https://github.com/{owner}/{repo}`, Azure Repos
 * `https://dev.azure.com/{org}/{project}/_git/{repo}` or `https://{org}.visualstudio.com/{project}/_git/{repo}`.
 * null for anything else.
 */
export function parseRepoUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const host = u.hostname.toLowerCase();
  if (host === "github.com" && parts.length === 2) {
    return { provider: "github", owner: parts[0], repo: parts[1].replace(/\.git$/, ""), apiBase: GITHUB_API };
  }
  if (host === "dev.azure.com" && parts.length === 4 && parts[2] === "_git") {
    return { provider: "azure", org: parts[0], project: parts[1], repo: parts[3], apiBase: `https://dev.azure.com/${encodeURIComponent(parts[0])}` };
  }
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/.exec(host);
  if (vs && parts.length === 3 && parts[1] === "_git") {
    return { provider: "azure", org: vs[1], project: parts[0], repo: parts[2], apiBase: `https://${host}` };
  }
  return null;
}

const enc = encodeURIComponent;
const encPath = (p) => p.split("/").map(enc).join("/");

function failure(status, message) {
  return { status, message };
}

function httpFailure(res, what) {
  if ([401, 403, 404].includes(res.status)) return failure(STATUS.noAccess, `${what}: HTTP ${res.status} — the token does not cover the policy repository`);
  // GitHub answers a ref that names no commit with 422: the pointer's ref is wrong, not the network.
  if (res.status === 422) return failure(STATUS.misconfigured, `${what}: HTTP 422 — the pointer's ref names no commit`);
  return failure(STATUS.offline, `${what}: HTTP ${res.status}`);
}

/**
 * Fetch the policy. Never throws for a network or HTTP failure — it returns the failure's status.
 * @returns {Promise<{ status: string, message: string, policy?: object, meta?: object }>}
 */
export async function fetchPolicy({ url, ref = null, path: filePath, token, timeoutMs, apiBase, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  if (!token) return failure(STATUS.noToken, `no token — store it with: vc-secrets set ${SECRET_NAME}`);
  const repo = parseRepoUrl(url);
  if (!repo) return failure(STATUS.misconfigured, "the policy URL is not a GitHub or Azure Repos repository URL");
  if (!filePath) return failure(STATUS.misconfigured, "no policy path");
  if (!(Number(timeoutMs) > 0)) return failure(STATUS.misconfigured, "no fetch bound");
  const base = (apiBase || repo.apiBase).replace(/\/+$/, "");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Number(timeoutMs));
  const get = (u, headers) => fetchImpl(u, { method: "GET", headers: { "User-Agent": "vc-governance", ...headers, Authorization: `Bearer ${token}` }, signal: ctl.signal, redirect: "error" });
  let text;
  let meta;
  try {
    if (repo.provider === "github") {
      const gh = { "X-GitHub-Api-Version": "2022-11-28" };
      const repoPath = `${base}/repos/${enc(repo.owner)}/${enc(repo.repo)}`;
      const c = await get(`${repoPath}/commits/${encPath(ref || "HEAD")}`, { ...gh, Accept: "application/vnd.github.sha" });
      if (!c.ok) return httpFailure(c, "commit lookup");
      const commit = (await c.text()).trim();
      if (!SHA_RE.test(commit)) return failure(STATUS.offline, "commit lookup: unexpected response from the code host");
      const r = await get(`${repoPath}/contents/${encPath(filePath)}?ref=${enc(commit)}`, { ...gh, Accept: "application/vnd.github+json" });
      if (!r.ok) return httpFailure(r, "file read");
      const body = await r.json().catch(() => null);
      if (!body || body.type !== "file" || body.encoding !== "base64" || typeof body.content !== "string") {
        return failure(STATUS.invalid, `${filePath} is not a file the contents API returns whole`);
      }
      text = Buffer.from(body.content.replace(/\s+/g, ""), "base64").toString("utf8");
      meta = { provider: "github", blob: body.sha ?? null, commit };
    } else {
      const q = new URLSearchParams({ path: `/${filePath}`, includeContent: "true", $format: "json", "api-version": AZURE_API_VERSION });
      if (ref) {
        q.set("versionDescriptor.version", ref.replace(/^refs\/heads\//, ""));
        q.set("versionDescriptor.versionType", SHA_RE.test(ref) ? "commit" : "branch");
      }
      const r = await get(`${base}/${enc(repo.project)}/_apis/git/repositories/${enc(repo.repo)}/items?${q}`, { Accept: "application/json" });
      // Azure DevOps answers an unauthenticated call with 203 and its sign-in page rather than 401.
      if (r.status === 203 || /text\/html/i.test(r.headers.get("content-type") || "")) return failure(STATUS.noAccess, "file read: Azure DevOps answered with its sign-in page — the token does not cover the policy repository");
      if (!r.ok) return httpFailure(r, "file read");
      const body = await r.json().catch(() => null);
      if (!body || typeof body.content !== "string") return failure(STATUS.invalid, `${filePath}: the Items API returned no content`);
      text = body.content;
      meta = { provider: "azure", blob: body.objectId ?? null, commit: body.commitId ?? null };
    }
  } catch (e) {
    if (ctl.signal.aborted) return failure(STATUS.offline, `timed out after ${timeoutMs} ms`);
    return failure(STATUS.offline, `network error (${e?.cause?.code || e?.name || "unknown"})`);
  } finally {
    clearTimeout(timer);
  }
  let policy;
  try {
    policy = JSON.parse(text);
  } catch {
    return failure(STATUS.invalid, `${filePath} is not valid JSON`);
  }
  if (!policy || typeof policy !== "object" || Array.isArray(policy) || typeof policy.schema !== "string" || !POLICY_SCHEMA_RE.test(policy.schema)) {
    return failure(STATUS.invalid, `${filePath} is not a policy object with a "schema"`);
  }
  return {
    status: STATUS.fetched,
    message: `fetched ${filePath}${meta.commit ? ` at ${meta.commit.slice(0, 12)}` : ""}`,
    policy,
    meta: { url, ref, path: filePath, ...meta, fetchedAt: now().toISOString() },
  };
}

// Own copy of policy.mjs writeAtomic: this file imports nothing from the plugin (see the header).
function writeAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** The whole run: request → fetch → staging file. Returns the status object that main() prints. */
export async function run({ env = process.env, argv = process.argv.slice(2), fetchImpl } = {}) {
  let req;
  try {
    req = JSON.parse(argv[0] ?? env[REQUEST_ENV] ?? "");
  } catch {
    return failure(STATUS.misconfigured, `no request — run through the vc-governance session hook (${REQUEST_ENV})`);
  }
  if (!req || typeof req !== "object" || typeof req.url !== "string" || typeof req.path !== "string" || typeof req.out !== "string" || !path.isAbsolute(req.out)) {
    return failure(STATUS.misconfigured, "the request needs url, path and an absolute out");
  }
  let apiBase;
  if (env[TEST_API_BASE_ENV]) {
    if (!isLoopbackOrigin(env[TEST_API_BASE_ENV])) return failure(STATUS.misconfigured, `${TEST_API_BASE_ENV} is honoured only for a loopback origin`);
    apiBase = env[TEST_API_BASE_ENV];
  }
  const res = await fetchPolicy({ url: req.url, ref: req.ref ?? null, path: req.path, token: env[TOKEN_ENV], timeoutMs: req.timeoutMs, apiBase, fetchImpl });
  if (res.status !== STATUS.fetched) return res;
  try {
    writeAtomic(req.out, `${JSON.stringify({ policy: res.policy, meta: res.meta })}\n`);
  } catch (e) {
    return failure(STATUS.misconfigured, `cannot write the staging file (${e.code || "error"})`);
  }
  return { status: res.status, message: res.message, provider: res.meta.provider, commit: res.meta.commit, blob: res.meta.blob };
}

/** One JSON line, scrubbed for the token. */
export function statusLine(result, token) {
  let line = JSON.stringify(result);
  if (token && token.length >= 4) line = line.split(token).join("[redacted]");
  return line;
}

function isMain() {
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1] || "");
  } catch {
    return false;
  }
}

if (isMain()) {
  const result = await run();
  process.stdout.write(`${statusLine(result, process.env[TOKEN_ENV])}\n`, () => process.exit(0));
}
