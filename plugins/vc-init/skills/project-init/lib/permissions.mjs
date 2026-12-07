/**
 * lib/permissions.mjs — the harness layer of the no-auto-merge guard and the off-limits stands (VCST-7135).
 *
 * `permissions.deny` in the project's `.claude/settings.local.json` is checked by Claude Code itself: no allow and
 * no hook overrides a deny rule, so it still holds when no hook runs at all. gen-mcp merges this plugin's
 * `templates/permissions.json` into it, plus `WebFetch(domain:<host>)` for every host of an env this plugin flags
 * as production. The merge is ADD-ONLY: it appends the exact strings that are missing, keeps the existing array and
 * its order, and never removes a rule — not even a WebFetch deny whose env is no longer production, because it
 * cannot tell its own entries from the person's or vc-governance's (a stale deny errs on the safe side; the person
 * removes it by hand). Pure functions plus two reads.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dedicatedEnvs, knownEnvs, readEnvFile } from "../../../scripts/lib/env-layers.mjs";
import { isProductionEnv } from "../../../bridge/playwright-mcp.mjs";
import { looksProduction } from "./test-env-selector.mjs";

/** The static deny rules this plugin ships. Throws on a missing or malformed template — a packaging bug. */
export function templateDenyRules(pluginDir) {
  const t = JSON.parse(readFileSync(join(pluginDir, "templates", "permissions.json"), "utf8"));
  if (!Array.isArray(t.deny) || t.deny.some((r) => typeof r !== "string" || !r)) throw new Error("templates/permissions.json: deny must be a list of rule strings");
  return t.deny;
}

/** The stand URL variables: the storefront, the platform (also pinned per env as BACK_URL_<ENV>) and Storybook. */
const STAND_URL_KEY = /^(FRONT_URL|BACK_URL(_[A-Z0-9_]+)?|STORYBOOK(_DEV)?_URL)$/;

/** The hostname of each http(s) stand URL an env declares (STAND_URL_KEY) — not a tracker's, a docs or an API URL. */
export function urlHosts(vars) {
  const hosts = new Set();
  for (const [k, v] of Object.entries(vars || {})) {
    if (!STAND_URL_KEY.test(k) || typeof v !== "string") continue;
    try {
      const u = new URL(v.trim());
      if (u.protocol === "http:" || u.protocol === "https:") hosts.add(u.hostname.toLowerCase());
    } catch {
      /* not a URL */
    }
  }
  return hosts;
}

/**
 * Every env the project defines and the files that define it: the root's `.env.<env>` and each QA_ENV_PATH folder's
 * (dedicatedEnvs; a legacy `.env.playwright.<env>` secrets file is skipped). Map env → files.
 */
export function envFiles(root, { ambient = process.env } = {}) {
  const out = new Map();
  for (const env of knownEnvs(root)) out.set(env, [join(root, `.env.${env}`)]);
  for (const d of dedicatedEnvs({ root, ambient })) {
    if (d.secrets) continue;
    out.set(d.env, [...(out.get(d.env) || []), d.file]);
  }
  return out;
}

/**
 * `{ hosts, shared }`: every stand host of an env this plugin flags as production (ENV_RISK=production in one of its
 * files or pinned in .env.local, or a name looksProduction() flags), read from the env's own files only — plain
 * dotenv reads, no credential store; `.env.local` applies to every env, so reading its URLs would attribute a test
 * URL to the production env. `shared`: such a host that a non-production env names too (it is still denied — the
 * stricter outcome — and the caller warns). Sorted, deduplicated.
 */
export function offLimitsHosts(root, { files = envFiles(root), read = readEnvFile, isProd } = {}) {
  const prod = new Map();
  const other = new Map();
  for (const [env, list] of files) {
    const vars = Object.assign({}, ...list.map((f) => read(f) ?? {}));
    const production = isProd ? isProd(env, vars) : isProductionEnv(root, env) || looksProduction(env) || /^\s*production\s*$/i.test(vars.ENV_RISK || "");
    const into = production ? prod : other;
    for (const h of urlHosts(vars)) into.set(h, [...(into.get(h) || []), env]);
  }
  const hosts = [...prod.keys()].sort();
  const shared = hosts.filter((h) => other.has(h)).map((h) => ({ host: h, production: prod.get(h), other: other.get(h) }));
  return { hosts, shared };
}

/**
 * Merge `rules` into `settings.permissions.deny`, add-only. Returns `{ settings, added }`; `settings` is a new object
 * (the input is not mutated). A `permissions.deny` that is not an array is an error: rewriting it could drop a rule.
 */
export function mergeDenyRules(settings, rules) {
  const out = { ...(settings || {}) };
  const permissions = { ...(out.permissions || {}) };
  if (permissions.deny !== undefined && !Array.isArray(permissions.deny)) {
    throw new Error("permissions.deny in settings.local.json is not a list — fix it by hand; it was not touched");
  }
  const deny = [...(permissions.deny || [])];
  const added = [];
  for (const r of rules) {
    if (!deny.includes(r)) {
      deny.push(r);
      added.push(r);
    }
  }
  permissions.deny = deny;
  out.permissions = permissions;
  return { settings: out, added };
}

/** The full list gen-mcp merges: the template, then one WebFetch deny per off-limits host. */
export function projectDenyRules(pluginDir, root, opts = {}) {
  const { hosts, shared } = offLimitsHosts(root, opts);
  return { rules: [...templateDenyRules(pluginDir), ...hosts.map((h) => `WebFetch(domain:${h})`)], shared };
}
