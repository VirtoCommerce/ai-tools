// scripts/reference/script.mjs — /loadtest-script, offline: the script side read from harness v2's FILES, the
// comparison with a browser walk, the dry-run of TypeScript, the smoke judge and the before/after page.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareScriptToWalk } from "../script-check/diff.mjs";
import { readHarFile } from "../script-check/har.mjs";
import { renderReport } from "../script-check/report-html.mjs";
import { scriptCalls } from "../script-check/script-files.mjs";
import { judgeSmoke, journeyOutcomes, runSmoke, tokensRefused } from "../script-check/smoke.mjs";
import { journalStepMapOnly, judgeGroup, runDryRun, stepMapOnly } from "../script-check/dry-run.mjs";
import { checkRequests, classForm, filledPaths, filterTerms, formOverlaps, matchVariants, proposeVariant, readForms } from "../script-check/forms.mjs";
import { diffGroup, shapeDiff } from "../script-check/diff.mjs";
import { prBody } from "../script-check/pr.mjs";
import { detectWalk, findingLimits, triage } from "../script-check/triage.mjs";
import { inMissingStep, keepDecided, markStep, performedSteps } from "../script-check/cycle.mjs";
import { addManualFinding, buildDecisions, decideEntry, pendingFollows } from "../lib/decisions.mjs";
import { validateDocuments } from "../script-check/schema.mjs";
import { readWalk } from "../script-check/walk.mjs";
import { errorLines as errorLinesOf } from "../run.mjs";
import { renameInModel } from "../script-check/fix.mjs";
import { poolLabel, poolOf, walkAccount } from "../lib/pool.mjs";
import { poolUser } from "../lib/sign-in.mjs";
import { openCheck } from "../script-check/resume.mjs";
import { deriveFlows } from "../script-check/flow.mjs";
import { flowData, stepRequests } from "../script-check/report-flow.mjs";
import { readdirSync } from "node:fs";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference", "script-check");
const LT = join(FX, "harness", "K6_Platform", "load-tests");
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const read = (f) => readFileSync(join(FX, f), "utf8");

/** A throw-away harness folder with a state file (and a profile): runSmoke reads and writes only there. */
function smokeRoot(script) {
  const root = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-smoke-"));
  mkdirSync(join(root, ".vc-loadtest"), { recursive: true });
  writeFileSync(join(root, ".vc-loadtest", "state.json"), JSON.stringify({ schemaVersion: 1, runs: {}, script }));
  writeFileSync(join(root, "project-profile.json"), JSON.stringify({ loadtest: { repo: { name: "VirtoCommerce/vc-loadtests", host: "github" } } }));
  return root;
}

