# Checkout: a failed card payment on Place order shows the buyer no error

## Status: READY_TO_SUBMIT
**Found by:** agent — regression REG-2026-12-10-W2-0032
**Tracker:** [VCST-7267](https://virtocommerce.atlassian.net/browse/VCST-7267) · Severity: High

When the card payment fails during Place order on /cart, the order is still created (Payment required) and the buyer is redirected to /checkout/payment with no message.
- A. Skyflow processor decline: `authorizePayment` returns `isSuccess:false` with the decline text, which is dropped.
- B. Authorize.Net Luhn-invalid number: the Accept.js error E_WC_05 is set on the cart's card form, which unmounts on the redirect; no gateway request.

Reproduced on vcst (theme 2.64.0-alpha.2728); B also on vcptcore_regression (theme 2.59.2), so it is not new in this release.

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront | FAIL | screenshots in VCST-7267; `authorizePayment` response captured live |
| 2. Admin | PASS | order in Payment required, payment New — consistent |
| 3. xAPI | PASS | `authorizePayment` correctly returns isSuccess=false + errorMessage |
| 4. REST | N/A | |

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 1 — Storefront
- **Suggested repo:** VirtoCommerce/vc-frontend
- **repoKind:** frontend
- **Ownership hint:** platform
- **Component / module:** checkout place-order payment handling
- **RCA anchor:** `client-app/shared/checkout/composables/useCheckout.ts` — `orderPayed = result?.isSuccess ?? false` → `router.replace(CheckoutPayment)` with no notification (dev ~L543–576; 2.51.4 L524/557; 2.59.2 L544/576)
- **Routing confidence:** HIGH
