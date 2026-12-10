#!/usr/bin/env node
/**
 * seed-scope-chip-categories.mjs — the short-named parent/child category pair behind SRCH-025
 * (suite 004, VCST-5817: scope chip and loader keep one width when both labels fit the 5rem minimum).
 *
 * Creates a TOP-LEVEL storefront category and ONE child under it, both with names short enough that the
 * search-bar scope chip settles at its minimum width, links the parent into the root of the store's
 * virtual catalog (the child comes with that link) and proves through xAPI — the same childCategories
 * query the storefront's catalog menu reads — that the parent is listed top-level, the child under it,
 * each url resolves through slugInfo to its category, and no other top-level category with a child has a
 * name as short as the parent's.
 * Rules: ./scope-chip-specs.mjs. Data: test-data/catalogs/scope-chip-categories.csv.
 * Runtime category ids → aliases.<env>.json (via syncEnvAliases), never the CSV.
 *
 * USAGE:
 *   node scripts/seed-data/catalog/seed-scope-chip-categories.mjs [--dry-run] [--verbose]
 *   node scripts/seed-data/catalog/seed-scope-chip-categories.mjs --teardown
 *
 * Safety: ENV_RISK gate, idempotent find-by-code, reverse teardown (child, then parent) with
 * verifyRemoved. The display names are deliberately short and carry NO AGENT-TEST prefix, so every
 * lookup and delete is guarded by the exact CODE, which must carry the AGENT-TEST-SEED family (the same
 * handle seed-common's category tree and td:reconcile [7] use). Touches no store setting: the store's
 * languages are READ only.
 */

import "../../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import {
  DRY_RUN, VERBOSE, TEARDOWN, BACK_URL, STORE_ID,
  log, verbose, assertSafeTarget, auth, api, loadCsv, ensureCatalogs, syncEnvAliases, verifyRemoved, idsParam,
} from '../../lib/seed-common.mjs';
import {
  CSV_SOURCE, SEED_FAMILY, loadFixtures, orderForCreate, validateFixtureShape, buildSeoInfos, shortestNameProblems,
} from './scope-chip-specs.mjs';

const rows = loadCsv(`test-data/${CSV_SOURCE.file}`);
const FIXTURES = orderForCreate(loadFixtures(rows).filter((f) => f.seeded));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ownCode = (code) => String(code || '').startsWith(`${SEED_FAMILY}-`);

