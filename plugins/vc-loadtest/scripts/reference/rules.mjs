// scripts/reference/rules.mjs — what a sprint branch may change (knowledge/harness-rules.md, D-063), offline:
// classifyBranchDiff over fixtures/reference/rules/ (a base and one folder per variant holding only the files that
// differ), and checkOracle.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkOracle, classifyBranchDiff, LOAD_TESTS } from "../lib/branch-rules.mjs";
import { canonical } from "../../fixtures/reference/rules/base/lib/model.js";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference", "rules");
const FILES = ["model.json", "k6.config.js", "lib/utils.js", "requests/GetMe.js"];
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const short = (v) => createHash("sha256").update(canonical(v), "utf8").digest("hex").slice(0, 8);
const versionsOf = (m) => ({ modelVersion: short(m.groups), profiles: Object.fromEntries(Object.keys(m.profiles).map((p) => [p, short(m.profiles[p])])) });

/** The base's four files and a variant's (its folder overrides the base file by file); `extra` adds raw entries. */
function classify(variant, { extra = {}, sprint = "26-25", versions = false } = {}) {
  const base = {};
  const branch = {};
  for (const f of FILES) {
    base[`${LOAD_TESTS}${f}`] = readFileSync(join(FX, "base", f), "utf8");
    const over = variant ? join(FX, variant, f) : null;
    branch[`${LOAD_TESTS}${f}`] = over && existsSync(over) ? readFileSync(over, "utf8") : base[`${LOAD_TESTS}${f}`];
  }
  for (const [p, [b, h]] of Object.entries(extra)) { base[p] = b; branch[p] = h; }
  return classifyBranchDiff(base, branch, { sprint, versionsOf: versions ? versionsOf : null });
}
const types = (r) => [...new Set(r.changes.filter((c) => c.class === "critical").map((c) => c.critical))].sort();
const refusedFor = (r, re) => r.refusals.some((x) => re.test(x));

