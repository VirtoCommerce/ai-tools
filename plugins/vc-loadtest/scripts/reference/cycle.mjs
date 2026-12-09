// scripts/reference/cycle.mjs — the sprint cycle's reference cases (spec §3a, §4.1a, §6.1a, §7.4; §11a items 1, 5, 9).
//
// Runs the REAL modules on walks built here in memory (two walks per group, as the Playwright lane's HAR would hold
// them, plus the step marks) and on small synthetic folders. Nothing touches the network or a real git remote.
//   item 9   S1 a duplicate call (does not stop); S3 add to cart with no cart growth (stops); E1 a 500 on checkout
//            (stops); a rename seen in both walks is followed, the same rename in one walk is S9 (controls each)
//   item 5   a sprint branch with model.json, or with a loosened check(), is refused by the plugin's branch rules
//            (dispatch / push) AND by the harness's real loadtest-gate judgeGate (VC_LOADTEST_HARNESS or
//            ../vc-loadtests); INCONCLUSIVE is not merged, FAIL is (an official result)
//   epochs   a step added to a journey starts a new epoch for that journey's actions; > half of an action's
//            fingerprints changed starts one; under half does not; the gate refuses a changed earlier entry
//   report   report.html is the same bytes from the same folder; its first page leads with the verdict
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkBranchDiff, checkOracle } from "../lib/branch-rules.mjs";
import { newEpochs, withSprintEpochs } from "../lib/epochs.mjs";
import { renderReport } from "../lib/report-html.mjs";
import { diffGroup } from "../script-check/diff.mjs";
import { journalFix, planFix } from "../script-check/fix.mjs";
import { triage } from "../script-check/triage.mjs";
import { readWalkCalls } from "../script-check/walk.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SF = "https://sf.test";
const LT = "K6_Platform/load-tests/";

// ── walks built in memory ──

let clock = Date.parse("2026-12-08T10:00:00Z");
const tick = () => new Date((clock += 1000)).toISOString();

/** One GraphQL call as a HAR entry. */
const call = (operationName, query, variables, { status = 200, data = {}, errors = null, auth = true, failure = undefined } = {}) => ({ operationName, query, variables, status, data, errors, auth, failure });

/**
 * A walk: [{ step, calls: [call] }] → { har, marks } with increasing timestamps, the mark before its calls.
 */
function walkOf(steps) {
  const entries = [];
  const marks = [];
  for (const s of steps) {
    marks.push({ step: s.step, at: tick() });
    for (const c of s.calls) {
      const body = c.errors ? { data: c.data, errors: c.errors } : { data: c.data };
      entries.push({
        startedDateTime: tick(),
        time: 120,
        request: { method: "POST", url: `${SF}/graphql`, headers: [{ name: "content-type", value: "application/json" }, ...(c.auth ? [{ name: "authorization", value: "Bearer reference" }] : [])], postData: { text: JSON.stringify({ operationName: c.operationName, query: c.query, variables: c.variables }) } },
        response: c.status > 0
          ? { status: c.status, content: { mimeType: "application/json", text: JSON.stringify(body), size: 100 } }
          : { status: 0, ...(c.failure ? { _failureText: c.failure } : {}), content: { size: 0 } },
      });
    }
  }
  return { har: { log: { entries } }, marks };
}

const Q = {
  menu: "query GetMenu { menu { id name } }",
  menuOld: "query GetMenuOld { menu { id name } }",
  products: "query GetProducts { products { items { id name } } }",
  add: "mutation AddItem($productId: String!) { addItem(productId: $productId) { id itemsQuantity lineItems { id quantity } } }",
  order: "mutation CreateOrderFromCart($cartId: String!) { createOrderFromCart(cartId: $cartId) { number } }",
};
const products = call("GetProducts", Q.products, {}, { data: { products: { items: [{ id: "prod-1", name: "A" }] } } });
const cart = (q) => ({ addItem: { id: "cart-1", itemsQuantity: q, lineItems: q ? [{ id: "li-1", quantity: q }] : [] } });

