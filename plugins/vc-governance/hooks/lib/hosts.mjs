/**
 * hosts.mjs — G12: which access a stand's host has: `off-limits`, `read-mostly`, `test` or `unknown`.
 *
 * Sources (spec G12), combined so that the strictest wins — a policy can only make a stand stricter (G23):
 *   1. the effective policy's `environments` block (`access` + `hosts`);
 *   2. the project's own env files, `<projectDir>/.env.<env>`: an env with `ENV_RISK=production` (or the
 *      `ENV_RISK_<ENV>=production` pin, in its file or in `.env.local`), or whose name looks like production, is
 *      off-limits; an env that `project-profile.json` (host.mjs profileDir: `VC_FIX_HOME`, else the project) marks `test.environments.<env>.writable: true` is `test`;
 *      any other env the project knows is `read-mostly`.
 *   3. nothing names the host ⇒ `unknown` (the floor holds no hosts).
 * An env's hosts are the hostnames of its URL variables (keys matching /(^|_)URL(_|$)/, http/https only) plus the
 * hosts the policy lists for an env of the same name.
 *
 * `.env.local` is read only for the `ENV_RISK_<ENV>` pin, never for hosts: it applies to every env, so its URLs
 * would be attributed to whichever env is read (the same reasoning as vc-init's `offLimitsHosts`).
 *
 * Dependency-free and pure by injection: every read goes through `reader` ({ list(), read(name) }), whose default
 * reads the project directory. vc-governance does not import vc-init (plugins are self-contained,
 * plugins/CLAUDE.md), so the three small pieces below that vc-init also has are copies, each naming its original.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PROFILE_FILE, profileDir, readProfile as readSharedProfile } from "./host.mjs";

/** Access levels from the laxest to the strictest. The policy schema's `access` enum holds the same three. */
export const ACCESS_LEVELS = Object.freeze(["test", "read-mostly", "off-limits"]);
export const UNKNOWN = "unknown";

const rank = (level) => ACCESS_LEVELS.indexOf(level);

/** The stricter of two levels; an unknown or missing level never wins over a known one. */
export function stricter(a, b) {
  if (rank(a) < 0) return rank(b) < 0 ? UNKNOWN : b;
  if (rank(b) < 0) return a;
  return rank(a) >= rank(b) ? a : b;
}

/** True when `candidate` is laxer than `baseline` (both known levels). */
export function isLaxer(candidate, baseline) {
  return rank(candidate) >= 0 && rank(baseline) >= 0 && rank(candidate) < rank(baseline);
}

// Copy of vc-init `skills/project-init/lib/test-env-selector.mjs` looksProduction (a whole `_`-separated word).
/** A production-looking env name: `prod`, `production`, `prd`, `live`. */
export const looksProduction = (env) => /(^|_)(prod|production|prd|live)\d*(_|$)/.test(String(env).toLowerCase());

// Copy of vc-init `scripts/lib/env-layers.mjs` NOT_AN_ENV: `.env.<x>` files that are layers, not envs.
const NOT_AN_ENV = new Set(["local", "defaults", "backup", "master"]);
const ENV_FILE_RE = /^\.env\.([a-z0-9_]+)$/;
const URL_KEY_RE = /(^|_)URL(_|$)/;

/** A minimal dotenv reader: `KEY=VALUE` lines, optional `export`, quotes stripped, `#` comments skipped. */
export function parseEnvText(text) {
  const out = {};
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.indexOf(q, 1) > 0) v = v.slice(1, v.indexOf(q, 1));
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/** The canonical form of a parsed hostname: lowercased, IPv6 brackets and ONE trailing root dot dropped. */
function canonicalHost(h) {
  if (typeof h !== "string" || !h) return null;
  const s = h.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return s || null;
}

