/**
 * requirements — does the stand carry what THESE cases need? The case-level half of the regression pre-flight.
 *
 * `regression:plan --preflight` already answers "is the stand up, is the build the one declared, are the modules
 * deployed, are the lane passwords declared". It did not answer the question that blocked most of Stable 16's
 * W2/W3 cases: the stand is up and the module is there, but a store setting is off, an upload scope is not
 * configured in vc-deploy-dev, a fixture was never seeded on this env, or a persona's account is locked. Those
 * cases ran, BLOCKED one by one, and were triaged by hand. This module finds them before the run.
 *
 * Three sources, cheapest first:
 *   1. DERIVED from the suite CSVs, no declaration needed —
 *      - personas: every `[PRE:SIGNIN_AS|SWITCH_ORG|VERIFY_AUTH:<ALIAS>]`. Checked through the admin API
 *        (account exists, not locked out, password not expired) and the env (email + password resolvable).
 *        NEVER by signing in: a failed sign-in counts towards the lockout of an account other lanes share.
 *      - fixtures: every `@td(ALIAS.field)`, resolved by the same TestDataResolver the runners use. A miss the
 *        resolver classifies `unseeded` (another env has the value, this one does not) is a seeding gap.
 *      - generated files: a case that names a file a `td:gen:*` script writes (`GENERATORS` below) while that
 *        file is missing — a fresh clone, or a pull that untracked it. Flagged with the command that writes it;
 *        the pre-flight itself writes nothing.
 *   2. DECLARED in `config/suite-requirements.json` — what a CSV cannot express: a store setting, a platform
 *      setting, a payment method, a key in vc-deploy-dev `infra/environments.yml` (headers, FileUpload scopes,
 *      KnownAssetHosts). Each entry names the cases it gates and why.
 *   3. Read-only, always: GETs against the platform, one GitHub read of the yml. Nothing here writes anywhere.
 *
 * Severity: a derived gap is a WARN with its case count (the run still goes; those cases will BLOCK, and the
 * owner now knows which before spending a run on them). A declared requirement is WARN unless it says
 * `"level": "block"`. Anything that could not be read is UNKNOWN, never OK.
 */
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { parse as parseCsv } from "csv-parse/sync";
import { parse as parseYaml } from "yaml";
import { TestDataResolver } from "../lib/test-data-resolver.ts";
import { activePersonaSet, cloneLogin } from "../lib/persona-sets.mjs";
import { type EnvCoords } from "../deploy/lib/env.ts";
import { probeCoords } from "../lib/env-facts.ts";
import { probeAdminToken, type AdminAuth } from "../deploy/lib/live.ts";
import { ghJson, setToken } from "../deploy/lib/github.ts";
import type { Check } from "../preflight/policy.ts";
import { OUTPUTS as UPLOAD_SIZE_OUTPUTS } from "../test-data/gen-upload-size-fixtures.mjs";

/** Fixtures a script writes instead of git (test-data-authoring.md §Large fixtures). The npm script is derived from package.json. */
const GENERATORS: { script: string; outputs: readonly string[] }[] = [
  { script: "scripts/test-data/gen-upload-size-fixtures.mjs", outputs: UPLOAD_SIZE_OUTPUTS },
];

export type ReqKind = "storeSetting" | "platformSetting" | "paymentMethod" | "deployConfig" | "uploadScope" | "storeLanguage" | "storeCurrency" | "contract";

/**
 * contract: a generated contract snapshot the suite's cases cite (`.claude/knowledge/api/<name>.md`). The check runs
 * its `--check` mode (read-only) against the stand: drift means the cases may assert a tool, argument or scope that
 * moved. Never a refresh here — refreshing before every run would silently accept the change the snapshot exists to
 * catch; the remedy row says to refresh and re-read the cases.
 */
export const CONTRACTS: Record<string, { script: string; refresh: string }> = {
  "mcp-schema": { script: "scripts/mcp/refresh-mcp-schema.mjs", refresh: "npm run mcp:schema:refresh" },
  "ucp-schema": { script: "scripts/ucp/refresh-ucp-schema.mjs", refresh: "npm run ucp:schema:refresh" },
};
function checkContract(root: string, env: string, name: string): { ok: boolean; unknown: string | null; detail: string } {
  const c = CONTRACTS[name];
  if (!c) return { ok: false, unknown: `no contract named "${name}" (known: ${Object.keys(CONTRACTS).join(", ")})`, detail: "" };
  const r = spawnSync(process.execPath, [join(root, c.script), "--check"], { cwd: root, env: { ...process.env, TEST_ENV: env }, encoding: "utf8", timeout: 120_000 });
  const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("[config]"));
  if (r.status === 0) return { ok: true, unknown: null, detail: tail.find((l) => /OK/.test(l)) ?? "no drift" };
  if (r.status === 1) return { ok: false, unknown: null, detail: tail.find((l) => /DRIFT|no snapshot/.test(l)) ?? "drift" };
  return { ok: false, unknown: tail.slice(-1)[0] ?? `check exited ${r.status ?? r.signal}`, detail: "" };
}
export interface Requirement {
  kind: ReqKind;
  /**
   * Setting name · payment method code · yml path (`storefront.headers.X`, `platform.config.KEY`) · upload scope name ·
   * storeLanguage: a culture (`pt-PT`) or a bare language (`pt`, any `pt-*` satisfies it) the store must offer ·
   * storeCurrency: a currency code (`PTS`) the store must offer.
   */
  name: string;
  /** The value the cases need. Omitted with `nonEmpty` / `notEquals` / `prefix`. */
  equals?: unknown;
  notEquals?: unknown;
  nonEmpty?: boolean;
  /** deployConfig: true when `name` is a key PREFIX (an indexed list such as `…KnownAssetHosts__`). */
  prefix?: boolean;
  /** platformSetting: values the setting's dictionary (`allowedValues`) must offer — a seeder writes them as statuses. */
  allowedIncludes?: string[];
  level?: "warn" | "block";
  cases?: string[];
  why: string;
}
/**
 * A persona — or a fixture alias — that only exists where a module is installed (a sales rep needs
 * VirtoCommerce.SalesRep). On a stand without the module its cases are NOT DEPLOYED: they leave the plan,
 * exactly as a suite does whose `requiresModules` is not deployed, instead of being run or recorded BLOCKED.
 */