const MODEL = {
  environment: { storefrontUrl: SF },
  groups: { Group1: { steps: ["home", "add to cart", "place order"], requestMap: { home: ["GetMenu", "GetProducts"], "add to cart": ["AddItem"], "place order": ["CreateOrderFromCart"] } } },
};

/** Two walks of Group1 with overrides per walk: { home?, add?, order? } calls lists. */
function twoWalks(per = [{}, {}]) {
  return per.map((o, i) => {
    const { har, marks } = walkOf([
      { step: "home", calls: o.home || [call("GetMenu", Q.menu, {}, { data: { menu: { id: "m1", name: "Main" } } }), products] },
      { step: "add to cart", calls: o.add || [call("AddItem", Q.add, { productId: "prod-1" }, { data: cart(1) })] },
      { step: "place order", calls: o.order || [call("CreateOrderFromCart", Q.order, { cartId: "cart-1" }, { data: { createOrderFromCart: { number: "CO-1" } } })] },
    ]);
    return readWalkCalls({ har, marks, firstPartyHosts: ["sf.test"], group: "Group1", walk: i + 1 });
  });
}

const reqs = (w) => w.calls.filter((c) => c.graphql).map((c, i) => ({ seq: i + 1, op: c.operationName, operationName: c.operationName, query: c.query, variables: c.variables, headers: {} }));
const DOCS = { GetMenu: Q.menu, GetProducts: Q.products, AddItem: Q.add, CreateOrderFromCart: Q.order };

/** The triage of two walks against a script that, by default, is the working journey itself (no difference). */
function triageOf(walks, { script = null, scriptDocs = DOCS, model = MODEL } = {}) {
  const sc = script || reqs(twoWalks()[0]);
  const diffs = { Group1: walks.map((w) => diffGroup("Group1", reqs(w), sc, scriptDocs)) };
  return triage({ model, walks: { Group1: walks }, diffs, firstPartyHosts: ["sf.test"] });
}
const pick = (t, det) => t.entries.filter((e) => e.detector === det).map((e) => ({ bin: e.bin, step: e.step, op: e.op, stops: !!e.stopsJourney }));

// ── the harness's real gate ──

function harnessGate() {
  const candidates = [process.env.VC_LOADTEST_HARNESS, resolve(HERE, "..", "..", "..", "..", "..", "vc-loadtests")].filter(Boolean);
  const root = candidates.find((c) => existsSync(join(c, "K6_Platform", "pipeline", "loadtest-gate.mjs")));
  return root ? join(root, "K6_Platform", "pipeline", "loadtest-gate.mjs") : null;
}

const sha = (c) => c.repeat(40);
const REQ = `${LT}requests/AddItem.js`;
const SRC = "export class AddItem {\n  assertions(r) { check(r, { 'status 200': (x) => x.status === 200 }); }\n}\n";
const LOOSE = "export class AddItem {\n  assertions(r) { check(r, { 'status 2xx': (x) => x.status < 300 }); }\n}\n";

function gateInput({ diff = [], verdict = "PASS", base = { [REQ]: SRC }, head = { [REQ]: SRC } } = {}) {
  const run = { kind: "vc-loadtest-run", runId: "lt-sprint-1", profile: "sprint-closed", github: { sha: sha("a"), ref: "loadtest/sprint-26-20" } };
  return {
    branch: "loadtest/sprint-26-20",
    diffNames: [`${LT}reports/26-20/run.json`, `${LT}reports/26-20/verdict.json`, `${LT}reports/26-20/decisions.json`, ...diff],
    afterRunNames: [`${LT}reports/26-20/run.json`, `${LT}reports/26-20/verdict.json`],
    runShaReachable: true,
    runJson: run,
    verdictJson: { verdict, runId: run.runId, headSha: run.github.sha },
    decisionsJson: { kind: "vc-loadtest-decisions", sprint: "26-20" },
    model: { sprint: "sprint-closed" },
    baseSources: base,
    headSources: head,
  };
}

// ── report folder ──

