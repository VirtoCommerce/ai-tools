// scripts/script-check/dry-run/hooks.mjs — the dry-run's module loader hooks: every k6 module and every jslib URL the
// harness imports resolves to a local stub (./stubs/), so the scenarios run in Node without k6 and without network.
// A k6 module or a jslib URL with no stub resolves to unknown.mjs, which fails the group with its name.
const STUBS = new URL("./stubs/", import.meta.url);
const K6 = Object.freeze({ k6: "k6.mjs", "k6/http": "http.mjs", "k6/metrics": "metrics.mjs", "k6/execution": "execution.mjs", "k6/crypto": "crypto.mjs" });
const JSLIB = Object.freeze([[/\/k6-utils\//, "jslib-utils.mjs"], [/\/k6-summary\//, "jslib-summary.mjs"], [/\/jsonpath\//, "jslib-jsonpath.mjs"]]);

export async function resolve(specifier, context, next) {
  if (K6[specifier]) return { url: new URL(K6[specifier], STUBS).href, shortCircuit: true };
  if (specifier.startsWith("https://jslib.k6.io/")) {
    const hit = JSLIB.find(([re]) => re.test(specifier));
    return { url: new URL(hit ? hit[1] : `unknown.mjs?module=${encodeURIComponent(specifier)}`, STUBS).href, shortCircuit: true };
  }
  if (specifier === "k6" || specifier.startsWith("k6/") || /^https?:\/\//.test(specifier)) return { url: new URL(`unknown.mjs?module=${encodeURIComponent(specifier)}`, STUBS).href, shortCircuit: true };
  return next(specifier, context);
}