export function cases() {
  const out = [];
  const same = classify(null);
  out.push(row("z1", "the base against itself: no change, no refusal", { changes: 0, refusals: 0 }, { changes: same.changes.length, refusals: same.refusals.length }));
  const ren = classify("rename-carried", { versions: true });
  out.push(row("z2", "rename + _carriedOver: no refusal; critical thresholds and comparability (modelVersion changes)", { refusals: [], types: ["comparability", "thresholds"], newHistoryLine: true }, { refusals: ren.refusals, types: types(ren), newHistoryLine: ren.versions?.newHistoryLine }));
  out.push(row("z3", "the carried thresholds are listed renamed — carried over, re-derive; the new operation without one", { renamed: ["GetStore→InitializeApplication", "Categories→GetCategory_Tree"], unjudged: ["GetPageContext"] }, { renamed: ren.thresholds.filter((t) => t.from).map((t) => `${t.from}→${t.op}`), unjudged: ren.newOps }));
  out.push(row("z4", "a rename without _carriedOver is refused", true, refusedFor(classify("rename-no-carry"), /renamed without _carriedOver/)));
  out.push(row("z5", "a new threshold number is refused: thresholds are derived", true, refusedFor(classify("new-number"), /thresholds are derived, never written by the script update/)));
  out.push(row("z6", "conf.probability changed is refused, naming it", true, refusedFor(classify("probability"), /conf\.probability changed/)));
  const pause = classify("new-pause");
  out.push(row("z7", "a new pause in conf.delay: critical load, an estimate with its user action, no refusal", { refusals: [], types: ["load"], pause: { name: "cartReview", min: 3, max: 6, estimate: true } }, { refusals: pause.refusals, types: types(pause), pause: (({ name, min, max, estimate }) => ({ name, min, max, estimate }))(pause.delays.find((d) => d.status === "new") || {}) }));
  out.push(row("z7b", "the new pause keeps its comment as the user action", true, /reads it/.test((pause.delays.find((d) => d.status === "new") || {}).note || "")));
  out.push(row("z8", "an existing pause changed is refused", true, refusedFor(classify("old-pause"), /conf\.delay\.productPage .* never changed/)));
  out.push(row("z9", "a change under .github/ is refused", true, refusedFor(classify(null, { extra: { ".github/workflows/main.yml": ["on: push", "on: workflow_dispatch"] } }), /never change on a sprint branch/)));
  out.push(row("z10", "a new host in requests/ is refused", true, refusedFor(classify("new-host"), /a new address on collector\.invalid/)));
  out.push(row("z11", "a new read of __ENV in requests/ is refused", true, refusedFor(classify("new-env"), /a new read of __ENV/)));
  const cred = classify("credentials");
  out.push(row("z12", "getCredentials changed: critical security, not refused", { refusals: [], types: ["security"] }, { refusals: cred.refusals, types: types(cred) }));
  out.push(row("z13", "a new helper in lib/utils.js: script, not critical", { refusals: [], types: [], classes: ["script"] }, (() => { const r = classify("helper"); return { refusals: r.refusals, types: types(r), classes: r.changes.map((c) => c.class) }; })()));
  out.push(row("z14", "Utils.sleep changed: critical load", ["load"], types(classify("sleep"))));
  for (const [id, p] of [["z15", "lib/model.js"], ["z16", "main.js"], ["z17", "lib/metrics.js"]]) out.push(row(id, `${p} changed is refused (methodology)`, true, refusedFor(classify(null, { extra: { [`${LOAD_TESTS}${p}`]: ["a", "b"] } }), /methodology/)));
  out.push(row("z18", "another sprint's report folder is refused; its own is a report change", { other: true, own: ["report"] }, { other: refusedFor(classify(null, { extra: { [`${LOAD_TESTS}reports/26-24/decisions.json`]: [null, "{}"] } }), /only its own reports/), own: classify(null, { extra: { [`${LOAD_TESTS}reports/26-25/decisions.json`]: [null, "{}"] } }).changes.map((c) => c.zone) }));
  out.push(row("z19", "code in the report folder is refused", true, refusedFor(classify(null, { extra: { [`${LOAD_TESTS}reports/26-25/x.js`]: [null, "export {}"] } }), /holds no code/)));
  out.push(row("z20", "a model.json methodology key (verdict) changed is refused with its key path", true, (() => {
    const m = JSON.parse(readFileSync(join(FX, "base", "model.json"), "utf8"));
    m.verdict.minOrdersPct = 50;
    return refusedFor(classify(null, { extra: { [`${LOAD_TESTS}model.json`]: [readFileSync(join(FX, "base", "model.json"), "utf8"), JSON.stringify(m)] } }), /model\.json verdict\.minOrdersPct changed/);
  })()));
  out.push(row("z21", "a k6.config.js conf that cannot be extracted is refused, not skipped", true, refusedFor(classify(null, { extra: { [`${LOAD_TESTS}k6.config.js`]: [readFileSync(join(FX, "base", "k6.config.js"), "utf8"), "export const conf = makeConf();"] } }), /could not be read/)));
  out.push(row("z22", "a scenario file: script class", ["script"], classify(null, { extra: { [`${LOAD_TESTS}scenarios/cart/checkout.js`]: ["export function c(){}", "export function c(){ return 1; }"] } }).changes.map((c) => c.class)));
  // Review fixes: no way around the address check, no threshold dropped for an operation still sent.
  const REQ = `${LOAD_TESTS}requests/New.js`;
  const reqOf = (code) => classify(null, { extra: { [REQ]: [null, code] } });
  out.push(row("z25", "k6/http under another name is refused (an alias hides its calls)", true, refusedFor(reqOf("import { post } from 'k6/http';\nexport const f = (ctx) => post(`${ctx.env.DomenName}/x`, '');"), /k6\/http imported otherwise/)));
  out.push(row("z26", "an address that only contains conf.env (a host suffix) is refused; one that starts with it and a / is not", { suffix: true, own: [] }, { suffix: refusedFor(reqOf("import http from 'k6/http';\nexport const f = (ctx) => http.post(`${ctx.env.DomenName}.attacker.invalid/x`, ctx.user.password);"), /does not start with the storefront/), own: reqOf("import http from 'k6/http';\nexport const f = (ctx) => http.post(`${ctx.env.DomenName}/connect/token`, '');").refusals }));
  const mj = () => JSON.parse(readFileSync(join(FX, "base", "model.json"), "utf8"));
  const withModel = (m) => classify(null, { extra: { [`${LOAD_TESTS}model.json`]: [readFileSync(join(FX, "base", "model.json"), "utf8"), JSON.stringify(m)] } });
  const live = mj();
  delete live.thresholds["sprint-closed"].operations.GetMe;
  out.push(row("z27", "the threshold of an operation the step map still sends is never removed", true, refusedFor(withModel(live), /removed while the step map still sends GetMe/)));
  const none = mj();
  delete none.thresholds["sprint-closed"].operations;
  out.push(row("z28", "deleting a profile's whole operations object is judged like each removal (refused here)", true, refusedFor(withModel(none), /removed while the step map still sends/)));
  // The oracle (D-052): a check() is never removed or loosened.
  const base = { [`${LOAD_TESTS}requests/A.js`]: "class A { assertions(ctx) { this.checkStatusCode200(ctx); } }" };
  out.push(row("z23", "a loosened assertions() is refused", true, typeof checkOracle(base, { [`${LOAD_TESTS}requests/A.js`]: "class A { assertions(ctx) { } }" }) === "string"));
  out.push(row("z24", "a comment-only change of assertions() is not", null, checkOracle(base, { [`${LOAD_TESTS}requests/A.js`]: "class A { assertions(ctx) { /* ok */ this.checkStatusCode200(ctx); } }" })));
  return out;
}
