#!/usr/bin/env node
// cloud/deploy-mcp.mjs — the second /vc-start:cloud server, vc-start-deploy: environment branches in the
// deploy repository VirtoCommerce/vc-deploy-dev. Node built-ins only.
//
// Started by `vc-secrets run vc-start-deploy`, which puts a read-only GitHub PAT in VC_DEPLOY_READ_TOKEN.
// Writes go through `gh` on the person's own login, or, when gh cannot write, through the vc-secrets task
// vc-start-deploy-write (cloud/deploy-write.mjs), the only process that holds the write token
// (deploy/github.mjs, chooseWriter). A separate server from the portal's
// on purpose: vc-secrets launches nothing whose declared secrets are not all stored, so one shared server
// would lose the portal tools whenever the GitHub token is missing, and the other way round.
//
// Two writes, each behind a single-use code from a plan of THIS process (30 minutes):
//   deploy_new_env_create  creates a NEW environment branch (refused if it exists) — the one direct write,
//                          because a pull request needs a branch to target and a new environment has none;
//   deploy_change_pr       opens a pull request into an EXISTING environment branch. A person merges it; the
//                          merge deploys. Nothing here merges, pushes to an existing branch or deletes a ref.

import { createHash, randomBytes } from "node:crypto";

import { serve, ToolError, httpStatus, platformHealth, frontendRelease } from "./mcp-stdio.mjs";
import { makeReader, chooseWriter, envBranch, assertEnvBranch, mapPool, DEPLOY_REPO } from "./deploy/github.mjs";
import { loadRegistry, findModule, suggest, pickVersion, sourceForVersion, requiredDependencies, FORBIDDEN, compareVersions } from "./deploy/registry.mjs";
import { parseManifest, declaredModules, findDeclared, platformCompatible, addEntryText, removeEntryText, verifyEdit, lineDiff } from "./deploy/manifest.mjs";
import { setEntryVersionText } from "./deploy/platform.mjs";
import { checkModuleSet } from "./deploy/holds.mjs";
import { composeInfra, composePackages, artifactJson, pickRootApp, BRANCH_FILES } from "./deploy/branch.mjs";

const ENV_DOMAIN = "govirto.com";
const FRONTEND_APP = "FE";
const PACKAGES = "backend/packages.json";
const ARTIFACT = "theme/artifact.json";
const INFRA = "infra/environments.yml";
const PLAN_TTL_MS = 30 * 60 * 1000;

const plans = new Map();
let readerClient = null;
const reader = () => (readerClient ||= makeReader());
const lc = (s) => String(s || "").toLowerCase();

function remember(plan) {
  const code = createHash("sha256").update(JSON.stringify(plan)).update(randomBytes(8)).digest("hex").slice(0, 8).toUpperCase();
  const expires = Date.now() + PLAN_TTL_MS;
  plans.set(code, { ...plan, expires });
  return { code, expiresAt: new Date(expires).toISOString() };
}

function spend(confirm, kind) {
  const key = String(confirm || "").toUpperCase();
  const p = plans.get(key);
  if (!p || p.kind !== kind) throw new ToolError(`no ${kind === "new-env" ? "deploy_new_env_plan" : "deploy_change_plan"} with code ${JSON.stringify(confirm)} in this server process (codes live 30 minutes, are used once and do not survive a restart): plan again`);
  plans.delete(key);
  if (Date.now() > p.expires) throw new ToolError("that plan is older than 30 minutes: plan again");
  return p;
}


const infraValue = (text, re) => (String(text || "").match(re) || [])[1] || null;
const infraImageTag = (t) => infraValue(t, /^ {2}platform:\s*\n(?:(?! {2}\S)[^\n]*\n)*? {4}imageTag:\s*(\S+)/m);
const infraTheme = (t) => infraValue(t, new RegExp(`^ +${FRONTEND_APP}:\\s*(\\S+)`, "m"));

function registryVersion(registry, id, version) {
  return (findModule(registry, id)?.Versions || []).find((v) => v.Version === version) || null;
}

