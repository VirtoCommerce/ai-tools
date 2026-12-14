#!/usr/bin/env node
/**
 * skills/project-init/profile-minimal.mjs — a SHORT deployment profile for a plugin that needs only a code host
 * (first user: vc-loadtest's /loadtest-init).
 *
 * A client who only load-tests should not have to answer the whole /project-init interview (tracker, field
 * contract, repos map, every auth axis). vc-init stays the only writer of project-profile.json (VCST-6402), so the
 * plugin's own init asks vc-init for a short profile instead of writing one:
 *
 *   node profile-minimal.mjs --for loadtest --repo-url <url>
 *
 * - reads the code host from the repository URL: github.com ⇒ GitHub; dev.azure.com / <org>.visualstudio.com ⇒
 *   Azure Repos; anything else is refused;
 * - no profile yet ⇒ writes one: PROFILE_DEFAULTS, the code host (vcs.clientHost / clientOrg / azure), its token
 *   axis as a PAT (auth.github or auth.ado), and `onboarding: { complete: false, by: "<for>" }` — every other
 *   consumer stops on that ("run /project-init to complete it"); the full /project-init sets it to true;
 * - a profile exists ⇒ changes NOTHING (the topology is /project-init's) and only returns the parsed repository.
 *
 * The plugin then writes its own block through profile-set.mjs `--merge <for>=…`.
 * Prints one JSON report: { status: "created"|"exists", path, repo: { host, url, name }, onboarding } (+ for
 * "exists": codeHost and auth { axis, mode } — what that profile already says about the repository's host).
 * Exit 0 ok, 1 refused (a bad URL, an unknown --for, a newer schema), 2 an unreadable profile.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { PROFILE_DEFAULTS, PROFILE_SCHEMA_VERSION, deepMerge } from "../../scripts/lib/project-profile.mjs";
import { ensureProjectIgnores } from "./lib/gitignore.mjs";
import { reconcile } from "./reconcile-profile.mjs";
import { outputRoot, resolveOutPath } from "./lib/paths.mjs";

/** The plugins that may ask for a short profile: each must handle `onboarding.complete: false` itself. */
export const MINIMAL_FOR = Object.freeze(["loadtest"]);

/**
 * A repository URL → { host: "github"|"azure-repos", url, name, org, project? } or null. https only, no
 * credentials (a user name in an Azure clone URL is dropped), no query. Pure.
 *   https://github.com/<owner>/<name>[.git]   git@github.com:<owner>/<name>.git
 *   https://[user@]dev.azure.com/<org>/<project>/_git/<repo>
 *   https://<org>.visualstudio.com/[DefaultCollection/]<project>/_git/<repo>
 */
export function parseRepoUrl(raw) {
  let s = String(raw || "").trim();
  const scp = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(s);
  if (scp) s = `https://github.com/${scp[1]}/${scp[2]}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.password || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase();
  let parts;
  try {
    parts = u.pathname.replace(/\/+$/, "").split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (host === "github.com") {
    if (u.username || parts.length !== 2) return null;
    const [owner, name] = [parts[0], parts[1].replace(/\.git$/, "")];
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(name)) return null;
    return { host: "github", url: `https://github.com/${owner}/${name}`, name: `${owner}/${name}`, org: owner };
  }
  const vs = host.endsWith(".visualstudio.com") && host.length > ".visualstudio.com".length;
  if (host === "dev.azure.com" || vs) {
    const at = parts.indexOf("_git");
    if (at < 0 || at !== parts.length - 2) return null;
    const head = parts.slice(0, at);
    const org = host === "dev.azure.com" ? head.shift() : host.slice(0, -".visualstudio.com".length);
    if (vs && head[0]?.toLowerCase() === "defaultcollection") head.shift();
    const repo = parts[at + 1];
    const project = head.length === 1 ? head[0] : head.length === 0 ? repo : null;
    const seg = /^[A-Za-z0-9._ -]{1,100}$/;
    if (!org || !project || ![org, project, repo].every((x) => seg.test(x))) return null;
    const enc = encodeURIComponent;
    return { host: "azure-repos", url: `https://dev.azure.com/${enc(org)}/${enc(project)}/_git/${enc(repo)}`, name: `${org}/${project}/${repo}`, org, project };
  }
  return null;
}

