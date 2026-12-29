#!/usr/bin/env node
// Prepares and checks putting pull-request builds on a test environment (skills/task/deploy.md).
//   plan --key <KEY> [--env <branch>] [--notes <task-notes.md>] [--pr <owner/repo#n> ...] [--own <KEY,KEY>]
//     Read-only: which of the task's pull requests to deploy (the top of each stack, the modules), whether their
//     builds are ready, and, with the environment the operator chose (--env), whether they are already there and
//     what stands between the storefront build and its modules. Without --env it takes the task's own environment
//     (state.mjs task-env); a task without one gets a shared one suggested: the task's last, the last one the
//     operator chose, or the backend in use, and the operator picks. Another task's own environment is refused.
//     With --env it also checks the environment (`environment`): whether the storefront answers, whether its last
//     deploy runs failed, and the open deployments of other tasks into it (--own: more keys that count as this
//     task's, a story's subtasks, comma-separated in one value).
//   prepare --key <KEY> [--env <branch>] [--own <KEY,KEY>] [--notes <file>] [--pr <owner/repo#n> ...] [--theme-url <url>] [--release <Id>=<version>] [--align]
//     Reads each PR's build, checks the environment branch of VirtoCommerce/vc-deploy-dev, and writes the change
//     into the plugin's own clone on a new local branch <KEY>-<env>-deployment. Commits, pushes and opens nothing.
//     --align also brings the environment's modules and platform up to the storefront build's backend-packages.json.
//     Without --pr it deploys what plan picks, without --env to the task's own environment.
//   status --env <branch> --pr <owner/repo#n> ...
//     Read-only: is each build pinned on the branch, how did the last deploy runs end, does the storefront serve it.
//   packages --file <storefront worktree>/backend-packages.json --release <ModuleId>=<version> ...
//     After a module's release, lists that release in the storefront's backend-packages.json (edits that file only).
//   merge-way --pr <deployment PR url>
//     What the operator will meet on its page: an ordinary merge, one GitHub calls blocked but lets them do, or neither.
//   wait-merge --pr <deployment PR url> --env <branch> [--hours <n, default 8>]
//     Waits, checking once a minute, until the deployment pull request is merged or closed; meant to run as a
//     background command, which costs nothing while it waits. When the operator's own account merged it, remembers
//     the environment (they merge the next one there themselves).
// Prints JSON. Exit 0 done, 1 nothing to do or a stop the JSON explains, 3 could not read GitHub.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readState, statePath, useDeployEnvironment, useDeployMerge } from "../lib/state.mjs";
import {
  artifactOf,
  behind,
  compareCore,
  deploysOnPush,
  environmentCheck,
  envFromUrl,
  isSchemaFile,
  isTypesFile,
  pickBuilds,
  pinnedBy,
  pinModule,
  pinPlatform,
  pinTheme,
  pinnedModules,
  requiredModules,
  requiredPlatform,
  sameModuleTwice,
  storefrontUrl,
  targetEnvironment,
  themeUrl,
  typesState, mergeWay,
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

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);

