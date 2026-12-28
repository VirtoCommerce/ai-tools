# W1 — Authentication, impersonation and security · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7426 · Run: `REG-2026-12-23-2311-W1` · persona set S2 · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. Three lanes: chrome (114, 114a, 033), edge (082, 032),
firefox (044, 031). Triaged overnight; **the verdicts below are waiting for review.** Nothing has been filed and no
report has been posted.

| Suite | Cases | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 114 Passkeys | 22 | 17 | 2 | 3 | 0 |
| 114a Passkeys + MFA | 1 | 0 | 0 | 1 | 0 |
| 033 Company members & account | 31 | 20 | 0 | 5 | 6 |
| 082 Impersonation | 48 | 31 | 12 | 4 | 1 |
| 032 Sessions & tokens | 20 | 16 | 1 | 0 | 3 |
| 044 Security | 36 | 30 | 1 | 1 | 4 |
| 031 Login & register | 37 | 22 | 1 | 3 | 11 |

**Verdict: one security-relevant finding — impersonation session handling after revert (IMP-012, filed as VCST-7439).** Not seen in sprint-26-24, but 082 did not get that far
there, so whether it is new in this build is unknown. (The missing desktop "logged in as" banner is intended: PR #2701.) Every other FAIL is a known bug,
a pending product decision or a broken case. The themeSnapshot 400 was never the only failing check.

## FAILs and BLOCKEDs by verdict

- **REAL_BUG, filed:**
  - **IMP-012** (+ IMP-046) → [VCST-7439](https://virtocommerce.atlassian.net/browse/VCST-7439): session handling after Back to operator; details in the tracker, not here.
- **REAL_BUG (2 defects; one filed, one DRAFT):**
  - **IMP-049:** impersonating a locked target returns the right 400, but the storefront shows the generic "server is
    experiencing technical issues" message and /403.
  - **OBS-AUTH-080** → [VCST-7458](https://virtocommerce.atlassian.net/browse/VCST-7458) (filed 2026-12-24): on /account/profile the
    Last name field shows the placeholder "Enter your first name". The disabled Email field is not a bug.
- **REAL_BUG, filed (1):** SEC-PCI-007 → VCST-7034, reproduced again.
- **DUPLICATE (1):** PKS-011 → VCST-6594.
- **PENDING_DECISION (2):**
  - AUTH-028: org-scoped Login on behalf gets 403 since vc-platform#3191 (KB-EDFF73A1). If intended, the case is stale.
  - PKS-017: impersonated changePassword answers PasswordMismatch, not Access denied (KB-B93A97C4).
- **TEST_DEFECT (10):** IMP-010 (+ IMP-007, 008, 011, 025, 029, 038, 048) — they assert the desktop "{operator} logged in as" banner, which vc-frontend PR #2701 (VCST-6236, in 2.64.0+) removed on purpose; the mobile menu still shows it and the account menu footer offers Back to {operator}. Rewrite the assertions. AUTH-064 (expects 401, xAPI answers 200 Anonymous — KB-10CA57B4); IMP-035 (stale picker DOM).
- **ENV_CONFIG (4):** AUTH-036, 037, 038 (B2B-store role whitelist empty, KB-68D63D8C); SEC-SENSITIVE-001 (no App
  Insights access).
- **DATA (1):** IMP-015 — the shared Nora Manager account's password has drifted; not reset.
- **NOT_TESTABLE (13):**
  - AUTH-015, 019, 073 (exclusive email verification), PKS-009, 016 (store-wide passkey scheme, must run alone),
    PKS-012 (MFA window): left for WX. PKS-009/016 are not tagged [EXCLUSIVE] yet.
  - IMP-023, 026, 027, PKS-024, AUTH-081 leg 3: need request interception, which the real-user hook forbids.
  - AUTH-078: needs a sales-rep actor and the vc-frontend-next build.

## Before the next owner continues

- **Data left on vcst:** none from the runners. Order CO261224-00001 was cancelled, CO261223-00006 deleted, all
  AGENT-TEST contacts, orgs, roles and users created in this wave deleted and checked. Five older AGENT-TEST-SPEC
  customers (Dec 9–10) were left alone. Two refresh tokens of AGENT_POOL_SLOT_2 expire on their own.
- **Substitutions:** where a case named a shared account outside S2 (USR-007, MULTI_ORG_USER, TECHFLOW_BUYER,
  SUPPORT_AGENT), the runner used the lane account or an in-case AGENT-TEST fixture. 033 AUTH-079..082 name the
  vc-frontend-next PR #19 build; observed on vc-frontend.
- **Other observations (not ledgered):** xAPI `products` without `currencyCode` returns INVALID_OPERATION; the cart
  shipment address accepts `<script>` (rendered as text) while the address book rejects tags; raw i18n keys in the
  Admin role permission tree; after a refused impersonation the operator session stays silently signed in
  (KB-072B3B88); token revocation now invalidates access tokens on vcst (KB-7564A9BF disputed).
- **kb:** queued locally, not published (no kb write token). Confirmed: KB-65F26B96, KB-B93A97C4, KB-68D63D8C,
  KB-17F07922, KB-C41F690F, KB-222B85EF, KB-EDFF73A1, KB-9D80EE6B, KB-10CA57B4, KB-072B3B88, KB-B346C56A.
  Captured: KB-69D680C8. Disputed: KB-7564A9BF.
- **Machine:** C: fell to 277 MB free during this wave (lane HARs plus orphan HAR-scrub temp files of ~1.2 GB).
  The HARs are compressed into the run folder (`har/*.har.gz`).
