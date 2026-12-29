// The three files a new environment's GitOps branch carries, composed from a BASE environment's
// branch. Nothing else in the repo differs between environment branches (checked on
// two environment branches: exactly these three paths), so the branch is the base branch's tree plus
// one commit changing these files.
//
//   infra/environments.yml  the base env's definition, renamed (name, UCP/OAuth hosts, front
//                           route), platform imageTag = the image the portal booted, themes.FE
//   theme/artifact.json     the frontend zip
//   backend/packages.json   the base env's modules on the target platform, bumped to their
//                           current releases — except prerelease-container builds (kept as
//                           pinned) and KNOWN_HOLDS with everything that depends on them —
//                           minus KNOWN_EXCLUSIONS (modules a new stand must not inherit)
//   (and in the infra file)  platform.config VirtoCommerce__PlatformUI__RootApp = admin-shell when
//                           Admin Shell is declared, so the new admin opens at "/"

import { parseManifest, declaredModules, addEntryText, removeEntryText, verifyEdit } from "./manifest.mjs";
import { planUpgrade, applyUpgradeText, verifyUpgradeEdit } from "./platform.mjs";
import { ENV_BRANCH_RE } from "./github.mjs";
import { applyHolds, checkModuleSet, pickExclusions } from "./holds.mjs";
import { compareVersions } from "./registry.mjs";

export const BRANCH_FILES = Object.freeze(["infra/environments.yml", "theme/artifact.json", "backend/packages.json"]);

const lc = (s) => String(s || "").toLowerCase();
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function assertBranchName(branch) {
  if (!ENV_BRANCH_RE.test(branch)) throw new Error(`${branch} is not an environment branch (vcptcore-*) — the deploy workflows ignore anything else`);
  return branch;
}

/** Rename the base environment everywhere it is named, and prove nothing of it is left. */
export function renameEnvironment(text, { from, to }) {
  assertBranchName(from); assertBranchName(to);
  const entries = text.match(/^- name: .*$/gm) || [];
  if (entries.length !== 1 || entries[0].trim() !== `- name: ${from}`) {
    throw new Error(`infra/environments.yml on ${from} must define exactly one environment named ${from} (found: ${entries.join(", ") || "none"})`);
  }
  if (!/^\s+gitops:\s*true\s*$/m.test(text)) throw new Error(`infra/environments.yml on ${from} has no "gitops: true"`);
  const out = text.split(from).join(to);
  const short = from.replace(/^vcptcore-/, "");
  const left = out.match(new RegExp(`\\b${esc(short)}\\b`, "gi"));
  if (left) throw new Error(`after renaming, "${short}" still appears ${left.length}× in infra/environments.yml — something names the base env in another form; edit by hand`);
  return out;
}

/** Set `platform.imageTag` (the first imageTag inside the top-level platform: block). */
export function setPlatformImageTag(text, tag) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^ {2}platform:\s*$/.test(l));
  if (start < 0) throw new Error("infra/environments.yml has no `platform:` block");
  for (let i = start + 1; i < lines.length && !/^ {2}\S/.test(lines[i]) && !/^- /.test(lines[i]); i++) {
    const m = lines[i].match(/^( {4}imageTag:\s*)(\S.*)?$/);
    if (m) { lines[i] = `${m[1].replace(/\s*$/, " ")}${tag}`; return lines.join("\n"); }
  }
  throw new Error("infra/environments.yml has no platform.imageTag line — refusing to invent the structure");
}

/**
 * Set one key in the top-level `platform.config:` block: replace its value where the base already
 * has it, otherwise append it (with an optional comment) after the block's last line. Nothing
 * else moves; a file without the block is refused rather than given an invented structure.
 */