function readPr(ref) {
  const m = String(ref).match(/^([\w.-]+\/[\w.-]+)#(\d+)$/);
  if (!m) throw new Error(`not owner/repo#number: ${ref}`);
  const pr = ghJson("pr", "view", m[2], "-R", m[1], "--json", "body,headRefOid,headRefName,baseRefName,state,url,title,createdAt,mergeable,statusCheckRollup");
  const checks = pr.statusCheckRollup ?? [];
  return {
    ref,
    repo: m[1],
    number: Number(m[2]),
    ...pr,
    head: pr.headRefName,
    base: pr.baseRefName,
    failed: checks.filter((c) => FAILED.has(c.conclusion ?? c.state)).length,
    failedNames: checks.filter((c) => FAILED.has(c.conclusion ?? c.state)).map((c) => c.name ?? c.context ?? ""),
    running: checks.filter((c) => (c.status && c.status !== "COMPLETED") || c.state === "PENDING").length,
    build: artifactOf(pr.body),
  };
}

// The pull requests a key names, without reading them: { repo, number }.
function refsOf(key) {
  try {
    return ghJson("search", "prs", key, "--owner", "VirtoCommerce", "--limit", "50", "--json", "repository,number").map((h) => ({ repo: h.repository.nameWithOwner, number: h.number }));
  } catch {
    return [];
  }
}

// Every pull request with the key across VirtoCommerce, but the deployment ones.
function taskPrs(key) {
  const mark = new RegExp(`\\b${key}\\b`, "i");
  const hits = ghJson("search", "prs", key, "--owner", "VirtoCommerce", "--limit", "50", "--json", "repository,number");
  const refs = [...new Set(hits.map((h) => `${h.repository.nameWithOwner}#${h.number}`))].filter((r) => !r.startsWith(`${REPO}#`));
  return refs.map(readPr).filter((p) => mark.test(p.title) || mark.test(p.head));
}

const branchExists = (env) => {
  try {
    gh("api", `repos/${REPO}/branches/${encodeURIComponent(env)}`, "--jq", ".name");
    return true;
  } catch {
    return false;
  }
};

const ownKeysOf = (o) => String(o.own ?? "").split(",").map((k) => k.trim()).filter(Boolean);
const targetOf = (o) => targetEnvironment({ bound: readState().taskEnvironments, keys: [o.key, ...ownKeysOf(o)].filter(Boolean), env: o.env });

// The shared environment to suggest, never to use unasked: the task's last deployment, else the last environment the
// operator chose, else the backend they work against.
function suggestEnv(o) {
  const notes = o.notes && existsSync(o.notes) ? readFileSync(o.notes, "utf8") : "";
  const state = readState();
  const recent = state.deployEnvironments.filter((e) => !state.taskEnvironments.some((b) => b.env === e)).slice(0, 5);
  const options = [
    [[...notes.matchAll(/^\s*-?\s*Deploy:\s*(\S+)/gim)].map((m) => m[1]).pop(), "this task's last deployment"],
    [recent[0], "the last one chosen"],
    [envFromUrl(state.environments[0]), "the backend in use"],
  ];
  for (const [env, from] of options) if (env && !state.taskEnvironments.some((b) => b.env === env) && branchExists(env)) return { suggested: env, suggestedFrom: from, recent };
  return { suggested: null, suggestedFrom: null, recent };
}

// The task's builds to deploy, picked from its pull requests, or the ones named with --pr.
function selection(o) {
  if (o.pr.length) return { picked: o.pr.map(readPr), skipped: [] };
  return pickBuilds(taskPrs(o.key));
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

// What deploying `prs` onto the environment's files changes. `text` holds the environment's theme/artifact.json and
// backend/packages.json; it is updated in place.
function compute(o, prs, text) {
  const changes = [];
  const unsupported = [];
  const deploying = new Map();
  let reformatted = false;

  const themes = [...prs.filter((p) => p.build?.kind === "theme").map((p) => ({ url: p.build.url, pr: p })), ...(o.themeUrl ? [{ url: o.themeUrl }] : [])];
  if (themes.length > 1) return { stop: "more than one storefront build: deploy one theme at a time" };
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
    ...prs.filter((p) => p.build?.kind === "module").map((p) => ({ id: p.build.id, file: p.build.file, version: p.build.version, pr: p.url })),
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
    deploying.set(m.id, m.version);
    const before = envPins.get(m.id);
    const r = pinModule(text.backend, m.id, m.file ? { file: m.file } : { version: m.version });
    if (r.text === text.backend) continue;
    reformatted ||= r.reformatted;
    text.backend = r.text;
    // A build below the environment's version: the PR branch is behind its base, so the environment loses newer work.
    const drop = Boolean(before && compareCore(m.version, before.version) === -1);
    changes.push({ file: "backend/packages.json", module: m.id, from: before ? `${before.version} (${before.from})` : "not installed", to: m.file ?? `${m.version} (release)`, drop, pr: m.pr ?? null });
  }
  for (const p of prs.filter((x) => x.build === null && /\/vc-platform$/i.test(x.repo)))
    unsupported.push({ what: p.url, why: "a platform build is a container image: ask the team" });

  // What the storefront build expects of the platform. A module this deployment brings that is older than that is
  // the task's module branch being behind; every other lagging module or platform --align raises in the same PR.
  const needs = themes.length && text.backend ? storefrontNeeds(themes[0]) : null;
  const all = needs ? behind(needs.modules, envPins, deploying) : [];
  const taskModuleBehind = all.filter((m) => deploying.has(m.id)).map((m) => ({ id: m.id, build: m.have, storefrontNeeds: m.need }));
  let lagging = all.filter((m) => !deploying.has(m.id));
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

  return { changes, unsupported, reformatted, lagging, platformBehind, taskModuleBehind, frontendTypes: frontendTypes(prs), needs, themes };
}

// Is the environment alive, and whose unfinished work is on it (lib/deploy.mjs, environmentCheck).
function checkEnvironment(env, keys, changes, ownPrs) {
  const site = storefrontUrl(fileAt(REPO, "infra/environments.yml", env));
  let live = null;
  if (site)
    try {
      run("curl", ["-fsS", "--max-time", "20", "-o", "/dev/null", site]);
      live = true;
    } catch {
      live = false;
    }
  const runs = {};
  for (const [kind, wf] of Object.entries(WORKFLOWS))
    try {
      runs[kind] = ghJson("run", "list", "-R", REPO, "--branch", env, "--workflow", wf, "--limit", "1", "--json", "status,conclusion,url")[0] ?? null;
    } catch {
      runs[kind] = null;
    }
  const mine = (head) => keys.some((k) => head.toUpperCase().startsWith(`${k.toUpperCase()}-`));
  let others = [];
  try {
    others = ghJson("pr", "list", "-R", REPO, "--base", env, "--state", "open", "--limit", "30", "--json", "url,title,headRefName,author,createdAt")
      .filter((p) => !mine(p.headRefName))
      .map((p) => {
        let parts = [];
        try {
          parts = pinnedBy(gh("pr", "diff", p.url));
        } catch {
          // An unreadable diff names nothing it sets.
        }
        return { url: p.url, title: p.title, author: p.author?.login ?? null, createdAt: p.createdAt, parts };
      });
  } catch {
    others = [];
  }
  return { storefront: site, ...environmentCheck({ live, runs, others, changes, ownPrs }) };
}

// The newest commit on a PR's head that touched one of `files`.
function lastTouched(p, files) {
  let at = null;
  for (const f of files) {
    try {
      const d = gh("api", `repos/${p.repo}/commits?sha=${p.headRefOid}&path=${encodeURIComponent(f)}&per_page=1`, "--jq", ".[0].commit.committer.date // empty").trim();
      if (d && (!at || d > at)) at = d;
    } catch {
      // unreadable: left out
    }
  }
  return at;
}

// For each module PR that changes the GraphQL schema: does the FE part's generated types know it yet?
function frontendTypes(prs) {
  const theme = prs.find((p) => p.build?.kind === "theme" || /\/vc-(frontend|theme)/.test(p.repo));
  if (!theme) return [];
  const files = (p) => ghJson("pr", "view", String(p.number), "-R", p.repo, "--json", "files").files.map((f) => f.path);
  const typesAt = lastTouched(theme, files(theme).filter(isTypesFile));
  const out = [];
  for (const m of prs.filter((p) => p !== theme && /\/vc-module-/.test(p.repo) && p.state === "OPEN")) {
    const state = typesState({ schemaAt: lastTouched(m, files(m).filter(isSchemaFile)), typesAt });
    if (state === "notYet" || state === "stale") out.push({ pr: m.url, fe: theme.url, state });
  }
  return out;
}

function plan(o) {
  if (!o.key && !o.pr.length) return out({ ok: false, stop: "usage: plan --key <KEY> [--env <branch>] [--notes <file>] [--pr <owner/repo#n> ...]" }, 1);
  const target = targetOf(o);
  if (target.stop) return out({ ok: false, env: target.env, stop: target.stop }, 1);
  // The task's own environment gets its branch only once it is healthy; until then a shared one is suggested.
  const noBranch = target.own && !branchExists(target.env);
  const env = noBranch && !o.env ? null : target.env;
  if (env && (noBranch || !branchExists(env))) return out({ ok: false, stop: `${REPO} has no branch ${env}: ask which environment, by its branch name` }, 1);
  const { picked, skipped } = selection(o);
  const builds = picked.map((p) => ({ pr: p.url, kind: p.build?.kind ?? null, id: p.build?.id, version: p.build?.version ?? null, file: p.build?.file ?? null }));
  const notBuilt = picked.filter((p) => !p.build).map((p) => p.url);
  // The storefront's autotests fail while the task's new tests wait unmerged in its tests part: not a blocker.
  const testsOpen = skipped.some((x) => /test-automation/i.test(x.pr) && !/^(merged|closed)/.test(x.why));
  const waitsForTests = (p) => testsOpen && /\/vc-(frontend|theme)/.test(p.repo) && p.failedNames.length > 0 && p.failedNames.every((n) => /auto-?tests|e2e|playwright/i.test(n));
  const blockers = [
    ...picked.filter((p) => p.failed && !waitsForTests(p)).map((p) => ({ pr: p.url, why: `${p.failed} failed checks` })),
    ...picked.filter((p) => p.running).map((p) => ({ pr: p.url, why: "checks still running" })),
    ...picked.filter((p) => p.mergeable === "CONFLICTING").map((p) => ({ pr: p.url, why: "conflicts with its base" })),
  ];
  const base = { ok: true, env, ownEnvironment: target.own && !noBranch, ...(noBranch ? { withoutBranch: target.env } : {}), builds, skipped, notBuilt, blockers };
  if (!env)
    return out({
      ...base,
      ...suggestEnv(o),
      ready: Boolean(picked.length && !notBuilt.length && !blockers.length),
      frontendTypes: frontendTypes(picked),
      next: "ask the operator which environment, the suggested one first, then plan again with --env",
    });
  if (!picked.length) return out({ ...base, ready: false, stop: "nothing to deploy: the task has no open pull request with a build" });
  const text = { theme: fileAt(REPO, "theme/artifact.json", env), backend: fileAt(REPO, "backend/packages.json", env) };
  const r = compute({ ...o, env, align: undefined }, picked.filter((p) => p.build), text);
  if (r.stop) return out({ ...base, ready: false, stop: r.stop }, 1);
  const alreadyThere = !notBuilt.length && !r.changes.length;
  const ownKeys = ownKeysOf(o);
  const keys = [o.key, ...ownKeys];
  // A build of the task's own pull requests (the story's subtasks named in --own included) is an update; any other
  // pull request's build is someone's test it replaces. Nothing to check when the builds are there already.
  const ref = (url) => url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/);
  const ownPrs = [...[...picked.map((p) => p.url), ...skipped.map((x) => x.pr)].map(ref).filter(Boolean).map((m) => ({ repo: m[1], number: Number(m[2]) })), ...ownKeys.flatMap(refsOf)];
  const environment = alreadyThere ? null : checkEnvironment(env, keys, r.changes, ownPrs);
  // Other pull requests' builds on the task's own environment came with the modules it was made from: nobody's test.
  if (environment && target.own) environment.replaces = [];
  const sameModule = sameModuleTwice(picked.filter((p) => p.build?.kind === "module").map((p) => ({ id: p.build.id, pr: p.url })));
  out({
    ...base,
    storefront: environment?.storefront ?? storefrontUrl(fileAt(REPO, "infra/environments.yml", env)),
    operatorMerges: readState().deployMerges.includes(env),
    environment,
    sameModule,
    alreadyThere,
    ready: !alreadyThere && !notBuilt.length && !blockers.length && !r.taskModuleBehind.length && !r.changes.some((c) => c.drop) && !sameModule.length && !environment?.down,
    changes: r.changes,
    modulesBehind: r.lagging,
    platformBehind: r.platformBehind,
    taskModuleBehind: r.taskModuleBehind,
    frontendTypes: r.frontendTypes,
    unsupported: r.unsupported,
  });
}

