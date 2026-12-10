/**
 * validate-scope-chip-data.mjs — DRIFT / LEAK GUARD for the short-named parent/child category pair
 * behind SRCH-025 (suite 004). STATIC only (no network). `npm run td:validate:scope-chip`.
 *
 *   1. category_id blank and no GUID in any data column (multi-env rule).
 *   2. The non-vacuity contract from scope-chip-specs.mjs — one top-level parent + one child under it,
 *      both names at most MAX_LABEL_CHARS long, the names diverge and neither contains the other, codes
 *      in the AGENT-TEST-SEED family (the teardown handle), agent-test- slugs, derived urls.
 *   3. SCOPE_CHIP_PARENT / SCOPE_CHIP_CHILD are CSV-backed on this file, select their own row, carry the
 *      required column-backed fields and name the seeder.
 *   4. Informational: the overlay carries the runtime ids.
 *
 * The live half — "the parent is the shortest-named top-level category with a child on THIS store" — is
 * proved by the seeder (proveShortest); the chip width itself only by the case.
 */

import "../../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import { CSV_SOURCE, RUNTIME_COLUMNS, validateFixtureShape } from './scope-chip-specs.mjs';
import { resolveTestEnv } from '../../lib/resolve-test-env.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** alias → the fixture_key it must select. */
const ALIASES = { SCOPE_CHIP_PARENT: 'SCOPE_CHIP_PARENT', SCOPE_CHIP_CHILD: 'SCOPE_CHIP_CHILD' };
const REQUIRED_FIELDS = { id: 'category_id', name: 'category_name', code: 'category_code', slug: 'slug', url: 'url' };
const SEED_SCRIPT = 'seed:scope-chip';
const GUID_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;
const PROSE = new Set(['test_purpose', 'notes']);

const problems = [];
const fail = (m) => { problems.push(m); console.log(`  ✗ ${m}`); };
const ok = (m) => console.log(`  ✓ ${m}`);
const warn = (m) => console.log(`  ⚠ ${m}`);

const rows = parse(readFileSync(join(ROOT, 'test-data', CSV_SOURCE.file), 'utf8'), { columns: true, skip_empty_lines: true, relax_quotes: true });

console.log(`\n[1] ${CSV_SOURCE.file}: runtime columns blank, no GUID`);
const before1 = problems.length;
for (const r of rows) {
  for (const c of RUNTIME_COLUMNS) if (String(r[c] ?? '').trim()) fail(`${r.fixture_key}: ${c} must be BLANK — runtime ids live in aliases.<env>.json`);
  for (const [c, v] of Object.entries(r)) if (!PROSE.has(c) && GUID_RE.test(String(v ?? '').trim())) fail(`${r.fixture_key}: column ${c} holds a GUID`);
}
if (problems.length === before1) ok(`${rows.length} row(s) clean`);

console.log('\n[2] the pair still makes SRCH-025 decidable');
const shape = validateFixtureShape(rows);
for (const p of shape) fail(p);
if (!shape.length) for (const r of rows) ok(`${r.fixture_key}: ${r.role} "${r.category_name}" (${r.category_name.length} chars) at ${r.url}`);

console.log('\n[3] aliases.json: the pair is CSV-backed');
const before3 = problems.length;
const registry = JSON.parse(readFileSync(join(ROOT, 'test-data', 'aliases.json'), 'utf8'));
const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts || {};
const cols = new Set(Object.keys(rows[0] || {}));
for (const [alias, key] of Object.entries(ALIASES)) {
  const def = registry[alias];
  if (!def) { fail(`${alias} not registered`); continue; }
  if (def.file !== CSV_SOURCE.key) fail(`${alias}.file="${def.file}" should be "${CSV_SOURCE.key}"`);
  const sel = Object.values(def.filter || {})[0];
  if (def.filter?.fixture_key !== key) fail(`${alias}.filter must select fixture_key "${key}" (got ${JSON.stringify(def.filter)})`);
  else if (!rows.some((r) => r.fixture_key === sel)) fail(`${alias}.filter selects "${sel}", which has no row`);
  for (const [f, c] of Object.entries(def.fields || {})) if (!cols.has(c)) fail(`${alias}.fields.${f} → missing column "${c}"`);
  for (const [f, c] of Object.entries(REQUIRED_FIELDS)) if (def.fields?.[f] !== c) fail(`${alias}.fields.${f} must be "${c}" (got ${JSON.stringify(def.fields?.[f])})`);
  if (def.seed !== SEED_SCRIPT) fail(`${alias}.seed must be "${SEED_SCRIPT}" (td:validate names it as the command for an unseeded env)`);
}
for (const s of [SEED_SCRIPT, `${SEED_SCRIPT}:teardown`]) if (!scripts[s]) fail(`package.json lacks script "${s}"`);
if (problems.length === before3) ok(`${Object.keys(ALIASES).join(', ')}: column-backed, seed ${SEED_SCRIPT}`);

const env = resolveTestEnv('vcst');
console.log(`\n[4] aliases.${env}.json (informational)`);
const op = join(ROOT, 'test-data', `aliases.${env}.json`);
const ov = existsSync(op) ? JSON.parse(readFileSync(op, 'utf8')) : {};
for (const alias of Object.keys(ALIASES)) {
  if (String(ov[alias]?.id || '').trim()) ok(`${alias}.id present on ${env}`);
  else warn(`${alias}.id absent on ${env} — run \`TEST_ENV=${env} npm run ${SEED_SCRIPT}\``);
}

console.log('\n=== scope-chip drift/leak check ===');
if (problems.length) { console.log(`FAILED — ${problems.length} problem(s).`); process.exit(1); }
console.log('Scope-chip OK — a loader that clamps differently from the chip can still fail SRCH-025.');
process.exit(0);
