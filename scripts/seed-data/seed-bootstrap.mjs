/**
 * scripts/seed-bootstrap.mjs
 *
 * ONE command to bring ANY environment (fresh /qa-local-env, vcst, vcptcore,
 * virtostart, a new customer env) to a verified, test-ready seeded state
 * (VCST-5406). It does the from-scratch preflight the individual seeders can't
 * do on their own, then runs them in dependency order.
 *
 * Order (explicit seed priority — see STEPS[].priority):
 *   preflight    : member-index → catalog+categories+store (ensureVirtualCatalog) → fulfillment-center
 *   priority 30+ : properties → products → configurable → pricing → inventory → category-images → brands → bopis
 *                  → company-users → promotions → loyalty → white-labeling
 *   (prices run AFTER products AND configurable so every product is priced; bopis after inventory
 *    so a fulfillment center exists; company-users after the member index is ready.)
 *
 * A REQUIRED step that fails aborts the run (non-zero exit). An OPTIONAL step
 * that fails is a warning — e.g. the Loyalty module may be absent from a
 * baseline manifest, or BOPIS has no fulfillment center yet. Each child seeder
 * is the existing standalone script (reused verbatim), spawned with the same env.
 *
 * Usage:
 *   TEST_ENV=localhost npm run seed:bootstrap
 *   TEST_ENV=vcst      npm run seed:bootstrap -- --dry-run
 *   npm run seed:bootstrap -- --skip-optional      # required chain only
 *   npm run seed:bootstrap -- --verbose
 */

import "../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { liveDatasetProfiles } from '../lib/seed-family.mjs';
import {
  ROOT, DRY_RUN, VERBOSE, api, auth, assertSafeTarget,
  ensureMemberIndex, ensureFulfillmentCenter, log,
} from '../lib/seed-common.mjs';

const SKIP_OPTIONAL = process.argv.includes('--skip-optional');
const TEARDOWN = process.argv.includes('--teardown');
const passthrough = process.argv.slice(2).filter((a) => a === '--dry-run' || a === '--verbose');

/**
 * Unified teardown chain — the mirror of the seed chain, in REVERSE dependency order (dependents
 * before their dependencies). Each domain seeder exposes its own `--teardown`; catalog + categories
 * (+ any leftover products/pricelists) are swept by seed-test-data.js's family teardown, which also
 * unbinds the store from a deleted catalog. The store itself is intentionally NOT deleted. Every
 * step is best-effort: a failing teardown warns and the chain continues (so one stuck domain can't
 * block a full clean). Invoked with `npm run seed:bootstrap -- --teardown`.
 */
