// scripts/script-check/dry-run/child.mjs — one group, one iteration of harness v2 in Node (started by dry-run.mjs as
// `node --import ./register.mjs child.mjs <in.json> <out.json>`, with an empty environment; D-076).
//
// The k6 modules are stubs and the harness's TypeScript is transpiled on load (hooks.mjs); __ENV, __VU, __ITER and
// open() are set here. __ENV holds the profile, ONLY_GROUPS = the group (a harness whose other groups have no journey
// yet still runs this one) and a placeholder for the pool password, which the harness requires to be set: a stub
// sign-in never sends it anywhere. model.json is read with every cart target at one line: the answers are the HAR's,
// so the cart never grows past what the walk put in it (the dry-run checks the wiring, not the volume). Math.random is
// seeded (k6's randomSeed reseeds it). StepTracker.prototype.run / .request are wrapped to record the ACTUAL step map:
// which operation was sent inside which step(). The child records; dry-run.mjs judges. The journeys' console output
// is not printed (LOADTEST_ERROR lines and console.error are kept).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DryRunStop } from "./stubs/state.mjs";

const [inFile, outFile] = process.argv.slice(2);
/** This runner's own folder (and its stubs): never "the harness file that called". */
const OWN = new URL(".", import.meta.url).href;
const input = JSON.parse(readFileSync(inFile, "utf8"));
const { loadTests, group, profile, max, seed } = input;
const NO_STEP = "(no step)";
const state = {
  requests: 0, max, responses: input.responses, cursor: {}, ops: [], missing: new Set(), sleeps: [], checks: { passed: 0, failed: 0, names: [] },
  errors: [], logged: [], consoleErrors: [], lastOp: null, overflow: null, outcomes: [], stepMap: {}, entered: [], currentStep: null, forms: {},
};
globalThis.__dryRun = state;
globalThis.__ENV = { PROFILE: profile, ONLY_GROUPS: group, LOADTEST_ACCOUNT_PASSWORD: "dry-run-placeholder", RESULTS_DIR: dirname(outFile) };
globalThis.__VU = 1;
globalThis.__ITER = 0;

// A seeded Math.random (mulberry32): the same HAR gives the same walk.
let t = seed >>> 0;
state.reseed = (s) => { t = Number(s) >>> 0; };
Math.random = () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };

/** The harness file that called open(): k6 resolves a relative path against it. */
function callerFile() {
  for (const line of String(new Error().stack).split("\n").slice(2)) {
    const m = /(file:\/\/[^\s)]+?):\d+:\d+/.exec(line);
    if (m && !m[1].startsWith(OWN)) return fileURLToPath(m[1]);
  }
  return null;
}
const MODEL = resolve(loadTests, "model.json");
/** model.json with every cart target at one line (data.cartLineItems and each profile's own). */
function dryRunModel(text) {
  const m = JSON.parse(text);
  if (m.data && typeof m.data === "object" && "cartLineItems" in m.data) m.data.cartLineItems = 1;
  for (const p of Object.values(m.profiles || {})) if (p && typeof p === "object" && "cartLineItems" in p) p.cartLineItems = 1;
  return JSON.stringify(m);
}
globalThis.open = (p, mode) => {
  const s = String(p);
  const file = s.startsWith("file:") ? fileURLToPath(s) : isAbsolute(s) ? s : resolve(dirname(callerFile() || join(loadTests, "main.ts")), s);
  if (mode === "b") return readFileSync(file);
  const text = readFileSync(file, "utf8");
  return resolve(file) === MODEL ? dryRunModel(text) : text;
};
const line = (a) => a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ");
console.log = (...a) => { const l = line(a); const i = l.indexOf("LOADTEST_ERROR"); if (i !== -1) state.logged.push(l.slice(i, i + 400)); };
console.error = (...a) => { const l = line(a); if (!state.overflow || !l.includes(state.overflow)) state.consoleErrors.push(l.slice(0, 300)); };
console.info = console.debug = console.warn = () => {};

function done() {
  writeFileSync(outFile, JSON.stringify({
    group, requests: state.requests, operations: [...new Set(state.ops.filter(Boolean))].length,
    checks: { passed: state.checks.passed, failed: state.checks.failed, names: [...new Set(state.checks.names)].slice(0, 12) },
    pauses: state.sleeps.length, errors: state.errors, missing: [...state.missing], overflow: state.overflow,
    outcomes: state.outcomes, consoleErrors: [...new Set(state.consoleErrors)].slice(0, 12),
    stepMap: Object.fromEntries(Object.entries(state.stepMap).map(([k, v]) => [k, [...v]])), entered: [...new Set(state.entered)],
    errorLines: state.logged.length, firstErrorLines: state.logged.slice(0, 3), forms: Object.values(state.forms),
  }));
}

const describe = (e) => `exception: ${String(e && e.message).split("\n")[0]}${e && e.stack ? ` (${(String(e.stack).split("\n").find((l) => /file:\/\//.test(l) && !l.includes(OWN)) || "").trim()})` : ""}`;
try {
  const mainTs = join(loadTests, "main.ts");
  const stepTs = join(loadTests, "core", "Step.ts");
  if (!existsSync(mainTs) || !existsSync(stepTs)) state.errors.push("harness is not v2: no main.ts or core/Step.ts");
  else {
    const { StepTracker } = await import(pathToFileURL(stepTs).href);
    if (typeof StepTracker !== "function" || typeof StepTracker.prototype.run !== "function" || typeof StepTracker.prototype.request !== "function") state.errors.push("harness is not v2: core/Step.ts exports no StepTracker with run() and request()");
    else {
      // The actual step map (D-070, D-076): the step a request is sent in, by wrapping the tracker every client reports to.
      const { run, request } = StepTracker.prototype;
      StepTracker.prototype.run = function (name, fn) {
        state.entered.push(name);
        const outer = state.currentStep;
        state.currentStep = name;
        try { return run.call(this, name, fn); } finally { state.currentStep = outer; }
      };
      StepTracker.prototype.request = function (operation, ...rest) {
        (state.stepMap[state.currentStep ?? NO_STEP] ||= new Set()).add(operation);
        return request.call(this, operation, ...rest);
      };
      const main = await import(pathToFileURL(mainTs).href);
      if (typeof main[group] !== "function") state.errors.push(`main.ts exports no function ${group}`);
      else await main[group]();
    }
  }
} catch (e) {
  if (!(e instanceof DryRunStop)) state.errors.push(describe(e));
}
done();