export async function cases() {
  const out = [];
  const model = JSON.parse(readFileSync(join(LT, "model.json"), "utf8"));
  const script = scriptCalls(model, LT);
  out.push(row("s1", "the script side comes from model.json requestMap + graphql/ + operations/ (Token, Logout — the core's REST calls — left out)", { ops: ["GetMe", "GetMe", "GetProduct"], notes: [] }, { ops: script.groups.Group1.map((c) => c.op), notes: script.notes }));
  out.push(row("s2", "variables come from the object an operation's variables() returns, as a shape", { id: "null", storeId: "null" }, script.groups.Group1[2].variables));
  const walk = readHarFile(join(FX, "walk", "Group1.har.json"));
  const cmp = compareScriptToWalk({ walk: { Group1: walk.requests }, script: script.groups, scriptDocs: script.docs, outside: walk.outside });
  const kind = (op) => cmp.differences.filter((d) => d.op === op).map((d) => [d.kind, d.fixability]);
  out.push(row("s3", "a changed selection set is mechanical", [["selection-set-changed", "mechanical"]], kind("GetProduct")));
  out.push(row("s4", "an operation the page calls and the script does not is wiring", [["added", "wiring"]], kind("GetRecommendations")));
  out.push(row("s5", "no header note: the script's headers are not read from its files", 0, cmp.differences.filter((d) => d.kind === "header").length));
  out.push(row("s6", "the WebSocket is listed as outside the comparison", true, (walk.outside || []).some((o) => /WebSocket/.test(o))));
  const summary = JSON.parse(read("summary.json"));
  const run = JSON.parse(read("run.json"));
  const pass = judgeSmoke({ run, summary, log: read("smoke-pass.log"), model, changedOps: ["GetProduct"] });
  out.push(row("s7", "a smoke with only a stock (environment-data) error passes", { pass: true, errors: { "environment-data": 1 } }, { pass: pass.pass, errors: pass.errors }));
  const fail = judgeSmoke({ run, summary, log: read("smoke-fail.log"), model, changedOps: ["GetProduct"] });
  out.push(row("s8", "a script-class error fails the smoke", { pass: false, script: 1 }, { pass: fail.pass, script: fail.errors.script }));
  const exc = judgeSmoke({ run, summary, log: read("smoke-exception.log"), model });
  out.push(row("s9", "a k6 exception fails the smoke", false, exc.pass));
  const notCalled = judgeSmoke({ run, summary, log: read("smoke-pass.log"), model, changedOps: ["GetMe"] });
  out.push(row("s10", "a changed operation the smoke never called fails it", false, notCalled.pass));
  const breached = judgeSmoke({ run: { ...run, k6: { exitCode: 99 } }, summary, log: "", model });
  out.push(row("s11", "breached thresholds (exit 99) fail the smoke", false, breached.pass));
  const prod = judgeSmoke({ run, summary, log: 'LOADTEST_ERROR {"kind":"http","op":"GetProduct","status":500,"messages":["boom"]}', model, findingOps: ["GetProduct"] });
  out.push(row("s12", "a product error on an operation the walk already found broken blocks the run", { pass: false, blockedProduct: true }, { pass: prod.pass, blockedProduct: prod.blockedProduct }));
  const html = renderReport({ decisions: { sprint: "26-25", branch: "loadtest/sprint-26-25", outcome: "ready-for-run", entries: [{ id: "D1", bin: "follow", op: "<script>x</script>", message: "m", applied: true, change: { files: [] } }], smokes: { attempts: [] } }, diff: "" });
  out.push(row("s13", "the before/after page escapes what it shows and loads nothing from outside", { escaped: true, external: false }, { escaped: !html.includes("<script>x"), external: /<script|<link|src=/i.test(html) }));
  // A step marked missing (no password, no control) is not compared: its script calls are not "removed" by the site.
  const dir = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-marks-"));
  writeFileSync(join(dir, "Group1.walk1.steps.json"), JSON.stringify([{ step: "home" }, { step: "sign-in", missing: true }, { step: "product page" }]));
  const done = performedSteps(dir, "Group1", 1);
  rmSync(dir, { recursive: true, force: true });
  out.push(row("s14", "only the performed steps are compared (sign-in marked missing is left out)", ["home", "product page"], [...done]));
  // The product page was not walked: its GetProduct is absent from the walk. Compared with every step, the script's
  // GetProduct is reported as gone (removed, or renamed onto the page's GetRecommendations); with the performed steps
  // only, it is not.
  const noProduct = walk.requests.filter((r) => r.operationName !== "GetProduct");
  const removedOf = (calls) => compareScriptToWalk({ walk: { Group1: noProduct }, script: { Group1: calls }, scriptDocs: script.docs }).differences.filter((d) => d.kind === "removed" || (d.kind === "renamed" && d.from)).map((d) => (d.kind === "renamed" ? d.from : d.op));
  const walked = new Set(["home", "sign-in"]);
  out.push(row("s15", "a call of a step not walked is not reported as removed (control: with every step it is)", { performedOnly: [], everyStep: ["GetProduct"] }, { performedOnly: removedOf(script.groups.Group1.filter((c) => walked.has(c.step))), everyStep: removedOf(script.groups.Group1) }));
  // S8: one UI action that does two steps (Enter in the search box opens the results) is not a stop.
  const m2 = { groups: { G: { share: 100, steps: ["keyword search", "search results page"], requestMap: { "keyword search": ["GetSearchResults"], "search results page": ["SearchProducts"] } } } };
  const call = (i, op) => ({ id: `${i}-${op}`, stepIndex: i, graphql: true, operationName: op, url: "https://s.invalid/graphql", status: 200, data: {}, errors: [], method: "POST", firstParty: true, variables: {} });
  const s8 = (calls) => detectWalk({ group: "G", walk: 1, steps: [{ step: "keyword search" }, { step: "search results page" }], calls, noise: {}, console: [] }, { model: m2, limits: findingLimits(m2), firstPartyHosts: ["s.invalid"] }).filter((f) => f.detector === "S8").length;
  out.push(row("s16", "S8: the results were loaded by the previous step's action ⇒ no stop", 0, s8([call(0, "GetSearchResults"), call(0, "SearchProducts")])));
  out.push(row("s17", "S8 control: a step whose calls never came at all ⇒ S8", 1, s8([call(0, "GetSearchResults")])));
  // 0.4.4: the smoke reused a run of another sha; a wrong CI secret burned attempts; no check before CI.
  const HEAD = "c".repeat(40);
  const OLD = "0".repeat(40);
  const base = { sprint: "26-25", branch: "loadtest/sprint-26-25", sha: HEAD, phase: "smoking", dryRun: { sha: HEAD, pass: true, dirty: false } };
  let root = smokeRoot({ ...base, attempts: [{ n: 1, runId: "lt-old", sha: OLD, status: "running" }] });
  const launched = [];
  const stale = await runSmoke({ root, once: true, model, headOf: () => HEAD, launchSmoke: async () => { launched.push(HEAD); return { status: "dispatched", runId: "lt-new", sha: HEAD }; }, poll: () => ({ status: "running" }) });
  const after = JSON.parse(readFileSync(join(root, ".vc-loadtest", "state.json"), "utf8")).script.attempts;
  rmSync(root, { recursive: true, force: true });
  out.push(row("s18", "a running attempt at another sha is discarded, never reused; the new one runs at the head", { old: "discarded", launched: 1, running: HEAD, n: 1 }, { old: after.find((x) => x.runId === "lt-old").status, launched: launched.length, running: stale.status === "running" ? after.find((x) => x.runId === "lt-new").sha : stale.status, n: after.find((x) => x.runId === "lt-new").n }));
  root = smokeRoot({ ...base, dryRun: { sha: OLD, pass: true, dirty: false }, attempts: [] });
  const gate = await runSmoke({ root, once: true, model, headOf: () => HEAD, launchSmoke: async () => { throw new Error("must not dispatch"); } });
  rmSync(root, { recursive: true, force: true });
  out.push(row("s19", "smoke refuses until dry-run passed at the head", { status: "refused", dryRun: true }, { status: gate.status, dryRun: /dry-run has not passed/.test((gate.reasons || [])[0] || "") }));
  const tokenLog = ['LOADTEST_ERROR {"kind":"http","op":"Token","group":"Group1","status":400,"body":"{\\"error\\":\\"invalid_grant\\"}"}', 'LOADTEST_ERROR {"kind":"http","op":"Token","group":"Group3","status":400,"body":"{\\"error\\":\\"invalid_grant\\"}"}'].join("\n");
  out.push(row("s20", "every Token failed with invalid_grant ⇒ the CI's password is refused (one Token 500 ⇒ not)", [true, false], [tokensRefused({ summary, log: tokenLog }), tokensRefused({ summary, log: `${tokenLog}\nLOADTEST_ERROR {"kind":"http","op":"Token","status":500,"body":"boom"}` })]));
  root = smokeRoot({ ...base, attempts: [{ n: 1, runId: "lt-sec", sha: HEAD, status: "running" }] });
  const runDir = join(root, "test-results", "lt-sec");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run.json"), JSON.stringify({ ...run, k6: { exitCode: 99 } }));
  writeFileSync(join(runDir, "summary.json"), JSON.stringify(summary));
  writeFileSync(join(runDir, "log.txt"), tokenLog);
  const whoami = '{"check":{"n":2,"id":"pool","ok":true}}\n{"status":"ok","host":"stand.invalid","checks":[{"n":1,"id":"admin","ok":true},{"n":2,"id":"pool","ok":true,"detail":"pool signed in"}]}';
  const sec = await runSmoke({ root, once: true, model, headOf: () => HEAD, poll: () => ({ status: "completed" }), register: async () => ({ dir: runDir }), whoami: () => ({ code: 0, stdout: whoami }) });
  const st = JSON.parse(readFileSync(join(root, ".vc-loadtest", "state.json"), "utf8")).script;
  rmSync(root, { recursive: true, force: true });
  out.push(row("s21", "all Token invalid_grant + the pool signs in locally ⇒ blocked-secret, the attempt not counted, the command for the operator", { status: "blocked-secret", counted: false, failed: 0, operator: "gh secret set LOADTEST_ACCOUNT_PASSWORD -R VirtoCommerce/vc-loadtests" }, { status: sec.status, counted: sec.counted, failed: st.attempts.filter((x) => x.status === "failed").length, operator: sec.operator }));
  // dry-run on the fixture harness (fixtures/reference/dry-run/).
  const DR = resolve(FX, "..", "dry-run");
  const har = JSON.parse(readFileSync(join(DR, "walk.har.json"), "utf8"));
  const dr = runDryRun({ loadTests: join(DR, "harness", "K6_Platform", "load-tests"), hars: [har] });
  const g = (n) => dr.groups.find((x) => x.group === n);
  out.push(row("s22", "dry-run: TypeScript transpiled, a clean group passes — every check green, journey completed, cart target one line, no password needed", { ok: true, failed: 0, journeys: { completed: 1, skipped: 0, failed: 0 } }, { ok: g("Group1").ok, failed: g("Group1").checks.failed, journeys: (({ completed, skipped, failed }) => ({ completed, skipped, failed }))(g("Group1").journeys) }));
  out.push(row("s23", "dry-run: a think name methodology lacks fails the journey (journey_outcome failed + console.error)", { ok: false, failed: 1, named: true }, { ok: g("Group2").ok, failed: g("Group2").journeys.failed, named: g("Group2").problems.some((p) => /console\.error: .*think time "cartReview"/.test(p)) }));
  out.push(row("s24", "dry-run: more than 500 requests in one iteration fails it (a loop), recorded before the throw", true, !g("Group3").ok && g("Group3").problems.some((p) => /more than 500 requests/.test(p))));
  out.push(row("s27", "dry-run: the actual step map — an operation outside every step and in an undeclared step, a step that sent none of its own; an unreached step is only listed", { outside: true, undeclared: true, none: true, notEntered: ["cart"] }, { outside: g("Group4").problems.includes("sent outside every step(): GetMe"), undeclared: g("Group4").problems.some((p) => /step "home" sent GetMe, which model\.json requestMap does not declare there/.test(p)), none: g("Group4").problems.some((p) => /step "home" was entered and sent none/.test(p)), notEntered: g("Group4").steps.notEntered }));
  out.push(row("s28", "the smoke's journey outcomes are read (summary sub-metrics, console lines); a failed journey fails the smoke (harness v2 catches script exceptions)", { pass: false, byGroup: { Group1: { failed: 1 } }, failures: [{ group: "Group1", message: "boom" }] }, (() => {
    const sum = { ...summary, metrics: { ...summary.metrics, "journey_outcome{scenario:Group1,result:failed}": { values: { count: 1 } } } };
    const v = judgeSmoke({ run, summary: sum, log: `${read("smoke-pass.log")}\ntime="t" level=error msg="Group1: journey failed: boom" source=console`, model, changedOps: ["GetProduct"] });
    return { pass: v.pass, byGroup: v.journeys.byGroup, failures: journeyOutcomes({ summary: sum, log: 'msg="Group1: journey failed: boom"' }).failures };
  })()));
  // The variant forms (harness Rule 5, D-078): declared in the operation classes, matched on both sides.
  const forms = readForms(join(FX, "forms", "load-tests"));
  out.push(row("s29", "forms: only operations with a variant are read; an input form from its literal, a document variant from its file; two forms one request can satisfy are a declaration error", { ops: ["Cat", "Search"], family: { filled: ["sort", "filter.ids[]"], empty: ["query"] }, tree: null, docs: true, errors: ["the forms of Search_Block and Search_Family overlap: one request can satisfy both — add a path one needs filled and the other needs empty (Rule 5)"] }, { ops: Object.keys(forms.byOp).sort(), family: forms.byOp.Search.find((v) => v.name === "Search_Family").form, tree: forms.byOp.Cat.find((v) => v.name === "Cat_Tree").form, docs: Object.values(forms.byOp).flat().every((v) => typeof v.document === "string"), errors: forms.errors }));
  const searchDoc = read("forms/load-tests/graphql/Search.graphql");
  const req = (variables, extra = {}) => ({ group: "G", walk: 1, step: "home", operationName: "Search", query: searchDoc, filled: filledPaths(variables), id: "G.walk1#1", ...extra });
  const harForms = checkRequests(forms.byOp, [
    req({ query: "printer", first: 16, sort: "" }),
    req({ query: null, first: null, after: "0" }),
    req({ query: "", first: 16 }),
    req({ query: "", first: null, sort: "name:asc", filter: { ids: ["p1"] } }),
    { group: "G", walk: 1, step: "category", operationName: "Cat", query: 'query Cat { category(id: "c-1") { id name } }', filled: [], id: "G.walk1#9" },
  ]);
  out.push(row("s30", "forms, HAR side: a form per variant; an inlined value is not a new document; a form nobody declares and one two variants share are reported, a variant no call took is listed", { matched: { Search_Phrase: 1, Search_Block: 1, Cat_Info: 1 }, unmatched: [["Search", "first"]], ambiguous: [["Search", ["Search_Block", "Search_Family"]]], unseen: ["Search_Family", "Cat_Tree"] }, { matched: harForms.matched, unmatched: harForms.unmatched.map((u) => [u.operationName, u.filled]), ambiguous: harForms.ambiguous.map((u) => [u.operationName, u.variants]), unseen: harForms.unseen }));
  const tri = triage({ model: { groups: { G: { steps: ["home"] } } }, walks: {}, diffs: {}, forms: { ...harForms, errors: ["X (x.ts): the form is not an object literal"] }, firstPartyHosts: [] });
  out.push(row("s31", "forms in the triage: F1 (no declared form) and F2 (two variants, an unreadable form) are findings that stop nothing", { F1: 1, F2: 2, stops: false }, { F1: tri.entries.filter((e) => e.detector === "F1").length, F2: tri.entries.filter((e) => e.detector === "F2").length, stops: tri.stops }));
  const judged = judgeGroup({ group: "G", requests: 2, outcomes: [{ result: "completed" }], forms: [
    { name: "Search_Phrase", operationName: "Search", query: searchDoc, filled: ["first", "query"] },
    { name: "Search_Block", operationName: "Search", query: searchDoc, filled: ["first"] },
    { name: "Search_Family", operationName: "Search", query: searchDoc, filled: ["filter", "filter.ids", "filter.ids[]", "sort"] },
  ] }, {}, forms.byOp);
  out.push(row("s32", "forms in the dry-run: a variant whose variables() does not send its own form fails; one that also matches another variant fails", { ok: false, block: true, overlap: true, phrase: false }, { ok: judged.ok, block: judged.problems.some((p) => /^Search_Block is sent with first, which no variant declares/.test(p)), overlap: judged.problems.some((p) => /^Search_Family's request .* matches Search_Block too/.test(p)), phrase: judged.problems.some((p) => p.startsWith("Search_Phrase")) }));
  // The comparison by variant (Rule 5): each walk call meets the script's calls of its own variant, whatever the order.
  const walkCall = (seq, variables, extra = {}) => { const r = { seq, operationName: "Search", query: searchDoc, variables: {}, filled: filledPaths(variables), headers: {}, ...extra }; const h = matchVariants(forms.byOp[r.operationName], r); return { ...r, variant: h.length === 1 ? h[0] : null }; };
  const scriptCall = (op, variables, operationName = "Search") => ({ op, operationName, step: "home", variables, headers: {} });
  const byVariant = diffGroup("G", [walkCall(1, { query: null, first: null }, { variables: { query: "null", first: "null" } }), walkCall(2, { query: "printer", first: 16 }, { variables: { query: "string", first: "number" } })],
    [scriptCall("Search_Phrase", { query: "null", first: "null" }), scriptCall("Search_Block", { query: "null", first: "null" }), scriptCall("Search_Family", { sort: "null", filter: "null", first: "null" })], {}, forms.byOp);
  out.push(row("s33", "comparison by variant: the walk's Block-then-Phrase meets the script's Phrase-then-Block with no variable difference; a variant the walk did not reach is a note, not a removed call", { kinds: [["variant-not-sent", "Search_Family", "note"], ["order", null, "note"]] }, { kinds: byVariant.map((d) => [d.kind, d.op || null, d.fixability]) }));
  const catDoc = read("forms/load-tests/graphql/Cat.graphql");
  const inlinedSame = diffGroup("G", [{ seq: 1, operationName: "Cat", query: 'query Cat { category(id: "c-1") { id name } }', variables: {}, filled: [], headers: {}, variant: "Cat_Info" }], [scriptCall("Cat_Info", { id: "null" }, "Cat")], {}, forms.byOp);
  const inlinedMore = diffGroup("G", [{ seq: 1, operationName: "Cat", query: 'query Cat { category(id: "c-1") { id name slug } }', variables: {}, filled: [], headers: {}, variant: "Cat_Info" }], [scriptCall("Cat_Info", { id: "null" }, "Cat")], {}, forms.byOp);
  out.push(row("s34", "a value the page inlines where the script sends a variable is no difference; a changed selection that also inlines one is wiring (the id is never hard-coded into graphql/)", { same: [], more: [["selection-set-changed", "wiring"]], doc: true }, { same: inlinedSame.map((d) => d.kind), more: inlinedMore.map((d) => [d.kind, d.fixability]), doc: catDoc.includes("$id") }));
  out.push(row("s35", "a spread in variables() hides its keys: the walk's keys it may hold are not 'added', the spread is not 'removed'", { added: [], removed: [] }, (({ added, removed }) => ({ added, removed }))(shapeDiff({ command: { shipment: {}, "...": "null" } }, { command: { shipment: {}, storeId: "string", userId: "string" } }))));
  out.push(row("s36", "F1's proposal: the form that sets the call apart from every declared variant, the suffix rule by the operation's type", { form: { filled: ["first"], empty: ["query", "sort"] }, kind: "input", type: "query", excludesAll: true }, (() => {
    const call = { query: searchDoc, filled: filledPaths({ query: "", first: 16 }) };
    const pr = proposeVariant("Search", forms.byOp.Search, call);
    return { form: pr.form, kind: pr.kind, type: pr.type, excludesAll: matchVariants([...forms.byOp.Search, { name: "Search_New", document: forms.byOp.Search[0].document, form: pr.form }], call).join() === "Search_New" };
  })()));
  out.push(row("s37", "a filter expression's term names are its shape (filter:<term>), a phrase or an address line has none", { filter: ["category.subtree", "price.USD", "productfamilyid"], phrase: [], address: [], paths: ["filter", "filter:category.subtree", "filter:productfamilyid"] }, { filter: filterTerms("category.subtree:c1/c2 price.USD:(0 TO) productfamilyid:p7"), phrase: filterTerms("laser printer"), address: filterTerms("Suite: 4"), paths: filledPaths({ filter: "category.subtree:c1 productfamilyid:p7" }) }));
  out.push(row("s38", "an operation with no variants: a new field with a literal argument is a mechanical document change, not an inlined value", { kinds: [["selection-set-changed", "mechanical"]] }, { kinds: diffGroup("G", [{ seq: 1, operationName: "GetMe", query: "query GetMe($id: String!) { me(id: $id) { id images(first: 5) { url } } }", variables: { id: "string" }, filled: ["id"], headers: {} }], [{ op: "GetMe", operationName: "GetMe", step: "home", variables: { id: "string" }, headers: {} }], { GetMe: "query GetMe($id: String!) { me(id: $id) { id } }" }, forms.byOp).map((d) => [d.kind, d.fixability]) }));
  out.push(row("s39", "document variants: a field the page added to one variant's document keeps the call on that variant (a document change against its file); a document with other root fields is a variant of its own", { info: ["Cat_Info"], kinds: [["selection-set-changed", "mechanical", "Cat.graphql"]], other: [], proposal: "document" }, (() => {
    const q = "query Cat($id: String!) { category(id: $id) { id name slug } }";
    const info = matchVariants(forms.byOp.Cat, { query: q, filled: ["id"] });
    const d = diffGroup("G", [{ seq: 1, operationName: "Cat", query: q, variables: { id: "string" }, filled: ["id"], headers: {}, variant: info[0] }], [scriptCall("Cat_Info", { id: "string" }, "Cat")], {}, forms.byOp);
    const otherQ = "query Cat { breadcrumbs { id } }";
    return { info, kinds: d.map((x) => [x.kind, x.fixability, x.fix && x.fix.file]), other: matchVariants(forms.byOp.Cat, { query: otherQ, filled: [] }), proposal: proposeVariant("Cat", forms.byOp.Cat, { query: otherQ, filled: [] }).kind };
  })()));
  out.push(row("s40", "a quote inside a filter value (O'Neil) is part of the value, not the start of a quoted token", { terms: ["brand", "category.subtree"], quoted: ["brand", "category.subtree"] }, { terms: filterTerms("brand:O'Neil category.subtree:c1"), quoted: filterTerms('brand:"Acme Inc" category.subtree:c1') }));
  out.push(row("s41", "forms checked from the declarations: a variant with no form beside a sibling on its document is an error; a filled path inside a path the sibling needs empty excludes it", { bare: true, nested: [] }, (() => {
    const doc = "query S($q: String) { s(q: $q) { id } }";
    const bare = formOverlaps([{ name: "S", document: doc, form: null }, { name: "S_X", document: doc, form: { filled: ["q"], empty: [] } }]);
    const nested = formOverlaps([{ name: "P_Init", document: doc, form: { filled: [], empty: ["command.payment"] } }, { name: "P_Update", document: doc, form: { filled: ["command.payment.code"], empty: [] } }]);
    return { bare: bare.length === 1 && /^S shares its document with S_X and declares no form/.test(bare[0]), nested };
  })()));
  // The colour page and the PR description: the critical changes first, nothing from outside.
  const classes = { changes: [{ zone: "model", path: "model.json#modelVersion", kind: "changed", class: "critical", critical: "comparability", detail: "modelVersion 447ef39c → bde47e47: new history line" }, { zone: "thresholds", path: "model.json#thresholds.sprint-closed.operations.InitializeApplication", kind: "changed", class: "critical", critical: "thresholds", detail: "GetStore → InitializeApplication" }, { zone: "pauses", path: "model.json#methodology.think.cartReview", kind: "added", class: "critical", critical: "load", detail: "cartReview" }, { zone: "script", path: "operations/store.ts", kind: "changed", class: "script", critical: null, detail: "changed" }], versions: { before: { modelVersion: "447ef39c", profiles: {} }, after: { modelVersion: "bde47e47", profiles: {} }, newHistoryLine: true }, thresholds: [{ profile: "sprint-closed", op: "InitializeApplication", from: "GetStore", before: { p95Ms: 289 }, after: { p95Ms: 289 }, action: "renamed — carried over, re-derive" }], delays: [{ name: "cartReview", min: 3, max: 6, status: "new", note: "", estimate: true }], newOps: ["GetPageContext"], steps: {} };
  const page = renderReport({ decisions: { sprint: "26-25", branch: "loadtest/sprint-26-25", outcome: "following", entries: [], smokes: { attempts: [] } }, classes, diff: "diff --git a/K6_Platform/load-tests/model.json b/K6_Platform/load-tests/model.json\n+      \"cartReview\": [3, 6],\n" });
  const at = (x) => page.indexOf(x);
  out.push(row("s25", "the page: CRITICAL labels, the critical block right after the verdict, the diff file marked, nothing external", { labels: true, firstAfterVerdict: true, fileMarked: true, external: false, newLine: true }, { labels: page.includes("CRITICAL: thresholds") && page.includes("CRITICAL: load"), firstAfterVerdict: at('class="verdict"') < at('class="crit"') && at('class="crit"') < at('class="cards"'), fileMarked: /<details class="critfile">/.test(page), external: /<script|<link|src=|url\(/i.test(page), newLine: page.includes("447ef39c") && page.includes("new history line: the load itself changed, so the first clean run after it becomes the new base") }));
  const body = prBody({ decisions: { entries: [], smokes: { passedSha: HEAD } }, classes, sprint: "26-25", repoUrl: "https://github.com/o/r" });
  out.push(row("s26", "the PR description: smoke and passedSha, the page link, Critical before the rest", { smoke: true, link: true, order: true }, { smoke: body.includes(`\`${HEAD.slice(0, 12)}\``), link: body.includes("reports/26-25/script-update.html"), order: body.indexOf("## Critical — owner approval needed") > 0 && body.indexOf("## Critical") < body.indexOf("## Other changes") }));
  // 0.5.3 — the defects the stale-script drill (docs/superpowers/plans/vc-loadtest/drill) and the live 26-26 run found.
  {
    const m3 = { groups: { G: { share: 100, steps: ["home"], requestMap: { home: ["GetMenu"] } } } };
    const c = (id) => ({ id, stepIndex: 0, graphql: true, operationName: "GetMenu", url: "https://s.invalid/graphql", status: 200, data: { menu: {} }, errors: [], method: "POST", firstParty: true, variables: { name: "main" } });
    const w = (n) => ({ group: "G", walk: n, steps: [{ step: "home" }], calls: [c(`${n}a`), c(`${n}b`)], noise: {}, console: [] });
    const d = (kind, fixability) => ({ group: "G", kind, op: "GetMenu", fixability, message: `${kind} GetMenu`, ...(fixability === "mechanical" ? { fix: { type: "document", operationName: "GetMenu", text: "query GetMenu { menu { title } }" } } : {}) });
    const binOf = (kind, fx) => triage({ model: m3, walks: { G: [w(1), w(2)] }, diffs: { G: [[d(kind, fx)], [d(kind, fx)]] }, scriptCounts: { G: { GetMenu: 1 } }, forms: {}, firstPartyHosts: ["s.invalid"] }).entries.find((e) => e.kind === kind && e.op === "GetMenu")?.bin;
    out.push(row("s42", "S1 (a repeated call) does not hold a change of the operation's document; it still holds a change of the calls (added)", { document: "follow", added: "finding" }, { document: binOf("selection-set-changed", "mechanical"), added: binOf("added", "wiring") }));
  }
  {
    const M = '{\n  "groups": { "G": { "requestMap": { "s": ["A", "Old"] } } },\n  "thresholds": {\n    "p": {\n      "_base": { "Old": 1 },\n      "operations": { "Old": { "p95Ms": 5 } }\n    }\n  }\n}\n';
    const r = JSON.parse(renameInModel(M, "Old", "New"));
    // Review nit #53 (0.5.4): a threshold whose value is a number or null is renamed too, never left under the old key.
    const N = JSON.parse(renameInModel(M.replace('"Old": { "p95Ms": 5 }', '"Old": null'), "Old", "New") || "null");
    out.push(row("s52", "a rename moves a threshold key whose value is null", { ops: ["New"], carried: { New: "Old" } }, { ops: N && Object.keys(N.thresholds.p.operations), carried: N && N.thresholds.p._carriedOver }));
    out.push(row("s43", "a rename moves the step map and thresholds.*.operations, carries the threshold over, leaves _base (a sprint may not change it)", { map: ["A", "New"], ops: ["New"], carried: { New: "Old" }, base: ["Old"], taken: null }, { map: r.groups.G.requestMap.s, ops: Object.keys(r.thresholds.p.operations), carried: r.thresholds.p._carriedOver, base: Object.keys(r.thresholds.p._base), taken: renameInModel(M.replace('"A"', '"New"'), "Old", "New") }));
  }
  out.push(row("s44", "a step-map entry neither the walks nor the script send there is named; one the script sends, or one the walks still send, is not", [{ group: "G", step: "home", op: "GetOrders" }], stepMapOnly([{ group: "G", steps: { unsent: { home: ["GetOrders", "GetProductConfigurations"] } } }], [{ kind: "removed", group: "G", op: "GetOrders" }, { kind: "added", group: "G", op: "GetProductConfigurations" }])));
  {
    const sum = (r) => ({ ...summary, metrics: { ...summary.metrics, [`journey_outcome{scenario:Group1,result:${r}}`]: { values: { count: 1 } } } });
    const skipped = judgeSmoke({ run, summary: sum("skipped"), log: read("smoke-pass.log"), model, changedOps: ["GetProduct"] });
    const completed = judgeSmoke({ run, summary: sum("completed"), log: read("smoke-pass.log"), model, changedOps: ["GetProduct"] });
    out.push(row("s45", "a smoke in which a group completed no journey (every one skipped at sign-in) does not pass; one that completed does", { skipped: false, why: true, completed: true }, { skipped: skipped.pass, why: skipped.reasons.some((x) => /no journey completed in Group1/.test(x)), completed: completed.pass }));
  }
  {
    const HEAD2 = "d".repeat(40);
    const root2 = smokeRoot({ sprint: "26-25", branch: "loadtest/sprint-26-25", sha: HEAD2, phase: "passed", passedSha: HEAD2, passedAt: "t", dryRun: { sha: HEAD2, pass: true, dirty: false }, attempts: [{ n: 1, runId: "lt-1", sha: HEAD2, status: "passed" }] });
    const fired = [];
    const kept = await runSmoke({ root: root2, once: true, model, headOf: () => HEAD2, launchSmoke: async () => { fired.push(1); return { status: "dispatched", runId: "lt-2", sha: HEAD2 }; }, poll: () => ({ status: "running" }) });
    const again = await runSmoke({ root: root2, once: true, again: true, model, headOf: () => HEAD2, launchSmoke: async () => { fired.push(2); return { status: "dispatched", runId: "lt-2", sha: HEAD2 }; }, poll: () => ({ status: "running" }) });
    const st = JSON.parse(readFileSync(join(root2, ".vc-loadtest", "state.json"), "utf8")).script;
    rmSync(root2, { recursive: true, force: true });
    out.push(row("s46", "a passed smoke stays passed; `smoke --again` starts a new attempt at the same head and keeps the earlier pass as superseded", { kept: "passed", again: "running", fired: [2], passedSha: undefined, superseded: [HEAD2] }, { kept: kept.status, again: again.status, fired, passedSha: st.passedSha, superseded: (st.supersededPass || []).map((p) => p.sha) }));
  }
  {
    // Harness v2 in CI: the workflow's ##[error] annotation keeps the JSON escaped once, with no msg="…" around it.
    const line = (g) => `load-test\tRun test\t2026-12-18T09:23:28Z ##[error]     LOADTEST_ERROR {\\"kind\\":\\"http\\",\\"op\\":\\"Token\\",\\"group\\":\\"${g}\\",\\"status\\":400,\\"body\\":\\"{\\\\\\"error\\\\\\":\\\\\\"invalid_grant\\\\\\"}\\"}`;
    const log = ["Group1", "Group2"].map(line).join("\n");
    out.push(row("s48", "LOADTEST_ERROR lines of the workflow's ##[error] annotation (escaped once, no msg=) are read: every Token refused with invalid_grant", { tokens: 2, refused: true }, { tokens: errorLinesOf(log).filter((e) => e.op === "Token" && e.status === 400).length, refused: tokensRefused({ summary: null, log }) }));
  }
  {
    // keepDecided carries a reason only to the SAME entry to the last field (0.5.4 review: a looser key matched two
    // different changes in four rounds running). A changed count, step, operation or difference starts open.
    const e0 = { bin: "follow", kind: "added", group: "G", step: "s", op: "A", message: "the page calls A in this journey (2×); the script does not", difference: { kind: "added", op: "A", calls: 2 } };
    const prev = { entries: [{ ...e0, applied: false, change: { reason: "the walk only cleared the cart" } }] };
    const open = (patch) => ({ ...e0, ...patch, applied: null, change: null });
    const next = keepDecided(prev, { summary: { notApplied: 0 }, entries: [
      open({}),
      open({ message: "the page calls A in this journey (3×); the script does not", difference: { kind: "added", op: "A", calls: 3 } }),
      open({ step: "t" }),
      open({ op: "A2" }),
      open({ difference: { kind: "added", op: "A", calls: 2, documentExists: false } }),
    ] });
    out.push(row("s47", "a triage again keeps the earlier reason of the same entry only; another count, step, operation or difference starts open", { same: "the walk only cleared the cart", count: null, step: null, op: null, difference: null, notApplied: 1 }, { same: next.entries[0].change && next.entries[0].change.reason, count: next.entries[1].change, step: next.entries[2].change, op: next.entries[3].change, difference: next.entries[4].change, notApplied: next.summary.notApplied }));
    // Review round 5 (0.5.4): the journal itself keeps the difference (as differenceKey) — two pairs of documents under
    // one name read the same message; built as triage builds it, the reason stays with the first pair only.
    const docsTri = (documents) => ({ entries: [{ bin: "follow", kind: "different-documents", group: "G", step: "s", op: "X", message: "the page sends 2 different documents under the name X", difference: { kind: "different-documents", group: "G", op: "X", count: 2, documents } }], noise: {} });
    const was = buildDecisions({ sprint: "26-26", branch: "b", checkId: "c", triage: docsTri(["a", "b"]) });
    Object.assign(was.entries[0], { applied: false, change: { reason: "kept: the same work" } });
    const same = keepDecided(was, buildDecisions({ sprint: "26-26", branch: "b", checkId: "c", triage: docsTri(["a", "b"]) }));
    const other = keepDecided(was, buildDecisions({ sprint: "26-26", branch: "b", checkId: "c", triage: docsTri(["c", "d"]) }));
    out.push(row("s55", "a journal built from a triage keeps the difference: the same documents keep the reason, other documents under the same message start open", { same: "kept: the same work", other: null }, { same: same.entries[0].change && same.entries[0].change.reason, other: other.entries[0].change }));
  }
  {
    // Round 1 of 0.5.3's review: a smoke fails for a group stopped at a refused sign-in, not for a legit skip or a group
    // with share 0 (k6 writes its outcomes with count 0); a smoke in which no group completed anything fails.
    const sum = (rows) => ({ ...summary, metrics: { ...summary.metrics, ...Object.fromEntries(rows.map(([g, r, n]) => [`journey_outcome{scenario:${g},result:${r}}`, { values: { count: n } }])) } });
    const legit = judgeSmoke({ run, summary: sum([["Group1", "completed", 0], ["Group1", "skipped", 1], ["Group2", "completed", 1], ["Group9", "completed", 0], ["Group9", "skipped", 0], ["Group9", "failed", 0]]), log: read("smoke-pass.log"), model, changedOps: ["GetProduct"] });
    const tok = `load-test\tRun test\t2026-12-18T09:23:28Z ##[error]     LOADTEST_ERROR {\\"kind\\":\\"http\\",\\"op\\":\\"Token\\",\\"group\\":\\"Group1\\",\\"status\\":400,\\"body\\":\\"x\\"}`;
    const refused = judgeSmoke({ run, summary: sum([["Group1", "completed", 0], ["Group1", "skipped", 1], ["Group2", "completed", 1]]), log: `${read("smoke-pass.log")}\n${tok}`, model, changedOps: ["GetProduct"] });
    const none = judgeSmoke({ run, summary: sum([["Group1", "completed", 0], ["Group1", "skipped", 1], ["Group2", "completed", 0], ["Group2", "skipped", 1]]), log: read("smoke-pass.log"), model, changedOps: ["GetProduct"] });
    const idleOf = (v) => v.reasons.filter((x) => /no journey completed/.test(x)).join(" ");
    // Review nit #33 (0.5.4): a Token line without a group is read as refused in every group that ran.
    const anyTok = tok.replace('\\"group\\":\\"Group1\\",', "");
    const anyRefused = judgeSmoke({ run, summary: sum([["Group1", "completed", 0], ["Group1", "skipped", 1], ["Group2", "completed", 1]]), log: `${read("smoke-pass.log")}\n${anyTok}`, model, changedOps: ["GetProduct"] });
    out.push(row("s51", "a refused sign-in whose error line names no group fails a group with no completed journey", true, anyTok !== tok && /Group1/.test(idleOf(anyRefused))));
    out.push(row("s49", "no journey completed: a legit skip and a share-0 group pass; a refused sign-in in one group, or no group completing, fails", { legit: "", refused: true, none: true }, { legit: idleOf(legit), refused: /Group1/.test(idleOf(refused)) && !/Group2/.test(idleOf(refused)), none: /Group1/.test(idleOf(none)) && /Group2/.test(idleOf(none)) }));
  }
  {
    const entries = [{ kind: "removed", group: "G", op: "A", applied: false, change: { reason: "the walks no longer send A here — …" } }, { kind: "removed", group: "G", op: "B", applied: false, change: { reason: "kept: depends on a configurable product" } }];
    journalStepMapOnly(entries, [{ group: "G", step: "home", op: "A" }, { group: "G", step: "home", op: "B" }]);
    // Review nit #27 (0.5.4): a form's string escapes decode as in TypeScript.
    out.push(row("s54", "a form path's escapes decode (\\n, \\u0041, \\x42, \\u{43}, \\')", ["a\nb", "ABC'"], classForm("readonly form = { filled: ['a\\nb', '\\u0041\\x42\\u{43}\\''] }").filled));
    // Review nit #52 (0.5.4): an earlier dry-run's reason for an entry it no longer names does not stay.
    const later = [{ kind: "removed", group: "G", op: "A", applied: false, change: { reason: "listed in the step map only (home): …" } }];
    journalStepMapOnly(later, []);
    out.push(row("s53", "the dry-run's own reason goes when it no longer names the entry", false, /^listed in the step map only/.test(later[0].change.reason)));
    out.push(row("s50", "the dry-run names a step-map-only entry in fix's reason, never over the agent's own", { a: true, b: "kept: depends on a configurable product" }, { a: entries[0].change.reason.startsWith("listed in the step map only (home)"), b: entries[1].change.reason }));
  }
  {
    // D-084 (0.5.5): one shared account pool at the top level of model.json; an older harness keeps a range per group.
    const groups = { Group1: { orders: "none" }, Group3: { orders: "creates" } };
    const shared = { accounts: { prefix: "acc", domain: "example.invalid", ranges: [{ from: 1, to: 500 }, { from: 951, to: 5000 }] }, groups };
    const old = { groups: { Group1: { orders: "none", accounts: { prefix: "acc", domain: "example.invalid", from: 1, to: 250 } }, Group3: { orders: "creates", accounts: { prefix: "acc", domain: "example.invalid", from: 1001, to: 5000 } } } };
    out.push(row("s56", "poolOf reads the shared pool: every group gets it, its ranges kept in order", { shared: true, label: "acc1–500, 951–5000@example.invalid", same: true },
      { shared: poolOf(shared)?.shared, label: poolLabel(poolOf(shared)), same: JSON.stringify(poolOf(shared, "Group1")) === JSON.stringify(poolOf(shared, "Group3")) }));
    out.push(row("s57", "poolOf reads an older harness: the named group's own range, else the first group's", { g3: "acc1001–5000@example.invalid", first: "Group1", shared: false },
      { g3: poolLabel(poolOf(old, "Group3")), first: poolOf(old)?.group, shared: poolOf(old, "Group3")?.shared }));
    out.push(row("s58", "the walk account and the sign-in check's account: the pool's first on the shared shape; as before on the old one", { shared: ["acc1@example.invalid", "acc1@example.invalid"], old: ["acc1001@example.invalid", "acc1@example.invalid"] },
      { shared: [walkAccount(shared)?.login, poolUser(shared)], old: [walkAccount(old)?.login, poolUser(old)] }));
    const bad = (accounts) => poolOf({ accounts, groups });
    out.push(row("s59", "a malformed shared pool names no account (no ranges, a range upside down, no domain); no pool at all neither", [null, null, null, null, null],
      [bad({ prefix: "acc", domain: "example.invalid", ranges: [] }), bad({ prefix: "acc", domain: "example.invalid", ranges: [{ from: 9, to: 2 }] }), bad({ prefix: "acc", ranges: [{ from: 1, to: 2 }] }), walkAccount({ groups }), poolUser({ groups })]));
  }
  {
    // D-085 (0.5.7, F-49): a second /loadtest-script continues the sprint's open check; a new one only on --new or when
    // the check no longer describes the branch.
    const B = "loadtest/sprint-99-02";
    const at = (sha, created = false) => ({ branch: B, sha, created });
    const base = { sprint: "99-02", branch: B, sha: "a1", checkId: "chk-1" };
    const go = (prev, o = {}) => openCheck({ prev: { ...base, ...prev }, sprint: "99-02", branch: at(o.sha || prev.sha || "a1", o.created), fresh: o.fresh, harDir: o.harDir ?? true, saved: o.saved || [], groups: ["Group1", "Group3"], maxAttempts: 3 });
    const smoking = go({ phase: "smoking", attempts: [{ n: 1, runId: "r1", status: "failed" }] });
    out.push(row("s60", "a smoking check resumes with its attempts: 1 of 3 used, nothing running", { resume: true, phase: "smoking", attempts: { used: 1, failed: 1, max: 3, running: null } }, { resume: smoking.resume, phase: smoking.phase, attempts: smoking.attempts }));
    const running = go({ phase: "smoking", attempts: [{ n: 1, runId: "r1", status: "failed" }, { n: 2, runId: "r2", status: "running" }, { n: 2, runId: "r0", status: "discarded" }] });
    out.push(row("s61", "an attempt in CI is waited for, never launched again; a discarded one does not count", { running: "r2", used: 2, wait: true }, { running: running.attempts.running, used: running.attempts.used, wait: /never launch another/.test(running.next) }));
    const walking = go({ phase: "walking" }, { saved: ["Group1.walk1.har", "Group1.walk2.har", "Group3.walk1.har"] });
    out.push(row("s62", "a check still walking names only the walks missing", ["Group3.walk2"], walking.walksMissing));
    out.push(row("s63", "fixed: smoke when the dry-run passed at the head, else dry-run first", ["smoke", "dry-run, then smoke"],
      [go({ phase: "fixed", dryRun: { sha: "a1", pass: true, dirty: false } }).next, go({ phase: "fixed", dryRun: { sha: "a0", pass: true, dirty: false } }).next]));
    const done = go({ phase: "passed", pr: { number: 236 } });
    const toReport = go({ phase: "blocked-smoke" });
    out.push(row("s64", "passed with its PR is «nothing left»; blocked without a PR goes to report and pr", { done: true, report: true }, { done: done.resume && /^nothing left/.test(done.next), report: toReport.resume && /^report/.test(toReport.next) }));
    const why = (r) => (r.resume ? "resumed" : r.reason);
    out.push(row("s65", "a new check: --new, a branch moved since or cut anew, lost HARs past the walks, another sprint, no check", [true, true, true, true, null, null],
      [/--new/.test(why(go({ phase: "smoking" }, { fresh: true }))), /moved since/.test(why(go({ phase: "fixed" }, { sha: "b2" }))), /cut anew/.test(why(go({ phase: "fixed" }, { created: true }))), /HARs/.test(why(go({ phase: "triaged" }, { harDir: false }))),
        why(openCheck({ prev: { ...base, sprint: "99-01", branch: "loadtest/sprint-99-01", phase: "smoking" }, sprint: "99-02", branch: at("a1") })), why(openCheck({ prev: {}, sprint: "99-02", branch: at("a1") }))]));
    const cut = go({ phase: "walking" }, { saved: ["Group1.walk1.har", "Group1.walk1.steps.json", "Group1.walk2.steps.json", "Group1.walk2.console.json", "Group3.walk1.steps.json"] });
    out.push(row("s67", "a walk cut off before its HAR: its marks and console errors are removed, a saved walk's are kept", ["Group1.walk2.steps.json", "Group1.walk2.console.json", "Group3.walk1.steps.json"], cut.staleRemoved));
    const gone = (phase, prev = {}) => go({ phase, ...prev }, { harDir: false });
    out.push(row("s68", "an ended check without its HARs still resumes (report and pr read no HAR); one still to smoke does not", [true, true, true, false, false],
      [gone("passed", { pr: { number: 236 } }).resume, gone("blocked-product").resume, gone("blocked-smoke").resume, gone("smoking").resume, gone("blocked-secret").resume]));
    out.push(row("s66", "a check still walking resumes without its HAR folder (nothing was saved yet)", { resume: true, missing: 4 }, ((r) => ({ resume: r.resume, missing: r.walksMissing.length }))(go({ phase: "walking" }, { harDir: false }))));
  }
  // The user-path map: read from the journeys' code, drawn from the model when the code says otherwise, its data escaped.
  {
    const FD = join(FX, "flow");
    const files = {};
    for (const dir of ["journeys", "pages", "core"]) for (const f of readdirSync(join(FD, dir))) files[`${dir}/${f}`] = readFileSync(join(FD, dir, f), "utf8");
    const model = JSON.parse(readFileSync(join(FD, "model.json"), "utf8"));
    const flows = deriveFlows({ files, model });
    const shop = flows.groups.Shop;
    out.push(row("s69", "the path is read from the code: the loop's count, a `|| !chance` continue with its own condition drawn, a nested chance after `A &&`; a guard's exit is not drawn", {
      derived: true,
      items: [{ s: "home" }, { s: "sign-in" }, { loop: "Repeats 10 times", items: [{ s: "keyword search" }, { s: "search results page" }, { q: "Products found?", key: null, code: "products.length", b: [{ p: null, label: "yes", items: [{ q: "Opens a product?", key: "openProductPage", leaves: true, b: [{ p: 80, label: "80% · yes", items: [{ s: "product page" }, { q: "Product page opened?", key: null, code: "opened", b: [{ p: null, label: "yes", items: [{ q: "Adds it to the cart?", key: "addProductToCart", b: [{ p: 15, label: "15% · yes", items: [{ s: "add to cart" }] }, { p: 85, label: "85% · no", items: [] }] }] }, { p: null, label: "no", items: [] }] }] }, { p: 20, label: "20% · next pass", items: [], exit: "next pass" }] }] }, { p: null, label: "no · next pass", items: [], exit: "next pass" }] }] }, { s: "sign-out" }],
      pauses: { "sign-in": ["login"], "keyword search": ["searchSubmit"], "product page": ["productPage"] },
    }, { derived: shop.derived, items: shop.items, pauses: Object.fromEntries(["sign-in", "keyword search", "product page"].map((k) => [k, shop.pauses[k]])) }));
    // Review of 0.6.0: a chance whose branch only leaves keeps the rest on the other branch; a chance handed to a page
    // and a page that opens one step or another fall back; a loop on a chance is never «Repeats 70 times».
    const probe = (body, pages = "", extra = {}) => {
      const m = { methodology: { chance: { bounce: 30, more: 70 } }, groups: { G: { steps: ["home", "sign-in", "product page", "add to cart", "sign-out"] } } };
      const f = { ...Object.fromEntries(Object.entries(files).filter(([k]) => !/^journeys\//.test(k))), "journeys/index.ts": "export const j = { G: new GJ() };", "journeys/GJ.ts": `export class GJ extends Journey<any> { pages(ctx: any) { return { home: new HomePage(ctx), signIn: new SignIn(ctx), product: new ProductPage(ctx), cart: new CartPage(ctx), two: new TwoPage(ctx), chancy: new ChancyPage(ctx), two2: new TwoPage2(ctx) }; } body(p: any, ctx: any) { ${body} } helper(p: any) { p.cart.add(1); } }`, "pages/Two.ts": `export class TwoPage { pick(a: boolean) { if (a) this.step('product page', () => 1); else this.step('add to cart', () => 1); } }${pages}`, ...extra };
      return deriveFlows({ files: f, model: m }).groups.G;
    };
    const bounce = probe("p.product.open(1); if (ctx.rng.chance(ctx.m.chance.bounce)) return; p.cart.add(1);");
    const handed = probe("p.two.pick(ctx.rng.chance(ctx.m.chance.bounce));");
    const loop = probe("while (ctx.rng.chance(ctx.m.chance.more)) { p.product.open(1); p.cart.add(1); }");
    const fallsBack = (body) => probe(body).derived;
    out.push(row("s75", "the reader falls back on a choice it cannot draw: a chance in a variable, two chances, a negated whole, a chance exit leaving more than its block; an else that leaves is drawn",
      { variable: false, two: false, negatedAnd: false, returnInLoop: false, elseLeaves: [{ p: 30, label: "30% · yes", items: [{ s: "product page" }, { s: "add to cart" }] }, { p: 70, label: "70% · next pass", items: [], exit: "next pass" }] },
      { variable: fallsBack("const go = ctx.rng.chance(ctx.m.chance.bounce); if (go) { p.product.open(1); p.cart.add(1); }"),
        two: fallsBack("if (ctx.rng.chance(ctx.m.chance.bounce) && ctx.rng.chance(ctx.m.chance.more)) { p.product.open(1); p.cart.add(1); }"),
        negatedAnd: fallsBack("p.product.open(1); if (!(x && ctx.rng.chance(ctx.m.chance.bounce))) return; p.cart.add(1);"),
        returnInLoop: fallsBack("for (let i = 0; i < 3; i++) { p.product.open(1); if (ctx.rng.chance(ctx.m.chance.bounce)) return; } p.cart.add(1);"),
        elseLeaves: (probe("for (let i = 0; i < 3; i++) { if (ctx.rng.chance(ctx.m.chance.bounce)) { p.product.open(1); } else { continue; } p.cart.add(1); }").items[2]?.items[0]?.b || null) }));
    out.push(row("s76", "a chance exit inside a try or a bare block, two leaving branches and a chance in a page fall back; a leaving branch with steps says where it goes",
      { inTry: false, bothLeave: false, inPage: false, breakLabel: "30% · yes, then leaves the loop" },
      { inTry: fallsBack("for (let i = 0; i < 3; i++) { try { if (!ctx.rng.chance(ctx.m.chance.bounce)) continue; p.product.open(1); } catch {} p.cart.add(1); }"),
        bothLeave: fallsBack("for (let i = 0; i < 3; i++) { if (ctx.rng.chance(ctx.m.chance.bounce)) { p.product.open(1); continue; } else { p.cart.add(1); break; } }"),
        inPage: probe("p.product.open(1); p.chancy.add(1);", " export class ChancyPage { add(x: unknown) { if (this.ctx.rng.chance(this.ctx.m.chance.bounce)) this.step('add to cart', () => x); } }").derived,
        breakLabel: probe("for (let i = 0; i < 3; i++) { p.product.open(1); if (ctx.rng.chance(ctx.m.chance.bounce)) { p.cart.add(1); break; } }").items[2]?.items[1]?.b[0]?.label || null }));
    out.push(row("s77", "a journey helper, a page call in a loop header, an exit inside a try and a chance read by hand fall back; a guard inside a chance branch does not",
      { helper: false, header: false, tryExit: false, rawRead: false, guardInBranch: true },
      { helper: fallsBack("this.helper(p); p.product.open(1); p.cart.add(1);"),
        header: fallsBack("while (p.product.open(1)) { p.cart.add(1); }"),
        tryExit: fallsBack("p.product.open(1); if (ctx.rng.chance(ctx.m.chance.bounce)) { try { return; } finally {} } p.cart.add(1);"),
        rawRead: fallsBack("p.product.open(1); if (ctx.rng.next() * 100 < ctx.m.chance.bounce) p.cart.add(1);"),
        guardInBranch: probe("if (ctx.rng.chance(ctx.m.chance.bounce)) { if (!x) { return; } p.product.open(1); } else { p.product.open(2); } p.cart.add(1);").derived }));
    out.push(row("s78", "a chance the drawing does not show falls back: in a helper function, a class property, an alias, an element access, a shared journeys/ file",
      { fn: false, prop: false, alias: false, elem: false, shared: false },
      { fn: fallsBack("p.product.open(1); if (wants(ctx)) return; p.cart.add(1); function wants(c: any) { return c.rng.chance(c.m.chance.bounce); }"),
        prop: fallsBack("p.product.open(1); const c = ctx.m['chance']; p.cart.add(1);"),
        alias: fallsBack("const c = ctx.m.chance; p.product.open(1); if (ctx.rng.next() * 100 < c.bounce) return; p.cart.add(1);"),
        elem: fallsBack("p.product.open(1); if (ctx.rng.next() * 100 < ctx.m.chance['bounce']) return; p.cart.add(1);"),
        shared: probe("p.product.open(1); p.cart.add(1);", "", { "journeys/util.ts": "export const wants = (c: any) => c.rng.chance(c.m.chance.bounce);" }).derived }));
    out.push(row("s79", "a chance that only sets a flag, or a chance loop that opens no step, falls back instead of vanishing",
      { flag: false, loop: false },
      { flag: fallsBack("let open = false; if (ctx.rng.chance(ctx.m.chance.bounce)) open = true; if (open) { p.product.open(1); p.cart.add(1); }"),
        loop: fallsBack("let n = 0; while (ctx.rng.chance(ctx.m.chance.more)) n++; p.product.open(1); p.cart.add(1);") }));
    out.push(row("s80", "a chance the drawing does not show in a page's own code or a key handed to a helper falls back; a type naming chance does not",
      { page: false, keyArg: false, typeOnly: true },
      { page: probe("p.product.open(1); p.cart.add(1); p.two2.go();", " export class TwoPage2 { private wants = () => this.ctx.rng.chance(this.ctx.m.chance.bounce); go() { if (this.wants()) this.step('home', () => 1); } }").derived,
        keyArg: fallsBack("p.product.open(1); if (!ctx.wants('bounce')) return; p.cart.add(1);"),
        typeOnly: probe("p.product.open(1); p.cart.add(1);", "", { "journeys/types.ts": "export interface M { chance: Record<string, number> }" }).derived }));
    out.push(row("s81", "a page call in a local function, a chance branch that throws, and a chance in a pages/ helper file fall back",
      { local: false, thrown: false, pagesFile: false },
      { local: fallsBack("const browse = () => p.product.open(1); if (ctx.rng.chance(ctx.m.chance.bounce)) { browse(); p.cart.add(1); }"),
        thrown: fallsBack("p.product.open(1); if (ctx.rng.chance(ctx.m.chance.bounce)) throw new Error('x'); p.cart.add(1);"),
        pagesFile: probe("p.product.open(1); p.cart.add(1);", "", { "pages/odds.ts": "export const wants = (c: any) => c.rng.chance(c.m.chance.bounce);" }).derived }));
    out.push(row("s82", "a condition and a chance the drawing cannot split (an exit, an else) is drawn as the chance alone, as before 0.6.1",
      { andExit: [{ p: 30, label: "30% · leaves the loop", items: [], exit: "leaves the loop" }, { p: 70, label: "70% · no", items: [{ s: "add to cart" }] }],
        andElse: [{ p: 30, label: "30% · yes", items: [{ s: "add to cart" }] }, { p: 70, label: "70% · no", items: [{ s: "add to cart" }] }] },
      { andExit: probe("for (let i = 0; i < 3; i++) { p.product.open(1); if (x && ctx.rng.chance(ctx.m.chance.bounce)) break; p.cart.add(1); }").items[2]?.items[1]?.b || null,
        andElse: probe("p.product.open(1); if (x && ctx.rng.chance(ctx.m.chance.bounce)) { p.cart.add(1); } else { p.cart.add(2); }").items[3]?.b || null }));
    out.push(row("s74", "a leaving chance keeps the rest on its other branch; a chance into a page falls back; a chance loop is not a count",
      { bounce: [{ p: 30, label: "30% · skips to sign-out", items: [], exit: "skips to sign-out" }, { p: 70, label: "70% · no", items: [{ s: "add to cart" }] }], handed: false, loop: "Repeats while the user chooses to (70% each time)" },
      { bounce: bounce.items[3] && bounce.items[3].b, handed: handed.derived, loop: loop.items[2] && loop.items[2].loop }));
    const odd = flows.groups.Odd;
    out.push(row("s70", "a path that does not match model.json is drawn in model order, with the reason", { derived: false, items: ["home", "sign-in", "product page", "add to cart", "sign-out"], names: true },
      { derived: odd.derived, items: odd.items.map((i) => i.s), names: /add to cart/.test(odd.note || "") }));
    out.push(row("s71", "a step's requests: unchanged, a removed one in its old place, a renamed one as old → new, an added one last",
      [["A", "same"], ["X", "del"], ["B_Old", "old"], ["B_New", "rep"], ["C", "add"]],
      stepRequests(["A", "X", "B_Old"], ["A", "B_New", "C"], new Map([["B_New", "B_Old"]])).map((r) => [r.n, r.c])));
    const steps = { Shop: { before: { steps: model.groups.Shop.steps, requestMap: { "product page": ["GetProduct"] } }, after: { steps: model.groups.Shop.steps, requestMap: model.groups.Shop.requestMap } }, Odd: { before: { steps: ["home"], requestMap: {} }, after: { steps: model.groups.Odd.steps, requestMap: {} } } };
    const data = flowData({ model, flows, steps, documents: { AddOrUpdateCartPayment: "# a comment\nmutation AddOrUpdateCartPayment { x }", AddItem: "mutation AddItem { x }", GetProduct: "query GetProduct { x }" }, entries: [{ bin: "follow", group: "Shop", step: "product page", message: "m1" }, { bin: "finding", step: "product page", message: "f1" }] });
    const pp = data.steps["Shop\nproduct page"];
    out.push(row("s72", "the map's data: what a variant's mutation changes, the step's notes and findings, new steps, the pauses in seconds",
      { writes: { AddOrUpdateCartPayment_UpdateMethodAndAddress: "the cart", AddItem: "the cart" }, notes: ["m1"], findings: ["f1"], pauses: [["productPage", 3, 5]], oddNew: true },
      { writes: data.writes, notes: pp.notes, findings: pp.findings, pauses: pp.pauses, oddNew: data.steps["Odd\nsign-in"].isNew }));
    const page = renderReport({ decisions: { sprint: "26-25", branch: "loadtest/sprint-26-25", outcome: "ready-for-run", entries: [], smokes: { attempts: [] } }, diff: "", flow: data });
    out.push(row("s73", "the page with the map: the data escaped inside its script, nothing loaded from outside, the map drawn in the page", { escaped: true, external: false, map: true },
      { escaped: !page.includes("<script>x") && page.includes("\\u003cscript>x"), external: /<link|\ssrc=|@import|url\((?!#)/i.test(page), map: page.includes('id="f-data"') && page.includes("f-flow") }));
  }
  { // s83-s88 — 0.8.2, from the first live sprint check (26-27)
    // s83 a partial introspection (platform 3.1119: a schema without its query root) skips the check, never crashes
    const safe = (f) => { try { return f(); } catch (e) { return { skipped: `threw: ${e.message.slice(0, 40)}` }; } };
    const partial = safe(() => validateDocuments({ introspection: { __schema: { queryType: { name: "Query" }, types: [], directives: [] } } }, { A: "query A { x }" }));
    const noRoot = safe(() => validateDocuments({ introspection: { __schema: { types: [] } } }, {}));
    out.push(row("s83", "a partial introspection (no Query type, or no query root) is a skipped schema check with a note, not a crash",
      { partial: true, noRoot: true, note: true }, { partial: partial.skipped, noRoot: noRoot.skipped, note: /schema check skipped/.test(partial.note || "") }));
    // s84 S8: init and home are one page load; a home mark set before the page's first call leaves init empty
    const m3 = { groups: { G: { share: 100, steps: ["init", "home"], requestMap: { init: ["InitializeApplication"], home: ["GetPage"] } } } };
    const call3 = (i, op) => ({ id: `${i}-${op}`, stepIndex: i, graphql: true, operationName: op, url: "https://s.invalid/graphql", status: 200, data: {}, errors: [], method: "POST", firstParty: true, variables: {} });
    const s8b = (calls) => detectWalk({ group: "G", walk: 1, steps: [{ step: "init" }, { step: "home" }], calls, noise: {}, console: [] }, { model: m3, limits: findingLimits(m3), firstPartyHosts: ["s.invalid"] }).filter((f) => f.detector === "S8").length;
    out.push(row("s84", "S8: the step's calls came after the next mark (one page load, the mark a moment early) ⇒ no stop; control: never sent ⇒ S8",
      { early: 0, never: 1 }, { early: s8b([call3(1, "InitializeApplication"), call3(1, "GetPage")]), never: s8b([call3(1, "GetPage")]) }));
    // s85 a step marked missing owns the calls made while looking for it, and they are left out of the comparison
    const tmp = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-missing-"));
    const at = (s) => `2026-12-22T11:06:${s}.000Z`;
    writeFileSync(join(tmp, "G.walk1.steps.json"), JSON.stringify([{ step: "sign-in", at: at("07") }, { step: "clear cart", at: at("34"), missing: true }, { step: "search", at: at("50") }]));
    const gql = (s, op) => ({ startedDateTime: at(s), time: 10, request: { method: "POST", url: "https://s.invalid/graphql", headers: [], postData: { text: JSON.stringify({ operationName: op, query: `query ${op} { x }`, variables: {} }) } }, response: { status: 200, headers: [], content: { size: 2, text: '{"data":{"x":1}}' } } });
    writeFileSync(join(tmp, "G.walk1.har"), JSON.stringify({ log: { entries: [gql("10", "GetMe"), gql("39", "GetFullCart"), gql("49", "GetRecentlyBrowsed"), gql("51", "SearchProducts")] } }));
    const w = readWalk(tmp, "G", 1, ["s.invalid"]);
    const stepOf = (op) => w.steps[w.calls.find((c) => c.operationName === op).stepIndex].step;
    const probe = inMissingStep(tmp, "G", 1);
    rmSync(tmp, { recursive: true, force: true });
    out.push(row("s85", "calls sent while a missing step's control was looked for belong to that step (not the step before) and are not compared",
      { cart: "clear cart", browsed: "clear cart", me: "sign-in", probe: [false, true, true, false] },
      { cart: stepOf("GetFullCart"), browsed: stepOf("GetRecentlyBrowsed"), me: stepOf("GetMe"), probe: ["10", "39", "49", "51"].map((s) => probe(at(s))) }));
    // s86 a followed change is decided by hand — wired with its files, or not applied with a real reason; a bare
    // "not wired" is refused
    const tri = { entries: [{ bin: "follow", kind: "added", fixability: "wiring", group: "G", step: "clear cart", op: "GetPromotionCoupons", message: "m1" }, { bin: "follow", kind: "removed", fixability: "wiring", group: "G", step: "add to cart", op: "AddItem", message: "m2" }], stops: 0, noise: {}, independence: null, highlights: [], limits: {} };
    const dj = buildDecisions({ sprint: "26-27", branch: "b", checkId: "c", triage: tri });
    const refusedGeneric = (() => { try { decideEntry(dj, { id: "D1", reason: "not wired before the run" }); return false; } catch { return true; } })();
    decideEntry(dj, { id: "D2", reason: "sent only for a configurable product; the walks picked a simple one" });
    const left = pendingFollows(dj).map((e) => e.id);
    decideEntry(dj, { id: "D1", wired: true, files: ["K6_Platform/load-tests/pages/CartPage.ts"] });
    out.push(row("s86", "decide: a generic 'not wired' reason is refused; a real reason journals not applied; --wired needs files; nothing pending after both",
      { refusedGeneric: true, left: ["D1"], after: [], d2: false, d1: true, files: ["K6_Platform/load-tests/pages/CartPage.ts"] }, { refusedGeneric, left, after: pendingFollows(dj).map((e) => e.id), d2: dj.entries[1].applied, d1: dj.entries[0].applied, files: (dj.entries[0].change?.files || []).map((f) => f?.path) }));
    // s87 the smoke refuses while a followed change is undecided (nothing goes to the run as "not wired" by default)
    const HEADX = "d".repeat(40);
    const rootX = smokeRoot({ sprint: "26-27", branch: "loadtest/sprint-26-27", sha: HEADX, phase: "following", dryRun: { sha: HEADX, pass: true, dirty: false }, attempts: [] });
    const repX = join(rootX, "K6_Platform", "load-tests", "reports", "26-27");
    mkdirSync(repX, { recursive: true });
    writeFileSync(join(repX, "decisions.json"), JSON.stringify(buildDecisions({ sprint: "26-27", branch: "b", checkId: "c", triage: tri })));
    const firedX = [];
    const gateX = await runSmoke({ root: rootX, once: true, model, headOf: () => HEADX, launchSmoke: async () => { firedX.push(1); return { status: "dispatched", runId: "lt-x", sha: HEADX }; }, poll: () => ({ status: "running" }) });
    rmSync(rootX, { recursive: true, force: true });
    out.push(row("s87", "smoke refuses while a followed change is neither wired nor journaled with a reason, naming each",
      { status: "refused", pending: ["D1", "D2"], dispatched: 0 }, { status: gateX.status, pending: (gateX.pending || []).map((e) => e.id), dispatched: firedX.length }));
    // s88 a finding journaled by hand (M1) survives a re-triage
    const was = buildDecisions({ sprint: "26-27", branch: "b", checkId: "c", triage: tri });
    addManualFinding(was, { group: "Group4", step: "orders page", message: "the orders list row button has no accessible name" });
    const again = keepDecided(was, buildDecisions({ sprint: "26-27", branch: "b", checkId: "c", triage: tri }));
    const m1 = again.entries.filter((e) => e.detector === "M1");
    out.push(row("s88", "a manual finding (M1) is carried over by a re-triage, renumbered after the new entries",
      { n: 1, id: "D3", findings: 1 }, { n: m1.length, id: m1[0]?.id, findings: again.summary.findings }));
    // s89 a saved walk walked again: marking it refuses until its marks are moved aside (else they mix with the new
    // walk's and read as steps that sent nothing); a walk not saved yet marks freely
    const tmpR = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-redo-"));
    const tryMark = (walk, step) => { try { markStep(tmpR, { group: "G", walk, step }); return "ok"; } catch { return "refused"; } };
    const first = [tryMark(1, "init"), tryMark(1, "home")];
    writeFileSync(join(tmpR, "G.walk1.har"), "{}");
    const redo = tryMark(1, "init");
    renameSync(join(tmpR, "G.walk1.steps.json"), join(tmpR, "G.walk1.failed.steps.json"));
    const moved = tryMark(1, "init");
    const marksNow = JSON.parse(readFileSync(join(tmpR, "G.walk1.steps.json"), "utf8")).length;
    rmSync(tmpR, { recursive: true, force: true });
    out.push(row("s89", "a saved walk walked again: mark refuses until its marks are moved to .failed.steps.json; then the new walk starts with no old marks",
      { first: ["ok", "ok"], redo: "refused", moved: "ok", marks: 1 }, { first, redo, moved, marks: marksNow }));
  }
  return out;
}