const TEARDOWN_STEPS = [
  // Sales-rep goes FIRST — it is the most dependent domain in the chain. Its orders reference
  // products, its reps' memberships reference the organisations `company-users` owns, and its
  // documents reference uploaded files. Everything it holds must be released before the steps
  // below start deleting the entities it points at. The family entrypoint reverses its own
  // internal chain and picks the live profile (fixtures vs demo) off its stamp (scripts/lib/seed-family.mjs).
  // NOTE: this sweeps only what the CSVs still declare. Entities the CSVs no longer name —
  // hand-made reps, orphaned documents — need `npm run sr:inventory`, which is deliberately not
  // wired into an unattended chain: it can delete things no script can recreate.
  // `demoFamily`: SKIPPED while the family holds its demo — the family reverses whichever chain its stamp
  // names, so a routine fixtures teardown would otherwise delete a live demo (seed:demo:teardown owns that).
  { name: 'sales-rep', script: 'sales-rep/seed-sales-rep-family.mjs', args: ['--teardown'], demoFamily: 'sales-rep' },
  // VCST-5748 OTP sign-in accounts — independent of every other domain; deletes only agent-test-otp-* accounts/contacts.
  { name: 'otp-signin', script: 'auth/seed-otp-signin.mjs', args: ['--teardown'] },
  // VCST-6121 passkey sign-in accounts — independent; deletes only agent-test-pk-* accounts, their memberships
  // and contacts, the two AGENT-TEST-PK orgs and the AGENT-TEST-PK-Impersonator role.
  { name: 'passkey', script: 'auth/seed-passkey.mjs', args: ['--teardown'] },
  // Wishlists are carts referencing products AND a security account, so they go before both.
  { name: 'wishlists', script: 'wishlists/seed-wishlists.mjs', args: ['--teardown'] },
  // Orders/quotes reference products + users, so sweep them FIRST (before the entities they point at).
  // VCST-5884 organization returns: its own orders/returns, AGENT-TEST accounts, orgs and two pinned roles.
  { name: 'returns-org', script: 'orders/seed-org-returns.mjs', args: ['--teardown'] },
  { name: 'quotes', script: 'orders/seed-quotes.mjs', args: ['--teardown'] },
  { name: 'orders', script: 'orders/seed-order-states.mjs', args: ['--teardown'] },
  // VCST-6078 buyer dashboard: its own AGENT-TEST-BD buyers, orgs, orders and layout preferences (+ the
  // temporary XTS currency) — orders reference products + users, so it goes with the order steps.
  { name: 'buyer-dashboard', script: 'orders/seed-buyer-dashboard.mjs', args: ['--teardown'], required: false },
  // VCST-5097 /account/orders date-filter buyer (AGENT-TEST-ODF-* orders + its personal user). Teardown only:
  // its two days are real seed days placed one per run, so it is seeded on purpose with seed:order-date-filter.
  { name: 'order-date-filter', script: 'orders/seed-order-date-filter.mjs', args: ['--teardown'], required: false },
  { name: 'white-labeling', script: 'white-labeling/seed-white-labeling.mjs', args: ['--teardown'] },
  { name: 'rbac', script: 'platform/seed-backoffice-rbac.mjs', args: ['--teardown'] },
  // VCST-6155 MCP back-office accounts — deletes the four AGENT-TEST-mcp-* users and the AGENT-TEST-MCP-* roles only.
  { name: 'mcp-security', script: 'platform/seed-mcp-security.mjs', args: ['--teardown'] },
  // VCST-7086 payment-permission accounts — deletes the three AGENT-TEST-pay-* users and AGENT-TEST-Payment-* roles only.
  { name: 'payment-security', script: 'platform/seed-payment-security.mjs', args: ['--teardown'] },
  // VCST-5886 punchout: the OWNED mapping AGENT-TEST-PO-200 + two AGENT-TEST back-office roles/accounts.
  // Before company-users, whose MULTI_ORG persona the mapping points at. Skips (exit 0) where the module is absent.
  { name: 'punchout', script: 'punchout/seed-punchout.mjs', args: ['--teardown'] },
  { name: 'cms-pages', script: 'cms/seed-pagebuilder-pages.mjs', args: ['--teardown'] },
  // VCST-5024 org-mode loyalty. TEARDOWN-ONLY here, and deliberately so: the forward seeder places a
  // REAL, non-reversible order to fund LOY_PERSONAL_NOORG (a balance cannot be set on this platform),
  // which is the same reason seed-loyalty-balance.mjs and seed-missions-e2e.mjs are not wired forward
  // either. The teardown side IS wired, because its per-run MISSION is swept by nothing else —
  // sweepAgentTestMembers() reaches the outlet org and its contacts, but no other seeder knows about
  // an AGENT-TEST-MSN-ORGLOY-* mission, so without this line a full teardown would orphan one per run.
  { name: 'org-loyalty', script: 'loyalty/seed-org-loyalty.mjs', args: ['--teardown'] },
  // Missions before programs: a mission's SKU targets are children of the mission, and the reverse
  // order would leave them orphaned behind a deleted parent.
  { name: 'loyalty-missions', script: 'loyalty/seed-loyalty-missions.mjs', args: ['--teardown'] },
  { name: 'loyalty', script: 'loyalty/seed-loyalty.mjs', args: ['--teardown'] },
  { name: 'loyalty-fixtures', script: 'loyalty/seed-loyalty-fixtures.mjs', args: ['--teardown'] },
  { name: 'promotions', script: 'promotions/seed-promotions.mjs', args: ['--teardown'] },
  { name: 'push-audience', script: 'push-messages/seed-push-audience.mjs', args: ['--teardown'] },
  { name: 'b2b-addresses', script: 'b2b/seed-b2b-addresses.mjs', args: ['--teardown'] },
  // Contract pricing before the org graph: the contract binds the AcmeCorp organisation and owns a
  // buyer contact inside it, so it must release both before company-users deletes them.
  { name: 'org-contract', script: 'pricing/seed-org-contract-pricing.mjs', args: ['--teardown'] },
  { name: 'company-users', script: 'b2b/seed-company-users.mjs', args: ['--teardown'] },
  { name: 'bopis', script: 'bopis/seed-bopis.mjs', args: ['--teardown'] },
  // VCST-2945 barcode fixtures — its products, properties, dedicated store and pricelist. Before the
  // inventory / catalog sweeps (its products sit in the AGENT-TEST-SEED catalog on the store FFC).
  { name: 'barcode', script: 'catalog/seed-barcode-fixtures.mjs', args: ['--teardown'] },
  // VCST-6017 GA4 list fixtures (related anchor + associations, 60-variation family, their pricelist) —
  // before the fulfillment centers their stock sits on. The cart part is a per-case precondition, not seeded here.
  { name: 'ga4-lists', script: 'analytics/seed-ga4-lists.mjs', args: ['--teardown', '--only', 'related,variations'] },
  // Variation family + its per-FFC stock records — before the fulfillment centers they sit on.
  { name: 'variation-stock', script: 'inventory/seed-variation-stock.mjs', args: ['--teardown'] },
  { name: 'inventory', script: 'inventory/seed-inventory.mjs', args: ['--teardown'] },
  { name: 'pricing', script: 'pricing/seed-pricing.mjs', args: ['--teardown'] },
  // SRCHA-047 range facet: its products, category-level property, category root and pricelist.
  { name: 'range-facet', script: 'search/seed-range-facet.mjs', args: ['--teardown'] },
  { name: 'compare', script: 'compare/seed-compare.mjs', args: ['--teardown'] },
  { name: 'configurable', script: 'products/seed-configurable.mjs', args: ['--teardown'] },
  { name: 'products', script: 'products/seed-standard-products.mjs', args: ['--teardown'] },
  { name: 'properties', script: 'catalog/seed-catalog-properties.mjs', args: ['--teardown'] },
  // Category images before the catalog sweep: it strips our images from every store-catalog category
  // (real ones included) and deletes the uploaded files — a catalog-first sweep would leave the files.
  // Brands before the catalog sweep: an owned AGENT-TEST-SEED-Brands catalog is unbound from the store's
  // brand settings first, and the uploaded logos/banners are deleted (a catalog-first sweep would leave them).
  { name: 'brands', script: 'catalog/seed-brands.mjs', args: ['--teardown'] },
  { name: 'category-images', script: 'catalog/seed-category-images.mjs', args: ['--teardown'] },
  // Sweeps every AGENT-TEST-SEED-* catalog + its categories/products/pricelists and unbinds the store.
  { name: 'catalog+categories', script: 'seed-test-data.js', args: ['teardown'] },
];

