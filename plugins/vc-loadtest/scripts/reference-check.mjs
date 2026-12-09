#!/usr/bin/env node
// scripts/reference-check.mjs — the offline reference cases of the MVP done criteria (spec §11a; decision D-002).
//
// Each area module under scripts/reference/ exports `cases()`, which runs the plugin's REAL modules (verdict,
// signatures, legacy migration, stand decision, script check, run registration) on the fixtures under
// fixtures/reference/ and returns one row per case: { id, item, title, expected, actual, pass }. This script only
// collects and prints them — it re-implements nothing. An operator re-runs it after editing the error-class table,
// the verdict code or the stand rules, to re-prove the judge. Exit 1 on any mismatch.
//
//   node scripts/reference-check.mjs [--json] [area…]      (areas: run, report, stand, script, cycle)
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const AREAS = ["run", "report", "stand", "script", "cycle"];
const args = process.argv.slice(2);
const json = args.includes("--json");
const wanted = args.filter((a) => !a.startsWith("--"));
const areas = wanted.length ? wanted : AREAS;

const rows = [];
for (const area of areas) {
  const file = join(HERE, "reference", `${area}.mjs`);
  if (!existsSync(file)) {
    rows.push({ area, id: "-", item: "-", title: `no reference module scripts/reference/${area}.mjs`, pass: false });
    continue;
  }
  try {
    const mod = await import(pathToFileURL(file).href);
    for (const c of await mod.cases()) rows.push({ area, ...c });
  } catch (e) {
    rows.push({ area, id: "-", item: "-", title: `${area}: ${e.message}`, pass: false });
  }
}

const failed = rows.filter((r) => !r.pass);
if (json) {
  process.stdout.write(`${JSON.stringify({ passed: rows.length - failed.length, failed: failed.length, rows }, null, 2)}\n`);
} else {
  for (const r of rows) {
    const mark = r.skipped ? "SKIP" : r.pass ? "PASS" : "MISMATCH";
    process.stdout.write(`${mark.padEnd(8)} ${r.area.padEnd(6)} ${String(r.id).padEnd(5)} ${String(r.item).padEnd(8)} ${r.title}\n`);
    if (!r.pass) process.stdout.write(`         expected ${JSON.stringify(r.expected)}\n         actual   ${JSON.stringify(r.actual)}\n`);
  }
  process.stdout.write(`\n${rows.length - failed.length} of ${rows.length} reference cases pass${failed.length ? ` — ${failed.length} MISMATCH` : ""}\n`);
}
process.exit(failed.length ? 1 : 0);
