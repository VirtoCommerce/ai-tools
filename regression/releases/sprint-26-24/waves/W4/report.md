# Sprint 26-24 · W4 Catalog, search & product page — report

Run `REG-2026-12-09-W4-2048` · env `vcst` (platform 3.1111.0, theme 2.64.0-alpha.2728) · persona set S4 · owner Elena Mutykova.
`delivery.json` READY (fresh; two INCOMPLETE tickets are Subscriptions work with no suite in this wave). **W0 was never run; the owner chose to run W4 without the smoke gate.**
App Insights correlation was skipped: REST probes got 403 (API keys commented out in `.env.local`), the Azure MCP got 401 (credential in the wrong tenant).

## Result

Suites 001, 002, 003, 004, 005, 009: 236 cases · **PASS 114 · FAIL 9 · BLOCKED 22 · SKIPPED 91**. No shared-cause stop; the stand stayed healthy.
One retry: 6 cases of 002 (CAT-050, 051, 053, 054, 057, 058) were BLOCKED with `invalid_grant` because the runner typed `TEST_USER_PASSWORD_VCST` for the S4 `USER_DEFAULT` clone, which signs in with `USER_PASSWORD_VCST`. Re-run on lane 1: 5 PASS, CAT-054 FAIL (below). Attempt 1 is kept as `suite-002-results.browser.attempt1.json`.

| Suite | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|
| 001 Catalog Navigation | 20 | 1 | 1 | 8 |
| 002 Product Detail | 29 | 2 | 1 | 1 |
| 003 Catalog Filters | 7 | 0 | 0 | 23 |
| 004 Search Core | 41 | 5 | 12 | 6 |
| 005 Search Filters & Advanced | 13 | 1 | 6 | 28 |
| 009 B2B Variations & Configs | 4 | 0 | 2 | 25 |

## FAIL (9) — no new product bug

| Case | Verdict | What |
|---|---|---|
| CAT-083, CAT-084 | REAL_BUG, known | Quantity field commits the half-deleted value on blur (PDP and card): **VCST-6768**, one defect. |
| SRCH-NEW-004 | REAL_BUG, known | Header-search Clear (X) closes the dropdown: **VCST-6613**. |
| SRCH-NEW-104 | REAL_BUG, known | Reset search keeps the category chip: **VCST-6607**. |
| CAT-054 | PENDING_DECISION | USD-only product shows €0.00 after a currency switch. Its ticket **VCST-6605 is Cancelled** without a comment; the case still asserts the opposite, so it fails every run. Product has to rule. |
| SRCH-024, SRCH-027 | DUPLICATE (VCST-5817) | The 31.37 px shift is a DOM state inside the loader phase; painted, the input moves once at the hand-over (KB-4971F946). |
| SRCH-008 | TEST_DEFECT | No clear-history control exists; the cited BL-SRCH-002 promises none. Second run with this outcome. |
| SRCH-NEW-055 | TEST_DEFECT | Listings use infinite scroll; the case asserts a pager. |

## BLOCKED (22)

- **Not run, exclusive (15):** 002 CAT-AURL-001, 004 ×9, 005 ×5 — store-wide settings (asset public URL, barcode search, facet sort). They belong to WX.
- **Data (5):** SRCH-025 (no short-named category pair), SRCH-009 (needs `MULTI_ORG_11`: the Organizations search box appears above 10 organizations), B2C-VAR-001 (`SIZE_RUN_MASTER` not seeded on vcst — PDP 404), B2C-VAR-012 (bound to the wrong fixture), CAT-045 (hat PDP's required Variation section has no options).
- **Environment (1):** SRCH-015 writes store barcode-search settings; it carries no `[EXCLUSIVE]` tag, so WX would never pick it up.
- **Case defect (1):** SRCH-026 needs a scripted `$router.push`.

## SKIPPED (91)

Mostly intentional Manual gates (005 ×27, 009 ×23, 003 ×23, 001 ×8, 004 ×4), plus Deprecated rows and 009 CONFIG-009/010 (no Save/Load or Reset control exists: KB-0C163966). Many Manual rows look automatable — 005 SRCH-NEW-035 (Critical journey), SRCH-NEW-016 (Critical), 003 CAT-014..025 and CAT-068..077, 009 CONFIG-001/002/013/014 and VAR-004/005/008/010/011 — and 001 CAT-059..062 carry no stated reason.

## Findings

- **Incidental, filed as VCST-7265 (Low, linked to VCST-7097):** review-image thumbnails 404 — `GET /api/files/{id}_sm` 404 (12/12; 36/36 with `_md`/`_lg`), `GET /api/files/{id}` 200 (12/12). Owner vc-frontend: `product-reviews.vue:68` adds `size-suffix="sm"` to an extension-less file URL; no module builds size variants. Not new (since July 2025). A live look confirmed the theme falls back to the original, so no image is broken: the cost is a guaranteed 404 per thumbnail plus a full-size image (up to 1.47 MB) in a 70x70 tile. KB-F08EDA57 (its "broken images" claim is disputed), KB-15361CB3, KB-3FE8AF6B. Package: `evidence/review-image-404/`.
- Seeded `AGENT-TEST-CMP-*` product images return 404 (our own fixture; re-upload).
- **Vacuous passes:** 009 B2C-VAR-002/003/009 passed on `{{TEST_SKU}}` with substitute colours, because the Blue/Red/M/S variants they name do not exist.
- Persona drift: the S4 clone of `USER_DEFAULT` signs in with `USER_PASSWORD_VCST`; 002's cases name `{{TEST_USER_PASSWORD}}`.
- `suites:review` reports 167 / 204 / 93 / 111 findings on 004 / 005 / 009 / 003 (T-002, D-006, D-005); none explains a verdict.
- kb: no new entries written by the triage — every behaviour it relied on was already confirmed by the runners today (KB-DD40D93D, KB-DE781776, KB-44FA2B09, KB-B64698E8, KB-0BD8E0D5, KB-4971F946, KB-00541E16, KB-0C163966). `⚠ kb NOT WRITTEN` (suite 003 runner): the CAT-009 toolbar fact, refused because the `/printers` anchor is too coarse.

## Before the next owner continues

Nothing is left to run in this wave. Open follow-ups, none done:

- **Case repairs through `/qa-review-tests --fix`:** SRCH-008, SRCH-NEW-055, SRCH-026, SRCH-009 (rebind), B2C-VAR-001/012 (bind), B2C-VAR-002/003/009 (assert the value from Test_Data), CAT-054 (after the product decision).
- **Fixtures and tags through `/qa-test-lifecycle`:** `npm run seed:size-run` then `td:reconcile`; `seed:variant-picker`; a short-named category pair for SRCH-025; a configurable fixture without a required Variation section; `[EXCLUSIVE:store barcode search settings]` on SRCH-015.
- **Decisions:** VCST-6605 (CAT-054), VCST-6607, and the clear-history control (SRCH-008).
- **WX** must run the 15 exclusive cases listed above.
