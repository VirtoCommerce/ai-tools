# Sprint 26-24 · WX — Exclusive window (MFA setting + env-wide cases)

Owner Elena Kutasina (taken over from Danil Bayushev, who declined) · sub-task VCST-7262 · vcst (platform 3.1111.0,
theme 2.64.0-alpha.2728) · no persona set (original shared accounts) · 2026-12-10

Four runs, each alone on vcst:

| Run | Scope | Pass | Fail | Blocked |
|---|---|---|---|---|
| `REG-2026-12-10-WX-1516` | 44 `[EXCLUSIVE]` cases of 029, 070, 071, 004, 005, 031, 002, 093b (43 executed, 1 pre-flight skip) | 32 | 1 | 10 |
| `REG-2026-12-10-WX-1919` | suite 111, MFA platform setting (27 cases) | 0 | 0 | 27 |
| `REG-2026-12-10-WX-2020` | re-run of AUTH-015, AUTH-019, AUTH-073 (031), whose first runner hung | 0 | 1 | 2 |
| `REG-2026-12-10-WX-2203` | re-run of 5 cases of 111 (MFASF-001, 002, 003, 016, 017), admin token minted before each MFA window | 3 | 0 | 2 |

The exclusive cases are recorded in their domain waves (W1, W2, W4, W6): `release:split` sends each suite to its own
wave. WX itself holds only suite 111.

## Env-wide state left changed, and restored

| What was left changed | Left by | Restored |
|---|---|---|
| B2B-store barcode-search fields | 004 runner, killed with the first session | top-level session, read back `{scannerEnabled:true, fields:[]}` |
| B2B-store `Stores.EmailVerificationRequired` / `Enabled` = true | 031 runner, hung on a blank edge tab | top-level session, both back to false |
| B2B-store `MultiFactorAuthentication.StoreMode` = Enabled | 111 runner, locked out (below) | operator in the Admin SPA; admin password grant back to 200 |
| AGENT-TEST MFA fixture `r111a001` | 111 runner | `mfa-fixtures.mjs --teardown`, zero residue |
| B2B-store `MultiFactorAuthentication.StoreMode` = AdminManaged, CustomerChoice, Enabled | a hand check and the 111 re-run windows (below), on purpose | top-level session, back to Disabled after each; admin password grant 200 |

`MultiFactorAuthentication.EnableForNewUsers` now reads `false` (it was `null` before), which has the same effect.

## Suite 111 locks itself out (TEST_DEFECT)

The admin user belongs to B2B-store. When MFASF-001 switched the store's MFA mode to Enabled, the admin password grant
started answering `two_factor_required`. From then on the runner could not read MFA codes, could not restore the
setting, and could not tear down its own data. All 27 cases are BLOCKED; none of them is a product result.

Repair: mint an admin token before opening any MFA window, or use an admin outside B2B-store. Then re-run 111 alone.

## Suite 111 re-run (`REG-2026-12-10-WX-2203`)

The self-lockout is avoided: two admin refresh tokens are minted before any MFA window; the runner takes its bearer
through `mfa-fixtures.mjs` `init()` with `VC_ADMIN_REFRESH_FILE`, and the operator token opens, switches and closes the
windows. Three windows, one after another: W4 AdminManaged → W3 CustomerChoice → W2 Enabled.

| Case | Window | Result |
|---|---|---|
| MFASF-016 | W4 AdminManaged | PASS, every assertion |
| MFASF-017 | W3 CustomerChoice | PASS, every assertion |
| MFASF-001 | W2 Enabled | PASS on the operator's own account (deviation: not created in the case) |
| MFASF-002 | W2 Enabled | BLOCKED (ENV_CONFIG): everything but the real-code step passed |
| MFASF-003 | W2 Enabled | BLOCKED (ENV_CONFIG): everything but the newest-code step passed |

The vcst notification journal redacts the MFA email body (KB-6647B822), so a fixture account's code cannot be read.
001–003 were re-run on an operator-owned account with codes from its real mailbox: 001 passed; for 002 and 003 the code
emails (all `Sent` in the journal, no error) reached the mailbox late, and the code that arrived had already been
superseded. A sign-in code session expires within ~17 min (`Your sign-in session has expired. Sign in again.`). Earlier,
a hand check had partly covered the same storefront path. B2B-store is back to MFA Disabled.

The other 22 cases of 111 still carry the 1919 lockout BLOCK.

## FAIL and BLOCKED by verdict

| Verdict | Cases |
|---|---|
| REAL_BUG (DRAFT) | AUTH-019: an unverified user on a store that requires verification gets `user_is_locked_out` and the generic "You have been blocked" page, never the storefront's own "Email verification required" message (KB-782DA0DF, KB-20DAD219). The same lock was seen on 3.1109.0, so not new in this sprint |
| REAL_BUG | CART-020 → [VCST-7286](https://virtocommerce.atlassian.net/browse/VCST-7286): the cart line kept the old price 3–5 min after an admin price change while the catalog showed the new one (KB-055845A3); filed to the backlog |
| TEST_DEFECT | 111 × 22 not re-run (above) · CART-097: the admin grid will not save a 0 price, so the case must set it via REST |
| DATA | SRCH-FSORT-001/002/003/004/006: B2B-store's virtual catalog has no single-Color physical catalog and no legacy Priority facet |
| ENV_CONFIG | MFASF-002, MFASF-003: the journal redacts the MFA code and there is no test mailbox · AUTH-015, AUTH-073: no test mailbox, and the journal redacts the confirmation link · FWL-064: the upload fixture lives in the worktree, which the lane cannot read |

## Next

- Re-run the other 22 cases of 111 the same way (admin refresh token before each window).
- MFASF-002/003 need a test mailbox on vcst (`EMAIL_SOURCE=mailbox`) for the real-code step.
- File AUTH-019 if confirmed.
