# WX — Exclusive window (suite 111 MFA + env-wide cases) · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7432 · vcst, Platform 3.1120.0, theme `2.66.0-alpha.2764`

Ran alone, after every other wave, on one owner's machine.

| Run | What | Pass | Fail | Blocked |
|---|---|---|---|---|
| `REG-2026-12-24-2216-WX` | the 38 `[EXCLUSIVE]` cases the domain waves skipped (002, 004, 029, 031, 070, 071), recorded into their own waves | 35 | 2 | 1 |
| `REG-2026-12-24-2359-WX111` | suite 111 in three windows on B2B-store `MultiFactorAuthentication.StoreMode`: Enabled (W2), CustomerChoice (W3), AdminManaged (W4); MFASF-029 alone afterwards | 19 | 2 | 7 |

**Verdict: no new blocking defect.** Suite 111 ran to the end for the first time (sprint-26-24 halted after
MFASF-001). Codes were read from the test mailbox (Ethereal IMAP, the open PR #832 config). The MFA core flows
pass: challenge, wrong-code handling, resend interval, the store modes, admin-managed users, the default mode
for new company users (VCST-7225). The one product finding in 111 is cosmetic: the countdown after Resend.

## FAILs and BLOCKEDs by verdict

- **REAL_BUG (2 defects; one filed, one DRAFT):**
  - **MFASF-003 (Low):** after Resend the countdown starts at "31 s" while the API returns 30 (2 of 2).
  - **AUTH-015, AUTH-019 (W1 ledger)** → [VCST-7473](https://virtocommerce.atlassian.net/browse/VCST-7473) (filed 2026-12-27): an unverified user on a store that requires verification gets
    `user_is_locked_out` and the generic "You have been blocked" page, never the storefront's verification message
    or a resend option. The same symptom has been seen since Platform 3.1109.0 (sprint-26-24 WX), so it is not new.
- **TEST_DEFECT (5):**
  - **MFASF-008:** asserts the desktop impersonation banner, which vc-frontend PR #2701 removed on purpose (same ruling as 082 in W1).
  - **MFASF-024, 025, 026, 028:** they fake the `GetMfaSettings` response with `page.route`, which the real-user hook refuses. They need a real lockout-disabled fixture instead.
- **DATA (3):**
  - **MFASF-018, 023:** the fixture seeder's `org-mfa-maintainer` role may not be put on an organization membership (400).
  - **FWL-077 (W6 ledger):** `WL_DISPOSABLE_ORG_PLATFORM_ID` was declared only in `aliases.vcst.json`, never in the base registry, so it never resolved.
- **NOT_TESTABLE (1):** MFASF-014 needs the vc-frontend-next build.

Repairs for every TEST_DEFECT and DATA row above are on `claude/qa-release/sprint-26-25-case-repairs`:
the 111 rows, the MFA fixture kinds, and the WL alias.

## Before the next owner continues

- **Settings:** B2B-store `StoreMode` is restored to `Disabled` and was read back after each window. `StoreNewUserMode`
  is back to unset. Every setting the `REG-2026-12-24-2216-WX` run touched was restored and read back: email verification, thumbnail job,
  white-labeling, asset URL, barcode search, ALCE0128 price/stock/visibility, the coupon promotion.
  `Stores.EmailVerificationEnabled` was already `false` before the run, although `stores.csv` declares `true`.
  The owner chose to leave it `false`.
- **Data left on vcst:** no AGENT-TEST accounts. The white-labeling cases left orphan logo and favicon blobs,
  and white-labeling records have no REST delete.
- **Tooling found on the way:**
  - The IMAP reader never saw mail that arrived after its session opened; it now re-selects the folder before each search.
  - While a window is open, the admin itself is challenged, because the admin belongs to B2B-store. The run used admin refresh tokens minted before each window; the code was read from the test mailbox.
- **Stale case text** (passed, wording only): AUTH-073, CART-044, CART-097, MFASF-012/015/016/019/022. Fixed on the repairs branch.
- **kb:** writes queued locally (confirm/dispute/capture from both runs), not published.
