# W5 — B2B organizations & lists · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7430 · Run: `REG-2026-12-24-0408-W5` · original personas · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. Two lanes: chrome (006), edge (007). Triaged overnight;
**the verdicts below are waiting for review.** Nothing has been filed and no report has been posted.

| Suite | Cases | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 006 B2B organization / org switcher | 72 | 68 | 1 | 2 | 1 |
| 007 Lists & sales-rep sharing | 80 | 27 | 35 | 4 | 14 |

**Verdict: no regression found.** 23 of 007's fails trip only the themeSnapshot 400; the rest match the previous
run (unshipped follow-ups, PO questions, two copy-assertion defects). One new bug candidate (cart mismatch, below).

## FAILs and BLOCKEDs by verdict

- **ENV_CONFIG (23):** B2C-LIST-016, 038, 040, 044, 055, 059, 061–069, 073, 075–081 — themeSnapshot 400 only.
- **BY_DESIGN (7):** LIST-045 (no list-level purchase action, VCST-5332 follow-up), 052 and 071 (shared lists not in
  the recipient's /account/lists, KB-2F64A447), 053 and 070 (alert names neither rep, list nor org; VCST-6114 /
  VCST-5723), 083 (403 page names no cause, VCST-5724; held at Draft).
- **PENDING_DECISION (3 + 1 obs):** LIST-054 (recipient page read-only vs {SPEC}), 084 (rep message not on the page,
  KB-24B83B02), 085 (alert language, KB-276FC005); **OBS-LIST-CART-001** — during LIST-044, AddItem from the
  shared-list page wrote to cart f77fd095 while /cart showed a different, empty cart 35a2375b. Needs /qa-investigate.
- **TEST_DEFECT (4):** LIST-004 (personal accounts have no Share, KB-799D20A6), 072 and 074 (copy "any time" vs
  "at any time", KB-E6436922), ORG-040 (memberships now always carry a status; the precondition can't be built).
- **DATA (4):** LIST-041, 048, 049 — API cases need a rep token; the runner's attempts were refused by auto mode, so
  not retried overnight. LIST-051 — no multi-org account in two orgs the rep serves.
- **REAL_BUG, DRAFT (1):** ORG-078 — known; add the evidence to the VCST-5317 report, don't file a new bug.
- **NOT_TESTABLE (1):** ORG-070 — needs a failing GetOrganizations; fault injection is hook-blocked (VCST-7269).

## Before the next owner continues

- **Fixture fixed tonight:** 43 sales-rep cases were blocked by rep password drift; `seed:sales-rep` reconciled the
  declared passwords, cleared the sr-primary lockout and rebuilt its AGENT-TEST-SRO orders. That changed 6 ids in
  `test-data/aliases.vcst.json` (committed with this wave). The 43 cases were re-run.
- **Notifications sent:** list shares sent real push and email notifications to the AcmeCorp and TechFlow test orgs.
- **Data left on vcst:** ACME_BUYER (Sarah) cart f77fd095 still holds 2 × AGENT-TEST-Wireless-Headphones; the
  AGENT-TEST-5707-W5A/W5B/W5R lists of SR_REP_PRIMARY.
- **Case drift recorded as PASS:** the /403 heading is now "You don't have access to this page" (LIST-046).
- **kb:** queued locally, not published. Disputed: KB-708F9145 (a sibling membership lock now ends the session
  within ~10–15 s).
