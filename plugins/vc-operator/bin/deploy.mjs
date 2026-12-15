#!/usr/bin/env node
// Prepares and checks putting pull-request builds on a test environment (skills/task/deploy.md).
//   prepare --env <branch> --key <KEY> --pr <owner/repo#n> ...   [--theme-url <url>] [--release <Id>=<version>] [--align]
//     Reads each PR's build, checks the environment branch of VirtoCommerce/vc-deploy-dev, and writes the change
//     into the plugin's own clone on a new local branch <KEY>-<env>-deployment. Commits, pushes and opens nothing.
//     --align also brings the environment's modules and platform up to the storefront build's backend-packages.json.
//   status --env <branch> --pr <owner/repo#n> ...
//     Read-only: is each build pinned on the branch, how did the last deploy runs end, does the storefront serve it.
// Prints JSON. Exit 0 done, 1 nothing to do or a stop the JSON explains, 3 could not read GitHub.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { statePath } from "../lib/state.mjs";
import {
  artifactOf,
  behind,
  compareCore,
  deploysOnPush,
  pinModule,
  pinPlatform,
  pinTheme,
  pinnedModules,
  requiredModules,
  requiredPlatform,
  storefrontUrl,
  themeUrl,
} from "../lib/deploy.mjs";

const REPO = "VirtoCommerce/vc-deploy-dev";
const WORKFLOWS = { theme: "deploy-theme.yml", backend: "deploy-backend.yml" };

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const gh = (...args) => run("gh", args);
const ghJson = (...args) => JSON.parse(gh(...args));
const tryRead = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);
const out = (obj, code = 0) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exitCode = code;
};

function args(argv) {
  const o = { pr: [], release: [] };
  const flags = new Set(["--align"]);
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = argv[i].startsWith("--") && argv[i].includes("=") ? argv[i].split(/=(.*)/s) : [argv[i], argv[i + 1]];
    if (!k.startsWith("--")) continue;
    if (flags.has(k)) {
      o[k.slice(2)] = true;
      continue;
    }
    if (!argv[i].includes("=")) i++;
    const name = k.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (Array.isArray(o[name])) o[name].push(v);
    else o[name] = v;
  }
  return o;
}

