# Test Data Repository

**Purpose:** Centralized test data for all Virto Commerce B2B e-commerce regression testing.

**Last Updated:** 2026-10-09

---

## Test Data References (`@td()` Syntax)

Regression suite CSVs reference test data using the `@td()` notation instead of hardcoding values. This eliminates duplication and drift risk.

### Syntax

```
# Alias form (recommended — uses aliases.json registry)
@td(CYBERSOURCE_VISA.number)     → 4622943127013705
@td(COUPON_10PCT.code)           → QA10OFF
@td(STORE_PRIMARY.id)            → B2B-store
@td(ADDR_LA.city)                → Los Angeles
@td(ACME_ADMIN.email)            → test-john.mitchell-20260310@test-agent.com

# Direct form (for one-off lookups)
@td(payment/test-cards, processor=CyberSource&card_type=Visa, card_number)
```

### How It Works

1. Suite CSV contains `@td(ALIAS.field)` tokens in the `Test_Data` column
2. **CI mode**: `scripts/lib/test-data-resolver.ts` resolves all tokens before injecting CSV into agent prompt
3. **Interactive mode**: Orchestrator agents resolve tokens by reading `aliases.json` + CSV files
4. Agents receive fully resolved values — no @td() parsing needed during test execution

### Alias Registry

All aliases are defined in [`aliases.json`](aliases.json). Each alias maps to:
- `file` — CSV file path (relative to `test-data/`, without `.csv` extension)
- `filter` — key-value pairs to find the right row
- `fields` — shorthand names → CSV column names

### Validation

Run `npm run td:validate` (`scripts/test-data/validate-td-refs.ts`) to verify all `@td()` references across all suites resolve correctly. Each seeded domain also has its own drift guard, `npm run td:validate:<domain>`; `npm run td:validate:all` runs every one of them (the domain list is derived from `package.json`), and `TEST_ENV=<env> npm run td:reconcile` is the live companion.

---

## Directory Structure

```
test-data/
├── README.md                        # This file
├── aliases.json                     # @td() alias registry (business keys)
├── aliases.<env>.json               # Per-env runtime GUID overlays written by the seeders
│                                    #   (vcst, vcptcore, vcptcore_qa1, vcptcore_regression,
│                                    #    vcptcore_stable, virtostart)
├── b2b/                             # B2B test data (orgs, contacts, users) — SEEDED
│   ├── organizations.csv           # Orgs (seeded rows carry platform IDs)
│   ├── contacts.csv                # Contacts (seeded rows carry platform IDs)
│   ├── users.csv                   # Users (seeded rows carry platform IDs)
│   ├── organization-memberships.csv # Cross-org memberships (seed:b2b:memberships)
│   ├── roles.csv                   # B2B role definitions
│   └── addresses.csv               # Addresses (org + contact level)
│                                   # (platform IDs resolve via @td() aliases; seeders write them
│                                   #  to aliases.{env}.json on every env, vcst included)
├── users/                           # Personal user accounts
│   ├── test-users.csv              # Personal user templates
│   ├── agent-user-pool.csv         # Dedicated users for parallel agents (1 per browser slot)
│   └── seed-agent-users.md         # REST API seeding scripts for agent pool users
├── auth/                            # OTP email sign-in inputs (VCST-5748) — seed:otp-signin
│   └── otp-inputs.json
├── compare/                         # /compare tab + characteristic fixtures (VCST-5735) — SEEDED
│   └── compare-products.csv        # Products across several tabs; ids in aliases.<env>.json
├── wishlists/                       # Two-store wishlist fixture (VCST-5705) — SEEDED
│   └── two-store-wishlists.csv     # 1 customer x 2 stores x 2 products; ids in aliases.<env>.json
├── organizations/                   # B2B organizations (legacy, special chars)
│   ├── sample-organizations.csv    # Special character testing
│   └── search-test-data.csv        # Organization search test cases
├── catalogs/                        # Catalog seed data
│   ├── brands.csv                   # storefront Brands catalog, the sample-data brands (seed:brands)
│   ├── catalogs.csv
│   ├── categories.csv
│   ├── category-images.csv          # image file → category name (seed:category-images)
│   └── properties.csv
├── products/                        # Product test data
│   ├── test-products.csv           # Standard products (seed:products)
│   ├── standard.csv                # Imported STD-* fixtures the standard seeder discovers, never creates
│   ├── products-full.csv           # Full product definitions
│   └── configurable-products.csv   # Products with variants
├── pricing/                         # Pricing seed data
│   ├── price-lists.csv
│   └── prices.csv
├── inventory/                       # Inventory seed data
│   ├── fulfillment-centers.csv
│   ├── stock-levels.csv
│   └── variation-stock.csv         # Master + variation with divergent stock (see §14)
├── stores/                          # Store configurations
│   ├── stores.csv
│   ├── currencies.csv
│   └── bopis-locations.csv
├── addresses/                       # Shipping/billing addresses
│   └── us-addresses.csv            # United States addresses
├── payment/                         # Payment test data
│   ├── test-cards.csv              # Test credit/debit cards
│   ├── payment-scenarios.csv       # Success/failure scenarios
│   ├── payment-processor-config.md # Processor-specific details
│   ├── order-creation-matrix.txt
│   └── * test cards.png            # Processor test-card reference sheets
├── promotions/                      # Marketing promotions & coupons (VCST-4590) — seed:promotions
│   ├── promotions.csv              # Promotion definitions (reward types, conditions, exclusivity)
│   ├── coupons.csv                 # Coupon codes (usage limits, expiry, edge cases)
│   ├── conditions.csv              # Cart/catalog conditions
│   ├── rewards.csv                 # Reward configurations (%, $, shipping, gift, category)
│   ├── edge-cases.csv              # Edge case scenarios with setup and expected behavior
│   ├── qa-bulk-coupons.csv         # Small CSV for Admin bulk import test
│   ├── seed-report.md              # Record of the earlier one-off agent seeding run
│   └── setup-guide.md             # REST API seeding scripts + cleanup
├── orders/                          # Order-state JSON fixtures (seed:orders)
│   ├── completed-order.json, processing-order.json, shipped-order.json
│   └── returns/                    # Return-order fixtures (seed:returns, seed:returns:decisions)
├── quotes/                          # Quote JSON fixtures (seed:quotes)
│   ├── quote-accepted.json
│   └── quote-admin-response.json
├── loyalty/                         # Loyalty programs + org-loyalty users (seed:loyalty, seed:org-loyalty)
│   ├── programs.csv
│   ├── program-factors.csv
│   └── org-loyalty-users.csv
├── sales-rep/                       # Sales Rep fixture family (seed:sales-rep-family)
│   ├── sales-reps.csv
│   ├── admin-users.csv
│   ├── sales-rep-orders.csv
│   └── document-reps.csv
├── search-queries/                  # Search test data
│   ├── top-50-amazon.csv           # Common search terms
│   ├── top-100-aliexpress.csv      # Additional search terms
│   └── b2b-buyer-queries.csv       # B2B buyer search terms
├── security/                        # Security input data
│   └── xss-payloads.csv
├── bopis/                           # Buy Online Pickup In Store
│   ├── pickup-locations.csv        # Store locations
│   └── sprint26-08-pickup-locations-snapshot.json
├── localization/                    # Multi-language data
│   └── languages.csv               # Supported languages
├── files/                           # Small static file fixtures
│   └── test-fixture-1page.pdf
├── uploads/                         # Test file uploads
│   ├── *.png, *.jpg, *.webp        # Image files
│   ├── *.pdf, *.xlsx               # Document files
│   ├── *.mp4                       # Video files
│   ├── *.svg, *.avif               # Other formats (incl. msn-banner-*.svg, see §15)
│   ├── barcodes/                   # VCST-2945 scannable barcode PNGs (see §14b)
│   └── sales-rep-demo/             # Documents for the sales-rep demo profile (seed:sales-rep-demo)
├── graphql/                         # Curated xAPI GraphQL fixture library — see graphql/README.md
│   ├── index.json                  # Registry: path, category, role, requiredVars, gqlVars, usedBy
│   ├── queries/                    # Schema-validated query bodies (copy into [GQL-OP] cells)
│   └── mutations/                  # Schema-validated mutation bodies
├── models/                          # Test data models (/qa-test-data-model), one per domain
│   └── <domain>.data-model.json
├── postman/                         # Postman collection + vcst-qa environment
├── cms/                             # CMS PageBuilder test data
│   ├── pagebuilder-pages.md        # Test pages with block structures, access matrices, scheduling
│   ├── pages.csv
│   ├── page-content.json           # Content blocks for seed:cms-pages
│   ├── shared-components-content.json # Content for seed:pb-shared (VCST-4933)
│   └── uploads-5725/               # Asset Library upload files; images generated by
│                                   #   `npm run td:gen:cms-uploads` (PNGs are gitignored)
└── white-labeling/                  # White labeling test data (VCST-4637)
    ├── organizations.csv           # Org configs (different WL setups)
    ├── link-lists.csv              # Menu/footer link list items
    ├── users.csv                   # Test users per org
    ├── graphql-queries.md          # GraphQL queries for verification
    └── assets/                     # Per-org logo + favicon files
```

