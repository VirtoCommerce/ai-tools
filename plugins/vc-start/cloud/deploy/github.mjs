// cloud/deploy/github.mjs — the deploy repository (VirtoCommerce/vc-deploy-dev), the way ai-tools' own
// /qa-env-upgrade and /qa-deploy-pr reach it (scripts/deploy/lib/github.ts):
//
//   READS  with a read-only PAT from vc-secrets (VC_DEPLOY_READ_TOKEN, injected by `vc-secrets run
//          vc-start-deploy`), sent to api.github.com only;
//   WRITES through `gh` on the person's own login, with GITHUB_TOKEN / GH_TOKEN removed from its environment so
//          gh uses its keyring credential and never the read PAT; or, when gh cannot write, through a write
//          token that only the vc-secrets task process holds (see Writes below).
//
// Writes are Git Data API calls (blob, tree, commit, ref) and one pull request. Nothing here merges, pushes to
// an existing environment branch, deletes a ref or force-updates one: an environment branch that already exists
// changes only through a pull request a person merges, and the one direct write — a NEW environment's branch —
// is refused when that branch exists.

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ToolError } from "../mcp-stdio.mjs";

export const DEPLOY_REPO = "VirtoCommerce/vc-deploy-dev";
export const ENV_BRANCH_RE = /^vcptcore-[a-z0-9][a-z0-9.-]*$/;
const API = "https://api.github.com";

export function assertEnvBranch(branch) {
  if (!ENV_BRANCH_RE.test(String(branch || ""))) throw new ToolError(`${JSON.stringify(branch)} is not an environment branch (vcptcore-*): the deploy workflows ignore anything else`);
  return branch;
}

/** `demo7`, `vcptcore-demo7` → `vcptcore-demo7`. */
export function envBranch(env) {
  const s = String(env || "").trim().toLowerCase();
  return assertEnvBranch(s.startsWith("vcptcore-") ? s : `vcptcore-${s}`);
}

// ---------------------------------------------------------------------------------------------------------
// Reads

