#!/usr/bin/env node
/**
 * render-core.mjs — renders rules/core.md for one policy (spec G3, §8.1, G15). No dependencies.
 *
 *   renderCore(policy, opts) → string            the text inject-rules.mjs puts in additionalContext
 *   renderCoreDetailed(policy, opts) → { text, marks }   the same, plus every rendered mark with its rule ids (tests)
 *
 * `policy` is the EFFECTIVE policy (policy.mjs effectiveContext().policy or validatePolicy().policy); null means the
 * built-in floor. Every policy-dependent part comes from a source, never from this file: branch lists and path
 * shapes from the policy or catalogue/floor.json, marks from catalogue/rules.json through modes.mjs, stands from
 * hosts.mjs, the budget from budgets.mjs.
 *
 * A mark is computed from the rows' EFFECTIVE mode (build default → policy `modes` → the person's override):
 * every deny/ask row enforced → [enforced]; none → [report]; some → [partly enforced]; no row named → [rule].
 * Rows whose decision is `log` never stop a call and do not count.
 *
 * When a rendering is over the budget, the variable lists (stands, hosts, commands, repositories, branches) are
 * shortened step by step — off-limits stands first in line — with "+N more; governance-check lists all".
 *
 * CLI:
 *   node render-core.mjs [--policy <file>] [--subagent] [--project-dir <dir>]   print the rendered core
 *   node render-core.mjs --check     render every fixture policy (test/fixtures/policies/*.json, the template policy
 *                                    and the floor) in every build configuration and both variants; exit 1 when one
 *                                    exceeds CORE_MAX_CHARS, a marker is unknown, a mark names an unknown rule, or a
 *                                    catalogue `detail` anchor does not resolve.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_MAX_CHARS, POLICY_CACHE_STALE_DAYS } from "../hooks/lib/budgets.mjs";
import { explainMode } from "../hooks/lib/modes.mjs";
import { ACCESS_LEVELS, environmentTable } from "../hooks/lib/hosts.mjs";
import { PLUGIN_ROOT, floor as loadFloor, floorPolicy, loadRules, pluginVersion, validatePolicy } from "../hooks/lib/policy.mjs";

export const TEMPLATE = path.join(PLUGIN_ROOT, "rules", "core.md");
export const DETAILS_DIR = path.join(PLUGIN_ROOT, "rules", "details");
export const FIXTURES_DIR = path.join(PLUGIN_ROOT, "test", "fixtures", "policies");
export const TEMPLATE_POLICY = path.join(PLUGIN_ROOT, "templates", "agent-governance", "policy.json");

/** Transition policies from the strictest to the laxest (spec G9; plugins/vc-fix tracker-ops §2 point 4). */
const TRANSITION_ORDER = ["ask", "confirm-once", "auto"];

/**
 * List lengths tried, in order, until the rendering fits the budget. `minor` cuts the protected branches,
 * repositories, commands and the stands that are not off-limits; `offLimits` cuts the off-limits stands, last.
 * The agent prefixes and the release lines are never cut: the agent needs all of them to name a branch.
 */
const LIMIT_LADDER = [
  ...[Infinity, 12, 6, 3, 1, 0].map((minor) => ({ minor, offLimits: Infinity })),
  ...[12, 6, 3, 1, 0].map((offLimits) => ({ minor: 0, offLimits })),
];

const SETUP_RE = /<!--\s*setup\s*-->[\s\S]*?<!--\s*\/setup\s*-->/g;
const SETUP_TAGS_RE = /<!--\s*\/?setup\s*-->/g;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const MARKER_RE = /\{\{([a-zA-Z]+)(?::([^}]*))?\}\}/g;

const code = (s) => `\`${s}\``;

/** "`a`, `b`, `c` (+2 more; governance-check lists all)" — or `none`. */
function list(items, limit, empty = "none") {
  if (!items.length) return empty;
  const shown = items.slice(0, limit);
  const rest = items.length - shown.length;
  if (!rest) return shown.map(code).join(", ");
  if (!shown.length) return `${rest} (governance-check lists them)`;
  return `${shown.map(code).join(", ")} (+${rest} more; governance-check lists all)`;
}