---

## Agent Testing Workflow

The B2B test data in `b2b/` is **seeded on the live platform** and can be consumed by agents during testing.

### How Agents Use Test Data

```
1. /qa-seed-data b2b          ← Generate test data via REST API (already done: 2026-03-10)
2. Agent reads CSVs or loader  ← Get entity IDs, credentials, test scenarios
3. Agent executes tests         ← Uses real platform IDs for API/UI testing
4. /qa-seed-data teardown      ← Clean up when done
```

### Resolving b2b entities (recommended — `@td()` aliases)

Look up orgs/contacts/users by their aliases in `aliases.json`, resolved via
`scripts/lib/test-data-resolver.ts`. Business keys (email, name, role) come from the
committed CSVs; platform GUIDs come from `aliases.{env}.json` (every env, vcst included —
written by the seeders). Never hardcode IDs or passwords.

```
@td(ORG_ACME.platform_id)      # AcmeCorp org GUID
@td(ACME_ADMIN.email)          # Org-admin login
@td(ACME_ADMIN.platform_id)    # Org-admin security-account id
@td(ACME_BUYER.platform_id)    # Buyer in AcmeCorp
```

Passwords resolve from `.env.local` via the CSV `{{B2B_USER_PASSWORD}}` token — never a literal.

### For LLM Agents (read CSVs directly)

Agents read `test-data/b2b/users.csv` to get:
- `platform_id` — committed blank; the live entity ID resolves through the row's `@td()` alias from `aliases.<env>.json`
- `user_name` / `email` — login credentials
- `password` — `{{B2B_USER_PASSWORD}}` token, resolved from `.env.local` at seed time (never a literal)
- `roles` — platform role name
- `status` — `Approved` (seeded) or empty (not yet created)
- `seeded` — `true` if entity exists on platform, `false` if template only
- `test_purpose` — what scenario this user enables

### Seeded vs Template Data

| Column: `seeded` | Meaning |
|-------------------|---------|
| `true` | Created by the seeder (`npm run seed:b2b`); its platform ID is in `aliases.<env>.json` once seeded on that env |
| `false` | Template only — needs `/qa-seed-data` to create on platform |

### Available Test Scenarios (from seeded data)

| Scenario | Users | Orgs |
|----------|-------|------|
| RBAC (admin/buyer/viewer) | John, Sarah, Mike | AcmeCorp |
| Multi-buyer approval | Sarah + Lisa | AcmeCorp |
| Multi-org switching | John vs Emily | AcmeCorp vs TechFlow |
| Parent-child org hierarchy | John → Robert | AcmeCorp → AcmeWest |
| Multi-language/currency | Hans (de-DE, EUR) | AcmeCorp |
| Cross-org order isolation | Sarah vs David | AcmeCorp vs TechFlow |
| Industrial product focus | Carlos + Angela | BuildRight |

### Postman Collection

**"VC B2B Test Data — Orgs, Contacts, Users"** in VirtoPlatform workspace — requests covering full CRUD + teardown. All templates include `status: Approved`.

---

## Test Data Categories

### 1. B2B (b2b/) — SEEDED
B2B organizations, contacts, and users with **live platform IDs**. Primary test data for agent-driven testing. See Agent Testing Workflow above.

### 2. Users (users/)
Personal user accounts for authentication and authorization testing. Additional credentials (USER_EMAIL, USER2_EMAIL, USER_VIRTO, ADMIN) resolve through the layered env loader — secrets live in `.env.local`, never in a committed file.
- `test-users.csv` — personal user templates (not seeded by default; `npm run seed:users` creates them)
- `agent-user-pool.csv` — **dedicated users for parallel agent testing** (1 per browser slot). Prevents session/cart/order conflicts when agents run simultaneously. See `seed-agent-users.md` for seeding instructions.
- `seed-agent-users.md` — REST API scripts to create agent pool users on the platform

### 3. Organizations (organizations/)
Legacy B2B company data for special character testing and search. For seeded orgs with platform IDs, use `b2b/` instead.

### 3. Products (products/)
Product catalog data including standard products, variant templates, and configurable products.
- `test-products.csv` — the standard-product fixtures + the `@td()` registry for them. The single source of truth for `scripts/seed-data/products/seed-standard-products.mjs`, which creates every `seeded=true` row. Business keys only — **no runtime GUIDs**. Notable columns:
  - `sale_price` — optional per-row sale (actual < list; blank = no sale).
  - `price_eur` — optional **second-currency** list price. A pricelist is single-currency platform-side, so a non-blank value makes the seeder create/assign a second `SEED-<date>-Standards-EUR` pricelist for that row. This is what keeps a fixture priced and addable after a storefront currency switch; a USD-only row collapses to `0.00` with a **disabled** qty stepper in EUR. `PROD_MULTI_CURRENCY` (PROD-106) is the reference dual-currency fixture.
  - `product_slug` / `storefront_url` — the **store-relative** storefront path the seeder actually puts the product on. Cases navigate `{{FRONT_URL}}@td(ALIAS.url)`; **never** hand-compose `/product/<sku>`, which renders a client-side 404 (HTTP 200 SPA soft-404). Both are *derived* (`standard-specs.mjs` `productSlug` / `storefrontPathForAdHoc`) and re-checked by `npm run td:validate:standard` — do not hand-edit them. Filled for the `Test Fixtures` family, where the category path makes the URL deterministic; blank elsewhere.
  - `seeded` — the seeder's create flag, not a provisioning status. A row's real provisioning state lives in its alias `_status` (e.g. `authored-…-NOT-YET-SEEDED` until someone runs `TEST_ENV=<env> npm run seed:products`).
- `standard.csv` — imported `STD-*` fixtures that `seed-standard-products.mjs` discovers by `code` and captures to the overlay, never creates; `npm run td:validate:standard` guards it together with `test-products.csv`.
- `configurable-products.csv` — QA environment configurable products with section types, slugs, and IDs (referenced through `CFG_*` aliases by the `072*` configurable-products suites, `050i`, `052` and others; seed `npm run seed:configurable`, guard `npm run td:validate:cfg`)
- `products-full.csv` — Full product definitions for seeding

### 4. Addresses (addresses/)
US shipping and billing addresses.

### 5. Payment (payment/)
Test payment cards for all processors (Skyflow, CyberSource, Authorize.Net, Datatrance).

### 6. Search Queries (search-queries/)
Search terms for product discovery testing.

### 7. BOPIS (bopis/)
Pickup locations for Buy Online Pickup In Store.

### 8. Localization (localization/)
Supported languages list for multi-language testing.

