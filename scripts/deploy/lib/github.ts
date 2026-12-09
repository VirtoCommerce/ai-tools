// scripts/deploy/lib/github.ts — GitHub access for the deploy tools: reads (vc-secrets through the vc-init
// bridge, else a token from the env) and keyring-authenticated writes (`gh`). Shared by `vc-deploy.ts pr` and
// `vc-deploy.ts upgrade`.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import type { EnvCoords } from './env.ts';
import { sleep } from './exit.ts';

export interface ManifestFile { text: string; sha: string; json: any; }

let TOKEN: string | undefined;
export const setToken = (t: string | undefined): void => { TOKEN = t; };
export const getToken = (): string | undefined => TOKEN;
export function ghHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'vc-deploy-pr', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...extra };
}

// ── the read credential ──────────────────────────────────────────────────────
// 1. vc-secrets, through the vc-init bridge: `node "$VC_RUN" gh api <path>` / `jira request …` — the PAT is
//    injected into that one child and never enters this process (VCST-6402). The bridge admits GET only.
// 2. A token in the environment (GIT_TOKEN from .env.local — the route before VCST-6402): used when there is
//    no bridge, or when a call through it fails (vc-secrets not trusted, a plugin's deps missing, …).
const VC_RUN = process.env.VC_RUN && existsSync(process.env.VC_RUN) ? process.env.VC_RUN : null;
export const hasBridge = (): boolean => VC_RUN !== null;
/** Can this run read GitHub at all? */
export const canRead = (): boolean => VC_RUN !== null || Boolean(TOKEN);
export const NO_CREDENTIAL = 'No GitHub credential — store the GitHub PAT in vc-secrets with /project-init (reads then go through $VC_RUN), or set GIT_TOKEN in .env.local.';

const execFileP = promisify(execFile);
/** `node "$VC_RUN" <args>` → its stdout; throws with the child's stderr on a non-zero exit. */
export async function vcRun(args: string[]): Promise<string> {
  if (!VC_RUN) throw new Error('$VC_RUN is not set');
  return (await execFileP(process.execPath, [VC_RUN, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })).stdout;
}
/** The line of a failed bridge call that says why: the last one naming an error, else the last line. */
export function bridgeError(e: any): string {
  const lines = String(e?.stderr || e?.message || e).split('\n').map((l) => l.trim()).filter(Boolean);
  return ([...lines].reverse().find((l) => /error|refused|vc-run:|HTTP \d{3}/i.test(l)) ?? lines.at(-1) ?? 'no output').slice(0, 300);
}
const warned = new Set<string>();
export function warnFallback(what: string, e: any): void {
  if (warned.has(what)) return;
  warned.add(what);
  console.error(`[vc-deploy] ${what} through $VC_RUN failed (${bridgeError(e)}) — falling back to the token in the env (.env.local)`);
}

const API = 'https://api.github.com/';
/** A failed read: `status` when GitHub answered, `rateLimited` only for an exhausted limit — a plain 403
 * (a private repo, a token without access) is not one. */
export interface GhReadError extends Error { status?: number; rateLimited?: boolean }
function readError(message: string, status: number | undefined, rateLimited: boolean): GhReadError {
  return Object.assign(new Error(message), { status, rateLimited });
}
/** One GitHub API read: parsed JSON (or the body text), null on 404. */
async function read(url: string, text = false): Promise<any | null> {
  let bridge404 = false;
  if (VC_RUN && url.startsWith(API)) {
    try {
      const out = await vcRun(['gh', 'api', url.slice(API.length)]);
      return text ? out : JSON.parse(out);
    } catch (e) {
      const why = bridgeError(e);
      const notFound = /\(HTTP 404\)/.test(why);
      if (!TOKEN) {
        if (notFound) return null;
        const status = Number(/HTTP (\d{3})/.exec(why)?.[1]) || undefined;
        throw readError(`GitHub read failed through $VC_RUN for ${url}: ${why}`, status, /rate limit/i.test(why) || status === 429);
      }
      // A 404 may be the bridge credential lacking access to a private repo: the env token gets one try.
      if (!notFound) warnFallback('GitHub read', e);
      bridge404 = notFound;
    }
  }
  const res = await fetch(url, { headers: ghHeaders() });
  // A stale env token (401) cannot overrule the bridge's 404.
  if (res.status === 404 || (bridge404 && res.status === 401)) return null;
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    throw readError(`GitHub rate-limited (HTTP ${res.status}). ${TOKEN ? 'Wait for reset.' : NO_CREDENTIAL}`, res.status, true);
  }
  if (!res.ok) throw readError(`GitHub API error ${res.status} for ${url}`, res.status, false);
  return text ? res.text() : res.json();
}

/** A file's text from a Contents API URL, null when absent. Over 1 MB the API leaves `content` empty, so
 * the file comes from its download_url instead (anonymously first, then with the env token). */