function prepare(o) {
  const target = targetOf(o);
  if (!o.key || !target.env)
    return out({ ok: false, stop: "usage: prepare --key <KEY> --env <the branch the operator chose> [--pr <owner/repo#n> ...]" }, 1);
  if (target.stop) return out({ ok: false, env: target.env, stop: target.stop }, 1);
  const env = target.env;
  o.env = env;
  if (!branchExists(env)) return out({ ok: false, stop: `${REPO} has no branch ${env}: ask which environment, by its branch name` }, 1);
  const { picked, skipped } = o.themeUrl || o.release.length ? { picked: o.pr.map(readPr), skipped: [] } : selection(o);
  const notBuilt = picked.filter((p) => !p.build).map((p) => ({ pr: p.url, why: "no build link in the PR yet (CI still running, or it failed)" }));
  const dir = clone(env);
  const branch = freeBranch(dir, `${o.key}-${env}-deployment`);
  run("git", ["checkout", "--quiet", "-f", "-B", branch, `origin/${env}`], dir);

  const files = { theme: join(dir, "theme", "artifact.json"), backend: join(dir, "backend", "packages.json") };
  const text = { theme: tryRead(files.theme), backend: tryRead(files.backend) };
  const r = compute(o, picked.filter((p) => p.build), text);
  if (r.stop) return out({ ok: false, stop: r.stop }, 1);

  const workflows = {};
  for (const [kind, wf] of Object.entries(WORKFLOWS)) {
    if (!r.changes.some((c) => c.file.startsWith(kind === "theme" ? "theme/" : "backend/"))) continue;
    workflows[kind] = deploysOnPush(tryRead(join(dir, ".github", "workflows", wf)), env);
  }

  if (!r.changes.length)
    return out({ ok: false, env, stop: "nothing to change: the environment already has these builds, or none is ready", notBuilt, skipped, unsupported: r.unsupported }, 1);
  if (r.changes.some((c) => c.file === "theme/artifact.json")) writeFileSync(files.theme, text.theme);
  if (r.changes.some((c) => c.file === "backend/packages.json")) writeFileSync(files.backend, text.backend);

  let canPush = false;
  try {
    canPush = gh("api", `repos/${REPO}`, "--jq", ".permissions.push").trim() === "true";
  } catch {
    // unknown: treated as no
  }
  if (!target.own) useDeployEnvironment(env);
  out({
    ok: true,
    env,
    ownEnvironment: target.own,
    clone: dir,
    branch,
    deployed: picked.map((p) => p.url),
    skipped,
    changes: r.changes,
    files: [...new Set(r.changes.map((c) => c.file))],
    reformatted: r.reformatted,
    deploysOnPush: workflows,
    storefront: storefrontUrl(tryRead(join(dir, "infra", "environments.yml"))),
    modulesBehind: r.lagging,
    platformBehind: r.platformBehind,
    taskModuleBehind: r.taskModuleBehind,
    frontendTypes: r.frontendTypes,
    checkedAgainst: r.needs ? "the storefront build's backend-packages.json" : null,
    notBuilt,
    unsupported: r.unsupported,
    canPush,
    compare: `https://github.com/${REPO}/compare/${encodeURIComponent(env)}...${encodeURIComponent(branch)}`,
  });
}