export function setPlatformConfig(text, key, value, comment) {
  const lines = text.split("\n");
  const pStart = lines.findIndex((l) => /^ {2}platform:\s*$/.test(l));
  if (pStart < 0) throw new Error("infra/environments.yml has no `platform:` block");
  let pEnd = lines.length;
  for (let i = pStart + 1; i < lines.length; i++) if (/^ {0,2}\S/.test(lines[i])) { pEnd = i; break; }
  const cStart = lines.findIndex((l, i) => i > pStart && i < pEnd && /^ {4}config:\s*$/.test(l));
  if (cStart < 0) throw new Error("infra/environments.yml has no platform.config block — refusing to invent the structure");
  let cEnd = cStart + 1;
  while (cEnd < pEnd && (/^ {6}/.test(lines[cEnd]) || /^\s*$/.test(lines[cEnd]))) cEnd++;
  while (cEnd - 1 > cStart && /^\s*$/.test(lines[cEnd - 1])) cEnd--; // trailing blank lines stay after the block
  const re = new RegExp(`^ {6}${esc(key)}:(\\s.*)?$`);
  const hits = [];
  for (let i = cStart + 1; i < cEnd; i++) if (re.test(lines[i])) hits.push(i);
  if (hits.length > 1) throw new Error(`platform.config sets ${key} ${hits.length} times — edit by hand`);
  const line = `      ${key}: ${value}`;
  if (hits.length === 1) { lines[hits[0]] = line; return lines.join("\n"); }
  const add = [...(comment ? comment.split("\n").map((c) => `      # ${c}`) : []), line];
  lines.splice(cEnd, 0, ...add);
  return lines.join("\n");
}

// The admin UI app ids the platform can put at the site root, and the module that declares each.
export const ROOT_ADMIN_APPS = Object.freeze({ "admin-shell": "VirtoCommerce.AdminShell", platform: "VirtoCommerce.AdminAngularJs" });
export const ROOT_APP_KEY = "VirtoCommerce__PlatformUI__RootApp";
export const ROOT_APP_MIN_PLATFORM = "3.1093.0";

/** Point exactly one `themes.<app>` line at the frontend zip. */
export function setTheme(text, app, url) {
  const re = new RegExp(`^( +${esc(app)}: ).*$`, "gm");
  const hits = text.match(re) || [];
  if (hits.length !== 1) throw new Error(`infra/environments.yml has ${hits.length} "${app}:" theme lines, expected exactly one`);
  return text.replace(re, `$1${url}`);
}

export function artifactJson(url, comment) {
  return `${JSON.stringify({ _comment: comment, URL: url }, null, 2)}\n`;
}

/** The infra file and the theme artifact, from the base env's infra file. */
export function composeInfra({ baseText, from, to, imageTag, frontendApp, frontendZip, rootApp }) {
  let t = renameEnvironment(baseText, { from, to });
  t = setPlatformImageTag(t, imageTag);
  t = setTheme(t, frontendApp, frontendZip);
  if (rootApp) {
    t = setPlatformConfig(t, ROOT_APP_KEY, rootApp,
      "Admin UI at the site root (vc-start:cloud). Unset, the AngularJS admin (priority 100) owns \"/\" and\n"
      + "Admin Shell sits at /apps/admin-shell/. Needs platform 3.1093+.");
  }
  return t;
}

/**
 * Which admin app the new stand serves at "/". Default: Admin Shell when its module is declared and
 * the platform can choose (3.1093+). `requested`: an app id from ROOT_ADMIN_APPS, or "default" to
 * leave the platform's priority rule in charge. Returns { rootApp | null, why }.
 */