/** The person's way back (G17): `~/.vc-governance/override.json` → `{ rules: { id: "report" } }`, or null. */
export function readOverride(govHome) {
  try {
    const o = JSON.parse(readFileSync(path.join(govHome, "override.json"), "utf8"));
    const rules = o && typeof o === "object" ? (o.rules && typeof o.rules === "object" ? o.rules : null) : null;
    if (!rules) return null;
    const ids = Object.keys(rules).filter((id) => rules[id] === "report");
    return ids.length ? { rules: Object.fromEntries(ids.map((id) => [id, "report"])) } : null;
  } catch {
    return null;
  }
}

/** The mark for a set of rule ids under a policy and override. Throws on an unknown id (a template defect). */
export function markFor(ids, { rows, policy, override }) {
  if (!ids.length) return "[rule]";
  const byId = new Map(rows.map((r) => [r.id, r]));
  const guarding = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) throw new Error(`rules/core.md: mark names unknown rule "${id}"`);
    if (row.decision !== "log") guarding.push(row);
  }
  if (!guarding.length) return "[rule]";
  const enforced = guarding.filter((r) => explainMode(r, { policy, override }).mode === "enforce").length;
  if (enforced === guarding.length) return "[enforced]";
  return enforced ? "[partly enforced]" : "[report]";
}

/** Stands per env, strictest first: `[{ env, access, hosts }]`, from hosts.mjs (policy + env files + profile). */
export function standsFor(policy, projectDir, reader) {
  const table = environmentTable({ policy, projectDir, ...(reader ? { reader } : {}) });
  const envs = new Map();
  for (const [host, row] of table) {
    for (const e of row.envs) {
      const cur = envs.get(e.env) || { env: e.env, access: e.access, hosts: [] };
      cur.hosts.push(host);
      envs.set(e.env, cur);
    }
  }
  const rank = (a) => -ACCESS_LEVELS.indexOf(a);
  return [...envs.values()]
    .map((e) => ({ ...e, hosts: [...new Set(e.hosts)].sort() }))
    .sort((a, b) => rank(a.access) - rank(b.access) || a.env.localeCompare(b.env));
}

function describeSource(source, policy, fetch) {
  const s = source || { kind: "floor" };
  let text;
  if (s.kind === "cache") {
    const rev = policy?.revision ? ` revision ${policy.revision}` : "";
    const commit = s.commit ? `, commit ${String(s.commit).slice(0, 12)}` : "";
    const when = s.fetchedAt ? `, fetched ${String(s.fetchedAt).slice(0, 10)}` : "";
    const stale = s.stale ? ` — older than ${POLICY_CACHE_STALE_DAYS} days` : "";
    text = `the policy ${s.url || "(unknown)"}${s.ref ? `@${s.ref}` : ""}${rev}${commit}${when}${stale}`;
  } else {
    const why = s.refused ? `the cached policy was refused (${s.refused})` : s.url ? "this policy was never fetched here" : "no policy pointer";
    text = `the built-in floor (${why})`;
  }
  if (fetch && fetch.status && !["fetched", "no-pointer"].includes(fetch.status)) text += `; policy fetch: ${fetch.status}`;
  return text;
}

function describeModes(rows, policy, override, version) {
  let enforce = 0;
  for (const r of rows) if (explainMode(r, { policy, override }).mode === "enforce") enforce++;
  const build = version ? `Build ${version}: ` : "";
  return `${build}${enforce} of ${rows.length} catalogue rules enforce; the rest report.`;
}

function describeOverride(override) {
  const ids = override?.rules ? Object.keys(override.rules) : [];
  if (!ids.length) return "";
  return ` The person's override sets ${ids.map(code).join(", ")} to report (~/.vc-governance/override.json).`;
}

function transitionLine(policy) {
  const tp = policy?.tracker?.transitionPolicy;
  const order = TRANSITION_ORDER.join(" > ");
  const head = tp === "ask"
    ? "Transitions: the governance policy sets `ask`, so each transition asks {{mark:tracker.transition.ask}}."
    : tp
      ? `Transitions: the governance policy sets ${code(tp)}; a transition is logged.`
      : "Transitions: the governance policy sets no transition policy; a transition is logged.";
  return `${head} Apply the strictest of it, the profile's \`tracker.azure.transitionPolicy\` and your skill's default (${order}). Under \`ask\` or \`confirm-once\`, an unattended run does not transition: it records the hop in its one comment {{mark}}. (tracker.md#transitions)`;
}

