// scripts/reference/rules.mjs — what a sprint branch may change in harness v2 (knowledge/harness-rules.md, D-063,
// D-071), offline: classifyBranchDiff over fixtures/reference/rules/ (a base and one folder per variant holding only
// the files that differ), sprintCodeRefusals, checkOracle and the "harness is not v2" stop.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkOracle, classifyBranchDiff, LOAD_TESTS, notV2Reason, sprintCodeRefusals, zoneGrammarRefusals } from "../lib/branch-rules.mjs";
import { canonical, modelVersionInput } from "../../fixtures/reference/rules/base/lib/model.js";
import { removeVarKey, renameSuper } from "../script-check/fix.mjs";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference", "rules");
const FILES = ["model.json", "operations/catalog.ts", "pages/ProductPage.ts", "journeys/SearchJourney.ts"];
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const short = (v) => createHash("sha256").update(canonical(v), "utf8").digest("hex").slice(0, 8);
const versionsOf = (m) => ({ modelVersion: short(modelVersionInput(m)), profiles: Object.fromEntries(Object.keys(m.profiles).map((p) => [p, short(m.profiles[p])])) });
const baseText = (f) => readFileSync(join(FX, "base", f), "utf8");

/** The base's files and a variant's (its folder overrides the base file by file); `extra` adds raw entries. */
function classify(variant, { extra = {}, sprint = "26-25", versions = false } = {}) {
  const base = {};
  const branch = {};
  for (const f of FILES) {
    base[`${LOAD_TESTS}${f}`] = baseText(f);
    const over = variant ? join(FX, variant, f) : null;
    branch[`${LOAD_TESTS}${f}`] = over && existsSync(over) ? readFileSync(over, "utf8") : base[`${LOAD_TESTS}${f}`];
  }
  for (const [p, [b, h]] of Object.entries(extra)) { base[p] = b; branch[p] = h; }
  return classifyBranchDiff(base, branch, { sprint, versionsOf: versions ? versionsOf : null });
}
const types = (r) => [...new Set(r.changes.filter((c) => c.class === "critical").map((c) => c.critical))].sort();
const refusedFor = (r, re) => r.refusals.some((x) => re.test(x));
const mj = () => JSON.parse(baseText("model.json"));
const withModel = (m) => classify(null, { extra: { [`${LOAD_TESTS}model.json`]: [baseText("model.json"), JSON.stringify(m)] } });
/** A file of the sprint zone changed from the base's text to `after` (the base's own file, or a new one). */
const codeOf = (file, after) => classify(null, { extra: { [`${LOAD_TESTS}${file}`]: [existsSync(join(FX, "base", file)) ? baseText(file) : null, after] } });
const page = (body) => codeOf("pages/ProductPage.ts", baseText("pages/ProductPage.ts").replace("think.pause('productPage');", body));