function parseModuleArg(s) {
  const [id, version] = String(s).split("@").map((x) => x.trim());
  if (!/^[A-Za-z][\w.]+$/.test(id || "")) throw new ToolError(`${JSON.stringify(s)} is not a module id (VirtoCommerce.Cart, or VirtoCommerce.Cart@3.1005.0)`);
  return { id, version: version || null };
}

// ---------------------------------------------------------------------------------------------------------

const str = (description) => ({ type: "string", description });
const list = (description) => ({ type: "array", items: { type: "string" }, description });

const TOOLS = {
  deploy_env_status: {
    description: "An environment branch in vc-deploy-dev as it is now: head commit, platform version and module count from backend/packages.json, the theme artifact, the infra image tag and theme line (and whether they disagree), the last workflow runs, open pull requests into it, and the platform's /health. Read-only.",
    inputSchema: { type: "object", required: ["env"], properties: { env: str("the environment: demo7 or vcptcore-demo7") }, additionalProperties: false },
    async run({ env }) {
      const branch = envBranch(env);
      const gh = reader();
      const head = await gh.branchHead(branch);
      if (!head) return { branch, exists: false };
      const [pk, art, infra, runs, pulls, health] = await Promise.all([
        gh.fileAt(PACKAGES, head), gh.fileAt(ARTIFACT, head), gh.fileAt(INFRA, head), gh.runs(branch), gh.openPulls(branch), platformHealth(`https://${branch}.${ENV_DOMAIN}`),
      ]);
      const manifest = pk ? parseManifest(pk.text) : null;
      const decl = manifest ? declaredModules(manifest) : [];
      let artifactUrl = null;
      try { artifactUrl = art ? JSON.parse(art.text).URL : null; } catch { artifactUrl = "(unparseable)"; }
      const themeLine = infra ? infraTheme(infra.text) : null;
      return {
        branch, exists: true, head: head.slice(0, 9),
        platformVersion: manifest?.PlatformVersion || null,
        modules: { total: decl.length, githubReleases: decl.filter((d) => d.source === "GithubReleases").length, azureBlob: decl.filter((d) => d.source === "AzureBlob").length },
        theme: { artifact: artifactUrl, infraLine: themeLine, inSync: !themeLine || !artifactUrl || themeLine === artifactUrl },
        infraImageTag: infra ? infraImageTag(infra.text) : null,
        runs, openPullRequests: pulls,
        platform: { url: `https://${branch}.${ENV_DOMAIN}`, health },
      };
    },
  },

  deploy_new_env_plan: {
    description: "Compose a NEW environment's GitOps branch vcptcore-<name> from a base environment's branch, without writing anything: infra/environments.yml renamed with the boot image tag and theme; theme/artifact.json; backend/packages.json with the base's modules (or those of modulesFrom, any branch of the repo, another project's too) bumped to their releases on the image's platform (prerelease-container pins kept, known holds and exclusions applied, dependency minima checked), every changed package URL checked. Take imageTag and frontendZip from portal_plan. Returns a code for deploy_new_env_create.",
    inputSchema: {
      type: "object",
      required: ["name", "base", "imageTag", "frontendZip"],
      properties: {
        name: str("the new environment's name without the project prefix, as in portal_plan"),
        base: str("the environment the new one starts from (an existing vcptcore-* branch): its infra/environments.yml, renamed, and its module set unless modulesFrom is given; ask the user"),
        modulesFrom: str("only when the user wants another stand's module set: any branch of the deploy repo, another project's too (e.g. vcst-<env>), read only — its backend/packages.json replaces the base's before the bump"),
        imageTag: str("the platform image tag the portal booted (portal_plan's platformImage after the colon)"),
        frontendZip: str("the vc-frontend-next release zip (portal_plan's frontend.zip)"),
        keepModules: list("module ids to keep although the new-environment exclusions would drop them (e.g. VirtoCommerce.MFA)"),
        rootAdmin: { type: "string", enum: ["admin-shell", "platform", "default"], description: "which admin opens at \"/\"; default: Admin Shell when declared on 3.1093+" },
      },
      additionalProperties: false,
    },
    async run({ name, base, modulesFrom, imageTag, frontendZip, keepModules = [], rootAdmin }) {
      const branch = envBranch(name);
      const baseBranch = envBranch(base);
      const platform = String(imageTag).split("-")[0];
      if (!/^\d+\.\d+\.\d+$/.test(platform)) throw new ToolError(`image tag ${imageTag} does not start with a platform version`);
      const gh = reader();
      if (await gh.branchHead(branch)) throw new ToolError(`${branch} already exists in ${DEPLOY_REPO}: this is not a new environment (deploy_change_plan changes an existing one)`);
      const baseSha = await gh.branchHead(baseBranch);
      if (!baseSha) throw new ToolError(`${baseBranch} does not exist in ${DEPLOY_REPO}`);
      const baseFiles = {};
      for (const p of BRANCH_FILES) {
        const f = await gh.fileAt(p, baseSha);
        if (!f) throw new ToolError(`${p} is missing on ${baseBranch} @ ${baseSha.slice(0, 7)}`);
        baseFiles[p] = f;
      }
      // The module set may come from another branch: read only, any project's (vcst-*, …), never written to.
      let modules = { text: baseFiles[PACKAGES].text, from: `${baseBranch} @ ${baseSha.slice(0, 9)}` };
      if (modulesFrom) {
        const src = String(modulesFrom).trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(src) || src.includes("..")) throw new ToolError(`modulesFrom ${JSON.stringify(modulesFrom)} is not a branch name`);
        const srcSha = await gh.branchHead(src);
        if (!srcSha) throw new ToolError(`modulesFrom: ${src} does not exist in ${DEPLOY_REPO} (give the exact branch name)`);
        const f = await gh.fileAt(PACKAGES, srcSha);
        if (!f) throw new ToolError(`modulesFrom: ${PACKAGES} is missing on ${src} @ ${srcSha.slice(0, 7)}`);
        modules = { text: f.text, from: `${src} @ ${srcSha.slice(0, 9)}` };
      }
      const registry = await loadRegistry();
      let pk;
      try {
        pk = composePackages({ baseText: modules.text, registry, target: platform, keep: keepModules });
      } catch (e) {
        throw new ToolError(e.message);
      }
      if (pk.problems.length) throw new ToolError(`the bumped module set does not hold together on ${platform}:\n  ${pk.problems.join("\n  ")}`);
      let root, infra;
      try {
        root = pickRootApp({ requested: rootAdmin, declaredIds: declaredModules(parseManifest(pk.text)).map((d) => d.id).filter(Boolean), platform });
        infra = composeInfra({ baseText: baseFiles[INFRA].text, from: baseBranch, to: branch, imageTag, frontendApp: FRONTEND_APP, frontendZip, rootApp: root.rootApp });
      } catch (e) {
        throw new ToolError(e.message);
      }
      const artifact = artifactJson(frontendZip, `${branch}: stock vc-frontend-next (GitHub release), set by /vc-start:cloud`);

      const urls = [{ id: "theme zip", url: frontendZip }];
      for (const b of pk.plan.bumps) urls.push({ id: `${b.id} ${b.to}`, url: registryVersion(registry, b.id, b.to)?.PackageUrl || null });
      const probed = await mapPool(urls.filter((u) => u.url), 6, async (u) => ({ ...u, status: await httpStatus(u.url, { method: "HEAD", redirect: "follow" }) }));
      const bad = probed.filter((u) => typeof u.status === "number" && u.status !== 200);
      if (bad.length) throw new ToolError(`package(s) not downloadable — one 404 rolls the whole deploy back:\n  ${bad.map((b) => `${b.status} ${b.id} ${b.url}`).join("\n  ")}`);
      const unverified = [...probed.filter((u) => typeof u.status !== "number").map((u) => `${u.id}: ${u.status}`), ...urls.filter((u) => !u.url).map((u) => `${u.id}: no package URL in the registry`)];

      const files = [
        { path: INFRA, baseBlob: baseFiles[INFRA].sha, text: infra },
        { path: ARTIFACT, baseBlob: baseFiles[ARTIFACT].sha, text: artifact },
        { path: PACKAGES, baseBlob: baseFiles[PACKAGES].sha, text: pk.text },
      ];
      const message = `${branch}: new env = ${baseBranch} (${baseSha.slice(0, 9)})${modulesFrom ? ` with the modules of ${modules.from}` : ""}, modules on platform ${platform} (${pk.plan.bumps.length} bumped${pk.excluded.length ? `, without ${pk.excluded.map((x) => x.id).join(", ")}` : ""}), image ${imageTag}`;
      const { code, expiresAt } = remember({ kind: "new-env", branch, baseBranch, baseSha, files, message });
      return {
        code, expiresAt, written: false, branch, base: `${baseBranch} @ ${baseSha.slice(0, 9)}`, modulesFrom: modules.from,
        platform: { from: pk.plan.platform?.from || null, to: platform }, imageTag, frontendZip,
        modules: pk.modules, bumped: pk.plan.bumps.map((b) => `${b.id} ${b.from} → ${b.to}`),
        held: pk.held, excluded: pk.excluded, keptAsContainerBuilds: pk.blobKept.map((b) => `${b.id} ${b.at}`), notInRegistry: pk.unchecked,
        rootAdmin: root, packagesConfirmed200: probed.filter((u) => u.status === 200).length, unverified,
        infraDiff: lineDiff(baseFiles[INFRA].text, infra, { context: 0 }),
        next: "Nothing is written yet. Show this to the user. On an explicit yes, and once portal_status says Healthy, call deploy_new_env_create with this code: it creates the branch, and the deploy workflows start.",
      };
    },
  },

  deploy_new_env_create: {
    description: "WRITE: create the new environment branch a deploy_new_env_plan of this session composed, by its code, after the user's yes. Refused if the branch exists, if the environment's /health is not Healthy yet (a branch pushed during the portal's first sync waits ~16 minutes for it to give up), or if neither the gh login nor a stored write token may write to vc-deploy-dev. The infra, theme and platform workflows start on the push.",
    inputSchema: { type: "object", required: ["confirm"], properties: { confirm: str("the code deploy_new_env_plan returned"), allowUnhealthy: { type: "boolean", description: "only when the user explicitly accepts pushing before Healthy" } }, additionalProperties: false },
    async run({ confirm, allowUnhealthy = false }) {
      const p = spend(confirm, "new-env");
      const gh = reader();
      if (await gh.branchHead(p.branch)) throw new ToolError(`${p.branch} exists now: nothing was written`);
      const health = await platformHealth(`https://${p.branch}.${ENV_DOMAIN}`);
      if (!health.healthy && !allowUnhealthy) throw new ToolError(`${p.branch} is not Healthy yet (/health: ${health.code}${health.checks ? `, ${JSON.stringify(health.checks)}` : ""}): nothing was written. Wait for portal_status Healthy and plan again.`);
      for (const f of p.files) {
        const cur = await gh.fileAt(f.path, p.baseSha);
        if (!cur || cur.sha !== f.baseBlob) throw new ToolError(`${f.path} at ${p.baseSha.slice(0, 9)} is not the file the plan was built on: plan again`);
      }
      const { writer, me } = await chooseWriter();
      const out = await writer.newEnvBranch({ branch: p.branch, parent: p.baseSha, files: p.files.map(({ path, text }) => ({ path, text })), message: p.message });
      return {
        created: true, branch: out.branch, commit: out.commit.slice(0, 9), by: me.login, via: me.carrier === "gh" ? "gh" : "the write token (vc-secrets task)",
        next: `The push starts the infra, theme and platform workflows; the platform run builds ${p.branch}'s own image (~3–10 min). Follow with deploy_env_status. Pod logs ("Loaded modules: N, with errors: 0") are in ArgoCD, outside these tools.`,
      };
    },
  },

  deploy_change_plan: {
    description: "Compose a change to an EXISTING environment branch, without writing anything: add modules, set modules to another release, remove modules (GitHub releases from the module registry only), and/or point the storefront theme at a vc-frontend-next release or a zip URL. Checks platform compatibility, dependencies and dependency minima, dependants of a removed module, and every new package URL. Returns the diff and a code for deploy_change_pr.",
    inputSchema: {
      type: "object",
      required: ["env"],
      properties: {
        env: str("the environment: demo7 or vcptcore-demo7"),
        addModules: list("modules to add: Id or Id@version (latest stable release when no version)"),
        setModules: list("declared modules to move to another release: Id@version, or Id for the latest stable"),
        removeModules: list("module ids to remove"),
        frontendVersion: str("a vc-frontend-next release tag for the theme"),
        themeUrl: str("a theme zip URL instead of a release (must answer 200)"),
      },
      additionalProperties: false,
    },
    async run({ env, addModules = [], setModules = [], removeModules = [], frontendVersion, themeUrl }) {
      const branch = envBranch(env);
      if (!addModules.length && !setModules.length && !removeModules.length && !frontendVersion && !themeUrl) throw new ToolError("nothing to change: give modules to add, set or remove, or a theme");
      if (frontendVersion && themeUrl) throw new ToolError("give frontendVersion or themeUrl, not both");
      const gh = reader();
      const head = await gh.branchHead(branch);
      if (!head) throw new ToolError(`${branch} does not exist in ${DEPLOY_REPO} (a new environment gets its branch from deploy_new_env_plan)`);
      const files = [];
      const checks = [];
      const warnings = [];
      const changes = [];

      if (addModules.length || setModules.length || removeModules.length) {
        const before = await gh.fileAt(PACKAGES, head);
        if (!before) throw new ToolError(`${PACKAGES} is missing on ${branch}`);
        const registry = await loadRegistry();
        let text = before.text;
        const touched = new Map();
        const fail = [];
        const startDecl = declaredModules(parseManifest(text));

        for (const raw of removeModules) {
          const { id } = parseModuleArg(raw);
          const d = findDeclared(parseManifest(text), id);
          if (!d) { fail.push(`${id} is not declared on ${branch}`); continue; }
          const dependants = startDecl.filter((o) => lc(o.id) !== lc(id) && !removeModules.some((r) => lc(parseModuleArg(r).id) === lc(o.id)))
            .filter((o) => (registryVersion(registry, o.id, o.version)?.Dependencies || []).some((dep) => !dep.Optional && lc(dep.Id) === lc(id)))
            .map((o) => o.id);
          if (dependants.length) { fail.push(`${d.id} is required by ${dependants.join(", ")}: removing it fails the whole deploy`); continue; }
          const r = removeEntryText(text, d.id);
          if (!r) { fail.push(`could not locate ${d.id}'s entry`); continue; }
          verifyEdit(text, r.text, { op: "remove", source: r.source, id: d.id });
          text = r.text;
          changes.push(`remove ${d.id} ${d.version || ""}`.trim());
        }

        const resolve = (id, version, verb) => {
          if (FORBIDDEN[id] || Object.keys(FORBIDDEN).some((k) => lc(k) === lc(id))) { fail.push(`refusing to ${verb} ${id}: ${FORBIDDEN[id] || "forbidden"}`); return null; }
          const mod = findModule(registry, id);
          if (!mod) { fail.push(`${id} is not in the module registry (GitHub releases only)${suggest(registry, id).length ? `; closest: ${suggest(registry, id).join(", ")}` : ""}. A PR build or a prerelease-container module is /qa-deploy-pr's job.`); return null; }
          const v = pickVersion(mod, version);
          if (!v) { fail.push(version ? `${mod.Id} has no release ${version}` : `${mod.Id} has no stable release`); return null; }
          const src = sourceForVersion(v);
          if (src.source !== "GithubReleases") { fail.push(`${mod.Id} ${v.Version} is not a GitHub release (${src.source || src.why}): not handled here`); return null; }
          return { mod, v, url: src.url };
        };

        for (const raw of setModules) {
          const { id, version } = parseModuleArg(raw);
          const d = findDeclared(parseManifest(text), id);
          if (!d) { fail.push(`${id} is not declared on ${branch}: use addModules`); continue; }
          if (d.source !== "GithubReleases") { fail.push(`${d.id} is pinned as a ${d.source} build (${d.version}); moving it is /qa-deploy-pr's job`); continue; }
          const r = resolve(d.id, version, "set");
          if (!r) continue;
          if (r.v.Version === d.version) { checks.push(`· ${d.id} is already ${d.version}`); continue; }
          text = setEntryVersionText(text, "GithubReleases", d.id, r.v.Version);
          touched.set(lc(d.id), r);
          changes.push(`${d.id} ${d.version} → ${r.v.Version}${compareVersions(r.v.Version, d.version) < 0 ? " (DOWNGRADE)" : ""}`);
        }

        for (const raw of addModules) {
          const { id, version } = parseModuleArg(raw);
          if (findDeclared(parseManifest(text), id)) { fail.push(`${id} is already declared on ${branch}: use setModules to change its version`); continue; }
          const r = resolve(id, version, "add");
          if (!r) continue;
          const after = addEntryText(text, "GithubReleases", { Id: r.mod.Id, Version: r.v.Version });
          verifyEdit(text, after, { op: "add", source: "GithubReleases", entry: { Id: r.mod.Id, Version: r.v.Version } });
          text = after;
          touched.set(lc(r.mod.Id), r);
          changes.push(`add ${r.mod.Id} ${r.v.Version}`);
        }

        const final = parseManifest(text);
        for (const [, r] of touched) {
          const pc = platformCompatible(final, r.v.PlatformVersion);
          if (!pc.unknown && !pc.ok) fail.push(`${r.mod.Id} ${r.v.Version} needs platform ${pc.needs}; ${branch} declares ${pc.has}`);
          const missing = requiredDependencies(r.v).filter((dep) => !findDeclared(final, dep));
          if (missing.length) fail.push(`${r.mod.Id} ${r.v.Version} needs ${missing.join(", ")}, not declared (the deploy does not solve dependencies)`);
        }
        const versions = new Map(declaredModules(final).filter((d) => d.source === "GithubReleases" && d.id).map((d) => [lc(d.id), { id: d.id, version: d.version }]));
        const startProblems = new Set(checkModuleSet({ versions: new Map(startDecl.filter((d) => d.source === "GithubReleases" && d.id).map((d) => [lc(d.id), { id: d.id, version: d.version }])), registry, platform: parseManifest(before.text).PlatformVersion }).problems);
        const { problems: all } = checkModuleSet({ versions, registry, platform: final.PlatformVersion });
        // the platform check above already said it, in more words, for the modules this plan touches
        const problems = all.filter((pr) => ![...touched.values()].some((r) => pr.startsWith(`${r.mod.Id} ${r.v.Version} needs platform`)));
        for (const pr of problems) (startProblems.has(pr) ? warnings : fail).push(startProblems.has(pr) ? `already on ${branch} before this change: ${pr}` : pr);
        const probed = await mapPool([...touched.values()], 6, async (r) => ({ id: `${r.mod.Id} ${r.v.Version}`, url: r.url, status: await httpStatus(r.url, { method: "HEAD", redirect: "follow" }) }));
        for (const u of probed) {
          if (u.status === 200) checks.push(`✓ ${u.id}: package answers 200`);
          else if (typeof u.status === "number") fail.push(`${u.id}: package answers ${u.status} (${u.url}); one 404 rolls the whole deploy back`);
          else warnings.push(`${u.id}: package not verified (${u.status})`);
        }
        if (fail.length) throw new ToolError(`nothing planned:\n  ${fail.join("\n  ")}`);
        if (text !== before.text) files.push({ path: PACKAGES, baseBlob: before.sha, text, diff: lineDiff(before.text, text) });
      }

      if (frontendVersion || themeUrl) {
        const url = themeUrl || (await frontendRelease(frontendVersion)).zip;
        const s = await httpStatus(url, { method: "HEAD", redirect: "follow" });
        if (s !== 200) throw new ToolError(`the theme zip answers ${s}: ${url}`);
        const art = await gh.fileAt(ARTIFACT, head);
        if (!art) throw new ToolError(`${branch} has no ${ARTIFACT}: its theme is not deployed from an artifact, so it is not changed here`);
        let cur;
        try { cur = JSON.parse(art.text); } catch { throw new ToolError(`${ARTIFACT} on ${branch} is not JSON`); }
        if (cur.URL === url) checks.push(`· the theme already is ${url}`);
        else {
          const text = artifactJson(url, `${branch}: ${frontendVersion ? `vc-frontend-next ${frontendVersion}` : "theme zip"}, set by /vc-start:cloud`);
          files.push({ path: ARTIFACT, baseBlob: art.sha, text, diff: lineDiff(art.text, text, { context: 1 }) });
          changes.push(`theme → ${url}`);
          checks.push("✓ theme zip answers 200");
          const infra = await gh.fileAt(INFRA, head);
          const line = infra ? infraTheme(infra.text) : null;
          if (line && line !== url) warnings.push(`${INFRA} still says ${FRONTEND_APP}: ${line}. The next infra/ commit re-applies that line and reverts this theme; keep the two in sync.`);
        }
      }

      if (!files.length) return { branch, planned: false, checks, warnings, note: "nothing to change" };
      const title = `${branch}: ${changes.join("; ")}`.slice(0, 240);
      const { code, expiresAt } = remember({ kind: "change", branch, head, files: files.map(({ path, baseBlob, text }) => ({ path, baseBlob, text })), title, changes, checks, warnings });
      return {
        code, expiresAt, written: false, branch, head: head.slice(0, 9), changes, checks, warnings,
        diffs: Object.fromEntries(files.map((f) => [f.path, f.diff])),
        next: "Nothing is written yet. Show the changes and diffs to the user; on an explicit yes call deploy_change_pr with this code. It opens a pull request; a person merges it, and the merge deploys.",
      };
    },
  },

  deploy_change_pr: {
    description: "WRITE: open a pull request into the environment branch with the change a deploy_change_plan of this session composed, by its code, after the user's yes. One commit on a new vc-start/<branch>-<time> branch; never merges. Refused if the environment branch moved since the plan, or if neither the gh login nor a stored write token may write to vc-deploy-dev.",
    inputSchema: { type: "object", required: ["confirm"], properties: { confirm: str("the code deploy_change_plan returned") }, additionalProperties: false },
    async run({ confirm }) {
      const p = spend(confirm, "change");
      assertEnvBranch(p.branch);
      const gh = reader();
      const head = await gh.branchHead(p.branch);
      if (!head) throw new ToolError(`${p.branch} no longer exists: nothing was written`);
      for (const f of p.files) {
        const cur = await gh.fileAt(f.path, head);
        if (!cur || cur.sha !== f.baseBlob) throw new ToolError(`${f.path} on ${p.branch} changed since the plan: nothing was written, plan again`);
      }
      const body = [
        `Deploy change for \`${p.branch}\`, composed by /vc-start:cloud. Merging this pull request deploys it.`,
        "", "### Changes", ...p.changes.map((c) => `- ${c}`),
        "", "### Checks", ...(p.checks.length ? p.checks.map((c) => `- ${c}`) : ["- none"]),
        ...(p.warnings.length ? ["", "### Warnings", ...p.warnings.map((w) => `- ${w}`)] : []),
      ].join("\n");
      const { writer, me } = await chooseWriter();
      const pr = await writer.changePr({ base: p.branch, parent: p.head, files: p.files.map(({ path, text }) => ({ path, text })), message: p.title, title: p.title, body });
      return { opened: true, pullRequest: pr.url, number: pr.number, branch: pr.branch, into: p.branch, by: me.login, via: me.carrier === "gh" ? "gh" : "the write token (vc-secrets task)", next: "A person with merge rights merges it; the merge deploys. Then follow with deploy_env_status." };
    },
  },
};

export function main() {
  serve({
    name: "vc-start-deploy",
    instructions: "vc-deploy-dev tools of /vc-start:cloud. Two writes, each needing a plan code the user approved in chat: deploy_new_env_create (a new environment branch) and deploy_change_pr (a pull request into an existing one).",
    tools: TOOLS,
  });
}
