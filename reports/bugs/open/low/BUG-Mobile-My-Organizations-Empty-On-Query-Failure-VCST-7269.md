# BUG: Mobile My organizations list is empty with end-of-list copy and throws an uncaught ApolloError when GetOrganizations fails `[Low]`
## Status: READY_TO_SUBMIT
**Found by:** agent — regression REG-2026-12-09-W5-2154

**Tracker:** VCST-7269 (relates to VCST-7097, VCST-6826) · **Env:** vcst, Theme 2.64.0-alpha.2728 (platform/module versions not captured: GitHub MCP down, `gh api` 401; the page makes no server call)

## Summary
At 375x812, when `GetOrganizations` fails, Corporate > My organizations shows 0 rows and "You have reached the end of the list.", and an uncaught `ApolloError` reaches the page. The global error toast IS shown; the panel has no inline error state or retry. **The fault is injected** (`page.route` fulfil/abort on that operation only); the server was never reached.

## Steps to reproduce
Package `evidence-index.md` `## Steps to reproduce` (8 steps): sign in as `@td(MULTI_ORG_TF_BR_ALT.email)`, open Main menu > Corporate > My organizations with a `GetOrganizations`-only 500 route installed.

## Expected / Actual
- Expected: inline error state with retry; no end-of-list copy on failure; no uncaught page error.
- Actual: empty panel with end-of-list copy, one uncaught `ApolloError` per opening, 2 failing calls ~1 s apart. 5/5 injections (500 x3, abort, 200 with `errors[]`), control 2/2 clean.

![](../../screenshots/Mobile-My-Organizations-Empty-On-Query-Failure/B2C-ORG-070-mobile-orglist-500-empty.png)

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront Frontend | FAIL | screenshot above, package `console/console-fault-500.txt` |
| 2. Backend Admin | N/A — not probed by the investigation | |
| 3. GraphQL xAPI | N/A — not probed by the investigation | failure injected client-side |
| 4. Platform REST API | N/A — not probed by the investigation | |

**Owning layer:** Layer 1 (client error handling).

## Root Cause Analysis
Inferred, source not read: the mobile org menu neither catches the rejected query nor branches on its `error` state. Detail: package `root-cause.md` §3–§5 (`reports/regression/REG-2026-12-09-W5-2154/evidence/org-070-getorganizations/`). Severity Low: only on a failed query, toast informs, navigation intact, recovery clean.

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 1 — Storefront
- **Suggested repo:** VirtoCommerce/vc-frontend
- **repoKind:** frontend
- **Ownership hint:** platform
- **Component / module:** mobile menu, organizations list
- **RCA anchor:** `client-app/shared/layout/components/header/_internal/mobile-menu/menus/multi-organisation-menu.vue` (from an earlier source read, not this build)
- **Routing confidence:** MEDIUM (layer proven by injection; file inferred)
- **Auto-fix labels (`vc-fix`, `qa-autofix`):** withheld — the repro needs an injected fault and the code site is unconfirmed (Gate 0 "when in doubt, withhold").