export function cases() {
  const out = [];
  const same = classify(null);
  out.push(row("z1", "the base against itself: no change, no refusal", { changes: 0, refusals: 0 }, { changes: same.changes.length, refusals: same.refusals.length }));
  const ren = classify("rename-carried", { versions: true });
  out.push(row("z2", "rename + _carriedOver: no refusal; critical thresholds and comparability (modelVersion changes)", { refusals: [], types: ["comparability", "thresholds"], newHistoryLine: true }, { refusals: ren.refusals, types: types(ren), newHistoryLine: ren.versions?.newHistoryLine }));
  out.push(row("z3", "the carried thresholds are listed renamed — carried over, re-derive; the new operation without one", { renamed: ["GetStore→InitializeApplication", "Categories→GetCategory_Tree"], unjudged: ["GetPageContext"] }, { renamed: ren.thresholds.filter((t) => t.from).map((t) => `${t.from}→${t.op}`), unjudged: ren.newOps }));
  out.push(row("z4", "a rename without _carriedOver is refused", true, refusedFor(classify("rename-no-carry"), /renamed without _carriedOver/)));
  out.push(row("z5", "a new threshold number is refused: thresholds are derived", true, refusedFor(classify("new-number"), /thresholds are derived, never written by the script update/)));
  out.push(row("z6", "a methodology chance changed is refused, naming it", true, refusedFor(classify("probability"), /methodology\.chance\.openProductPage changed — in methodology a sprint branch may only ADD/)));
  const pause = classify("new-pause", { versions: true });
  out.push(row("z7", "a new methodology.think entry: critical load, an estimate, a new history line, no refusal", { refusals: [], types: ["comparability", "load"], pause: { name: "cartReview", min: 3, max: 6, estimate: true }, newHistoryLine: true }, { refusals: pause.refusals, types: types(pause), pause: (({ name, min, max, estimate }) => ({ name, min, max, estimate }))(pause.delays.find((d) => d.status === "new") || {}), newHistoryLine: pause.versions?.newHistoryLine }));
  out.push(row("z8", "an existing pause changed is refused", true, refusedFor(classify("old-pause"), /methodology\.think\.productPage changed/)));
  out.push(row("z9", "a change under .github/ is refused", true, refusedFor(classify(null, { extra: { ".github/workflows/main.yml": ["on: push", "on: workflow_dispatch"] } }), /never change on a sprint branch/)));
  out.push(row("z10", "a new host in operations/ is refused", true, refusedFor(classify("new-host"), /a new address on collector\.invalid/)));
  out.push(row("z11", "a read of __ENV in operations/ is refused (a name the file does not declare)", true, refusedFor(classify("new-env"), /operations\/catalog\.ts:7: the name __ENV, which the file does not declare/)));
  const pg = classify("page");
  out.push(row("z12", "a changed page: critical comparability, not refused", { refusals: [], types: ["comparability"], zones: ["pages"] }, { refusals: pg.refusals, types: types(pg), zones: pg.changes.map((c) => c.zone) }));
  out.push(row("z13", "a changed operation class: script, not critical", { refusals: [], types: [], classes: ["script"] }, (() => { const r = codeOf("operations/catalog.ts", baseText("operations/catalog.ts").replace("id: i.id }", "id: i.id, previousOutline: '' }")); return { refusals: r.refusals, types: types(r), classes: r.changes.map((c) => c.class) }; })()));
  const jn = classify("journey-number");
  out.push(row("z14", "a journey with a number and a numeric chance: both refused", { number: true, chance: true }, { number: refusedFor(jn, /the number 50 in a journey/), chance: refusedFor(jn, /chance\(50\) — rng\.chance\(\) takes a methodology\.chance value/) }));
  for (const [id, p] of [["z15", "lib/model.js"], ["z16", "main.ts"], ["z17", "core/ApiClient.ts"], ["z17b", "operations/GraphQLOperation.ts"]]) out.push(row(id, `${p} changed is refused (the harness's core)`, true, refusedFor(classify(null, { extra: { [`${LOAD_TESTS}${p}`]: ["a", "b"] } }), /the harness's core/)));
  out.push(row("z18", "another sprint's report folder is refused; its own is a report change", { other: true, own: ["report"] }, { other: refusedFor(classify(null, { extra: { [`${LOAD_TESTS}reports/26-24/decisions.json`]: [null, "{}"] } }), /only its own reports/), own: classify(null, { extra: { [`${LOAD_TESTS}reports/26-25/decisions.json`]: [null, "{}"] } }).changes.map((c) => c.zone) }));
  out.push(row("z19", "code in the report folder is refused", true, refusedFor(classify(null, { extra: { [`${LOAD_TESTS}reports/26-25/x.js`]: [null, "export {}"] } }), /holds no code/)));
  out.push(row("z20", "a model.json key outside the free ones (verdict) changed is refused with its key path", true, (() => { const m = mj(); m.verdict.minOrdersPct = 50; return refusedFor(withModel(m), /model\.json verdict\.minOrdersPct changed/); })()));
  out.push(row("z21", "a file of the old script (requests/, k6.config.js) is refused", { requests: true, config: true }, { requests: refusedFor(classify(null, { extra: { [`${LOAD_TESTS}requests/GetMe.js`]: [null, "export class GetMe {}"] } }), /old script \(v1\)/), config: refusedFor(classify(null, { extra: { [`${LOAD_TESTS}k6.config.js`]: [null, "export const conf = {};"] } }), /old script \(v1\)/) }));
  out.push(row("z22", "a new journey file: critical comparability", { refusals: [], zones: ["journeys"] }, (() => { const r = codeOf("journeys/CatalogJourney.ts", "import { Journey } from '../core/Journey.ts';\nexport class CatalogJourney extends Journey<any> { protected body(): void {} }\n"); return { refusals: r.refusals, zones: r.changes.map((c) => c.zone) }; })()));
  out.push(row("z25", "a k6 module imported in a page is refused, and its call names storefrontUrl", { k6: true, url: true }, (() => { const r = classify("k6-import"); return { k6: refusedFor(r, /imports k6\/http — the sprint zone never imports a k6 module/), url: refusedFor(r, /the property name storefrontUrl/) }; })()));
  out.push(row("z26", "imports: outside the zones (lib/), a package, a URL, a dynamic import — each refused; into core/ — not", { lib: true, pkg: true, url: true, dyn: true, core: [] }, (() => {
    const op = (line) => codeOf("operations/catalog.ts", `${line}\n${baseText("operations/catalog.ts")}`);
    return {
      lib: refusedFor(op("import { canonical } from '../lib/model.js';"), /imports only from operations\//),
      pkg: refusedFor(op("import x from 'lodash';"), /imports the package lodash/),
      url: refusedFor(op("import { textSummary } from 'https://jslib.k6.io/k6-summary/0.0.2/index.js';"), /no URL or built-in module/),
      dyn: refusedFor(op("export const m = import('./x.ts');"), /a dynamic import\(\)/),
      core: op("import type { Range } from '../core/types.ts';").refusals,
    };
  })()));
  out.push(row("z27", "the threshold of an operation the step map still sends is never removed", true, (() => { const m = mj(); delete m.thresholds["sprint-closed"].operations.GetMe; return refusedFor(withModel(m), /removed while the step map still sends GetMe/); })()));
  out.push(row("z28", "deleting a profile's whole operations object is judged like each removal (refused here)", true, (() => { const m = mj(); delete m.thresholds["sprint-closed"].operations; return refusedFor(withModel(m), /removed while the step map still sends/); })()));
  out.push(row("z29", "think.pause() of a name methodology lacks, or not a literal, is refused; a declared one is not", { unknown: true, variable: true, declared: [] }, { unknown: refusedFor(page("think.pause('cartReview');"), /methodology\.think has no cartReview/), variable: refusedFor(page("think.pause(name);"), /takes the name of a methodology\.think entry as a string literal/), declared: page("think.pause('login');").refusals }));
  out.push(row("z30", "sleep(), __VU and an open() of another file in a page are refused", { sleep: true, vu: true, open: true }, { sleep: refusedFor(page("sleep(2);"), /the name sleep, which the file does not declare/), vu: refusedFor(page("const vu = __VU;"), /the name __VU, which the file does not declare/), open: refusedFor(page("const t = open('../model.json');"), /open\(\) reads only '\.\.\/graphql\/<Name>\.graphql'/) }));
  out.push(row("z31", "a base model.json without methodology: harness is not v2", true, (() => { const m = mj(); delete m.methodology; return refusedFor(classify(null, { extra: { [`${LOAD_TESTS}model.json`]: [JSON.stringify(m), JSON.stringify(m)] } }), /harness is not v2/); })()));
  out.push(row("z32", "notV2Reason: a base without main.ts and methodology names both; a v2 base passes", { v1: true, v2: null }, { v1: /harness is not v2: the base has no main\.ts, model\.json methodology/.test(notV2Reason({ hasMainTs: false, hasOperationBase: true, modelText: '{"groups":{}}' }) || ""), v2: notV2Reason({ hasMainTs: true, hasOperationBase: true, modelText: baseText("model.json") }) }));
  out.push(row("z33", "the harness's tooling (package.json, tsconfig.json) is refused", true, refusedFor(classify(null, { extra: { [`${LOAD_TESTS}package.json`]: ["{}", '{"x":1}'], [`${LOAD_TESTS}tsconfig.json`]: ["{}", '{"x":1}'] } }), /the harness's tooling/)));
  // The oracle (D-052): an entry of a checks() is never removed or loosened; a new one is welcome.
  const OPS = `${LOAD_TESTS}operations/catalog.ts`;
  const base = { [OPS]: baseText("operations/catalog.ts") };
  out.push(row("z23", "a loosened checks() entry is refused", true, typeof checkOracle(base, { [OPS]: baseText("operations/catalog.ts").replace("!!d?.product", "true") }) === "string"));
  out.push(row("z24", "a comment-only change, a new check and a class moved to another file are not", [null, null, null], [
    checkOracle(base, { [OPS]: baseText("operations/catalog.ts").replace("'has product':", "/* ok */ 'has product':") }),
    checkOracle(base, { [OPS]: baseText("operations/catalog.ts").replace("'has product': (d: any) => !!d?.product", "'has product': (d: any) => !!d?.product, 'has id': (d: any) => !!d?.product?.id") }),
    checkOracle(base, { [OPS]: baseText("operations/catalog.ts").split("export class GetProduct")[0], [`${LOAD_TESTS}operations/product.ts`]: `export class GetProduct${baseText("operations/catalog.ts").split("export class GetProduct")[1]}` }),
  ]));
  // Rule 5 (D-078/D-079): a variant added, removed or with another form is the owner's, not free script.
  const VARIANTS = "export class SearchKeyword extends GraphQLOperation<{ query: string }> {\n  readonly form: InputForm = { filled: ['query'] };\n  constructor() { super('SearchProducts', 'Keyword', open('../graphql/SearchProducts.graphql')); }\n  variables(i: { query: string }) { return { query: i.query }; }\n}\n";
  const varOf = (after) => classify(null, { extra: { [`${LOAD_TESTS}operations/search.ts`]: [VARIANTS, after] } }).changes.filter((c) => c.zone === "variants").map((c) => [c.critical, /form \{filled:\['query'\]\} → \{filled:\['first'\]\}|added|removed/.exec(c.detail)?.[0] || c.detail]);
  out.push(row("z34", "a variant's form changed, a variant added or removed: critical comparability; a body change elsewhere is script", [[["comparability", "form {filled:['query']} → {filled:['first']}"]], [["comparability", "added"]], [["comparability", "removed"]], []], [
    varOf(VARIANTS.replace("filled: ['query']", "filled: ['first']")),
    varOf(`${VARIANTS}export class SearchBlock extends GraphQLOperation<void> {\n  readonly form: InputForm = { empty: ['query'] };\n  constructor() { super('SearchProducts', 'Block', open('../graphql/SearchProducts.graphql')); }\n  variables() { return {}; }\n}\n`),
    varOf(VARIANTS.replace("'Keyword'", "")),
    varOf(VARIANTS.replace("return { query: i.query };", "return { query: i.query, first: 16 };")),
  ]));
  // A typed checks() (the base class's own signature has an arrow in its return type) still is the oracle.
  const TYPED = "export class GetP extends GraphQLOperation<void> {\n  constructor() { super('GetP'); }\n  checks(): Record<string, (d: PD) => boolean> { return { 'has product': (d: PD) => !!d?.product }; }\n}\n";
  out.push(row("z35", "checks() with an arrow in its return type: a removed entry is refused", true, typeof checkOracle({ [OPS]: TYPED }, { [OPS]: TYPED.replace("'has product': (d: PD) => !!d?.product", "") }) === "string"));
  // fix's mechanical rename turns super('Old') into super('New') and keeps the class: its checks stay the oracle.
  out.push(row("z37", "a rename of the super() name alone or of the class alone keeps the checks; renaming both away loses them", [null, null, true], [
    checkOracle({ [OPS]: TYPED }, { [OPS]: renameSuper(TYPED, "GetP", "GetProductP") }),
    checkOracle({ [OPS]: TYPED }, { [OPS]: TYPED.replace("class GetP ", "class GetProductP ") }),
    typeof checkOracle({ [OPS]: TYPED }, { [OPS]: renameSuper(TYPED, "GetP", "GetProductP").replace("class GetP ", "class Other ") }) === "string",
  ]));
  // D-081: the storefront merged two calls into one — the replaced variants are deleted and the new one carries their checks.
  const GONE = ["Pay_UpdateMethod", "Pay_UpdateAddress"];
  const PAIR = "export class PayMethod extends GraphQLOperation<void> {\n  constructor() { super('Pay', 'UpdateMethod'); }\n  checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\nexport class PayAddress extends GraphQLOperation<void> {\n  constructor() { super('Pay', 'UpdateAddress'); }\n  checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\n";
  const MERGED = "export class PayBoth extends GraphQLOperation<void> {\n  constructor() { super('Pay', 'UpdateMethodAndAddress'); }\n  checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\n";
  out.push(row("z48", "replaced variants deleted, their checks on the new variant of the same operation: kept; a check dropped from a class that stays, or moved to another operation, or the new variant without it: refused", [null, true, true, true], [
    checkOracle({ [OPS]: PAIR }, { [OPS]: MERGED }, { replaced: GONE }),
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: PAIR.replace("checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\nexport class PayAddress", "variables() { return {}; }\n}\nexport class PayAddress") + MERGED }, { replaced: GONE }) === "string",
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: MERGED.replace("super('Pay',", "super('Other',") }, { replaced: GONE }) === "string",
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: MERGED.replace("'has total': (d: any) => !!d?.total", "") }, { replaced: GONE }) === "string",
  ]));
  // Review of #808: only the NEW variant carries a deleted one's check — never a sibling the base already had; the
  // operation is read from super(), so names with an underscore that are not variants do not group.
  const INIT = "export class PayInit extends GraphQLOperation<void> {\n  constructor() { super('Pay', 'Init'); }\n  checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\n";
  const BARE = (n) => `export class C${n} extends GraphQLOperation<void> {\n  constructor() { super('Get_${n}'); }\n  checks() { return { 'ok': (d: any) => !!d }; }\n}\n`;
  out.push(row("z49", "a deleted variant's check on a sibling the base already had, a class and suffix renamed together without it, a non-variant name with an underscore: all refused", [true, true, true], [
    typeof checkOracle({ [OPS]: INIT + PAIR }, { [OPS]: INIT + MERGED.replace("'has total': (d: any) => !!d?.total", "") }, { replaced: GONE }) === "string",
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: PAIR.replace("class PayMethod", "class PayX").replace("'UpdateMethod'", "'UpdateX'").replace("checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\nexport class PayAddress", "variables() { return {}; }\n}\nexport class PayAddress") }) === "string",
    typeof checkOracle({ [OPS]: BARE("Thing") + BARE("Other") }, { [OPS]: BARE("Other") }) === "string",
  ]));
  // Review 2 of #808: a variant the walks still send keeps its check — the move needs it in forms.unseen.
  out.push(row("z50", "the same deletion with the variants not in forms.unseen (or no journal): refused; one of the two unseen: the other's check is lost", [true, true, true], [
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: MERGED }) === "string",
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: MERGED }, { replaced: [] }) === "string",
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: MERGED }, { replaced: ["Pay_UpdateMethod"] }) === "string",
  ]));
  // Review 3 of #808: a class renamed around the same super() still sends the variant — its check stays.
  out.push(row("z51", "the replaced variant's class renamed but still sending super('Pay','UpdateMethod') without its check, a new variant carrying it: refused", true,
    typeof checkOracle({ [OPS]: PAIR }, { [OPS]: PAIR.replace("class PayMethod", "class PayMethodV2").replace("checks() { return { 'has total': (d: any) => !!d?.total }; }\n}\nexport class PayAddress", "variables() { return {}; }\n}\nexport class PayAddress") + MERGED }, { replaced: GONE }) === "string"));
  // fix removes a variable the page no longer sends without leaving `{ , }` (a sole key with a trailing comma).
  const ONE = "export class GetMe extends GraphQLOperation<void> {\n  constructor() { super('GetMe'); }\n  variables() {\n    return {\n      storeId: 'x',\n    };\n  }\n}\n";
  out.push(row("z36", "removeVarKey: a sole key with a trailing comma leaves an empty object; the last of two keeps the other", [true, true], [
    /return \{\s*\};/.test(removeVarKey(ONE, "GetMe", "storeId") || ""),
    /return \{\s*storeId: 'x',\s*\};/.test(removeVarKey(ONE.replace("storeId: 'x',", "storeId: 'x',\n      cultureName: 'en',"), "GetMe", "cultureName") || ""),
  ]));
  // A template literal's ${…} is code: __ENV / http. inside it are refused as anywhere else; inside the text they are not.
  const PG = `${LOAD_TESTS}pages/ProductPage.ts`;
  const SEND = (v) => `export function f(c: any) { return c.send({ a: ${v} }); }\n`;
  out.push(row("z38", "__ENV and http. inside a template's ${…} are refused; the same words in a template's text are not", [true, true, 0], [
    sprintCodeRefusals(PG, SEND("1"), SEND("`${__ENV.LOADTEST_ACCOUNT_PASSWORD}`")).some((r) => /__ENV/.test(r)),
    sprintCodeRefusals(PG, SEND("1"), SEND("`x ${ { b: `${http.get('u')}` }.b }`")).some((r) => /the name http,/.test(r)),
    sprintCodeRefusals(PG, SEND("1"), SEND("`http. and __ENV are words here`")).length,
  ]));
  const R = (src) => sprintCodeRefusals(PG, null, src).join(" | ");
  out.push(row("z39", "rounds 3-5's ways round a word list are refused by the allowlist (eval, Function, a global alias, .constructor, a computed key, a \\u escape, storefrontUrl, Object.assign); a class constructor and x[0] are not", [true, true, true, true, true, true, true, true, ""], [
    /the name eval, which the file does not declare/.test(R("export const e = eval('__E' + 'NV');")),
    /new of anything but an imported or declared class/.test(R("export const e = new Function('return 1')();")),
    /the name globalThis, which the file does not declare/.test(R("const g = globalThis;")),
    /the property name constructor \(a member\)/.test(R("export const f = (() => 0).constructor;")),
    /computed member access x\[…\] whose key is not an integer literal/.test(R("export const e = (() => 0)['constr' + 'uctor'];")),
    /the name __ENV spelled in \\u escapes/.test(R("export const e = \\u005f_ENV;")),
    /the property name storefrontUrl/.test(R("export function f(config: any) { config.env.storefrontUrl = 'https:' + '//x.example'; }")),
    /Object\.assign \(only Object\.keys, Object\.values\)/.test(R("export function f(config: any, s: string) { Object.assign(config.env, { a: s }); }")),
    R("import { B, type D } from './Page.ts';\nexport class A extends B { constructor() { super('A'); } first(d: D): string[] { return (d?.items || [])[0]?.x?.[0] ?? []; } }"),
  ]));
  out.push(row("z40", "round 5's: a destructured constructor, a computed key { [k]: … }, a regex literal and an import of a non-code file are refused; an index signature and a mapped type are not", [true, true, true, true, true, ""], [
    /the property name constructor \(destructured\)/.test(R("const { constructor: F } = () => 0;\nexport const e = F('return 1')();")),
    /a computed name \[ … \]/.test(R("const { ['constr' + 'uctor']: F } = () => 0;")),
    /RegularExpressionLiteral is not in the allowlist/.test(R("const r = /\"/; export const e = 1; const s = \"\";")),
    /RegularExpressionLiteral is not in the allowlist/.test(R("const r = /a\\/*/; export const e = 1; const t = /b*/;")),
    /only code files/.test(R("import './helper.txt';")),
    R("type M = { [key: string]: number };\ntype N<T> = { [K in keyof T]: string };\nexport const x = { a: 1, b: [2] };\nimport { A } from './Page.ts';"),
  ]));
  // The allowlist (lib/sprint-grammar.mjs): a synthetic harness zone holding every shape the real sprint zone uses
  // passes whole; every way round it a review round found, and the kinds nobody listed, are refused with file:line.
  const CORPUS = ["domain/types.ts", "operations/shop.ts", "operations/index.ts", "pages/ShopPage.ts", "journeys/index.ts"];
  const corpus = Object.fromEntries(CORPUS.map((f) => [`${LOAD_TESTS}${f}`, readFileSync(join(FX, "corpus", f), "utf8")]));
  const z = zoneGrammarRefusals(corpus, { think: ["login", "productPage"] });
  out.push(row("z41", "the corpus (every shape the harness's sprint zone holds) passes the allowlist whole", { checked: CORPUS.length, refusals: [] }, { checked: z.checked.length, refusals: z.refusals }));
  const BYPASS = {
    "the name __ENV, which": "export function f(c: any) { return c.send({ a: `${__ENV.LOADTEST_ACCOUNT_PASSWORD}` }); }",
    "TaggedTemplateExpression": "const t = (s: any) => s; export const x = t`${1}`;",
    "the name Reflect, which": "export const r = Reflect.get({}, 'x');",
    "the property name __proto__": "export const p = ({}).__proto__;",
    "Object.getPrototypeOf (only": "export const p = Object.getPrototypeOf({});",
    "the name require, which": "const m = require('k6/http');",
    "the name globalThis, which": "function f() { const globalThis = 1; return globalThis; } export const g = globalThis;",
    "the modifier DeclareKeyword": "declare const __ENV: any; export const e = __ENV.X;",
    "the property name constructor (a member)": "export const f = (() => 0)?.constructor;",
    "the name constructor spelled in \\u escapes": "export const f = (() => 0).\\u0063onstructor;",
    "the property name constructor (an object key)": "export const o = { '\\u0063onstructor': 1 };",
    "WithStatement": "export function f(o: any) { with (o) { return 1; } }",
    "ForInStatement": "export function f(o: any) { for (const k in o) {} }",
    "the property name password": "export function f(s: any) { return s.account.password; }",
    "the property name headers": "export function f(s: any) { return { h: s.headers }; }",
    "the property name bind": "export function f(a: any) { return a.send.bind(a); }",
    "the property name post": "export function f(auth: any) { return auth.post('Token', '.x.example/', ''); }",
    "an assignment into .methodology": "export function f(ctx: any) { ctx.config.methodology.chance.x = 1; }",
    "an assignment into ops (a import)": "import { ops } from '../operations/index.ts';\nops.getMe = 1 as any;",
    "the name console, which": "console.log('x');",
    "the name JSON, which": "export const s = JSON.stringify({});",
    "open used otherwise than": "const o = open; export const t = o('../model.json');",
    "open('../graphql/Get.graphql', 'b') — open() reads only": "export const t = open('../graphql/Get.graphql', 'b');",
    "the modifier AsyncKeyword": "export async function f() { return 1; }",
    "a generator": "export function* g() { yield 1; }",
    "FunctionExpression": "export const f = function () { return 1; };",
    "new of anything but": "export const m = new Map();",
    "GetAccessor": "export class A { get x() { return 1; } }",
    "ClassStaticBlockDeclaration": "export class A { static { } }",
    "LabeledStatement": "export function f() { a: for (const x of []) { break a; } }",
    "DeleteExpression": "export function f(o: any) { delete o.x; }",
    "MetaProperty": "export const u = import.meta.url;",
    "Math.random (only": "export const r = Math.random();",
    "Object.entries (only": "export const e = Object.entries({});",
    "a computed member access": "export function f(o: any, k: string) { return o[k]; }",
    "a throw of anything but new Error": "export function f() { throw 'x'; }",
    "does not parse": "export const = ;",
    "a var or using declaration": "var x = 1;",
    "an operation's form is a literal": "export class S extends GraphQLOperation<void> { readonly form = { filled: [k] }; constructor() { super('S'); } variables() { return {}; } }\nimport { GraphQLOperation } from '../operations/GraphQLOperation.ts';\nconst k = 'q';",
    // round 6: a core class built around the real session, a parameter property, Object.values() of a core object
    "the value LoadConfig of core/": "import { LoadConfig } from '../core/LoadConfig.ts';\nexport const c = new LoadConfig('{}', {});",
    "the value AuthClient of core/": "import { AuthClient as Journey } from '../core/AuthClient.ts';\nexport class X extends Journey {}",
    "a value of core/ (only": "import * as A from '../core/AuthClient.ts';\nexport const y = (c: any) => new A.AuthClient(c, c, c, c);",
    "the value ApiClient of core/": "export { ApiClient } from '../core/ApiClient.ts';",
    "the property name storefrontUrl (a parameter property)": "export class E { constructor(public storefrontUrl: string) {} }",
    "Object.values(h) — only of a const object literal": "export function f(h: any) { return Object.values(h); }",
    "Object.values taken as a value": "export function f(h: any) { const v = Object.values; return v(h); }",
    "an import path of letters, digits": "import { AuthClient } from '..%2fcore/AuthClient.ts';\nexport const a = AuthClient;",
    "Object.values(o) — only of a const object literal": "export function f(h: any) { const o = { ...h }; return Object.values(o); }",
    // round 7: TypeScript reads f<T>(x) as a call with a type (never walked); k6 reads f < T > (x) and runs T
    "type arguments in a call or new": "export const b = [0 < __ENV.LOADTEST_ACCOUNT_PASSWORD > ('m')];",
    "type arguments in a call or new f<T>": "class C { constructor(x: number) {} }\nexport const c = new C<string>(1);",
    "an operation's super() takes string literals": "import { GraphQLOperation } from '../operations/GraphQLOperation.ts';\nconst n = 'S';\nexport class S extends GraphQLOperation<void> { constructor() { super(n); } variables() { return {}; } }",
  };
  const missed = Object.entries(BYPASS).filter(([kind, src]) => !R(src).includes(kind)).map(([kind]) => kind);
  out.push(row("z42", `every way round a word list (${Object.keys(BYPASS).length} cases) is refused, naming what it is`, [], missed));
  out.push(row("z44", "what round 6 still lets through: Journey and types from core/, a protected parameter property, Object.values() of the file's own literal", [], [
    "import { Journey, type Skip } from '../core/Journey.ts';\nimport type { IterationContext } from '../core/Harness.ts';\nexport abstract class J extends Journey<{}> {}",
    "export abstract class P { constructor(protected readonly ctx: any) {} }",
    "export const ops = { a: 1, b: 2 };\nexport const names = [...Object.values(ops).map((o) => String(o))];",
  ].map((src) => R(src)).filter(Boolean)));
  out.push(row("z45", "a .mts/.cts file is refused (k6 reads it as JavaScript) and so is an import of one", [true, true], [
    /a \.mts\/\.cts file/.test(sprintCodeRefusals(`${LOAD_TESTS}pages/X.mts`, null, "export const a = 1;").join(" ")),
    /only code files/.test(R("import { a } from './X.cts';\nexport const b = a;")),
  ]));
  // round 8: a sprint module runs at import, before the Harness: a write into a listed global rewrote what the core
  // computes with it (Math.ceil → VUs in options.ts, Object.keys → per-group thresholds, Array.isArray → GraphQL errors).
  const GLOBAL_WRITES = ["Math.ceil = (x: number) => x * 3;", "Object.keys = (o: object) => [];", "Array.isArray ||= (a: unknown) => false;", "Math.round++;", "for (Math.floor of [1]) { }", "Object.keys.x = 1;"];
  out.push(row("z46", "a write into a global the allowlist lists (Math, Object, Array) is refused; a local member write and a listed read are not", [GLOBAL_WRITES.length, ""], [
    GLOBAL_WRITES.filter((src) => /an assignment into the global/.test(R(src))).length,
    R("export const o = { n: 0 };\nexport function f(a: number[]) { o.n = Math.max(a[0], 1); return Object.keys(o); }"),
  ]));
  // A function without a body is an overload signature: esbuild (k6's TypeScript) removes it, so it must declare no name —
  // `function __ENV(): any;` would leave __ENV the job's environment at run time (measured on k6 1.3.0).
  out.push(row("z47", "a function without a body (an overload signature, which esbuild removes) declares no name: __ENV, globalThis, Function stay globals and are refused; an overload with its implementation is not", [true, true, true, ""], [
    /the name __ENV, which the file does not declare/.test(R("function __ENV(): any;\nexport const x = __ENV.LOADTEST_ACCOUNT_PASSWORD;")),
    /the name globalThis, which the file does not declare/.test(R("export function globalThis(): any;\nexport const g = globalThis.Math;")),
    /the name Function, which the file does not declare/.test(R("export function f() { function Function(): any; return Function('return 1')(); }")),
    R("export function n(a: string): string;\nexport function n(a: number): string;\nexport function n(a: unknown): string { return String(a); }\nexport const s = n(1);"),
  ]));
  // Review nit #34 (0.5.4): exact class+operation matches first — class A renamed onto operation Z while class B keeps
  // X: a greedy match gave B's entry to A and refused a branch that removed nothing.
  const K = (c, op) => `export class ${c} extends GraphQLOperation<void> {\n  constructor() { super('${op}'); }\n  checks() { return { 'ok': (d: any) => !!d }; }\n}\n`;
  out.push(row("z54", "an entry matched exactly (class and operation) first: renaming one class's operation next to a sibling with the same entry keeps the oracle", null, checkOracle({ [OPS]: K("A", "X") + K("B", "X") }, { [OPS]: K("B", "X") + K("A", "Z") })));
  // Review nits #37, #39–#45 (0.5.4): shapes the allowlist let through. Each is refused, naming what it is; the shapes
  // next to them that the harness uses (a <!-- in a string or a comment, a return in an arrow inside a constructor, a
  // number outside a loop's header in pages/) are not.
  const NITS = {
    "<!-- outside a string or a comment": "export const a = 1;\nexport const c = a <!--a;",
    "--> outside a string or a comment": "export let a = 1;\nexport function f() { a-->0; }",
    "an assignment to the global undefined": "export function f() { undefined = 1; }",
    "a var or using declaration": "export function f(x: any) { { await using y = x; } }",
    "a class member named config": "export class A { config = 1; }",
    "a parameter property named data": "export class A { constructor(readonly data: number) {} }",
    "a return of a value in a constructor": "export class A { constructor() { return {}; } }",
    "a string export name": "const a = 1;\nexport { \"a\" as b };",
    "in a loop's header": "export function f(api: any) { for (let i = 0; i < 1000; i++) api.send(); }",
    "an operation's super() takes string literals": "import { GraphQLOperation as Op } from '../operations/GraphQLOperation.ts';\nconst n = 'S';\nexport class S extends Op<void> { constructor() { super(n); } }",
    "a declared or imported class name only": "import { GraphQLOperation } from '../operations/GraphQLOperation.ts';\nconst Op = GraphQLOperation;\nexport class S extends Op { constructor() { super('S'); } }",
  };
  out.push(row("z53", `the review nits' shapes (${Object.keys(NITS).length}) are refused, naming what they are; their harmless neighbours are not`, [[], ""], [
    Object.entries(NITS).filter(([kind, src]) => !R(src).includes(kind)).map(([kind]) => kind),
    R("// <!-- -->\nexport const s = '<!-- -->' + `-->${'a'}`;\nconst N = 8;\nexport class A { constructor() { const f = () => { return 1; }; f(); } }\nexport function g(api: any) { for (let i = 0; i < N; i++) api.send(i, 5); }"),
  ]));
  out.push(row("z43", "a refusal names the file and the line; a removed file and a file that is not code are not judged", [true, [], []], [
    /^pages\/ProductPage\.ts:3: the name __ENV/.test(sprintCodeRefusals(PG, null, "export const a = 1;\n\nexport const e = __ENV.X;")[0] || ""),
    sprintCodeRefusals(PG, "export const e = __ENV.X;", null),
    sprintCodeRefusals(`${LOAD_TESTS}graphql/GetMe.graphql`, null, "query GetMe { me { id } }"),
  ]));
  // D-084 (0.5.5): the account pool is the rest of the model at either path — the top-level shared pool and a group's
  // own range in an older harness — so a sprint branch changing it is refused, naming the key.
  out.push(row("z55", "a sprint branch changing the shared pool (top-level accounts) is refused, its _note too (the rest of the model)", { ranges: true, added: true, note: true }, (() => {
    const pooled = mj(); for (const g of Object.values(pooled.groups)) delete g.accounts;
    pooled.accounts = { prefix: "loadtest", domain: "example.invalid", ranges: [{ from: 1, to: 10 }] };
    const on = (after, before = pooled) => classify(null, { extra: { [`${LOAD_TESTS}model.json`]: [JSON.stringify(before), JSON.stringify(after)] } });
    const wider = structuredClone(pooled); wider.accounts.ranges.push({ from: 20, to: 30 });
    const noted = structuredClone(pooled); noted.accounts._note = "a note";
    return { ranges: refusedFor(on(wider), /model\.json accounts\.ranges changed/), added: refusedFor(on(pooled, mj()), /model\.json accounts changed/), note: refusedFor(on(noted), /model\.json accounts\._note changed/) };
  })()));
  out.push(row("z56", "a sprint branch changing a group's own range (an older harness) is refused", true, (() => { const m = mj(); m.groups.Group1.accounts.to = 11; return refusedFor(withModel(m), /model\.json groups\.Group1\.accounts\.to changed/); })()));
  return out;
}
