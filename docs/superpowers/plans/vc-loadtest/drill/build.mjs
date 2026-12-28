#!/usr/bin/env node
// drill/build.mjs — build a "stale script" drill for /loadtest-script (README.md here).
//
// Takes the harness at a commit (PRISTINE: what the script should be for the storefront the walks recorded), applies
// a catalogue of known mutations (STALE: what an old script would hold), and lays out, under --out:
//   origin.git/          a bare repo: `main` = STALE (the base a sprint starts from), `pristine` = PRISTINE (the oracle)
//   harness/             a clone of it on main — the folder /loadtest-script works in (VC_FIX_HOME)
//   harness/test-results/<checkId>/har/   the walks (HAR + steps.json) copied from --hars, read-only source
//   expected.json        one entry per mutation: what the plugin must report and what the cycle must leave
// Nothing here touches a stand, GitHub or the source folders: the harness is read with `git archive`, the HARs copied.
//
//   node build.mjs --harness <git dir of vc-loadtests> [--ref origin/main] --hars <dir with GroupN.walkM.har> \
//                  --out <empty dir> [--only M1,M3]
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]]] : a), []));
for (const k of ["harness", "hars", "out"]) if (!args[k]) { console.error(`--${k} is required`); process.exit(2); }
const ref = args.ref || "origin/main";
const out = resolve(args.out);
const only = args.only ? new Set(args.only.split(",")) : null;
if (existsSync(out) && readdirSync(out).length) { console.error(`${out} is not empty`); process.exit(2); }
mkdirSync(out, { recursive: true });

const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const LT = "K6_Platform/load-tests";
const h = join(out, "harness");

// PRISTINE: the harness at --ref, as a fresh repo (the source may be a partial clone that cannot be cloned locally).
mkdirSync(h);
execFileSync("sh", ["-c", `git -C "${resolve(args.harness)}" archive "${ref}" | tar -x -C "${h}"`]);
const sourceSha = git(resolve(args.harness), "rev-parse", "--short", ref);
git(h, "init", "-q", "-b", "main");
git(h, "add", "-A");
git(h, "-c", "user.name=drill", "-c", "user.email=drill@local", "commit", "-qm", `pristine: vc-loadtests ${ref} ${sourceSha}`);
const pristine = git(h, "rev-parse", "HEAD");

