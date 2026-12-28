# W4 — Configurable products · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7429 · Run: `REG-2026-12-24-0258-W4` · persona set S5 · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. Three lanes: chrome (072f), edge (072e, 072b), firefox
(072d, 072c; 072c's GraphQL rows ran by API script). Triaged overnight; **the verdicts below are waiting for
review.** Nothing has been filed and no report has been posted.

| Suite | Cases | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 072f Pre-cart checklist | 41 | 0 | 28 | 0 | 13 |
| 072e PDP configurator | 56 | 17 | 0 | 1 | 38 |
| 072b End-to-end | 76 | 4 | 1 | 1 | 70 |
| 072d File sections | 38 | 11 | 1 | 0 | 26 |
| 072c xAPI | 30 | 6 | 0 | 0 | 24 |

**Verdict: no regression found.** 072f fails as a whole because the theme redesigned the pre-cart checklist on
purpose (KB-0A6D8B91, vc-frontend PR 2780): its 16 stale cases need a rewrite, the other 12 fail only on the
themeSnapshot 400. Configurations survive add-to-cart, cart, checkout, order and quote (CO261224-00004, -00005).

## FAILs and BLOCKEDs by verdict

- **TEST_DEFECT (16):** CFG-CHK-001, 002, 005, 006, 009, 011, 012, 014, 016, 017, 018, 019, 020, 022, 024, 028 —
  they assert the old "Configuration checklist"; 2.66 lists only unset required sections ("Before you add to
  cart:"). The behaviour inside them (Add to cart gate, link texts, focus and scroll) works. CHK-016 also needs a
  different rejected file type (.xlsx is allowed on that section).
- **ENV_CONFIG (12):** CFG-CHK-003, 004, 007, 008, 010, 013, 015, 021, 023, 025, 026, 027 — themeSnapshot 400 only.
- **DUPLICATE (1):** CFG-FILE-020 → VCST-5998 (order-details file links are 14 px tall).
- **PENDING_DECISION (1):** CFG-E2E-075 — Saved for later shows no configuration (KB-A272971F); it comes back on
  Move to cart.
- **NOT_TESTABLE (2):** CFG-PDP-046-COND, CFG-E2E-071-COND — a Variation section has no picker on the storefront
  (KB-35375A55), so nothing can reveal its dependent section.
- **REAL_BUG, DRAFT (1, observation):** OBS-CFG-XAPI-001 — `changeCartConfiguredItem` with an unknown option id
  fails with an unhandled server error instead of a validation error (KB-05BF0AA9). Check for an existing ticket first.

## Before the next owner continues

- **Fixture generated tonight:** `npm run td:gen:uploads` (large_test.png, oversize_test.png; gitignored).
- **Data left on vcst:** orders CO261224-00003, -00005, -00006, -00007 and quote RFQ261224-00001 (terminal, by
  design); about 5 orphan file attachments from 072f uploads (no storefront delete); the shipping address
  "1 AGENT-TEST Street" on the AGENT_POOL_SLOT_2 (S5) account. AGENT-TEST products created by the edge lane and order
  CO261224-00004 were deleted and checked.
- **Pre-existing:** the AGENT_POOL_SLOT_3 (S5) account holds a second, EUR cart with AGENT-TEST-MultiCurrency-Fixture;
  without an explicit cart id, configuration mutations hit it (CONFIGURED_LINE_ITEM_NOT_FOUND).
- **Case drift recorded as PASS:** Base / Options / Total price block; no None option on optional File sections;
  no file counter; Components list collapsed and not in section order; CFG-XAPI-008 expects `errors[]`, the
  platform rejects through `validationErrors` (KB-8B1638C1).
- **Incidentals:** Add to cart renders disabled ~1 s on every configurable PDP load (KB-C36DDA16); the cart's
  new-address dialog accepts digits in Last name and the order is still created (KB-EDFA4DBF, same as W2
  OBS-CHK-008); order details lacks the Section column the cart shows; the stand is slow (configurator ~15 s).
- **kb:** queued locally, not published. Confirmed: KB-0A6D8B91, KB-C36DDA16, KB-35375A55, KB-A272971F,
  KB-8B1638C1, KB-05BF0AA9, KB-EDFA4DBF.