function readPr(ref) {
  const m = String(ref).match(/^([\w.-]+\/[\w.-]+)#(\d+)$/);
  if (!m) throw new Error(`not owner/repo#number: ${ref}`);
  const pr = ghJson("pr", "view", m[2], "-R", m[1], "--json", "body,headRefOid,headRefName,state,url,title");
  return { ref, repo: m[1], number: Number(m[2]), ...pr, build: artifactOf(pr.body) };
}

const fileAt = (repo, path, ref) => {
  try {
    return Buffer.from(gh("api", `repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, "--jq", ".content"), "base64").toString("utf8");
  } catch {
    return null;
  }
};

// The modules and platform a storefront build was made for, from its backend-packages.json: a PR's CI builds the PR
// merged with dev, so the newer of the two; a release, the one at its tag. null when the build is neither.
function storefrontNeeds(theme) {
  const parse = (t) => (t ? JSON.parse(t) : null);
  const release = theme.url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/download\/([^/]+)\//);
  const manifests = theme.pr
    ? [theme.pr.headRefOid, "dev"].map((ref) => parse(fileAt(theme.pr.repo, "backend-packages.json", ref)))
    : release
      ? [parse(fileAt(release[1], "backend-packages.json", release[2]))]
      : [];
  if (!manifests.some(Boolean)) return null;
  return { modules: requiredModules(...manifests), platform: requiredPlatform(...manifests) };
}

function clone(env) {
  const dir = join(dirname(statePath()), "deploy", "vc-deploy-dev");
  if (!existsSync(join(dir, ".git"))) {
    mkdirSync(dirname(dir), { recursive: true });
    run("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", `https://github.com/${REPO}.git`, dir]);
  }
  run("git", ["fetch", "--quiet", "origin", `+refs/heads/${env}:refs/remotes/origin/${env}`], dir);
  return dir;
}

function freeBranch(dir, name) {
  const taken = new Set(
    run("git", ["ls-remote", "--heads", "origin", `${name}*`], dir)
      .split("\n")
      .map((l) => l.split("refs/heads/")[1])
      .filter(Boolean),
  );
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name}-${n}`;
  return candidate;
}

function prepare(o) {
  if (!o.env || !o.key || (!o.pr.length && !o.themeUrl && !o.release.length))
    return out({ ok: false, stop: "usage: prepare --env <branch> --key <KEY> --pr <owner/repo#n> ..." }, 1);
  try {
    gh("api", `repos/${REPO}/branches/${encodeURIComponent(o.env)}`, "--jq", ".name");
  } catch {
    return out({ ok: false, stop: `${REPO} has no branch ${o.env}: ask which environment, by its branch name` }, 1);
  }
  const prs = o.pr.map(readPr);
  const notBuilt = prs.filter((p) => !p.build).map((p) => ({ pr: p.url, why: "no build link in the PR yet (CI still running, or it failed)" }));
  const dir = clone(o.env);
  const branch = freeBranch(dir, `${o.key}-${o.env}-deployment`);
  run("git", ["checkout", "--quiet", "-f", "-B", branch, `origin/${o.env}`], dir);

  const files = {
    theme: join(dir, "theme", "artifact.json"),
    backend: join(dir, "backend", "packages.json"),
  };
  const text = { theme: tryRead(files.theme), backend: tryRead(files.backend) };
  const changes = [];
  const unsupported = [];
  const deploying = new Map();
  let reformatted = false;

  const themes = [...prs.filter((p) => p.build?.kind === "theme").map((p) => ({ url: p.build.url, pr: p })), ...(o.themeUrl ? [{ url: o.themeUrl }] : [])];
  if (themes.length > 1) return out({ ok: false, stop: "more than one storefront build: deploy one theme at a time" }, 1);
  for (const t of themes) {
    if (!text.theme) {
      unsupported.push({ what: t.url, why: `${o.env} keeps no theme/artifact.json: its theme is set another way` });
      continue;
    }
    const from = themeUrl(text.theme);
    if (from === t.url) continue;
    text.theme = pinTheme(text.theme, t.url);
    changes.push({ file: "theme/artifact.json", from, to: t.url, pr: t.pr?.url ?? null });
  }

  const modules = [
    ...prs.filter((p) => p.build?.kind === "module").map((p) => ({ id: p.build.id, file: p.build.file, version: p.build.version, pr: p })),
    ...o.release.map((r) => {
      const [id, version] = r.split("=");
      return { id, version };
    }),
  ];
  const envPins = text.backend ? pinnedModules(JSON.parse(text.backend)) : new Map();
  for (const m of modules) {
    if (!text.backend) {
      unsupported.push({ what: m.id, why: `${o.env} keeps no backend/packages.json` });
      continue;
    }
    const before = envPins.get(m.id);
    const r = pinModule(text.backend, m.id, m.file ? { file: m.file } : { version: m.version });
    if (r.text === text.backend) continue;
    reformatted ||= r.reformatted;
    text.backend = r.text;
    deploying.set(m.id, m.version);
    // A build below the environment's version: the PR branch is behind its base, so the environment loses newer work.
    const drop = Boolean(before && compareCore(m.version, before.version) === -1);
    changes.push({ file: "backend/packages.json", module: m.id, from: before ? `${before.version} (${before.from})` : "not installed", to: m.file ?? `${m.version} (release)`, drop, pr: m.pr?.url ?? null });
  }
  for (const p of prs.filter((x) => x.build === null && /\/vc-platform$/i.test(x.repo)))
    unsupported.push({ what: p.url, why: "a platform build is a container image: ask the team" });

  // What the storefront build expects of the platform; --align brings the environment up to it in the same PR.
  const needs = themes.length && text.backend ? storefrontNeeds(themes[0]) : null;
  let lagging = needs ? behind(needs.modules, envPins, deploying) : [];
  const envPlatform = text.backend ? JSON.parse(text.backend).PlatformVersion : null;
  let platformBehind = needs?.platform && compareCore(envPlatform, needs.platform) === -1 ? { need: needs.platform, have: envPlatform } : null;
  if (o.align !== undefined && needs) {
    for (const m of lagging) {
      const r = pinModule(text.backend, m.id, m.blob ? { file: m.blob } : { version: m.need });
      reformatted ||= r.reformatted;
      text.backend = r.text;
      changes.push({ file: "backend/packages.json", module: m.id, from: m.have ?? "not installed", to: m.blob ?? `${m.need} (release)`, align: true });
    }
    if (platformBehind) {
      text.backend = pinPlatform(text.backend, platformBehind.need);
      changes.push({ file: "backend/packages.json", platform: true, from: platformBehind.have, to: platformBehind.need, align: true });
    }
    lagging = [];
    platformBehind = null;
  }

  const workflows = {};
  for (const [kind, wf] of Object.entries(WORKFLOWS)) {
    if (!changes.some((c) => c.file.startsWith(kind === "theme" ? "theme/" : "backend/"))) continue;
    workflows[kind] = deploysOnPush(tryRead(join(dir, ".github", "workflows", wf)), o.env);
  }

  if (!changes.length)
    return out({ ok: false, env: o.env, stop: "nothing to change: the environment already has these builds, or none is ready", notBuilt, unsupported }, 1);
  if (changes.some((c) => c.file === "theme/artifact.json")) writeFileSync(files.theme, text.theme);
  if (changes.some((c) => c.file === "backend/packages.json")) writeFileSync(files.backend, text.backend);

  let canPush = false;
  try {
    canPush = gh("api", `repos/${REPO}`, "--jq", ".permissions.push").trim() === "true";
  } catch {
    // unknown: treated as no
  }
  out({
    ok: true,
    env: o.env,
    clone: dir,
    branch,
    changes,
    files: [...new Set(changes.map((c) => c.file))],
    reformatted,
    deploysOnPush: workflows,
    storefront: storefrontUrl(tryRead(join(dir, "infra", "environments.yml"))),
    modulesBehind: lagging,
    platformBehind,
    checkedAgainst: needs ? "the storefront build's backend-packages.json" : null,
    notBuilt,
    unsupported,
    canPush,
    compare: `https://github.com/${REPO}/compare/${encodeURIComponent(o.env)}...${encodeURIComponent(branch)}`,
  });
}