function reportFolder() {
  const steps = (p95) => ({ "step_duration{scenario:Group1,step:home,phase:plateau}": { type: "trend", values: { count: 900, avg: p95 / 2, min: 10, med: p95 / 2, "p(90)": p95 * 0.9, "p(95)": p95, "p(99)": p95 * 1.2, max: p95 * 2 } } });
  const summary = (p95) => ({ schemaVersion: 1, kind: "vc-loadtest-summary", metrics: steps(p95) });
  return {
    sprint: "26-20",
    folder: {
      run: { kind: "vc-loadtest-run", runId: "lt-sprint-2", profile: "sprint-closed", profileVersion: 3, modelVersion: 7, resetId: "r-1", platform: { version: "3.900.0" }, github: { sha: sha("b"), ref: "loadtest/sprint-26-20" } },
      summary: summary(800),
      stand: { decision: "GO" },
      verdict: { verdict: "PASS", official: true, clean: true, reasons: [], comparedWith: { baseline: "lt-sprint-1" }, operations: [], thresholds: [], caveats: [], params: { minEffectPct: 10, minEffectMs: 50 }, plateauMs: 600000 },
      signatures: { signatures: [], byClass: {} },
      decisions: { kind: "vc-loadtest-decisions", sprint: "26-20", outcome: "ready-for-run", entries: [{ id: "D1", bin: "follow", kind: "selection-set-changed", group: "Group1", step: "home", op: "GetMenu", applied: true, change: { files: [{ path: `${LT}graphql/GetMenu.graphql`, lines: [1, 3] }] } }, { id: "D2", bin: "finding", detector: "S1", group: "Group1", step: "home", op: "GetMenu", message: "GetMenu sent 2× with identical variables in one action", stopsJourney: false }, { id: "D3", bin: "finding", detector: "O1", group: "Group1", step: "home", op: "GetMenu", message: "GetMenu: menu null, no errors", stopsJourney: false }], debug: { attempts: [{ n: 1, sha: sha("b"), result: "pass", runId: "lt-smoke-1", reasons: [] }] } },
    },
    epochs: { schemaVersion: 1, kind: "vc-loadtest-epochs", epochs: [] },
    earlier: [{ sprint: "26-19", run: { runId: "lt-sprint-1", profile: "sprint-closed" }, summary: summary(1000), verdict: { verdict: "PASS" } }],
  };
}