function repositoriesBlock(policy, limit) {
  const repos = Object.entries(policy?.git?.repositories || {}).sort(([a], [b]) => a.localeCompare(b));
  if (!repos.length) return "";
  const deny = repos.filter(([, d]) => d === "deny").map(([r]) => r);
  const ask = repos.filter(([, d]) => d === "ask").map(([r]) => r);
  const parts = [];
  if (deny.length) parts.push(`never write to ${list(deny, limit)} {{mark:git.push.repo-deny,git.commit.repo-deny,codehost.repo-deny}}`);
  if (ask.length) parts.push(`every write to ${list(ask, limit)} asks {{mark:git.push.repo-ask,git.commit.repo-ask,codehost.repo-ask}}`);
  return `- Repositories: ${parts.join("; ")}. (git.md#repositories)\n`;
}

function commandsBlock(policy, limit) {
  const cmds = policy?.commands || [];
  if (!cmds.length) return "";
  const items = cmds.map((c) => `${c.script}${c.whenArgs?.length ? ` ${c.whenArgs.join(" ")}` : ""}`);
  return `- These scripts write where no hook sees, so running them asks: ${list(items, limit)} {{mark:commands.listed}}. (publishing.md#commands)\n`;
}

function standsBlock(stands, limits) {
  if (!stands.length) return "No stand is known for this project. Treat an unknown stand as read-mostly.";
  const off = stands.filter((s) => s.access === "off-limits");
  const other = stands.filter((s) => s.access !== "off-limits");
  const shown = [...off.slice(0, limits.offLimits), ...other.slice(0, limits.minor)];
  const lines = shown.map((s) => `- ${code(s.env)} ${s.access}: ${list(s.hosts, s.access === "off-limits" ? limits.offLimits : limits.minor)}`);
  const rest = stands.length - shown.length;
  if (rest) lines.push(`- (+${rest} more stand${rest === 1 ? "" : "s"}; governance-check lists all)`);
  return lines.join("\n");
}

/**
 * Render the core with every mark recorded.
 * @param {object|null} policy  the effective policy; null = the floor
 * @param {object} [o]
 * @param {"session"|"subagent"} [o.variant]  the subagent copy leaves out the setup section (G3)
 * @param {object[]} [o.rules]     catalogue rows (default catalogue/rules.json)
 * @param {object} [o.floor]       catalogue/floor.json contents (default: read)
 * @param {object|null} [o.override]  `{ rules: { id: "report" } }`
 * @param {object} [o.source]      effectiveContext().source
 * @param {{status: string}} [o.fetch]  launchFetch() result, when this session fetched
 * @param {object[]} [o.stands]    precomputed standsFor(); else derived from o.projectDir
 * @param {string} [o.projectDir]
 * @param {string|null} [o.version]  plugin version (default .claude-plugin/plugin.json)
 * @param {string} [o.root]        plugin root shown for the details path (default the real one)
 * @param {string} [o.template]    template text (default rules/core.md)
 * @param {number} [o.maxChars]    budget (default CORE_MAX_CHARS)
 * @returns {{ text: string, marks: {ids: string[], mark: string}[], limits: {minor: number, offLimits: number} }}
 */
