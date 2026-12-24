#!/usr/bin/env node
// scripts/reference-check.mjs — the offline reference cases of vc-loadtest.
//
// Each area module under scripts/reference/ exports `cases()`, which runs the plugin's REAL modules on the fixtures
// under fixtures/reference/ and returns one row per case: { id, title, expected, actual, pass }. This script only
// collects and prints them. Exit 1 on any mismatch.
//
//   node scripts/reference-check.mjs [--json] [area…]      (areas: rules, run, script, report, stand)
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const AREAS = ["rules", "run", "script", "report", "stand"];
const args = process.argv.slice(2);
const json = args.includes("--json");
const wanted = args.filter((a) => !a.startsWith("--"));
const rows = [];
for (const area of wanted.length ? wanted : AREAS) {
  const file = join(HERE, "reference", `${area}.mjs`);
  if (!existsSync(file)) { rows.push({ area, id: "-", title: `no scripts/reference/${area}.mjs`, pass: false }); continue; }
  try {
    const mod = await import(pathToFileURL(file).href);
    for (const c of await mod.cases()) rows.push({ area, ...c });
  } catch (e) {
    rows.push({ area, id: "-", title: `${area}: ${e.stack || e.message}`, pass: false });
  }
}
const failed = rows.filter((r) => !r.pass);
if (json) process.stdout.write(`${JSON.stringify({ passed: rows.length - failed.length, failed: failed.length, rows }, null, 2)}\n`);
else {
  for (const r of rows) {
    process.stdout.write(`${(r.pass ? "PASS" : "MISMATCH").padEnd(8)} ${r.area.padEnd(6)} ${String(r.id).padEnd(4)} ${r.title}\n`);
    if (!r.pass) process.stdout.write(`         expected ${JSON.stringify(r.expected)}\n         actual   ${JSON.stringify(r.actual)}\n`);
  }
  process.stdout.write(`\n${rows.length - failed.length} of ${rows.length} reference cases pass${failed.length ? ` — ${failed.length} MISMATCH` : ""}\n`);
}
process.exit(failed.length ? 1 : 0);