/**
 * Explicit seed PRIORITY — the dependency chain, encoded as a number per step so ordering is
 * data-driven (sorted below), not an accident of array position. Reorder by editing `priority`.
 *
 *   Catalog(10) > Properties(30) > Products(40) > Configurations(50) >
 *   Prices(60) > Inventory(70) > Store(80) > BOPIS(90) > Company-users(100) > …others(110+)
 *
 * Every phase is its own common script — the preflight only warms the member index + ensures one
 * bridge fulfillment center. seed-catalog(10) builds the AGENT-TEST-SEED-* catalog structure and
 * binds the store; seed-store(80) finalizes store config + FFC roles. There is NO separate categories
 * phase: the categories.csv tree is built IN-PROCESS by Products(40) (seed-standard-products calls
 * seedCategoryTree) so its category cache spans category creation + product placement — a separate
 * categories process couldn't be seen by the products process (cross-process index lag) → duplicate
 * tree. `seed:categories` remains only as a standalone command; do NOT re-add a categories step here.
 * WHY this order: prices must come AFTER every product exists, so Configurations(50) is priced
 * too → pricing(60) follows both products(40) and configurable(50); BOPIS(90) needs a
 * fulfillment center (inventory/70); company-users(100) needs the member index.
 * `required` steps abort the run on failure; optional ones warn and continue.
 */
