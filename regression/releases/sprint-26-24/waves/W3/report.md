# W3 — Orders & quotes · REG-2026-12-10-W3-0812 (+ re-runs -1041, -1331, -1408)

Owner Elena Kutasina · vcst · Platform 3.1111.0 · theme 2.64.0-alpha.2728 · persona set S3.

After triage (state.json is the source of truth):

| Suite | Planned | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 014 Orders frontend | 71 | 56 | 4 | 10 | 1 |
| 015 Quotes | 33 | 12 | 6 | 13 | 2 |
| **Total** | **104** | **68** | **10** | **23** | **3** |

Every FAIL and BLOCKED has a ledger row (33 rows). Re-runs: -1041 finished the cases the stalled first run left PENDING;
-1331 re-ran the cases unblocked by a password reset and a returns re-seed; -1408 re-ran QUOTE-033 on a re-seeded quote.
SKIPPED (no ledger row): QUOTE-031/032 — /account/quotes has no date filter (search box only); ORD-011 — no buyer
Cancel on the storefront (BY_DESIGN in sprint 26-23, KB-795F2020).

## Release checks (release.json W3 note)
- **VCST-7112, one approval per quote** — QUOTE-033 PASS: a second Approve from a stale tab shows "The quote cannot be
  approved", places no second order (New count 19 → 20, one order CO261210-00014), quote Ordered.
- **Not checked in W3:** VCST-7112 *owner-only* (the non-owner refusals are in `050r-graphql-xquote`) and VCST-7107
  (order status from a guest order id: `050c-graphql-xorder`, `058-notifications-triggers`). None of those three suites
  is in any wave of sprint-26-24 — add them to a wave (or WX) or the two fixes ship without a regression run.

## Real bugs (pre-existing)
- **Expired quote can be approved** — [VCST-7280](https://virtocommerce.atlassian.net/browse/VCST-7280), QUOTE-011/022/023: a quote past its expiration date shows "Proposal sent", no
  expiry date, Approve enabled; approving it places an order. The theme never selects `expirationDate`;
  `ApproveQuoteCommandHandler` checks only the status (KB-D47B8DF1, 5 confirmations since 2026-10-15). The same handler
  approves a quote with an out-of-stock line and drives stock negative (same entry; QUOTE-026 not executed; noted in
  VCST-7280). Re-checked 2026-12-10 via xAPI: approving a quote 3 days past expiry placed CO261210-00015 (cancelled).
- **Invoice PDF** (not filed, DRAFT) — ORD-014: Admin "Get invoice PDF" opens an inline PDF after ~60 s, no download (KB-290A172B). Slow PDF was filed before (VCST-2695, cancelled); check
  against VCST-7114 (PDF generation moving to a separate module) before filing.

## Already filed (DUPLICATE)
VCST-6482 Filters button without accessible name at 375px (ORD-105).

## Product-owner question (PENDING_DECISION)
Admin "Submit proposal" sends the buyer no storefront notification — the quote module emits none (QUOTE-004/025,
KB-C621E98C). Decide whether it must, then file a story or drop the assert.

## Stale cases (TEST_DEFECT, 16) — repair through /qa-review-tests --fix
- 015 describes features this build does not have: Convert to Order + checkout (QUOTE-007/026/027/028; Approve is one
  step, KB-2BCFC8A6), negotiation / counter-offer (009/018/019), RFQ from a list (015), editing a Proposal sent quote
  (020/021), status history (024), item count in the list (002). Retire or retarget.
- 014: "Continue Shopping" is now "Home page" (ORD-013); no tracking UI on the storefront and no Shipped status in the
  Admin picker (ORD-030, CHK-024, ORD-005; KB-1205B62A).

## Blocked — cause and fix
- **DATA** (6): BOPIS pickup order (CHK-012), OOS-reorder order (CHK-042), mixed-stock order (ORD-036), a delivered
  Completed order for S3 (ORD-009/010, KB-4E1FF232), a multi-order day for SR_REP_PRIMARY (ORD-084). All but ORD-009/010
  were already OPEN in sprint 26-23.
- **NOT_TESTABLE** (3): ORD-095 needs 375 px (resize hung the firefox lane); QUOTE-010/029 cannot be provisioned.
- BY_DESIGN: CHK-048 (invoice is Admin-only, KB-E2CD66B4).

## Done during the wave
- SR_REP_PRIMARY password reset to the stored value (it had drifted; sr-nocustomers and sr-call fail too — not touched).
- `seed:returns:org --fresh` (fixtures were past the 30-day return window) and `seed:quotes` (TO-ACCEPT quotes Ordered).
- Test orders cancelled: CO261210-00008, -00011, -00012, -00013, -00014, -00015. Returns RET261210-00004 and -00005…00014 (runner probes and drafts) cancelled.

## Before the next owner continues
- 014b and 014c were run too (the plan picked them up with 014) but are not W3 suites; their results stay in the run
  folders. 014b ORD-048/077/101/102/103 never ran (print dialog / mobile resize hung the lanes).
- 015 ran on S2 quote fixtures (AGENT-TEST-QTE-*-S2): `seed:quotes`, `seed:returns:org` and the RETURNS_AUTH seeder are
  not set-aware, so S3 has no copies. Order fixtures live on the S3 USER clone, while cases sign in as USER_DEFAULT.
- Quotes RFQ261210-00001…00004 from QUOTE-001/004/016 are left open; return RET261210-00002 (ORD-RET-006, 014c) too.
- Lanes: playwright-edge was unusable all day (navigate hung 30 min); Chrome's native print dialog hangs a lane.
- ⚠ kb: captures and confirmations are queued locally — the kb GitHub token was rejected.
- The env baseline was written by -1408's close only; -0812/-1041/-1331 were force-closed.
