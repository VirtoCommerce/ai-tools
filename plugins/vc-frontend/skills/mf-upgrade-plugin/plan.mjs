#!/usr/bin/env node
/**
 * Where each module's storefront plugin is, and where it would go: the plan behind
 * mf-upgrade-plugin's batch mode. Reads only; writes nothing.
 *
 *   node plan.mjs --frontend <vc-frontend checkout> [--facade <version>]
 *                 [--discover] [--repo <owner/name>[@branch]]... [--web <path to *.Web>]... [--json]
 *
 * --discover  every VirtoCommerce repo whose default branch pins the facade tarball (GitHub code search)
 * --repo      a repo to add by hand, read at its default branch or the one after "@"
 * --web       a local module checkout, read from disk
 * --facade    `latest` (the newest stable core-v release not newer than the checkout's) or a version
 *
 * Targets: the checkout's own @module-federation/vite when the plugin's is a minor or major version behind it
 * (check:plugin-module fails that; a patch behind is shown as available); a plugin on a newer one is "ahead". The facade only when needed: by default a
 * plugin stays on its pin while that pin is on the same line as the newest stable facade (0.x: same minor,
 * else same major) — a newer patch there only adds exports — and moves to the newest stable one when it is
 * on an older line, which a storefront on the new line skips. Needs `gh`. Exit 0 = plan printed, 2 = it
 * could not be made.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const FACADE = "@vc-frontend/core";
const BUNDLER = "@module-federation/vite";
const STOREFRONT_APP = "StorefrontApp";

function die(message) {
  console.error(message);
  process.exit(2);
}

function parseArgs(argv) {
  const options = { repo: [], web: [], discover: false, json: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const value = () => argv[++index] ?? die(`${arg} needs a value`);
    if (arg === "--frontend") options.frontend = value();
    else if (arg === "--facade") options.facade = value();
    else if (arg === "--repo") options.repo.push(value());
    else if (arg === "--web") options.web.push(value());
    else if (arg === "--discover") options.discover = true;
    else if (arg === "--json") options.json = true;
    else die(`unknown argument: ${arg}`);
  }
  if (!options.frontend) die("--frontend <vc-frontend checkout> is required");
  if (!options.discover && !options.repo.length && !options.web.length) die("name modules: --discover, --repo or --web");
  return options;
}

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** x.y.z only: a pre-release is never a target. */
function parseStable(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  return match ? match.slice(1).map(Number) : undefined;
}

function compare(a, b) {
  const [x, y] = [parseStable(a), parseStable(b)];
  if (!x || !y) return undefined;
  for (let index = 0; index < 3; index++) if (x[index] !== y[index]) return x[index] - y[index];
  return 0;
}

/** The facade line: a breaking step crosses it (0.x: the minor, else the major). */
function lineOf(version) {
  const [major, minor] = parseStable(version);
  return major === 0 ? `0.${minor}` : `${major}`;
}

/** Where a plugin's facade goes: the asked version, else its own pin unless that is on an older line. */
function facadeTarget(current, targets) {
  if (targets.facade) return targets.facade;
  if (compare(current, targets.latestFacade) >= 0) return current;
  return lineOf(current) === lineOf(targets.latestFacade) ? current : targets.latestFacade;
}

/** Where a plugin's bundler goes: the storefront's when a minor or major version behind it, else it stays. */
function bundlerTarget(current, host) {
  const [a, b] = [parseStable(current), parseStable(host)];
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? host : current;
}

/** The lowest version a range admits, for the plain forms package.json uses here: 1.2.3, ^1.2.3, ~1.2.3. */
const floorOf = (range) => /^[\^~]?(\d+\.\d+\.\d+)$/.exec(range ?? "")?.[1];