const STEPS = [
  { name: 'catalog', script: 'catalog/seed-catalog.mjs', required: true, priority: 10 },
  // NOTE: the categories.csv tree is NOT a separate phase — the products phase (priority 40) builds it
  // in-process via seedCategoryTree so its (catalogId, code) cache spans category creation + product
  // placement. A separate `seed-catalog-categories.mjs` process could not be seen by the products
  // process (cross-process index lag) → duplicate categories.csv tree. `seed:categories` remains only
  // as a standalone command. Do NOT re-add a categories step here.
  { name: 'store', script: 'store/seed-store.mjs', required: true, priority: 80 },
  { name: 'properties', script: 'catalog/seed-catalog-properties.mjs', required: true, priority: 30 },
  { name: 'products', script: 'products/seed-standard-products.mjs', required: true, priority: 40 },
  // Compare fixtures own their two ad-hoc category roots and need the catalog structure + a
  // fulfillment center, so they follow the standard products phase and precede configurables.
  { name: 'compare', script: 'compare/seed-compare.mjs', required: false, priority: 45 },
  // SRCHA-047 numeric range-facet fixture: own category root + category-level Number property, after the catalog structure.
  { name: 'range-facet', script: 'search/seed-range-facet.mjs', required: false, priority: 46 },
  { name: 'configurable', script: 'products/seed-configurable.mjs', required: false, priority: 50 },
  // NOTE: no generic 'pricing' phase — standard-products + configurable price their OWN products
  // (distinct per-product prices). The generic seed-pricing.mjs set a FLAT 99.99 pricelist at high
  // priority that overrode every per-product price (all products showed 99.99). It remains available
  // as a standalone `npm run seed:pricing` for explicitly bulk-pricing an arbitrary catalog.
  { name: 'inventory', script: 'inventory/seed-inventory.mjs', required: true, priority: 70 },
  // Relational fixture set (products-full.csv + pricing/*.csv + stock-levels.csv). Now UNIFIED: it
  // delegates catalog/categories to the shared ensureCatalogs + seedCategoryTree (stable AGENT-TEST-SEED
  // names, store-scoped SEO) instead of a date-stamped fork, and seeds into the same catalogs. Runs
  // after inventory(70) so its stock has FFCs. Optional — supplementary to the .mjs product set.
  { name: 'test-data', script: 'seed-test-data.js', args: ['catalog'], required: false, priority: 75 },
  // Category artwork (test-data/catalogs/category-images.csv). Resolves categories BY NAME inside the
  // store's catalog, so it runs after store(80) binds that catalog and after every phase that creates
  // categories. Optional: a name the env does not carry is reported unmatched, never created.
  { name: 'category-images', script: 'catalog/seed-category-images.mjs', required: false, priority: 85 },
  // Storefront Brands catalog (VCST-3286 sample-data brands: logo + banner + Featured). After store(80):
  // it reads the store's BrandCatalogId and writes the brand settings. Additive — a brand the env already
  // carries is left alone; only where no brand catalog is configured does it create AGENT-TEST-SEED-Brands.
  // Optional: skips (exit 0) on a build without the brand settings.
  { name: 'brands', script: 'catalog/seed-brands.mjs', required: false, priority: 86 },
  { name: 'bopis', script: 'bopis/seed-bopis.mjs', required: true, priority: 90 },
  { name: 'company-users', script: 'b2b/seed-company-users.mjs', args: ['all'], required: true, priority: 100 },
  // Org addresses beyond the single inline default baked into orgBody() — needs the org graph (100) first.
  { name: 'b2b-addresses', script: 'b2b/seed-b2b-addresses.mjs', required: false, priority: 105 },
  // VCST-5378 contract pricing. Needs the products (40) AND the org graph (100): it prices an
  // existing product for an existing organisation and creates its own dedicated buyer inside it.
  // Optional — it needs VirtoCommerce.Contracts deployed.
  { name: 'org-contract', script: 'pricing/seed-org-contract-pricing.mjs', required: false, priority: 106 },
  // Push Messages audience-builder fixture (VCST-5944): a two-level org tree + an Employee holding a
  // login. Needs nothing but the member graph, so it sits just after the org/address steps. OPTIONAL —
  // the fixture is only meaningful where the PushMessages module is deployed.
  { name: 'push-audience', script: 'push-messages/seed-push-audience.mjs', required: false, priority: 107 },
  { name: 'promotions', script: 'promotions/seed-promotions.mjs', required: false, priority: 110 },
  // The 1-PTS divisor fixture (LOY_SKU_PTS_UNIT) that balance-relative loyalty tests depend on. Runs
  // just BEFORE the loyalty programs (120) and is OPTIONAL (warns if the loyalty module/PTS currency
  // is absent — it's a no-op then). Needs the catalog/store/products phases done (its category +
  // price list resolve against them). Does NOT create a balance (no balance-write API — see
  // seed-loyalty-balance.mjs, which is manual-only and NOT wired here because it places real orders).
  { name: 'loyalty-fixtures', script: 'loyalty/seed-loyalty-fixtures.mjs', required: false, priority: 118 },
  { name: 'loyalty', script: 'loyalty/seed-loyalty.mjs', required: false, priority: 120 },
  // VCST-5319 Loyalty Missions. OPTIONAL and after the programs: the missions endpoints only exist on
  // a build that ships the feature, and the PerSku goals resolve their two target products by live
  // catalog discovery, so the products phase (40) must already have run. It turns ONLY
  // `Loyalty.Missions.Enable` on and never touches the base `Loyalty.Enable` that suites 075/075b/075c
  // read through LOYALTY_SETTINGS.
  { name: 'loyalty-missions', script: 'loyalty/seed-loyalty-missions.mjs', required: false, priority: 122, demoFamily: 'loyalty-missions' },
  { name: 'white-labeling', script: 'white-labeling/seed-white-labeling.mjs', required: false, priority: 130 },
  // Restricted back-office (Manager) RBAC account for CMS-123/124 — read-only Page Builder, no
  // builder:update. Independent of the catalog/user graph (own role + account); optional.
  { name: 'rbac', script: 'platform/seed-backoffice-rbac.mjs', required: false, priority: 135 },
  // VCST-6155 MCP back-office accounts (platform/mcp-security-specs.mjs). Independent; optional — skips
  // (exit 0) where the MCP / System Operations permissions are not registered.
  { name: 'mcp-security', script: 'platform/seed-mcp-security.mjs', required: false, priority: 136 },
  // VCST-7086 payment-permission back-office accounts (platform/payment-security-specs.mjs). Independent;
  // optional — skips (exit 0) where payment:read / payment:update are not registered.
  { name: 'payment-security', script: 'platform/seed-payment-security.mjs', required: false, priority: 136 },
  // VCST-5886 punchout cXML fixtures — after company-users (100): the mappings point at the USER_EMAIL /
  // MULTI_ORG personas. Optional: VirtoCommerce.Punchout is deployed on vcptcore_qa1 only; elsewhere the
  // seeder prints one skip line and exits 0. Registers (never creates) the /qa-test-owned AGENT-TEST-PO-100.
  { name: 'punchout', script: 'punchout/seed-punchout.mjs', required: false, priority: 137 },
  // Reconcile the canonical qa-* PageBuilder pages (status + permalink) so the 059/060 published-page
  // cases resolve. Reconcile-only (no content authoring); reports conflicts. Optional.
  { name: 'cms-pages', script: 'cms/seed-pagebuilder-pages.mjs', required: false, priority: 136 },
  // Order/quote STATE fixtures (VCST-5482) — after products (40) + company-users (100): orders are
  // owned by USER_EMAIL, quotes submitted by ORG_USER_EMAIL, and line items point at real catalog
  // products. Optional: quotes need the Quote module deployed + Stores.EnableQuotes on the store.
  { name: 'orders', script: 'orders/seed-order-states.mjs', required: false, priority: 140 },
  // VCST-6078 buyer dashboard is deliberately NOT seeded here (teardown only): its UNCFG buyer leaves an
  // order in a removed currency, and an admin order search whose page holds it returns 500 (VCST-6535).
  // Seed it on purpose with `npm run seed:buyer-dashboard` on a stand that runs suite 120.
  // Sales Rep family. Sits with the order steps because it CREATES orders, and after products (40)
  // for their line items, inventory (70) for fulfillment centers, and company-users (100) for the
  // org graph its reps are given memberships in. Optional: the module is absent on some
  // deployments (the entrypoint then prints one skip line and exits 0), the document library needs
  // `sales-rep-documents` in FileUpload:Scopes, and the task seeder needs a storefront password
  // grant (SALES_REP_EMAIL + SALES_REP_PASSWORD_<ENV>).
  { name: 'sales-rep', script: 'sales-rep/seed-sales-rep-family.mjs', required: false, priority: 142, demoFamily: 'sales-rep' },
  // VCST-5884 organization returns: creates its own orgs/accounts/roles, then orders on live-discovered
  // products (40) in the store (80). Optional: needs the Return module + Return.ReturnEnabled on the store.
  // `demoFamily`: skipped while that family holds its DEMO profile (seed-returns-family.mjs stamps it),
  // or a routine bootstrap would put AGENT-TEST returns beside the demo in the Admin Return list.
  { name: 'returns-org', script: 'orders/seed-org-returns.mjs', required: false, priority: 143, demoFamily: 'returns' },
  { name: 'quotes', script: 'orders/seed-quotes.mjs', required: false, priority: 145 },
  // Push Messages inboxes (suite 068): tops the reader's inbox up to a mixed read/unread state and
  // sends the bulk recipient 3 fresh messages. After company-users (100), which creates the
  // PUSH_RECIPIENT_* logins. Sent messages are irrevocable, so there is no teardown to pair with it.
  { name: 'push', script: 'push/seed-push.mjs', required: false, priority: 147 },
  // VCST-5546 / INV-047 — a variation family stocked on the store's MAIN fulfillment center, so it
  // runs after `inventory` (70) has ensured the fulfillment centers exist.
  { name: 'variation-stock', script: 'inventory/seed-variation-stock.mjs', required: false, priority: 72 },
  // VCST-2945 — barcode scanner search fixtures + a dedicated AGENT-TEST store on the store catalog.
  // After inventory (70): it stocks the store FFC. Never writes STORE_ID (fingerprinted before/after).
  { name: 'barcode', script: 'catalog/seed-barcode-fixtures.mjs', required: false, priority: 74 },
  // VCST-6017 — PDP related-products anchor (catalog associations) + a variation family longer than one
  // variations page. After inventory (70): it stocks the store's main FFC. The cart/SFL/recently-browsed
  // state is pooled per account (FIFTH RULE) — a case runs `seed:ga4-lists:cart` as its own precondition.
  { name: 'ga4-lists', script: 'analytics/seed-ga4-lists.mjs', args: ['--only', 'related,variations'], required: false, priority: 76 },
  // VCST-5705 / CAT-079 + CAT-080 + WISH-30 — two wishlists in two REAL stores. Runs last: it needs
  // the catalog structure and a fulfillment center, and it creates its own products + customer.
  // `required: false` because it hard-aborts on an env with no genuine second store
  // (STORE_ID_SECONDARY), which is a legitimate deployment shape — see seed-wishlists.mjs.
  { name: 'wishlists', script: 'wishlists/seed-wishlists.mjs', required: false, priority: 150 },
  // VCST-5748 OTP sign-in accounts (the non-optIn SEEDED_ACCOUNTS of auth/otp-signin-specs.mjs — no
  // Administrator: the opt-in back-office accounts need --only). Self-contained: creates its own contacts/accounts on STORE_ID.
  { name: 'otp-signin', script: 'auth/seed-otp-signin.mjs', required: false, priority: 102 },
  // VCST-6121 passkey sign-in accounts (auth/passkey-specs.mjs). Self-contained: its own two orgs, contacts,
  // accounts on STORE_ID and one AGENT-TEST role.
  { name: 'passkey', script: 'auth/seed-passkey.mjs', required: false, priority: 103 },
].sort((a, b) => a.priority - b.priority);