// The mutations: each turns PRISTINE into what an older script held, and says what the cycle must do about it.
const file = (p) => join(h, LT, p);
const edit = (p, from, to, { all = false } = {}) => {
  const t = readFileSync(file(p), "utf8");
  const n = t.split(from).length - 1;
  if (n === 0 || (!all && n !== 1)) throw new Error(`${p}: expected ${all ? "≥1" : "exactly 1"} of ${JSON.stringify(from.slice(0, 60))}, found ${n}`);
  writeFileSync(file(p), all ? t.split(from).join(to) : t.replace(from, to));
};
const MUTATIONS = [
  {
    id: "M1", what: "GetMenu.graphql lost the childItems selection (the storefront added it later)",
    apply: () => edit("graphql/GetMenu.graphql", "      childItems {\n        title\n        url\n        __typename\n      }\n", ""),
    expect: { detect: { kind: "selection-set-changed", op: "GetMenu", fixability: "mechanical" }, after: "pristine" },
  },
  {
    id: "M2", what: "GetPushMessages.graphql declares a variable the storefront no longer does",
    apply: () => edit("graphql/GetPushMessages.graphql", "$first: Int)", "$first: Int, $legacyFilter: String)"),
    expect: { detect: { kind: "variables-changed", op: "GetPushMessages", fixability: "mechanical" }, after: "pristine" },
  },
  {
    id: "M3", what: "GetShortCart's variables() sends a key the storefront no longer sends",
    apply: () => edit("operations/store.ts", "currencyCode: b.currencyCode, userId: b.userId }; }\n  parse(d: ShortCartData)", "currencyCode: b.currencyCode, userId: b.userId, legacyFlag: true }; }\n  parse(d: ShortCartData)"),
    expect: { detect: { kind: "variables-changed", op: "GetShortCart", fixability: "mechanical" }, after: "pristine", markers: ["legacyFlag"] },
  },
  {
    id: "M4", what: "GetSlugInfo still under its old name GetSlugInformation (class, document, step map, thresholds)",
    apply: () => {
      edit("operations/catalog.ts", "super('GetSlugInfo')", "super('GetSlugInformation')");
      renameSync(file("graphql/GetSlugInfo.graphql"), file("graphql/GetSlugInformation.graphql"));
      edit("graphql/GetSlugInformation.graphql", "query GetSlugInfo(", "query GetSlugInformation(");
      edit("model.json", '"GetSlugInfo"', '"GetSlugInformation"', { all: true });
    },
    // A threshold follows the rename as a carried-over one (critical: thresholds); `_base` and `_headroom` keep the old
    // key, since a sprint branch may not change them (harness-rules.md) — the allowed differences.
    expect: { detect: { kind: "renamed", op: "GetSlugInfo", fixability: "mechanical" }, after: "pristine", markers: ["GetSlugInf"], allowedDiff: ["model.json: thresholds.*._carriedOver.GetSlugInfo", "model.json: thresholds.*._base.GetSlugInfo", "model.json: thresholds.*._base.GetSlugInformation", "model.json: thresholds.*._headroom.GetSlugInfo", "model.json: thresholds.*._headroom.GetSlugInformation"] },
  },
  {
    id: "M5", what: "Group1's home step lists GetOrders, which the storefront does not send there",
    apply: null, // set below: the first of four identical lists
    // Since 0.5.3: not removed automatically (no HAR proves the page has no such call — it may depend on data); the
    // dry-run names it as a step-map-only entry and the agent removes it after reading the page's code.
    expect: { detect: { kind: "removed", op: "GetOrders", group: "Group1", fixability: "mechanical", stepMapOnly: true }, after: "agent-wires", agentAfter: "pristine" },
  },
  {
    id: "M6", what: "the page header does not send GetSearchHistory (sign-in, order page): the storefront added it later",
    apply: () => {
      edit("pages/Page.ts", "api.send(ops.getSearchHistory, undefined); ", "");
      edit("model.json", '"GetCategory_Tree", "GetSearchHistory", "GetPushMessages"', '"GetCategory_Tree", "GetPushMessages"', { all: true });
    },
    // Wiring: fix leaves it; the agent wires it per commands/loadtest-script.md, after which the script is pristine.
    expect: { detect: { kind: "added", op: "GetSearchHistory", fixability: "wiring" }, after: "agent-wires", agentAfter: "pristine", markers: ["getSearchHistory", "GetSearchHistory"] },
  },
  {
    id: "M7", what: "SearchProducts_Block's form requires a sort the storefront's home block does not send",
    apply: () => {
      edit("operations/catalog.ts", "readonly form: InputForm = { empty: ['query', 'first', 'filter:productfamilyid'] };\n  constructor() { super('SearchProducts', 'Block'", "readonly form: InputForm = { filled: ['sort'], empty: ['query', 'first', 'filter:productfamilyid'] };\n  constructor() { super('SearchProducts', 'Block'");
      edit("operations/catalog.ts", "query: null, filter: inCatalog(s), first: null, after: '0', previousOutline: '' };", "query: null, sort: 'name:asc', filter: inCatalog(s), first: null, after: '0', previousOutline: '' };");
    },
    // A form too strict for the same work: F1 is a decision (the owner's), never an automatic change — and nothing
    // else may half-fix it (e.g. remove `sort` from variables() and leave a form the class no longer sends).
    expect: { markers: ["filled: ['sort']", "sort: 'name:asc', filter: inCatalog(s)"], detect: { detector: "F1", op: "SearchProducts", proposalForm: { filled: [], empty: ["filter:productfamilyid", "first", "query", "sort"] } }, after: "unchanged", note: "F1 stays a finding (the proposal also needs sort empty, to exclude the strict Block); the agent must see it is the same work and not wire it; the dry-run must still pass" },
  },
];
// M5 edits the first of four identical home lists (Group1's): `edit` with all:false would refuse, so do it here.
MUTATIONS.find((m) => m.id === "M5").apply = () => {
  const p = file("model.json");
  const t = readFileSync(p, "utf8");
  const from = '"home": ["InitializeApplication", "GetPageContext", "GetMenu", "GetShortCart", "GetCategory_Tree", "GetPage", "SearchProducts_Block"]';
  const i = t.indexOf(from);
  if (i === -1) throw new Error("model.json: Group1 home list not found");
  writeFileSync(p, t.slice(0, i) + from.replace('"SearchProducts_Block"]', '"SearchProducts_Block", "GetOrders"]') + t.slice(i + from.length));
};

const applied = [];
for (const m of MUTATIONS) {
  if (only && !only.has(m.id)) continue;
  m.apply();
  applied.push({ id: m.id, what: m.what, expect: m.expect });
}
git(h, "add", "-A");
git(h, "-c", "user.name=drill", "-c", "user.email=drill@local", "commit", "-qm", `stale: ${applied.map((m) => m.id).join(" ")}`);
const stale = git(h, "rev-parse", "HEAD");

// origin: main = STALE, pristine = PRISTINE; the working clone tracks it.
git(out, "init", "-q", "--bare", "-b", "main", "origin.git");
git(h, "remote", "add", "origin", join(out, "origin.git"));
git(h, "push", "-q", "origin", `${stale}:refs/heads/main`, `${pristine}:refs/heads/pristine`);
git(h, "fetch", "-q", "origin");
git(h, "branch", "-q", "--set-upstream-to=origin/main", "main");

// The walks: HAR + steps.json, copied into the check folder the runner opens.
const checkId = "chk-drill";
const harOut = join(h, "test-results", checkId, "har");
mkdirSync(harOut, { recursive: true });
for (const f of readdirSync(args.hars).filter((x) => /\.(har|steps\.json)$/.test(x))) cpSync(join(args.hars, f), join(harOut, f));
// node_modules for the typecheck, linked from the source harness when it has them (never copied, never committed).
const nm = join(resolve(args.harness), LT, "node_modules");
if (existsSync(nm)) execFileSync("ln", ["-sfn", nm, join(h, LT, "node_modules")]);
if (!readFileSync(join(h, ".gitignore"), "utf8").includes("test-results")) writeFileSync(join(h, ".git", "info", "exclude"), "test-results/\n.vc-loadtest/\nnode_modules\n");
else writeFileSync(join(h, ".git", "info", "exclude"), ".vc-loadtest/\nnode_modules\n");

writeFileSync(join(out, "expected.json"), `${JSON.stringify({ source: { ref, sha: sourceSha }, pristine, stale, checkId, hars: resolve(args.hars), mutations: applied }, null, 2)}\n`);
console.log(JSON.stringify({ out, pristine, stale, checkId, mutations: applied.map((m) => m.id) }));