export function renderCoreDetailed(policy, o = {}) {
  const fl = o.floor || loadFloor();
  const eff = policy || floorPolicy(fl);
  const rows = o.rules || loadRules() || [];
  const override = o.override || null;
  const variant = o.variant === "subagent" ? "subagent" : "session";
  const maxChars = o.maxChars ?? CORE_MAX_CHARS;
  const version = o.version === undefined ? pluginVersion() : o.version;
  const root = o.root || PLUGIN_ROOT;
  const stands = o.stands || standsFor(eff, o.projectDir || null);
  let tpl = o.template ?? readFileSync(TEMPLATE, "utf8");
  tpl = variant === "subagent" ? tpl.replace(SETUP_RE, "") : tpl.replace(SETUP_TAGS_RE, "");
  tpl = tpl.replace(COMMENT_RE, "");

  const paths = eff.paths || { local: fl.paths?.local || [], tracked: fl.paths?.tracked || [] };
  let last = null;
  for (const limits of LIMIT_LADDER) {
    const limit = limits.minor;
    const vars = {
      policy: describeSource(o.source, eff, o.fetch),
      modes: describeModes(rows, eff, override, version),
      override: describeOverride(override),
      details: `${code(path.join(root, "rules", "details"))} (git.md, tracker.md, stands.md, publishing.md; read the one a rule cites before you act on it).`,
      localPaths: list(paths.local, Infinity),
      trackedPaths: list(paths.tracked, Infinity),
      agentPrefixes: list((eff.git?.agentBranchPrefixes || []).map((p) => `${p}*`), Infinity),
      protectedBranches: list(eff.git?.protectedBranches || [], limit),
      releaseLines: list(eff.git?.releaseLines || fl.releaseLines || [], Infinity),
      repositories: repositoriesBlock(eff, limit),
      commands: commandsBlock(eff, limit),
      transitionPolicy: transitionLine(eff),
      stands: standsBlock(stands, limits),
    };
    // Variables first (they may carry marks), then marks.
    let text = tpl.replace(MARKER_RE, (m, name) => {
      if (name === "mark") return m;
      if (!Object.hasOwn(vars, name)) throw new Error(`rules/core.md: unknown marker {{${name}}}`);
      return vars[name];
    });
    const marks = [];
    text = text.replace(MARKER_RE, (m, name, arg) => {
      if (name !== "mark") throw new Error(`rules/core.md: marker {{${name}}} left after substitution`);
      const ids = (arg || "").split(",").map((s) => s.trim()).filter(Boolean);
      const mark = markFor(ids, { rows, policy: eff, override });
      marks.push({ ids, mark });
      return mark;
    });
    text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
    last = { text, marks, limits };
    if (text.length <= maxChars) return last;
  }
  return last;
}

/** The rendered core (see renderCoreDetailed). */
export function renderCore(policy, o = {}) {
  return renderCoreDetailed(policy, o).text;
}

// ---------------------------------------------------------------------------------------------------------------
// Checks

/** GitHub-style heading slug. */
function slug(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
}

