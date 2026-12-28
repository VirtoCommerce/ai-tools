# W2 — Cart, checkout and pricing · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7427 · Run: `REG-2026-12-23-2133-W2` · persona set S3 · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. Three lanes: chrome (028), edge (077), firefox (011, 029, 013).
Triaged overnight; **the verdicts below are waiting for review.** Nothing has been filed and no report has been posted.

| Suite | Cases | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 028 Cart Core | 65 | 57 | 5 | 1 | 2 |
| 077 Coupons & Promotions Storefront | 67 | 42 | 14 | 3 | 8 |
| 011 Checkout Flow | 71 | 30 | 11 | 1 | 29 |
| 029 Cart Validation & Persistence | 23 | 11 | 0 | 11 | 1 |
| 013 Checkout B2B | 7 | 1 | 0 | 0 | 6 |

**Verdict: no regression found in this build.** Every FAIL is a known issue, a pending product decision, a broken case,
or the known themeSnapshot 400. There are two real-bug drafts to look at; neither is new in this release.

## FAILs and BLOCKEDs by verdict

- **REAL_BUG, DRAFT (2 defects, not filed):**
  - **CPN-062 and CPN-015:** a coupon stored in lowercase is shown uppercased on /account/coupons, and the copy button
    copies the uppercased code. KB-F0C5CA5E predates the release. I found no filed issue in earlier ledgers.
  - **OBS-CHK-008:** the checkout New-address form accepts a last name that order address validation then rejects
    ("'Last Name' contains invalid characters"); the order is still created (CO261223-00005). Seen incidentally,
    not yet re-checked.
- **DUPLICATE (6):**
  - CART-066, 130, 131 → VCST-6768: the quantity field commits partial values while you type.
  - CART-051 → VCST-6933: switching currency drops the delivery method.
  - CHK-089 → VCST-6820; CHK-096 → VCST-6821: address search.
- **ENV_CONFIG (7):** CPN-001, 003, 009, 010, 012, 013, 066. Only the no-4xx network assertion fails, on the
  themeSnapshot 400; every functional check passed. Same pending frontend decision as W0 SMK-001.
- **PENDING_DECISION (7):**
  - CHK-004, 026, 027, 028: address form validation (ZIP and phone format, required-field errors).
  - CHK-106: a duplicate address is saved without a warning.
  - CHK-109: address search runs on Enter, not while typing.
  - CPN-038: a discount row is labelled with the promotion description, not the coupon code.
- **TEST_DEFECT (7):**
  - CHK-001, 009, 097: the cases expect a multi-step checkout; the stand serves single-page checkout.
  - CART-129: the case requires an explicit label for/id, but the label wraps the input, which is valid labelling.
  - CPN-032: the case queries `contentItems`, which no longer exists.
  - CPN-042: the case expects a second-coupon error, but the cart holds one coupon.
- **BY_DESIGN (1):** CPN-035. A coupon from a non-public promotion still applies when typed; `isPublic` only controls
  listing (KB-0E75148C).
- **DATA (3):**
  - CPN-005: seeded AGENT-TEST coupons fill the 4 preset slots.
  - CPN-053: no coupon has a null label.
  - CHK-058: the S3 clone has no favorite address.
- **NOT_TESTABLE (14):**
  - 11 [EXCLUSIVE] cases of 029, left for WX.
  - CART-122: needs the multi-step checkout.
  - CPN-051: needs network throttling.
  - CPN-061: needs a stand without xMarketing.

## Before the next owner continues

- **Data left on vcst:** order CO261223-00005 (CHK-008). Everything else was cleaned by the runners: carts emptied,
  disposable customers deleted, and the QA10OFF promotion restored and checked over REST.
- **Shared accounts outside S3:** CART-052/053 and 071–073 used MULTI_ORG_TF_BR and LOYALTY_VIP_USER.
- **kb:** writes from this wave are queued on this machine and not published, because there is no kb write token
  here. Confirmed: KB-9432AECE, KB-9314E8DA, KB-9C0EC5AB, KB-ED3A631C, KB-F0C5CA5E, KB-A370A56A, KB-B21D137E,
  KB-25795EFF. Captured: KB-D367D1C2, KB-0E75148C.
- **Not investigated:** in CART-040 the cart discount went from -$5.00 to $0.00 across sign-out and sign-in. A shared
  promotion may have changed meanwhile.
- **Machine:** the C: drive was full and one runner write failed with ENOSPC. That file was rewritten and checked.
  The lane HAR files are compressed into the run folder (`har/*.har.gz`).
