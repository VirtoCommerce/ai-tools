# W3 — Catalog, search & product page · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7428 · Run: `REG-2026-12-24-0143-W3` · persona set S4 · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. Three lanes: chrome (004), edge (002, 003), firefox (001).
Triaged overnight; **the verdicts below are waiting for review.** Nothing has been filed and no report has been posted.

| Suite | Cases | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 004 Search Core | 64 | 41 | 5 | 12 | 6 |
| 002 Product Detail | 33 | 17 | 13 | 2 | 1 |
| 003 Catalog Filters | 30 | 7 | 0 | 0 | 23 |
| 001 Catalog Navigation | 30 | 20 | 1 | 1 | 8 |

**Verdict: no regression found, one product question.** The 2.66 theme replaced the search sort combobox with a
fixed 4-option radiogroup, so the API's name sortings can no longer be chosen (SRCH-NEW-011/057). Whether that is
the intended redesign is a product call. Every other FAIL is a known bug or the known themeSnapshot 400.

## FAILs and BLOCKEDs by verdict

- **DUPLICATE (4):** CAT-083, CAT-084 → VCST-6768 (partial quantity committed on blur); SRCH-NEW-004 → VCST-6613
  (Clear closes the dropdown).
- **REAL_BUG, DRAFT (+2):** SRCH-024, SRCH-027 — the search input still shifts while the scope-chip loader shows,
  though VCST-5817 is Done: check whether its fix is in 2.66, then reopen or file.
- **ENV_CONFIG (11):** CAT-031, 034, 052, CAT-COMP-002…009 — only the no-4xx assertion fails, on the themeSnapshot
  400; every functional check passed. Same pending frontend decision as W0 SMK-001.
- **PENDING_DECISION (3 + 1 observation):**
  - SRCH-NEW-011, 057: the fixed 4-option sort control (KB-F257A66C, captured this run).
  - CAT-054: EUR PDP of a USD-only product shows €0.00 (VCST-6605 awaits a decision).
  - OBS-CAT-042: one AliExpress category URL renders empty because the page asks for a different category id.
- **TEST_DEFECT (1):** SRCH-026 — no in-app link reaches the transition it tests.
- **DATA (2):** CAT-079, CAT-080 — the two-store wishlist customer's password has drifted (see below).
- **NOT_TESTABLE (12):** 11 exclusive cases (barcode scanner settings, store asset URL) left for WX; SRCH-033 needs
  request interception.

## Before the next owner continues

- **CAT-079/080 need `npm run seed:wishlists` on vcst** (with `QA_PERSONA_SET=none`). I did not run it overnight:
  besides realigning the password it creates catalogs and links them into the B2B-store virtual catalog, and the
  catalog lanes of this wave were running. Run it outside a catalog wave, then re-run the two cases.
- **Case drift recorded as PASS** (the behaviour works, the selector is old): sort is a "Sort by" radiogroup
  (CAT-007, CAT-009); configurable PDP price is Base / Options / Total with no Customize button (CAT-044); the
  breadcrumb has a Catalog level (CAT-042, 048); the case's `productType:Configurable` filter returns 0.
- **Temporary data:** the chrome lane seeded the scope-chip category pair for SRCH-025 (`seed:scope-chip`), ran
  it, and tore it down (0 residue). Nothing else was created; carts and compare lists are empty.
- **Incidentals:** seeded compare-fixture images and review thumbnails 404 (known: OBS-CMP-FIXTURE-IMG-404,
  VCST-7265); the DE breadcrumb shows "catalog-root de page title"; Reset filters also turns off In stock; one
  search landed on /sign-in right after a token refresh (once, recovered).
- **Shared scratchpad:** two lanes briefly shared a recorder script; 3 suite-001 rows landed in suite-004's case log
  and were moved back by the lane. The merged results were checked against the counts above.
- **kb:** queued locally, not published. Confirmed: KB-DD40D93D, KB-0A6D8B91, KB-7BC6FC36, KB-EDF8313F,
  KB-DE781776, KB-4971F946. Captured: KB-1D03048B, KB-F257A66C.