async function gql(query, variables = {}) {
  const res = await fetch(`${BACK_URL}/graphql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  const j = await res.json().catch(() => null);
  if (!res.ok || j?.errors?.length) throw new Error(`graphql ${res.status}: ${JSON.stringify(j?.errors || '').slice(0, 240)}`);
  return j.data;
}

/** DB-backed exact-code lookup across all catalogs (no index lag). Only AGENT-TEST-SEED codes are ever matched. */
async function findCategoryByCode(code) {
  if (!ownCode(code)) throw new Error(`refusing to look up "${code}" — not an ${SEED_FAMILY}- code`);
  const r = await api('POST', '/api/catalog/listentries', { keyword: code, take: 50 }, { expectStatus: [200, 201] });
  return (r?.listEntries || r?.results || []).find((e) => e.type === 'category' && e.code === code) || null;
}

async function storeContext() {
  const store = await api('GET', `/api/stores/${encodeURIComponent(STORE_ID)}`);
  const vc = await api('GET', `/api/catalog/catalogs/${store.catalog}`);
  if (!vc?.isVirtual) throw new Error(`store ${STORE_ID} catalog ${store.catalog} is not virtual — refusing to link a category into a physical catalog`);
  const languages = store.languages?.length ? store.languages : [store.defaultLanguage].filter(Boolean);
  if (!languages.length) throw new Error(`store ${STORE_ID} declares no language — cannot build SEO records`);
  return { languages, virtualCatalogId: store.catalog };
}

const CHILDREN_Q = `query($s:String!,$c:String!,$id:String){
  childCategories(storeId:$s,cultureName:$c,categoryId:$id,maxLevel:1,onlyActive:true){ childCategories{ id name slug } } }`;
const SLUG_Q = `query($s:String!,$c:String!,$p:String!){
  slugInfo(storeId:$s,cultureName:$c,permalink:$p){ entityInfo{ objectId objectType semanticUrl languageCode } } }`;
const listChildren = async (lang, id = null) => (await gql(CHILDREN_Q, { s: STORE_ID, c: lang, id }))?.childCategories?.childCategories || [];

/**
 * xAPI proof, per store language: parent listed top-level, child listed under the parent, each url
 * resolves through slugInfo to its own category. Retries while the index catches up (2 min).
 */
async function prove(parent, child, ids, languages) {
  for (let i = 0; i < 20; i++) {
    const res = [];
    for (const lang of languages) {
      try {
        const top = (await listChildren(lang)).find((c) => c.id === ids[parent.key]);
        const under = (await listChildren(lang, ids[parent.key])).find((c) => c.id === ids[child.key]);
        const slugOk = {};
        for (const fx of [parent, child]) {
          const e = (await gql(SLUG_Q, { s: STORE_ID, c: lang, p: fx.url.replace(/^\//, '') }))?.slugInfo?.entityInfo;
          slugOk[fx.key] = e?.objectId === ids[fx.key] && /category/i.test(e?.objectType || '');
        }
        res.push({ lang, top: !!top, topSlug: top?.slug, under: !!under, underSlug: under?.slug, slugOk });
      } catch (e) { verbose(e.message); res.push({ lang, top: false, under: false, slugOk: {} }); }
    }
    if (res.every((r) => r.top && r.under && r.slugOk[parent.key] && r.slugOk[child.key])) {
      log('');
      log('✓ storefront (xAPI) proof:');
      for (const r of res) log(`    ${r.lang}: "${parent.name}" top-level ✓ (slug ${r.topSlug}) → child "${child.name}" ✓ (slug ${r.underSlug}); ${parent.url} and ${child.url} resolve via slugInfo`);
      return;
    }
    verbose(`waiting: ${JSON.stringify(res)}`);
    await sleep(6000);
  }
  throw new Error('the storefront never listed the pair (parent top-level, child under it) / resolved both urls in every store language (2 min)');
}

/** SRCH-025 walks top-level categories with a visible child, shortest name first: the parent must come first. */
async function proveShortest(parent, parentId, languages) {
  const problems = [];
  for (const lang of languages) {
    const top = await listChildren(lang);
    const candidates = [];
    for (const c of top) {
      if (c.id === parentId || String(c.name ?? '').trim().length > parent.name.length) continue; // longer names cannot rival
      candidates.push({ id: c.id, name: c.name, hasChildren: (await listChildren(lang, c.id)).length > 0 });
    }
    for (const p of shortestNameProblems(parent, parentId, candidates)) problems.push(`${lang}: ${p}`);
  }
  if (problems.length) {
    console.error(`ABORT: "${parent.name}" is not the shortest-named top-level category with a child on ${STORE_ID}:`);
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error('shortest-name precondition of SRCH-025 does not hold — shorten the fixture names in the CSV (and keep them distinct)');
  }
  log(`✓ "${parent.name}" is strictly the shortest-named top-level category with a visible child (${languages.join(', ')})`);
}

async function main() {
  assertSafeTarget();
  await auth();
  console.log(`\n🌱 Scope-chip category pair${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const problems = validateFixtureShape(rows);
  if (problems.length) {
    console.error(`ABORT: ${CSV_SOURCE.file} cannot make SRCH-025 decidable:`);
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(2);
  }
  const ctx = await storeContext();
  const cats = await ensureCatalogs(api);
  const physical = cats['B2B-Electronics'];
  if (!physical?.id) throw new Error('seed physical catalog B2B-Electronics not resolvable');

  const ids = {};
  for (const fx of FIXTURES) {
    const parentId = fx.role === 'child' ? ids[fx.parentKey] : null;
    if (fx.role === 'child' && !parentId) throw new Error(`${fx.key}: parent ${fx.parentKey} was not resolved`);
    const seoInfos = buildSeoInfos(fx, STORE_ID, ctx.languages);
    let cat = await findCategoryByCode(fx.code);
    if (!cat) {
      cat = await api('POST', '/api/catalog/categories', { catalogId: physical.id, parentId, name: fx.name, code: fx.code, isActive: true, priority: 1, seoInfos }, { expectStatus: [200, 201] });
      log(`✓ ${fx.role} category "${fx.name}" (${fx.code}) → ${cat?.id}`);
    } else if (!DRY_RUN) {
      const full = await api('GET', `/api/catalog/categories/${cat.id}`);
      if ((full.parentId || null) !== parentId) {
        throw new Error(`${fx.code} (${cat.id}) exists under parent ${full.parentId || '<root>'}, expected ${parentId || '<root>'} — run --teardown, then seed again`);
      }
      await api('POST', '/api/catalog/categories', { ...full, name: fx.name, isActive: true, seoInfos }, { expectStatus: [200, 201, 204] });
      verbose(`↻ ${fx.code} (${cat.id}) — name, active flag and SEO re-applied`);
    }
    ids[fx.key] = cat.id;
  }
  if (DRY_RUN) { console.log('\n✅ dry run complete'); return; }

  const parent = FIXTURES.find((f) => f.role === 'parent');
  const child = FIXTURES.find((f) => f.role === 'child');
  // Only the ROOT is linked: a category link into a virtual catalog carries its subtree (seed-common
  // links root categories only, for the same reason).
  await api('POST', '/api/catalog/listentrylinks', [{ listEntryId: ids[parent.key], listEntryType: 'category', catalogId: ctx.virtualCatalogId }], { expectStatus: [200, 204] })
    .catch((e) => (/PK_|duplicate/i.test(e.message) ? verbose('link already present') : Promise.reject(e)));
  await api('POST', '/api/search/indexes/index', [{ documentType: 'Category', documentIds: Object.values(ids), rebuild: false }], { expectStatus: [200, 204] });
  await prove(parent, child, ids, ctx.languages);
  await proveShortest(parent, ids[parent.key], ctx.languages);

  syncEnvAliases(CSV_SOURCE.key, Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, { category_id: id }])));
  log(`✓ aliases.${process.env.TEST_ENV || 'vcst'}.json: wrote ${Object.keys(ids).join(', ')} category ids`);
  console.log('\n✅ seeded');
}