export function makeReader({ token = process.env.VC_DEPLOY_READ_TOKEN, repo = DEPLOY_REPO, fetchImpl = fetch } = {}) {
  if (!token) throw new ToolError("no GitHub read token: the server must be started by `vc-secrets run vc-start-deploy` (see /vc-start:cloud, Setup)");

  async function get(path, { allow404 = true } = {}) {
    let last;
    for (let i = 0; i < 3; i++) {
      let r;
      try {
        r = await fetchImpl(`${API}/${path}`, {
          headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "vc-start-deploy", Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(30_000),
        });
      } catch (e) {
        last = new ToolError(`GitHub GET ${path}: no answer (${e.cause?.code || e.name})`);
        await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
        continue;
      }
      if (r.status === 404 && allow404) return null;
      if (r.status === 401) throw new ToolError("GitHub rejected the read token (401): store a new one with `vc-secrets set vc-deploy-dev-read-token`");
      if (r.status === 403) throw new ToolError(`GitHub refused GET ${path} (403): the read token lacks access to ${repo}, or the rate limit is spent`);
      if (r.status >= 500) {
        last = new ToolError(`GitHub GET ${path} → ${r.status}`);
        await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
        continue;
      }
      if (!r.ok) throw new ToolError(`GitHub GET ${path} → ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return r.json();
    }
    throw last;
  }

  const repoPath = (p) => `repos/${repo}/${p}`;
  return {
    repo,
    async branchHead(branch) {
      const ref = await get(repoPath(`git/ref/heads/${encodeURIComponent(branch)}`));
      return ref?.object?.sha || null;
    },
    /** { text, sha } of a file at a ref, or null. */
    async fileAt(path, ref) {
      const f = await get(repoPath(`contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`));
      if (!f || Array.isArray(f)) return null;
      return { text: Buffer.from(f.content || "", "base64").toString("utf8"), sha: f.sha };
    },
    async commitTree(sha) {
      return (await get(repoPath(`git/commits/${sha}`), { allow404: false })).tree.sha;
    },
    async runs(branch, n = 6) {
      const r = await get(repoPath(`actions/runs?branch=${encodeURIComponent(branch)}&per_page=${n}`));
      return (r?.workflow_runs || []).map((w) => ({ name: w.name, status: w.status, conclusion: w.conclusion, sha: w.head_sha.slice(0, 7), created: w.created_at, url: w.html_url }));
    },
    async openPulls(base) {
      const r = await get(repoPath(`pulls?state=open&base=${encodeURIComponent(base)}&per_page=20`));
      return (r || []).map((p) => ({ number: p.number, title: p.title, head: p.head?.ref, author: p.user?.login, url: p.html_url }));
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Writes. Two operations only, each validated HERE, whichever credential carries it:
//   newEnvBranch  a NEW environment branch: one commit on `parent`, refused if the branch exists;
//   changePr      one commit on an environment branch's CURRENT head (refused if it moved), on a new
//                 vc-start/<branch>-<time> branch, and a pull request into the environment branch.
// Only the three environment files may change, in the one deploy repository. Two carriers:
//   gh     the person's own login (keyring), GITHUB_TOKEN / GH_TOKEN removed — the first choice;
//   token  a write token from vc-secrets, held only by the task process cloud/deploy-write.mjs
//          (`vc-secrets task vc-start-deploy-write`), which runs these same functions. The MCP server never
//          holds that token: it sends the operation on the task's stdin and reads the result.

export const WRITABLE_PATHS = ["infra/environments.yml", "theme/artifact.json", "backend/packages.json"];
export const WRITE_TASK = "vc-start-deploy-write";

const stripped = (extra = []) => {
  const e = { ...process.env };
  for (const k of ["GITHUB_TOKEN", "GH_TOKEN", "VC_DEPLOY_READ_TOKEN", "VC_DEPLOY_WRITE_TOKEN", ...extra]) delete e[k];
  return e;
};

/** api(method, path, body?) through gh; resolves null for a 404 when allow404. */
export function ghApi() {
  return (method, path, body, { allow404 = false } = {}) => new Promise((resolve, reject) => {
    const args = ["api", "--method", method, path, ...(body ? ["--input", "-"] : [])];
    const child = execFile("gh", args, { env: stripped(), encoding: "utf8", maxBuffer: 1 << 26, timeout: 60_000 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout.trim() ? JSON.parse(stdout) : null);
      if (allow404 && /HTTP 404/.test(String(stderr))) return resolve(null);
      const why = String(stderr || err.message).trim().split("\n").filter(Boolean).pop() || "gh failed";
      reject(new ToolError(err.code === "ENOENT" ? "gh is not installed" : `gh api ${method} ${path}: ${why.slice(0, 300)}`));
    });
    if (body) child.stdin.end(JSON.stringify(body));
  });
}

/** api(method, path, body?) with a token, to api.github.com only; resolves null for a 404 when allow404. */
export function tokenApi(token, { fetchImpl = fetch } = {}) {
  if (!token) throw new ToolError("no GitHub write token in this process");
  return async (method, path, body, { allow404 = false } = {}) => {
    const r = await fetchImpl(`${API}/${path}`, {
      method,
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "vc-start-deploy", Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    if (r.status === 404 && allow404) return null;
    if (r.status === 401) throw new ToolError("GitHub rejected the write token (401): store a new one with `vc-secrets set vc-deploy-dev-write-token`");
    if (!r.ok) throw new ToolError(`GitHub ${method} ${path} → ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
}

function checkFiles(files) {
  if (!Array.isArray(files) || !files.length) throw new ToolError("no files to write");
  for (const f of files) {
    if (!WRITABLE_PATHS.includes(f?.path)) throw new ToolError(`refusing to write ${JSON.stringify(f?.path)}: only ${WRITABLE_PATHS.join(", ")} change here`);
    if (typeof f.text !== "string") throw new ToolError(`no text for ${f.path}`);
  }
}

/** The two write operations over an api(); used by the gh carrier in the server and by the token task. */
export function makeWriteCore(api, { repo = DEPLOY_REPO, carrier = "gh" } = {}) {
  const rp = (p) => `repos/${repo}/${p}`;
  const head = async (branch) => (await api("GET", rp(`git/ref/heads/${encodeURIComponent(branch)}`), null, { allow404: true }))?.object?.sha || null;
  async function commit({ parent, files, message }) {
    const parentTree = (await api("GET", rp(`git/commits/${parent}`))).tree.sha;
    const tree = [];
    for (const f of files) {
      const blob = await api("POST", rp("git/blobs"), { content: f.text, encoding: "utf-8" });
      tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    const t = await api("POST", rp("git/trees"), { base_tree: parentTree, tree });
    return (await api("POST", rp("git/commits"), { message: String(message).slice(0, 2000), tree: t.sha, parents: [parent] })).sha;
  }
  return {
    carrier,
    /** The login behind this carrier and whether it may push to the deploy repository. */
    async who() {
      const login = (await api("GET", "user"))?.login || "?";
      const r = await api("GET", `repos/${repo}`, null, { allow404: true });
      const perms = r?.permissions || {};
      const permission = perms.admin ? "admin" : perms.maintain ? "maintain" : perms.push ? "write" : perms.pull ? "read" : "none";
      return { carrier, login, permission, canWrite: Boolean(perms.push || perms.maintain || perms.admin) };
    },
    async newEnvBranch({ branch, parent, files, message }) {
      assertEnvBranch(branch);
      checkFiles(files);
      if (!/^[0-9a-f]{40}$/.test(String(parent))) throw new ToolError("parent must be a full commit sha");
      if (await head(branch)) throw new ToolError(`${branch} already exists in ${repo}: nothing was written`);
      const sha = await commit({ parent, files, message });
      await api("POST", rp("git/refs"), { ref: `refs/heads/${branch}`, sha });
      return { branch, commit: sha };
    },
    async changePr({ base, parent, files, message, title, body }) {
      assertEnvBranch(base);
      checkFiles(files);
      const now = await head(base);
      if (!now) throw new ToolError(`${base} does not exist in ${repo}: nothing was written`);
      if (now !== parent) throw new ToolError(`${base} moved since the plan (${String(parent).slice(0, 9)} → ${now.slice(0, 9)}): nothing was written, plan again`);
      const work = `vc-start/${base}-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
      const sha = await commit({ parent, files, message });
      await api("POST", rp("git/refs"), { ref: `refs/heads/${work}`, sha });
      const p = await api("POST", rp("pulls"), { base, head: work, title: String(title).slice(0, 250), body: String(body || "").slice(0, 60_000), maintainer_can_modify: true });
      return { branch: work, commit: sha, number: p.number, url: p.html_url };
    },
  };
}

/** The token carrier, seen from the server: runs `vc-secrets task vc-start-deploy-write` per operation. */
export function makeTaskWriter({ launcher = vcSecretsLauncher(), timeoutMs = 180_000 } = {}) {
  function call(op, args = {}) {
    if (!launcher) return Promise.reject(new ToolError("vc-secrets is not installed, so there is no write token to use"));
    return new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [launcher, "task", WRITE_TASK], { env: stripped(), encoding: "utf8", maxBuffer: 1 << 24, timeout: timeoutMs }, (err, stdout, stderr) => {
        const last = String(stdout || "").trim().split("\n").filter(Boolean).pop();
        let msg = null;
        try { msg = last ? JSON.parse(last) : null; } catch { /* not ours */ }
        if (msg?.ok === true) return resolve(msg.result);
        if (msg?.ok === false) return reject(new ToolError(msg.error));
        const why = String(stderr || (err && err.message) || "").trim().split("\n").filter(Boolean).pop() || "no answer";
        reject(new ToolError(`the write task ${WRITE_TASK} did not run: ${why.slice(0, 300)}`));
      });
      child.stdin.end(JSON.stringify({ op, args }));
    });
  }
  return {
    carrier: "token",
    who: () => call("who"),
    newEnvBranch: (a) => call("newEnvBranch", a),
    changePr: (a) => call("changePr", a),
  };
}

export function vcSecretsLauncher() {
  const home = os.userInfo().homedir;
  return [process.env.VC_SECRETS, path.join(home, ".claude", "plugins", "data", "vc-secrets-ai-tools", "vc-secrets-shim.mjs")].find((p) => p && fs.existsSync(p)) || null;
}

/**
 * The carrier for a write: gh when its login may push, else the token task when its token may push.
 * Refuses, saying why for both, when neither can.
 */
export async function chooseWriter({ gh = makeWriteCore(ghApi()), task = makeTaskWriter() } = {}) {
  const tried = [];
  for (const w of [gh, task]) {
    try {
      const me = await w.who();
      if (me.canWrite) return { writer: w, me };
      tried.push(`${w.carrier}: ${me.login} has "${me.permission}" on ${DEPLOY_REPO}`);
    } catch (e) {
      tried.push(`${w.carrier}: ${e.message}`);
    }
  }
  throw new ToolError(`no credential may write to ${DEPLOY_REPO}, nothing was sent:\n  ${tried.join("\n  ")}\n`
    + "Either `gh auth login` as an account with write, or store a write token: /vc-start:cloud, Setup (init.mjs deploy-write).");
}

/** Run `fn` over `items` with at most `n` in flight. */
export async function mapPool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}