function readTargets(options) {
  const frontend = resolve(options.frontend);
  const read = (path) => JSON.parse(readFileSync(join(frontend, path), "utf8"));
  const checkoutFacade = read("client-app/core-api/package.json").version;
  const hostPkg = read("package.json");
  const bundler = hostPkg.devDependencies?.[BUNDLER] ?? hostPkg.dependencies?.[BUNDLER];
  if (!floorOf(bundler)) die(`${frontend}/package.json: ${BUNDLER} "${bundler}" is not a plain version`);

  // A pre-release checkout (0.2.19-alpha.1) is above every 0.2.18 and below 0.2.19, which is not released yet.
  const ceiling = /^(\d+\.\d+\.\d+)/.exec(checkoutFacade ?? "")?.[1];
  if (!ceiling) die(`${frontend}/client-app/core-api/package.json: version "${checkoutFacade}" is not semver`);
  const belowCeiling = (version) => compare(version, ceiling) < (ceiling === checkoutFacade ? 1 : 0);
  const list = gh(["release", "list", "-R", "VirtoCommerce/vc-frontend", "--limit", "1000", "--json", "tagName,isDraft,isPrerelease"]);
  const released = JSON.parse(list)
    .filter((release) => !release.isDraft && !release.isPrerelease)
    .map(({ tagName }) => /^core-v(.+)$/.exec(tagName)?.[1])
    .filter((version) => parseStable(version) && belowCeiling(version))
    .sort(compare);
  const latestFacade = released.at(-1);
  if (!latestFacade) die(`no stable core-v release at or below the checkout's facade ${checkoutFacade}`);

  const asked = options.facade === "latest" ? latestFacade : options.facade;
  if (asked && !parseStable(asked)) die(`--facade ${asked}: "latest" or a stable x.y.z is required`);
  return { facade: asked ?? null, latestFacade, bundler, checkoutFacade };
}

/**
 * Code search lags behind a recent push: it can count a file it does not return yet. `missed` says how many,
 * so the table never presents a partial list as complete.
 */
function discover() {
  const query = 'org:VirtoCommerce "vc-frontend-core" filename:package.json';
  const items = [];
  let total = 0;
  for (let page = 1; ; page++) {
    const out = gh(["api", "-X", "GET", "search/code", "-f", `q=${query}`, "-f", "per_page=100", "-f", `page=${page}`]);
    const result = JSON.parse(out);
    total = result.total_count;
    items.push(...result.items);
    if (result.items.length < 100) break;
  }
  const found = items
    .filter(({ path }) => path.endsWith(`/${STOREFRONT_APP}/package.json`))
    .map(({ repository, path }) => ({ repo: repository.full_name, webPath: path.slice(0, -`/${STOREFRONT_APP}/package.json`.length) }));
  return { found, missed: Math.max(0, total - items.length) };
}