export async function ghFileText(contentsUrl: string): Promise<string | null> {
  const j = await read(contentsUrl);
  if (!j) return null;
  if (typeof j.content === 'string' && j.content) return Buffer.from(j.content, 'base64').toString('utf8');
  if (!j.download_url) return null;
  let r = await fetch(j.download_url);
  if (!r.ok && TOKEN) r = await fetch(j.download_url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  return r.ok ? r.text() : null;
}

// ── GitHub API ───────────────────────────────────────────────────────────────
export const ghJson = (url: string): Promise<any | null> => read(url);
/** A text body (a job log); null on 404. */
export const ghText = (url: string): Promise<string | null> => read(url, true);

export interface Http {
  gh(path: string): Promise<any | null>;
  ghAll(path: string, maxPages?: number): Promise<any[]>;
  getText(url: string): Promise<string | null>;
  getJson(url: string): Promise<any | null>;
  head(url: string, headers?: Record<string, string>): Promise<{ status: number; lastModified?: string }>;
}
const apiUrl = (p: string) => (p.startsWith('http') ? p : `https://api.github.com${p}`);
export function makeHttp(): Http {
  return {
    gh: (p) => ghJson(apiUrl(p)),
    // `page=` rather than the Link header, so the bridge (which returns the body only) pages the same way.
    async ghAll(p, maxPages = 10) {
      const out: any[] = [];
      for (let page = 1; page <= maxPages; page++) {
        const batch = await ghJson(`${apiUrl(p)}${p.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
        if (!Array.isArray(batch)) return out;
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    },
    async getText(u) { const r = await fetch(u); return r.ok ? r.text() : null; },
    async getJson(u) { const r = await fetch(u); return r.ok ? r.json() : null; },
    async head(u, headers = {}) {
      const r = await fetch(u, { method: 'HEAD', redirect: 'follow', headers });
      return { status: r.status, lastModified: r.headers.get('last-modified') ?? undefined };
    },
  };
}

export async function fetchFile(c: EnvCoords, path: string): Promise<ManifestFile> {
  const j = await ghJson(`https://api.github.com/repos/${c.deployOwner}/${c.deployRepo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(c.branch)}`);
  if (!j?.content) throw new Error(`Could not read ${c.deployOwner}/${c.deployRepo}/${path}@${c.branch}`);
  const text = Buffer.from(j.content, 'base64').toString('utf8');
  return { text, sha: j.sha, json: JSON.parse(text) };
}
export const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

// ── writes via `gh` (keyring classic token — the credential with write on vc-deploy-dev) ─────────
// The ambient fine-grained PAT (TOKEN, used for reads) lacks fork/PR rights on the deploy repo;
// `gh` falls back to the keyring gho_ classic token when GITHUB_TOKEN/GH_TOKEN are unset (the same
// routing the rest of this repo uses for VirtoCommerce writes — see reference_github_token_routing).
export const GH_ENV: NodeJS.ProcessEnv = (() => { const e = { ...process.env }; delete e.GITHUB_TOKEN; delete e.GH_TOKEN; return e; })();
// stderr is captured, not inherited: an expected 404 (probing a branch name) must not print, and callers read e.stderr.
export function gh(args: string[]): string { return execFileSync('gh', args, { env: GH_ENV, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); }
export function ghApi(path: string, extra: string[] = []): any { return JSON.parse(gh(['api', path, ...extra])); }

export interface WriteResult { status: number; json: any; text: string }
function parseIncluded(out: string): WriteResult | null {
  const m = /^HTTP\/\S+ (\d{3})[^\n]*\n[\s\S]*?\r?\n\r?\n([\s\S]*)$/.exec(out);
  if (!m) return null;
  const text = m[2].trim();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: +m[1], json, text };
}
/**
 * One GitHub API write (POST/PUT/PATCH/DELETE): `gh` on its own login first — the vc-init bridge admits reads
 * only, so a write never goes through vc-secrets — then the env token. Returns the HTTP status and body; it
 * throws only when neither credential could make the call.
 */
export async function ghWrite(method: string, path: string, body?: unknown): Promise<WriteResult> {
  const p = path.replace(/^https:\/\/api\.github\.com\//, '').replace(/^\//, '');
  const input = body === undefined ? undefined : JSON.stringify(body);
  let why = '';
  try {
    const out = execFileSync('gh', ['api', '--method', method, '--include', p, ...(input === undefined ? [] : ['--input', '-'])], { env: GH_ENV, input, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe'] });
    const r = parseIncluded(out);
    if (r) return r;
    why = 'unreadable gh output';
  } catch (e: any) {
    const r = parseIncluded(String(e?.stdout ?? ''));
    // GitHub answered: its status is the result — unless gh's account may simply lack the right (401/403/404)
    // and the env token, often the one with write on the repo, can still try.
    if (r && (!TOKEN || ![401, 403, 404].includes(r.status))) return r;
    why = r ? `HTTP ${r.status}` : bridgeError(e);
  }
  if (!TOKEN) throw new Error(`GitHub ${method} ${p} failed through gh (${why}) — sign in with \`gh auth login\`, or set GIT_TOKEN in .env.local.`);
  const res = await fetch(API + p, { method, headers: ghHeaders({ 'Content-Type': 'application/json' }), body: input });
  const text = await res.text().catch(() => '');
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
export function ghUser(): string | null { try { return ghApi('user').login ?? null; } catch { return null; } }
/** Actual account permission on a repo: admin|maintain|write|triage|read|none. */
export function accountPermission(owner: string, repo: string, me: string): string {
  try { return ghApi(`repos/${owner}/${repo}/collaborators/${encodeURIComponent(me)}/permission`).permission ?? 'none'; } catch { return 'none'; }
}
export const canWrite = (p: string) => p === 'admin' || p === 'maintain' || p === 'write';
export function refSha(owner: string, repo: string, branch: string): string | null {
  try { return ghApi(`repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`).object?.sha ?? null; } catch { return null; }
}
export async function ensureFork(owner: string, repo: string, me: string): Promise<boolean> {
  try { ghApi(`repos/${me}/${repo}`); return true; } catch { /* no fork yet */ }
  try { gh(['repo', 'fork', `${owner}/${repo}`, '--clone=false']); } catch { return false; }
  for (let i = 0; i < 20; i++) { await sleep(3000); try { ghApi(`repos/${me}/${repo}`); return true; } catch { /* keep polling */ } }
  return false;
}
export function createRef(owner: string, repo: string, branch: string, sha: string): boolean {
  try { gh(['api', '--method', 'POST', `repos/${owner}/${repo}/git/refs`, '-f', `ref=refs/heads/${branch}`, '-f', `sha=${sha}`]); return true; }
  catch (e: any) { return /already exists|Reference already exists/i.test(String(e.stderr || e.message || e)); }
}
export interface Author { name: string; email: string }
export function commitViaGh(owner: string, repo: string, path: string, text: string, branch: string, message: string, author?: Author): boolean {
  let sha: string | null = null;
  try { sha = ghApi(`repos/${owner}/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`).sha ?? null; } catch { /* new file */ }
  const args = ['api', '--method', 'PUT', `repos/${owner}/${repo}/contents/${enc(path)}`, '-f', `message=${message}`, '-f', `content=${Buffer.from(text, 'utf8').toString('base64')}`, '-f', `branch=${branch}`];
  if (sha) args.push('-f', `sha=${sha}`);
  if (author) for (const who of ['author', 'committer']) args.push('-f', `${who}[name]=${author.name}`, '-f', `${who}[email]=${author.email}`);
  try { gh(args); return true; } catch (e: any) { console.error('[vc-deploy] commit failed:', String(e.stderr || e.message || e).slice(0, 240)); return false; }
}
export function createPr(owner: string, repo: string, base: string, head: string, title: string, body: string, draft = false): { ok: boolean; url?: string; note: string } {
  try { const url = gh(['pr', 'create', '--repo', `${owner}/${repo}`, '--base', base, '--head', head, '--title', title, '--body', body, ...(draft ? ['--draft'] : [])]).trim(); return { ok: true, url, note: 'opened' }; }
  catch (e: any) {
    const msg = String(e.stderr || e.message || e);
    if (/already exists/i.test(msg)) { try { const url = gh(['pr', 'list', '--repo', `${owner}/${repo}`, '--head', head.includes(':') ? head.split(':')[1] : head, '--json', 'url', '--jq', '.[0].url']).trim(); if (url) return { ok: true, url, note: 'already open' }; } catch { /* ignore */ } }
    return { ok: false, note: msg.slice(0, 240) };
  }
}
export interface GhCli {
  user(): string | null;
  permission(owner: string, repo: string, me: string): string;
  refSha(owner: string, repo: string, branch: string): string | null;
  ensureFork(owner: string, repo: string, me: string): Promise<boolean>;
  mergeUpstream(me: string, repo: string, branch: string): void;
  createRef(owner: string, repo: string, branch: string, sha: string): boolean;
  fileText(owner: string, repo: string, path: string, ref: string): Promise<string | null>;
  commit(owner: string, repo: string, path: string, text: string, branch: string, message: string, author?: Author): boolean;
  createPr(owner: string, repo: string, base: string, head: string, title: string, body: string, draft?: boolean): { ok: boolean; url?: string; note: string };
}
export const realGhCli: GhCli = {
  user: ghUser,
  permission: accountPermission,
  refSha,
  ensureFork,
  mergeUpstream: (me, repo, branch) => { try { gh(['api', '--method', 'POST', `repos/${me}/${repo}/merge-upstream`, '-f', `branch=${branch}`]); } catch { /* fork may already be current */ } },
  createRef,
  fileText: async (owner, repo, path, ref) => {
    const j = await ghJson(`https://api.github.com/repos/${owner}/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`);
    return j?.content ? Buffer.from(j.content, 'base64').toString('utf8') : null;
  },
  commit: commitViaGh,
  createPr,
};
