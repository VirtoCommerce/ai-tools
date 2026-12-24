# BUG: Configurable product page — price change is not announced to screen readers

## Status: READY_TO_SUBMIT
**Found by:** agent — regression REG-2026-12-18-1358
**Severity:** Medium (WCAG 2.2 SC 4.1.3 Status Messages, AA) · **Ticket:** VCST-7384

## Summary
On a configurable product page, choosing an option recalculates the price block (Base price / Options / Total) and the mobile sticky bar price, but neither price sits in a live region. A screen-reader user is not told the price changed.

## Steps to reproduce
1. Open a configurable product page with optional priced options (`@td(CFG_BIKE.url)`).
2. Turn on a screen reader (or watch `[aria-live]` / `role=status` regions).
3. Select an option tile, e.g. **Seat** (+$15.00).
4. At 375 px width, select **Pedals** and watch the sticky bar's **Price:**.

## Expected
- The new Total (desktop) and the new bar price (mobile) are announced once, politely (WCAG 4.1.3).

## Actual
- Desktop: Total $350.00 → $365.00; no element from the Total up to `<main>` has `aria-live`, `role` or `aria-atomic`; 0 live-region mutations.
- Mobile: bar price $365.00 → $364.00; the bar's own `<output data-test-id="configuration-status">` is a live region, but the price is outside it and the `<output>` text did not change.
- Price update request: GraphQL `CreateConfiguredLineItem`, 200.

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront | FAIL | screenshots below; MutationObserver: 0 mutations |
| 2. Admin | N/A | not admin-visible |
| 3. GraphQL xAPI | PASS | `CreateConfiguredLineItem` returns the new prices |
| 4. REST | N/A | — |

**Owning layer:** Layer 1 — Storefront.

## Module versions
Platform 3.1112.0 · theme vc-theme-b2b-vue 2.66.0-pr-2780 (8da7f2bf) · XCart 3.1052.0-pr-162. Firefox 151.
Also present at theme 2.51.4 (bundle v15) and 2.59.2 (bundle v16): no `aria-live` in `product-price.vue`.

## Root Cause Analysis
`client-app/shared/catalog/components/product-price.vue` renders the label + `<Price class="product-price__value">` in `div.product-price__header` with no live region; the compact variant in the mobile bar reuses it.

## Evidence
- `reports/bugs/screenshots/Configurable-PDP-Total-Not-Announced/cfg-pdp-total-after-seat-desktop.png`
- `reports/bugs/screenshots/Configurable-PDP-Total-Not-Announced/cfg-pdp-mobile-bar-after-pedals-375.png`
- Run: `reports/regression/REG-2026-12-18-1358/traces/CFG-A11Y-004-FAIL-trace.json` · kb KB-FC8C8D8E

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 1 — Storefront
- **Suggested repo:** VirtoCommerce/vc-frontend
- **repoKind:** frontend
- **Ownership hint:** platform
- **Component / module:** vc-frontend PDP price block (`product-price.vue`)
- **RCA anchor:** `client-app/shared/catalog/components/product-price.vue` — `div.product-price__header` (label + `<Price>`)
- **Routing confidence:** HIGH