/** The file's text, undefined when it does not exist; any other failure (auth, rate limit, network) throws. */
function readRemote(repo, branch, path) {
  try {
    return gh(["api", `repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, "-H", "Accept: application/vnd.github.raw"]);
  } catch (error) {
    if (/HTTP 404/.test(String(error.stderr))) return undefined;
    throw new Error(`${repo}: ${String(error.stderr || error.message).trim().split("\n")[0]}`);
  }
}

/** The *.Web folder that holds StorefrontApp/, found through the repo tree when it was not given. */
function findRemoteWeb(repo, branch) {
  const tree = gh(["api", `repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, "-q", ".tree[].path"]);
  return tree
    .split("\n")
    .find((path) => path.endsWith(`/${STOREFRONT_APP}/package.json`))
    ?.slice(0, -`/${STOREFRONT_APP}/package.json`.length);
}

function findLocalWeb(path) {
  const dir = resolve(path);
  if (existsSync(join(dir, STOREFRONT_APP, "package.json"))) return dir;
  const src = join(dir, "src");
  const web = existsSync(src) && readdirSync(src).find((name) => existsSync(join(src, name, STOREFRONT_APP, "package.json")));
  return web ? join(src, web) : undefined;
}

function describe(source, pkgText, viteText, targets) {
  let pkg;
  try {
    pkg = JSON.parse(pkgText);
  } catch {
    return { ...source, status: "unreadable", reason: `${STOREFRONT_APP}/package.json is missing or not JSON` };
  }
  const pin = pkg.dependencies?.[FACADE];
  const facade = typeof pin === "string" ? /\/core-v([^/]+)\//.exec(pin)?.[1] : undefined;
  const bundlerRange = pkg.devDependencies?.[BUNDLER] ?? pkg.dependencies?.[BUNDLER];
  const bundler = floorOf(bundlerRange);
  const requiredHostVersion = /requiredHostVersion:\s*["']([^"']+)["']/.exec(viteText ?? "")?.[1];
  let reason;
  if (!facade) reason = `${FACADE} is "${pin ?? "missing"}", not a released tarball`;
  else if (!parseStable(facade)) reason = `${FACADE} pins ${facade}, not a stable release`;
  else if (!bundler) reason = `${BUNDLER} "${bundlerRange ?? "missing"}" is not a plain version`;
  else if (viteText === undefined) reason = `${STOREFRONT_APP}/vite.config.ts is missing`;
  const facadeTo = reason ? undefined : facadeTarget(facade, targets);
  const facadeStep = facadeTo ? compare(facadeTo, facade) : 0;
  const hostBundler = floorOf(targets.bundler);
  const bundlerTo = reason ? undefined : bundlerTarget(bundler, hostBundler);
  const bundlerStep = reason ? 0 : compare(bundlerTo, bundler);

  let status = "current";
  if (reason) status = "unreadable";
  // Never offered: the upgrade would lower the facade (past the asked version, or by default past the newest stable).
  else if (facadeStep < 0 || (!targets.facade && compare(facade, targets.latestFacade) > 0)) {
    status = "ahead";
    reason = `pins facade ${facade}, newer than the target`;
  } else if (facadeStep > 0 || bundlerStep > 0) status = "behind";
  // A newer bundler is never lowered (bundlerTarget keeps it), so it blocks nothing; it only marks a row with no move.
  else if (compare(bundler, hostBundler) > 0) {
    status = "ahead";
    reason = `bundler ${bundler} is newer than the storefront's`;
  }
  const breaking = facadeStep > 0 && lineOf(facade) !== lineOf(facadeTo);
  return {
    ...source,
    status,
    ...(reason ? { reason } : {}),
    facade: { current: facade ?? pin ?? null, target: facadeTo ?? null, latest: targets.latestFacade, breaking: Boolean(breaking) },
    requiredHostVersion: requiredHostVersion ?? null,
    bundler: {
      current: bundlerRange ?? null,
      target: bundlerTo === hostBundler ? targets.bundler : (bundlerRange ?? null),
      latest: targets.bundler,
    },
  };
}

function planRemote(repo, branch, webPath, targets) {
  branch ??= gh(["api", `repos/${repo}`, "-q", ".default_branch"]).trim();
  webPath ??= findRemoteWeb(repo, branch);
  const source = { repo, branch, webPath: webPath ?? null };
  if (!webPath) return { ...source, status: "unreadable", reason: `no ${STOREFRONT_APP}/package.json on ${branch}` };
  const app = `${webPath}/${STOREFRONT_APP}`;
  return describe(source, readRemote(repo, branch, `${app}/package.json`), readRemote(repo, branch, `${app}/vite.config.ts`), targets);
}

function planLocal(path, targets) {
  const web = findLocalWeb(path);
  if (!web) return { local: resolve(path), status: "unreadable", reason: `no ${STOREFRONT_APP}/package.json under it` };
  const git = (args) => {
    try {
      return execFileSync("git", ["-C", web, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return undefined;
    }
  };
  const remote = git(["remote", "get-url", "origin"]);
  const repo = remote ? /github\.com[:/](.+?)(?:\.git)?$/.exec(remote)?.[1] : undefined;
  const read = (name) => (existsSync(join(web, STOREFRONT_APP, name)) ? readFileSync(join(web, STOREFRONT_APP, name), "utf8") : undefined);
  return describe({ local: web, repo: repo ?? null, branch: git(["branch", "--show-current"]) ?? null }, read("package.json"), read("vite.config.ts"), targets);
}

function printTable(targets, modules) {
  const name = (module) => (module.repo ?? module.local).replace(/^VirtoCommerce\//, "");
  const arrow = (current, target) => (current === target ? `${current ?? "?"}` : `${current ?? "?"} → ${target}`);
  // An "ahead" or unreadable row moves nothing, so it shows where it is, not a target.
  const moves = (module) => module.status === "behind" || module.status === "current";
  const mark = { behind: "⬆", current: "✓", ahead: "⚠", unreadable: "✗" };
  const rows = modules.map((module) => [
    `${mark[module.status]} ${name(module)}`,
    module.facade?.target
      ? arrow(module.facade.current, module.facade.target) +
        (module.facade.breaking ? " (breaking)" : "") +
        (module.facade.target === module.facade.current && compare(module.facade.latest, module.facade.current) > 0
          ? ` (${module.facade.latest} available)`
          : "")
      : "",
    module.bundler
      ? moves(module)
        ? arrow(floorOf(module.bundler.current) ?? module.bundler.current, floorOf(module.bundler.target)) +
          (module.bundler.target === module.bundler.current &&
          compare(floorOf(module.bundler.latest), floorOf(module.bundler.current)) > 0
            ? ` (${floorOf(module.bundler.latest)} available)`
            : "")
        : `${module.bundler.current ?? ""}`
      : "",
    module.reason ?? module.status,
  ]);
  const header = ["Module", "Facade", "Bundler", "Status"];
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column].length)));
  const line = (row) => row.map((cell, column) => cell.padEnd(widths[column])).join("   ").trimEnd();
  const facade = targets.facade
    ? `facade ${targets.facade}`
    : `facade only to a new line (newest stable ${targets.latestFacade}, checkout ${targets.checkoutFacade})`;
  console.log(`Targets: bundler ${targets.bundler} when a minor or major version behind; ${facade}\n`);
  console.log(line(header));
  for (const row of rows) console.log(line(row));
  if (targets.searchMissed) {
    console.log(
      `\n! GitHub code search counted ${targets.searchMissed} more match(es) than it returned: its index lags behind a recent push. Add a module you know with --repo.`,
    );
  }
}

