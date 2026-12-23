# Sprint 26-25 regression — waves

The plan, scope, risk and test approach: [`docs/Sprint plans/sprint-26-25-test-plan.md`](../../../docs/Sprint%20plans/sprint-26-25-test-plan.md).
This file only says how the run is split. Regression ticket: VCST-7302. Build pinned 2026-12-23: **Platform 3.1120.0**, theme **`2.66.0-alpha.2764`**, deployed by [vc-deploy-dev#7370](https://github.com/VirtoCommerce/vc-deploy-dev/pull/7370) (the stand ran 3.1119.0 / alpha.2763 before it). No wave runs before it lands; W0 is repeated on it. A later deploy is re-pinned with `/qa-test-plan 26-25 --update`.

**The stand was restored on 2026-12-23.** On 2026-12-21 a regression script deleted every category and product on vcst; the platform now runs on a restored database (vc-deploy-dev#7369), and the Product and Category indexes were rebuilt (5,307 / 646). Fixtures created after the restore point are gone: check and re-seed before W0 (§Prerequisites).

## Not delivered

Checked 2026-12-23 against Platform 3.1119.0 / theme alpha.2763 (`delivery.json`; run from the main checkout, where the `vc-qa-scripts` vc-secrets task supplies the Jira token): 44 delivered, 30 no code, 3 flagged, no `PARTIAL`.

| Ticket | Flag | Finding | Resolution |
|---|---|---|---|
| VCST-7415 | NOT_DELIVERED | vc-frontend#2816 merged 2026-12-23 12:51 UTC, after alpha.2763 | in theme alpha.2764 (vc-deploy-dev#7370) |
| VCST-5508 | NOT_DELIVERED | vc-platform#3119, #3218 not in 3.1119.0 (#3120 is not going to be merged) | in Platform 3.1120.0 (vc-deploy-dev#7370) |
| VCST-6244 | INCOMPLETE | false flag: #2793 was merged into `feat/VCST-6244-mobile-menu`, which reached `dev` with #2792 — its code is in alpha.2763 | delivered; nothing to do |

Re-run `release:delivery` after #7370 lands; VCST-7415 and VCST-5508 should then read DELIVERED.

Known from the plan: VCST-7287 / 7288 were reverted by vc-frontend#2781 (no net change); VCST-7324, 7175, 7113, 7272, 6666, 6382, 6958, 6299, 5591 have no PR in the sprint window (code path unverified).

## Waves

W0 runs first and alone. WS and W1–W6 depend on W0 only and run in parallel, one owner each. WX runs last and alone.
Sizes from `npm run regression:plan -- <suites>` on 2026-12-23.

| Wave | Domain | Suites | Persona set | Cases | Work | Wall clock (3 lanes) |
|------|--------|--------|-------------|-------|------|----------------------|
| W0 | Smoke gate | 042 | S1 | 34 | 18m | 18m |
| **WS** | **AI Factory stories — full testing** | `/qa-test` × 8 stories, then 014, 014b, 120, 009, 072 | S1 | 8 stories + 231 | 8 × `/qa-test` + 2h 41m | + 1h |
| W1 | Security, sign-in & passkeys | 044, 031, 032, 033, 082, 114, 114a | S2 | 195 | 4h 21m | 2h |
| W2 | Cart, checkout & pricing | 028, 029, 011, 013, 077 | S3 | 233 | 2h 26m | 1h |
| W3 | Catalog, search & product page | 001, 002, 003, 004 | S4 | 157 | 1h 16m | 32m |
| W4 | Configurable products regression | 072b, 072c, 072d, 072e, 072f | S5 | 241 | 1h 51m | 40m |
| W5 | Company, members & lists | 006, 007 | — (originals) | 152 | 48m | 28m |
| W6 | Shell, UI kit, a11y & i18n — Bridge soft look | 045, 046, 048, 048c, 070, 071 | S6 | 216 | 1h 44m | 36m |
| WX | Exclusive window — MFA setting + env-wide cases | 111 + 38 `[EXCLUSIVE]` cases (§WX) | any | 28 + 38 | 1h 30m + 27m | 1h 30m + 11m |

Claim a wave with `/qa-run sprint:26-25 <wave> --claim`; see who holds what with `/qa-run sprint:26-25 status`.

## WS — the AI Factory stories

Full testing, not a regression pass: each story runs through `/qa-test VCST-XXXX vcst` (context, approved strategy,
checklist over every AC, execution, verdict), then the wave runs its suites.

| Story | What | Notes |
|-------|------|-------|
| VCST-7320 | xAPI: order search by product name and SKU, line items in the order list | Scope pair: own orders vs organization orders; other buyers' orders never returned |
| VCST-7321 | xAPI: purchased products for "Order by item" | Counts, last price paid, history, quick filters with counts, paging |
| VCST-7322 | Quick reorder view, row expand, quick view, Reorder popup, search by product | Old table view removed — 014/014b/120 rows written for it are stale, not bugs |
| VCST-7323 | "Order by item" view | **No price chart** (decision 2026-12-22): a missing chart is not a bug |
| VCST-7324 | Mercury styles for both views | Light and dark, 375 px, WCAG AA |
| VCST-7362 | Status chips, All/My orders in the account menu, Orders/Items tabs | **No status chips in Items** (update 2026-12-22); chips in Orders only |
| VCST-7308 | New configurator: long lists with filters, quantity in an option | Whether a section that allows a quantity change exists on vcst is a question for the ticket |
| VCST-7290 | Focus zone for checklist links | Configurator only: the cart part moved to VCST-7049 |

The wave's buyer (set S1 clone) needs many orders that repeat products, orders in several statuses and an
organization member without "All orders"; the case creates what the seed does not hold.

## WX

WX runs after every other wave, one owner, alone, and restores every setting it changes in Cleanup. It holds:

- **Whole suite:** 111 (platform setting `MultiFactorAuthentication`; default MFA mode VCST-7225, code lifetime VCST-7167).
- **The 38 `[EXCLUSIVE]` cases the domain waves record as `BLOCKED (exclusive:)`** and do not run, in 029 (W2), 002, 004 (W3), 031 (W1), 070, 071 (W6). Run exactly them with `npm run regression:plan -- <the WS, W1–W6 suites> --exclusive`.

## Prerequisites

- **Before W0, once:** `/preflight` shows no drift; `release:delivery` run (§Not delivered); fixtures checked with `npm run models:check -- --plan <profile>` and re-seeded where the restore lost them; `npm run selectors:sync` (the kit styles moved into the app); then `npm run seed:wave-personas -- --fixtures` (persona clones and their orders for S1–S6). Each owner binds their set before the run: `npm run persona:use -- <set> --release sprint-26-25 --wave <W>`, and `--clear` after.
- **WS:** stale 014 / 014b / 120 rows repaired through `/qa-test-lifecycle` or recorded stale in the ledger before claiming.
- **MFA settings at their defaults** for W0–W6. Only WX changes them.
- Nobody re-seeds while another wave is running.

## Not in scope

- §5.1.2 Backend suites (33): listed in the plan, not waved — this is the "only theme" regression.
- Suites 121 and 122 (vc-frontend-next): its own stand.
- The four §5.3 exploratory charters: `/qa-exploratory sprint`, isolated from the regression pool; EXP-04 flips MFA and runs only when no wave is active.
- The §6 new cases outside WS: authored per ticket, not run here.
- Stories that reach Done after 2026-12-23: added by `--update`.