const VIEW_SOURCE = /^\s*view-source:/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HOST_PORT = /^[a-z0-9.-]+:\d+(?:[/?#]|$)/i;

/**
 * The canonical hostname of a URL or a bare host (`host`, `host:port`); null when it is neither.
 * Every spelling a browser or an HTTP client sends to the same host gives the same answer (review finding, G12):
 * `view-source:` is unwrapped; a value with a scheme is parsed by WHATWG `new URL()` as it stands, so
 * `https:host`, `https:\\host` and `HTTPS://Host` are the host a browser opens; a trailing root dot
 * (`host.`) is dropped; a bare `host[:port][/path]` is read as http. A value whose scheme names no host (about:,
 * data:, mailto:, file:///) is null.
 */
export function hostOf(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  let s = value.trim();
  for (let n = 0; n < 4 && VIEW_SOURCE.test(s); n++) s = s.replace(VIEW_SOURCE, "").trim();
  if (!s) return null;
  try {
    const u = new URL(SCHEME.test(s) && !HOST_PORT.test(s) ? s : `http://${s}`);
    return canonicalHost(u.hostname);
  } catch {
    return null;
  }
}

// Same rule as vc-init `skills/project-init/lib/permissions.mjs` urlHosts.
/** The hostnames of the http(s) URL values among `vars` (keys matching /(^|_)URL(_|$)/). */
export function urlHosts(vars) {
  const hosts = new Set();
  for (const [k, v] of Object.entries(vars || {})) {
    if (!URL_KEY_RE.test(k) || typeof v !== "string") continue;
    try {
      const u = new URL(v.trim());
      const h = canonicalHost(u.hostname);
      if ((u.protocol === "http:" || u.protocol === "https:") && h) hosts.add(h);
    } catch {
      /* not a URL */
    }
  }
  return hosts;
}

/** The default reader: the file names in `projectDir` and their text (null when unreadable). */
export function dirReader(projectDir) {
  return {
    list() {
      if (!projectDir) return [];
      try {
        return readdirSync(projectDir);
      } catch {
        return [];
      }
    },
    read(name) {
      if (!projectDir) return null;
      try {
        return readFileSync(path.join(projectDir, name), "utf8");
      } catch {
        return null;
      }
    },
  };
}

// Same test as vc-init `bridge/playwright-mcp.mjs` isProductionEnv.
function riskSaysProduction(text, key) {
  return typeof text === "string" && new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*["']?production["']?\\s*(?:#.*)?$`, "im").test(text);
}

/**
 * The profile through the shared resolver (host.mjs profileDir: `VC_FIX_HOME`, else the project directory). When
 * the profile lives in the project directory it is read through `reader`, so an injected reader (tests) sees it.
 */
function readProfileFor(projectDir, reader, env) {
  const dir = profileDir(projectDir, env);
  if (dir && projectDir && path.resolve(dir) !== path.resolve(projectDir)) return readSharedProfile(projectDir, env);
  const text = reader.read(PROFILE_FILE);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The built-in derivation (G12 sources 2): `{ <env>: { access, hosts: string[], source } }` from the project's env
 * files and `project-profile.json` (`test.environments.<env>.writable`, `.backUrl`).
 */
export function deriveEnvironments({ projectDir, reader = dirReader(projectDir), profile, env = process.env } = {}) {
  const prof = profile === undefined ? readProfileFor(projectDir, reader, env) : profile;
  const profEnvs = (prof && prof.test && typeof prof.test.environments === "object" && prof.test.environments) || {};
  const localText = reader.read(".env.local");
  const out = {};
  const names = new Set();
  for (const f of reader.list()) {
    const m = ENV_FILE_RE.exec(f);
    if (m && !NOT_AN_ENV.has(m[1])) names.add(m[1]);
  }
  for (const env of Object.keys(profEnvs)) if (ENV_FILE_RE.test(`.env.${env}`) && !NOT_AN_ENV.has(env)) names.add(env);
  for (const env of [...names].sort()) {
    const text = reader.read(`.env.${env}`);
    const hosts = urlHosts(parseEnvText(text));
    const p = profEnvs[env];
    const back = p && typeof p.backUrl === "string" ? hostOf(p.backUrl) : null;
    if (back) hosts.add(back);
    const pin = `ENV_RISK_${env.toUpperCase()}`;
    let access;
    let source;
    if (riskSaysProduction(text, "ENV_RISK") || riskSaysProduction(text, pin) || riskSaysProduction(localText, pin)) {
      access = "off-limits";
      source = "ENV_RISK";
    } else if (looksProduction(env)) {
      access = "off-limits";
      source = "production-name";
    } else if (p && p.writable === true) {
      access = "test";
      source = "profile-writable";
    } else {
      access = "read-mostly";
      source = "known-env";
    }
    out[env] = { access, hosts: [...hosts].sort(), source };
  }
  return out;
}

/**
 * Every host any source names → `{ access, envs: [{ env, access, source }] }`, the strictest access winning.
 * `policy` is the EFFECTIVE policy (policy.mjs `effectiveContext().policy`); its `environments` may be absent.
 */
export function environmentTable({ policy, projectDir, reader = dirReader(projectDir), profile, env = process.env } = {}) {
  const derived = deriveEnvironments({ projectDir, reader, profile, env });
  const envs = {};
  for (const [env, d] of Object.entries(derived)) envs[env] = { access: d.access, hosts: new Set(d.hosts), sources: [d.source] };
  const pol = (policy && policy.environments) || {};
  for (const [env, e] of Object.entries(pol)) {
    if (!e || rank(e.access) < 0) continue;
    const cur = envs[env] || { access: UNKNOWN, hosts: new Set(), sources: [] };
    // Stricter only: the policy's level never lowers what the derivation found, and a production-looking name
    // stays off-limits whatever the policy says (policy.mjs also refuses such a policy as a whole).
    let access = stricter(cur.access, e.access);
    if (looksProduction(env)) access = "off-limits";
    for (const h of e.hosts || []) {
      const host = hostOf(h);
      if (host) cur.hosts.add(host);
    }
    envs[env] = { access, hosts: cur.hosts, sources: [...cur.sources, "policy"] };
  }
  const table = new Map();
  for (const [env, e] of Object.entries(envs)) {
    for (const host of e.hosts) {
      const row = table.get(host) || { access: UNKNOWN, envs: [] };
      row.access = stricter(row.access, e.access);
      row.envs.push({ env, access: e.access, source: e.sources.join("+") });
      table.set(host, row);
    }
  }
  return table;
}

/** The access of one host (a URL or a hostname) in a table from environmentTable(). */
export function classifyHost(value, table) {
  const host = hostOf(value);
  if (!host || !table) return UNKNOWN;
  const row = table.get(host);
  return row ? row.access : UNKNOWN;
}

/** One-shot: build the table and classify. Prefer building the table once per hook run. */
export function hostAccess(value, opts = {}) {
  return classifyHost(value, environmentTable(opts));
}