const options = parseArgs(process.argv.slice(2));
let targets;
try {
  targets = readTargets(options);
} catch (error) {
  die(`could not read the targets: ${error.message.split("\n")[0]}`);
}

// One row per module: a local clone, then each named repo@branch, then a discovered repo not already listed.
const seen = new Set();
const modules = [];
const add = (key, label, make) => {
  if (seen.has(key)) return;
  seen.add(key);
  try {
    const module = make();
    if (module.repo) seen.add(module.repo);
    modules.push(module);
  } catch (error) {
    modules.push({ repo: label, status: "unreadable", reason: error.message.split("\n")[0] });
  }
};
for (const path of options.web) add(resolve(path), resolve(path), () => planLocal(path, targets));
for (const spec of options.repo) {
  const [repo, branch] = spec.split("@");
  add(spec, repo, () => planRemote(repo, branch, undefined, targets));
}
if (options.discover) {
  let discovered;
  try {
    discovered = discover();
  } catch (error) {
    die(`GitHub code search failed: ${error.message.split("\n")[0]}`);
  }
  targets.searchMissed = discovered.missed;
  for (const { repo, webPath } of discovered.found) add(repo, repo, () => planRemote(repo, undefined, webPath, targets));
}

if (options.json) console.log(JSON.stringify({ targets, modules }, null, 2));
else printTable(targets, modules);
