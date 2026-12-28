/**
 * td:validate:subscriptions — drift guard for the VCST-6507 SUBS_FX_* fixtures. Static (no network).
 *
 *   [1] every @td(SUBS_FX_*.field) in the subscription suites names a registered alias + declared field
 *   [2] the committed card aliases equal CARDS in subscriptions-specs.mjs; last4 values are distinct;
 *       the expired card's add-card parameters carry a FUTURE expiry, so a refusal can only be the
 *       number's "expired" rule, never the date (SECOND RULE)
 *   [3] every fixture / scenario alias is registered with the spec's fields and a `seed` script
 *   [4] no runtime GUID in a committed SUBS_FX_* entry
 *   [5] seeded state of TEST_ENV (aliases.<env>.json): divergenceProblems() — GROUP_A/B share a card,
 *       OTHERCARD differs, four distinct products, OWN_PRODUCT on its own product, increasing dates.
 *       Absent overlay ⇒ informational; a present-but-collapsed overlay ⇒ FAIL.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARDS, SCENARIOS, FIXTURE_ALIASES, SUB_FIELDS, cardAliasValues, divergenceProblems } from './subscriptions-specs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SUITES = [
  'regression/suites/Frontend/subscriptions/126-product-subscriptions-storefront.csv',
  'regression/suites/Backend/subscriptions/127-product-subscriptions-admin-rest.csv',
  'regression/suites/Backend/graphql/050p-graphql-product-subscriptions.csv',
];
const GUID_RE = /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/i;
const aliases = JSON.parse(readFileSync(join(ROOT, 'test-data/aliases.json'), 'utf8'));
const fails = [];
const info = [];
const fail = (m) => fails.push(m);

// [1]
let refs = 0;
for (const rel of SUITES) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) { info.push(`[1] suite not present: ${rel}`); continue; }
  for (const m of readFileSync(p, 'utf8').matchAll(/@td\((SUBS_FX_[A-Z0-9_]+)\.([a-z0-9_]+)\)/g)) {
    refs++;
    const a = aliases[m[1]];
    if (!a) { fail(`[1] ${rel}: unknown alias ${m[1]}`); continue; }
    if (!(a.fields && m[2] in a.fields)) fail(`[1] ${rel}: ${m[1]} declares no field "${m[2]}"`);
  }
}

// [2]
const seen = new Set();
for (const key of Object.keys(CARDS)) {
  const a = aliases[key];
  if (!a) { fail(`[2] card alias ${key} missing`); continue; }
  const want = cardAliasValues(key);
  for (const f of ['test_number', 'last4', 'behaviour']) if (a[f] !== want[f]) fail(`[2] ${key}.${f} = ${a[f]} ≠ spec ${want[f]}`);
  if (seen.has(a.last4)) fail(`[2] last4 ${a.last4} used by two card aliases`);
  seen.add(a.last4);
  if (want.add_card_parameters) {
    const kv = Object.fromEntries((a.add_card_parameters || []).map((x) => [x.key, x.value]));
    if (kv.last4 !== want.last4) fail(`[2] ${key}.add_card_parameters last4 ${kv.last4} ≠ ${want.last4}`);
    const exp = Date.UTC(Number(kv.expYear), Number(kv.expMonth), 1);
    if (!(exp > Date.now())) fail(`[2] ${key}.add_card_parameters expiry ${kv.expMonth}/${kv.expYear} is not in the future — the refusal would no longer prove the number rule`);
  }
}

// [3] + [4]
const expect = { ...FIXTURE_ALIASES };
for (const [k, sc] of Object.entries(SCENARIOS)) if (!sc.writesTo) expect[k] = SUB_FIELDS;
for (const [k, fields] of Object.entries(expect)) {
  const a = aliases[k];
  if (!a) { fail(`[3] alias ${k} missing`); continue; }
  if (a.seed !== 'seed:subscriptions') fail(`[3] ${k}.seed must be "seed:subscriptions"`);
  for (const f of fields) if (!(a.fields && f in a.fields)) fail(`[3] ${k} lacks field "${f}"`);
}
for (const [k, sc] of Object.entries(SCENARIOS)) if (sc.writesTo && !aliases[sc.writesTo.alias]) fail(`[3] ${k} writes to unregistered ${sc.writesTo.alias}`);
for (const [k, v] of Object.entries(aliases)) {
  if (!k.startsWith('SUBS_FX_')) continue;
  const { notes, ...rest } = v;
  if (GUID_RE.test(JSON.stringify(rest))) fail(`[4] runtime GUID committed in ${k}`);
}

// [5]
const env = process.env.TEST_ENV || 'vcst';
const ovp = join(ROOT, `test-data/aliases.${env}.json`);
const ov = existsSync(ovp) ? JSON.parse(readFileSync(ovp, 'utf8')) : {};
const seeded = Object.keys(expect).filter((k) => ov[k]);
if (!seeded.length) info.push(`[5] ${env}: not seeded (TEST_ENV=${env} npx tsx scripts/seed-data/subscriptions/seed-subscriptions.mjs)`);
else {
  for (const p of divergenceProblems(ov)) fail(`[5] ${env}: ${p}`);
  const missing = Object.keys(expect).filter((k) => !ov[k]);
  if (missing.length) info.push(`[5] ${env}: unseeded ${missing.join(', ')}`);
  const stale = Object.keys(SCENARIOS).filter((k) => ov[k]?.minted_at && Date.now() - Date.parse(ov[k].minted_at) > 24 * 3600e3);
  if (stale.length) info.push(`[5] ${env}: minted >24h ago — re-mint before a run: ${stale.join(', ')}`);
}

console.log(`td:validate:subscriptions — ${refs} suite refs, ${Object.keys(CARDS).length} cards, ${Object.keys(expect).length} runtime aliases`);
for (const m of info) console.log(`  info ${m}`);
for (const m of fails) console.log(`  FAIL ${m}`);
if (fails.length) { console.log(`${fails.length} problem(s)`); process.exit(1); }
console.log('  OK');
