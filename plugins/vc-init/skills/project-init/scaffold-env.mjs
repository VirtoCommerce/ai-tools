#!/usr/bin/env node
/**
 * skills/project-init/scaffold-env.mjs
 *
 * Writes a COMMENTED `.env.<env>` TEMPLATE (Bucket #2 — committed, NON-secret) after
 * the /project-init interview asks only the environment NAME. There is no value
 * form: the operator fills the placeholders this script emits, each preceded by a
 * comment saying WHAT it is and an example / WHERE it comes from. verify-access.mjs
 * then confirms the filled values. Its sibling scaffold-secrets.mjs does the same
 * for the secret `.env.local`.
 *
 * Keys marked `scope: "project"` (the tracker / code-host connection — the same for every
 * environment) go to `.env.local` instead, once, and never into `.env.<env>`. Before writing,
 * a project onboarded with them in `.env.<env>` has them moved over (lib/project-env.mjs) —
 * except where the team keeps them in its git-tracked env files: then the new env file gets a
 * copy of the shared value (else that env would have none) and the run says so by name. A key
 * in `.env.defaults` (read by every env) is never written anywhere.
 *
 * Fields are topology-driven (flags below) and limited to what the plugin needs to
 * run (config.js core-required non-secrets + the tracker connection); everything is an
 * empty placeholder. The test accounts' logins (ADMIN, USER_EMAIL) are NOT written here:
 * they live in the test-account store beside their passwords (scaffold-secrets.mjs).
 *
 * IDEMPOTENT: appends only the keys not already present (a line matching `^KEY=`),
 * so a re-run never clobbers values the operator has filled.
 *
 * Usage:
 *   node skills/project-init/scaffold-env.mjs --env myqa --tracker jira --print
 *   node skills/project-init/scaffold-env.mjs --env acme --tracker azure
 *
 * Flags: --env <name> (required), --tracker jira|azure, --project-type
 *        platform|client, --client-vcs github|azure-repos, --contribution-mode
 *        fork|direct, --out <path> (default .env.<env>), --print,
 *        --primary (make this env the default in .env.test-env even when others exist),
 *        --no-default (leave .env.test-env to default-env.mjs, which /project-init runs afterwards).
 *
 * Then `.env.test-env` (`TEST_ENV=<env>`, gitignored) when the project has none and this is its only env
 * (or --primary): written / kept / skipped, never overwritten (lib/test-env-selector.mjs).
 *
 * For --project-type client with --client-vcs github it also emits CLIENT_REPO_ORG
 * (the GitHub org owning the client's custom repos) as a fillable placeholder, so that
 * free-text value lives in this ONE file — never a chat question. For --client-vcs
 * azure-repos it is NOT emitted: the client org is already ADO_ORG/ADO_PROJECT.
 *
 * The upstream FORK account is deliberately NOT a placeholder — it is the owner of the
 * GitHub fix token / gh session, which gen-profile derives (GET /user) at step 4, and
 * the fix pipeline auto-creates the fork under it (`gh repo fork`). No manual entry.
 */
import { readFileSync, writeFileSync, existsSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { resolveOutPath, outputRoot } from "./lib/paths.mjs";
// Protect BEFORE creating. gen-mcp's .gitignore block only ran at §7, so every file created
// earlier in the flow existed un-ignored until then (VCST-5774 review #4). Idempotent — the four
// writers all call it, and only the first one actually appends.
import { ensureProjectIgnores, ignoreFile } from "./lib/gitignore.mjs";
import { isHostGoverned } from "./lib/governance.mjs";
import { describeSelector, ensureTestEnvSelector } from "./lib/test-env-selector.mjs";
import { LOCAL_FILE, LOCAL_HEADER, LOCAL_HEADER_HOST, LOCAL_SECTION, envHeader, describeMove, envSuffixesIn, keyComment, keySuffixes, moveProjectKeys, readKey, serializeValue } from "./lib/project-env.mjs";

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const k = argv[i].slice(2);
    const n = argv[i + 1];
    if (n === undefined || n.startsWith("--")) a[k] = true;
    else { a[k] = n; i++; }
  }
  return a;
}
function fail(msg) { console.error(`[scaffold-env] ${msg}`); process.exit(1); }
function readJsonOrNull(p) { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } }

// key → { def?, type?, warnOnPath?, what, where }.  include() gates topology-specific keys.
//
// `type` + the ABSENCE of `def` make this table the SINGLE SOURCE OF TRUTH for what
// normalize-env.mjs must check after the operator fills the file (VCST-5582 B):
//   type "url"       — needs an http(s) scheme; all trailing slashes are stripped (a stray `/`
//                      turns every runtime `${BACK_URL}/api/...` template into `//api/...`).
//   type "ado-slug"  — a bare Azure DevOps org/project name, never a URL.
//   no `def`         — the operator MUST fill it; still empty ⇒ a hard failure.
//   warnOnPath       — a path component on this URL is almost certainly a paste mistake.
//   scope "project"  — the same for every environment: written to `.env.local`, not `.env.<env>`.
export const CATALOG = [
  // ENV_RISK is not scaffolded: config.js defaults it to `test`, and nothing in the plugins branches on
  // it beyond a warning. An operator who points a project at a production stand adds
  // `ENV_RISK=production` by hand, and /qa-investigate then keeps reproduction read-only.
  ["FRONT_URL",        { include: () => true, type: "url", warnOnPath: true,
    what: "Storefront URL.", where: "e.g. https://storefront.example.com" }],
  ["BACK_URL",         { include: () => true, type: "url", warnOnPath: true,
    what: "Admin SPA / platform URL.", where: "e.g. https://platform.example.com" }],
  ["STORE_ID",         { include: () => true, optional: true,
    what: "Primary store identifier — leave EMPTY to detect it from FRONT_URL.", where: "fill it only if detection fails: Platform → Stores, e.g. B2B-store." }],
  // The built-in test accounts' logins are fields of the test-account store now (test-accounts.local.json,
  // scaffold-secrets.mjs writes them), never a line here. Kept in the CATALOG, never emitted (`store: true`), so
  // normalize-env still checks the line a not-yet-migrated .env.<env> carries (creds-to-store.mjs moves it).
  ["ADMIN",            { def: "admin", store: true, include: () => false,
    what: "Admin login (identifier, NOT the password).", where: "usually 'admin'." }],
  ["USER_EMAIL",       { store: true, include: () => false,
    what: "Storefront test-user email.", where: "an existing storefront TEST account." }],
  ["JIRA_BASE_URL",    { include: (o) => o.tracker === "jira", type: "url", scope: "project",
    // No warnOnPath: a self-hosted Jira Server can legitimately live at https://host/jira.
    what: "Jira base URL.", where: "e.g. https://acme.atlassian.net" }],
  ["JIRA_PROJECT_KEY", { include: (o) => o.tracker === "jira", scope: "project",
    what: "Jira project key for bug filing.", where: "e.g. VCST." }],
  ["JIRA_EMAIL",       { include: (o) => o.tracker === "jira", scope: "project",
    what: "Jira login email: the account the API token belongs to. Jira Cloud accepts a token only together with this email (identifier, not a secret).",
    where: "the Atlassian account email you create the API token under." }],
  // Emitted for Azure Boards (tracker) OR an Azure Repos code host — a Jira + azure-repos
  // client still needs ADO_ORG/ADO_PROJECT (discover-repos scan + the client checkout read
  // them, and it is the client org for routing). Mirrors ADO_PAT's gate in scaffold-secrets.
  ["ADO_ORG",          { include: (o) => o.tracker === "azure" || o.clientVcs === "azure-repos", type: "ado-slug", scope: "project",
    what: "Azure DevOps organization.", where: "dev.azure.com/<org> → just the <org> part." }],
  ["ADO_PROJECT",      { include: (o) => o.tracker === "azure" || o.clientVcs === "azure-repos", type: "ado-slug", scope: "project",
    what: "Azure DevOps project (Boards / Repos).", where: "the project holding your work items / repos." }],
  // Only for a GitHub-hosted client: the client org is a distinct GitHub namespace.
  // For azure-repos it is redundant with ADO_ORG/ADO_PROJECT, so it is NOT emitted.
  ["CLIENT_REPO_ORG",  { include: (o) => o.projectType === "client" && o.clientVcs === "github", scope: "project",
    what: "GitHub org that owns your CUSTOM/client repos (modules, theme, storefront fork).",
    where: "e.g. acme-corp — routes client bugs to your repos (gen-profile --client-org)." }],
];