export interface PersonaRequirement { module: string; why: string }
export interface RequirementsFile {
  _meta?: unknown;
  suites: Record<string, Requirement[]>;
  /** Keyed by persona alias; a trailing `*` matches a prefix (`SR_*`). */
  personas?: Record<string, PersonaRequirement>;
}
export interface SuiteFile { id: string; file: string }

// SWITCH_ORG is not here: its alias names an ORGANISATION (`@td(<alias>.name)`, test-execution-preflight.md §SWITCH_ORG),
// and checking it as an account reports a false "unknown persona" that skips the cases.
// DISPOSABLE_CUSTOMER is not a persona either: it is the account `[PRE:DISPOSABLE_CUSTOMER:<kind>]` creates for the
// case itself, so there is nothing seeded to check (test-execution-preflight.md §DISPOSABLE_CUSTOMER).
const PERSONA = /\[PRE:(?:SIGNIN_AS|VERIFY_AUTH):(?!DISPOSABLE_CUSTOMER\])([A-Z][A-Z0-9_]+)\]/g;
const TD_REF = /@td\(([A-Z][A-Z0-9_]+(?:\.\w+)+)\)/g;
const VAR = /^\{\{([A-Z0-9_]+)\}\}$/;
/** `[EXCLUSIVE:<what it changes>]` in Preconditions: the case changes state every other session reads. */
export const EXCLUSIVE = /\[EXCLUSIVE:([^\]]+)\]/g;

/** The resolver logs its overlay layering to stdout; under `--json` that line would corrupt the JSON a caller parses. */
function makeResolver(root: string, env: string): TestDataResolver {
  const log = console.log;
  console.log = (...a: unknown[]) => console.error(...a);
  try { return new TestDataResolver(join(root, "test-data"), env); } finally { console.log = log; }
}

export function loadRequirements(root: string): RequirementsFile {
  const p = join(root, "config/suite-requirements.json");
  if (!existsSync(p)) return { suites: {} };
  return JSON.parse(readFileSync(p, "utf-8")) as RequirementsFile;
}

