/**
 * policy.mjs — which policy is in force for a call: the built-in floor, or a fetched client policy that tightens it.
 *
 * Spec G22 (pointer, cache, which policy applies) and G23 (the policy only tightens). No network here: the fetch is
 * scripts/fetch-policy.mjs, launched through vc-secrets by fetch-launch.mjs at SessionStart; this module only reads
 * the cache the fetch left.
 *
 * - The floor is `catalogue/floor.json` (protectedBranches, releaseLines, agentBranchPrefixes, the local and tracked
 *   path shapes) — read, never copied.
 * - A pointer is `.claude/vc-governance.json` in a checkout: `{ "policy": { "url", "ref", "path" } }`. The walk goes up
 *   from the directory a call acts in to the FIRST pointer; failing that, the session's project directory; failing
 *   that, the floor. The user's home is never a checkout, so `~/.claude/vc-governance.json` is not a pointer.
 * - The cache is `<govHome>/policies/<sha256 of url, ref, path>/{policy.json, meta.json}`; each file is written to a
 *   temporary file and renamed. The key is the pointer, so client A's cache never applies in client B's checkout, and
 *   a checkout without a pointer runs under the floor whatever caches exist.
 * - A policy is NEVER read from the working copy: a `policy.json` in the checkout changes nothing.
 *
 * `govHome` is `$VC_GOVERNANCE_HOME`, else `~/.vc-governance` (tests set both HOME and VC_GOVERNANCE_HOME).
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { POLICY_CACHE_STALE_DAYS } from "./budgets.mjs";
import { ACCESS_LEVELS, hostOf, isLaxer, looksProduction } from "./hosts.mjs";

/** The plugin root (this file is hooks/lib/policy.mjs). */
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The pointer's place in a checkout, relative to the checkout directory. */
export const POINTER_REL = path.join(".claude", "vc-governance.json");
/** Default file in the policy repository when the pointer names none (the template's file). */
export const DEFAULT_POLICY_PATH = "policy.json";

const DAY_MS = 24 * 60 * 60 * 1000;
const SCHEMA_RE = /^([a-z][a-z0-9-]*)\/([0-9]+)$/;

const memo = new Map();
function readJsonOnce(file) {
  if (!memo.has(file)) memo.set(file, JSON.parse(readFileSync(file, "utf8")));
  return memo.get(file);
}

/** The policy JSON Schema shipped with the plugin. Known field names and allowed values are read from it. */
export function loadSchema(root = PLUGIN_ROOT) {
  return readJsonOnce(path.join(root, "schema", "policy.schema.json"));
}

/** `{ name, major }` this build understands, from the schema's title (`virto-agent-governance/1`). */
export function knownSchema(schema = loadSchema()) {
  const m = SCHEMA_RE.exec(schema.title || "");
  if (!m) throw new Error("schema/policy.schema.json: title is not <name>/<major>");
  return { name: m[1], major: Number(m[2]), id: schema.title };
}

/** The built-in floor, from catalogue/floor.json. Throws on a missing or malformed file — a packaging bug. */
export function floor(root = PLUGIN_ROOT) {
  const f = readJsonOnce(path.join(root, "catalogue", "floor.json"));
  for (const k of ["protectedBranches", "releaseLines", "agentBranchPrefixes"]) {
    if (!Array.isArray(f[k]) || !f[k].every((x) => typeof x === "string" && x)) throw new Error(`catalogue/floor.json: ${k} must be a list of strings`);
  }
  return f;
}

/** The rule catalogue rows (catalogue/rules.json, an array or `{ rules: [...] }`); null when it cannot be read. */
export function loadRules(root = PLUGIN_ROOT) {
  try {
    const r = readJsonOnce(path.join(root, "catalogue", "rules.json"));
    return Array.isArray(r) ? r : Array.isArray(r?.rules) ? r.rules : null;
  } catch {
    return null;
  }
}

/** This build's version, from .claude-plugin/plugin.json; null when unreadable. */
export function pluginVersion(root = PLUGIN_ROOT) {
  try {
    return readJsonOnce(path.join(root, ".claude-plugin", "plugin.json")).version || null;
  } catch {
    return null;
  }
}

/** `$VC_GOVERNANCE_HOME`, else `<HOME>/.vc-governance`. */
export function governanceHome(env = process.env) {
  return env.VC_GOVERNANCE_HOME || path.join(env.HOME || env.USERPROFILE || os.homedir(), ".vc-governance");
}

// ---------------------------------------------------------------------------------------------------------------
// Pointer