function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = args.env;
  if (!env || typeof env !== "string") fail("missing --env <name>.");
  if (!/^[a-z0-9_]+$/.test(env)) fail(`invalid --env "${env}". Must match [a-z0-9_]+ (underscores, no hyphens).`);

  const opts = {
    tracker: args.tracker || "jira",
    projectType: args["project-type"] || "platform",
    contributionMode: args["contribution-mode"] || "fork",
    clientVcs: args["client-vcs"] || "github",
    // A host-governed project has no built-in ADMIN / USER: its test users take the host's password
    // slots (add-user.mjs), so a login here would point at a password that exists nowhere.
    hostGoverned: isHostGoverned(readJsonOrNull(process.env.PROJECT_PROFILE_PATH || join(outputRoot(), "project-profile.json"))),
  };
  // Default output → the deployment project (process.cwd()); config.js dotenv-loads
  // `.env.${env}` relative to cwd, so this must land there. --out still overrides.
  const outPath = resolveOutPath(args.out, `.env.${env}`);
  const localPath = join(dirname(outPath), LOCAL_FILE);
  const ignored = ensureProjectIgnores(outputRoot());
  if (ignored.length) console.log(`[scaffold-env] ${ignoreFile(outputRoot())} += ${ignored.join(", ")}`);

  // A project onboarded before the split keeps its tracker connection in every .env.<env>: move it first,
  // so the checks below see where it lives now and nothing is emitted twice.
  const move = moveProjectKeys(dirname(outPath), CATALOG.filter(([, m]) => m.scope === "project"));
  for (const line of describeMove(move)) console.log(`[scaffold-env] ${line}`);

  const existing = existsSync(outPath) ? readFileSync(outPath, "utf-8") : "";
  const existingLocal = existsSync(localPath) ? readFileSync(localPath, "utf-8") : "";
  // `.env.defaults` fills every env's gaps: a project key there already serves this env, so no file gets a copy.
  const defaultsPath = join(dirname(outPath), ".env.defaults");
  const existingDefaults = existsSync(defaultsPath) ? readFileSync(defaultsPath, "utf-8") : "";
  const copied = [];

  const SUFFIX = env.toUpperCase();
  const envSuffixes = envSuffixesIn(dirname(outPath), env);
  const emitted = [];
  const skipped = [];
  const blocks = [];
  const localBlocks = [];
  for (const [key, meta] of CATALOG) {
    if (!meta.include(opts)) continue;
    const project = meta.scope === "project";
    // Same line shapes the move and dotenv accept (`export KEY=`, `KEY =`), not just a bare `KEY=`.
    if (readKey(project ? existingLocal : existing, key) !== null) { skipped.push(key); continue; }
    if (project && readKey(existingDefaults, key) !== null) { skipped.push(`${key} (.env.defaults)`); continue; }
    // A conflicting key is still in the env files: never add a third copy next to it.
    if (project && move.conflicts.some((c) => c.key === key)) { skipped.push(key); continue; }
    // The team keeps this key in its committed env files: this env file gets it beside them, with the
    // shared value — never .env.local, which loads last and would override every env with a copy.
    const kept = project && move.kept.find((k) => k.key === key);
    if (kept) {
      if (readKey(existing, key) !== null) { skipped.push(key); continue; }
      blocks.push(keyComment(key, meta) + `${key}=${serializeValue(kept.value) ?? ""}\n`);
      emitted.push({ key, name: key, file: "", filled: kept.value !== "" });
      copied.push({ key, from: kept.in });
      continue;
    }
    // Kept per env (`KEY_<ENV>`, one tracker per stand): this env gets its own suffixed line, never a bare
    // empty one that would fail normalize-env for every env.
    const suffixes = project ? keySuffixes(existingLocal, key, envSuffixes) : [];
    if (suffixes.includes(SUFFIX)) { skipped.push(`${key}_${SUFFIX}`); continue; }
    const name = suffixes.length ? `${key}_${SUFFIX}` : key;
    (project ? localBlocks : blocks).push(keyComment(name, meta) + `${name}=${meta.def || ""}\n`);
    emitted.push({ key, name, file: project ? LOCAL_FILE : "" });
  }

  if (localBlocks.length) {
    // The section a move just opened (or an earlier run wrote) is reused, never repeated.
    const header = !existingLocal ? (opts.hostGoverned ? LOCAL_HEADER_HOST : LOCAL_HEADER)
      : existingLocal.includes(LOCAL_SECTION) ? "\n"
      : `\n${LOCAL_SECTION}\n`;
    const added = (existingLocal && !existingLocal.endsWith("\n") ? "\n" : "") + header + localBlocks.join("\n");
    // Keep the file's own line endings: an operator's editor may have saved it CRLF.
    writeFileSync(localPath, existingLocal + (existingLocal.includes("\r\n") ? added.replace(/\n/g, "\r\n") : added));
    console.log(`[scaffold-env] wrote ${localPath} (project settings, shared by every env)`);
  }

  if (blocks.length) {
    const header = existing
      ? `\n# === /project-init placeholders (${env}) — fill in the values below ===\n`
      : envHeader(env, { hostGoverned: opts.hostGoverned });
    writeFileSync(outPath, existing + header + blocks.join("\n"));
  }

  console.log(`[scaffold-env] ${blocks.length ? "wrote" : "no new placeholders for"} ${outPath}`);
  // Requiredness is looked up by the CATALOG key; the file is only a label for the operator.
  const label = (e) => (e.file ? `${e.name} (${e.file})` : e.name);
  const optional = emitted.filter((e) => CATALOG.find(([n]) => n === e.key)?.[1].optional);
  const toFill = emitted.filter((e) => !optional.includes(e) && !e.filled);
  if (toFill.length) console.log(`[scaffold-env] to fill: ${toFill.map(label).join(", ")}`);
  if (optional.length) console.log(`[scaffold-env] may stay empty (detected): ${optional.map(label).join(", ")}`);
  if (skipped.length) console.log(`[scaffold-env] already present (kept): ${skipped.join(", ")}`);
  // Say it out loud: the new env file is one the team may commit, and these lines are project settings in it.
  for (const c of copied) {
    console.log(`[scaffold-env] copied ${c.key} into ${outPath} from the team's git-tracked ${c.from.join(", ")} — ` +
      "this project keeps it per env file, so this env needs its own line. To keep it in one place, move it to .env.defaults " +
      "(committed, read by every env) and delete it from the .env.<env> files.");
  }
  if (args.print && emitted.length) console.log(`[scaffold-env] placeholders emitted: ${emitted.length}`);

  // The project's default env, so a command run without one does not fall back to the built-in vcst.
  // Only beside the project's own env files: an --out elsewhere is not the project's env. /project-init
  // passes --no-default and runs default-env.mjs once every env of the run exists, so it can ASK.
  if (args["no-default"] !== true && dirname(outPath) === resolve(outputRoot())) {
    const selector = ensureTestEnvSelector(dirname(outPath), env, { primary: args.primary === true });
    for (const line of describeSelector(selector, env, { hostGoverned: opts.hostGoverned })) console.log(`[scaffold-env] ${line}`);
  }
}

// Run ONLY as a CLI. `normalize-env.mjs` imports CATALOG from here (it is the single source
// of truth for each key's type + requiredness), so importing this module must have no side
// effects — the repo's standard main-guard, same as discover-repos.mjs / ado.mjs.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