function status(o) {
  if (!o.env || !o.pr.length) return out({ ok: false, stop: "usage: status --env <branch> --pr <owner/repo#n> ..." }, 1);
  const prs = o.pr.map(readPr);
  const theme = fileAt(REPO, "theme/artifact.json", o.env);
  const backend = fileAt(REPO, "backend/packages.json", o.env);
  const pins = backend ? pinnedModules(JSON.parse(backend)) : new Map();
  const site = storefrontUrl(fileAt(REPO, "infra/environments.yml", o.env));
  const builds = prs.map((p) => {
    if (!p.build) return { pr: p.url, pinned: false, why: "no build link in the PR" };
    if (p.build.kind === "theme") return { pr: p.url, kind: "theme", version: p.build.version, pinned: theme ? themeUrl(theme) === p.build.url : false };
    return { pr: p.url, kind: "module", id: p.build.id, version: p.build.version, pinned: pins.get(p.build.id)?.blob === p.build.file };
  });
  const runs = {};
  for (const [kind, wf] of Object.entries(WORKFLOWS)) {
    if (!builds.some((b) => b.kind === (kind === "theme" ? "theme" : "module"))) continue;
    try {
      runs[kind] = ghJson("run", "list", "-R", REPO, "--branch", o.env, "--workflow", wf, "--limit", "1", "--json", "status,conclusion,createdAt,url")[0] ?? null;
    } catch {
      runs[kind] = null;
    }
  }
  let live = null;
  const themeBuild = builds.find((b) => b.kind === "theme");
  if (site && themeBuild) {
    try {
      const html = run("curl", ["-fsSL", "--max-time", "20", site]);
      const js = html.match(/\/assets\/index-[\w-]+\.js/)?.[0];
      live = js ? run("curl", ["-fsSL", "--max-time", "30", new URL(js, site).href]).includes(`"${themeBuild.version}"`) : null;
    } catch {
      live = null;
    }
  }
  out({ ok: true, env: o.env, storefront: site, builds, runs, storefrontServesBuild: live });
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === "prepare") prepare(args(rest));
  else if (cmd === "status") status(args(rest));
  else out({ ok: false, stop: "commands: prepare, status" }, 1);
} catch (err) {
  out({ ok: false, stop: String(err.stderr || err.message).trim().split("\n").slice(-3).join(" ") }, 3);
}