/** The short profile for `forPlugin` and the parsed repository, in the shape the schema walk keeps. Pure. */
export function minimalProfile(repo, forPlugin) {
  const azure = repo.host === "azure-repos";
  const draft = deepMerge(PROFILE_DEFAULTS, {
    projectType: "client",
    operator: "client",
    runtime: { mode: "plugin", helpersRunnable: false },
    vcs: { clientHost: repo.host, clientOrg: repo.org, ...(azure ? { azure: { organization: repo.org, project: repo.project, apiBase: `https://dev.azure.com/${encodeURIComponent(repo.org)}` } } : {}) },
    auth: { github: azure ? "" : "pat", ado: azure ? "pat" : "", jira: "" },
    onboarding: { complete: false, by: forPlugin },
  });
  // The same walk profile-set.mjs runs on every later write: what it would drop (a tracker sub-block of the other
  // kind) is dropped now, so the first --merge changes only the plugin's block.
  return reconcile(PROFILE_DEFAULTS, draft, {}, []).migrated;
}

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith("--")) throw new Error(`unexpected argument ${JSON.stringify(k)}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${k} needs a value`);
    a[k.slice(2)] = v;
    i++;
  }
  return a;
}

function emit(report, code) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(code);
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    emit({ status: "refused", error: e.message }, 1);
  }
  if (!MINIMAL_FOR.includes(args.for)) emit({ status: "refused", error: `--for must be one of ${MINIMAL_FOR.join(", ")}` }, 1);
  const repo = parseRepoUrl(args["repo-url"]);
  if (!repo) emit({ status: "refused", error: "--repo-url must be a GitHub (https://github.com/<owner>/<name>) or Azure Repos (https://dev.azure.com/<org>/<project>/_git/<repo>) repository URL" }, 1);
  const out = resolveOutPath(args.out, "project-profile.json");
  const shown = { host: repo.host, url: repo.url, name: repo.name };
  if (existsSync(out)) {
    let raw;
    try {
      raw = JSON.parse(readFileSync(out, "utf8"));
    } catch (e) {
      emit({ status: "error", path: out, error: `parse: ${e.message} — fix it or run /project-init --check` }, 2);
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) emit({ status: "error", path: out, error: "not a JSON object — fix it or run /project-init --check" }, 2);
    if (typeof raw.schemaVersion === "number" && raw.schemaVersion > PROFILE_SCHEMA_VERSION) emit({ status: "newer-schema", path: out, error: `schemaVersion ${raw.schemaVersion} was written by a newer vc-init — update vc-init` }, 1);
    // What the existing profile says about this repository's host: its token axis may not be a PAT (gh-cli /
    // az-login), or the project's code host may be the other one — the caller decides, nothing is changed here.
    const axis = repo.host === "github" ? "github" : "ado";
    emit({ status: "exists", path: out, repo: shown, onboarding: raw.onboarding || { complete: true, by: "" }, codeHost: raw.vcs?.clientHost ?? null, auth: { axis, mode: raw.auth?.[axis] ?? null } }, 0);
  }
  const profile = minimalProfile(repo, args.for);
  const ignored = ensureProjectIgnores(outputRoot());
  writeFileSync(out, `${JSON.stringify({ _meta: { version: "1.0.0", generatedBy: "project-init/profile-minimal.mjs", for: args.for }, ...profile }, null, 2)}\n`);
  emit({ status: "created", path: out, repo: shown, onboarding: profile.onboarding, gitignore: ignored }, 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