export async function cases() {
  const out = [];
  const add = (id, item, title, expected, actual) => out.push({ id, item, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });

  // ── item 9: the triage bins ──
  const dupMenu = { home: [call("GetMenu", Q.menu, {}, { data: { menu: { id: "m1", name: "Main" } } }), call("GetMenu", Q.menu, {}, { data: { menu: { id: "m1", name: "Main" } } }), products] };
  const s1 = triageOf(twoWalks([dupMenu, dupMenu]));
  const s1c = triageOf(twoWalks());
  add("cycle-9-s1", "§11a-9", "a duplicate call in one action is finding S1 and does not stop the journey (control: one call ⇒ no S1)",
    { s1: [{ bin: "finding", step: "home", op: "GetMenu", stops: false }], stops: false, control: [] },
    { s1: pick(s1, "S1"), stops: s1.stops, control: pick(s1c, "S1") });

  const noGrow = { add: [call("AddItem", Q.add, { productId: "prod-1" }, { data: cart(0) })] };
  const s3 = triageOf(twoWalks([noGrow, noGrow]));
  add("cycle-9-s3", "§11a-9", "add to cart answered without error but the cart did not grow ⇒ S3, stops the journey (control: the cart grows)",
    { s3: [{ bin: "finding", step: "add to cart", op: "AddItem", stops: true }], stops: true, control: [] },
    { s3: pick(s3, "S3"), stops: s3.stops, control: pick(s1c, "S3") });

  const e500 = { order: [call("CreateOrderFromCart", Q.order, { cartId: "cart-1" }, { status: 500, data: null })] };
  const e1 = triageOf(twoWalks([e500, e500]));
  add("cycle-9-e1", "§11a-9", "a 500 on checkout is finding E1 and stops the journey (control: 200 with an order number)",
    { e1: [{ bin: "finding", step: "place order", op: "CreateOrderFromCart", stops: true }], stops: true, control: [] },
    { e1: pick(e1, "E1"), stops: e1.stops, control: pick(s1c, "E1") });

  // D-027/D-028: only a non-empty errors (or the whole data null) is E2; a null root without errors is O1, an empty
  // cart's ALL_LINE_ITEMS_UNSELECTED is O2, a call the page cancelled is O3 — context, never a stop.
  const Qc = "query GetShortCart { cart { id itemsQuantity validationErrors { errorCode objectType } } }";
  const shortCart = (q, code) => call("GetShortCart", Qc, {}, { data: { cart: { id: "c1", itemsQuantity: q, validationErrors: [{ errorCode: code, objectType: "ShoppingCart" }] } } });
  const homeWith = (...extra) => ({ home: [call("GetMenu", Q.menu, {}, { data: { menu: { id: "m1", name: "Main" } } }), products, ...extra] });
  const obs = (extra) => { const t = triageOf(twoWalks([homeWith(...extra), homeWith(...extra)])); return { dets: [...new Set(t.entries.filter((e) => e.bin === "finding").map((e) => e.detector))].sort(), stops: t.stops }; };
  add("cycle-9-observations", "§4.1a", "a null root without errors is O1, an empty cart's ALL_LINE_ITEMS_UNSELECTED is O2, a cancelled call is O3 — none stops; a non-empty errors is E2, any other validation code is E3, a network failure is E4 — they stop",
    { o1: { dets: ["O1"], stops: false }, o2: { dets: ["O2"], stops: false }, o3: { dets: ["O3"], stops: false }, e2: { dets: ["E2"], stops: true }, e3: { dets: ["E3"], stops: true }, e4: { dets: ["E4"], stops: true }, control: { dets: [], stops: false } },
    {
      o1: obs([call("GetMenu", Q.menu, { name: "footer" }, { data: { menu: null } })]),
      o2: obs([shortCart(0, "ALL_LINE_ITEMS_UNSELECTED")]),
      o3: obs([call("GetMenu", Q.menu, { name: "footer" }, { status: 0, failure: "net::ERR_ABORTED" })]),
      e2: obs([call("GetMenu", Q.menu, { name: "footer" }, { data: { menu: null }, errors: [{ message: "boom" }] })]),
      e3: obs([shortCart(0, "PRODUCT_UNAVAILABLE")]),
      e4: obs([call("GetMenu", Q.menu, { name: "footer" }, { status: 0, failure: "net::ERR_CONNECTION_RESET" })]),
      control: obs([]),
    });

  const scriptOld = reqs(twoWalks()[0]).map((c) => (c.operationName === "GetMenu" ? { ...c, op: "GetMenuOld", operationName: "GetMenuOld", query: Q.menuOld } : c));
  const docs = { GetMenuOld: Q.menuOld, GetProducts: Q.products, AddItem: Q.add, CreateOrderFromCart: Q.order };
  const both = triageOf(twoWalks(), { script: scriptOld, scriptDocs: docs });
  const oldHome = { home: [call("GetMenuOld", Q.menuOld, {}, { data: { menu: { id: "m1", name: "Main" } } }), products] };
  const one = triageOf(twoWalks([{}, oldHome]), { script: scriptOld, scriptDocs: docs });
  const renamed = (t) => t.entries.filter((e) => e.kind === "renamed").map((e) => ({ bin: e.bin, detector: e.detector, op: e.op, fix: e.fix ? e.fix.type : null }));
  add("cycle-9-rename", "§11a-9", "a rename seen in both walks is followed (super('Old') → super('New')); seen in one walk only it is S9, not applied",
    { both: [{ bin: "follow", detector: null, op: "GetMenu", fix: "rename" }], one: [{ bin: "finding", detector: "S9", op: "GetMenu", fix: "rename" }], oneStops: false },
    { both: renamed(both), one: renamed(one), oneStops: one.stops });

  // The followed rename is applied: super('GetMenuOld') → super('GetMenu') + graphql/GetMenu.graphql, journaled.
  {
    const root = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-cycle-"));
    try {
      const lt = join(root, "K6_Platform", "load-tests");
      mkdirSync(join(lt, "requests"), { recursive: true });
      mkdirSync(join(lt, "graphql"), { recursive: true });
      writeFileSync(join(lt, "requests", "GetMenuOld.js"), "export class GetMenuOld extends Request {\n    constructor() {\n        super('GetMenuOld')\n    }\n}\n");
      writeFileSync(join(lt, "graphql", "GetMenuOld.graphql"), `${Q.menuOld}\n`);
      const followed = both.entries.filter((e) => e.bin === "follow" && e.difference).map((e) => e.difference);
      const plan = planFix({ differences: followed }, { root, deps: { root, readFile: (f) => readFileSync(f, "utf8"), exists: existsSync } });
      const journal = journalFix({ entries: [{ id: "D1", bin: "follow", kind: "renamed", group: "Group1", step: "home", op: "GetMenu", applied: null }] }, plan, root);
      const cls = plan.edits.find((e) => e.rel.endsWith("requests/GetMenuOld.js"));
      add("cycle-9-rename-applied", "§11a-9", "the followed rename is applied in requests/ and graphql/ and journaled applied:true with its files and lines",
        { files: ["K6_Platform/load-tests/graphql/GetMenu.graphql", "K6_Platform/load-tests/requests/GetMenuOld.js"], superNew: true, applied: true, lines: [[3, 3], [1, 6]] },
        { files: plan.edits.map((e) => e.rel).sort(), superNew: !!cls && cls.after.includes("super('GetMenu')"), applied: journal.entries[0].applied, lines: (journal.entries[0].change?.files || []).map((f) => f.lines) });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  // One request class serves every group: fix refuses a rename onto a class that exists, a document only some
  // calling groups show, an operation another group holds, and a variable the final document still declares.
  {
    const root = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-shared-"));
    try {
      const lt = join(root, "K6_Platform", "load-tests");
      mkdirSync(join(lt, "requests"), { recursive: true });
      mkdirSync(join(lt, "graphql"), { recursive: true });
      const cls = (n, vars = "") => `export class ${n} extends Request {\n    constructor() {\n        super('${n}')\n    }\n    getVars(ctx){\n        return {\n${vars}        }\n    }\n}\n`;
      for (const n of ["Categories", "GetCategory", "GetMenu", "GetProducts"]) writeFileSync(join(lt, "requests", `${n}.js`), cls(n, n === "GetProducts" ? "            sort: ctx.sort,\n            query: ctx.query,\n" : ""));
      for (const n of ["Categories", "GetCategory", "GetMenu", "GetProducts"]) writeFileSync(join(lt, "graphql", `${n}.graphql`), `query ${n}($sort: String) { x }\n`);
      const deps = { root, readFile: (f) => readFileSync(f, "utf8"), exists: existsSync };
      const d = (group, fix, op) => ({ group, kind: fix.type === "rename" ? "renamed" : fix.type === "document" ? "selection-set-changed" : "variables-changed", fixability: "mechanical", op, fix });
      const plan = planFix({
        callers: { Categories: ["Group1"], GetCategory: ["Group1", "Group2"], GetMenu: ["Group1", "Group2"], GetProducts: ["Group1"] },
        held: ["GetCategory"],
        differences: [
          d("Group1", { type: "rename", from: "Categories", operationName: "GetCategory", text: "query GetCategory { y }" }, "GetCategory"),
          d("Group1", { type: "document", operationName: "GetMenu", text: "query GetMenu { z }" }, "GetMenu"),
          d("Group1", { type: "remove-variables", op: "GetProducts", keys: ["sort", "query"] }, "GetProducts"),
        ],
      }, { root, deps });
      const why = (op) => plan.notApplied.filter((n) => n.op === op).map((n) => /held|not followed/.test(n.reason) ? "held" : /already has a request class/.test(n.reason) ? "class-exists" : /not every group/.test(n.reason) ? "not-every-group" : /still declares/.test(n.reason) ? "still-declared" : n.reason);
      const prodEdit = plan.edits.find((e) => e.rel.endsWith("requests/GetProducts.js"));
      add("cycle-9-shared-class", "§11a-9", "a shared request class changes only when every calling group followed it: a held operation, a rename onto an existing class, a document one group of two shows, a variable the document still declares — not applied; an undeclared variable is removed",
        { GetCategory: ["held"], GetMenu: ["not-every-group"], GetProducts: ["still-declared"], removedQuery: true, keptSort: true },
        { GetCategory: why("GetCategory"), GetMenu: why("GetMenu"), GetProducts: why("GetProducts"), removedQuery: !!prodEdit && !prodEdit.after.includes("query: ctx.query"), keptSort: !!prodEdit && prodEdit.after.includes("sort: ctx.sort") });
      const plan2 = planFix({ callers: { Categories: ["Group1"], GetCategory: ["Group2"] }, held: [], differences: [d("Group1", { type: "rename", from: "Categories", operationName: "GetCategory", text: "query GetCategory { y }" }, "GetCategory")] }, { root, deps });
      add("cycle-9-rename-onto-class", "§11a-9", "a rename onto an operation the script already has a class for is wiring, not applied",
        { why: ["class-exists"], edits: 0 },
        { why: plan2.notApplied.map((n) => (/already has a request class/.test(n.reason) ? "class-exists" : n.reason)), edits: plan2.edits.length });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  // ── item 5: what may merge ──
  const gatePath = harnessGate();
  const harness = gatePath ? await import(pathToFileURL(gatePath).href) : null;
  const judge = (input) => (harness ? harness.judgeGate(input) : null);
  const plugin = (input) => checkBranchDiff(input.diffNames, "26-20") || checkOracle(input.baseSources, input.headSources);
  const model = gateInput({ diff: [`${LT}model.json`] });
  const loose = gateInput({ diff: [REQ], head: { [REQ]: LOOSE } });
  const fine = gateInput({ diff: [`${LT}graphql/GetMenu.graphql`] });
  const inconclusive = gateInput({ verdict: "INCONCLUSIVE" });
  const fail = gateInput({ verdict: "FAIL" });
  const commentOnly = gateInput({ diff: [REQ], head: { [REQ]: `// a comment\n${SRC}` } });
  add("cycle-5-gate", "§11a-5", "model.json or a loosened check() is refused by the plugin AND the harness gate; INCONCLUSIVE is not merged, FAIL is; a comment is not a check",
    { harness: true, modelPlugin: true, modelGate: false, loosePlugin: true, looseGate: false, finePlugin: null, fineGate: true, inconclusiveGate: false, failGate: true, commentOnlyPlugin: null, commentOnlyGate: true },
    {
      harness: !!harness,
      modelPlugin: !!plugin(model), modelGate: judge(model)?.merge ?? null,
      loosePlugin: !!plugin(loose), looseGate: judge(loose)?.merge ?? null,
      finePlugin: plugin(fine), fineGate: judge(fine)?.merge ?? null,
      inconclusiveGate: judge(inconclusive)?.merge ?? null, failGate: judge(fail)?.merge ?? null,
      commentOnlyPlugin: plugin(commentOnly), commentOnlyGate: judge(commentOnly)?.merge ?? null,
    });

  // ── epochs (§6.1a) ──
  const prev = { fingerprints: { "Group1/home": ["a", "b", "c", "d"], "Group1/add to cart": ["x"] }, steps: { Group1: ["home", "add to cart"] }, entries: [] };
  const many = newEpochs({ sprint: "26-20", previous: prev, current: { fingerprints: { "Group1/home": ["a", "e", "f", "g"], "Group1/add to cart": ["x"] }, steps: { Group1: ["home", "add to cart"] }, entries: [] } });
  const few = newEpochs({ sprint: "26-20", previous: prev, current: { fingerprints: { "Group1/home": ["a", "b", "c", "z"], "Group1/add to cart": ["x"] }, steps: { Group1: ["home", "add to cart"] }, entries: [] } });
  const stepAdded = newEpochs({ sprint: "26-20", previous: prev, current: { fingerprints: prev.fingerprints, steps: { Group1: ["home", "search", "add to cart"] }, entries: [] } });
  const e0 = { schemaVersion: 1, kind: "vc-loadtest-epochs", epochs: [{ action: "Group1/home", group: "Group1", step: "home", since: "26-18", reason: "x", decisions: [] }] };
  const appended = withSprintEpochs(e0, "26-20", many);
  const rewritten = { ...appended, epochs: appended.epochs.map((e) => (e.since === "26-18" ? { ...e, reason: "changed" } : e)) };
  const epochGate = (head) => (harness ? harness.judgeGate({ ...gateInput({ diff: [`${LT}reports/epochs.json`] }), baseEpochs: e0, headEpochs: head }).merge : null);
  add("cycle-epochs", "§6.1a", "3 of 4 fingerprints changed ⇒ new epoch; 1 of 4 ⇒ none; a step added ⇒ every action of the journey; append merges, a rewrite does not",
    { many: ["Group1/home"], few: [], stepAdded: ["Group1/add to cart", "Group1/home", "Group1/search"], appendGate: true, rewriteGate: false },
    { many: many.map((e) => e.action), few: few.map((e) => e.action), stepAdded: stepAdded.map((e) => e.action).sort(), appendGate: epochGate(appended), rewriteGate: epochGate(rewritten) });

  // ── report.html (§7.4) ──
  const input = reportFolder();
  const a = renderReport(input);
  const b = renderReport(reportFolder());
  const firstH2 = a.html.indexOf("<h2>");
  const top = a.html.slice(0, firstH2);
  add("cycle-report", "§7.4", "report.html is the same bytes from the same folder; the first page leads with the verdict, the best action, the finding and the change; an observation (O1) is listed apart from the findings, grouped",
    { sameBytes: true, verdictFirst: true, best: true, finding: true, change: true, observationApart: true, mdIsFirstPage: true },
    { sameBytes: a.html === b.html && a.md === b.md, verdictFirst: top.includes('class="v PASS"'), best: /Group1\/home: p95 800 ms \(-20\.0 % vs 1,000 ms\)/.test(top), finding: top.includes("D2 S1"), change: top.includes("applied 1: GetMenu"), observationApart: /Findings: 1\b/.test(a.md) && /Observations \(context, not blockers\): 1/.test(a.md) && a.md.includes("O1 GetMenu ×1") && !a.md.includes("D3 O1"), mdIsFirstPage: a.md.startsWith("# Load test 26-20: PASS") && !a.md.includes("<h2>") });

  // ── item 1 offline: nothing in the cycle asks; a blocked sprint has a report and no run ──
  const blocked = renderReport({ sprint: "26-21", folder: { decisions: { kind: "vc-loadtest-decisions", sprint: "26-21", outcome: "blocked-product", entries: [{ id: "D1", bin: "finding", detector: "E1", group: "Group1", step: "place order", op: "CreateOrderFromCart", message: "CreateOrderFromCart answered 500", stopsJourney: true }], debug: { attempts: [] } } }, epochs: { epochs: [] }, earlier: [] });
  add("cycle-1-blocked", "§11a-1", "a blocked sprint gets its report with no run: BLOCKED, why, the stopping finding — and no question in it",
    { head: true, why: true, finding: true, asks: false },
    { head: blocked.md.startsWith("# Load test 26-21: BLOCKED"), why: blocked.md.includes("the storefront, not the script"), finding: blocked.md.includes("D1 E1 Group1/place order CreateOrderFromCart") && blocked.md.includes("stops the journey"), asks: /\?\s*$|ask a person|approve/im.test(blocked.md) });
  return out;
}
