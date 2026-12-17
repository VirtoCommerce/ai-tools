// k6 stub: check() runs every condition and counts it; sleep() is recorded, never waited; randomSeed() reseeds the
// child's seeded Math.random, as k6's does.
import { S } from "./state.mjs";

export function check(value, sets) {
  let all = true;
  for (const [name, fn] of Object.entries(sets || {})) {
    let ok;
    try {
      ok = typeof fn === "function" ? Boolean(fn(value)) : Boolean(fn);
    } catch (e) {
      ok = false;
      S().errors.push(`check "${name}" threw: ${e.message}`);
    }
    if (ok) S().checks.passed++;
    else { S().checks.failed++; S().checks.names.push(`${S().lastOp || "?"}: ${name}`); }
    all &&= ok;
  }
  return all;
}
export function sleep(seconds) { S().sleeps.push(Number(seconds)); }
export function group(_name, fn) { return fn(); }
export function fail(message) { throw new Error(`fail(): ${message}`); }
export function randomSeed(seed) { S().reseed(seed); }
export default { check, sleep, group, fail, randomSeed };
