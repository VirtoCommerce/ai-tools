/**
 * scripts/seed-data/catalog/scope-chip-specs.mjs
 *
 * SINGLE source of truth for the short-named parent/child category pair behind SRCH-025 (suite 004,
 * VCST-5817): the search-bar scope chip and its loader must keep ONE width when both labels fit the
 * chip's minimum width. Side-effect-free — the seeder and the drift guard import the same rules.
 * Data: test-data/catalogs/scope-chip-categories.csv.
 *
 * WHAT MAKES THE CASE DECIDABLE
 *   - The parent is TOP-LEVEL on the storefront (linked into the root of the store's virtual catalog)
 *     and has exactly one active child, so the catalog menu (childCategories, onlyActive) lists it as a
 *     top-level category WITH a visible subcategory — the only kind SRCH-025 considers.
 *   - Both NAMES are short enough that the chip settles AT its minimum width (vc-frontend search-bar.vue
 *     SCOPE_MIN_WIDTH = "5rem"; the chip is an xs VcButton with a delete-2 append icon, so the label is
 *     only part of its width). Measured: an 8-character label ("Printers") settles the chip at
 *     ~95 px against an 80 px minimum (kb KB-4971F946), so the label budget is well under six average
 *     characters, and wide capitals shrink it further. MAX_LABEL_CHARS keeps a two-character margin
 *     below that. The case MEASURES the widths itself and goes BLOCKED, never FAIL, if they do not
 *     settle at the minimum — this bound only keeps the fixture from being the reason.
 *   - The parent's name is SHORTER than every real top-level category name, because SRCH-025 walks
 *     candidates "shortest-named first" (the seeder proves this live; a static guard cannot).
 *   - The two names DIVERGE and neither contains the other (case-insensitive). SRCH-025 asserts the
 *     settled chip "contains {parent_category_name}"; a child named "<parent>1" would satisfy that check
 *     while the chip still showed the CHILD — the vacuous pass the SECOND RULE forbids.
 *   - Display names are deliberately clean and short, so they cannot carry the AGENT-TEST prefix. The
 *     teardown handle is the CODE (AGENT-TEST-SEED- family, the same rule seed-common's category tree and
 *     td:reconcile [7] apply: "category display NAMES are intentionally clean"), and the SLUG carries
 *     the agent-test- prefix so the storefront route is recognisable too.
 *
 * LIMITS (state them, don't let a green case imply them)
 *   - The chip width is a browser measurement; nothing here can prove it — the case does.
 *   - No products are placed in the pair: the catalog menu lists active categories without a product
 *     filter (vc-frontend fetchCategory({ maxLevel: 4, onlyActive: true })), but a scoped SEARCH inside
 *     them returns nothing. Do not reuse this pair for a case that needs scoped hits.
 */

export const CSV_SOURCE = { key: 'catalogs/scope-chip-categories', file: 'catalogs/scope-chip-categories.csv' };
export const RUNTIME_COLUMNS = ['category_id'];
export const SEED_FAMILY = 'AGENT-TEST-SEED'; // == seed-common SEED_FAMILY (kept here: this module must stay import-free)
export const SLUG_PREFIX = 'agent-test-';
/** Upper bound on a label's length — see the header for where it comes from. */
export const MAX_LABEL_CHARS = 3;
export const ROLES = Object.freeze(['parent', 'child']);

const str = (v) => String(v ?? '').trim();
const truthy = (v) => /^(true|yes|1)$/i.test(str(v));

export function loadFixtures(rows) {
  return (rows || []).filter((r) => str(r.fixture_key)).map((r) => ({
    key: str(r.fixture_key), role: str(r.role).toLowerCase(), name: String(r.category_name ?? ''), code: str(r.category_code),
    parentKey: str(r.parent_key), slug: str(r.slug), url: str(r.url), seeded: truthy(r.seeded),
  }));
}

/** Parent first, then its child — the create order; teardown walks it reversed. Pure. */
export function orderForCreate(fixtures) {
  return [...fixtures].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
}

/** One store-scoped SEO record per store language, identical slug. Pure. */
export function buildSeoInfos(fx, storeId, languages) {
  return languages.map((languageCode) => ({ storeId, languageCode, semanticUrl: fx.slug, pageTitle: fx.name, metaDescription: '', isActive: true }));
}

