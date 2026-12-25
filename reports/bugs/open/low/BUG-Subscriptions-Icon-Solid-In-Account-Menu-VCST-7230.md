# Account menu: Subscriptions icon renders as the legacy solid glyph

## Status: CONFIRMED
**Found by:** human

- **Ticket:** VCST-7230 · **Env:** vcst, storefront 2.64.0-pr-2701-be3f-be3fba7d; also `dev` @ 01657d2
- **Evidence:** reporter screenshot on the ticket; deployed bundle alias map lacks `refresh`; source anchor below. Live UI re-check BLOCKED (built-in browser signed out of the storefront).

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront Frontend | FAIL | bundle alias map + source; ticket screenshot |
| 2. Backend Admin | N/A | not admin-visible |
| 3. GraphQL xAPI | N/A | icon name is client-side |
| 4. Platform REST API | N/A | — |

## Root Cause Analysis
`client-app/ui-kit/utilities/icon-aliases.ts` has no `refresh` alias and `icons/outline/refresh.svg` does not exist, so `resolveIcon("refresh")` (icons.ts) falls back to `icons/solid/refresh.svg` (20×20 filled).

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 1 — Storefront
- **Suggested repo:** VirtoCommerce/vc-frontend
- **repoKind:** frontend
- **Ownership hint:** platform
- **Component / module:** ui-kit icon aliases
- **RCA anchor:** client-app/ui-kit/utilities/icon-aliases.ts (ICON_ALIASES, no `refresh` key)
- **Routing confidence:** HIGH