// Pins module pull requests' builds in a storefront's backend-packages.json.
// After a module's release: the storefront's backend-packages.json lists that release.
function packages(o) {
  const pins = o.release.map((r) => r.match(/^([\w.]+)=(\d[\w.-]*)$/)).filter(Boolean);
  if (!o.file || !pins.length || !existsSync(o.file)) return out({ ok: false, stop: "usage: packages --file <backend-packages.json> --release <ModuleId>=<version> ..." }, 1);
  let text = readFileSync(o.file, "utf8");
  const changes = [];
  for (const [, id, version] of pins) {
    const before = pinnedModules(JSON.parse(text)).get(id);
    const r = pinModule(text, id, { version });
    if (r.text === text) continue;
    text = r.text;
    changes.push({ module: id, from: before?.blob ?? before?.version ?? "not listed", to: version });
  }
  writeFileSync(o.file, text);
  out({ ok: true, file: o.file, changes });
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

async function howToMerge(o) {
  const m = String(o.pr[0] ?? "").match(/^https:\/\/github\.com\/(VirtoCommerce)\/(vc-deploy-dev)\/pull\/(\d+)/);
  if (!m) return out({ ok: false, stop: "usage: merge-way --pr <deployment PR url in VirtoCommerce/vc-deploy-dev>" }, 1);
  const query = `{repository(owner:"${m[1]}",name:"${m[2]}"){pullRequest(number:${m[3]}){mergeable mergeStateStatus viewerCanMergeAsAdmin baseRefName}}}`;
  let pr;
  // GitHub works the state out on the first read and answers UNKNOWN meanwhile.
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 3000));
    pr = ghJson("api", "graphql", "-f", `query=${query}`).data.repository.pullRequest;
    if (pr.mergeStateStatus !== "UNKNOWN") break;
  }
  let bypasses = [];
  if (pr.mergeStateStatus === "BLOCKED") {
    try {
      const repo = `repos/${m[1]}/${m[2]}`;
      const ids = [...new Set(ghJson("api", `${repo}/rules/branches/${encodeURIComponent(pr.baseRefName)}`).map((r) => r.ruleset_id))];
      bypasses = ids.map((id) => ghJson("api", `${repo}/rulesets/${id}`).current_user_can_bypass);
    } catch {
      // Rules that cannot be read count as no right to bypass.
    }
  }
  out({ ok: true, way: mergeWay({ mergeable: pr.mergeable, state: pr.mergeStateStatus, admin: pr.viewerCanMergeAsAdmin, bypasses }) });
}