/**
 * Live non-vacuity: the parent must be STRICTLY shorter-named than every other top-level category that
 * has a visible child (SRCH-025 picks shortest first). `topLevel` = [{ id, name, hasChildren }]. Pure.
 */
export function shortestNameProblems(parentFx, parentId, topLevel) {
  const rivals = (topLevel || []).filter((c) => c.id !== parentId && c.hasChildren && String(c.name ?? '').trim().length <= parentFx.name.length);
  return rivals.map((c) => `top-level category "${c.name}" (${String(c.id).slice(0, 8)}) is not longer than "${parentFx.name}" — SRCH-025's shortest-first walk may not reach the fixture first`);
}

/** Problems that would make SRCH-025 BLOCK or pass vacuously. Pure; static (no live data). */
export function validateFixtureShape(rows) {
  const P = [];
  const fxs = loadFixtures(rows);
  if (!fxs.length) return [`${CSV_SOURCE.file}: no fixture rows`];
  const parents = fxs.filter((f) => f.role === 'parent');
  const children = fxs.filter((f) => f.role === 'child');
  if (parents.length !== 1) P.push(`exactly one role=parent row required, found ${parents.length}`);
  if (children.length !== 1) P.push(`exactly one role=child row required, found ${children.length} (SRCH-025 picks the parent's shortest child; a second child is a second candidate to reason about)`);
  const keys = new Set(), codes = new Set(), slugs = new Set();
  for (const fx of fxs) {
    const t = fx.key;
    if (keys.has(t)) P.push(`${t}: fixture_key repeats`); keys.add(t);
    if (!ROLES.includes(fx.role)) P.push(`${t}: role "${fx.role}" is not one of ${ROLES.join('|')}`);
    if (!fx.seeded) P.push(`${t}: seeded=false — the seeder would skip it and SRCH-025 stays BLOCKED`);
    if (!fx.name.trim()) P.push(`${t}: category_name is empty`);
    if (fx.name !== fx.name.trim()) P.push(`${t}: category_name has leading/trailing whitespace — the chip label would not equal the nav text`);
    if (fx.name.trim().length > MAX_LABEL_CHARS) P.push(`${t}: category_name "${fx.name}" is ${fx.name.trim().length} chars (> ${MAX_LABEL_CHARS}) — the chip may grow past its 5rem minimum and SRCH-025 BLOCKs`);
    if (!fx.code.startsWith(`${SEED_FAMILY}-`)) P.push(`${t}: category_code must start with ${SEED_FAMILY}- (the teardown handle, and td:reconcile [7] reports any other seed-catalog category as an orphan)`);
    if (codes.has(fx.code)) P.push(`${t}: category_code "${fx.code}" repeats`); codes.add(fx.code);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fx.slug)) P.push(`${t}: slug "${fx.slug}" is not a plain lowercase slug`);
    if (!fx.slug.startsWith(SLUG_PREFIX)) P.push(`${t}: slug must start with "${SLUG_PREFIX}" (recognisable route; never a 2-letter locale prefix)`);
    if (slugs.has(fx.slug)) P.push(`${t}: slug "${fx.slug}" repeats`); slugs.add(fx.slug);
    if (fx.role === 'parent') {
      if (fx.parentKey) P.push(`${t}: the parent must be top-level — parent_key must be blank`);
      if (fx.url !== `/${fx.slug}`) P.push(`${t}: url "${fx.url}" must be "/${fx.slug}" (a top-level category route)`);
    }
  }
  const [parent] = parents, [child] = children;
  if (parent && child) {
    if (child.parentKey !== parent.key) P.push(`${child.key}: parent_key "${child.parentKey}" must name the parent row "${parent.key}"`);
    if (child.url !== `${parent.url}/${child.slug}`) P.push(`${child.key}: url "${child.url}" must be "${parent.url}/${child.slug}" (the child's route under its parent)`);
    const a = parent.name.trim().toLowerCase(), b = child.name.trim().toLowerCase();
    if (a && b && (a.includes(b) || b.includes(a))) P.push(`names "${parent.name}" / "${child.name}" overlap — one contains the other, so "settled chip contains {parent_category_name}" cannot tell the parent's chip from the child's`);
  }
  return P;
}