function runStep(step) {
  const scriptPath = join(ROOT, 'scripts', 'seed-data', step.script);
  log(`\n─── seed:${step.name} (${step.required ? 'required' : 'optional'}) ───`);
  const res = spawnSync('node', [scriptPath, ...(step.args || []), ...passthrough], {
    stdio: 'inherit',
    env: process.env,
    cwd: ROOT,
  });
  return res.status === 0;
}

(async () => {
  console.log(`=== seed:bootstrap${TEARDOWN ? ' [TEARDOWN]' : ''} — TEST_ENV=${process.env.TEST_ENV || 'vcst'}${DRY_RUN ? ' [DRY RUN]' : ''} ===`);
  assertSafeTarget();
  await auth();

  // ── Teardown mode: reverse-order sweep of every domain, then exit. Best-effort per step. ──
  if (TEARDOWN) {
    const tdResults = [];
    const demoProfiles = liveDatasetProfiles();
    for (const step of TEARDOWN_STEPS) {
      if (step.demoFamily && /-demo$/.test(demoProfiles[step.demoFamily] || '')) {
        log(`\n─── teardown ${step.name} skipped — the ${step.demoFamily} family holds its demo profile here (npm run seed:demo:teardown to release it) ───`);
        tdResults.push({ ...step, status: 'skipped' });
        continue;
      }
      const ok = runStep({ ...step, required: false });
      tdResults.push({ ...step, status: ok ? 'ok' : 'warn' });
      if (!ok) log(`⚠ teardown ${step.name} reported a problem — continuing.`);
    }
    printSummary(tdResults);
    console.log('\nTeardown complete. Re-seed with `npm run seed:bootstrap`.');
    process.exit(0);
  }

  // ── Preflight: only what the STEPS below don't own. Catalog/categories/store are now explicit
  // steps (priority 10/20/80) that build the AGENT-TEST-SEED-* structure and bind the store — so the
  // preflight must NOT call ensureVirtualCatalog (it would create a LOCAL-<date> orphan before the
  // catalog step's B2B-mixed). We warm the member index early (it's slow/async; company-users needs
  // it) and ensure ONE fulfillment center exists so product seeding (priority 40) — which runs before
  // the inventory step (70) — has a stock target; the inventory step tops up the full FFC set. ──
  log('\n[preflight] member index');
  await ensureMemberIndex(api, { required: !DRY_RUN });
  log('[preflight] fulfillment center (bridge for products before the inventory step)');
  await ensureFulfillmentCenter(api);

  // ── Seeder chain ──
  const results = [];
  const demoProfiles = liveDatasetProfiles();
  for (const step of STEPS) {
    if (SKIP_OPTIONAL && !step.required) { results.push({ ...step, status: 'skipped' }); continue; }
    if (step.demoFamily && /-demo$/.test(demoProfiles[step.demoFamily] || '')) {
      log(`\n─── seed:${step.name} skipped — the ${step.demoFamily} family holds its demo profile here (npm run seed:demo:teardown to release it) ───`);
      results.push({ ...step, status: 'skipped' });
      continue;
    }
    const okStep = runStep(step);
    if (okStep) results.push({ ...step, status: 'ok' });
    else if (step.required) {
      results.push({ ...step, status: 'FAILED' });
      console.error(`\nABORT: required step seed:${step.name} failed. Fix it, then re-run (seeders are idempotent).`);
      printSummary(results);
      process.exit(1);
    } else {
      results.push({ ...step, status: 'warn' });
      log(`⚠ optional step seed:${step.name} failed — continuing.`);
    }
  }

  printSummary(results);
  const anyWarn = results.some((r) => r.status === 'warn');
  console.log(anyWarn
    ? '\nBootstrap finished with optional-step warnings (see above).'
    : '\nBootstrap OK. Next: run `npm run td:reconcile` to verify live data, then `/qa-smoke`.');
  process.exit(0);
})().catch((e) => { console.error('bootstrap crashed:', e); process.exit(2); });

function printSummary(results) {
  console.log('\n=== bootstrap summary ===');
  for (const r of results) {
    const mark = { ok: '✓', warn: '⚠', FAILED: '✗', skipped: '·' }[r.status] || '?';
    console.log(`  ${mark} seed:${r.name} — ${r.status}`);
  }
}
