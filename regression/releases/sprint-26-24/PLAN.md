# Sprint 26-24 regression — waves

The plan, scope, risk and test approach: [`docs/Sprint plans/sprint-26-24-test-plan.md`](../../../docs/Sprint%20plans/sprint-26-24-test-plan.md).
This file only says how the run is split. Regression ticket: VCST-7097. Build pinned 2026-12-09 (`/preflight`, no drift): **Platform 3.1111.0**, theme **`2.64.0-alpha.2728`** = vc-frontend `dev` @ `01657d29`. Six modules run Subscriptions PR builds: Orders `3.1025.0-pr-516-4640`, ProductSubscription `3.1000.0-pr-1-3aaa`, XCart `3.1050.0-pr-152-7908`, Payment `3.1016.0-pr-81-7937`, XOrder `3.1020.0-pr-56-8568`, Authorize.Net `3.1006.0-pr-16-24cd`. A later deploy is re-pinned with `/qa-test-plan 26-24 --update`.

## Not delivered

`npm run release:delivery -- sprint-26-24` (2026-12-09, theme alpha.2728 @ `01657d29`, 97 tickets): **NOT READY** — 53 DELIVERED, 27 NO_CODE, 3 MASS, 1 PARTIAL, 6 INCOMPLETE, 7 UNKNOWN. Raw result: `delivery.json`.

| Ticket | Verdict | What is missing | Wave | What to do |
|---|---|---|---|---|
| VCST-6920 Catalog manager MCP toolset | **PARTIAL** | catalog#924, pricing#246, inventory#174 not merged (mcp#8 IN, store#205 OUT). Not Done — Ready for test | none (back office) | Not regression scope; listed because it is PARTIAL |
| VCST-7115 | UNKNOWN | order#515 vs Orders `3.1025.0-pr-516-4640` (PR build, cannot compare) | W3 | Confirm the fix is in the PR build before reading a FAIL |
| VCST-6559, 6554, 6553, 6547 | UNKNOWN | order#512 vs the same Orders PR build | W3 | Same |
| VCST-7107 | UNKNOWN | x-order#60 vs XOrder `3.1020.0-pr-56-8568` | W1 / W3 | Same; the denial pair (§12 of the plan) needs it |
| VCST-6485 | UNKNOWN | x-cart#159 vs XCart `3.1050.0-pr-152-7908` | W2 | Same; pack-size cases |
| VCST-6296, 6245, 6239, 6236 | INCOMPLETE | #2768 / #2756 / #2717 show OUT | W6 | Noise: merged into `feat/VCST-6235-preferences-menu`, which reached `dev` through #2701 (IN). Treat as delivered |

## Waves

W0 runs first and alone. W1–W6 depend on W0 only and run in parallel, one owner each. WX runs last and alone.
Sizes from `npm run regression:plan -- <suites>` on 2026-12-09.

| Wave | Domain | Suites | Persona set | Cases | Work | Wall clock (3 lanes) |
|------|--------|--------|-------------|-------|------|----------------------|
| W0 | Smoke gate | 042 | S1 | 34 | 18m | 18m |
| W1 | Security, sign-in & session | 044, 031, 032, 033 | S1 | 122 | 1h 11m | 25m |
| W2 | Cart, checkout & payments | 028, 029, 011, 040a, 040b, 040c, 041 | S2 | 239 | 2h 27m | 49m |
| W3 | Orders & quotes | 014, 015 | S3 | 102 | 55m | 34m |
| W4 | Catalog, search & product page | 001, 002, 003, 004, 005, 009 | S4 | 236 | 2h 1m | 42m |
| W5 | Company, members, lists & storefront plugins | 006, 007, 008, 081, 093b | — (originals) | 234 | 2h 8m | 45m |
| W6 | Header, footer, UI kit, a11y & i18n | 045, 046, 048c, 070, 071 | S5 | 197 | 1h 29m | 36m |
| WX | Exclusive window — MFA setting + env-wide cases | 111 + 37 `[EXCLUSIVE]` cases (§WX) | any | 27 + 37 | 1h 30m + 25m | 1h 30m + 8m |

Claim a wave with `/qa-run sprint:26-24 <wave> --claim`; see who holds what with `/qa-run sprint:26-24 status`.

## WX

WX runs after every other wave, one owner, alone, and restores every setting it changes in Cleanup. It holds:

- **Whole suite:** 111 (platform setting `MultiFactorAuthentication`; VCST-7102 "MFA by default for new users" and VCST-6506 wrong-code cap).
- **The 37 `[EXCLUSIVE]` cases the domain waves record as `BLOCKED (exclusive:)`** and do not run, in 028, 029 (W2), 002, 004, 005 (W4), 044 (W1), 070, 071 (W6), 093b (W5). Run exactly them with `npm run regression:plan -- <the W1–W6 suites> --exclusive`.

## Prerequisites

- **Before W0, once:** the deploy has settled (`/preflight` shows no drift) and `release.json` `env` is re-pinned (`--update`). Then `npm run seed:wave-personas -- --fixtures` (persona clones and their orders for S1–S5). Each owner binds their set before the run: `npm run persona:use -- <set> --release sprint-26-24 --wave <W>`, and `--clear` after.
- **W6:** footer selectors re-synced first (plan GAP-21) — the header was synced in ai-tools#752, the footer (vc-frontend#2768) was not.
- **W2:** payment sandboxes reachable for Skyflow, Authorize.Net and Datatrans; VCST-7207 notes that the native-payment-methods fix was still in progress — check it is deployed before reading a W2 FAIL there as new.
- **MFA settings at their defaults** for W1–W6. Only WX changes them.
- Nobody re-seeds while another wave is running.

## Not in scope

- §5.1.2 Backend suites (28): listed in the plan, not waved — this is the "only theme" regression. Most of the sprint's security fixes are back-office or REST denials and run there.
- Suites 121 and 122 (vc-frontend-next): its own stand.
- The five §5.3 exploratory charters: `/qa-exploratory sprint`, isolated from the regression pool; EXP-03 (Auth) flips MFA and runs only when no wave is active.
- Proposed new suites (GraphQL xQuote, SQL Queries, storefront Subscriptions) and the §6 new cases: authored per ticket, not run here.
- Stories still in Ready for test / Tested at drafting (Subscriptions 6863–6866, 7036, 6934, 7174): added by `--update` when they reach Done.