/** Validate a pointer file's JSON → `{ url, ref, path }`. Throws with a short reason. `ref` null = default branch. */
export function parsePointer(json) {
  const p = json && typeof json === "object" ? json.policy : null;
  if (!p || typeof p !== "object") throw new Error('no "policy" object');
  if (typeof p.url !== "string" || !/^https:\/\/[^\s/]+\/\S+$/.test(p.url.trim())) throw new Error('"policy.url" must be an https URL');
  if (p.ref !== undefined && p.ref !== null && (typeof p.ref !== "string" || !p.ref.trim())) throw new Error('"policy.ref" must be a non-empty string');
  if (p.path !== undefined && (typeof p.path !== "string" || !p.path.trim())) throw new Error('"policy.path" must be a non-empty string');
  const rel = (p.path ?? DEFAULT_POLICY_PATH).trim().replace(/^\/+/, "");
  if (rel.split("/").includes("..")) throw new Error('"policy.path" must not contain ".."');
  return { url: p.url.trim(), ref: p.ref ? p.ref.trim() : null, path: rel };
}

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * Walk up from `startDir` (to `stopDir` inclusive, or the filesystem root) to the first `.claude/vc-governance.json`.
 * Returns null when there is none, else `{ file, dir, pointer }` or, for an unreadable pointer, `{ file, dir, error }`
 * — the nearest pointer decides, so a broken one is not skipped in favour of a parent's.
 */
