# BUG: /account/dashboard — Sales Statistics KPI tiles reserve no space while loading; the charts jump and CLS exceeds 0.1 — [Medium]

## Status: CONFIRMED — filed as VCST-7270
**Found by:** agent — regression REG-2026-12-10-W6-0836

**Env:** vcst-qa · Platform 3.1111.0 · Theme 2.64.0-alpha.2728 (also seen on 2.63.0-alpha.2681) · VirtoCommerce.Orders 3.1026.0 · XOrder 3.1021.0 · Edge (MCP lane) and Chromium (layout runner), 1280×900 · repro 12/12
**Release:** Sprint 26-24 regression (VCST-7097), wave W6 · Related: VCST-7015 (same loading state, accessibility side)

## Summary
On a full load of /account/dashboard the KPI tiles of the Sales Statistics block render without their "vs last year" badges and month caption. Both appear only when `GetMonthlyOrderStatistics` returns. The tile row then grows and pushes both charts down. That single shift scores 0.085, and the page CLS is 0.116–0.135, above the 0.1 limit (BL-UI-001).

## Steps to reproduce
1. Sign in to the storefront as an organization buyer who has orders this year and last year.
2. Set the viewport to 1280×900. No throttling is needed.
3. Open /account/dashboard as a full page load.
4. Watch Sales Statistics. The tiles first show $0 / 0 / — under a spinner. Then the badges and the caption appear, and both charts move down.
5. Read the CLS with a `layout-shift` observer, or with `npm run layout:run -- --case LAYOUT-PAGE-CLS-DASHBOARD-001`.

## Expected
- The KPI tiles have the same height while loading and once loaded: the badge and caption rows are reserved, for example with a skeleton.
- The charts below do not move. The page CLS is ≤ 0.1.

## Actual
- While loading, the tiles row is 88 px with no badges or caption. Once loaded it is 106 px, and both charts move down by 18 px (`screenshots/Dashboard-Sales-Statistics-KPI-Tiles-Layout-Shift/01-…`, `02-…`).
- CLS was 0.116–0.135 on 12 of 12 loads, with and without throttling. Without this entry the page would score about 0.05.

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront Frontend | FAIL | package `screenshots/01,02`, `layout/edge-unthrottled-fullload.json` |
| 2. Backend Admin | N/A — not probed by the investigation | |
| 3. GraphQL xAPI | PASS | `network/stats-operations.md`: 200 with no `errors[]` |
| 4. Platform REST API | N/A — not probed by the investigation | |

**Owning layer:** Layer 1 — Storefront.

## Root Cause Analysis
The evidence package is at `reports/regression/REG-2026-12-10-W6-0836/evidence/LAYOUT-PAGE-CLS-DASHBOARD-001/` (`root-cause.md` §3–§5). Three things combine:
- The badge has `v-if="change !== null"` (`reporting-change-badge.vue:3`).
- The caption has `v-if="caption"` (`reporting-kpi-tile.vue:11`), and the caption is undefined while `projectedRevenue` is null (`reporting-panel.vue:229`).
- The tiles row (`reporting-panel.vue:26`) has no min-height.

**Regression:** introduced by vc-frontend PR #2625 (VCST-6258), first tagged in 2.63.0. The case passed on 2.62.0-pr-2552. The block is absent from the stable bundles v16 (2.59.2) and v15 (2.51.4), so no hotfix is needed.

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 1 — Storefront
- **Suggested repo:** VirtoCommerce/vc-frontend
- **repoKind:** frontend
- **Ownership hint:** platform
- **Component / module:** vc-frontend `client-app/shared/reporting` (Sales Statistics on the account dashboard)
- **RCA anchor:** `client-app/shared/reporting/components/reporting-kpi-tile.vue:7,11`, `reporting-change-badge.vue:3`, `reporting-panel.vue:26`
- **Routing confidence:** HIGH