/** Every persona alias and `@td()` reference the selected suites use, each with the cases that use it. */
export function collectCaseNeeds(root: string, suites: SuiteFile[]) {
  const personas = new Map<string, Set<string>>();
  const refs = new Map<string, Set<string>>();
  const generated = new Map<string, Set<string>>();
  const exclusive = new Map<string, Set<string>>();
  const outputs = GENERATORS.flatMap((g) => g.outputs.map((rel) => ({ rel, base: rel.split("/").pop()! })));
  const add = (m: Map<string, Set<string>>, k: string, c: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(c);
  const unreadable: string[] = [];
  for (const s of suites) {
    const path = join(root, s.file);
    if (!existsSync(path)) { unreadable.push(s.id); continue; }
    let rows: Record<string, string>[];
    try {
      rows = parseCsv(readFileSync(path, "utf-8").replace(/^﻿/, ""), { columns: true, skip_empty_lines: true, relax_column_count: true, relax_quotes: true });
    } catch { unreadable.push(s.id); continue; }
    for (const r of rows) {
      const id = r.ID || r.Id || r["Test_Case_ID"] || Object.values(r)[0];
      if (!id) continue;
      const text = Object.values(r).join("\n");
      const key = `${s.id}/${id}`;
      for (const m of text.matchAll(PERSONA)) add(personas, m[1], key);
      for (const m of text.matchAll(TD_REF)) add(refs, m[1], key);
      for (const m of (r.Preconditions ?? text).matchAll(EXCLUSIVE)) add(exclusive, m[1].trim(), key);
      // Steps only: a Preconditions list can name a fixture the case never uploads.
      const steps = r.Steps ?? text;
      for (const o of outputs) if (steps.includes(o.base)) add(generated, o.rel, key);
    }
  }
  return { personas, refs, generated, exclusive, unreadable };
}

/**
 * `[EXCLUSIVE:…]` cases. In a parallel wave they are recorded BLOCKED and not run (the `skip` map): a store setting,
 * a shared price or a pickup-location set changed there breaks every other wave reading it, and nothing in the case
 * can tell. They run only in the release's exclusive wave, planned with `--exclusive` (release-folder.md §7.2).
 */
export function exclusiveChecks(exclusive: Map<string, Set<string>>, runIsExclusive: boolean): Check[] {
  if (!exclusive.size) return [];
  const all = [...exclusive.values()].flatMap((s) => [...s]);
  if (runIsExclusive)
    return [{ id: "exclusive", status: "OK", who: null, do: null, diagnose: [],
      found: `${all.length} [EXCLUSIVE] case(s) run in this window — nobody else may be on the stand; restore what each changes in its Cleanup` }];
  return [...exclusive].map(([what, cases]) => ({
    id: `exclusive:${what}`, status: "WARN" as const, who: "me" as const, diagnose: [],
    found: `changes what every wave reads (${what}) — ${bySuite(cases)}`,
    do: "runs only in the release's exclusive wave (WX): regression:plan --exclusive", cases: [...cases],
  }));
}

/** A case names a generated fixture that is not on disk: say which command writes it. Never writes it. */
export function generatedFixtureChecks(root: string, generated: Map<string, Set<string>>): Check[] {
  let scripts: Record<string, string> = {};
  try { scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")).scripts ?? {}; } catch { /* named by path below */ }
  const checks: Check[] = [];
  for (const g of GENERATORS) {
    const missing = g.outputs.filter((rel) => generated.has(rel) && !existsSync(join(root, rel)));
    if (!missing.length) continue;
    const npm = Object.keys(scripts).find((k) => scripts[k].includes(g.script));
    const cmd = npm ? `npm run ${npm}` : `node ${g.script}`;
    const cases = [...new Set(missing.flatMap((rel) => [...generated.get(rel)!]))].sort();
    checks.push({
      id: `generated:${npm ?? g.script}`, status: "WARN", who: "me", diagnose: [], cases,
      found: `${missing.join(", ")} not on disk — generated, not committed; ${cases.length} case(s) upload it: ${bySuite(cases)}`,
      do: `${cmd}, then re-run the pre-flight`,
    });
  }
  return checks;
}

/** "036 (29), 037 (2)" — the affected cases, by suite. */
function bySuite(cases: Iterable<string>): string {
  const n = new Map<string, number>();
  for (const c of cases) { const s = c.split("/")[0]; n.set(s, (n.get(s) ?? 0) + 1); }
  return [...n].map(([s, k]) => `${s} (${k})`).join(", ");
}
const count = (c: Set<string>) => `${c.size} case${c.size === 1 ? "" : "s"}`;

export function fixtureChecks(root: string, env: string, refs: Map<string, Set<string>>,
  modules: { reqs?: Record<string, PersonaRequirement>; installed: Set<string> | null } = { installed: null }): Check[] {
  const resolver = makeResolver(root, env);
  const absent: Check[] = [];
  const absentAliases = new Set<string>();
  for (const [ref, cases] of refs) {
    const alias = ref.split(".")[0];
    const needs = personaModule(modules.reqs, alias);
    if (!needs || !modules.installed || modules.installed.has(needs.module)) continue;
    const row = absent.find((c) => c.id === `fixture:${alias}`);
    if (row) { for (const c of cases) if (!row.cases!.includes(c)) row.cases!.push(c); continue; }
    absentAliases.add(alias);
    absent.push({ id: `fixture:${alias}`, status: "WARN", found: `${needs.module} is not installed on ${env}: ${needs.why}`, who: "you",
      do: `not deployed — these cases leave the plan; deploy ${needs.module} on ${env} to test them`, diagnose: [], cases: [...cases], notDeployed: needs.module });
  }
  for (const r of absent) r.found += ` — ${r.cases!.length} case(s): ${bySuite(r.cases!)}`;
  refs = new Map([...refs].filter(([ref]) => !absentAliases.has(ref.split(".")[0])));
  const byAlias = new Map<string, { cases: Set<string>; fields: Set<string>; kind: "unseeded" | "broken"; detail: string; seed?: string }>();
  for (const [ref, cases] of refs) {
    let out = "";
    try { out = resolver.resolve(`@td(${ref})`); } catch { out = `@td(${ref})`; }
    resolver.clearWarnings();
    if (out && !out.includes("@td(")) continue;
    const miss = resolver.explainMiss(ref);
    const alias = ref.split(".")[0];
    const cur = byAlias.get(alias) ?? { cases: new Set<string>(), fields: new Set<string>(), kind: miss.kind, detail: "", seed: undefined };
    for (const c of cases) cur.cases.add(c);
    cur.fields.add(ref.slice(alias.length + 1));
    if (miss.kind === "unseeded") { cur.kind = "unseeded"; cur.detail = `seeded on ${miss.seededOn.join(", ")}, not on ${env}`; cur.seed = miss.seed; }
    else if (cur.kind !== "unseeded") cur.detail = miss.reason;
    byAlias.set(alias, cur);
  }
  return [...byAlias].map(([alias, a]): Check => ({
    id: `fixture:${alias}`,
    status: "WARN",
    found: `@td(${alias}.${[...a.fields].join("|")}) does not resolve on ${env}: ${a.detail} — ${count(a.cases)}: ${bySuite(a.cases)}`,
    who: a.kind === "unseeded" ? "me, with OK" : "me",
    do: a.kind === "unseeded"
      ? (a.seed ? `seed it: TEST_ENV=${env} npm run ${a.seed}, then re-run` : `seed the fixture behind ${alias} on ${env} (/qa-seed-data), then re-run`)
      : `fix the reference or the alias (test-data/aliases.json, aliases.${env}.json) — a suite defect, not env state`,
    diagnose: [`TEST_ENV=${env} npm run td:validate`],
    cases: [...a.cases],
  })).concat(absent);
}

interface AliasEntry { email_env?: string; password_env?: string; [k: string]: unknown }

/**
 * The platform account behind an email: by user name first, then by search. The search matches the user NAME only
 * (vc-platform UserSearchService: SearchPhrase is Keyword, filtered on UserName), so an account whose user name is not
 * its email is not found either way — the callers grade that miss UNKNOWN, never "no such account".
 */
async function lookupAccount(c: EnvCoords, token: AdminAuth, email: string): Promise<{ user: any | null; status: number }> {
  const h = { ...token.headers, "Content-Type": "application/json" };
  try {
    const r = await fetch(`${c.backUrl}/api/platform/security/users/${encodeURIComponent(email)}`, { headers: h });
    if (r.status === 200) { const u = await r.json().catch(() => null); if (u) return { user: u, status: 200 }; }
    const s = await fetch(`${c.backUrl}/api/platform/security/users/search`, { method: "POST", headers: h, body: JSON.stringify({ searchPhrase: email, take: 5 }) });
    if (s.status !== 200) return { user: null, status: s.status };
    const j = await s.json().catch(() => null);
    const hit = (j?.results ?? j?.users ?? []).find((u: any) => String(u.email ?? "").toLowerCase() === email.toLowerCase() || String(u.userName ?? "").toLowerCase() === email.toLowerCase());
    return { user: hit ?? null, status: 200 };
  } catch { return { user: null, status: -1 }; }
}

function accountProblems(u: any, status: number): string[] {
  if (!u) return [status === 200 ? "no such account on this env" : `account lookup failed (HTTP ${status})`];
  const p: string[] = [];
  if (u.lockoutEnd && Date.parse(u.lockoutEnd) > Date.now()) p.push(`locked out until ${u.lockoutEnd}`);
  if (u.passwordExpired === true) p.push("password expired (the storefront forces /change-password)");
  return p;
}

/** The persona's module requirement, by exact alias or by a `PREFIX*` key. */
function personaModule(reqs: Record<string, PersonaRequirement> | undefined, alias: string): PersonaRequirement | null {
  if (!reqs) return null;
  if (reqs[alias]) return reqs[alias];
  const hit = Object.keys(reqs).find((k) => k.endsWith("*") && alias.startsWith(k.slice(0, -1)));
  return hit ? reqs[hit] : null;
}

/** Installed module ids, or null when they could not be read (then no persona is judged on its module). */
async function installedModules(c: EnvCoords, token: AdminAuth | null): Promise<Set<string> | null> {
  if (!token || !c.backUrl) return null;
  try {
    const r = await fetch(`${c.backUrl}/api/platform/modules`, { headers: token.headers });
    if (r.status !== 200) return null;
    const list = (await r.json()) as { id: string; isInstalled?: boolean }[];
    return new Set(list.filter((m) => m.isInstalled !== false).map((m) => m.id));
  } catch { return null; }
}

export async function personaChecks(root: string, env: string, c: EnvCoords, token: AdminAuth | null, personas: Map<string, Set<string>>,
  modules: { reqs?: Record<string, PersonaRequirement>; installed: Set<string> | null } = { installed: null }): Promise<Check[]> {
  const registry = JSON.parse(readFileSync(join(root, "test-data/aliases.json"), "utf-8")) as Record<string, AliasEntry>;
  const resolver = makeResolver(root, env);
  const read = (expr: string) => { try { const v = resolver.resolve(expr); resolver.clearWarnings(); return v.includes("@td(") ? "" : v; } catch { return ""; } };
  const secretSet = (v: string) => {
    if (!v) return false;
    const m = v.match(VAR);
    return m ? !!process.env[m[1]] || !!process.env[`${m[1]}_${env.toUpperCase()}`] : true;
  };
  const out: Check[] = [];
  for (const [alias, cases] of personas) {
    // Not an alias: a config.js persona (USER, ORG_USER, ADMIN…), read from <NAME>_EMAIL / <NAME> and <NAME>_PASSWORD.
    const envEmail = [`${alias}_EMAIL`, `${alias}_USERNAME`, alias].find((k) => process.env[k] && process.env[k]!.includes("@") || (k === alias && process.env[k]));
    // A tag may name the email variable itself ([PRE:SIGNIN_AS:MULTI_ORG_USER_EMAIL]); its password is then under the
    // base name (MULTI_ORG_USER_PASSWORD), as config.js pairs them — never MULTI_ORG_USER_EMAIL_PASSWORD.
    const pwdVar = [`${alias}_PASSWORD`, `${alias.replace(/_(EMAIL|USERNAME)$/, "")}_PASSWORD`].find((k) => process.env[k] !== undefined);
    const entry: AliasEntry | undefined = registry[alias] ?? (envEmail && pwdVar ? { email_env: envEmail, password_env: pwdVar } : undefined);
    const where = `${count(cases)}: ${bySuite(cases)}`;
    // Before the account: without the module the account cannot be provisioned, so "no such account" would send
    // someone to seed what the platform cannot hold (Stable 16: seed:sales-rep → 404 on /api/sales-rep/*).
    const needs = personaModule(modules.reqs, alias);
    if (needs && modules.installed && !modules.installed.has(needs.module)) {
      out.push({ id: `persona:${alias}`, status: "WARN", found: `${needs.module} is not installed on ${env}: ${needs.why} — ${where}`, who: "you",
        do: `not deployed — these cases leave the plan; deploy ${needs.module} on ${env} to test them`, diagnose: [], cases: [...cases], notDeployed: needs.module });
      continue;
    }
    if (!entry) { out.push({ id: `persona:${alias}`, status: "WARN", found: `unknown persona — neither an alias in test-data/aliases.json nor ${alias}_EMAIL / ${alias}_PASSWORD in the env — ${where}`, who: "me", do: `add the alias to test-data/aliases.json, set ${alias}_EMAIL and ${alias}_PASSWORD for the env, or fix the [PRE:*] tag`, diagnose: [], cases: [...cases] }); continue; }
    const email = entry.email_env ? process.env[entry.email_env] ?? "" : read(`@td(${alias}.email)`);
    const pwdOk = entry.password_env ? !!process.env[entry.password_env] : secretSet(read(`@td(${alias}.password)`));
    if (!email || !pwdOk) {
      const vars = [entry.email_env && !email ? entry.email_env : null, entry.password_env && !pwdOk ? entry.password_env : null].filter(Boolean).join(", ");
      out.push({ id: `persona:${alias}`, status: "WARN", found: `${!email ? "no email" : "no password"} for ${alias} on ${env}${vars ? ` (${vars})` : ""} — ${where}`, who: "you", do: `set ${vars || "the persona's credentials"} in .env.local (the team secret store has the values); never commit a password`, diagnose: [], cases: [...cases] });
      continue;
    }
    if (!token || !c.backUrl) { out.push({ id: `persona:${alias}`, status: "UNKNOWN", found: `${email}: account state not checked (no admin token) — ${where}`, who: "you", do: `fix the admin credentials for ${env}`, diagnose: [] }); continue; }
    const { user: u, status } = await lookupAccount(c, token, email);
    // Not found by user name or by the user-name search: the account may still exist under another user name. UNKNOWN —
    // a WARN here would skip every case of the persona on a guess.
    if (!u && status === 200) { out.push({ id: `persona:${alias}`, status: "UNKNOWN", found: `${email}: no account with this user name — its user name may differ from the email; not checked further — ${where}`, who: "you", do: `check in Admin › Security › Users that ${email} exists on ${env}; if it does not, provision it (/qa-seed-data users) or point ${alias} at an account the env has`, diagnose: [] }); continue; }
    // A failed read (401/5xx/network) says nothing about the account: UNKNOWN, so no case is skipped on it.
    if (!u && status !== 200) { out.push({ id: `persona:${alias}`, status: "UNKNOWN", found: `${email}: account lookup failed (HTTP ${status}) — ${where}`, who: "me", do: `re-run the pre-flight; if it repeats, check the admin credentials for ${env}`, diagnose: [] }); continue; }
    const problems = accountProblems(u, status);
    out.push(problems.length
      ? { id: `persona:${alias}`, status: "WARN", found: `${email}: ${problems.join("; ")} — ${where}`, who: "me, with OK",
          do: !u ? `provision the account on ${env} (/qa-seed-data users), or point ${alias} at an account this env has in test-data/aliases.${env}.json — then re-run` : `reset the account on ${env} (unlock / set a new password from .env.local), then re-run`, diagnose: [], cases: [...cases] }
      : { id: `persona:${alias}`, status: "OK", found: `${email} — ${where}`, who: null, do: null, diagnose: [] });
  }
  return out;
}

/**
 * The lane accounts the runners actually sign in with: test-data/users/agent-user-pool.csv, one row per slot
 * (personal + B2B). A missing or locked slot account sends that lane's runner to the config.js personas
 * (test-runner-agent Phase 1) — two lanes on one persona collide, which reads as product failures. A WARN, not a
 * BLOCK: the run still works, and stopping it would hide the cases that are fine.
 */
export async function laneAccountChecks(root: string, env: string, c: EnvCoords, token: AdminAuth | null, slots = 3): Promise<Check[]> {
  const p = join(root, "test-data/users/agent-user-pool.csv");
  if (!existsSync(p)) return [];
  const rows = parseCsv(readFileSync(p, "utf-8").replace(/^﻿/, ""), { columns: true, skip_empty_lines: true, relax_column_count: true }) as Record<string, string>[];
  const out: Check[] = [];
  const lanePersona = activePersonaSet({ root });
  let usable = 0, checked = 0;
  const unsure: string[] = [];
  for (const r of rows.filter((x) => /^[0-9]+$/.test(x.slot) && Number(x.slot) <= slots)) {
    const bad: string[] = [];
    for (const [kind, orig] of [["personal", r.personal_email], ["b2b", r.b2b_email]] as const) {
      if (!orig) continue;
      // Under a wave's persona set the runner signs in as the slot's clone (persona-sets.mjs): check that one.
      const email = lanePersona ? cloneLogin(orig, lanePersona.set) : orig;
      if (!token || !c.backUrl) return [{ id: "lanes:accounts", status: "UNKNOWN", found: "lane accounts not checked (no admin token)", who: "you", do: `fix the admin credentials for ${env}`, diagnose: [] }];
      const { user, status } = await lookupAccount(c, token, email);
      if (!user && status !== 200) return [{ id: "lanes:accounts", status: "UNKNOWN", found: `lane accounts not checked: lookup of ${email} failed (HTTP ${status})`, who: "me", do: `re-run the pre-flight; if it repeats, check the admin credentials for ${env}`, diagnose: [] }];
      if (!user) { unsure.push(`${kind} ${email}`); continue; }
      const pr = accountProblems(user, status);
      if (pr.length) bad.push(`${kind} ${email}: ${pr.join("; ")}`);
    }
    checked++;
    if (bad.length) out.push({ id: `lane-account:slot${r.slot}`, status: "WARN", found: `slot ${r.slot} (${r.server_name}): ${bad.join(" · ")}`, who: "me, with OK",
      do: `provision or reset the slot account on ${env} (npm run seed:company-users / /qa-seed-data users); until then this lane's runner falls back to the config.js personas`, diagnose: ["node scripts/seed-data/validate-credentials.mjs"] });
    else usable++;
  }
  if (checked && !usable) out.push({ id: "lane-accounts", status: "WARN", found: `no lane slot account is usable on ${env}: every lane falls back to the config.js personas, so parallel lanes share accounts`, who: "me, with OK", do: `seed the slot accounts on ${env} (npm run seed:company-users) before running more than one lane`, diagnose: [] });
  if (unsure.length) out.push({ id: "lane-accounts:unresolved", status: "UNKNOWN", found: `not found by user name on ${env}: ${unsure.join(", ")} — the user name may differ from the email`, who: "you", do: `check those accounts in Admin › Security › Users on ${env}`, diagnose: [] });
  if (checked && usable === checked && !unsure.length) out.push({ id: "lane-accounts", status: "OK", found: `${checked} lane slot(s) usable on ${env}`, who: null, do: null, diagnose: [] });
  return out;
}

/** The env's block of vc-deploy-dev `infra/environments.yml`, flattened to dotted keys. */
export async function readDeployYml(c: EnvCoords): Promise<Map<string, string> | { unknown: string }> {
  setToken(process.env.GIT_TOKEN || process.env.GITHUB_TOKEN || process.env.GITHUB_PERSONAL_ACCESS_TOKEN);
  const j = await ghJson(`https://api.github.com/repos/${c.deployOwner}/${c.deployRepo}/contents/infra/environments.yml?ref=${encodeURIComponent(c.branch)}`).catch(() => null);
  if (!j?.content) return { unknown: `infra/environments.yml not readable at ${c.deployRepo}@${c.branch}` };
  let doc: unknown;
  // Real files carry duplicated keys (commented-out alternatives left in place); the deploy tooling reads the last one.
  try { doc = parseYaml(Buffer.from(j.content, "base64").toString("utf8"), { uniqueKeys: false }); } catch (e) { return { unknown: `infra/environments.yml does not parse: ${(e as Error).message.split("\n")[0]}` }; }
  const list = Array.isArray(doc) ? doc : [doc];
  const block = list.find((e: any) => e?.name === c.branch) ?? (list.length === 1 ? list[0] : null);
  if (!block) return { unknown: `no environment named ${c.branch} in infra/environments.yml` };
  const flat = new Map<string, string>();
  const walk = (o: unknown, pre: string) => {
    if (o !== null && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, pre ? `${pre}.${k}` : k);
    else flat.set(pre, String(o));
  };
  walk(block, "");
  return flat;
}

const norm = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v.trim().toLowerCase() : JSON.stringify(v).toLowerCase());
export function meets(r: Requirement, value: unknown, present: boolean): boolean {
  if (r.allowedIncludes) return present && Array.isArray(value) && r.allowedIncludes.every((v) => (value as unknown[]).map(norm).includes(norm(v)));
  if (r.equals !== undefined) return present && norm(value) === norm(r.equals);
  if (r.notEquals !== undefined) return !present || norm(value) !== norm(r.notEquals);
  if (r.nonEmpty || r.prefix) return present && norm(value) !== "" && norm(value) !== "[]" && norm(value) !== "null";
  return present;
}
const want = (r: Requirement) => r.allowedIncludes ? `to offer ${r.allowedIncludes.map((v) => JSON.stringify(v)).join(", ")}` : r.equals !== undefined ? `= ${JSON.stringify(r.equals)}` : r.notEquals !== undefined ? `≠ ${JSON.stringify(r.notEquals)}` : "set";

export async function declaredChecks(env: string, c: EnvCoords, token: AdminAuth | null, reqs: { suite: string; r: Requirement }[], root: string = process.cwd()): Promise<Check[]> {
  if (!reqs.length) return [];
  const storeId = process.env.STORE_ID || "B2B-store";
  const auth = token ? { ...token.headers, "Content-Type": "application/json" } : null;
  const getJson = async (url: string, init?: RequestInit) => {
    if (!auth || !c.backUrl) return null;
    try { const r = await fetch(`${c.backUrl}${url}`, { headers: auth, ...init }); return r.status === 200 ? await r.json() : null; } catch { return null; }
  };
  // A setting read keeps its status: 404 means the setting is absent, anything else but 200 means unknown.
  const getSetting = async (name: string): Promise<{ status: number; body: any }> => {
    if (!auth || !c.backUrl) return { status: -1, body: null };
    try { const r = await fetch(`${c.backUrl}/api/platform/settings/${encodeURIComponent(name)}`, { headers: auth }); return { status: r.status, body: r.status === 200 ? await r.json().catch(() => null) : null }; } catch { return { status: -1, body: null }; }
  };
  const kinds = new Set(reqs.map((x) => x.r.kind));
  const store = kinds.has("storeSetting") || kinds.has("storeLanguage") || kinds.has("storeCurrency")
    ? await getJson(`/api/stores/${encodeURIComponent(storeId)}`) : null;
  const payments = kinds.has("paymentMethod") ? await getJson(`/api/payment/search`, { method: "POST", body: JSON.stringify({ storeId, take: 100 }) }) : null;
  const yml = kinds.has("deployConfig") || kinds.has("uploadScope") ? await readDeployYml(c) : null;
  const platform = new Map<string, unknown>();

  // One row per distinct requirement; the suites and cases that need it are listed together.
  const groups = new Map<string, { r: Requirement; suites: Set<string>; cases: Set<string> }>();
  for (const { suite, r } of reqs) {
    const k = `${r.kind}:${r.name}:${want(r)}`;
    const g = groups.get(k) ?? { r, suites: new Set<string>(), cases: new Set<string>() };
    g.suites.add(suite);
    for (const cid of r.cases ?? []) g.cases.add(`${suite}/${cid}`);
    if (r.level === "block") g.r = { ...g.r, level: "block" };
    groups.set(k, g);
  }
  const out: Check[] = [];
  for (const [, g] of groups) {
    const r = g.r;
    let value: unknown, present = false, unknown: string | null = null, where = "";
    if (r.kind === "contract") {
      const cases = g.cases.size ? ` — ${count(g.cases)}: ${bySuite(g.cases)}` : ` — suites ${[...g.suites].join(", ")}`;
      const res = checkContract(root, env, r.name);
      const fixC = CONTRACTS[r.name]?.refresh ?? "";
      const id = `req:contract:${r.name}`;
      if (res.unknown) out.push({ id, status: "UNKNOWN", found: `${r.name}: not checked (${res.unknown})${cases}`, who: "you", do: `make the check runnable (admin credentials in the env files) and re-run`, diagnose: [] });
      else if (res.ok) out.push({ id, status: "OK", found: `${r.name}: ${res.detail}${cases}`, who: null, do: null, diagnose: [] });
      else out.push({ id, status: r.level === "block" ? "BLOCK" : "WARN", found: `${r.name}: ${res.detail} — ${r.why}${cases}`, who: "me, with OK",
        do: `${fixC} (rewrites the tracked snapshot), then re-read every case that asserts a changed tool, argument or scope before running`, diagnose: [], cases: [...g.cases] });
      continue;
    }
    if (r.kind === "storeSetting") {
      if (!store) unknown = `store ${storeId} not readable (admin token?)`;
      else { const s = (store.settings ?? []).find((x: any) => x.name === r.name); present = !!s; value = s ? s.value ?? s.defaultValue : undefined; where = `store ${storeId}`; }
    } else if (r.kind === "storeLanguage" || r.kind === "storeCurrency") {
      // The store's own lists: a case that opens /pt/… or picks PTS in the currency selector needs them offered,
      // or it waits on a 404 page / a missing menu item and times out (stable-16 W6: LAYOUT-STR-002, CNT-005).
      if (!store) unknown = `store ${storeId} not readable (admin token?)`;
      else {
        const list: string[] = (r.kind === "storeLanguage" ? store.languages : store.currencies) ?? [];
        const target = r.name.toLowerCase();
        present = list.some((x) => { const v = String(x).toLowerCase(); return v === target || (r.kind === "storeLanguage" && !target.includes("-") && v.split("-")[0] === target); });
        value = list.join(", ") || "(none)";
        where = `store ${storeId} ${r.kind === "storeLanguage" ? "languages" : "currencies"}`;
      }
    } else if (r.kind === "platformSetting") {
      if (!platform.has(r.name)) platform.set(r.name, await getSetting(r.name));
      const got: any = platform.get(r.name), s = got?.body ?? null;
      if (!auth) unknown = "no admin token";
      else if (got?.status !== 200 && got?.status !== 404) unknown = `platform setting ${r.name} not readable (HTTP ${got?.status})`;
      else { present = !!s; value = s ? (r.allowedIncludes ? s.allowedValues ?? [] : s.value ?? s.defaultValue) : undefined; where = r.allowedIncludes ? "platform, allowed values" : "platform"; }
    } else if (r.kind === "paymentMethod") {
      if (!payments) unknown = `payment methods of ${storeId} not readable`;
      else { const m = (payments.results ?? []).find((x: any) => x.code === r.name); present = !!m; value = m ? m.isActive : undefined; where = `store ${storeId} payment methods (isActive)`; }
    } else if (yml instanceof Map) {
      where = `vc-deploy-dev ${c.branch} infra/environments.yml`;
      if (r.kind === "uploadScope") {
        const scopes = [...yml].filter(([k]) => /^platform\.config\.FileUpload__Scopes__\d+__Scope$/.test(k)).map(([, v]) => v);
        present = scopes.includes(r.name); value = scopes.join(", ") || "(none)";
      } else if (r.prefix) {
        const hits = [...yml].filter(([k]) => k.startsWith(r.name)).map(([, v]) => v);
        present = hits.length > 0; value = hits.join(", ");
      } else { present = yml.has(r.name); value = yml.get(r.name); }
    } else if (yml) {
      unknown = yml.unknown;
    }
    const cases = g.cases.size ? ` — ${count(g.cases)}: ${bySuite(g.cases)}` : ` — suites ${[...g.suites].join(", ")}`;
    const dup = [...groups.values()].filter((x) => x.r.kind === r.kind && x.r.name === r.name).length > 1;
    const id = `req:${r.kind}:${r.name}${dup ? `:${want(r)}` : ""}`;
    if (unknown) { out.push({ id, status: "UNKNOWN", found: `${r.name}: not checked (${unknown})${cases}`, who: "you", do: "make it readable (admin credentials / GIT_TOKEN) and re-run", diagnose: [] }); continue; }
    const listKind = r.kind === "uploadScope" || r.kind === "storeLanguage" || r.kind === "storeCurrency";
    const ok = listKind ? present : meets(r, value, present);
    const shown = r.kind === "uploadScope" ? `scopes: ${value}`
      : r.kind === "storeLanguage" ? `languages: ${value}`
      : r.kind === "storeCurrency" ? `currencies: ${value}`
      : present ? `${r.name} = ${JSON.stringify(value)}` : `${r.name} not set`;
    const needs = r.kind === "uploadScope" ? `scope "${r.name}"`
      : r.kind === "storeLanguage" ? `language "${r.name}"`
      : r.kind === "storeCurrency" ? `currency "${r.name}"`
      : want(r);
    const absent = r.allowedIncludes && Array.isArray(value) ? r.allowedIncludes.filter((v) => !(value as unknown[]).map(norm).includes(norm(v))) : [];
    if (ok) { out.push({ id, status: "OK", found: `${shown} (${where})${cases}`, who: null, do: null, diagnose: [] }); continue; }
    const fix = r.kind === "storeSetting" ? `set ${r.name} ${want(r)} on store ${storeId} (Admin › Stores › ${storeId} › Settings) — a shared-env write`
      : r.kind === "platformSetting" && absent.length ? `add ${absent.map((v) => JSON.stringify(v)).join(", ")} to the allowed values of ${r.name} (Admin › Settings, or PUT /api/platform/settings with the full list) — a shared-env write`
      : r.kind === "platformSetting" ? `set ${r.name} ${want(r)} (Admin › Settings) — a shared-env write`
      : r.kind === "paymentMethod" ? `activate ${r.name} on store ${storeId} (Admin › Stores › ${storeId} › Payment methods), with a working sandbox configuration`
      : r.kind === "storeLanguage" ? `add ${r.name} to the languages of store ${storeId} (Admin › Stores › ${storeId}) — a shared-env write; the storefront needs its locale bundle too`
      : r.kind === "storeCurrency" ? `add ${r.name} to the currencies of store ${storeId} (Admin › Stores › ${storeId}) and give it a price list — a shared-env write`
      : `TEST_ENV=${env} npm run deploy:env-config -- --env ${env} --apply — opens ONE vc-deploy-dev PR to ${c.branch} with the value copied from vcst-qa / vcptcore-qa; you merge it (merging deploys)`;
    out.push({ id, status: r.level === "block" ? "BLOCK" : "WARN", found: `${shown}, needs ${needs} (${where}): ${r.why}${cases}`,
      who: "me, with OK", do: fix, diagnose: [], cases: [...g.cases] });
  }
  return out;
}

/**
 * The admin credential, checked once. A refused API key falls back to the password, as probeLiveModules does. A
 * dropped connection or a 5xx is retried once (a busy stand, 2026-10-20); a 400/401 never is — a second failed
 * password sign-in counts toward the shared admin's lockout.
 */
async function adminAuth(c: EnvCoords): Promise<AdminAuth | null> {
  for (let i = 0; i < 2; i++) {
    const p = await probeAdminToken(c);
    if (p.token?.via === "api-key") {
      const r = await fetch(`${c.backUrl}/api/platform/modules`, { headers: p.token.headers }).catch(() => null);
      // No answer is not a refusal: keep the key (its reads then come back UNKNOWN) rather than spend a password sign-in.
      if (!r || (r.status !== 401 && r.status !== 403)) return p.token;
      return (await probeAdminToken({ ...c, apiKey: undefined })).token;
    }
    if (p.token) return p.token;
    if (p.status !== "network" && !(typeof p.status === "number" && p.status >= 500)) return null;
  }
  return null;
}

/** All case-level checks for the selected suites. Read-only. */
export async function requirementChecks(o: { root: string; env: string; suites: SuiteFile[]; exclusive?: boolean }): Promise<Check[]> {
  const reqFile = loadRequirements(o.root);
  const needs = collectCaseNeeds(o.root, o.suites);
  let c: EnvCoords | null = null, token: AdminAuth | null = null;
  // probeCoords, as the rest of the pre-flight: a .env.local ADMIN/BACK_URL override pairs with its own password.
  const checks: Check[] = [];
  try { c = probeCoords(o.env); } catch (e) { checks.push({ id: "case-needs:env", status: "UNKNOWN", found: `${o.env}: stand coordinates not resolved (${(e as Error).message}) — personas, lane accounts and declared settings were not checked`, who: "you", do: `fix the env files for ${o.env} (npm run env:check)`, diagnose: [] }); }
  if (c) token = await adminAuth(c);
  for (const s of needs.unreadable) checks.push({ id: `case-needs:${s}`, status: "UNKNOWN", found: `suite ${s}: CSV not readable, its personas and fixtures were not checked`, who: "me", do: "npm run suites:lint", diagnose: [] });
  const installed = c && reqFile.personas ? await installedModules(c, token) : null;
  checks.push(...fixtureChecks(o.root, o.env, needs.refs, { reqs: reqFile.personas, installed }));
  checks.push(...generatedFixtureChecks(o.root, needs.generated));
  checks.push(...exclusiveChecks(needs.exclusive, o.exclusive === true));
  if (c) checks.push(...await laneAccountChecks(o.root, o.env, c, token));
  if (c) checks.push(...await personaChecks(o.root, o.env, c, token, needs.personas, { reqs: reqFile.personas, installed }));
  const declared = o.suites.flatMap((s) => (reqFile.suites[s.id] ?? []).map((r) => ({ suite: s.id, r })));
  if (c) checks.push(...await declaredChecks(o.env, c, token, declared, o.root));
  return checks;
}
