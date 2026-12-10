# W2 — Cart, checkout & payments · REG-2026-12-10-W2-0032 (+ repair re-run REG-2026-12-10-W2-0337)

Owner Elena Kutasina · vcst · Platform 3.1111.0 · theme 2.64.0-alpha.2728 · persona set S2.

After triage and the repair re-run (state.json is the source of truth):

| Suite | Planned | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 028 Cart core | 65 | 51 | 3 | 9 | 2 |
| 011 Checkout flow | 71 | 35 | 6 | 1 | 29 (manual) |
| 029 Cart validation | 23 | 10 | 0 | 12 | 1 |
| 040a Skyflow | 29 | 25 | 3 | 1 | 0 |
| 040b Authorize.Net | 14 | 8 | 1 | 1 | 4 (deprecated) |
| 040c Datatrans | 8 | 6 | 0 | 2 | 0 |
| 041 Payment cross-cutting | 17 | 7 | 0 | 8 | 2 (deprecated) |

Total 227: 142 pass, 13 fail, 34 blocked, 38 skipped. 11 of the 029 blocked are the [EXCLUSIVE] cases left for WX.
011 first ran on playwright-edge, which died after sign-in; it was re-run on playwright-firefox.

## Real bugs (not filed — DRAFT in ledger.csv)
- **Payment declined, buyer sees nothing** — PAY-SKY-013/014/019: `authorizePayment` returns `isSuccess=false` (code 65), the storefront drops the error and routes silently to /checkout/payment (KB-D1389CF3). Pre-existing; the same defect the W0 ledger (SMK-034) left OPEN. One vc-frontend ticket.
- **Invalid card number creates an order silently** — PAY-AN-012 (live check in -0337): Luhn-invalid number, no inline error, Place order runs `CreateOrderFromCart` (200), no Authorize.Net request at all, buyer lands on an empty /checkout/payment with no message; order CO261210-00003 left in Payment required. Probably the same error swallowing as above — decide one ticket or two. Re-check 2026-12-10: the same on vcptcore_regression (theme 2.59.2), so pre-existing; the Skyflow decline could not be compared there (Skyflow not configured).

## Already filed (DUPLICATE)
VCST-6768 quantity commits before blur (CART-066, 130, 131 — 066: typed 1.5 becomes 15); VCST-6820 (CHK-089); VCST-6821 (CHK-096).

## Product-owner questions (PENDING_DECISION, carried from sprint 26-23)
ZIP "ABCDE" / phone "123" accepted (CHK-004/027/028, KB-A370A56A); duplicate-address guard OQ-8 (CHK-106).

## Repaired in this branch (re-run REG-2026-12-10-W2-0337)
- PASS after repair: CHK-005 (cost read from Order summary, KB-1FF0F711), CHK-095 (0 addresses → form opens directly, KB-6D20A8C3), CHK-061 (session loss = Logout in a second tab, was BLOCKED), CART-126 (id check narrowed to aria-referenced ids; the duplicate is the ui-kit svg id="icon"), CART-127 (aliases `CATALOG_VENDOR_PRODUCT_A/B` → products with resolvable vendors, KB-83F8B494; was BLOCKED), PAY-DT-006/007 (Datatrans footer and PayPal button are third-party UI).
- Repaired but still BLOCKED — real-user lane refuses browser evaluate: CART-078 (tier values now read from `Query.products tierPrices`; fixture has a 1/10/20 ladder), CART-128 (needs an addItem in another currency). NOT_TESTABLE until moved to the machine lane or a spec.
- CART-127 note for review: "fieldset margin 0" does not hold literally — groups 2–3 have margin-top 28px (20px at 390px), which looks like inter-group spacing.

## Blocked — cause and fix
- **Loyalty module not installed on vcst** (it was on 2026-11-26): CART-071/072/073 → ENV_CONFIG. Delivery question; the pre-flight did not predict it.
- **No verified decline trigger** — CyberSource sandbox authorizes 4000000000000002 (KB-3A42733A): PAY-DECLINE-001/002/004–008 → DATA. 004/005 also assume a decline leaves no order, which contradicts the live flow — needs a product call. PAY-DECLINE-003 needs request blocking → NOT_TESTABLE.
- **Datatrans OTP card goes frictionless** (PAY-DT-002/003) → DATA: need a provider-documented 3DS challenge card, verified live.
- **Card-free account** for PAY-SAVED-006 → DATA (USER_DEFAULT must keep card 0015).
- **No favorite/default address** for CHK-058 → DATA; the case also needs to know which address the cart pre-selects (cart shipment address was seen, not the list favorite).
- PAY-AN-017: multi-step checkout off on vcst → ENV_CONFIG. CART-119..123: vc-frontend-next not deployed → NOT_TESTABLE.

## Before the next owner continues
- Test orders of this wave (vcst CO261209-00005…-00017, CO261210-00001…-00007; vcptcore_regression CO261210-00001) were cancelled on 2026-12-10 via the Platform API.
- A test billing address is left on the S2 USER_DEFAULT clone's cart. Another session emptied that shared cart during 011 — S2 has one clone per wave, not per lane.
- ⚠ kb: the runners' kb captures/confirmations are queued locally — the kb GitHub token was rejected; KB-F54CAFCD is a duplicate capture, drop it.
- Runner contract: for 100%-browser suites `suites:merge` overwrote -0337 results with BLOCKED (lane_lost); results were rebuilt from `suite-*-cases.jsonl`.
- The slot-1 account signs in only with `AGENT_SLOT1_PASSWORD_VCST`, not `USER_PASSWORD_VCST`.
- Unconfirmed, low: 029 cart badge stayed at 3 after a line was removed until reload; promo "Gift" line renders outside the vendor groups.