export function pickRootApp({ requested, declaredIds, platform }) {
  const have = new Set(declaredIds.map((x) => String(x).toLowerCase()));
  if (requested === "default") return { rootApp: null, why: `rootAdmin "default": the platform's priority rule decides (AngularJS when both are installed)` };
  if (compareVersions(platform, ROOT_APP_MIN_PLATFORM) < 0) {
    if (requested) throw new Error(`rootAdmin needs platform ≥ ${ROOT_APP_MIN_PLATFORM} (this plan: ${platform}); older platforms ignore the setting`);
    return { rootApp: null, why: `platform ${platform} < ${ROOT_APP_MIN_PLATFORM} cannot choose its root admin` };
  }
  const app = requested || "admin-shell";
  const mod = ROOT_ADMIN_APPS[app];
  if (!mod) throw new Error(`rootAdmin "${app}": expected one of ${Object.keys(ROOT_ADMIN_APPS).join(", ")} or default`);
  if (!have.has(mod.toLowerCase())) {
    if (requested) throw new Error(`rootAdmin "${app}": ${mod} is not in the module set, so the platform would ignore it`);
    return { rootApp: null, why: `${mod} is not in the module set` };
  }
  return { rootApp: app, why: requested ? `rootAdmin "${app}"` : `${mod} is declared — the new admin, not the AngularJS one, opens at "/"` };
}

/** Drop KNOWN_EXCLUSIONS from the base manifest, one verified removal at a time. */
export function dropExclusions({ baseText, registry, keep = [], exclusions }) {
  const { drop, blocked } = pickExclusions({ declared: declaredModules(parseManifest(baseText)), registry, keep, ...(exclusions ? { exclusions } : {}) });
  if (blocked.length) {
    throw new Error(`cannot leave out ${blocked.map((b) => `${b.id} (required by ${b.by.join(", ")})`).join("; ")} — `
      + `keep it with keepModules: ${blocked.map((b) => b.id).join(",")} and deal with its login gate, or drop its dependants from the base`);
  }
  let text = baseText;
  const excluded = [];
  for (const d of drop) {
    const r = removeEntryText(text, d.id);
    if (!r) throw new Error(`could not locate ${d.id}'s entry in packages.json although it parses as declared — refusing`);
    verifyEdit(text, r.text, { op: "remove", source: r.source, id: d.id });
    text = r.text;
    excluded.push({ id: d.id, source: r.source, why: d.why });
  }
  return { text, excluded };
}

/** The module manifest: drop exclusions, bump on `target`, keep container builds, apply holds, verify. */
export function composePackages({ baseText: originalText, registry, target, keep = [], exclusions }) {
  const { text: baseText, excluded } = dropExclusions({ baseText: originalText, registry, keep, exclusions });
  const manifest = parseManifest(baseText);
  const plan0 = planUpgrade({ manifest, registry, target });
  // planUpgrade offers every declared module its current GitHub release — including entries
  // pinned as prerelease-container builds (BlobName only), which applyUpgradeText cannot edit
  // ("has no Version field") and which are often NEWER than that release (StateMachine
  // 3.1003.0-alpha.145 vs release 3.1002.0). Those stay exactly as the base env runs them.
  const blobKept = plan0.bumps.filter((b) => b.source !== "GithubReleases").map((b) => ({ id: b.id, at: b.from, release: b.to }));
  const ghOnly = { ...plan0, bumps: plan0.bumps.filter((b) => b.source === "GithubReleases") };

  const decl = declaredModules(manifest);
  const base = new Map(decl.filter((d) => d.source === "GithubReleases" && d.id).map((d) => [lc(d.id), { id: d.id, version: d.version }]));
  const declared = new Set(decl.map((d) => lc(d.id)).filter(Boolean));
  const { plan, held } = applyHolds({ plan: ghOnly, base, declared, registry });

  const after = applyUpgradeText(baseText, plan, { addEntryText });
  const verified = verifyUpgradeEdit(baseText, after, plan);

  const finalVersions = new Map(declaredModules(parseManifest(after)).filter((d) => d.source === "GithubReleases" && d.id).map((d) => [lc(d.id), { id: d.id, version: d.version }]));
  const { problems, unchecked } = checkModuleSet({ versions: finalVersions, registry, platform: target });
  return { text: after, plan, held, blobKept, excluded, unknown: plan0.unknown, verified, problems, unchecked, modules: decl.length };
}
