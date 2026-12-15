# Sprint 26-24 · W1 Security, sign-in & session — report

Run `REG-2026-12-09-W1-1839` · env `vcst` (platform 3.1111.0, theme 2.64.0-alpha.2728) · persona set S1 · owner Elena Mutykova.
`delivery.json` READY (fresh). W0 was red (SMK-034, since fixed on the stand); the owner chose to run W1 right after it.
The platform restarted at about 17:54Z (config deploy vc-deploy-dev#7250) while the wave was running. Traces were checked against it; no verdict depends on the restart.

## Result

Suites 031, 044, 032, 033: 123 cases · **PASS 68 · FAIL 7 · BLOCKED 24 · SKIPPED 24** (20 Manual, 4 Deprecated). One attempt each, no retries.
Gate: **cannot be evaluated** — blocked is 19.5% (limit 10%), and 2 candidates were High.

## FAIL (7)

| Case | Verdict | What |
|---|---|---|
| AUTH-028 | PENDING_DECISION | Login on behalf by an org-role holder gets 403 `insufficient_access` on `/connect/token`; platform changed since 3.1090.0 (KB-ED1C3F63). Needs a product decision before a ticket. |
| SEC-PCI-007 | REAL_BUG, known | Forged CyberSource token accepted: VCST-7034, replayed. No new ticket. |
| SEC-SENSITIVE-002 | TEST_DEFECT | Stack trace in GraphQL errors: stand runs Development mode. |
| SEC-SESSION-001 | TEST_DEFECT | Expectation of a sign-in prompt was never in the spec; guest-checkout store goes to an empty anonymous cart. |
| AUTH-057, AUTH-063 | TEST_DEFECT | Revocation works; xAPI answers 200 anonymous, not 401. |
| AUTH-088 | TEST_DEFECT | Marketing group sits in the first column; placement is not in the spec. |

## BLOCKED (24)

- **Data (11):** AUTH-035, 039–042 (S1 org clone too thin, contacts status null); AUTH-064, 065, 074–077 (admin-write fixtures, shared TECHFLOW_BUYER / MULTI_ORG).
- **Environment (7):** AUTH-036–038 (B2B-store MembershipRolesWhitelist empty); AUTH-015, 019, 073 (Stores.EmailVerificationRequired is false; no case carries `[EXCLUSIVE]`, so WX never selects them — fourth release); SEC-SENSITIVE-001 (App Insights data plane refused; client half passed).
- **Not testable here (5):** AUTH-078–082 target vc-frontend-next.
- **Case defect (1):** AUTH-049 needs a second isolated browser context.

## SKIPPED (24)

20 intentional Manual gates, many automatable (AUTH-021, 022–024, 029–033, 066–068; SSO 025/026 in part); 4 Deprecated rows merged on 2026-11-05.

## Findings

- SEC-AUTH-004 and SEC-PAT-002 ran and passed: persistent token validation is in effect.
- Incidental, not filed: products query intermittently fails `INVALID_OPERATION` in PromotionPolicyBase (Medium); cart shipment address accepts HTML/script in line1 (Low); profile placeholder reads "Enter your first name" (Low).
- The S1 `USER_DEFAULT` clone rejected `TEST_USER_PASSWORD_VCST` (400, not retried); AUTH-084 ran on the slot-1 buyer. `MULTI_ORG_11` has no password name in the store.
- Nine Draft cases are promotable (AUTH-062, SEC-PCI-005/006, SEC-AUTH-001/002/004, SEC-PAT-001/002/003); nothing written.
- `bl:fresh`: BL-AUTH-002 and BL-AUTH-004 re-verified; 90 SUSPECT overall. YAML rides this wave's PR.

## Follow-ups (all open, none done)

Case repairs through `/qa-review-tests --fix`: SEC-SENSITIVE-002, SEC-SESSION-001, AUTH-057, 063, 088, 049. Fixtures and tags through `/qa-test-lifecycle`: multiOrg creator, S1 org clone, `[EXCLUSIVE]` on AUTH-015/019/073. Operator: refill the whitelist, App Insights data-plane access.