async function teardown() {
  assertSafeTarget();
  await auth();
  console.log(`\n🧹 Scope-chip teardown${DRY_RUN ? ' [DRY RUN]' : ''}`);
  const vcId = await api('GET', `/api/stores/${encodeURIComponent(STORE_ID)}`, null, { expectStatus: [200, 404] }).then((s) => s?.catalog).catch(() => null);
  let deleted = 0;
  // Reverse of the create order: the child first, then the parent (whose link is removed before it goes).
  for (const fx of [...FIXTURES].reverse()) {
    const c = await findCategoryByCode(fx.code);
    if (!c) continue;
    if (!ownCode(c.code)) { log(`⚠ skip ${fx.code}: live code "${c.code}" lacks ${SEED_FAMILY}-`); continue; }
    if (DRY_RUN) { log(`[DRY] would delete ${fx.role} ${c.code} (${c.id})`); continue; }
    if (fx.role === 'parent' && vcId) {
      await api('POST', '/api/catalog/listentrylinks/delete', [{ listEntryId: c.id, listEntryType: 'category', catalogId: vcId }], { expectStatus: [200, 204, 404] })
        .catch((e) => verbose(`unlink: ${String(e.message).slice(0, 150)}`));
    }
    await api('DELETE', `/api/catalog/categories?${idsParam([c.id])}`, null, { expectStatus: [200, 204, 404] });
    await api('POST', '/api/search/indexes/index', [{ documentType: 'Category', documentIds: [c.id], rebuild: false }], { expectStatus: [200, 204] }).catch(() => {});
    log(`✗ deleted ${fx.role} ${c.code} (${c.id})`);
    deleted++;
  }
  if (!deleted) log('– nothing to delete');
  const residual = await verifyRemoved(async () => {
    const left = [];
    for (const fx of FIXTURES) { const c = await findCategoryByCode(fx.code); if (c && ownCode(c.code)) left.push(c.id); }
    return left;
  });
  console.log(residual === 0 ? '\n✅ Scope-chip teardown verified — 0 residue' : `\n⚠ teardown incomplete — ${residual} remain`);
  if (residual > 0 && !DRY_RUN) process.exit(1);
}

(TEARDOWN ? teardown() : main()).catch((e) => {
  console.error(`\n❌ SEED FAILED: ${e.message}`);
  if (VERBOSE) console.error(e.stack);
  process.exit(1);
});
