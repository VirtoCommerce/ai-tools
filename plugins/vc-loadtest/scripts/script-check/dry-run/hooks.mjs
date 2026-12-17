// scripts/script-check/dry-run/hooks.mjs — the dry-run's module loader hooks.
//
// resolve: every k6 module and every jslib URL the harness imports resolves to a local stub (./stubs/), so the
// journeys run in Node without k6 and without network. A k6 module or a URL with no stub resolves to unknown.mjs,
// which fails the group with its name.
// load (D-076): a `.ts` file of the harness is transpiled with the pinned `typescript`'s transpileModule (ESNext
// modules, ES2022, no type check — the harness's own `tsc --noEmit` is that gate); a `.js` file of the harness is
// loaded as an ES module, as k6 reads it, whatever a package.json near it says. No Node flag is needed.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const STUBS = new URL("./stubs/", import.meta.url);
const K6 = Object.freeze({ k6: "k6.mjs", "k6/http": "http.mjs", "k6/metrics": "metrics.mjs", "k6/execution": "execution.mjs", "k6/crypto": "crypto.mjs" });
const JSLIB = Object.freeze([[/\/k6-utils\//, "jslib-utils.mjs"], [/\/k6-summary\//, "jslib-summary.mjs"], [/\/jsonpath\//, "jslib-jsonpath.mjs"]]);
/** The plugin's own scripts (the child, the stubs) load as Node loads them; a harness (a fixture too) is transpiled. */
const OWN = new URL("../../", import.meta.url).href;

let ts = null;
/** The plugin's pinned `typescript` (package.json), checked: a dev checkout's parent folder may hold another major. */
async function typescript() {
  if (ts) return ts;
  const pin = JSON.parse(await readFile(new URL("../../../package.json", import.meta.url), "utf8")).dependencies.typescript;
  let mod = null;
  try { mod = (await import("typescript")).default; } catch { mod = null; }
  if (!mod || typeof mod.transpileModule !== "function" || mod.version !== pin) {
    throw new Error(`the dry-run needs the npm package typescript ${pin} in the plugin's node_modules (found ${mod ? mod.version : "none"}) — run /loadtest-init (vc-init's install-deps installs it)`);
  }
  ts = mod;
  return ts;
}

export async function resolve(specifier, context, next) {
  if (K6[specifier]) return { url: new URL(K6[specifier], STUBS).href, shortCircuit: true };
  if (specifier.startsWith("https://jslib.k6.io/")) {
    const hit = JSLIB.find(([re]) => re.test(specifier));
    return { url: new URL(hit ? hit[1] : `unknown.mjs?module=${encodeURIComponent(specifier)}`, STUBS).href, shortCircuit: true };
  }
  if (specifier === "k6" || specifier.startsWith("k6/") || /^https?:\/\//.test(specifier)) return { url: new URL(`unknown.mjs?module=${encodeURIComponent(specifier)}`, STUBS).href, shortCircuit: true };
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (!url.startsWith("file:") || url.startsWith(OWN) || url.includes("/node_modules/")) return next(url, context);
  const path = fileURLToPath(url);
  if (path.endsWith(".ts")) {
    const t = await typescript();
    const out = t.transpileModule(await readFile(path, "utf8"), {
      fileName: path,
      compilerOptions: { module: t.ModuleKind.ESNext, target: t.ScriptTarget.ES2022, sourceMap: false },
    });
    return { format: "module", source: out.outputText, shortCircuit: true };
  }
  if (path.endsWith(".js")) return { format: "module", source: await readFile(path, "utf8"), shortCircuit: true };
  return next(url, context);
}
