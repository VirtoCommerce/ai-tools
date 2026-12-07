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
import { knownEnvs, ownEnv } from "../../../scripts/lib/env-layers.mjs";
import { isProductionEnv } from "../../../bridge/playwright-mcp.mjs";
import { looksProduction } from "./test-env-selector.mjs";

/** The static deny rules this plugin ships. Throws on a missing or malformed template — a packaging bug. */
export function templateDenyRules(pluginDir) {
  const t = JSON.parse(readFileSync(join(pluginDir, "templates", "permissions.json"), "utf8"));
  if (!Array.isArray(t.deny) || t.deny.some((r) => typeof r !== "string" || !r)) throw new Error("templates/permissions.json: deny must be a list of rule strings");
  return t.deny;
}

/** The hostname of each http(s) URL value an env declares (FRONT_URL, BACK_URL, BACK_URL_<ENV>, …). */
export function urlHosts(vars) {
  const hosts = new Set();
  for (const [k, v] of Object.entries(vars || {})) {
    if (!/(^|_)URL(_|$)/.test(k) || typeof v !== "string") continue;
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
 * `{ hosts, shared }`: every host of an env this plugin flags as production (ENV_RISK=production, or a name
 * looksProduction() flags), read from the env's own files only — `.env.local` applies to every env, so reading it
 * would attribute a test URL to the production env. `shared`: such a host that a non-production env names too
 * (it is still denied — the stricter outcome — and the caller warns). Sorted, deduplicated.
 */
export function offLimitsHosts(root, { envs = knownEnvs(root), own = (env) => ownEnv(env, { root }).vars, isProd = (env) => isProductionEnv(root, env) || looksProduction(env) } = {}) {
  const prod = new Map();
  const other = new Map();
  for (const env of envs) {
    const into = isProd(env) ? prod : other;
    for (const h of urlHosts(own(env))) into.set(h, [...(into.get(h) || []), env]);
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
