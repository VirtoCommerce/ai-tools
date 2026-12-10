# Sprint 26-24 · W6 — Header, footer, UI kit, a11y & i18n

Owner Elena Kutasina · sub-task VCST-7261 · run `REG-2026-12-10-W6-0836` · vcst (platform 3.1111.0, theme 2.64.0-alpha.2728)
· persona set S5 · MCP browser lane playwright-edge only (operator's choice); 048c is runner-native (layout runner, headless chromium) · 2026-12-10 05:40–07:00 UTC

## Results per suite

| Suite | Pass | Fail | Blocked | Skipped | Note |
|---|---|---|---|---|---|
| 070 Whitelabeling Storefront | 29 | 1 | 9 | 18 | 8 blocked are `[EXCLUSIVE]` (WX) |
| 071 Whitelabeling Branding | 11 | 0 | 5 | 2 | 5 blocked are `[EXCLUSIVE]` (WX) |
| 046 Localization | 8 | 1 | 6 | 26 | |
| 045 Accessibility | 2 | 0 | 8 | 22 | |
| 048c Layout Stability (runner-native) | 36 | 8 | 3 | 0 | + 2 WARN (AAA target size only) |
| **Total** | **86** | **10** | **31** | **68** | 197 planned, 197 executed, 2 ambiguous (the WARNs) |

Skipped = `Automation_Status` Manual (65) or Deprecated (3) — not run by design.

## Stop on a shared cause (fixed)

The first pass of 070 blocked 28 cases on sign-in: the white-labeling accounts (wl-electronics, wl-fashion,
agent-test-wl-empty-employee …) were locked out on vcst — the same stale `WL_USER_ELECTRONICS` credential Sprint 26-23 WX
recorded. Fixed with the owner's OK by `seed-company-users.mjs wl` (password reconcile + lockout cleared on the 8 WL
logins; orgs, memberships and store white-labeling untouched). Re-run: 27 of 29 passed.

## FAILs by verdict

| Verdict | Cases |
|---|---|
| DUPLICATE (open bug) | LAYOUT-CLS-002 → VCST-6712 · LAYOUT-STR-001 → VCST-6708 · L10N-007 → VCST-7132, VCST-7133 |
| PENDING_DECISION | LAYOUT-CLS-001 (home CLS 0.399) and LAYOUT-IMG-001 (header logo without width): their bugs VCST-6710 / VCST-6709 were **Cancelled with no comment** — reopen or accept |
| REAL_BUG | LAYOUT-PAGE-CLS-DASHBOARD-001 — /account/dashboard CLS 0.116–0.135, Sales Statistics KPI tiles reserve no space: filed **VCST-7270** (pre-existing since theme 2.63.0) |
| TEST_DEFECT | LAYOUT-TGT-001, LAYOUT-COMP-HEADER-003 — BL-UI-006's 8px gap is stricter than WCAG 2.5.8; deferred to `/qa-review-oracles bl` as in sprint-26-22 and stable-16, case unchanged · LAYOUT-CNT-001 — probe fixed (`measure-layout.ts`), re-run PASS · FWL-079 — expectation misread `info.vue`; case rewritten, re-run PASS |

## BLOCKED causes and the fix

| Cause | Cases | Fix |
|---|---|---|
| `[EXCLUSIVE]` — changes what every wave reads | 070: FWL-001, 009, 058, 071, 072, 073, 076, 077 · 071: FWL-005, 007, 008, 061, 064 | run in WX (VCST-7262) |
| Needs the vc-frontend-next build (PR #19) | L10N-001…006 | NOT_TESTABLE here; tag for the fork build |
| Persona fixtures: no addresses / lists / orders, variant-picker master not seeded | A11Y-SORT-001…003, SR-006, CC-004, KB-006, KB-007, VCP-001 | seed for the S5 USER/USER_DEFAULT clones (`seed:wishlists`, `seed:variant-picker`, addresses, orders); the runner ran these as the slot-3 pool account after a `USER_PASSWORD_VCST` sign-in failed |
| Storybook host answers 503 | LAYOUT-COMP-VCBUTTON-005, 006 | ask the delivery manager, re-run |
| Steps (repaired, re-run) | LAYOUT-COMP-VCINPUT-002 — `/sign-in` opens on the one-time-code form; re-run FAILs on the 16px push of open VCST-6713 · FWL-057 — no member-token step; re-run FAILs on open VCST-7059 (cross-org branding read) | DUPLICATE |

## Real bugs

None new in this release. Pre-existing and open: VCST-6712, VCST-6708, VCST-7132, VCST-7133, VCST-6713, VCST-7059. Pre-existing, ticket
cancelled: VCST-6710, VCST-6709 (decision pending). Filed in this wave: VCST-7270 (/account/dashboard CLS, since theme 2.63.0).

## kb

Captured KB-860D7C5B; confirmed KB-B77CCAE5, KB-E93739D7, KB-5D9B8B9E — queued, not published yet (the kb GitHub token
was rejected).

## Before the next owner continues

Nothing is left unrun. Case repairs are done (048c CNT-001 probe, VCINPUT-002 selectors; 070 FWL-079, FWL-057). Open: the
BL-UI-006 oracle decision (TGT-001, HEADER-003), the 045 persona fixtures, the VCST-6710 / 6709 decision, and a Storybook re-run.
