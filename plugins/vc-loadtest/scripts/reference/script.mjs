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
  return out;
}
