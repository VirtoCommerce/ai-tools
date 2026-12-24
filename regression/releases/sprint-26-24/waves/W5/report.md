# Sprint 26-24 · W5 Company, members, lists & storefront plugins — report

Run `REG-2026-12-09-W5-2154` · env `vcst` (platform 3.1111.0, theme 2.64.0-alpha.2728) · no persona set (original shared accounts) · owner Elena Mutykova.
`delivery.json` READY. **W0 was never run; the owner chose to run W5 without the smoke gate.**
App Insights correlation was skipped (no API keys in `.env.local`, same as W4).

## Result

Suites 081, 006, 007, 008, 093b: 234 cases · **PASS 122 · FAIL 17 · BLOCKED 46 · SKIPPED 49**.
One shared-cause stop: **008 halted after 3 PASS** (stand setting, below). The usage limit cut the first runners of 006 and 007; their finished cases were kept and the rest re-run on other lanes.

| Suite | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|
| 081 Cart & checkout plugins (all Manual) | 0 | 0 | 0 | 29 |
| 006 B2B Organization | 67 | 3 | 1 | 1 |
| 007 Lists & sharing | 40 | 12 | 12 | 13 |
| 008 Members | 3 | 0 | 31 | 6 |
| 093b Sales Rep hub | 12 | 2 | 2 | 0 |

## FAIL (17)

| Case | Verdict | What |
|---|---|---|
| B2C-ORG-078 | REAL_BUG, known | Switching organization signs the buyer out when the refresh is refused (`invalid_grant` ID2018), no notice. Spec VCST-6237 AC-15. Related **VCST-5317** is Done in Jira: add this run's evidence to the existing report and ask whether the ID2018 path is covered. |
| B2C-ORG-070 | REAL_BUG, filed **VCST-7269** | Mobile My organizations: when `GetOrganizations` fails the list is empty with end-of-list copy and an uncaught ApolloError fires (5 of 5 injections). A global error toast IS shown, so KB-19F3D66A's "no notice" is disputed. New defect, Low, vc-frontend (MEDIUM: source not read). |
| SR-HD-108, SR-HD-114 | REAL_BUG, known | Raw i18n keys for 1-8 s while the sales-rep locale loads; reproduced live. Already filed as **VCST-6396** (To do, Medium; linked to VCST-6015, VCST-6196): the plugin's init() calls the locale loader without await. The migration (VCST-6015) introduced it. Add this package to VCST-6396 as evidence. |
| B2C-LIST-035 | TEST_DEFECT | Reproduced live (10 px / 36 px), but BL-UI-002 allows Tailwind half-steps and 36 px is the ui-kit default: not a product bug. The case asserts a 4 px rule the oracle does not have. |
| B2C-LIST-045, 051, 052, 053, 054, 070, 071 | BY_DESIGN / not implemented | Recipient-page and notification gaps already carried by VCST-5332, VCST-5335, VCST-5724, VCST-6114/5723. LIST-054 needs a PO ruling (read-only recipient page?). |
| B2C-ORG-037 | TEST_DEFECT | The case asserts a sign-in organization prompt that does not exist (KB-B8AE01A5). |
| B2C-LIST-072, 074, 079, 080 | TEST_DEFECT | Copy drift ("any time" vs "at any time") and two unsettled `{HYPOTHESIS}` lines (recipient page message, recipient locale). |

## BLOCKED (46)

- **Stand setting, 31 cases of 008 (ENV_CONFIG):** store `B2B-store` has `Customer.MembershipRolesWhitelist` set to an empty override, so `organization.assignableRoles` returns no roles and the Invite / Edit role dialogs say "There are no roles available" (KB-68D63D8C; empty on this stand on six dates since 2026-10-03). 11 cases need it (MBR-004..008, 019, 023, 033, 036..038). The other 20 never ran because the runner stopped the suite. Not touched here.
- **Wrong actor / data (10):** 007 LIST-017..019, 023..026, 037 bound `USER_DEFAULT`, a personal account with no organization (cannot share). LIST-038 has no saved-for-later item. SR-HD-112: `SR_REP_DOCS` password drifted.
- **Test defect (3):** 007 LIST-016, LIST-043 (multi-recipient model), 006 ORG-069 (needs a delayed `GetOrganizations`).
- **Not testable (1):** LIST-082 needs a disposable customer the brief did not allow.
- **Exclusive (1):** SR-HD-106, recorded BLOCKED by the pre-flight; runs in WX.

## SKIPPED (49)

081 (29, all Manual), 007 (13 Manual), 008 (6 Deprecated), 006 (1 Manual).

## Findings

- 007 LIST-052/071 cite superseded KB-AA3C8721: re-point to KB-2F64A447. KB-F08EDA57 claims review thumbnails show as broken images; a live look shows they fall back to the original (see W4).
- The Admin SPA treats the empty whitelist as "no restriction" while the storefront offers no roles (KB-68D63D8C): a possible UX inconsistency.
- 006 ORG-059 passes, but its `/403` and "Access denied" lines are out of date: `/qa-review-tests`.
- kb: runners confirmed 21 entries and disputed KB-A26A8ACC; KB-19F3D66A and KB-A5541ACC were captured; KB-55448C88 duplicates KB-B8AE01A5 (queued by mistake).

## Before the next owner continues

Nothing is left to run in this wave. Open follow-ups, none done:

- **Decision, stand write:** refill the `Customer.MembershipRolesWhitelist` override on `vcst-qa` (Organization employee, Organization maintainer, Purchasing agent), then re-run suite 008, the 11 whitelist cases first (MBR-011 after MBR-010, MBR-021 after MBR-020).
- **Decisions:** LIST-054 read-only recipient page, LIST-080 recipient locale, LIST-079 recipient message.
- **Case repairs through `/qa-review-tests --fix`:** ORG-037, ORG-069, LIST-016..019/023..026/037 (org-member actor + second user), LIST-043, 072, 074, 079, 080, 035's paddingBottom assertion.
- **Fixtures:** `npm run seed:sales-rep-docs` then `npm run creds:verify` (SR_REP_DOCS); a saved-for-later item for LIST-038.
- **Filed / attached:** ORG-070 as **VCST-7269** (Low, vc-frontend; linked to VCST-7097 and VCST-6826). SR-HD-108/114 evidence attached to **VCST-6396** (comment 114008); ORG-078 evidence attached to **VCST-5317** (comment 114009), asking whether the code-less ID2018 path is covered.
- **WX** must run the one exclusive case, SR-HD-106, plus W4's 15.
