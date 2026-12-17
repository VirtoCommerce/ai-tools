// scripts/script-check/dry-run/child.mjs — one group, one iteration of the harness in Node (started by dry-run.mjs as
// `node --import ./register.mjs child.mjs <in.json> <out.json>`, with an empty environment).
//
// The k6 modules are stubs (hooks.mjs); __ENV, __VU, __ITER and open() are set here. __ENV holds the profile and a
// placeholder for the pool password, which lib/utils.js requires to be set: a stub sign-in never sends it anywhere.
// conf.delay is wrapped so a read of a pause it does not have is recorded; the order loop's cart target is one line.
// Math.random is seeded. The result goes to
// <out.json>; the scenarios' console output is not printed (LOADTEST_ERROR lines are kept, counted).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [inFile, outFile] = process.argv.slice(2);
/** This runner's own folder (and its stubs): never "the harness file that called". */
const OWN = new URL(".", import.meta.url).href;
const input = JSON.parse(readFileSync(inFile, "utf8"));
const { loadTests, group, profile, max, seed } = input;
const state = { requests: 0, max, responses: input.responses, cursor: {}, ops: [], missing: new Set(), unknownDelays: new Set(), sleeps: [], checks: { passed: 0, failed: 0, names: [] }, errors: [], logged: [], lastOp: null };
globalThis.__dryRun = state;
globalThis.__ENV = { PROFILE: profile, LOADTEST_ACCOUNT_PASSWORD: "dry-run-placeholder", RESULTS_DIR: dirname(outFile) };
globalThis.__VU = 1;
globalThis.__ITER = 0;

// A seeded Math.random (mulberry32): the same HAR gives the same walk.
let t = seed >>> 0;
Math.random = () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };

/** The harness file that called open(): k6 resolves a relative path against it. */
function callerFile() {
  for (const line of String(new Error().stack).split("\n").slice(2)) {
    const m = /(file:\/\/[^\s)]+?):\d+:\d+/.exec(line);
    if (m && !m[1].startsWith(OWN)) return fileURLToPath(m[1]);
  }
  return null;
}
globalThis.open = (p, mode) => {
  const s = String(p);
  const file = s.startsWith("file:") ? fileURLToPath(s) : isAbsolute(s) ? s : resolve(dirname(callerFile() || join(loadTests, "main.js")), s);
  return mode === "b" ? readFileSync(file) : readFileSync(file, "utf8");
};
console.log = (...a) => { const line = a.map(String).join(" "); if (line.includes("LOADTEST_ERROR")) state.logged.push(line.slice(line.indexOf("LOADTEST_ERROR"), line.indexOf("LOADTEST_ERROR") + 400)); };
console.info = console.debug = console.warn = () => {};

function done(extra = {}) {
  const problems = [
    ...state.errors,
    ...[...state.missing].map((m) => `no answer in the HAR for ${m}`),
    ...[...state.unknownDelays].map((k) => `conf.delay.${k} is read, and k6.config.js has no such pause`),
    ...(state.checks.failed ? [`${state.checks.failed} check(s) failed: ${[...new Set(state.checks.names)].slice(0, 6).join("; ")}`] : []),
    ...(state.requests === 0 ? ["the group sent no request"] : []),
  ];
  writeFileSync(outFile, JSON.stringify({ group, ok: problems.length === 0, requests: state.requests, operations: [...new Set(state.ops.filter(Boolean))].length, checks: { passed: state.checks.passed, failed: state.checks.failed }, pauses: state.sleeps.length, problems, errorLines: state.logged.length, firstErrorLines: state.logged.slice(0, 3), ...extra }));
}

try {
  const cfg = await import(pathToFileURL(join(loadTests, "k6.config.js")).href);
  // The answers are the HAR's, so the cart never grows past what the walk put in it: the order loop runs to ONE line,
  // which takes every request of its body once (the dry-run checks the wiring, not the volume).
  if (cfg.conf.order && typeof cfg.conf.order === "object") cfg.conf.order.cartLineItemsQuantity = 1;
  const delay = cfg.conf.delay;
  cfg.conf.delay = new Proxy(delay, {
    get(target, key) {
      if (typeof key === "string" && !(key in target) && !["toJSON", "then", "constructor"].includes(key)) state.unknownDelays.add(key);
      return target[key];
    },
  });
  const main = await import(pathToFileURL(join(loadTests, "main.js")).href);
  if (typeof main[group] !== "function") state.errors.push(`main.js exports no function ${group}`);
  else main[group]();
} catch (e) {
  state.errors.push(`${e.constructor?.name === "DryRunStop" ? "" : "exception: "}${String(e && e.message).split("\n")[0]}${e && e.stack ? ` (${(String(e.stack).split("\n").find((l) => /file:\/\//.test(l) && !l.includes(OWN)) || "").trim()})` : ""}`);
}
done();
