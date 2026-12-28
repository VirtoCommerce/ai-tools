# Test-Data Authoring — Seeder / Fixture / Validator How-To

The **how** of writing a test-data script for this repo. The **what/why/policy** is canonical in
[`.claude/rules/test-data.md`](../../rules/test-data.md) — this file points at it, never restates it.
Primary consumer: the **`test-data-engineer`** agent (and `/qa-generate-data` → `/qa-seed-data`). Read
this before authoring any new seeder, fixture, or validator.

> Non-negotiables live in the rule, not here: the four data layers (`{{VAR}}` / `@td()` /
> `live-discover` / `random-data`), the writeback rule, and **"Authoring rule for ANY new seeder
> (multi-env — MANDATORY)"**. If anything below appears to conflict with `test-data.md`, the rule wins.

---

## 1. Seeder skeleton (build on `seed-common.mjs`)

Every REST seeder imports the shared foundation — do not re-inline env load, auth, or prod-guard:

```js
import {
  assertSafeTarget, auth, api, log, verbose,
  ROOT, DRY_RUN, TEARDOWN, ONLY, writeEnvAliasOverride, syncEnvAliases, verifyRemoved,
} from '../lib/seed-common.mjs';

async function main() {
  assertSafeTarget();          // ENV_RISK=production → abort (prod guard, not a host allowlist)
  await auth();                // OAuth against BACK_URL
  if (TEARDOWN) { await teardown(); return; }
  // ...idempotent find-or-create per fixture...
  writeEnvAliasOverride(writeback);   // runtime GUIDs → aliases.<env>.json
  log(DRY_RUN ? 'DRY RUN complete.' : 'Seed complete.');
}
main().catch((e) => { console.error('SEED FAILED:', e.message); process.exit(1); });
```

- **Idempotent find-or-create**: search by a deterministic business key (e.g. an `AGENT-TEST-…`
  number/code/name); reuse if present, create if missing, rebuild if drifted. Never blind-create.
- **Flags**: `--dry-run` (reads only — `api()` skips writes), `--verbose`, `--teardown`, `--only <key>`.
- **Naming**: prefix every created entity `AGENT-TEST-` so teardown sweeps exactly what you made.
- **`main()` must run only when executed, not on import** — put pure/importable logic in a separate
  `*-specs.mjs` so unit tests can import it without triggering a seed.

## 2. Writeback — runtime GUIDs go to the overlay, never the committed fixture

Per `test-data.md` §"Seed writeback": after creating an entity, persist its **runtime GUID** to
`test-data/aliases.<env>.json` (for **every** env, including `vcst`) — never into a committed CSV/JSON:

- `writeEnvAliasOverride({ ALIAS: { id, ... } })` — inline aliases.
- `syncEnvAliases(fileKey, byBusinessKey)` — CSV-backed aliases (matches by `file`+`filter`, writes
  only the id fields the alias declares).
- The resolver layers the overlay **field-by-field** over `aliases.json`, so the overlay supplies only
  the drifting id while business keys (code/sku/name/number/status) fall back to the committed source.
- An unseeded env resolves the id to `""` (a clear miss) — never another env's value.

## 3. Single source of truth — a side-effect-free `*-specs.mjs`

Drive the seeder from the committed CSV/JSON **or** from a side-effect-free `*-specs.mjs` — never a
second hand-maintained mirror. Importing the spec module must have **no side effects** (no env load,
no network, no `main()`), so both the seeder AND the validator AND the unit tests import it.
Reference impls: `configurable-specs.mjs`, `standard-specs.mjs`, and `orders-specs.mjs` (VCST-5482).

## 4. Fixture format — JSON-shaped-to-Swagger for nested, CSV for flat

The VCST-5482 convention:

| Entity shape | Format | Why |
|--------------|--------|-----|
| **Nested** — API body has arrays/objects (orders, quotes, configurable products, promotion reward trees) | **JSON shaped to the API request body** (`test-data/<domain>/*.json`) | seeder is a thin resolve-tokens → `POST`; no flattening/spec gymnastics; validate against the OpenAPI schema |
| **Flat** — one row = one entity (users, prices, stock, addresses, catalogs) | **CSV** (`test-data/<domain>/*.csv`) | human-editable in Excel; already wired through the `@td()` resolver and seeders |

Rule of thumb: nested API body → JSON; flat row → CSV.

**JSON fixtures + `@td()`**: register a **`json`-backed alias** in `aliases.json` so static fields
resolve from the fixture while the runtime id resolves from the overlay:

```json
"COMPLETED_ORDER": {
  "json": "orders/completed-order",
  "fields": { "number": "number", "status": "status", "id": "id" },
  "notes": "static fields from the fixture; runtime id from aliases.<env>.json (npm run seed:orders)"
}
```

The resolver (`scripts/lib/test-data-resolver.ts`) handles three alias kinds: **inline** (`_inline:true`),
**CSV-backed** (`file`+`filter`+`fields`), and **JSON-fixture** (`json`+`fields`→dotted JSON path).
The env overlay wins field-by-field for all three, which is how the runtime `id` overrides the fixture.

Fixtures carry **`{{VAR}}`** tokens for per-env values (STORE_ID, USER_EMAIL) — resolved at seed time.
They do **not** use `@td()` (that's for suite CSVs). To point line items at **real catalog products**
that exist on the target env, live-discover them at seed time and overlay their id/sku/name onto the
fixture items (see `discoverCatalogProducts` in `seed-common.mjs` + `applyCatalogItems` in
`orders-specs.mjs`) — env-resilient, never hardcoded.

## 5. Drift-guard validator (`td:validate:<domain>`)

Every new seeder ships a STATIC validator (no network) that fails CI on drift. Pattern:
`validate-loyalty-data.mjs`, `validate-orders-data.mjs`. It asserts:

- the committed fixture matches the `*-specs.mjs` source (business fields, status/number),
- **no runtime GUID leaked into the committed CSV/JSON** (the `GUID_RE` scan),
- (informational) the `vcst` overlay carries the ids so `@td()` resolves today.

For JSON fixtures, validate the body against the module's **OpenAPI schema** (reuse the
`validate-graphql-fixtures.ts` + `zod` precedent). Wire it as `td:validate:<domain>` in `package.json`.

## 5a. Making a seeded product VISIBLE — two traps, both measured live (2026-09-01)

A seeded product the storefront cannot see is a fixture that looks provisioned and renders
nothing. Both of the following return success while doing nothing.

**The search index has no `CatalogProduct` document type.** `GET /api/search/indexes` on this
platform registers exactly `Product`, `Category`, `ContentFile`, `Member`, `PickupLocation`,
`Pages`, `CustomerOrder`. `POST /api/search/indexes/index [{ documentType: 'CatalogProduct' }]`
is **accepted, returns a real jobId, and indexes nothing** — measured: still unindexed after
120 s with `rebuild:false`, still unindexed after 60 s with document ids; the same call with
`documentType: 'Product'` + `documentIds` indexed in **under 6 s**. Eight call sites across six
seeders carried the inert type and were re-pointed on 2026-09-01. Note `CatalogProduct` is
still a valid **object** type elsewhere (dynamic properties, associations) — only the search
documentType is wrong.

**The field is `documentIds`, not `ids`.** A call passing `ids:` is not rejected; it degrades to
a bare incremental over the whole type, so a targeted reindex silently becomes a slow global one
that may not cover the document you cared about.

**`GET /api/search/indexes/tasks` 404s on this deployment**, so job polling is not a confirmation
path. **Probe for the document itself** — poll the storefront/search read path until the product
resolves, with a timeout, and treat the timeout as a failure rather than a pause.

**A seeder that starts FAILING after the 2026-09-01 re-point was failing before — silently.**
Those six seeders now genuinely trigger a reindex where they previously no-opped, so a run that used
to complete quickly may now wait, and one that inherits a document-probe guard may now fail outright.
That is the first honest report those seeders have ever produced, not a regression introduced by the
fix. Do not "restore" the old behaviour by reverting the document type: the old behaviour was a
success message over an unindexed product. Diagnose the timeout instead — it is telling you the
fixture never reached the storefront's read path.

**`POST /api/catalog/listentries { keyword, take }` pages categories AND products through ONE
window, categories first.** A `take:10` lookup for a heavily-matched code returned **0 products**
because 21 categories consumed the window, while the same lookup for a code with 8 hits resolved
fine. It is self-amplifying: every abandoned run leaves another category and widens the window.
Use an exact `code:` criterion, and **treat a truncated response as UNKNOWN, never as absence.**

## 6. Teardown symmetry

A reverse `--teardown` deletes **only** `AGENT-TEST-` entities and ends with a `verifyRemoved`
zero-residue assert. Delete bottom-up (children before parents; orders/quotes before the products/users
they reference). Register the seeder in `seed-bootstrap.mjs` — both the forward `STEPS` (by `priority`)
and the reverse `TEARDOWN_STEPS`.

**Teardown must not derive its removal set from the CURRENT CSV alone.** A top-level entity carries
the `AGENT-TEST-` prefix on its own name/code, so teardown can find it whatever the CSV now says. A
**sub-entity of another record** has no such handle — an org address is an element of
`Member.addresses[]` with no id we control — so the tempting shortcut is to match on CONTENT
(`addressType|line1|city|country`). That is correct for idempotency and **wrong for teardown**:
delete a row from the CSV, or edit its `line1`, and the live entity it created is **orphaned
permanently**. No content key reaches it, teardown steps over it, and it keeps counting toward
whatever the fixture asserts — silently, since teardown still reports success.

So mark what you create. Write `AGENT-TEST-<DOMAIN>:<business_key>` into an **internal identifier**
field — `outerId` on anything `IHasOuterId` — and remove on *content key OR marker*. Three rules
learned the hard way:

1. **Verify the field round-trips before relying on it.** Check the persisted entity copies it in
   *all* directions (`FromModel` / `ToModel` / `Patch`). A field dropped by any one of them makes the
   marker vanish on the next write and the sweep silently does nothing.
2. **Never put the marker in a displayed field.** The prefix rides an internal id, never a display
   name (`seed-common.mjs`: "the AGENT-TEST-SEED family prefix lives on the CODE only") — a marker in
   `name`/`description` leaks into UI that test cases read.
3. **Sweep every record you manage, and honour `--only`.** Iterate the full parent registry, not just
   parents that still have CSV rows — a fully-deleted set removes that parent from the CSV-derived map
   entirely, which is the exact case the marker exists for. And scope the marker match to `--only`
   explicitly: content matching is scoped for free, a marker match is not.