export function findPointer(startDir, stopDir, { home = process.env.HOME || os.homedir() } = {}) {
  if (!startDir) return null;
  let dir = path.resolve(startDir);
  const stop = stopDir ? path.resolve(stopDir) : null;
  const homeDir = home ? path.resolve(home) : null;
  for (;;) {
    if (!homeDir || !samePath(dir, homeDir)) {
      const file = path.join(dir, POINTER_REL);
      if (isFile(file)) {
        try {
          return { file, dir, pointer: parsePointer(JSON.parse(readFileSync(file, "utf8"))) };
        } catch (e) {
          return { file, dir, error: e.message };
        }
      }
    }
    if (stop && samePath(dir, stop)) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Cache

/** sha256 (hex) of the pointer's url, ref and path — the cache directory's name. */
export function cacheKey(url, ref, filePath) {
  return createHash("sha256").update(JSON.stringify([url, ref ?? "", filePath])).digest("hex");
}

export function cacheDir(govHome, key) {
  return path.join(govHome, "policies", key);
}

/** Write `text` to `file` through a temporary file in the same directory and a rename. */
export function writeAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** `{ policy, meta }` from the cache, or null when either file is missing or unparseable. */
export function readCache(govHome, key) {
  try {
    const dir = cacheDir(govHome, key);
    const policy = JSON.parse(readFileSync(path.join(dir, "policy.json"), "utf8"));
    const meta = JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8"));
    return { policy, meta };
  } catch {
    return null;
  }
}

/** Store a policy that passed validatePolicy (stored as fetched, so a later floor is merged on read). */
export function writeCache(govHome, key, policy, meta) {
  const dir = cacheDir(govHome, key);
  writeAtomic(path.join(dir, "policy.json"), `${JSON.stringify(policy, null, 2)}\n`);
  writeAtomic(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// Validation (G23)

/** The effective policy when nothing tightens the floor. */
export function floorPolicy(fl) {
  return {
    schema: null,
    revision: null,
    git: {
      protectedBranches: [...fl.protectedBranches],
      releaseLines: [...fl.releaseLines],
      agentBranchPrefixes: [...fl.agentBranchPrefixes],
      repositories: {},
    },
    commands: [],
    environments: {},
    tracker: {},
    modes: {},
    paths: { local: [...(fl.paths?.local || fl.localPaths || [])], tracked: [...(fl.paths?.tracked || fl.trackedPaths || [])] },
  };
}

/** Compare x.y.z versions (pre-release and build parts ignored): -1, 0 or 1; null when either is not a version. */
export function compareVersions(a, b) {
  const pa = /^(\d+)\.(\d+)\.(\d+)/.exec(String(a ?? ""));
  const pb = /^(\d+)\.(\d+)\.(\d+)/.exec(String(b ?? ""));
  if (!pa || !pb) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const stripStar = (p) => p.replace(/\*+$/, "");

/**
 * True when some branch name that starts with `prefix` matches the protected glob `pattern` (`*` matches anything,
 * `/` included — the stricter reading). Walks the pattern: a `*` reached while the prefix lasts absorbs the rest.
 */
export function prefixCanMatch(prefix, pattern) {
  const p = stripStar(prefix);
  let j = 0;
  for (let i = 0; i < p.length; i++, j++) {
    if (j >= pattern.length) return false;
    if (pattern[j] === "*") return true;
    if (pattern[j] !== p[i]) return false;
  }
  return true;
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStrList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x.length > 0);

function enumAt(schema, ...keys) {
  let node = schema;
  for (const k of keys) node = node?.[k];
  if (!Array.isArray(node?.enum)) throw new Error(`schema/policy.schema.json: no enum at ${keys.join(".")}`);
  return node.enum;
}

/**
 * Check a fetched policy against the floor (G23) and merge it into the effective policy.
 *
 * @param {object} policy      the policy as fetched
 * @param {object} fl          the floor (floor())
 * @param {object} [o]
 * @param {string|null} [o.pluginVersion]  this build's version, for `minPluginVersion`
 * @param {object[]|null} [o.rules]        catalogue rows; a row with `floor: true` cannot leave `enforce`
 * @param {object} [o.schema]              the policy schema (loadSchema())
 * @param {object} [o.derivedEnvironments] hosts.mjs deriveEnvironments() output; a policy env laxer than it refuses
 * @returns {{ ok: boolean, policy: object, warnings: string[], refused?: string, reason?: string }}
 *   On refusal `policy` is the floor's effective policy, so a caller never ends up with less than the floor.
 */
export function validatePolicy(policy, fl, o = {}) {
  const schema = o.schema || loadSchema();
  const rules = o.rules === undefined ? loadRules() : o.rules;
  const warnings = [];
  const base = floorPolicy(fl);
  const refuse = (code, reason) => ({ ok: false, policy: base, warnings, refused: code, reason });
  const props = schema.properties;

  if (!isObj(policy)) return refuse("invalid", "the policy is not a JSON object");
  const known = knownSchema(schema);
  const m = SCHEMA_RE.exec(typeof policy.schema === "string" ? policy.schema : "");
  if (!m || m[1] !== known.name) return refuse("invalid", `"schema" must be "${known.id}"`);
  if (Number(m[2]) !== known.major) {
    return refuse("unknown-schema", `the policy declares ${policy.schema}; this vc-governance knows ${known.id} — plugin older than policy, or the policy is wrong`);
  }

  const dropUnknown = (obj, allowed, where) => {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (Object.hasOwn(allowed, k)) out[k] = v;
      else warnings.push(`unknown field "${where}${k}" ignored — plugin older than policy`);
    }
    return out;
  };
  const p = dropUnknown(policy, props, "");

  if (p.revision !== undefined && typeof p.revision !== "string") return refuse("invalid", '"revision" must be a string');
  if (p.minPluginVersion !== undefined) {
    if (typeof p.minPluginVersion !== "string" || compareVersions(p.minPluginVersion, "0.0.0") === null) return refuse("invalid", '"minPluginVersion" must be x.y.z');
    if (o.pluginVersion && compareVersions(o.pluginVersion, p.minPluginVersion) < 0) {
      warnings.push(`the policy asks for vc-governance ${p.minPluginVersion} or later; this is ${o.pluginVersion} — plugin older than policy`);
    }
  }

  const eff = floorPolicy(fl);
  eff.schema = policy.schema;
  eff.revision = p.revision ?? null;
  if (p.minPluginVersion) eff.minPluginVersion = p.minPluginVersion;

  // git
  if (p.git !== undefined) {
    if (!isObj(p.git)) return refuse("invalid", '"git" must be an object');
    const g = dropUnknown(p.git, props.git.properties, "git.");
    if (g.protectedBranches !== undefined) {
      if (!Array.isArray(g.protectedBranches) || !g.protectedBranches.every((x) => typeof x === "string")) return refuse("invalid", '"git.protectedBranches" must be a list of strings');
      for (const b of g.protectedBranches) {
        if (!b.trim() || b.startsWith("!")) return refuse("protected-removal", `"git.protectedBranches" entry "${b}" would remove or blank a protected pattern; a policy only adds patterns`);
        if (!eff.git.protectedBranches.includes(b)) eff.git.protectedBranches.push(b);
      }
    }
    if (g.agentBranchPrefixes !== undefined) {
      if (!Array.isArray(g.agentBranchPrefixes) || !g.agentBranchPrefixes.every((x) => typeof x === "string")) return refuse("invalid", '"git.agentBranchPrefixes" must be a list of strings');
      eff.git.agentBranchPrefixes = [...g.agentBranchPrefixes];
    }
    if (g.repositories !== undefined) {
      if (!isObj(g.repositories)) return refuse("invalid", '"git.repositories" must be an object');
      const allowed = props.git.properties.repositories.additionalProperties.enum;
      for (const [repo, d] of Object.entries(g.repositories)) {
        if (!allowed.includes(d)) return refuse("invalid", `"git.repositories.${repo}" must be one of ${allowed.join(", ")}`);
      }
      eff.git.repositories = { ...g.repositories };
    }
  }
  // An agent prefix that can name a protected branch or a release line is rejected (G7, G23) — checked against the
  // merged protected list, so a pattern the policy adds counts too.
  for (const prefix of eff.git.agentBranchPrefixes) {
    if (!stripStar(prefix)) return refuse("agent-prefix-protected", `agent prefix "${prefix}" matches every branch`);
    const hit = [...eff.git.protectedBranches, ...eff.git.releaseLines].find((pat) => prefixCanMatch(prefix, pat));
    if (hit) return refuse("agent-prefix-protected", `agent prefix "${prefix}" can name a branch the protected pattern "${hit}" covers`);
  }

  // commands
  if (p.commands !== undefined) {
    if (!Array.isArray(p.commands)) return refuse("invalid", '"commands" must be a list');
    const itemSchema = props.commands.items;
    const decisions = itemSchema.properties.decision.enum;
    const out = [];
    for (const [i, c] of p.commands.entries()) {
      if (!isObj(c)) return refuse("invalid", `"commands[${i}]" must be an object`);
      const cc = dropUnknown(c, itemSchema.properties, `commands[${i}].`);
      if (typeof cc.script !== "string" || !cc.script) return refuse("invalid", `"commands[${i}].script" must be a string`);
      if (cc.whenArgs !== undefined && !Array.isArray(cc.whenArgs)) return refuse("invalid", `"commands[${i}].whenArgs" must be a list`);
      if (cc.whenArgs !== undefined && !cc.whenArgs.every((x) => typeof x === "string")) return refuse("invalid", `"commands[${i}].whenArgs" must be strings`);
      if (!decisions.includes(cc.decision)) return refuse("invalid", `"commands[${i}].decision" must be ${decisions.join(" or ")} — an entry can only ask`);
      out.push(cc);
    }
    eff.commands = out;
  }

  // environments — stricter only
  if (p.environments !== undefined) {
    if (!isObj(p.environments)) return refuse("invalid", '"environments" must be an object');
    const envSchema = props.environments.additionalProperties;
    const levels = envSchema.properties.access.enum;
    if (levels.length !== ACCESS_LEVELS.length || !levels.every((l) => ACCESS_LEVELS.includes(l))) {
      throw new Error("schema/policy.schema.json: environments access enum differs from hosts.mjs ACCESS_LEVELS");
    }
    const derived = o.derivedEnvironments || {};
    const derivedHost = new Map();
    for (const [env, d] of Object.entries(derived)) for (const h of d.hosts || []) derivedHost.set(h, { env, access: d.access });
    const out = {};
    for (const [env, e] of Object.entries(p.environments)) {
      if (!isObj(e)) return refuse("invalid", `"environments.${env}" must be an object`);
      const ee = dropUnknown(e, envSchema.properties, `environments.${env}.`);
      if (!levels.includes(ee.access)) return refuse("invalid", `"environments.${env}.access" must be one of ${levels.join(", ")}`);
      if (ee.hosts !== undefined && !isStrList(ee.hosts)) return refuse("invalid", `"environments.${env}.hosts" must be a list of hosts`);
      if (looksProduction(env) && ee.access !== "off-limits") {
        return refuse("laxer-environment", `"environments.${env}" is a production name; it cannot be made ${ee.access} (G12, G23)`);
      }
      if (derived[env] && isLaxer(ee.access, derived[env].access)) {
        return refuse("laxer-environment", `"environments.${env}" is ${ee.access}, laxer than the derived ${derived[env].access} (G23)`);
      }
      for (const h of ee.hosts || []) {
        const d = derivedHost.get(hostOf(h));
        if (d && isLaxer(ee.access, d.access)) {
          return refuse("laxer-environment", `"environments.${env}" lists ${hostOf(h)} as ${ee.access}; env "${d.env}" makes it ${d.access} (G23)`);
        }
      }
      out[env] = { access: ee.access, hosts: [...(ee.hosts || [])] };
    }
    eff.environments = out;
  }

  // tracker
  if (p.tracker !== undefined) {
    if (!isObj(p.tracker)) return refuse("invalid", '"tracker" must be an object');
    const t = dropUnknown(p.tracker, props.tracker.properties, "tracker.");
    if (t.transitionPolicy !== undefined) {
      const allowed = enumAt(props.tracker.properties, "transitionPolicy");
      if (!allowed.includes(t.transitionPolicy)) return refuse("invalid", `"tracker.transitionPolicy" must be one of ${allowed.join(", ")}`);
    }
    eff.tracker = t;
  }

  // modes — report → enforce only; a floor row can never leave enforce through a policy
  if (p.modes !== undefined) {
    if (!isObj(p.modes)) return refuse("invalid", '"modes" must be an object');
    const allowed = props.modes.additionalProperties.enum;
    const byId = new Map((rules || []).map((r) => [r.id, r]));
    for (const [id, mode] of Object.entries(p.modes)) {
      const row = byId.get(id);
      if (!allowed.includes(mode)) {
        // Without the catalogue no row can be shown to be outside the floor, so the policy is refused.
        if (!rules || !row || row.floor === true) {
          return refuse("floor-mode", `"modes.${id}" is "${mode}"; ${row ? "a floor rule" : "a rule this build cannot place"} cannot be set to anything but enforce by a policy (G23)`);
        }
        warnings.push(`"modes.${id}": "${mode}" ignored — a policy moves a rule from report to enforce only`);
        continue;
      }
      if (rules && !row) {
        warnings.push(`"modes.${id}" names no rule of this build — plugin older than policy`);
        continue;
      }
      eff.modes[id] = mode;
    }
  }

  // keyMaster, members, register: reserved for P1, accepted and not read in P0.
  return { ok: true, policy: eff, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// The policy in force for a call

/**
 * The policy in force for a call acting in `cwd`, inside the session's `projectDir`.
 *
 * @returns {{ policy: object, source: { kind: "floor"|"cache", url?, ref?, path?, commit?, blob?, fetchedAt?,
 *   stale?: boolean, pointerFile?, refused? }, warnings: string[] }}
 */
export function effectiveContext({ cwd, projectDir, home, govHome, env = process.env, now = Date.now(), root = PLUGIN_ROOT, floor: fl, rules, pluginVersion: pv, schema } = {}) {
  const userHome = home || env.HOME || env.USERPROFILE || os.homedir();
  const gHome = govHome || governanceHome({ ...env, HOME: userHome });
  const pd = projectDir ?? env.CLAUDE_PROJECT_DIR ?? null;
  const floorData = fl || floor(root);
  const warnings = [];
  const atFloor = (extra = {}) => ({ policy: floorPolicy(floorData), source: { kind: "floor", ...extra }, warnings });

  let found = cwd ? findPointer(cwd, null, { home: userHome }) : null;
  if (!found && pd) found = findPointer(pd, pd, { home: userHome });
  if (!found) return atFloor();
  if (found.error) {
    warnings.push(`the policy pointer ${found.file} cannot be read (${found.error}) — the built-in floor is in force`);
    return atFloor({ pointerFile: found.file });
  }
  const { url, ref, path: rel } = found.pointer;
  const where = { url, ref, path: rel, pointerFile: found.file };
  const cache = readCache(gHome, cacheKey(url, ref, rel));
  if (!cache) {
    warnings.push(`the policy at ${url} has never been fetched on this machine — the built-in floor is in force`);
    return atFloor(where);
  }
  const v = validatePolicy(cache.policy, floorData, {
    pluginVersion: pv === undefined ? pluginVersion(root) : pv,
    rules: rules === undefined ? loadRules(root) : rules,
    schema: schema || loadSchema(root),
  });
  if (!v.ok) {
    warnings.push(`the cached policy from ${url} is refused (${v.refused}: ${v.reason}) — the built-in floor is in force`);
    return atFloor({ ...where, refused: v.refused });
  }
  const meta = cache.meta || {};
  const fetchedMs = Date.parse(meta.fetchedAt);
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const stale = !Number.isFinite(fetchedMs) || nowMs - fetchedMs > POLICY_CACHE_STALE_DAYS * DAY_MS;
  if (stale) warnings.push(`the cached policy from ${url} is older than ${POLICY_CACHE_STALE_DAYS} days (fetched ${meta.fetchedAt || "at an unknown time"})`);
  warnings.push(...v.warnings);
  return {
    policy: v.policy,
    source: { kind: "cache", ...where, commit: meta.commit ?? null, blob: meta.blob ?? null, fetchedAt: meta.fetchedAt ?? null, stale },
    warnings,
  };
}
