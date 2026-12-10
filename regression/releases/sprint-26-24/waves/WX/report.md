# Sprint 26-24 · WX — Exclusive window (MFA setting + env-wide cases)

Owner Elena Kutasina (taken over from Danil Bayushev, who declined) · sub-task VCST-7262 · vcst (platform 3.1111.0,
theme 2.64.0-alpha.2728) · no persona set (original shared accounts) · 2026-12-10

Three runs, each alone on vcst:

| Run | Scope | Pass | Fail | Blocked |
|---|---|---|---|---|
| `REG-2026-12-10-WX-1516` | 44 `[EXCLUSIVE]` cases of 029, 070, 071, 004, 005, 031, 002, 093b (43 executed, 1 pre-flight skip) | 32 | 1 | 10 |
| `REG-2026-12-10-WX-1919` | suite 111, MFA platform setting (27 cases) | 0 | 0 | 27 |
| `REG-2026-12-10-WX-2020` | re-run of AUTH-015, AUTH-019, AUTH-073 (031), whose first runner hung | 0 | 1 | 2 |
| manual check | storefront MFA sign-in: 5 cases of 111 (MFASF-001, 002, 003, 016, 017), main path only | 5 partial | 0 | — |

The exclusive cases are recorded in their domain waves (W1, W2, W4, W6): `release:split` sends each suite to its own
wave. WX itself holds only suite 111.

## Env-wide state left changed, and restored

| What was left changed | Left by | Restored |
|---|---|---|
| B2B-store barcode-search fields | 004 runner, killed with the first session | top-level session, read back `{scannerEnabled:true, fields:[]}` |
| B2B-store `Stores.EmailVerificationRequired` / `Enabled` = true | 031 runner, hung on a blank edge tab | top-level session, both back to false |
| B2B-store `MultiFactorAuthentication.StoreMode` = Enabled | 111 runner, locked out (below) | operator in the Admin SPA; admin password grant back to 200 |
| AGENT-TEST MFA fixture `r111a001` | 111 runner | `mfa-fixtures.mjs --teardown`, zero residue |
| B2B-store `MultiFactorAuthentication.StoreMode` = AdminManaged | manual MFA check (below), on purpose | top-level session, back to Disabled; admin password grant 200 |

`MultiFactorAuthentication.EnableForNewUsers` now reads `false` (it was `null` before), which has the same effect.

## Suite 111 locks itself out (TEST_DEFECT)

The admin user belongs to B2B-store. When MFASF-001 switched the store's MFA mode to Enabled, the admin password grant
started answering `two_factor_required`. From then on the runner could not read MFA codes, could not restore the
setting, and could not tear down its own data. All 27 cases are BLOCKED; none of them is a product result.

Repair: mint an admin token before opening any MFA window, or use an admin outside B2B-store. Then re-run 111 alone.

## Manual MFA check (stand-in for suite 111)

While 111 waits for its repair, the storefront MFA sign-in was checked by hand in the chrome lane: B2B-store in
AdminManaged, one operator-owned account with user mode Required (kept on the stand for further manual checks).
It partially confirms MFASF-001, 002, 003, 016 and 017 (noted on their ledger rows); they stay BLOCKED until 111 re-runs
with every assertion.

| Check | Result |
|---|---|
| Password sign-in | the code step opens; the email is masked |
| Correct code | signed in; sign-in log `MFA succeeded: true` |
| Account → Security | "Two-factor authentication: On", set by the administrator, no toggle |
| Wrong code | "That code didn't work.", the fields cleared |
| Resend code (after the timer) | "New code sent.", the error cleared, the timer restarted |
| Back to sign in | the password form, email and password kept |

No defect. One code email reached the mailbox only after a resend, although the journal marked the first one Sent.
This does not replace 111: the Backoffice and the other store modes are still untested.

## FAIL and BLOCKED by verdict

| Verdict | Cases |
|---|---|
| REAL_BUG (DRAFT) | AUTH-019: an unverified user on a store that requires verification gets `user_is_locked_out` and the generic "You have been blocked" page, never the storefront's own "Email verification required" message (KB-782DA0DF, KB-20DAD219). The same lock was seen on 3.1109.0, so not new in this sprint |
| REAL_BUG | CART-020 → [VCST-7286](https://virtocommerce.atlassian.net/browse/VCST-7286): the cart line kept the old price 3–5 min after an admin price change while the catalog showed the new one (KB-055845A3); filed to the backlog |
| TEST_DEFECT | 111 × 27 (above) · CART-097: the admin grid will not save a 0 price, so the case must set it via REST |
| DATA | SRCH-FSORT-001/002/003/004/006: B2B-store's virtual catalog has no single-Color physical catalog and no legacy Priority facet |
| ENV_CONFIG | AUTH-015, AUTH-073: no test mailbox, and the journal redacts the confirmation link · FWL-064: the upload fixture lives in the worktree, which the lane cannot read |

## Next

- Repair suite 111 and re-run it alone; only the storefront AdminManaged path has been checked, by hand.
- File AUTH-019 if confirmed.
