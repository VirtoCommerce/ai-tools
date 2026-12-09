# Sprint 26-24 · W0 Smoke gate — report

Run `REG-2026-12-09-W0-1809` · env `vcst` (platform 3.1111.0, theme 2.64.0-alpha.2728) · persona set S1 · owner Elena Mutykova.
Started with `delivery.json` not fresh (the delivery re-check was still running); the owner chose to run W0 now. The check finished READY afterwards (99 tickets) and is posted on VCST-7097.

## Result — RED (smoke gate is binary)

Suite 042: 34 cases · **PASS 28 · FAIL 1 · BLOCKED 0 · SKIPPED 5** (explicit `Automation_Status=Manual`). One attempt, `playwright-chrome`, about 25 min.

## The FAIL

| Case | Verdict | What |
|---|---|---|
| SMK-034 | ENV_CONFIG (fixed, re-run PASS) | Saved Skyflow card 0015 + CVV + Place order stays on `/checkout/payment`. `authorizePayment` answers 200 `isSuccess=false`: "The card transaction proxy is not allowed. Check Payments:AuthorizeNet:AllowedProxyEndpoints / AllowedProxyHttpClientNames". The buyer sees no error; order `3c7710ce-5a15-4e28-8de7-cbe571bbae55` is left in Payment required. |

The same Skyflow saved-card flow returned `isSuccess:true` on 2026-10-29 (KB-78638393), before `authorizenetpayment` moved to 3.1007.0 after delivery. It is probably stand configuration, and the silent failure is a defect either way. **Resolved:** the vcst-qa manifest lacked the two AuthorizeNet allow-list keys that module 3.1006.0+ requires (VCST-7207); vc-deploy-dev#7250 added them, and a re-run passed (order CO261209-00004, isSuccess=true). Evidence: `reports/regression/REG-2026-12-09-W0-1809/evidence/SMK-034/`. A separate frontend defect remains (no buyer-facing error when authorizePayment fails), not yet filed. Other stands will need the same keys.

## Not failures

- SKIPPED (5): SMK-009, 018, 019, 029, 030 are intentional manual gates on features that still exist (`BY_DESIGN`). SMK-009 and SMK-018 look automatable.
- Case repairs found (cases passed): SMK-028 (step blocked by client validation), SMK-020 (drifted cart-link selector, `MULTI_ORG_11` has no known password name). Not fixed yet.
- Incidental: product images on a dead host `starmarket-platform.demo` (`DATA`); a profile form that ignored an edit once (SMK-025, not reproduced).
- Orders left on the S1 account in Payment required: CO261209-00001 (SMK-013) and `3c7710ce-…` (SMK-034). Cleanup is the cases' own step.

## Before the next owner continues

- W1 and every wave after it depend on W0. A red gate stops the release: decide whether to continue past SMK-034 (it is a payments case, outside the W1 scope).
- `bl:fresh` marked BL-PAY-003 SUSPECT; the YAML changes under `.claude/knowledge/oracles/` are uncommitted.
- Nothing is filed and nothing is pushed beyond the claim branch. BL-PAY-003 was marked SUSPECT by bl:fresh because of SMK-034; with the cause explained, that mark deserves a re-check before it ships.
