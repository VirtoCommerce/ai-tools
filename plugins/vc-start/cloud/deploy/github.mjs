// cloud/deploy/github.mjs — the deploy repository (VirtoCommerce/vc-deploy-dev), the way ai-tools' own
// /qa-env-upgrade and /qa-deploy-pr reach it (scripts/deploy/lib/github.ts):
//
//   READS  with a read-only PAT from vc-secrets (VC_DEPLOY_READ_TOKEN, injected by `vc-secrets run
//          vc-start-deploy`), sent to api.github.com only;
//   WRITES through `gh` on the person's own login, with GITHUB_TOKEN / GH_TOKEN removed from its environment so
//          gh uses its keyring credential — the one with write on the deploy repo — and never the read PAT.
//
// Writes are Git Data API calls (blob, tree, commit, ref) and one pull request. Nothing here merges, pushes to
// an existing environment branch, deletes a ref or force-updates one: an environment branch that already exists
// changes only through a pull request a person merges, and the one direct write — a NEW environment's branch —
// is refused when that branch exists.

import { execFile } from "node:child_process";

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
// Writes, through gh

const GH_ENV = (() => {
  const e = { ...process.env };
  delete e.GITHUB_TOKEN;
  delete e.GH_TOKEN;
  delete e.VC_DEPLOY_READ_TOKEN;
  return e;
})();

function gh(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile("gh", args, { env: GH_ENV, encoding: "utf8", maxBuffer: 1 << 26, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) {
        const why = String(stderr || err.message).trim().split("\n").filter(Boolean).pop() || "gh failed";
        reject(new ToolError(err.code === "ENOENT" ? "gh is not installed: writes to the deploy repository go through the GitHub CLI (`gh auth login`)" : `gh ${args.slice(0, 4).join(" ")}: ${why.slice(0, 300)}`));
      } else resolve(stdout);
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

const ghApi = async (method, path, body) => JSON.parse(await gh(["api", "--method", method, path, ...(body ? ["--input", "-"] : [])], body ? JSON.stringify(body) : undefined) || "null");

export function makeWriter({ repo = DEPLOY_REPO } = {}) {
  const repoPath = (p) => `repos/${repo}/${p}`;
  return {
    /** The gh login and its permission on the repo (admin|maintain|write|triage|read|none). */
    async who() {
      const login = (await ghApi("GET", "user")).login;
      let permission = "none";
      try {
        permission = (await ghApi("GET", repoPath(`collaborators/${encodeURIComponent(login)}/permission`))).permission || "none";
      } catch {
        // not a collaborator, or no right to ask
      }
      return { login, permission, canWrite: ["admin", "maintain", "write"].includes(permission) };
    },
    /** One commit on top of `parent` that replaces `files` ([{ path, text }]); returns the commit sha. */
    async commitFiles({ parent, parentTree, files, message }) {
      const tree = [];
      for (const f of files) {
        const blob = await ghApi("POST", repoPath("git/blobs"), { content: f.text, encoding: "utf-8" });
        tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
      }
      const t = await ghApi("POST", repoPath("git/trees"), { base_tree: parentTree, tree });
      const c = await ghApi("POST", repoPath("git/commits"), { message, tree: t.sha, parents: [parent] });
      return c.sha;
    },
    /** Create a NEW branch at `sha`. GitHub refuses an existing ref (422); the callers check first anyway. */
    async createBranch(branch, sha) {
      await ghApi("POST", repoPath("git/refs"), { ref: `refs/heads/${branch}`, sha });
    },
    async openPull({ base, head, title, body }) {
      const p = await ghApi("POST", repoPath("pulls"), { base, head, title, body, maintainer_can_modify: true });
      return { number: p.number, url: p.html_url };
    },
  };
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
