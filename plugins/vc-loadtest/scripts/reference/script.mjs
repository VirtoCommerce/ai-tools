// scripts/reference/script.mjs — /loadtest-script, offline: the script side read from the harness's FILES, the
// comparison with a browser walk, the smoke judge and the before/after page.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareScriptToWalk } from "../script-check/diff.mjs";
import { readHarFile } from "../script-check/har.mjs";
import { renderReport } from "../script-check/report-html.mjs";
import { scriptCalls } from "../script-check/script-files.mjs";
import { judgeSmoke } from "../script-check/smoke.mjs";
import { detectWalk, findingLimits } from "../script-check/triage.mjs";
import { performedSteps } from "../script-check/cycle.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference", "script-check");
const LT = join(FX, "harness", "K6_Platform", "load-tests");
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const read = (f) => readFileSync(join(FX, f), "utf8");

export function cases() {
  const out = [];
  const model = JSON.parse(readFileSync(join(LT, "model.json"), "utf8"));
  const script = scriptCalls(model, LT);
  out.push(row("s1", "the script side comes from model.json requestMap + graphql/ + requests/ (Token, plain HTTP, left out)", ["GetMe", "GetMe", "GetProduct"], script.groups.Group1.map((c) => c.op)));
  out.push(row("s2", "variables come from getVars() as a shape", { id: "null", storeId: "null" }, script.groups.Group1[2].variables));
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
  return out;
}