/** Anchors a details file defines: `<a id="x">` and heading slugs. */
export function anchorsOf(text) {
  const out = new Set();
  for (const m of text.matchAll(/<a\s+id="([^"]+)"/g)) out.add(m[1]);
  for (const m of text.matchAll(/^#{1,6}\s+(.+)$/gm)) out.add(slug(m[1]));
  return out;
}

/** Every `file.md#anchor` the catalogue or the core cites must resolve. Returns error strings. */
export function checkAnchors(rows = loadRules() || [], template = readFileSync(TEMPLATE, "utf8")) {
  const errors = [];
  const cache = new Map();
  const resolve = (file, anchor, where) => {
    if (!cache.has(file)) {
      const p = path.join(DETAILS_DIR, file);
      cache.set(file, existsSync(p) ? anchorsOf(readFileSync(p, "utf8")) : null);
    }
    const anchors = cache.get(file);
    if (!anchors) errors.push(`${where}: rules/details/${file} does not exist`);
    else if (!anchors.has(anchor)) errors.push(`${where}: rules/details/${file} has no anchor #${anchor}`);
  };
  for (const r of rows) {
    const m = /^rules\/details\/([a-z-]+\.md)#([a-z0-9-]+)$/.exec(r.detail || "");
    if (!m) errors.push(`rule ${r.id}: detail ${r.detail} is not rules/details/<file>.md#<anchor>`);
    else resolve(m[1], m[2], `rule ${r.id}`);
  }
  for (const m of template.replace(COMMENT_RE, "").matchAll(/\(([a-z-]+\.md)#([a-z0-9-]+)\)/g)) resolve(m[1], m[2], "rules/core.md");
  for (const src of [repositoriesBlock, commandsBlock, transitionLine].map((f) => f.toString())) {
    for (const m of src.matchAll(/\(([a-z-]+\.md)#([a-z0-9-]+)\)/g)) resolve(m[1], m[2], "render-core.mjs");
  }
  return errors;
}

/** The fixture policies: `[{ name, policy }]` (raw, as a policy repository would hold them). */
export function fixturePolicies() {
  const out = [{ name: "floor (no policy)", policy: null }];
  if (existsSync(TEMPLATE_POLICY)) out.push({ name: "templates/agent-governance/policy.json", policy: JSON.parse(readFileSync(TEMPLATE_POLICY, "utf8")) });
  if (existsSync(FIXTURES_DIR)) {
    for (const f of readdirSync(FIXTURES_DIR).filter((x) => x.endsWith(".json")).sort()) {
      out.push({ name: `test/fixtures/policies/${f}`, policy: JSON.parse(readFileSync(path.join(FIXTURES_DIR, f), "utf8")) });
    }
  }
  return out;
}

/** Build configurations: this build's modes (the pilot) and every row enforced (an enforcing release). */
export function buildConfigurations(rows = loadRules() || []) {
  return [
    { name: "build", rules: rows },
    { name: "all-enforce", rules: rows.map((r) => ({ ...r, mode: "enforce" })) },
  ];
}

/** A worst-case install path for the size check: the details path is rendered once, absolute. */
const LONG_ROOT = path.join(path.parse(PLUGIN_ROOT).root, "Users", "a-rather-long-user-name", ".claude", "plugins", "cache", "a-marketplace-name", "vc-governance", "10.10.10");

/** Validate a raw fixture policy to the effective policy; throws when the plugin would refuse it. */
export function effectiveFixture(raw, rows) {
  if (!raw) return null;
  const v = validatePolicy(raw, loadFloor(), { rules: rows, pluginVersion: pluginVersion() });
  if (!v.ok) throw new Error(`refused (${v.refused}: ${v.reason})`);
  return v.policy;
}

/** Run the check: `{ ok, lines }`. */
export function check() {
  const lines = [];
  let ok = true;
  const rows = loadRules() || [];
  for (const e of checkAnchors(rows)) {
    ok = false;
    lines.push(`FAIL anchor: ${e}`);
  }
  for (const { name, policy: raw } of fixturePolicies()) {
    const sizes = [];
    try {
      for (const cfg of buildConfigurations(rows)) {
        const eff = effectiveFixture(raw, cfg.rules);
        for (const variant of ["session", "subagent"]) {
          const source = raw ? { kind: "cache", url: "https://example.com/example-org/agent-governance", ref: "main", commit: "0".repeat(40), fetchedAt: "2026-12-07T00:00:00Z", stale: true } : { kind: "floor" };
          const r = renderCoreDetailed(eff, { variant, rules: cfg.rules, source, root: LONG_ROOT, fetch: { status: "no-access" } });
          sizes.push({ cfg: cfg.name, variant, n: r.text.length, limits: r.limits });
        }
      }
    } catch (e) {
      ok = false;
      lines.push(`FAIL ${name}: ${e.message}`);
      continue;
    }
    const max = Math.max(...sizes.map((s) => s.n));
    const over = max > CORE_MAX_CHARS;
    if (over) ok = false;
    const cut = (l) => (l.minor === Infinity ? "" : ` (lists cut to ${l.minor}${l.offLimits === Infinity ? "" : `, off-limits to ${l.offLimits}`})`);
    const detail = sizes.map((s) => `${s.cfg}/${s.variant} ${s.n}${cut(s.limits)}`).join(", ");
    lines.push(`${over ? "FAIL" : "ok  "} ${name}: max ${max} / ${CORE_MAX_CHARS} — ${detail}`);
  }
  return { ok, lines };
}

// ---------------------------------------------------------------------------------------------------------------
// CLI

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  if (argv.includes("--check")) {
    const r = check();
    for (const l of r.lines) console.log(l);
    console.log(r.ok ? "render-core --check: ok" : "render-core --check: FAILED");
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  const file = argValue(argv, "--policy");
  const rows = loadRules() || [];
  const eff = file ? effectiveFixture(JSON.parse(readFileSync(path.resolve(file), "utf8")), rows) : null;
  const source = file ? { kind: "cache", url: `file:${path.basename(file)}` } : { kind: "floor" };
  const text = renderCore(eff, { variant: argv.includes("--subagent") ? "subagent" : "session", source, projectDir: argValue(argv, "--project-dir") });
  process.stdout.write(text);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`render-core: ${e.message}`);
    process.exitCode = 1;
  }
}