4. **Backfill on the next seed.** Entities created before the marker existed have none; patch it onto
   anything that content-matches a row, and leave a *foreign* identifier alone (clobbering another
   system's id is worse than a teardown gap).

Reference implementation: `scripts/seed-data/b2b/addresses-specs.mjs` (`seedOuterId`,
`isSeededOuterId`, `markerSweepInScope`, `findMarkerProblems`) + `seed-b2b-addresses.mjs`.

## 7. Unit tests — temporary, deleted before commit

Check the **pure DERIVATION** logic from `*-specs.mjs` (body/row mapping, token resolution,
transition/status rules, teardown search semantics) with a **temporary** test under the node test
runner via `tsx` — no env, no network. Mock the HTTP layer if you must test a seeder function (see the
`__setApi` pattern in `scripts/lib/user-provision.mjs`). Run it until green, then **delete it**: no new `scripts/unit/`
file is committed ([`when-to-write-a-test.md`](when-to-write-a-test.md) RULE 2). What stays in the repo
is the drift guard.

**Do NOT unit-test the declared fixture data, and do NOT re-run the validator's shape check here** —
see §7a below.

## 7a. Unit test or drift guard — the ROI rule

A unit test earns its place only where **the expected value is derived independently of the thing
asserted**. Restating a literal that lives one file away, in the same commit, written by the same
author, is not a test: it can only fail when someone edits the data deliberately, at which point they
edit the assertion too. It is a diff notification with a test runner attached.

**The split, and which artifact owns each half:**

| What you are checking | Owner | Why |
|---|---|---|
| A builder / transform: `buildXBody`, `resolveTokens`, `windowDates`, row→payload mapping, arithmetic, teardown/search semantics | **temporary unit test** (deleted before commit) | The output is computed, so a wrong implementation produces a wrong value no human wrote down. Nothing else catches it |
| The fixture's declared values, its non-vacuity contract, alias-registry completeness, GUID leaks, URL shape, cross-file coherence | **`td:validate:<domain>`** | The guard calls the same `validateFixtureShape()` a unit test would, and adds the registry/GUID/URL checks on top. It is strictly stronger, and it also sees seeded state |

**Measured 2026-09-15** (`npm run td:mutation-check`), the two directions that make this a rule rather
than a preference:

- **Data mutations — the unit test added nothing.** `catalog-edge` `linkedIntoStoreCatalog false→true`,
  `catalog-edge` `keepEmpty true→false`, `variation-stock` quantity, `orders` seed-prefix, `rbac`
  `isAdministrator false→true`: **4/4 caught by BOTH** the unit test and the drift guard.
- **Logic mutations — only the unit test caught them.** In `missions-specs.mjs`: `windowDates` offset
  sign flip, `windowDates` open-ended `null → date`, `buildGoalNode` leaking the raw currency intent
  into the body: **3/3 caught by the unit test, MISSED by `td:validate:missions`**.

So a data-mirror test is duplication, and a builder test is the only line of defence. **`npm run
td:mutation-check -- <domain>` is the arbiter** — it perturbs the spec module and reports which of the
two caught it. A mutation both catch is a unit test to delete; one only the unit test catches is one to
keep; one **neither** catches is a missing guard check, and that is the finding worth acting on.

**A spec module that is pure declaration gets no unit-test file at all** — its drift guard is the
complete answer, and "no test file" is a pass rather than a gap.

> **Corollary for the always-loaded tier:** this is why no checklist in this repo says "ships unit
> tests" as a binary box. A binary box is satisfied by volume, and volume is what produced ~10k lines
> of assertion over declarative fixture data. The box asks whether each test **could fail for a reason
> nobody intended** (`.claude/agents/test-data-engineer.md` §Self-review — the Judge).

## 8. npm wiring + bootstrap

```jsonc
"seed:<domain>": "node scripts/seed-data/seed-<domain>.mjs",
"seed:<domain>:teardown": "node scripts/seed-data/seed-<domain>.mjs --teardown",
"td:validate:<domain>": "node scripts/seed-data/validate-<domain>-data.mjs"
```

Add the seeder to `seed-bootstrap.mjs` `STEPS` (with a `priority` reflecting the dependency graph) and
`TEARDOWN_STEPS` (reverse). Mark `required: false` when it depends on an optional module (e.g. quotes
need the Quote module deployed + `Stores.EnableQuotes`).

## 9. Gate before hand-off

`npm test` · `npm run td:validate` · `npm run td:validate:<domain>` · a `--dry-run` seed — all green.
Then delegate the **live** run (real seed + suite verification) to `qa-backend-expert` /
`qa-frontend-expert`; the `test-data-engineer` agent has no browser.

## Worked example — VCST-5482 order/quote states

`orders-specs.mjs` (spec: states, status/shipment targets, `finalizeOrderBody`/`finalizeQuoteBody`,
`applyCatalogItems`, `validateFixtureShape` — all pure) ← imported by `seed-order-states.mjs` /
`seed-quotes.mjs` (thin POST) + `validate-orders-data.mjs` (drift-guard) + `scripts/unit/*.test.mjs`.
Fixtures `test-data/orders/*.json` + `test-data/quotes/*.json` (Swagger-shaped, no GUIDs). Aliases
`COMPLETED_ORDER` / `SHIPPED_ORDER` / `PROCESSING_ORDER` / `QUOTE_WITH_ADMIN_RESPONSE` / `ACCEPTED_QUOTE`
(`json`-backed). npm: `seed:orders` / `seed:quotes` / `td:validate:orders`.

---

> **Sections below were moved verbatim from `.claude/rules/test-data.md` on 2026-09-08** (PR 2 of the agentic-system audit): they apply only when writing or debugging a seeder / fixture, so they load on demand. Anchors unchanged; `rules/test-data.md` keeps the GOLDEN RULE, the SECOND RULE and the four data layers.

## Seed writeback — where runtime GUIDs land after a seed

Seeders resolve/create entities at runtime, then persist the **drifting platform GUIDs** so `@td()` keeps resolving. The split:

- **Business keys / SKUs / codes / names** stay in the **committed CSV** (they don't drift; they're the seed *input*). SKU-, code-, and business-key-backed aliases (`PROD_*`, `COUPON_*`, `STORE_*`, `FC_*`, `PRICELIST_*`, `USER_*`, `WL_*`, `ORG_*.id`, `BOPIS_*.id`) need **no writeback** — their id columns already hold stable keys.
- **Runtime platform GUIDs** are written to **`test-data/aliases.{TEST_ENV}.json`** by [`scripts/lib/seed-common.mjs`](../../../scripts/lib/seed-common.mjs) — `writeEnvAliasOverride(updates)` (inline aliases) and `syncEnvAliases(fileKey, byBusinessKey)` (CSV-backed: matches aliases by `file`+`filter`, writes only the id fields they declare). The resolver ([`test-data-resolver.ts`](../../scripts/lib/test-data-resolver.ts)) layers this env file **field-by-field** over `aliases.json`, so the override supplies only the GUID while `code`/`name`/`sku` fall back to the base CSV.
- **Every env — including `vcst` — writes its own `aliases.{env}.json`.** vcst is no longer special-cased: the committed CSVs carry **no runtime platform GUIDs** (e.g. `b2b/users.csv` `platform_id` is blank), so a suite run against one env can never resolve another env's ids — an unseeded env resolves the id to `""` (a clear miss) instead of silently leaking a wrong-env GUID. Each env's ids live only in its overlay: `aliases.vcst.json` / `aliases.vcptcore.json` / `aliases.virtostart.json` are committed (shared by the team); `aliases.localhost.json` is gitignored (drifts each fresh-DB provision). To populate a new env, seed it (`TEST_ENV=<env> npm run seed:* ...`).
- **Wired today (→ `aliases.{env}.json` overlay):** configurable-products (all runtime GUIDs — `product_id_guid`, `configuration_id`, section/default-option ids — for every env; the seeder does NOT rewrite the CSV), b2b **users** (`platform_id`, all envs incl. vcst), virtual-catalog root, **standard imported fixtures** (`products/standard.csv` STD-001/002 `product_id_guid` + `catalog_id`, written by `seed-standard-products.mjs`'s `captureDiscoveredFixtures()` — discovered by `code`, per env). **Pinned in the committed CSV (env-invariant, NOT overlaid):** b2b **organizations** `platform_id` — `seedOrgs` forces `body.id = row.platform_id` on create so the org GUID is identical on every env. **Blank in the CSV (no consumer):** b2b **contacts** `platform_id` — no `@td` alias resolves it; the seeder links accounts by the runtime contact id, never the CSV. **Not seeder-written** (captured out-of-band): the `BOPIS`/loyalty inline snapshots.
- **configurable-products source model:** the seeder's `SPECS` (`scripts/seed-data/products/configurable-specs.mjs`, a side-effect-free module) is the single source of truth for structure + business fields; `test-data/products/configurable-products.csv` mirrors the business columns (name/slug/price/section_types) for `@td` **plus hand-authored prose** (`section_details`/`test_purpose`/`notes`) and carries NO GUIDs. The CSV is NOT regenerated from `SPECS` (that would lose the prose) — instead `npm run td:validate:cfg` (`validate-configurable-data.mjs`) drift-guards: asserts CSV business fields match `SPECS` and that no GUID leaked back in. (CFG-001…011 are legacy CSV rows with no `SPECS` entry — flagged as warnings, not seeder-managed.)
- **standard-products source model:** `seed-standard-products.mjs` has ONE CSV source of truth — `test-data/products/test-products.csv` — and creates every row flagged **`seeded=true`** (the flat checkout fixtures incl. the loyalty ProductPoints SKUs; other rows are `@td`-only references to live/manual products). `scripts/seed-data/products/standard-specs.mjs` (side-effect-free) declares the column→field mapping (`CSV_SOURCE`), create-time overlays a flat row can't express (`SPEC_OVERLAYS` — MOQ/pack/tier), and the imported fixtures to discover (`DISCOVERED_FIXTURES` — `standard.csv` STD-*, captured to the overlay by `code`, never created). It also owns the **multi-currency** model (`buildCurrencyPriceSets` / `priceListName` — a row's optional `price_eur` column drives a SECOND, EUR-currency pricelist `SEED-<date>-Standards-EUR` alongside the USD one, because a pricelist is single-currency platform-side; without it a storefront currency switch collapses every AGENT-TEST line to `0.00` with a disabled qty stepper) and the **slug/URL** rules (`productSlug` / `storefrontPathForAdHoc` — the committed `product_slug` / `storefront_url` columns are the store-RELATIVE path the seeder actually puts the product on, so a case navigates `{{FRONT_URL}}@td(ALIAS.url)` instead of hand-composing `/product/<sku>`, which renders a client-side 404 — HTTP 200 SPA soft-404). Both are **derived, not hand-maintained**: the guard recomputes them from the same rules the seeder applies. The CSV carries NO GUIDs; `npm run td:validate:standard` (`validate-standard-data.mjs`) drift-guards both `standard.csv` and `test-products.csv` — no GUID leak, discovered/overlay coherence, sale/`price_eur` price coherence, derived slug/url equality + store-relativity, no stale `"Template only — NOT seeded"` note on a `seeded=true` row, and **`.env.*` ↔ CSV SKU reconciliation** (see below). **Separate system, NOT this seeder:** the normalized relational catalog (`test-data/catalogs/*.csv` + `products/products-full.csv` + `pricing/*.csv` + `inventory/stock-levels.csv`) driven by the legacy `seed-test-data.js` — foreign-keyed, do not fold in.
- Seeders **no longer write `_seed-results-*.json` reports** — runtime GUIDs live in `aliases.{env}.json`, business keys in the CSVs.
- **A business key belongs to `@td()`, not to `.env.<env>`.** A SKU / code / name is env-INVARIANT: the seeder creates the same one on every env. Where a legacy `{{VAR}}` mirror of a fixture SKU still exists (`OOS_SKU`, `LOW_STOCK_SKU`, `PACK_SIZE_SKU`, `TIER_PRICED_SKU`), the CSV row is the single source of truth and `@td(PROD_*.sku)` is the canonical reference — prefer it in new cases. The only legal per-env variation is **present** (seeded here) vs **empty** (not provisioned here — the signal cases branch on: *"if `{{OOS_SKU}}` is not provisioned, skip this case"*). A **non-empty** value that disagrees with the CSV fails `npm run td:validate:standard` (check [7]), which scans every committed `.env.*` layer. This closes the 2026-07-25 drift where `.env.vcst` pointed three of them at one-off products that no longer existed on the env while three other env layers already used the canonical keys.
- **A fixture's PDP URL is data, not something a case composes.** `/product/<sku>` does NOT resolve on the storefront (client-side 404 behind HTTP 200 — an SPA soft-404, so a naive status check passes). Seeded fixtures expose a `url` (and `slug`) alias field carrying the store-relative SEO path; a case writes `{{FRONT_URL}}@td(ALIAS.url)`. Never hand-build a PDP path — an invented storefront route is a defect.
- **An unset `*_PASSWORD` var is not a missing account — prove it before calling a case BLOCKED.** A seeder creates an account with the store's value for its `passwordVar` (`test-accounts.local.json`) or, when the env has none, a generated one it records there with the account's login (`scripts/lib/user-provision.mjs` `passwordFor` / `accountSet`); on later runs `seed-backoffice-rbac.mjs` **reuses** the account (role + `isAdministrator` only — it never resets a password). So an account seeded from another machine carries that machine's value, and a run here reports BLOCKED purely because this store lacks it (`npm run creds:check` names it). Check in one command, no browser: `TEST_ENV=<env> npm run seed:rbac -- --only <ALIAS> --verify` logs in as the account and proves its 403 boundary. If it does not authenticate, get the value from whoever seeded it (their `test-accounts.local.json`, `accounts.<env>`), or — an outward write to a shared stand that needs the operator's yes — `--teardown` then a reseed, which records the new one; then reconnect the Playwright lanes for UI use. Measured 2026-10-28, VCST-4935: `RESTRICTED_CMS_ADMIN` on vcptcore was BLOCKED in two rounds and a C1 run for a missing var while the account worked all along.

### Authoring rule for ANY new seeder / test-data script (multi-env — MANDATORY)

Regression runs the same suites against many envs (`vcst`, `vcptcore`, `virtostart`, `localhost`, customer envs) from ONE checkout. A runtime GUID committed to a shared file resolves to the wrong (or a nonexistent) entity on every other env. So every new seeder MUST:

1. **Never write a runtime (server-generated) platform GUID into a committed CSV.** After creating an entity, persist its id to `aliases.<env>.json` via `syncEnvAliases(fileKey, byBusinessKey)` (CSV-backed aliases) or `writeEnvAliasOverride({alias:{field:id}})` (inline) — **for every env, including `vcst`** (no `PRIMARY_ENV` special-case). The committed CSV keeps only env-invariant data: business keys (SKU/code/email/name), human-authored fields, and **deterministic pinned ids** (an id you force via `body.id = <fixed guid>` so it's identical on every env — e.g. `seedOrgs`).
2. **One source of truth.** Drive the seeder from the CSV (read it as input) OR from a side-effect-free `*-specs.mjs` module — not both. Never hand-maintain a second mirror. Importing the source must have no side effects (guard any `main()`), so a validator can import it.
3. **Don't regenerate a file that holds hand-authored prose.** If the CSV carries human docs (`test_purpose`/`notes`/descriptions), add a **drift-guard validator** (`td:validate:<domain>`) that asserts the derivable business columns match the source and that **no GUID leaked into the CSV** — rather than overwriting the file.
4. **Resolution is empty, not wrong, on an unseeded env.** With ids only in overlays, an env that hasn't been seeded resolves the id to `""` (a clear miss) — never another env's value. Seed the env (`TEST_ENV=<env> npm run seed:* …`) to populate its overlay.
   **`td:validate` tells the two apart, on whichever env it runs.** A reference whose field another env's overlay carries but this env lacks is **UNSEEDED** — a fact about the environment, not the suite — so it does not fail the gate; the report ends with `Seed to run on <env>`: the exact `TEST_ENV=<env> npm run <seed>` command per seeder, the suites it unblocks, and the envs already seeded. The command comes from the alias's optional **`"seed": "<npm script>"`** field — add it to every seeded alias (a `seed` naming a missing script fails the gate). A field **no** env has ever been seeded with, an unknown alias or an undeclared field stays a **FAIL**. Before a run on a target env, `td:validate --require-seeded` makes UNSEEDED fatal too.

Reference implementations: b2b users (`user-provision.mjs` → `syncEnvAliases('b2b/users', …)`, `validate-b2b-data.mjs`), configurable-products (`seed-configurable.mjs` + `configurable-specs.mjs` + `validate-configurable-data.mjs`).

## DISPOSABLE FIXTURES — an observation must outlive the fixture it was made on

Per-run fixtures are the right design: a terminal state (a completed mission, a consumed coupon,
a shipped order) stops accruing, so a case that must observe an ADVANCE needs its own freshly-minted
entity or it passes once and never again. But the same property has a second consequence that is
easy to miss, because **nothing about it fails**.

**A re-seed between the measurement and the audit destroys the evidence silently.** Nothing errors,
every guard stays green, the validator still reports a healthy fixture set — and the observation
simply stops being checkable, because the entity it was made on no longer exists. This is not a
value that misleads (the family of hazards in `qa-test-cases-generator` §Rules); it is a **fact that
quietly ceases to exist**, which is why no check catches it.

Measured 2026-09-01: three `P0-revenue` oracle candidates were reported grounded on live
observations — real order numbers, coherent balances — taken on fixture generation
`…134918-9421`. By the time they were audited the overlay named `…153647-7b25`, and every account
read clean: zero balance, zero ledger rows, missions at `InProgress 0%`. The report the observations
came from *said* the fixture had been re-seeded; the sentence was relayed along with the numbers and
read past. The contradiction was caught only by re-reading the state and finding the seed-time
baselines (`balance_at_seed 30850`, `progress_status_at_seed InProgress`) matched the *pre*-order
figures.

Two rules follow:

- **An observation on a disposable fixture must be captured with enough identifying detail to be
  re-derived — the run handle, the account and entity ids, the order numbers — or captured again by
  whoever will cite it.** A number without its generation is not evidence, it is a memory.
- **Do not re-seed between producing an observation and its being consumed.** Leave the fixture
  consumed so the post-state can be read directly; whoever needs fresh fixtures re-seeds *after*,
  in that order. A run that writes durable artifacts (a `REG-*` run id with per-case results and
  traces) is the strongest form, because the evidence is then tied to the generation by construction.

### The scope of "isolated" is per SUITE, not per seed — say which one you mean

A fixture created fresh **every seed** is still shared by **every suite that runs after that seed**.
Those are different guarantees, and the word *isolated* on its own will be read as the stronger one.

Measured 2026-09-01: `075d` (loyalty missions, backend) lost 5 of 34 cases
(`MSN-019/026/027/029/033`) to fixtures another suite had already eaten. The overlay recorded
`MSN_E2E_USER_001` at `balance_at_seed 0` and `MSN_E2E_ORDERCOUNT` at `progress_status_at_seed
InProgress`, seeded 18:48. A live probe at 20:44 read **balance 7561**, that mission
`Completed / currentValue 2 / completedDate 19:04:40Z`, and **18 of 35** missions already complete.
19:04 falls inside suite **083d**'s window (18:53–19:32) — a different suite, in a different run,
placing real orders on the same accounts. `MSN-027`'s own preconditions call that account "a per-run
isolated account", and it is: isolated from its siblings *inside 075d*. Nothing made it isolated from
`083d`, and nobody reading the sentence asked which scope was meant.

`MSN-026` is the terminal form: it reads the **shared** `LOYALTY_VIP_USER`, whose `MSN_PERSKU_ALL`
mission carries `completedDate 2026-08-28`. Mission progress is monotonic with no reset path, so that
case is a permanent false red on that account — not a stale one, an unfixable one.

Four rules:

- **Qualify the word.** A fixture comment says *per seed*, *per run*, or *per suite* — never bare
  "isolated". The unqualified form is what let this ship.
- **Two suites consuming one disposable fixture set must be serialised with a re-seed between them**
  (`seed → 075d → seed → 083d`), or each given its own accounts. Order-of-execution is not a plan.
  **"Own accounts" isolates a user-scoped fixture; it does NOT isolate a pooled balance.** Under
  `Loyalty.LoyaltyBalanceCalculationMode = Organization`, an order placed by *any* member moves the
  *same* organization balance, so two lanes holding entirely distinct accounts in one organization
  collide exactly as hard as two lanes sharing one account — the unit of isolation is the
  ORGANIZATION, not the account. Measured 2026-09-11 (VCST-5024): the `ORG_LOY_*` fixture set gave
  the backend and frontend lanes distinct member accounts in one organization with no lane split,
  isolated only by a hand-written instruction in the dispatch brief that one lane alone could write.
  It held this time — the two lanes' independent readings reconciled exactly where they overlapped —
  but by convention and careful agents, not by mechanism; a second order from either lane would have
  silently corrupted both lanes' relative-delta assertions with no error anywhere. Give each lane
  needing an org-pooled fixture its own AGENT-TEST organization, the same way `MULTI_ORG_TF_BR` /
  `MULTI_ORG_TF_BR_ALT` already split a user-scoped B2B fixture per lane
  (`scripts/seed-data/b2b/membership-lock-specs.mjs`).
- **Verify the recorded baseline against live in pre-flight.** The `*_at_seed` fields are already
  written into `aliases.<env>.json` and **nothing reads them back**. The sibling gate already exists
  in shape — `td:reconcile` check **[11]** probes overlay *GUID* liveness ("does the entity still
  exist?"); the missing one is *state* liveness ("is it still in the state we recorded?"). One
  pre-flight line replaces N false reds.
- **This collision is invisible to every existing guard.** `td:validate` passes, the overlay is
  well-formed, the GUIDs all resolve — the entity exists, it is merely in the wrong state. Only
  comparing recorded state to live catches it, which is why nothing did.

When triaging a suite failure, check fixture generation and consumption timestamps **before**
reaching for a product explanation; here that ordering settled 5 of 11 failures in a single query.

## FIFTH RULE — seed or create in the case: who can take the state away

Cited from [`.claude/rules/test-data.md`](../../rules/test-data.md) §FIFTH RULE; this section is its
only full statement. The lifecycle values it chooses between are defined in
[`/qa-test-data-model`](../../skills/qa-test-data-model/SKILL.md) §Lifecycle. Which *layer* resolves a
value (`{{VAR}}` / `@td()` / `live-discover` / `random-data`) is a different question, answered by
[`live-discovery.md`](live-discovery.md) §Decision tree.

**A seeded fixture is only as durable as the least stable thing that can reach it.** If something
other than the tests can move it out of the state a case needs, re-seeding or redesigning the fixture
only moves the fragility. The case has to create the state itself.

### The decision — ask in order, the first "yes" decides

| # | Question | Yes ⇒ | Typical states |
|---|---|---|---|
| 1 | Can something **other than the tests** move it out of the required state? Examples: tracked or auto-enrolment member queries, broadcasts, background jobs, expiry, another suite on pooled state | `STEP`: the case creates it right before the step that reads it | empty inbox, never ordered, first-time user, zero notifications |
| 2 | Does the case itself **use it up irreversibly**? | `SCENARIO`: fresh per run, with a run handle (`STEP` if a single step uses it up) | completed mission, redeemed coupon, frozen progress, a placed order |
| 3 | Is it read-only for the case, left alone by the environment, and costly, slow or async to build? | `FIXTURE`: seed it and name its `shared_state` | catalog + index, price list, inventory, org tree, configurable product |

**Mixing is the normal shape.** Seed the costly parents as `FIXTURE`s (store, catalog, organization)
and create only the fragile leaf in the case (the user, the cart, the message).

### Recipe — a case-created (`STEP`) entity

1. **Identity from `random-data`, chosen to avoid whatever the environment matches on.** Read the
   matchers first (the tracked queries, the enrolment rules). A generic default can match on its own,
   as PD-04 below shows.
2. **Create it in `Steps`, not in `Preconditions`.** A precondition states a state; it does not
   execute anything.
3. **Guard the state straight after creating it.** If the environment has already touched it, report
   `BLOCKED` (environment) with the observed value, never `FAIL`. The creation is the failed attempt
   that makes `BLOCKED` legitimate.
4. **Delete it in `Cleanup`**, with the `AGENT-TEST-` prefix as the sweep backstop if cleanup fails.
5. **Log the created ids to evidence** (DISPOSABLE FIXTURES rule 1: an observation must outlive its
   fixture).
6. **Run the recipe live once before writing it into a case.** Include a negative control: an entity
   created the same way stays untouched for as long as the case needs.

### When NOT to create it in the case

- **Creation is async.** If the entity is not readable until indexing or a background job finishes,
  seed it. Then check before the run that it is still in the recorded state (the state-liveness gap
  in §DISPOSABLE FIXTURES).
- **The lane lacks the rights.** A storefront-only lane that cannot call the admin API needs a seeded
  entity or a delegated step.
- **It takes more than a few calls.** A multi-entity build belongs in a seeder (`/qa-generate-data`),
  not in `Steps`.

### The incident — PD-04, 2026-09-29

`068` needed an account whose storefront notification inbox had never been reached. It was seeded as
`PUSH_RECIPIENT_EMPTY` (PD-04). A Sent push message with *Track new recipients* and a broad
`memberQuery` reaches every matching member when that member is created (KB-CB05268E). The seeded
account was reached within seconds, and no stored account could ever show an empty inbox.
`td:validate` and the alias registry stayed green, and `models:check` would have too. The fixture was
retired. `PUSH-025` now creates the account itself: it reads the tracked queries, draws an identity
free of their tokens (the default `@qa.test` email domain contained one), guards
`pushMessages(withHidden: true).totalCount = 0`, and deletes the login and contact in Cleanup. The
declaration is `data.push.inbox.empty` in `test-data/models/push-messages.data-model.json`
(`lifecycle: STEP`, `executor: case`). A negative control confirmed the recipe: an account created
this way still had 0 messages after 20 s.

## GOLDEN RULE — the pattern and the incident

Cited from [`.claude/rules/test-data.md`](../../rules/test-data.md) §GOLDEN RULE, which states the rule
itself. This is how you satisfy it, and what it costs when you do not.

| Step | What | Example |
|------|------|---------|
| 1 | **Generator** reads the real source, emits a committed `*.generated.ts` | `scripts/maintenance/sync-design-tokens.mjs` → `scripts/lib/design-tokens.generated.ts` (`npm run tokens:sync`) |
| 2 | **Go all the way up the chain** — even a library's own defaults come from the pinned version, not from memory | Tailwind's default spacing is fetched from the exact `tailwindcss` version vc-frontend's `package.json` declares |
| 3 | **Drift guard as a CI gate** — re-derive and fail on mismatch | `npm run tokens:check` (same ratchet as `td:validate` / `scope:validate`) |
| 4 | **Never pass on an unreachable source** — exit non-zero, don't silently succeed | `tokens:check` exits `2` on network/checkout failure |
| 5 | **Docs must point at the constant, not restate it** — a number copied into an agent/skill/oracle file rots identically | `BL-UI-002` and `qa-design` reference `SPACING_GRID`, they don't list values |

**The incident.** `scripts/lib/measure-layout.ts` hardcoded a 14-value spacing grid `{0,4,8,…,96}` while
vc-frontend's real scale had **39** values. The UI kit's own `vc-button.vue` uses 10 px / 14 px padding,
so the canonical button "violated" our grid — run REG-2026-07-24-2121 emitted ~7 phantom `BL-UI-002`
failures and the runner concluded there was a "site-wide design-token issue" that did not exist.

Net effect of the pattern: a redesign surfaces as **one loud gate failure** instead of a wave of phantom
test failures.

## SECOND RULE — designing from the chain

Cited from [`.claude/rules/test-data.md`](../../rules/test-data.md) §SECOND RULE, which states the
falsifiability test and the divergence property. Three further clauses, then the worked example.

- **State the fixture's own limits where they exist.** If a link's question is not decidable from the
  seeded state, say so at the fixture — in the spec module's rationale and in the case's
  `Preconditions` — rather than letting a green case imply an answer it cannot give.
- **Constrain live-discovery on every dimension the feature is sensitive to.** `live-discover` is the
  right default for identity ([`live-discovery.md`](live-discovery.md)), but it selects on
  availability, not on suitability. Discovering "any two buyable products" for a money-summing surface
  will eventually hand you one priced in EUR and one in USD. Pin currency, price shape, stock and
  catalog scope when the feature reads them; leave them free when it does not.
- **Seed through the mechanism where the mechanism is what is under test.** An entity written straight
  into storage bypasses the very handler the chain depends on. An API-shaped seed is correct for
  *arranging* a precondition and wrong for *proving* the link that arranges it — the journey case
  places a real order.

**Worked example — Loyalty Missions (VCST-5320/5346).** The fixture set was large, carefully documented
and correct against every existing guard: 2 042 lines of spec module, no committed GUIDs, overlay
write-back per env, its own `td:validate:cfg`-style drift guard and unit tests. It was designed from the
**screens** — fixtures that render a partial card, a completed card, a zero-target card, a zero-reward
card. Two consequences followed directly:

1. Its seeded orders were flat $30 with no shipping, tax or discount, so the central mechanism
   question — *does an `OrderValueGoal` accrue `order.Total` or merchandise value?* — was **not
   decidable from the data**. The exploratory report had to record it in as many words: *"the only
   in-window orders were API-seeded at exactly $30 … `$30.00 spent` is consistent with both
   readings."* The defect was ultimately found by reading source, not by any of 127 cases.
2. Its featured-SKU targets were live-discovered with no currency constraint, so the modal was seeded
   with a €455 row and a $25 row. That produced a mixed-currency subtotal finding which was filed and
   then **rejected** — reviewer time spent on an artefact of the fixture rather than on the feature.

A fixture set can be immaculate by every rule in the policy and still test nothing. Design it from the
chain.

## Why hardcoded fixtures rot

- Catalogs are re-seeded → product IDs change → tests silently fail or skip
- B2B orgs are re-created → contact/user/role IDs change
- Virtual-catalog root IDs migrate (the active root moved on 2026-04-30)
- Prices, coupon codes, and addresses get reseeded with each sprint

`@td()` indirection means the alias is stable; the CSV row gets updated when the underlying data
changes, and every consumer follows automatically.

## When you must add a hardcoded value

You should not. If you genuinely cannot resolve via `{{VAR}}` or `@td()`:

1. Add a new alias entry to [`test-data/aliases.json`](../../../test-data/aliases.json) pointing to a CSV row that holds the value
2. Or use the inline `@td(file, filter, column)` form for one-off lookups (see [`test-data/README.md`](../../../test-data/README.md) §Direct form)
3. Run `npm run td:validate` to confirm resolution
4. If neither works, the value is environmental — promote it to `.env` and reference as `{{VAR}}`

A literal in a Steps/Test_Data column without one of these resolvers is a review failure (see
`/qa-review-tests` Dimension 5 — Data Validity; Dimension 6 is BL/ECL Coverage + Requirement
Traceability).

## Large fixtures — generate, never commit

A binary under `test-data/` stays in every clone forever, even after it is deleted. So a fixture
over **1 MiB** is not committed: a script writes it, an npm `td:gen:*` script runs that script, and
`.gitignore` keeps its output out of git. `npm run td:validate` **DV-026** fails a `test-data/` binary
in git over the limit; what counts as text is git's own detection, and text is exempt because git
stores its changes as small deltas.

- **Generate what only its shape matters for.** A file that tests a size limit, a type guard or an
  overwrite carries no information a script cannot recreate. Make the bytes deterministic (fixed-seed
  PRNG) so every machine and CI get the same file, and incompressible when the SIZE is under test —
  a solid-colour PNG deflates to a few KB and stops testing the limit.
- **Existing generators:** `npm run td:gen:uploads` (`scripts/test-data/gen-upload-size-fixtures.mjs`:
  suite 072b's size probes; its `OUTPUTS` lists the files) and `npm run td:gen:cms-uploads`
  (`gen-cms-upload-fixtures.mjs`: suite 060c's asset-library images).
- **The case names the generator** in its Preconditions (`generated once via 'npm run td:gen:uploads'`), and
  the regression pre-flight (`regression:plan --preflight`, `scripts/regression/requirements.ts` `GENERATORS`)
  flags a run whose cases name a generated file that is not on disk, with the command that writes it. The
  pre-flight writes nothing itself; a case that runs without its file is recorded BLOCKED with that reason.
  A new generator registers there by exporting `OUTPUTS`.
- **A real asset the seeders upload** (a brand banner, a category image) stays committed and small.
  If one ever needs to exceed 1 MiB, resize it before committing rather than raising the limit.

## Canonical references (single sources of truth)

- **[`live-discovery.md`](live-discovery.md)** — decision tree, JS + CSV-runner recipes, anti-patterns, parallel-run isolation
- **[`skills/qa-postman/test-data-fixtures.md`](../../skills/qa-postman/test-data-fixtures.md)** — `@td()` resolver contract, fixture directory layout, account/catalog/address conventions
- **[`test-data/aliases.json`](../../../test-data/aliases.json)** — alias registry (`_meta.version` is the contract version)
- **[`test-data/README.md`](../../../test-data/README.md)** — directory layout and seed-results index
- **[`scripts/lib/test-data-resolver.ts`](../../../scripts/lib/test-data-resolver.ts)** — `@td()` resolver implementation (CSV-backed + inline aliases)
- **[`scripts/lib/live-discover.ts`](../../../scripts/lib/live-discover.ts)** — typed xAPI discovery primitives (catalog root, products, addresses, cart, coupons)
- **[`scripts/lib/random-data.ts`](../../../scripts/lib/random-data.ts)** — zero-dep random generators (emails, org names, SKUs, quantities, comments)
- **[`scripts/test-data/validate-td-refs.ts`](../../../scripts/test-data/validate-td-refs.ts)** — STATIC validation (`npm run td:validate` — every `@td()` resolves + flags hardcoded GUIDs)
- **[`scripts/seed-data/reconcile-test-data.mjs`](../../../scripts/seed-data/reconcile-test-data.mjs)** — LIVE reconciliation (`TEST_ENV=<env> npm run td:reconcile` — catalog root exists, `.env.{ENV}` roles have accounts, B2B users are org-scoped, no password literals in committed CSVs)
- **[`scripts/lib/user-roles.mjs`](../../../scripts/lib/user-roles.mjs)** — canonical test-user ROLE → `.env.{ENV}` var registry; consumed by the user seeders + `td:reconcile`
- **[`knowledge/api/graphql-test-cases-runner.md`](../api/graphql-test-cases-runner.md)** — runner-native CSV grammar where `@td()` and `[GQL-CAPTURE]` are consumed natively
- **[`knowledge/api/graphql-schema.md`](../api/graphql-schema.md)** — schema reference; verify field names before authoring queries that consume `@td()` values or `live-discover` recipes

`scripts/seed-data/` is organized into per-domain subfolders (`catalog/`, `products/`, `b2b/`,
`orders/`, `loyalty/`, …); the orchestrator `seed-bootstrap.mjs` + `reconcile-test-data.mjs` + legacy
`seed-test-data.js` stay at the `seed-data/` root.

## Rules that codify no-hardcode

- Use `test-data/` for test data; avoid hardcoding in CSV `Test_Data` columns
- GOLDEN RULE: no hardcoded IDs/SKUs/emails/prices/order-numbers/paths
- Never assert exact prices, section titles, or URL path segments tied to catalog data
- `@td()` is real; `scripts/lib/test-data-resolver.ts` + `test-data/aliases.json`
- Verify the underlying record's field value before filing a "wrong field mapping" bug
- Never hardcode passwords in agent prompts; agents read `.env` at runtime

## Where this rule is enforced

| Skill / Agent / File | How it enforces |
|----------------------|-----------------|
| [`/qa-test-cases-generator`](../../skills/qa-test-cases-generator/SKILL.md) | "Always resolve test data, never hardcode" rule + Step 5 self-review check |
| [`/qa-checklist`](../skills/qa-checklist/SKILL.md) | Cross-Skill References section + checklist items resolve entities via `@td()` |
| [`/qa-postman`](../../skills/qa-postman/SKILL.md) | [`test-data-fixtures.md`](../../skills/qa-postman/test-data-fixtures.md) + Mistake #14 in [`common-mistakes.md`](../../skills/qa-postman/common-mistakes.md) |
| [`/qa-api`](../skills/qa-api/SKILL.md) | "Test Data — Resolve via `@td()`, Don't Hardcode" section |
| [`/qa-seed-data`](../skills/qa-seed-data/SKILL.md) | Seed runs write runtime GUIDs to `aliases.<env>.json` (all envs); `td:validate` (static) + `td:reconcile` (live, per env) are the post-seed gates |
| Per-domain drift guards | `npm run td:validate:b2b` (`validate-b2b-data.mjs`) + `td:validate:cfg` (`validate-configurable-data.mjs`) + `td:validate:standard` (`validate-standard-data.mjs`) — fail if a runtime GUID sits in a committed CSV, and (cfg) if CSV business fields drift from `SPECS`, and (standard) if a discovered fixture / `SPEC_OVERLAYS` key is incoherent with the CSVs, if a committed `product_slug`/`storefront_url` no longer matches the seeder's own slug rules or stops being store-relative, if a `price_eur` would be silently dropped at seed time, if a `seeded=true` row still carries a stale `"Template only — NOT seeded"` recipe, if any committed `.env.*` layer's non-empty fixture `*_SKU` disagrees with its CSV row, or if a `DISCOUNT_RATIO_FIXTURES` row stops yielding its EXACT raw discount ratio / stops sitting on the 4-decimal rounding midpoint (VCST-5691: a one-cent price edit silently turns PRICE-065/PRICE-066 into vacuous passes, and the ratio must be re-derived in integer cents because float subtraction makes 200.00 - 175.31 = 24.689999999999998 and rounds the wrong way). New seeders SHOULD add a matching `td:validate:<domain>` guard (see the "Authoring rule for ANY new seeder" above). Also `npm run td:validate:sales-rep-stats` (`sales-rep/validate-sales-rep-stats-data.mjs`) — guards the Sales Rep **statistics** fixtures: the shaped top-seller order's line arithmetic and that its `by-units`/`by-revenue` rankings still DIVERGE (BL-SR-008), that each owned alias is registered with an empty `id` + the spec's business key, no GUID leak, that every spec'd org is pinned in `b2b/organizations.csv`, and that the `buildStatisticsWindows()` model (Monday-start week; `prevMonth`/`lastYear` = the same **day-span**) has not drifted. And `npm run td:validate:sales-rep` (`sales-rep/validate-sales-rep-data.mjs`) — guards the Sales Rep **rep** fixtures (`sales-rep/sales-reps.csv`): the exact column contract, no runtime GUID / password literal in the committed CSV (the three id columns must be EMPTY), one CSV-backed alias per row wired `id`→`contact_id`, unique keys + the `agent-test-*@example.com` sweep convention + `full_name == "first last"` (the seeder looks reps up BY full name), every served org pinned in `b2b/organizations.csv`, and the VCST-5367 saved-layout invariants: `SR_REP_LAYOUT` exists/seeded/serves ≥2 distinct orgs, and the **disposable-layout allowlist stays exactly `[SR_REP_LAYOUT]`** so a seeder can never wipe `SR_REP_PRIMARY`'s never-saved layout baseline (plus the preference-name model: current `Layout.{salesRep scope}[.{storeId}]` and legacy `SalesRepLayout.{scope}[.{storeId}]`, both swept). And three guards whose job is specifically to stop a fixture becoming VACUOUS — able to pass while testing nothing: `npm run td:validate:wishlists` (`wishlists/validate-wishlist-data.mjs`, VCST-5705) asserts the two-store wishlist fixture still names TWO different stores, TWO different products and TWO differently-named lists, keeps its password as a `{{VAR}}`, derives both storefront urls, and leaves `store_a_id`/`store_b_id`/the contact/user/wishlist ids BLANK in the CSV (a store id is per-env, so committing one is the same class of bug as committing a GUID) — plus it FAILS if the seeded overlay ever shows both wishlists in one store; and `npm run td:validate:variation-stock` (`inventory/validate-variation-stock-data.mjs`, VCST-5546) asserts the variation SKU is distinct from its master, that the two stock quantities DIVERGE (equal quantities make "its own record, not the master's aggregate" unfalsifiable), and that the fixture stocks the `store_role=main` fulfillment center rather than an arbitrary one; and `npm run td:validate:compare` (`compare/validate-compare-data.mjs`, VCST-5735) guards the `/compare` tab + characteristic fixtures: that `PROD_MOQ` and `PROD_PACK` share ONE tab and still DIVERGE on minQuantity / packSize / maxQuantity / stock **after** xAPI rounds a minimum up onto the pack grid (two stored minimums that round to the same multiple make the compare columns agree, so the divergence would exist only in the database); that both formatted-string collisions keep RAW values that differ (`differs` is computed over FORMATTED strings, so equal raw values make that defect untestable); that the nested pair stays depth-1-vs-depth-2 under a **same-named** parent (renaming either category silently removes the two-tabs-one-label collision); that Group A still exceeds the five-per-category compare limit; and the ordinary hygiene — CSV mirrors the spec module, `platform_id` committed BLANK, every alias wired `id` ← `platform_id` so the `syncEnvAliases` writeback is not a silent no-op. And `npm run td:validate:sales-rep-docs` (`sales-rep/validate-sales-rep-docs-data.mjs`) — guards the VCST-5730 shared **document library** fixtures: the `sales-rep/document-reps.csv` column contract with `contact_id`/`user_id` EMPTY and every password cell a `{{VAR}}` token, and — for the 12 documents whose single source of truth is `sales-rep-docs-specs.mjs` (the file BYTES are part of each fixture, so there is deliberately NO CSV mirror) — that the **content-type / extension coverage set is intact**, that the document COUNT still makes *page size* and *page size + 1* reachable at every `PAGE_SIZES` entry (a fixture deleted as "redundant" silently makes the paging cases unfalsifiable), that categories ≥2 and pinned ≥1, that the unicode-with-spaces / ~3 MB / unknown-extension / blank-display-name special cases still exist, and that the **read/write permission matrix** holds — one rep with `sales-rep-documents:read` and one with `:write` but NOT `:read`, without which the deployed read-gate disjunction (`Administrator OR :read OR :write`) cannot be falsified. It also enforces the role model the module imposes: `role_name` must be a GRANTING role (`POST /api/sales-rep` silently substitutes one otherwise) and `extra_role_name` must NOT be (the module strips and re-adds granting roles on every reseed). |
| Barcode search fixtures (VCST-2945) | `npm run td:validate:barcode` (`catalog/validate-barcode-data.mjs`, spec `catalog/barcode-specs.mjs`, seeder `seed:barcode`) — fails if the fixture set stops being discriminating (a GTIN held by more than one product outside the shared trio, the full-text decoy losing G from its name, the MPN variation gaining stock or losing its parent, the mixed-case value losing its case or its non-matching prefix, `valueFlipped` not inverting every letter, the stale-field value leaving its dedicated product), if a `BARCODE_*` alias in `aliases.json` drifts from the spec or carries a runtime id, or if a committed barcode PNG's `barcode-value` tEXt stamp no longer equals the value its alias names. The seeder itself refuses to touch the shared store: it fingerprints `STORE_ID` before and after and fails on any change. It also fails a seed that leaves ghost index documents (index count for the name stem ≠ live products, or the shared-GTIN facet bucket ≠ totalCount), and teardown purges the index documents of the products it deletes. |
| Buyer dashboard statistics (VCST-6078) | `npm run td:validate:buyer-dashboard` (`orders/validate-buyer-dashboard-data.mjs`, spec `orders/buyer-dashboard-specs.mjs`, fixture `test-data/orders/buyer-dashboard.json`, seeder `seed:buyer-dashboard`). Fails when a declared expectation stops equalling what the orders give, or a distinction collapses: the STATS comparison must move count and revenue in OPPOSITE directions (neither 0, ±100% nor null), the flag-cancelled / status-"Cancelled" / prototype / off-org orders must exist, every total distinct; LARGE AOV ≥ 1,000,000 and ≠ total; EUR converted ≠ nominal sum; TWOSTORE and NOORG scoping must change the figure; UNCFG keeps an excluded and a counted order; LAYOUT is the ONLY `layoutDisposable` buyer and holds New / Processing / Completed / Cancelled orders with one status repeated. Also: no GUID/timestamp in the fixture, one JSON alias per buyer (`seed: seed:buyer-dashboard`) with resolving paths, and the seeded overlay's prev wave strictly before its cur wave. `createdDate` is server-assigned, so the expectations are day-bound (re-seed with `--refresh`). |
| Orders date-range filter buyer (VCST-5097) | `npm run td:validate:order-date-filter` (`orders/validate-order-date-filter-data.mjs`, spec `orders/order-date-filter-specs.mjs`, fixture `test-data/orders/order-date-filter.json`, seeder `seed:order-date-filter`). Fails when the multi day drops below 2 orders, the single day is not exactly 1, or the two counts become equal; on a GUID/date in the fixture; on an alias path that does not resolve. Seeded state: each day group on ONE calendar day in every zone UTC-12..UTC+14, groups >= 24 h apart and in the declared month relation. `createdDate` is server-assigned, so the two days are real seed days, one group per run (`status: pending` + `nextRunFrom` until the second run). |
| White labeling | `npm run td:validate:white-labeling` (`white-labeling/validate-white-labeling-data.mjs`, spec `white-labeling/white-labeling-specs.mjs`, seeders `seed:white-labeling` + per-run `seed:white-labeling:disposable`). Fails when the enabled-but-EMPTY organization fills a branding column or loses its distinct Approved maintainer and employee, an upload asset in `white-labeling/test-assets.csv` is not the format its row claims or two assets share one logo/favicon accept pair, the disposable record stops being DISABLED behind a maintainer, `STORE_WITHOUT_WL` gets a committed id, or a GUID / absolute URL / image URL sits in a committed white-labeling CSV (image URLs are read back from the live record into `aliases.<env>.json`). Records have no REST delete: a disposable round leaves its record(s) disabled. |
| Large binary fixtures | `npm run td:validate` DV-026 (`scripts/test-data/validate-td-refs.ts`) — fails any committed `test-data/` file over 1 MiB that is not text. Generate it instead (§Large fixtures). |
| Product subscriptions (VCST-6507) | `npm run td:validate:subscriptions` (`subscriptions/validate-subscriptions-data.mjs`, spec `subscriptions/subscriptions-specs.mjs`, per-run creator `seed:subscriptions` — runs under tsx so buyers resolve through `graphql-auth.ts` `resolveRole`). Fails when a `@td(SUBS_FX_*)` in suites 126/127/050p names an unregistered alias or field, a card alias drifts from `CARDS` or two cards share a last 4, the expired card's add-card parameters lose their FUTURE expiry (the refusal must be the number's rule, not the date), a runtime GUID is committed, or the seeded overlay collapses a distinction (GROUP_A/B on different cards, OTHERCARD on the same card, two product aliases on one product, OWN_PRODUCT on a shared product, non-increasing due dates). Every SUBS_FX_SUB_* is a SCENARIO: minted fresh per run through the storefront xAPI chain; `--teardown` only CANCELS what the overlay names. |
| Category images | `npm run td:validate:category-images` (`catalog/validate-category-images-data.mjs`, spec `catalog/category-images-specs.mjs`, seeder `seed:category-images`). Fails when `test-data/catalogs/category-images.csv` maps a file missing from `test-data/uploads/categories images/`, uses an unsupported extension, maps one file or one category name twice, or commits a GUID. Categories are resolved by name per env. |
| Brands | `npm run td:validate:brands` (`catalog/validate-brands-data.mjs`, spec `catalog/brands-specs.mjs`, seeder `seed:brands`, wired into `seed:bootstrap`). Fails when `test-data/catalogs/brands.csv` has an empty cell, a brand code that is not a slug, a non-boolean `featured`, markup in a description, a logo/banner missing from `test-data/uploads/brands/`, a duplicate code/name/file, or a GUID. Source: vc-sample-data B2B store Brands catalog (VCST-3286). Additive: brands the env's own brand catalog already carries are left alone, and on an env-owned catalog only brand categories + asset files are written (store settings, `Featured`, menu: owned catalog only). Teardown marker = category code `AGENT-TEST-SEED-BRAND-*` (keeps `td:reconcile` [7] green) or an image url in `catalog/agent-test-brands/`; teardown also purges the deleted categories' index documents and counts any left as residue. |
| GA4 markup product lists (VCST-6017) | `npm run td:validate:ga4-lists` (`analytics/validate-ga4-lists-data.mjs`, spec `analytics/ga4-lists-specs.mjs`, seeders `seed:ga4-lists` + `seed:cms-pages:ga4`) — fails if a list stops exceeding its storefront window (related ≤ carousel per-view, variations ≤ one page, saved-for-later ≤ its Show-more step), if a Page Builder block loses its own pool group (two blocks fed by one group, or a page block using a cart/related group), if a product-rendering block type, the titled/untitled carousel pair or the below-the-fold block disappears from `PB_GA4_PRODUCT_LISTS`, and — on every committed overlay that carries them — if the seeded related / cart / saved-for-later / recently-browsed sets stop being disjoint |
| OTP sign-in fixtures (VCST-5748) | `npm run td:validate:otp-signin` (`auth/validate-otp-signin-data.mjs`, spec `auth/otp-signin-specs.mjs`, seeder `seed:otp-signin`) — fails if the trusted/foreign store pair stops disagreeing, if an account is not one of ours, or if the admin/manager shapes drift |
| MFA-by-email creator (VCST-5904) | `npm run td:validate:mfa` (`auth/validate-mfa-fixtures-data.mjs`, spec `auth/mfa-fixtures-specs.mjs`, creator `auth/mfa-fixtures.mjs` — `td:mfa` / `td:mfa:signin-proof` / `td:mfa:teardown`). A CREATOR, not a seeded pool (§FIFTH RULE: code, ticket, wrong-code window and lockout are per-sign-in state), on its own `AGENT-TEST-MFA-<runId>` store so `StoreMode` never touches a shared store. Fails if a kind stops differing from its sibling in the property it discriminates or differs from it in any other field not declared in its `allowedConfounds` (with a reason), if the baseline stops being MFA-eligible, if an address leaves `@example.com` or the prefix leaves `AGENT-TEST-`, or if the creator gains a write to the global `MultiFactorAuthentication.Enabled` or a literal password. With global MFA on the admin password grant itself is challenged — pass `VC_ADMIN_REFRESH_FILE` (an admin refresh token, rotated and re-minted) or a pre-minted bearer as `VC_ADMIN_TOKEN`; teardown reads a per-run ledger back by GET |
| Passkey sign-in accounts (VCST-6121) | `npm run td:validate:passkey` (`auth/validate-passkey-data.mjs`, spec `auth/passkey-specs.mjs`, seeder `seed:passkey` / `seed:passkey:verify` / `seed:passkey:teardown`). Disposable accounts only — passkeys are created IN-STEP by the cases (§FIFTH RULE: a virtual authenticator dies with its browser context). Fails if the multi-org buyer stops having two DIFFERENT orgs or its lockable org gains another of our members, if a back-office account becomes a Customer or an Administrator, if the operator role gains a permission besides `loginOnBehalf`, if a Customer gains a global role, if an account leaves the `agent-test-pk-` prefix, or if a runtime id lands in the base. Re-seed re-arms (unlock, memberships unlocked, password re-set, leftover passkeys deleted through xAPI as the account) |
| MCP back-office accounts (VCST-6155) | `npm run td:validate:mcp-security` (`platform/validate-mcp-security-data.mjs`, spec `platform/mcp-security-specs.mjs`, seeder `seed:mcp-security [-- --verify]` / `seed:mcp-security:teardown`). Four Manager accounts — `MCP_OPERATOR` (the stand-owned "IT Platform Operator" role, READ and checked, never written or deleted), `MCP_APPROVER`, `MCP_MANAGER`, `MCP_NOROLE`. Fails if the operator gains `mcp:approve`/`mcp:manage`, if any account but the operator holds a System Operations tool permission, if the approver and the manager share `mcp:approve` or `mcp:manage`, if `MCP_NOROLE` gains a role, if two fixtures become one user, if one becomes an administrator, or if a runtime id lands in the base. The seeder fails on a drifted shared role and skips where the MCP permissions are not registered |
| Payment-permission back-office accounts (VCST-7086) | `npm run td:validate:payment-security` (`platform/validate-payment-security-data.mjs`, spec `platform/payment-security-specs.mjs`, seeder `seed:payment-security [-- --verify]` / `seed:payment-security:teardown`). Three Manager accounts, each with its own global AGENT-TEST role — `PAY_NOPERM` (store:* incl. update, no payment:*), `PAY_READONLY` (+ `payment:read`), `PAY_EDITOR` (`payment:read` + `payment:update`, NO `store:update`) — for suite 034 STORE-070/071. Fails if `PAY_NOPERM` gains a payment permission or `PAY_READONLY` loses `payment:read`, if `PAY_READONLY` gains `payment:update` or loses `store:update`, if `PAY_EDITOR` gains `store:update` (then "Save follows payment:update, not store:update" is undecidable), if two fixtures share a user or role, if one becomes an administrator, or if a runtime id lands in the base. The seeder skips where `payment:read`/`payment:update` are not registered |
| Standing back-office RBAC accounts (sprint 26-24: ORDA-126, STORE-076..078, VCST-7107) | `npm run td:validate:rbac` §5–§6 (`platform/validate-backoffice-rbac-data.mjs` → `platform/backoffice-rbac-specs.mjs`, seeder `seed:rbac -- --only <ALIAS> [--verify]`, teardown explicit only `seed:rbac:teardown -- --only <ALIAS>`). STANDING fixtures — no `AGENT-TEST-` prefix (`standingNameProblems`), one role each: `ORD_READONLY_USER` (exactly `order:read`), `STORE_SCOPED_ADMIN` (`store:read` + `store:update` scoped to the dedicated own store; the foreign store is the divergent pair), `ORD_MANAGER_USER` / `ORD_MANAGER_SCOPED_USER` (`order:read` + `order:update`, global vs `OrderSelectedStoreScope`) with the status orders `ORD_MANAGER_ORDER` / `ORD_SCOPE_ORDER_IN` / `_OUT`, each OWNED by the manager that probes it (x-order reaches only an own or own-organization order). Fails if a role gains a permission or loses its scope, own = foreign store, an order changes owner or store, global and scoped stop disagreeing on the same transition, a scoped order is expected to change on a stock build (x-order honours no store scope by default), an alias names `email_env` (the GraphQL runner would demand an unset var), or a runtime id lands in the base. `--verify` reads every role back and proves the boundary live; the VCST-7107 probes report UNPROVEN on an XOrder build without the fix (`xorderHasVcst7107`) |
| `td:validate:org-loyalty` (`loyalty/validate-org-loyalty-data.mjs` → `org-loyalty-specs.mjs`) | VCST-5024 organization-mode loyalty (`Loyalty.LoyaltyBalanceCalculationMode`). A VACUITY guard first and a hygiene guard second, because every way this set can die is a one-cell edit that still seeds and still resolves: it FAILS when `ORG_LOY_A.earn_qty` stops DIVERGING from `ORG_LOY_B.earn_qty` (equal quantities collapse A+B, 2A and 2B onto one number, so a pooled outlet total becomes indistinguishable from a double-count of either member), when `ORG_LOY_LOCKED` stops being `membership_locked` (the org-mode authorization handler tests `Organizations.Contains(orgId)` with no status check — with no locked member there is nothing to refuse), when `LOY_PERSONAL_NOORG` gains an organization or joins the targeted group (it is the no-org actor for the read-path/spend-path asymmetry AND the mission's audience control), when the outlet stops holding exactly three members, and when the mission stops being `OrderCountGoal 1` + `UserGroupIsCondition` on the outlet group or its reward collides with a missions-e2e reward (which would make a balance delta unattributable). Plus the ordinary hygiene: no GUID / password literal in the committed CSV, all five aliases registered `_inline` with `_notes` and their runtime fields EMPTY in the committed base, and the **overlay-shadow** inverse (`missions-specs.overlayShadowProblems`). Live companions: `td:reconcile` **[11]**, which now probes `org_id`/`sibling_org_id` (`overlay-specs.mjs` `MEMBER_FIELDS`) so a torn-down-and-re-seeded outlet org cannot leave `@td(ORG_LOY_A.org_id)` pointing at a deleted org; and the seeder's own `validateSeededState`, which fails the SEED when the platform did not store the targeting group (`UserGroupIsCondition` is fail-closed and NOT trimmed) or when the funded balance is not strictly above the cheapest live PTS line. **Note for any loyalty caller:** vc-module-loyalty PR #17 MOVED the balance route to `/api/loyalty-program-operation-log/balance/user/{userId}` and added `/balance/organization/{organizationId}`; the legacy `/balance/{userId}` 404s, and callers that accept 404 read **0** for every account, silently. Resolve it through `loyalty-earn.mjs` `readLoyaltyBalance()`, which probes the live routes and falls back to the operation log. |
| `td:validate:multiorg-balance` (`loyalty/validate-multiorg-balance-data.mjs` → `multiorg-balance-specs.mjs`) | LOYORG-E2E-003 / suite 083e — the MULTI-ORGANIZATION loyalty pools (`MULTI_ORG_LOY_POOLS`, funded on `MULTI_ORG_TF_BR_ALT`). A VACUITY guard, and the gap it closes is the archetype: measured on vcst 2026-09-14 TechFlow, BuildRight and the account own user scope ALL read **0**, so the two readings either side of an organization switch agreed trivially, the case own Preconditions said to record *inconclusive*, and it BLOCKED twice running. Funding ONE organization does not fix it — a 0 read under the other is indistinguishable from the user-scope fallback, which is also 0. So all THREE must be non-zero and mutually unconfusable, and `divergenceProblems()` FAILS a triple in which any figure is equal to, an exact integer multiple of, the SUM of, or the DIFFERENCE of the other two (each of those makes one of the three modelled implementations — correct / leaking / wrong-fallback — produce another one observation). It grades BOTH the declared plan **and** the figures the last seed recorded in `aliases.<env>.json`, because balances EARN upward and can never be reset: an unrelated later run can push one pool onto an exact multiple of another long after the plan was last touched. Plus the alias contract (`fields{}` matches the spec exactly, every runtime field EMPTY in the committed base) and the ACTOR contract (`MULTI_ORG_TF_BR_ALT` still declares both organization ids + a `{{VAR}}` password and is still the FRONTEND-lane twin — the backend twin owns independent `OrganizationMembership` rows and must never be substituted). **Mechanism notes for any caller:** there is NO balance-write API, so the seeder places REAL, non-reversible orders and is idempotent only by FLOOR; attribution is `order.OrganizationId`, inherited from the `organization_id` claim on the token, so `placeEarnOrder` now takes a `cartName` + an `onCartReady` PRE-COMMIT GATE that refuses before the order exists (a reused "default" cart keeps the organization it was created under and silently funds the wrong pool); and a multi-org account cannot place an org-less order at all — an omitted `organization_id` falls back to the contact own organization, which is harmless only because a Customer-mode earn never copies it onto the ledger row. |
| Push Messages audience decidability | `npm run td:validate:push-audience` (`push-messages/validate-push-audience-data.mjs` -> the side-effect-free `push-audience-specs.mjs`) — STATIC, no network. A VACUITY guard in the `td:validate:wishlists` / `td:validate:variation-stock` family. It FAILS when the seeded two-level company tree or the login gate stops DISCRIMINATING: the three outcomes for the parent company (correct 3 / non-recursive 1 / login-blind 4) must stay pairwise DISTINCT, the child must stay a strictly smaller non-zero control, and the Employee must keep BOTH a login and its position OUTSIDE the tree. Why it is needed: a stock env has 61 organizations and ZERO with a parent, and its single Employee holds no security account, so "adding a company includes the companies under it" and "All registered customers (`membertype:Contact`) excludes an Employee holding a login" are both unfalsifiable there — a right and a wrong implementation produce the identical observation. Flatten the tree, give the login-less contact a login, or drop the second child contact and the cases built on it become vacuous passes; the guard is what stops that silently. It also enforces the ordinary hygiene (every alias declared `_inline` in the committed base with EMPTY `id`/`platform_id`, business key in sync with the spec, password a `{{VAR}}` token, `AGENT-TEST-PUSH` / `agent-test-push-` sweep prefixes). LIVE companion: `npm run seed:push-audience:verify`, which drives the feature's own `POST /api/push-message/preview-recipients` and prints the ACTUAL counters. |
| Variant-picker PDP (A11Y-VCP-001) | `npm run td:validate:variant-picker` (`products/validate-variant-picker-data.mjs` → `variant-picker-specs.mjs`, seeder `seed:variant-picker`). STATIC. Fails when the layout value stops being exactly `B2C`, a picker group drops to one value, the Color × Size matrix becomes full (no unavailable option), prices repeat, a variation loses stock, or a label appears in both groups. |
| Locale↔slug collision category (L10N-ROUTE-001/002) | `npm run td:validate:locale-slug` (`catalog/validate-locale-slug-data.mjs` → `locale-slug-specs.mjs`, seeder `seed:locale-slug`). STATIC. Fails when the slug stops starting with a scanned locale code, gains the `seed-` prefix, has no record for the collision culture, or stops being a top-level route; the seeder adds the live check that every store language has the same slug. |
| Scope-chip category pair (SRCH-025) | `npm run td:validate:scope-chip` (`catalog/validate-scope-chip-data.mjs` → `scope-chip-specs.mjs`, seeder `seed:scope-chip`). STATIC. Fails when the pair stops being one top-level parent + one child under it, a name outgrows `MAX_LABEL_CHARS` (the chip would leave its 5rem minimum), the two names stop diverging or one contains the other (the case's "settled chip contains the parent name" would pass on the child's chip), a code leaves the `AGENT-TEST-SEED-` family (the teardown handle — the display names are too short to carry a prefix), a url stops being derived from the slugs, or a runtime id lands in the CSV. The seeder adds the live checks: listed top-level with the child under it, both urls resolve via `slugInfo`, and the parent is strictly the shortest-named top-level category with a child in every store language. |
| Credential-declaration guard | `npm run td:validate:credentials` (`scripts/seed-data/validate-credentials.mjs` + the side-effect-free `credential-specs.mjs`) — STATIC, no network. Fails when a **destructive** fixture (a lockout/abuse role, `DESTRUCTIVE_ROLE_KEYS`) shares its account with a shared happy-path fixture, and warns when one account is declared with **two different password vars** across the credential registries (a committed CSV `{{VAR}}` cell vs a `user-roles.mjs` `passwordVar`). Both classes silently BLOCK whole suites: the account can only hold one password, and a lockout run locks every other consumer out. A contested account additionally has its password reconciliation **disabled** by the seeders (`user-provision.mjs` `contestedPasswordEmails`) so two seeders can't overwrite each other. Live companion: `td:reconcile` [10] Auth drift. |
| Overlay GUID liveness | `TEST_ENV=<env> npm run td:reconcile` check **[11]** (+ the side-effect-free `scripts/seed-data/overlay-specs.mjs`) — the committed `aliases.<env>.json` overlay is probed against `GET /api/members/{id}`, so a fixture that was torn down and re-seeded (new GUID) can no longer leave `@td(ALIAS.id)` pointing at a **deleted** entity. That failure mode is silent: the assertion just never matches and the case reads as a product bug. Scope is an explicit **member-only allowlist** — security-account ids are excluded because this platform has no reliable by-GUID account lookup (`GET /users/{guid}` → 200 + `null`; the users search ignores an `ids` filter), and probing products/pricelists/config-sections with the member endpoint would manufacture ~90% phantom failures. |
| Store required defaults | `TEST_ENV=<env> npm run td:reconcile` check **[13]**, and the cheap standalone pre-flight **`npm run td:reconcile:store`** — both call the side-effect-free `scripts/seed-data/store/store-defaults-specs.mjs`. A store missing `defaultCurrency` / `defaultLanguage` / `url` is a **broken storefront**, not a feature bug. It lives in `td:reconcile` rather than a `td:validate:store` because that family is STATIC (committed fixtures, no network) and a null on a live store is ENV STATE. Created after 2026-08-27, when suite `075d`'s store-toggle cases sent a PARTIAL `PUT /api/stores` — which **replaces** the entity — twice on vcst-qa (14:29:56Z, 16:48:29Z), nulling `defaultCurrency`/`defaultLanguage`/`url`/`secureUrl` on `B2B-store`; the second took the storefront down and nothing in the repo could see it, because every other check probes the entities the fixtures POINT AT, never the store they live in. It **names the store and the null fields**, gates only the store under test (`STORE_ID` + live `stores.csv` rows) so a dormant legacy store is not permanent noise, and also flags a default that is set but absent from its own `currencies[]`/`languages[]` (populated-but-unusable passes a null check). Repair values are **derived from live evidence** — the store's own recent orders' `currency`/`languageCode`, a single-entry list field, `FRONT_URL` for the env's own store — and are reported as **null with a reason** when the evidence is ambiguous; peer-store consensus is corroboration only and is NEVER promoted to a value (this env carries a live EUR store, so a modal value would confidently overwrite a correct one). Nothing is ever written. Safe companion: **`npm run store:set -- --name <Setting> --value <v>`** does the GET-merge-PUT of the FULL body (generalising the one implementation that always had it right — `setMissionsEnabled()` in `seed-loyalty-missions.mjs`) and refuses via `fieldsLostByWrite()` any body that would blank a required default. |
| Overlay-shadow guard — an ENV OVERLAY hiding an AUTHORED business key | `npm run td:validate:missions` check **[8s]** (`loyalty/validate-missions-data.mjs` → the side-effect-free `missions-specs.overlayShadowProblems()`, unit-tested in `scripts/unit/loyalty-missions-overlay-shadow.test.mjs`). The **exact inverse of that guard's [4]**, and a class no other gate in this repo can see. [4] asks "is a RUNTIME field empty in the committed base?"; [8s] asks "is a NON-runtime field — an authored business key — present in `aliases.<env>.json`?". The overlay wins field-by-field, so the shadow silently becomes what `@td()` returns; it still RESOLVES, so `td:validate` stays green (it proves refs resolve, **not** that they resolve to the right entity). **It cannot be repaired by re-seeding:** `writeEnvAliasOverride` merges per alias (`{...cur[alias], ...fields}`) and never deletes, so a seeder that has STOPPED writing a key can never remove what a previous generation of itself wrote — the shadow is permanent until the overlay key is deleted by hand. Measured 2026-09-08 on vcst: `MSN_PERSKU_PRODUCT_A/B` still carried `sku`/`name` from the generation that live-DISCOVERED its PerSku targets (`201482` PEPSI, `55557702` Xerox); the targets are CREATED now so those two fields moved to the committed base as business keys, and `@td(MSN_PERSKU_PRODUCT_A.sku)` resolved to `201482` while the mission's own `LoyaltyMissionGoalItem` pointed at `AGENT-TEST-MSN-TARGET-A` — 14 cases in suite `083c` addressed featured-SKU modal rows by a SKU the modal does not render. **Any seeder that migrated a fixture from live-discovered to authored owes its domain guard this check.** |
| Per-user fixture state must be reported WITH its owner | `npm run td:validate:missions` labels its declared-progress notes with the account they belong to (`PROGRESS_USER_ROLE` → its `emailVars`), because mission progress is per-user and that guard is STATIC — every percentage it prints is DERIVED from the spec, never observed. Measured 2026-09-08: two browser lanes signed in as `@td(USER_DEFAULT)` (`users/test-users.csv` USER-001 = `qa-user-01@…`) read 0% on every mission, while `PROGRESS_USER_ROLE` resolves the `USER` role to `USER_EMAIL` — a **different account**. The guard's `✓ clean` + its then-unlabelled "InProgress 75%" read as a contradiction and were reported as a provisioning failure; the fixtures were correct and a re-seed would have double-accrued the provisioning order. The generalisable rule: **a fixture whose state is per-user, per-org or per-store is not described by a value alone — quote the owner, or the number is unfalsifiable.** |
| Alias base guard (DV-021) | `npm run td:validate` — the **DV-021** scan in `scripts/test-data/validate-td-refs.ts` fails if the **committed base** `test-data/aliases.json` carries a runtime platform GUID baked into an `_inline` alias (they must live in the per-env `aliases.<env>.json` overlay). Allowlist = deterministic sentinel pins + pinned org `platform_id`s (derived live from `b2b/organizations.csv`) + a short documented env-constant list (the virtual-catalog root). Migrate offenders with `node scripts/test-data/migrate-inline-guids.mjs --apply`. |
| Fixture-shape guard (DV-022) | `npm run td:validate` — the **DV-022** scan in `scripts/test-data/validate-td-refs.ts` fails when a suite case binds `{{MULTI_ORG_USER_EMAIL/PASSWORD}}` **and** performs a per-org membership operation (`lockOrganizationContact`, `unlockOrganizationContact`, `changeOrganizationContactRole`, `organization-memberships/{id}/lock|unlock`, or the UI actions `Block user`/`Unblock user`/`Edit role`). Two multi-org fixtures look interchangeable but are not: `{{MULTI_ORG_USER_EMAIL}}` is an Approved contact with **many `contact.organizations` associations and ZERO `OrganizationMembership` rows** — correct for org-switcher and global-contact-status cases, but a lock/unlock/role-change has no membership row to act on, so the case silently tests nothing. Those need `@td(MULTI_ORG_TF_BR.email/.password)` (real membership rows in TechFlow + BuildRight). Deliberately keyed on membership **mutations**, not on any mention of `organization-memberships`, so a case that asserts the *absence* of a membership row (e.g. `027` `CUST-091`) is not flagged. Reviewed exception: add `DV-022-OK` to the row. |
| `td:validate:pb-shared` (`cms/validate-pagebuilder-shared-components-data.mjs` → `cms/shared-components-specs.mjs`) | VCST-4933 Page Builder SHARED COMPONENTS (`npm run seed:pb-shared`, teardown `seed:pb-shared:teardown`). A **block-type** guard first, because that is how this fixture family dies silently: a page authored via REST with the capitalised block type `"Text"` is accepted at HTTP 200, is indexed, resolves through `slugInfo`, and renders a COMPLETELY EMPTY content area with **zero console errors** — measured 2026-09-16 on `/agent-test-q5-plain` (6 × `Text`), where it was very nearly filed as a Critical product bug against the ticket under test. Only the LOWERCASE types have renderers (`title|text|image|predefined-product-list`), so the guard FAILS any fixture block outside that set. Second, a VACUITY guard over the divergences the model depends on: every section text must be DISTINCT (equal texts make a reorder, a dropped section or a partial expansion unobservable), the master page must keep ≥ 4 adjacent sections (a 3-section adjacent selection has to leave an unselected one whose ORDER is checkable), `SC_UNUSED` must reach usage **0** and `SC_USED` usage **> 0** (deletion is TERMINAL — the delete-succeeds and delete-blocked cases each consume their own component, so they can never share one), `SC_MULTI` must be used on ≥ 2 pages, and the A/B CONTROL page must reference **zero** components (it is what makes any "does not render" claim decidable). Third, the ROLE contract: seven back-office roles whose page-builder base is IDENTICAL and which differ ONLY on `builder:shared-components:{read,create,update,delete}` — if the base differed too, a 403 could not be attributed to the shared-components gate; exactly three are "all four minus one", one holds all four, one holds none, and one holds all four with a MISMATCHED `user.StoreId` (the BSC-3 control, whose uniform 403 is CORRECT behaviour, not a defect). Plus the ordinary hygiene: `AGENT-TEST-` prefixes, unique keys, no runtime GUID/32-hex component id in the spec or the committed content fixture, all 17 aliases registered, and passwords only as `{{PAGEBUILDER_SC_USER_PASSWORD}}`. Live companion: the seeder’s own `--verify`, which fails the run when a published permalink does not DELIVER rendering block types through the storefront `slugInfo`→`pageDocument` pair, when a component’s live `usageCount` disagrees with the usage DERIVED from the page fixtures, or when any of the seven accounts cannot obtain a token. |
| `td:validate:pb-legacy-members` (`cms/validate-pb-legacy-org-members-data.mjs` → `cms/pb-legacy-org-members-specs.mjs`) | VCST-6442 legacy duplicate-permalink READERS (`npm run seed:pb-legacy-members`, teardown `seed:pb-legacy-members:teardown`). Legacy pages are org-targeted (sometimes also group-targeted), and no test account belonged to their orgs, so `slugInfo` was null for everyone and the tie-break case was undecidable. The seeder adds ONE `agent-test-` member per PRE-EXISTING org and never writes the pages or the orgs. The org is resolved FROM the target pages, then cross-checked by name, because names are not unique on vcptcore. Guard: every target must be a ≥ 2-page tie, a group-targeted page's group must be declared on the contact, the two members must sit in DIFFERENT orgs, the aliases must be registered and GUID-free, and the password must be a `{{VAR}}`. Live companion: `--verify` (token 200, `me.contact.organizationId` equals the owning org, the tie still Published on the store). |
| `td:validate:cms-assets` (`cms/validate-pagebuilder-assets-data.mjs` → `cms/pagebuilder-assets-specs.mjs`) | VCST-5726 Page Builder ASSET LIBRARY (`npm run seed:cms-assets`, teardown `seed:cms-assets:teardown`, read-back only `-- --verify`). Root `<store Page Builder folder>/AGENT-TEST-VCST5726`, derived from `STORE_ID` — the folder the Asset Library shell roots at. A VACUITY guard over every divergence the run reads: P500 upload order (seeded shuffle) must differ from name order at both ends; MIXED must sort a non-image first and hold image count ≠ total; FOLDERS totalCount ≠ fileCount and > one page; DEEP ≥ 5 levels + ≥ 2 branches with the reference at the leaf; EMPTY 0 children; TPL names carry `{{=`; page-ref counts DERIVED from the page list must equal the declared ones, be pairwise distinct across the p500 assets and land on page 1, 2 and the last page at size 20. Live companion: the seeder's read-back, which compares GET /api/assets + POST /api/page-builder-assets/search counts and POST /api/page-builder-assets/references counts against the spec and exits non-zero on a mismatch (never writes an expected count it did not observe). |
| `td:validate:sales-rep-tasks` (`sales-rep/validate-sales-rep-tasks-data.mjs` → `sales-rep-tasks-specs.mjs`) | VCST-5732 + VCST-6077 Sales Rep TASK fixtures (`npm run seed:sales-rep-tasks`, teardown `seed:sales-rep-tasks:teardown`). A **VACUITY** guard first: it FAILS when the six group sizes (overdue / today / future / completed / canceled / dateless) stop being MUTUALLY DISTINCT (equal sizes let a filter wired to the wrong predicate return a plausible count and PASS), when any group empties, when the COMPLETION STRADDLE loses either direction (one completed task due TODAY *and* one due in the FUTURE — together they are the only thing proving completion outranks the date; both in the past would make "completed" and "past" one partition), when name order / due-date order / creation order stop being mutually different (a sort control that silently does nothing becomes undetectable), when the ONE shared calendar day (+7) stops carrying two tasks or any of the six deliberately EMPTY days after it (+8..+13) gains one (multi-task-day and empty-day indicators become indistinguishable), when priority/type start CORRELATING with the date group, or (VCST-6077) when a CANCELED row stops covering each leak direction (past / today / future) or no day carries ONLY canceled rows (the "no dot" oracle), the open DATELESS row disappears, the 00:00 / 23:30 browser-local and 23:30 America/New_York boundary rows stop discriminating a UTC day window, or no open row sits beyond any 7-week month grid. Second, the platform contract the server will not enforce for you: `type` is **NOT server-validated** (any string is accepted at HTTP 200 and then matches no filter), so the 8 legitimate `salesRepTaskTypes` values are asserted here; `priority` must stay within the server-validated High|Normal|Low. Third, the **relative-date** rule — every due date is a `dueOffsetDays` + `dueHourUtc` (or `dueLocal` + `zone`) offset recomputed at seed time, and a literal date in the spec fails the guard (a literal is a hardcode with a delay fuse). Fourth, the ordinary hygiene: every owned alias registered `_inline` with `_notes`, business fields matching the spec EXACTLY, runtime fields (`id`, `due_date`, `seeded_at`, `decays_at_utc`, `owner_rep_email`, `browser_tz`, every `SR_TASK_GROUPS_NY` count) EMPTY in the committed base, no GUID leak (DV-021), no credential literal in the spec module or the aliases, and `SR_TASK_GROUPS`'s count EXPECTATIONS (group sizes + chip arithmetic) equal to `countExpectations()` DERIVED from the spec rows — so a case reading `@td(SR_TASK_GROUPS.open_today)` can never assert a count the seeder does not create. **DECAY — the one thing no static guard can catch:** the due dates are wall-clock relative, and the browser classifies by its LOCAL day, so the "today" rows stop being today at the browser's LOCAL midnight (22:00Z for a CEST lane; the seeder writes the instant to `SR_TASK_GROUPS.decays_at_utc`) and every count silently goes wrong. The warning is carried in the seeder header, the spec header and every alias's `_notes` (the guard fails if `SR_TASK_GROUPS._notes` loses it), and **any suite asserting group membership or size must re-seed first**. ISOLATION is **per REP ACCOUNT**, never bare: tasks are private to their owner (a second rep reads `totalCount: 0`), so two suites on the same rep see each other's mutations. Transport is the SCOPED `/graphql/sales-rep` endpoint as the owning rep (`SALES_REP_EMAIL` in the committed `.env.<env>`; `SALES_REP_PASSWORD` per-env-suffixed in the gitignored `.env.local`) ; the two states that endpoint cannot produce use TaskManagement REST with the admin token — DATELESS via `POST /api/task-management` with `dueDate: null`, CANCELED via `POST /api/task-management/finish?id=…&completed=false` (JSON body `{}`) — and teardown stays on the rep endpoint, whose `deleteSalesRepTask` removes both. The browser zone is the seeding host's (lane configs pin no `timezoneId`) unless `BROWSER_TZ` overrides it. |
| `td:validate:sales-rep-demo` (`sales-rep/validate-sales-rep-demo-data.mjs` → `sales-rep/sales-rep-demo-specs.mjs`) | The sales-rep **DEMO** dataset (`npm run seed:sales-rep-demo`, teardown `seed:sales-rep-demo:teardown`), presentation-grade data that inverts the usual fixture contract: it carries deliberately NO `AGENT-TEST-` prefix, so the properties that replace the one-line keyword teardown are what this guard protects, and each fails SILENTLY when broken (the seed still runs, the data still appears, and the damage surfaces only in front of the audience the demo was for). Calls the spec module's own `demoProblems()` rather than reimplementing it — the seeder aborts on the same contract before any write, so this guard and the seeder can never disagree about "wrong". It FAILS on: any presentation leak (an `AGENT-TEST` string or a raw GUID in a name/email/summary a viewer can see), the two non-vacuity gaps (`DORG-CONTOSO` no longer served by both reps, so the multi-rep surface is undemonstrable; or two organizations sharing a `productSearch` phrase, so their order line items could not stay disjoint); a GUID literal in the spec module, the seeder, or a committed demo data file (runtime ids live in `test-data/aliases.<env>.json` only, DV-021) or the demo id ledger (`_demo_sales_rep_ledger`) committed into the base `aliases.json` instead of the per-env overlay; a missing `DEMO_DOCUMENTS[].sourceFile` under `test-data/uploads/` (WARN only — the seeder falls back to generated bytes); a demo buyer password passed to `resolvePassword()` as a literal instead of a `{{VAR}}` token; `EXCLUDED_PRODUCT_RE` failing to reject the `AGENT-TEST-*` products actually live in the catalog, or the seeder no longer calling `isDemoSafeProduct` at discovery; and the ledger key losing its `_` prefix, which is the only thing keeping `td:reconcile` check [11] from member-probing every order/file GUID the ledger holds and reporting a wave of false STALE rows. |
| `td:validate:returns-demo` (`orders/validate-returns-demo-data.mjs` → `orders/returns-demo-specs.mjs` → `test-data/orders/returns-demo/returns-demo.json`) | The returns **DEMO** dataset (`npm run seed:returns-family -- --profile demo`, or `npm run seed:demo` for every demo family). The dataset is the JSON fixture; the spec module only loads and derives it. Calls `demoReturnProblems()` (the seeder aborts on the same contract before any write) and FAILS on: an `AGENT-TEST`/`VCST-` string or GUID in any rendered field; a recipient not on `.example`; a return status missing from the lifecycle; a multi-line partial approval, an org with returns from two buyers, or an order with no return for a live walkthrough missing; returns holding more units than a line ordered; order numbers colliding with the sales-rep demo; a GUID in the fixture, spec or seeder; the `_demo_returns_ledger` in the base `aliases.json`; a literal buyer password; `seed-demo.mjs` listing returns before sales-rep; a committed ledger order without its `DEMO-RET` marker. Reason codes and the window are NOT checked statically — they are the live store's, and the seeder checks them against `returnReasons` / `returnPolicy` before writing. |
| `td:validate:missions-demo` (`loyalty/validate-missions-demo-data.mjs` → `loyalty/missions-demo-specs.mjs` → `test-data/loyalty/missions-demo/missions-demo.json`) | The loyalty-missions **DEMO** dataset (`npm run seed:missions-family -- --profile demo`, or `npm run seed:demo`). The dataset is the JSON fixture; the expected progress per (buyer, mission) is DERIVED from its orders and the seeder polls live until it matches. FAILS on: an `AGENT-TEST`/`VCST-` string or GUID in a mission name, description or order number; a banner that is not the artwork for its goal type; a window not open now; a card state (Completed / InProgress / NotStarted) that no buyer reaches; a goal type, an ending-soon (≤ `DANGER_THRESHOLD_DAYS`) or an open-ended mission missing; no buyer with nothing started, or none with two rewards; order numbers colliding with the sales-rep or returns demo; a GUID in the fixture, spec or seeder; the `_demo_missions_ledger` in the base `aliases.json`; `seed-demo.mjs` listing loyalty-missions before returns. |
| `seed:sales-rep-perf` (`sales-rep/seed-sales-rep-perf.mjs` → `sales-rep/sales-rep-perf-specs.mjs`) | VCST-5755 AC-5 **performance** dataset: dedicated `SR_REP_PERF` + 15 `AGENT-TEST-SR-PERF-ORG-NN` orgs + `--count N` rep-created `AGENT-TEST-SRPERF-NNNNNN` orders. No static drift guard (no committed fixture rows — every order is generated from the spec); the discriminating-power guard is `datasetShortfalls()`, which the seeder runs BEFORE writing and refuses on (orgs unequal, all statuses + `IsCancelled` present, top sellers by-units ≠ by-revenue). Opt-in only — deliberately NOT in `seed-bootstrap.mjs`. Teardown `seed:sales-rep-perf:teardown` (batched, restartable). |
| `td:validate:sr-bulk` (`sales-rep/validate-sales-rep-bulk-data.mjs` → `sales-rep/sales-rep-bulk-specs.mjs`) | **Bulk-volume** dataset on the plain rep `SR_REP_PRIMARY` (`npm run seed:sales-rep-bulk`, teardown `seed:sales-rep-bulk:teardown`): two dedicated orgs `AGENT-TEST-SR-BULK-ORG-01/02` the rep is added to, and `AGENT-TEST-SRBULK-NNNNNN` rep-created orders. Fails when the LARGE org drops below 1000 statistics orders or $1,000,000, when LARGE and MID stop differing in count/money magnitude, when no cancelled order keeps count ≠ statistics count, and (with `TEST_ENV`) when the overlay's recorded size no longer answers the question. The rep is never created or deleted; teardown drops only the two memberships. Opt-in only — NOT in `seed-bootstrap.mjs`. |
| `td:validate:sr-call` (`sales-rep/validate-sales-rep-call-data.mjs` → `sales-rep/sales-rep-call-specs.mjs`) | VCST-6256 **Call a customer** fixtures (`npm run seed:sales-rep-call`, teardown `seed:sales-rep-call:teardown`): dedicated rep `SR_REP_CALL` serving ONLY 11 `AGENT-TEST-SR-Call-NN` orgs (inline `ORG_SR_CALL_*`). A VACUITY guard first (`callShortfalls()`): it FAILS when the multi-phone owner drops below 3 numbers or loses its distinct spellings, when the cross-source duplicate stops being the SAME digits in DIFFERENT text or loses its distinct (masked) org phone, when the ownerless org gains an owner or its rep and buyer phones stop differing, when the org-only / address-distinct / org+address rows stop being labelled with the ORG name, when the extension disappears, when the rep stops serving > 10 orgs or page 2 holds no number, or when the rep's own contact phone would become an expected number (rep exclusion unobservable). Then the hygiene: each alias `_inline` with the DERIVED `expected_*` fields equal to `orgAliasExpectations()`, runtime ids (`id`/`platform_id`/`primary_contact_id`/`contact_*`/`default_href`) EMPTY in the base, no GUID in the spec, and (with `TEST_ENV`) a GUID per org in the overlay. The seeder's own live verify (the default after a seed) reads `salesRepCustomers` + `salesRepCustomer` as the rep and compares each to the spec; within a CONTACT's phones the order is the platform's (not the written order), so the default number of a multi-phone contact is observed into `default_href`, never declared. Opt-in only — NOT in `seed-bootstrap.mjs`. |
| `td:validate:org-contract` (`pricing/validate-org-contract-data.mjs` → `pricing/org-contract-specs.mjs`) | VCST-5378 B2B **contract pricing + assortment scoping** (`npm run seed:org-contract`, live proof `seed:org-contract:verify`, teardown `seed:org-contract:teardown`). A **VACUITY** guard first, because this fixture family exists to close a vacuity: `.claude/knowledge/domain/ucp.md` §7 recorded contract pricing as NOT VERIFIABLE, and re-measured live 2026-09-22 `QA-TIER-001` read **29.99 anonymously and 29.99 org-authenticated** — equal values on both sides of the distinction under test (`.claude/rules/test-data.md` SECOND RULE), so every case built on it was a vacuous pass. The guard FAILS when the contract price stops diverging from the anonymous ladder **at any tier break**, when a break has no contract amount (the contract buyer would silently rejoin the anonymous price above that threshold), when the gap falls under 20% (a reviewer could read it as tax/rounding/FX), when a contract amount collides with any anonymous amount, when the contract ladder stops falling, when the org-only product loses its personalization tag (an untagged product is visible to everyone, so the "invisible anonymously" half asserts nothing), and when the last recorded live read-back shows the same price — or the same visibility — in both contexts. Second, the **cross-seeder** check no other gate can see: `b2b/organizations.csv` ORG-001 must DECLARE the contract group in its `groups` column, because `user-provision.orgBody()` rewrites an organisation's groups from that column on every `seed:b2b`, so a re-seed would silently un-contract the org with every guard still green. Third, the ordinary hygiene: five aliases registered `_inline` with `_notes`, prices/slug/url/tag equal to the values DERIVED from `standard-specs.SPEC_OVERLAYS` + the contract code (never hand-maintained), runtime GUIDs EMPTY in the committed base (DV-021), and no password literal. **MECHANISM, established live, not assumed:** `POST /api/contracts/prices/linkpricelist` derives a Base (prio 10000) + Priority (prio 10001) assignment, both conditioned on a `UserGroupsContainsCondition` equal to the contract CODE, plus a second pricelist for per-product contract prices; `DELETE /api/contracts` does **NOT** cascade to either, so teardown sweeps them by name. **LIMITATION, measured:** xAPI takes price-evaluation user groups from the **CONTACT**, not from its ORGANISATION — putting the org on the contract moves `POST /api/pricing/evaluate` but leaves the storefront on the list price, so the fixture also seeds a dedicated buyer contact carrying the same group. That asymmetry is a candidate product finding, not a fixture workaround. |
| `td:validate:orders` §[4]–[9] (`orders/validate-orders-data.mjs` → `orders/orders-specs.mjs` + `orders/return-decisions-specs.mjs`) | VCST-5628 buyer's own RETURNS (`npm run seed:returns`, teardown `seed:returns:teardown`, live probe `returns:check`) and VCST-5883 approve/decline (`npm run seed:returns:decisions`, teardown `seed:returns:decisions:teardown`, live probe `returns:decisions:check`); the restricted back-office actor `RETURNS_AGENT_NO_AUTHORIZE` is a `seed:rbac` fixture guarded by `td:validate:rbac`. A VACUITY guard first (§[4], §[7]): it FAILS when the spec table stops making a case decidable — fixture E's split deliveries no longer straddle the window boundary or carry equal quantities (the SUM becomes indistinguishable from one shipment), fixture G's two lines are ordered or delivered in equal quantities or not delivered together (a per-line rule becomes indistinguishable from a per-return one), two line roles share a SKU, a fixture's window expectation disagrees with its own delivery offsets, or a decision fixture loses ordered != requested != approved, the FR culture != order language gap, or the inequality between its TWO returns. Second, an AGEING guard no other order fixture needs: delivery dates are RELATIVE (`_deliveryOffsetDays`, resolved at seed time into `aliases.<env>.json`), and §[6] FAILS once an in-window fixture has aged past the store's return window — **re-seed, never re-date**. Plus the ordinary hygiene: no literal date and no runtime GUID in a committed `test-data/orders/returns/*.json` fixture, every owned alias registered with its runtime fields only in the overlay. Every runtime id (order/line/return ids, `seededAt`, `deliveryDates`) is written per env by `writeEnvAliasOverride`; an unseeded env resolves `""`. |
| `td:validate:returns-org` (`orders/validate-org-returns-data.mjs` → `orders/org-returns-specs.mjs`) | VCST-5884 organization returns (`npm run seed:returns:org`, teardown `seed:returns:org:teardown`, token read-back `returns:org:verify`). FAILS when the set stops being discriminating: a grant source (global / organization-level / membership) reaches view through more than one path, an organization carrying an org-level role holds a persona meant for another source (every member inherits it), the buyer becomes a holder, a blocking holder differs from `ORG_RET_HOLDER_MEMBERSHIP` in anything but status/lock or stops HOLDING the permission, the multi-org contact can view both or neither org, the cross-org return or its owner drifts into the viewer org, org email equals a viewer-org member's, or the same-address / no-email / 60-char / 32-char unbroken boundaries collapse. Plus registry coherence (static values = spec, `{{VAR}}` password, no GUID, FIXTURE-GAP aliases unregistered) and seeded-state coherence on `TEST_ENV`'s overlay. |
| `td:validate:edge-cases` (`edge-cases/validate-edge-cases-data.mjs` → `edge-cases/edge-cases-specs.mjs`) | The four edge-case fixtures of `npm run seed:edge-cases` (teardown `seed:edge-cases:teardown`, both take `multi-org|addr22|discontinued|personal`): the exactly-10 / exactly-11 org-switcher personas (`ORG_EXACTLY_10`, `ORG_EXACTLY_11` = `MULTI_ORG_11`), the isolated 22-address org (`ORG_ADDR22` + `ORG_ADDR22_ADMIN`), the Completed order with a discontinued line (`DISCONTINUED_ITEM_ORDER` + `DISCONTINUED_ORDER_BUYER`) and the personal no-org customer (`PERSONAL_NON_ORG_USER`). FAILS when the 10/11 boundary pair is lost, the 22-address contract stops yielding ≥4 pages with a partial last page, an owned email loses its `agent-test-` sweep prefix, a filler-org key (ORG-009..019) no longer resolves in `b2b/organizations.csv` to a `platform_id` + `AGENT-TEST-Org-*` name (the seeder resolves them BY ID and never creates them — a name search once missed and would have created 11 duplicate shared orgs), or a base alias is missing, pins a GUID, carries a literal password or an email/business key that disagrees with the spec. Runtime ids (`userId`, `contactId`, `org_ids`, `org_id`, `id`, `discontinued_product_id`) live only in `aliases.<env>.json`; the seeder additionally asserts each persona's org set is EXACTLY its count on both `contact.organizations` and the membership rows. |
| `td:validate:range-facet` (`search/validate-range-facet-data.mjs` → `search/range-facet-specs.mjs` → `test-data/search/range-facet-products.csv`) | SRCHA-047 numeric range facet (`npm run seed:range-facet`, teardown `seed:range-facet:teardown`). A VACUITY guard: three values of N that differ (min != max) with mixed digit counts (numeric and text order must disagree), a sub-range that drops a product on BOTH sides and holds at least one, no value ON a sub-range bound, a control product without N, a NAMESPACED property name (a generic name can collide with a field another catalog already typed in the shared Product index — the `size`/`price` rejections of REG-2026-11-03-2035) carrying an underscore, CSV mirrors the spec with `platform_id` BLANK, aliases wired `id` ← `platform_id`. Live companion: the seeder proves through xAPI that `<field>:[5 TO 20]` returns only the low product (a text field returns none) and that the property is offered by the store's Facets list, and exits 1 otherwise. |
| [`/qa-generate-data`](../skills/qa-generate-data/SKILL.md) | Authors fixtures from scratch with no system GUIDs (blank `*_guid`/`platform_id`, `seeded=false`), business-key aliases, `AGENT-TEST-` prefix; ends on a mandatory `validate-td-refs.ts` green gate |
| [`test-data-engineer`](../agents/test-data-engineer.md) agent | The canonical author **and live runner** of seeders/fixtures/validators. Its mandatory process + self-review Judge enforce: no runtime GUID in a committed fixture, writeback to `aliases.<env>.json`, a matching `td:validate:<domain>` guard, teardown symmetry, and `scripts/unit/` tests green — then it **runs the real seed + `td:reconcile`** on a non-prod env (Node + Platform-API, no browser), delegating only browser-based storefront/suite verification |
| [`/qa-test-data-model`](../../skills/qa-test-data-model/SKILL.md) `build` step 2 + `audit` | FIFTH RULE: chooses `FIXTURE` / `SCENARIO` / `STEP` by who can take the state away (§FIFTH RULE); `audit` flags an environment-destroyable fixture |
| Regression suite CSVs | `Test_Data` columns use `{{VAR}}` and `@td()` exclusively |
| `scripts/graphql/graphql-runner.ts` | Resolves `@td()` natively before sending GraphQL ops; rejects unresolved tokens at lint time |
| Punchout cXML fixtures (VCST-5886) | `npm run td:validate:punchout` (`punchout/validate-punchout-data.mjs`, spec `punchout/punchout-specs.mjs`, seeder `seed:punchout` / `seed:punchout:teardown`, live re-check `seed:punchout:verify`) — STATIC, no network. Fails when a configuration secret stops being a bare `{{PUNCHOUT_SHARED_SECRET_<n>}}` token or a `.env.local` secret VALUE appears in a committed file; when configs 0 and 1 stop DIVERGING on store, both optional checks and both lifetimes (else "each SharedSecret selects its own configuration" is undecidable); when the reader and no-punchout roles stop differing by exactly `punchout:read`; when the single-org DEFAULT and multi-org MULTI_ORG mappings could coincide; or when a verify probe's expected cXML code is no longer what the declared check order predicts; when an active configuration loses its `Id`/`StoreId` (Punchout PR #2 refuses to start without them) or the RETIRED configuration 3 is declared or probed again (VCST-5887); or when the dedicated REQUISITION buyer (`AGENT-TEST-PO-300`, provisioned by the seeder, carts emptied by `seed:punchout:reset-carts`) resolves to the same account as another mapping's persona; or when the VCST-5887 catalog fixtures stop discriminating — the UoM product's MeasureUnit becomes empty or the `EA` fallback, its plain sibling gains one, a product's EUR amount equals its USD amount, or the two products share an amount in either currency (`seed:punchout -- --only catalog` provisions them, two OWNED store-scoped `AGENT-TEST-Punchout-USD`/`-EUR` lists that price nothing else, and config 1's store main FFC written GET → one field → full PUT → GET + by-name settings diff; teardown restores it). The seeder never creates/deletes the `/qa-test`-owned `AGENT-TEST-PO-100` and exits 0 where the module is absent (deployed on `vcptcore_qa1` only). |
| Sanity CMS fixtures (VCST-6475, suite 117) | `npm run td:validate:sanity` (`sanity/validate-sanity-data.mjs`, spec `sanity/sanity-specs.mjs`, seeder `seed:sanity` / `seed:sanity:teardown`, case-step CLI `sanity:webhook`) — STATIC. Fails when the CONFLICT id stops carrying different titles/permalinks across the two datasets, when `landing-in-prod`'s type enters the primary type list or leaves the secondary one, when the unlisted type enters any list, when page-b gains a permalink or the draft's title equals page-a's, when a strong reference dangles (Sanity 409), when an alias field in `aliases.json` differs from the spec, or when asset id/url appear in the committed base. The documents live in an external Sanity project (`{{SANITY_QA_PROJECT_ID}}`), so the seeder writes nothing to the platform; teardown deletes the declared ids only and an asset only when no other document references it, then counts zero residue in both datasets |