### 9. Uploads (uploads/)
Test files for file upload functionality (images, documents, videos) — flat, except `barcodes/` (§14b) and `sales-rep-demo/` (the demo profile's document library). The Page Builder Asset Library upload files live under `cms/uploads-5725/` instead and are generated by `npm run td:gen:cms-uploads`.

### 10. White Labeling (white-labeling/)
Organization-specific branding test data with GraphQL verification queries.

### 11. CMS / PageBuilder (cms/)
Test page definitions for PageBuilder (Builder.io integration) with block structures, access control matrices, scheduling configs, and language verification. Covers the designer block types across homepage, B2B gated content, multi-language policy, scheduled promo, and org-restricted support page scenarios. References users from `b2b/users.csv` for access control testing. Seeded pages: `npm run seed:cms-pages` (spec `scripts/seed-data/cms/pagebuilder-pages-specs.mjs`, content `page-content.json`; guard `npm run td:validate:cms-pages`, aliases `PB_HOMEPAGE`, `PB_WHOLESALE_GUIDE`, …). Shared components (VCST-4933): `npm run seed:pb-shared` (spec `shared-components-specs.mjs`, content `shared-components-content.json`; guard `npm run td:validate:pb-shared`, aliases `PB_SC_*`).

### 12. Promotions (promotions/)
Marketing promotions and coupon codes for VCST-4590 testing. Covers 4 reward types (% off, $ off, free shipping, gift item), 3 condition types (category, cart threshold, shipping method), exclusivity modes, usage limits, coupon-level expiry, and edge case scenarios. Seed: `npm run seed:promotions` (from `promotions.csv` + `coupons.csv`); guard: `npm run td:validate:marketing`. `promotions/setup-guide.md` keeps the manual REST API scripts.


### 13. Wishlists (wishlists/)
`two-store-wishlists.csv` — ONE customer holding TWO wishlists in TWO DIFFERENT stores, each with a DIFFERENT product (VCST-5705). Store A is `{{STORE_ID}}`, store B is `{{STORE_ID_SECONDARY}}`; **both store ids are per-env and live in `aliases.<env>.json`, never in the CSV**, alongside the contact/user/wishlist GUIDs. The store-B product is created physically in store B's own catalog AND linked into store A's virtual catalog, because CAT-079 looks for its card on store A's `/catalog` page — that co-visibility is what lets the isolation assertion fail. Seed: `npm run seed:wishlists`; guard: `npm run td:validate:wishlists`. Alias: `WISH_TWO_STORE_CUSTOMER`.

### 14. Variation stock (inventory/variation-stock.csv)
A master product plus a genuine **variation** child (`mainProductId`), with **divergent** non-zero stock at the store's **main** fulfillment center (VCST-5546 / INV-047). Equal quantities would make "the variation row shows its own inventory, not the master's aggregate" unfalsifiable, so the guard requires them to differ. Seed: `npm run seed:variation-stock`; guard: `npm run td:validate:variation-stock`. Aliases: `INV_VARIATION_STOCKED`, `INV_VARIATION_MASTER`. This seeder also writes `FC_EAST`'s runtime GUID to the overlay — before it, `@td(FC_EAST.id)` resolved to the bare CSV business key `FFC-001`, which is not a platform id on any env.

### 14b. Variant picker (products/variant-picker.json)
A master carrying `VirtoFrontend_UI_Layout=B2C` (exact case: the theme compares with `===`, anything else renders the B2B variations table) plus 4 stocked, distinctly priced variations over two VARIATION properties (Color × Size), so the PDP renders `VcVariantPicker` (A11Y-VCP-001). The matrix is deliberately NOT full — after picking one Color some Sizes are unavailable — so the disabled state is reachable; option labels are unique across groups. Seed: `npm run seed:variant-picker`; guard: `npm run td:validate:variant-picker`. Alias: `VARIANT_PICKER_MASTER` (json-backed; runtime id in the overlay).

### 14c. Locale↔slug collision category (catalogs/locale-slug-categories.csv)
A TOP-LEVEL storefront category whose slug starts with a store locale's 2-letter code (`de`), with the SAME slug in every store language, so a language switch may change only the locale prefix and any change in the slug part is the slug-eating defect (L10N-ROUTE-001/002, VCST-5144). Seed: `npm run seed:locale-slug`; guard: `npm run td:validate:locale-slug`. Alias: `L10N_COLLISION_CATEGORY`.

### 14a. Compare (compare/compare-products.csv)
Products spread across several compare tabs for the `/compare` v2 redesign (VCST-5735). The page groups the list by `getProductCategoryKey` — the itemIds of the FIRST TWO `Category` breadcrumbs joined by `/`, labelled by the LAST of those two — so a fixture set living in one category proves nothing about tabs. Seeded: **Group A** (six products against a per-category limit of **five**, so the cap is observable), **Group B** (`PROD_MOQ` / `PROD_PACK`, whose minQuantity / packSize / maxQuantity / stock all DIVERGE, because the suspected render loop only triggers when two products in ONE tab disagree), **Group C**, a **parent/child pair** whose keys differ (`X` vs `X/Y`) while both tabs render the SAME label, and one product with **no category at all** (key `""` → the `uncategorized` tab).

Two independent **formatted-string collisions** carry the fixture that matters most: `differs` is computed over FORMATTED strings, so a discriminating row needs two RAW values that differ while their rendered strings do not — a Number property at `1234.5678` vs `1234.5679` (both format to `1234.568`) and stock `12` vs `340` (both render the same in-stock label). Properties are **inline**, not catalog-defined, so nothing leaks onto the other ~100 products of the shared seed catalog; the "auto-hidden row" case (every product lacks a value) already exists for free as the inherited `AGENT_TEST_VP9279_1786951191351`.

Source of truth: `scripts/seed-data/compare/compare-specs.mjs` (the CSV mirrors only its derivable business columns; `platform_id` is committed BLANK). Seed: `npm run seed:compare`; guard: `npm run td:validate:compare`. Aliases: `PROD_CMP_A` / `PROD_CMP_B` / `PROD_CMP_C`, `PROD_MOQ`, `PROD_PACK`, `PROD_PROP_PRICE`, `PROD_LONGNAME`, `PROD_CMP_FILL_1` / `_2`, `PROD_CMP_PARENT`, `PROD_CMP_CHILD`, `PROD_CMP_NOCAT`, `PROD_CMP_VARIATIONS`, and `PROD_VAR_ONE_ENTRY` (CMP-060, Group D: an in-stock master with exactly ONE out-of-stock variation, so the catalog card's variations button counts 1 with Show in stock on and 2 with it off — suite 001 CAT-082; not a compare case, it reuses this seeder's variation machinery) — plus `CFG_DUPLABEL` (CFG-033), a configurable with two sections sharing one display label, which lives in the configurable domain.

**Categories are indexed explicitly.** xAPI resolves a category only from the Category index (KB-646B735D), and with event-based indexation off a freshly created category never gets there — every compare tab then reads "Unknown category". The seeder indexes every category it resolves (`documentType: 'Category'`) and proves each one through xAPI `category(id)`; teardown replays a change-feed window so the deleted categories' documents leave the index too.

**Two live platform behaviours are RECORDED here rather than designed around** — both measured on vcst-qa 2026-09-03, both silent:

1. xAPI rounds `minQuantity` UP onto the pack grid. `PROD_PACK` stores 10 with packSize 4 and RENDERS **12**, so a MOQ that is not a multiple of its pack size is not observable on the storefront however it is stored. A case must assert 12, never 10; the guard asserts the divergence survives the rounding, so two stored minimums that round to the same multiple fail loudly instead of quietly agreeing.
2. A product **created** carrying a property literally named `Price` never enters the search index at all — a controlled four-way probe (four fresh products, one reindex, polled to 80 s) gave `none=1  Price=0  SKU=1  Availability=1`. The product exists in the catalog and is simply absent from xAPI, so the storefront cannot see it. `PROD_PROP_PRICE` is therefore seeded in **two phases**: created bare, indexed, then given its properties (adding the same property to an already-indexed document does survive). The seeder probes xAPI for the document and reports a timeout as a FAILED fixture, never as a pause. **Measured cause and caveat (REG-2026-11-03-2035):** the catalog document builder indexes a property under its lowercased name, so `Price` lands in the Product index's `price` field, which is mapped `double`; Elasticsearch rejects the whole document ("failed to parse field [price] of type [double]", visible only in the build notification). Adding the property later does NOT survive a re-index either: the document xAPI serves is the BARE phase-1 version, kept because a build with `deleteExistingIndex:false` leaves a rejected document's previous version in place. Every Product build therefore reports this document as an error, and the fixture is searchable only as long as that stale document survives: a build into a fresh index (Delete and build, KB-DBF2D084) is expected to drop it — not yet observed — after which the compare cases that open it through search (CMP-004, CMP-007, CMP-024, CMP-032) cannot find it. **Resolved 2026-11-20:** the rejection is the TYPE of the value, not the name (KB-52EAADEE control) — `Price` is now seeded as a **Number** (98765.43, far from the 39.99 list price), which indexes cleanly and leaves price sort/filter on the pricelist (KB-BF12E9E2); the guard fails a non-numeric `Price` property, and the seeder proves all three property names reach xAPI.

Because that product is invisible to the search index, the seeder resolves it by its **overlay id** when the code lookup misses — otherwise a re-seed would create a duplicate and teardown would walk past it while still reporting zero residue. For the same class of reason the seeder resolves its own CATEGORIES by a DB-backed browse instead of `ensureCategoryPath`, whose keyword lookup lags a write: three `Compare Fixtures` roots accumulated across three runs before that was fixed, and one fixture landed in a different `Group A` than its five tab-mates.
### 14a2. Range facet (search/range-facet-products.csv)
The numeric range-facet fixture for SRCHA-047 (suite 061): a category-level **Number** property `AgentTest_Length_mm` on the AGENT-TEST `Range Facet Fixtures` category (offered by the store's Facets list), three products with values 9 / 45 / 120 (min != max, and mixed digit counts so a text-typed index field would order them wrongly) and one control without a value. The case cites `@td(RANGE_FACET_N.property|categoryUrl|min|max|subFrom|subTo|subSkus)` and `@td(PROD_RANGE_LOW|MID|HIGH|NONE.*)`; the sub-range 30..60 holds exactly `PROD_RANGE_MID`. The property name is namespaced on purpose: one Product index serves every catalog and a field's type is fixed by whichever document maps it first, which is how a seeded ShortText `Size` collided with an integer `size` (that fixture is now `AgentTestSize`). The store facet itself is not configured by the seeder. Source of truth: `scripts/seed-data/search/range-facet-specs.mjs`; seed `npm run seed:range-facet` (proves the field numeric through xAPI and exits 1 otherwise), teardown `seed:range-facet:teardown`, guard `npm run td:validate:range-facet`.

### 14b. Barcode scanner search (no CSV — `scripts/seed-data/catalog/barcode-specs.mjs`)
Fixtures for the store-level barcode search configuration (VCST-2945): a dedicated store `AGENT-TEST-BARCODE` on the store's own catalog (API/xAPI cases write ITS barcode settings — never `{{STORE_ID}}`'s), two Product-type ShortText properties (`AGENT_TEST_BARCODE_UPC`, `AGENT_TEST_BARCODE_STALE`) and the products `PRODUCTS` declares in `Test Fixtures`, each designed so exact and full-text matching give DIFFERENT observations: a unique GTIN, a GTIN also written as a word in a decoy's name, a GTIN shared by three products, a code-only scan value for the OR case, a property value, an MPN on an out-of-stock variation, a mixed-case code with a non-matching prefix, a QR-like value with `"` and `:`, a per-seed product whose GTIN a test changes, and a dedicated per-seed product holding the only value of `AGENT_TEST_BARCODE_STALE` (a case may delete that property and watch the scan go 1 → 0 without touching `BARCODE_PROP`). `BARCODE_CASE.valueFlipped` is derived (`flipCase`), never typed. GTINs use the GS1 restricted range `2…`. Every seed resets `AGENT-TEST-BARCODE` to `scannerEnabled=true, fields=[]`. Event-based indexation is off on vcst-qa, so a deleted product keeps its index document: teardown purges the documents of what it deletes (a windowed change-feed index request, since a `documentIds` request only builds documents), a seed sweeps ghosts left by earlier runs, and a case that changes a fixture must request the indexation for its own change.

Barcode PNGs live in `uploads/barcodes/` (EAN-13 / Code 128 / QR, decode-verified with zxing-wasm before commit; each carries a `barcode-value` tEXt stamp the guard compares to the spec). Seed: `npm run seed:barcode` (+ `npm run seed:rbac -- --only BROWSEFILTERS_READ_ONLY,BROWSEFILTERS_NONE` for the two back-office accounts); guard: `npm run td:validate:barcode`. Aliases: `BARCODE_STORE`, `BARCODE_GTIN_UNIQUE`, `BARCODE_FULLTEXT_DISCRIM`, `BARCODE_GTIN_SHARED`, `BARCODE_CODE_OR`, `BARCODE_PROP`, `BARCODE_VARIATION_MPN`, `BARCODE_CASE`, `BARCODE_SPECIAL`, `BARCODE_REINDEX`, `BARCODE_STALE_FIELD`, `BROWSEFILTERS_READ_ONLY`, `BROWSEFILTERS_NONE`.

### 14c. Category images (catalogs/category-images.csv)
Real artwork for the store catalog's categories. Each row maps a file in `uploads/categories images/` to a category **name**. The seeder resolves names inside `{{STORE_ID}}`'s catalog at run time (linked physical categories included, every same-name copy), so no id is committed and an env without a category just reports it unmatched. The image becomes `images[0]` (the storefront `imgSrc`). Generated `AGENT-TEST-IMG-*` placeholders are dropped and hand-set images are kept behind it. Files live in the `catalog/agent-test-category-images` asset folder, and that folder is the teardown marker. Seed: `npm run seed:category-images` (`--dry-run`, `--only <file|name>`, `--reupload`); teardown: `npm run seed:category-images:teardown`; guard: `npm run td:validate:category-images`. Also runs in `seed:bootstrap` as optional step `category-images` (priority 85, after store). Its teardown runs just before the catalog sweep. On a fresh DB only the `AGENT-TEST-SEED` names exist, and the rest are reported unmatched. No aliases.

**Scoped restore for a case that deletes the stale property mid-run:** `TEST_ENV=<env> npm run seed:barcode -- --only stale-field` (about 2–10 s). It touches ONLY these:
- `AGENT_TEST_BARCODE_STALE`, re-used, or re-created if it was deleted.
- `@td(BARCODE_STALE_FIELD.value)` on its dedicated product `@td(BARCODE_STALE_FIELD.sku)`.
- That one product's index document: a documentIds reindex, polled until `<name>:"<value>"` on `AGENT-TEST-BARCODE` answers 1, and re-requested once if the job lock swallowed the first request.
- `BARCODE_STALE_FIELD.id` and `.propertyId` in `aliases.<env>.json`. The property id CHANGES on re-create, so re-read it afterwards.

It never touches either store's barcode settings, any other product, prices or stock. Both stores are fingerprinted before and after, and any difference fails the run. It refuses with "run the full seed" when the product or the store itself is missing. Use it instead of the full `seed:barcode` between two sub-flows of one case: the full seed resets `AGENT-TEST-BARCODE`'s settings, reconciles and reindexes every fixture, and runs the multi-minute proof.

### 14d. Brands (catalogs/brands.csv)
The storefront Brands catalog (`/brands`, brand pages, the "Top brands" logo row): the brands of the vc-sample-data B2B store (VCST-3286), with a logo and banner each in `uploads/brands/`. Brands go into the catalog the store's `BrandCatalogId` names; only when there is none is `AGENT-TEST-SEED-Brands` created, and only that owned catalog gets store settings, the `Featured` property and the `pinned-links` entry written. On an env-owned catalog the seeder adds its brand categories and asset files and nothing else, and logs what `/brands` would still need. A brand the catalog already carries is left alone. Seeded brands are recognised by the code prefix `AGENT-TEST-SEED-BRAND-` or an image in the `catalog/agent-test-brands` asset folder; teardown deletes those, purges their search-index documents, and undoes the owned catalog's writes. Seed: `npm run seed:brands` (`--dry-run`, `--only <brand_code>`, `--reupload`); teardown: `npm run seed:brands:teardown` (all brands; `--only` is refused); guard: `npm run td:validate:brands`. Also runs in `seed:bootstrap` as optional step `brands` (priority 86, after category-images). Products match a brand by NAME, so no id is committed. No aliases.

### 14e. Variant picker (products/variant-picker.json)
A master carrying `VirtoFrontend_UI_Layout=B2C` (exact case: the theme compares with `===`, anything else renders the B2B variations table) plus 4 stocked, distinctly priced variations over two VARIATION properties (Color × Size), so the PDP renders `VcVariantPicker` (A11Y-VCP-001). The matrix is deliberately NOT full — after picking one Color some Sizes are unavailable — so the disabled state is reachable; option labels are unique across groups. Seed: `npm run seed:variant-picker`; guard: `npm run td:validate:variant-picker`. Alias: `VARIANT_PICKER_MASTER` (json-backed; runtime id in the overlay).

### 14e2. Size run (products/size-run.json)
Sibling of the variant picker (same B2C-template mechanics, reused by import from `variant-picker-specs.mjs`) with ONE VARIATION property, Size = exactly XS, S, M, L, XL, so picking a size alone resolves a variation and enables add-to-cart (B2C-VAR-001, suite 009). Five stocked variations with strictly distinct SKUs and prices, master price distinct from all — a wrong variation for the selected size shows a different SKU and price. Limit: it cannot show an unavailable combination (that is the variant picker's job). Seed: `npm run seed:size-run`; guard: `npm run td:validate:size-run`. Alias: `SIZE_RUN_MASTER` (json-backed; runtime `id` + `selectedVariationId` in the overlay).

### 14f. Locale↔slug collision category (catalogs/locale-slug-categories.csv)
A TOP-LEVEL storefront category whose slug starts with a store locale's 2-letter code (`de`), with the SAME slug in every store language, so a language switch may change only the locale prefix and any change in the slug part is the slug-eating defect (L10N-ROUTE-001/002, VCST-5144). Seed: `npm run seed:locale-slug`; guard: `npm run td:validate:locale-slug`. Alias: `L10N_COLLISION_CATEGORY`.

### 14f2. Scope-chip category pair (catalogs/scope-chip-categories.csv)
A TOP-LEVEL storefront category with exactly one child, both with two-character names, so the search-bar scope chip settles at its 5rem minimum width on both pages, and the parent is strictly the shortest-named top-level category with a child, so SRCH-025's shortest-first walk reaches it first (suite 004, VCST-5817). The names diverge and neither contains the other. Display names are clean (no AGENT-TEST prefix fits); the teardown handle is the `AGENT-TEST-SEED-` code. No products — not for scoped-search hits. Seed: `npm run seed:scope-chip`; teardown: `npm run seed:scope-chip:teardown`; guard: `npm run td:validate:scope-chip`. Aliases: `SCOPE_CHIP_PARENT`, `SCOPE_CHIP_CHILD`.

### 15. Loyalty missions (no CSV — `scripts/seed-data/loyalty/missions-specs.mjs`)
The VCST-5319 mission fixtures have **no committed data file**: the side-effect-free spec module IS the
source of truth, and everything runtime (mission GUIDs, the resolved currency/locale codes, the banner
asset URLs) lives in `aliases.<env>.json`. The `MSN_*` mission aliases plus `MSN_STORE_SETTINGS`
(the `Loyalty.Missions.Enable` gate), the two live-discovered `MSN_PERSKU_PRODUCT_*` targets and
`MSN_PROGRESS_ORDER`. Three things
worth knowing before editing them: **`MSN_EXPIRED` is the one fixture deliberately OUTSIDE its date
window** (window intent `expired`, offsets `-365`/`-30`) — it is the only fixture that can show
`OnlyActive` is never applied, so the seeder reuses a closed window instead of treating it as drift;
and **every mission carries a banner**, chosen by goal type from `test-data/uploads/msn-banner-*.svg`
and uploaded to platform asset storage under a FIXED file name (the URL is part of the drift signature,
so a churning one would recreate every mission on every seed); and **three fixtures declare a
storefront PROGRESS state** (VCST-5346) — `MSN_ENDING_SOON` (danger date badge, window intent
`endingSoon`), `MSN_PROGRESS_PARTIAL` (75%, one SKU row met and one not) and `MSN_PROGRESS_COMPLETED`
(100% PerSku, which is what makes the read-only SKU modal reachable). Progress has **no write API** on
this build, so the seeder provisions all three with ONE order (`MSN_PROGRESS_ORDER`, `AGENT-TEST-MSN-ORDER`)
placed for the `USER` role's **security-account** id — not its contact id, which would write a row the
storefront can never see, silently. A progress row cannot be reset or deleted, and one order contributes
to one mission exactly once, so when the live state does not match the declaration the seeder recreates
the WHOLE mission set and places a fresh order; when it does match it changes nothing. Teardown removes
the order but **cannot remove the progress rows it produced** (search+get API only) — they are left
orphaned and unreachable, which is reported rather than swallowed. Seed:
`npm run seed:loyalty-missions`; guard: `npm run td:validate:missions`; artwork edited →
`npm run seed:loyalty-missions -- --reupload-banners`.

### 16. Other seeded fixture families
Each has a side-effect-free spec module under `scripts/seed-data/` as its source of truth; runtime GUIDs go to `aliases.<env>.json`. Add `:teardown` to a seed script to remove what it created. `npm run` lists every `seed:*` / `td:validate:*` script.

| Family | Spec module | Seed | Guard |
|---|---|---|---|
| Sales Rep (lists, docs, stats/row cap, i18n plurals, orders, rep-only org, demo profile) | `sales-rep/*-specs.mjs` | `seed:sales-rep-family` (one entrypoint, fixtures or demo profile) or the individual `seed:sales-rep*` / `seed:rep-only-org` | `td:validate:sales-rep`, `-docs`, `-stats`, `-demo`, `td:validate:sr-orders` |
| Sales Rep tasks (VCST-5732), aliases `SR_TASK_*` | `sales-rep/sales-rep-tasks-specs.mjs` | `seed:sales-rep-tasks` | `td:validate:sales-rep-tasks` |
| Edge-case blockers for suites 006 / 011 / 014 — multi-org boundary personas (`ORG_EXACTLY_11`, `ORG_EXACTLY_10`), a 22-address org (`ORG_ADDR22`, `ORG_ADDR22_ADMIN`), an order with a discontinued item (`DISCONTINUED_ITEM_ORDER`), a personal non-org customer (`PERSONAL_NON_ORG_USER`) | `edge-cases/edge-cases-specs.mjs` | `seed:edge-cases` | `td:validate:edge-cases` |
| OTP email sign-in (VCST-5748) + `auth/otp-inputs.json` | `auth/otp-signin-specs.mjs` | `seed:otp-signin` (`:rearm`, `:verify-only`) | `td:validate:otp-signin` |
| Push messages / push audience (audience: VCST-5944) | `push/push-specs.mjs`, `push-messages/push-audience-specs.mjs` | `seed:push`, `seed:push-audience` (each has `:verify`) | `td:validate:push`, `td:validate:push-audience` |
| Org-level loyalty (VCST-5024) + multi-org balance + `loyalty/org-loyalty-users.csv` | `loyalty/org-loyalty-specs.mjs`, `loyalty/multiorg-balance-specs.mjs` | `seed:org-loyalty`, `seed:multiorg-loyalty-balance` | `td:validate:org-loyalty`, `td:validate:multiorg-balance` |
| Loyalty missions end-to-end | `loyalty/missions-e2e-specs.mjs` | `seed:missions-e2e` | `td:validate:missions-e2e` |
| Org contract pricing | `pricing/org-contract-specs.mjs` | `seed:org-contract` (`:verify`) | `td:validate:org-contract` |
| Back-office RBAC accounts | `platform/backoffice-rbac-specs.mjs` | `seed:rbac` | `td:validate:rbac` |
| Catalog edge fixtures | `catalog/catalog-edge-specs.mjs` | `seed:catalog-edge` | `td:validate:catalog-edge` |
| Review variants | `products/review-variants-specs.mjs` | `seed:review-variants` | `td:validate:review-variants` |
| B2B membership lock / role whitelist | `b2b/membership-lock-specs.mjs`, `b2b/membership-roles-whitelist-specs.mjs` | `seed:membership-lock`, `seed:membership-roles` (each has `:verify`) | `td:validate:membership-lock` |

---

## Usage Guidelines

### Environment Variables (layered `.env.*`)
Many test data references use environment variables, loaded `.env.defaults` → `.env.${TEST_ENV}` → `.env.local` (`npm run env:check` validates them). See `config.js` for available vars:
- USER_EMAIL, USER_PASSWORD (personal user)
- USER2_EMAIL, USER2_PASSWORD (second personal user)
- USER_VIRTO, USER_VIRTO_PASSWORD (organization user)
- ADMIN, ADMIN_PASSWORD (admin user)
- Payment card details (SKYFLOW_*, DATATRANCE_*)

### CSV Format
All CSV files use consistent headers with descriptive column names.

### Test Data Isolation
Each test should:
1. Use unique test data or create new data
2. Clean up after execution (delete created data)
3. Not depend on data from other tests

---

## Regression Suite Mapping

| Regression Suite | Primary Test Data |
|------------------|-------------------|
| 042 Smoke Tests | users/, products/, payment/ |
| 031 / 032 / 033 Auth | users/, organizations/ |
| 001–005 Catalog & Search | products/, search-queries/ |
| 028–030 Cart · 011–013 Checkout · 014 Orders | products/, addresses/, payment/ |
| 036 / 037 / 038 BOPIS | bopis/, products/, addresses/ |
| 039 / 040a–c / 041 Payment | payment/, products/ |
| 046 Localization | localization/, products/ |
| 067 / 070 / 071 Whitelabeling | white-labeling/ |
| 072* Configurable Products | products/configurable-products.csv, promotions/coupons.csv, uploads/, b2b/users.csv |
| 059 / 060 / 060b Page Builder | cms/, b2b/users.csv |
| 023 / 025 / 077 Promotions & Coupons | promotions/ |

---

## Security Notes

- **NEVER commit real payment cards** — Use only test processor cards
- **NEVER commit real user credentials** — Use environment variables
- **NEVER commit API keys** — Use `.env.local` (gitignored)

All payment cards in `payment/test-cards.csv` are test mode cards from payment processors, non-functional in production.

---

## Test Fixture Gaps Blocking Regression — Seed These

**Status (updated 2026-07-25):** the four product fixtures below are **live** — `seed-standard-products.mjs` creates them from the `seeded=true` rows and they were re-confirmed on the QA env on 2026-07-25 (each resolves by `code` with the expected stock / MOQ / tier shape). The stale "not provisioned" claim, and the matching `"Template only — NOT seeded"` manual recipe in the CSV `notes`, have been removed; `npm run td:validate:standard` check [11] now fails any `seeded=true` row that reintroduces one. Env vars stay declared in `config.js` as optional (empty default) so an **unseeded** env still gives agents a clear "not provisioned" fail-fast signal — see the `.env.*` ↔ CSV SKU reconciliation in `.claude/knowledge/execution/test-data-authoring.md` (checked by `npm run td:validate:standard`).

| Fixture | Template row | Alias | Env var | Provisioned |
|---------|-------------|-------|---------|-------------|
| VALID_COUPON_CODE | `promotions/coupons.csv` COU-026 | `COUPON_VALID` | `VALID_COUPON_CODE` | ☐ |
| OOS_SKU | `products/test-products.csv` PROD-101 + stock STK-063..065 | `PROD_OOS` | `OOS_SKU` | ✓ (live; navigate via `@td(PROD_OOS.url)`) |
| LOW_STOCK_SKU | `products/test-products.csv` PROD-102 + stock STK-066 | `PROD_LOW_STOCK` | `LOW_STOCK_SKU` | ✓ (live; navigate via `@td(PROD_LOW_STOCK.url)`) |
| PACK_SIZE_SKU | `products/test-products.csv` PROD-103 + stock STK-067 | `PROD_PACK_SIZE` | `PACK_SIZE_SKU` | ✓ (live, MOQ/pack 6) |
| TIER_PRICED_SKU | `products/test-products.csv` PROD-104 + stock STK-068 + prices PR-TIER-001..003 | `PROD_TIER_PRICED` | `TIER_PRICED_SKU` | ✓ (live, 3 qty breaks) |
| **multi-currency (EUR) product** | `products/test-products.csv` **PROD-106** (`price_eur` 22.49) | `PROD_MULTI_CURRENCY` | — (use `@td()`) | ☐ **authored 2026-07-25, needs `npm run seed:products`** |
| **sub-$5 product** | `products/test-products.csv` **PROD-107** ($3.49) | `PROD_SUB_FIVE` | — (use `@td()`) | ☐ **authored 2026-07-25, needs `npm run seed:products`** |
| CONFIGURABLE_SKU | reuses `products/configurable-products.csv` CFG-001 | `PROD_CONFIGURABLE` | `CONFIGURABLE_SKU` | ✓ (existing fixture, needs env var binding) |
| MULTI_ORG_USER | `b2b/users.csv` USR-014 | `USER_MULTI_ORG` | `MULTI_ORG_USER_EMAIL` / `MULTI_ORG_USER_PASSWORD` | ☐ |
| EUR_USER | reuses `b2b/users.csv` USR-011 (Hans Mueller) | `USER_EUR` | `EUR_USER_EMAIL` / `EUR_USER_PASSWORD` | ✓ (existing user, needs env var binding) |

**Admin-config-only (no test-data row — requires store/org flips):**
- `MinOrderTotal=50` — Admin > Stores > [Store] > General (DESTRUCTIVE — isolated runs only)
- Net-30 / On Account payment terms — Admin > Customers > Organizations > [Org]
- Order approval workflow w/ buyer limit — Admin > Customers > Organizations > [Org]
- 2+ saved addresses for `USER_EMAIL` — Storefront action (a seeded alternative designed for CHK-059/060 exists: `ORG_ADDR22` / `ORG_ADDR22_ADMIN` via `npm run seed:edge-cases`, §16 — not yet referenced by suite 011)
- Saved tokenized card for `USER_EMAIL` — Storefront action

All fixtures should be stable, non-destructive, and reusable across runs. The following table documents the admin paths to provision each one.

| Env Var | Fixture Spec | Suites Affected | Admin Path to Provision |
|---------|-------------|-----------------|------------------------|
| `LOW_STOCK_SKU` | Product with in-stock quantity ≤ 10 (e.g. 5 units). Must be in virtual B2B catalog. Does NOT go OOS — just near-limit. | 028, 029 | Admin > Catalog > Products > [Product] > Inventory > set fulfillment center stock to ≤ 10 |
| `OOS_SKU` | Product with inventory permanently = 0. Never restocked. Distinct from LOW_STOCK_SKU. Used as stable out-of-stock fixture. | 029 | Admin > Catalog > Products > create dedicated OOS product; Admin > Inventory > set stock = 0 for all fulfillment centers |
| `PACK_SIZE_SKU` | Product with minimum order quantity (MOQ) = 6 (pack size). Adding qty < 6 should show pack-size validation. | 028 | Admin > Catalog > Products > [Product] > Properties > set MinQuantity / PackSize = 6 |
| `TIER_PRICED_SKU` | Product with quantity-break tier pricing: e.g. 1–9 units = standard price, 10–19 = 10% off, 20+ = 20% off. | 029 | Admin > Pricing > Price Lists > [Price List] > add tier prices for SKU |
| `MULTI_ORG_USER_EMAIL` + `MULTI_ORG_USER_PASSWORD` | User who is a simultaneous member of TWO separate B2B organizations. Triggers org-selector UI in cart/checkout. | 028 | Admin > Customers > Contacts > [Contact] > add to second Organization |
| `EUR_USER_EMAIL` + `EUR_USER_PASSWORD` | User account with EUR as default currency (not USD). Cart should display prices in EUR. | 030 | Admin > Customers > Members > [User] > set default currency = EUR; OR create new user with EUR preference |
| `VALID_COUPON_CODE` | Active coupon code applicable to all users (guest + registered + B2B). No expiry during regression window. Single-use limit ≥ 100 (or unlimited). | 029, 030, 011 (CHK-018), 013 (CHK-037) | Admin > Marketing > Promotions > create promotion with coupon code; set applicability = all users; set usage limit ≥ 100 |
| `CONFIGURABLE_SKU` | Configurable product with at least one variant selector (e.g. Color or Size). Must appear in B2B virtual catalog. | 030 | Admin > Catalog > Products > create configurable product with variation properties; link to B2B virtual catalog |
| `2+ saved addresses for {{USER_EMAIL}}` | The USER_EMAIL account must have at least 2 saved shipping addresses in different shipping zones for CHK-059; at least 6 for CHK-060 pagination test. | 011 (CHK-059, CHK-060) | Storefront > {{USER_EMAIL}} account > Addresses > add 2–6 distinct US addresses |
| `Saved tokenized credit card for {{USER_EMAIL}}` | USER_EMAIL must have at least one saved/tokenized credit card on file (CyberSource or other processor). | 011 (CHK-056, CHK-057) | Storefront > {{USER_EMAIL}} > Payment methods > save a card during a prior checkout |
| `MinOrderTotal store setting` | Store must have MinOrderTotal configured (e.g. $50) so orders below threshold are blocked. | 011 (CHK-054, CHK-055, CHK-084, CHK-085) | Admin > Stores > [Store] > General > Minimum order total = 50; restore to 0 after tests |
| `Net-30 payment method for {{ORG_USER_EMAIL}} org` | B2B organization for ORG_USER_EMAIL must have Net 30 / On Account payment terms configured. Also requires store-level On Account payment method enabled. | 013 (CHK-032) | Admin > Customers > Organizations > [Org] > Payment terms = Net 30; Admin > Stores > Payment methods > enable On Account |
| `Approval workflow for {{ORG_USER_EMAIL}} org` | B2B org must have order approval workflow enabled with a buyer purchase limit (e.g. ≤ $100 auto-approved, above = Pending Approval). | 013 (CHK-033, CHK-034) | Admin > Customers > Organizations > [Org] > Order approval > enable; set buyer limit threshold |

---

## Orders Suite Seed Requirements (2026-04-22 review)

**Scope:** Suite 014 (orders-frontend) and Suite 015 (quotes)
**Root cause of blocks:** Emily's agent-pool account had only New + Payment-required orders at time of REG-2026-04-20-1000 run. Most suite-014 cases were BLOCKED due to missing order states.

### Status vocabulary note

Admin status strings and storefront display labels are NOT 1:1. Test case assertions check the storefront label (from `statusDisplayValue` in xAPI GraphQL). Seeding scripts operate against the admin API (internal `status` value). Where the exact admin status string is uncertain it is flagged as DEFERRED below — confirm with product owner before provisioning.

### Order State Fixtures (suite 014)

> **VCST-5482 — now SEEDED:** `COMPLETED_ORDER`, `SHIPPED_ORDER`, `PROCESSING_ORDER` are provided by
> `npm run seed:orders` (`scripts/seed-data/orders/seed-order-states.mjs`) as `@td()` JSON-fixture
> aliases — line items point at real catalog products (live-discovered). The remaining feature-gated /
> status-string-uncertain states below (invoice, returns/RMA, OOS, discontinued, partially-shipped,
> BOPIS-pickup) stay **DEFERRED** pending product-owner confirmation. Status strings live in
> `scripts/seed-data/orders/orders-specs.mjs` (confirm live on first run).

> **VCST-5628 — the RETURNS half is no longer deferred.** `npm run seed:returns`
> (`scripts/seed-data/orders/seed-return-orders.mjs`) provisions the orders that isolate each input of
> the returnable-quantity computation: `RETURNS_ORDER_A_HAPPY`, `..._A2_PARTIAL_DELIVERY`,
> `..._B_OUTSIDE_WINDOW`, `..._C_NOT_DELIVERED`, `..._D_STATUS_NOT_ALLOWED`, `..._E_SPLIT_DELIVERY`,
> `..._F_CANCELLED_LINE`, `..._G_TWO_ELIGIBLE_LINES`, plus `RETURNS_LINE_X` for the shared products under
> test. Acceptance probe: `npm run returns:check`. Teardown: `npm run seed:returns:teardown` (add
> `--only <KEY>` to seed or tear down ONE fixture without disturbing the others).
>
> **G is the only order with TWO lines eligible at the same time** — different products, ordered/delivered
> 5 and 3, both delivered today in one shipment. F is the other two-line order, but its second line is
> CANCELLED, so it reports 1 of 2 lines eligible; that is why a bulk-apply-a-reason-across-lines case and
> an "attachment required PER LINE, not per return" case have no other fixture to run on. Its two lines
> are addressed as `@td(RETURNS_ORDER_G_TWO_ELIGIBLE_LINES.lineAItemId)` / `.lineBItemId` (with
> `.lineASku`/`.lineBSku` and the ordered/delivered quantities beside them). The products and the
> quantities DIFFER deliberately: make them equal and a per-line rule becomes indistinguishable from a
> per-return one, so `td:validate:orders` FAILS if they ever collapse.
>
> **`RETURNS_ORDER_ADMIN_073` (key `ADM073`) belongs to suite 073 alone** — the legacy Admin SPA
> "Add new return" > "Customer orders" picker. Every 073 case picks it by typing
> `@td(RETURNS_ORDER_ADMIN_073.number)` into the picker search; before it, 073 took "the first order in
> the list" and made returns against real orders of human testers. Completed, fully delivered today, two
> lines ordered 20 and 25. `td:validate:orders` §[4b] derives the depth floor from the suite (one unit per
> 073 row that references the alias) and FAILS if either line is shallower. Unlike A..G it is
> `rebuildWhenHeld`: `npm run seed:returns -- --only ADM073` rebuilds it whenever a return on it is not
> Cancelled (an earlier run's Cleanup was skipped), and every rebuild or teardown in this seeder now
> deletes an order's returns BEFORE the order, so none is left with an empty Order number in the grid.
>
> **These fixtures AGE.** The feature keys on the shipment's `DeliveryDate` against the store's return
> window (`returnPolicy(storeId).windowDays`, 30 on B2B-store), with **no fallback to the order date**.
> Delivery dates are therefore RELATIVE (`_deliveryOffsetDays` in the fixture, resolved at seed time and
> recorded in `aliases.<env>.json`) — an in-window order seeded more than `windowDays` ago has silently
> aged into "outside the window" and every case on it is vacuous. `npm run td:validate:orders` §[6]
> FAILS in that state. **Re-seed, never re-date, and never hardcode a delivery date.** The `ORDER_PAST_
> RETURN_WINDOW` "uncertain store return window" deferral in the table below is resolved by this: the
> window is read live from `returnPolicy`, and the seeder aborts if it disagrees with the design.
>
> **Returns step 2 (VCST-5883)** — `npm run seed:returns:decisions` provisions `RETURNS_AUTH_*`: fresh
> orders each carrying the return(s) a case will approve/decline, submitted through xAPI as the buyer
> (status `Requested`; `RETURNS_AUTH_NEW_ADMIN` is admin-created, status `New`; `RETURNS_AUTH_JOURNEY`
> has no return). The seeder never decides; a decided return is rebuilt on the next seed. Spec +
> divergence contract: `scripts/seed-data/orders/return-decisions-specs.mjs`; reconcile
> `npm run returns:decisions:check`; guard `td:validate:orders` §[7]–[9].
>
> **Deferral re-checked 2026-07-25 (TLC-2026-07-25-0415) — the store-config half of the premise is
> WRONG.** A live read of every setting on `GET /api/stores/{STORE_ID}` found **no** store-level
> enable flag for returns, invoice, or buyer-cancel: the keys assumed below
> (`RETURNS_FEATURE_ENABLED`, an invoice store setting, `STORE_CONFIG_BUYER_CANCEL`) **do not exist**,
> and there is no storefront `$cfg.*` counterpart either. So "enable the store setting first" is not
> the blocker. What IS true on the environment today: **Returns module installed**
> (`Return.ReturnNewNumberTemplate` is the only `Return.*` setting), **pickup enabled**
> (`XPickup.Enabled = true`) so BOPIS-pickup is reachable now, and **invoice has no platform setting
> at all** — CHK-047/048 + ORD-014/041/042/043 may be testing a surface this deployment lacks.
> The remaining genuine product-owner calls are: the aggregate status string for a mixed-shipment
> order, the store return window, and whether invoice download is in scope. Treat the
> "Store config flags to confirm" list below as **disproven, not pending**.

| Env Var | Fixture Spec | Admin Status | Storefront Label | Suites Affected | Admin Path |
|---------|-------------|--------------|-----------------|-----------------|------------|
| `SHIPPED_ORDER` | Order owned by `{{USER_EMAIL}}` in Shipped state; tracking number and carrier name assigned | DEFERRED (likely "New" → shipment created with status "Sent" per BL-ORD-007) | "Shipped" | 014: CHK-013, ORD-006, ORD-012, ORD-030 | Admin > Orders > [Order] > Shipments > create shipment > set status to Sent > add tracking number |
| `COMPLETED_ORDER` | Order owned by `{{USER_EMAIL}}` in Completed/delivered state; all shipments delivered | DEFERRED (likely shipment status "Delivered" → order aggregate "Completed" per BL-ORD-003) | "Completed" | 014: CHK-025, CHK-039, CHK-040, ORD-001, ORD-003, ORD-007, ORD-008, ORD-009, ORD-010, ORD-035 | Admin > Orders > [Order] > Shipments > set all to Delivered |
| `BOPIS_PICKUP_ORDER` | Order owned by `{{USER_EMAIL}}` that was placed as BOPIS/pickup (not delivery); shows pickup location | DEFERRED | "New" or "Processing" with pickup fulfillment type | 014: CHK-012 | Place a BOPIS order via storefront for `{{USER_EMAIL}}` |
| `PROCESSING_ORDER` | Order owned by `{{USER_EMAIL}}` with admin-set Processing status | DEFERRED (likely "Processing") | "Processing" | 014: CHK-024 precondition, ORD-047 | Admin > Orders > [Order] > change status to Processing |
| `INVOICE_AVAILABLE_ORDER` | Completed order for `{{USER_EMAIL}}` that has a PDF invoice available; invoice feature enabled for store | DEFERRED | "Completed" | 014: CHK-047, CHK-048, ORD-014, ORD-041, ORD-042, ORD-043 | Admin > Store > enable invoice generation; Admin > Orders > mark complete |
| `PARTIALLY_SHIPPED_ORDER` | Order owned by `{{USER_EMAIL}}` with 2+ shipments where at least one is Sent and at least one is still New/PickPack | DEFERRED (aggregate status from BL-ORD-003: mixed shipment states) | "Partially Shipped" (or equivalent) | 014: ORD-045 | Admin > Orders > [Order] > create 2 shipments; mark first as Sent, leave second as New |
| `ORDER_WITH_DISCONTINUED_ITEM` | Completed order for `{{USER_EMAIL}}` where at least one ordered SKU has since been discontinued (removed from catalog). **Seeded alternative:** `@td(DISCONTINUED_ITEM_ORDER.*)`, owned by its own buyer, via `npm run seed:edge-cases` (§16) — not yet referenced by suite 014 | DEFERRED | "Completed" | 014: CHK-041, ORD-002, ORD-034, ORD-036 | Place order for a product; then Admin > Catalog > [Product] > deactivate/remove |
| `ORDER_WITH_OOS_ITEM` | Completed order for `{{USER_EMAIL}}` where at least one ordered SKU is currently out of stock (inventory=0) | DEFERRED | "Completed" | 014: CHK-042 | Place order; then Admin > Inventory > set stock=0 for that SKU |
| `ORDER_WITH_RETURN` | Completed order for `{{USER_EMAIL}}` that has an active return request (RMA) acknowledged by admin; RETURNS_FEATURE_ENABLED=true | DEFERRED | "Completed" + return status visible | 014: ORD-038 | Place order; submit return via storefront; admin acknowledges return |
| `ORDER_PAST_RETURN_WINDOW` | Completed order for `{{USER_EMAIL}}` delivered 30+ days ago, past the store return window; RETURNS_FEATURE_ENABLED=true | DEFERRED | "Completed" (return window expired) | 014: ORD-040 | Place order with back-dated delivery (or set return window to 0 days temporarily) |

**Store configuration gates (suite 014):**
- `STORE_CONFIG_BUYER_CANCEL=true` — enables buyer-side Cancel Order button (ORD-011, ORD-044, ORD-046, ORD-047). DEFERRED: verify exact store config key name with product owner.
- `RETURNS_FEATURE_ENABLED=true` — enables Return/RMA feature (ORD-009, ORD-010, ORD-037, ORD-038, ORD-039, ORD-040). DEFERRED: verify exact store config key name with product owner.
- Invoice feature — enables PDF invoice download (CHK-047, CHK-048, ORD-014, ORD-041, ORD-042, ORD-043). DEFERRED: verify store config location.

**Env var for tracking numbers:**
- `SAMPLE_TRACKING_NUMBER` — any non-empty alphanumeric string (e.g. `1Z999AA10123456784`). Used in CHK-024 and ORD-005. NOT a real carrier tracking number — just test data for admin field population and storefront display verification.

### Quote Fixtures (suite 015)

**Seeded** by `npm run seed:quotes` (`scripts/seed-data/orders/seed-quotes.mjs`), once **per agent-pool
B2B buyer** (`test-data/users/agent-user-pool.csv`). Each quote has `customerId` = that buyer's login id, `organizationId` = the
buyer's **live** organization (the buyer's list filters on both, KB-874B24DD) and the store's `languageCode`
(KB-97C03EB4). The states, what each one decides, which case consumes it and which are DISPOSABLE all live
in one place, `scripts/seed-data/orders/orders-specs.mjs` `QUOTE_FIXTURES`. The aliases are registered in
`aliases.json` (the slot-1 `id`/`number`, plus `id_slot<n>` for every slot, in `aliases.<env>.json`).
Guards: `npm run td:validate:orders` §[1]/[1b] (static contract), `npm run td:reconcile` §[16] (live owner/org/state).

Status vocabulary is the platform's `Quotes.Status` (Processing, On hold, New, Declined, Proposal sent,
Ordered) plus the storefront default `Draft`. There is **no** "Accepted", "Quote Received", "Rejected" or
"Expired" status: Approve accepts only `Proposal sent` and places the order in the same call, ending in
`Ordered` (KB-2BCFC8A6), and expiry is only `expirationDate`, which Approve does not check (KB-411B8AA9).

**Not seedable — no platform mechanism (checked 2026-10-15):**

| Former alias | Why |
|---|---|
| `QUOTE_WITH_SUBSTITUTION` | `QuoteItem` has no substitute/alternative field (live GET shape) and the admin guide offers only add/remove lines and tier prices — a "substitute" would be an ordinary extra line, indistinguishable from one |
| `QUOTE_MULTI_ROUND` | There is no buyer counter-offer step: the xAPI quote mutations have no counter/negotiate operation (`.claude/knowledge/api/graphql-schema.md` §Quotes) and on `Proposal sent` the storefront offers only Approve/Decline (KB-2BCFC8A6) |
| `ACCEPTED_QUOTE_WITH_PO` | `QuoteRequest` has no purchase-order field (live GET shape), and "accepted" is not a state (Approve = order) |
| `ACCEPTED_QUOTE_OOS` | Replaced by `QUOTE_PROPOSAL_OOS`: an accepted quote is already an order, so the reachable state is a `Proposal sent` quote whose first line is the permanent OOS product |

**Suite 015 feature gates (DEFERRED — confirm with product owner):**
- RFQ feature enabled for org (`{{ORG_USER_EMAIL}}` org must have quotes enabled)
- File attachment on RFQ form (QUOTE-013)
- Negotiation / counter-offer feature (QUOTE-009, 018, 019, 020, 021)
- Add-items-to-quote feature (QUOTE-020)
- Quote substitution feature (QUOTE-010)
- Storefront notification system (QUOTE-025)

### Priority Order for Provisioning

**Highest ROI (unblocks most cases):**
1. `COMPLETED_ORDER` — suite 014 (reorder, return, reorder pricing)
2. `SHIPPED_ORDER` — suite 014 (status display, tracking, filter, cancel-blocked)
3. `QUOTE_WITH_ADMIN_RESPONSE` — suite 015 (accept/reject/negotiate flows)
4. `ACCEPTED_QUOTE` — suite-015 conversion cases
5. Confirm `STORE_CONFIG_BUYER_CANCEL` key — cancellation cases

**Admin status mapping DEFERRED items — needs product owner input:**
The exact internal admin status string values (e.g. the string passed to admin API to set "Processing", "Shipped", "Completed") are not fully documented in the knowledge base. BL-ORD-007 documents the shipment sub-states (New → PickPack → Sent → Delivered) but the order-aggregate status labels differ. The storefront reads `statusDisplayValue` from xAPI which is culture-dependent. Before writing seeding scripts, verify with product owner or by introspecting a live order in admin to capture the exact status field values.

**Priority order for seeding (highest BLOCKED-rate reduction first):**
1. `VALID_COUPON_CODE` — suites 029, 030, 011, 013
2. `OOS_SKU` — suite 029 (CART-046, CART-082, plus CART-023/045 rewrites)
3. `MinOrderTotal` store setting — suite 011 (CHK-054, -055, -084, -085)
4. Approval workflow seed — critical cases in suite 013 (CHK-033, -034)
5. `2+ saved addresses` for USER_EMAIL — suite 011 (CHK-059, -060)
6. `MULTI_ORG_USER_EMAIL` — suite 028 (CART-052, -053)
7. `LOW_STOCK_SKU` — suite 028 (CART-037), suite 029 (CART-082)
8. `TIER_PRICED_SKU` — suite 029 (CART-078)
9. `PACK_SIZE_SKU` — suite 028 (CART-054, -055)
10. `EUR_USER_EMAIL` — suite 030 (CART-102)
11. `CONFIGURABLE_SKU` — suite 030 (CART-104)
12. `Saved tokenized credit card` — suite 011 (CHK-056, -057)
13. `Net-30 payment terms` — suite 013 (CHK-032)

---

## Catalog Suite Seed Requirements (2026-04-21 review)

Review performed by test-management-specialist as part of catalog-suite hardcoded-value audit (REG-2026-04-20-1000).
Source run: `REG-2026-04-20-1000` (its run folder, which held `catalog-suite-review.md`, has since been pruned — `reports:prune`).

### New Fixture Dependencies Identified

The following test cases in catalog suites 001–003 now reference env vars for fixture-dependent scenarios. Cases self-skip (Automation_Status = SEED REQUIRED) when the env var is not provisioned.

| Case ID | Suite | Fixture | Env Var | Template Row | Status |
|---------|-------|---------|---------|-------------|--------|
| CAT-051 | 002-product-detail | Out-of-stock product (inventory = 0, stable) | `OOS_SKU` | `products/test-products.csv` PROD-101 | Seeded by `npm run seed:products` (`seeded=true`) |
| CAT-057 | 002-product-detail | Out-of-stock product (same fixture as CAT-051) | `OOS_SKU` | `products/test-products.csv` PROD-101 | Seeded by `npm run seed:products` (`seeded=true`) |
| CAT-058 | 002-product-detail | Low-stock product (inventory at or below configured threshold, e.g., 1–5 units) | `LOW_STOCK_SKU` | `products/test-products.csv` PROD-102 | Seeded by `npm run seed:products` (`seeded=true`) |

### Seeding Instructions

Both rows are `seeded=true` and created by `npm run seed:products`; the manual Admin paths below are only a fallback.

**OOS_SKU (PROD-101):** Create a dedicated product in the B2B virtual catalog with inventory permanently set to 0 across all fulfillment centers. Do not use a regularly-sold product — this must be a stable OOS fixture that is never restocked.
Admin path: `Admin > Catalog > Products > Add product` (type: Physical, category: any B2B-mixed category) then `Admin > Inventory > [product] > set all fulfillment center stock = 0`

**LOW_STOCK_SKU (PROD-102):** Create a product in the B2B virtual catalog with stock between 1 and the store's configured low-stock threshold (typically 5 units). Must remain below threshold — do not use a regularly-sold product.
Admin path: `Admin > Catalog > Products > Add product` then `Admin > Inventory > [product] > set stock = 3` (or whatever value triggers the low-stock badge)

### Unchanged Stable Constants

The catalog suite review confirmed the following are stable env constants and were NOT changed:
- `{{FRONT_URL}}` / `{{USER_EMAIL}}` / `{{USER_PASSWORD}}` / `{{ORG_USER_EMAIL}}` / `{{ORG_USER_PASSWORD}}` — standard env vars
- `B2B-store` store ID and `fc596540…` virtual catalog root — stable QA environment constants
- `/Brands` and `/compare` route paths — stable storefront routes

---

## Related Documentation

- [Regression Test Suites](../regression/suites/README.md)
- [CLAUDE.md](../CLAUDE.md) - Project overview
- [config.js](../config.js) - Environment configuration