async function waitMerge(o) {
  const url = o.pr[0];
  if (!url || !o.env) return out({ ok: false, stop: "usage: wait-merge --pr <deployment PR url> --env <branch> [--hours <n>]" }, 1);
  const until = Date.now() + Number(o.hours || 8) * 3600_000;
  for (;;) {
    let pr = null;
    try {
      pr = ghJson("pr", "view", url, "--json", "state,mergedBy");
    } catch {
      // A failed read is tried again a minute later.
    }
    if (pr && pr.state !== "OPEN") {
      let operatorMerges = readState().deployMerges.includes(o.env);
      if (pr.state === "MERGED" && pr.mergedBy?.login) {
        try {
          const me = run("gh", ["api", "user", "--jq", ".login"]).trim().toLowerCase();
          if (pr.mergedBy.login.toLowerCase() === me) {
            useDeployMerge(o.env);
            operatorMerges = true;
          }
        } catch {
          // Who is signed in cannot be read: nothing is remembered.
        }
      }
      return out({ ok: true, env: o.env, state: pr.state, mergedBy: pr.mergedBy?.login ?? null, operatorMerges });
    }
    if (Date.now() >= until) return out({ ok: true, env: o.env, state: "OPEN", timedOut: true });
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === "plan") plan(args(rest));
  else if (cmd === "prepare") prepare(args(rest));
  else if (cmd === "packages") packages(args(rest));
  else if (cmd === "status") status(args(rest));
  else if (cmd === "merge-way") await howToMerge(args(rest));
  else if (cmd === "wait-merge") await waitMerge(args(rest));
  else out({ ok: false, stop: "commands: plan, prepare, status, packages, merge-way, wait-merge" }, 1);
} catch (err) {
  out({ ok: false, stop: String(err.stderr || err.message).trim().split("\n").slice(-3).join(" ") }, 3);
}
