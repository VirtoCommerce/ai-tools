# WS — AI Factory stories (suites part) · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7425 · Run: `REG-2026-12-24-0543-WS` · persona set S1 · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. Three lanes: chrome (014), edge (014b, 009), firefox (120,
072; 072's rows ran by API script). **This covers the suites only — the eight story runs (/qa-test VCST-7320, 7321,
7322, 7323, 7324, 7362, 7308, 7290) are still to do.** Verdicts await review; nothing filed, no report posted.

| Suite | Cases | Pass | Fail | Blocked | Skipped |
|---|---|---|---|---|---|
| 014 Orders & checkout | 71 | 59 | 11 | 0 | 1 |
| 014b Orders frontend | 50 | 33 | 12 | 0 | 5 |
| 009 Variations & configs | 31 | 4 | 3 | 1 | 23 |
| 120 Orders dashboard | 35 | 28 | 3 | 4 | 0 |
| 072 Configurable xAPI | 44 | 5 | 0 | 0 | 39 |

**Verdict: no regression found in the new Orders area.** One new defect candidate (ORD-036); the rest are known
gaps, stale cases written against the removed orders table, or the themeSnapshot 400.

## FAILs and BLOCKEDs by verdict

- **REAL_BUG, DRAFT (4):** **ORD-036** (new) — the Reorder dialog labels an active out-of-stock product "No longer
  available", the same as a discontinued one (KB-AF38E405); search Jira and the reorder source before filing.
  ORD-075 (unapplied dates kept, KB-FEC126AB), ORD-102 (focus ring ~1.8:1) — both carried over. ORD-081 — the date filter is lost after Back; it was
  guarded as VCST-4892, which is the Done Date Picker story, so no issue tracks it.
- **DUPLICATE (2 + 1 obs):** ORD-105 → VCST-6482, ORD-DASH-015 → VCST-7040; OBS-SR-NAV-001 →
  VCST-6396 (raw `Sales_rep.navigation.link`).
- **PENDING_DECISION (1):** B2C-VAR-012 — a struck-through option silently switches to a valid combination
  (KB-07960D14).
- **TEST_DEFECT (20):** stale against the removed orders table: ORD-023, 024. No tracking on order detail
  (KB-1205B62A): CHK-013, CHK-024, ORD-005, 030. Return status only on /account/returns (KB-67D0AB31): ORD-009, 038.
  Carried over: ORD-037, 040, 041–043, 045, 050, 077, ORD-DASH-003, 021. Feature absent in the 2.66 configurator:
  B2C-CONFIG-009 (Save/Load), 010 (Reset).
- **ENV_CONFIG (2):** ORD-104, ORD-106 — themeSnapshot 400 only.
- **NOT_TESTABLE (4):** ORD-DASH-017, 018, 027, 028 — need GraphQL fault injection (hook-blocked).
- **DATA (1):** B2C-VAR-001 — `seed:size-run` puts its products in a catalog not linked to B2B-store (PDP 404); a
  seeder fix for test-data-engineer.

## Before the next owner continues

- **Fixtures seeded:** VARIANT_PICKER (works) and SIZE_RUN (broken, above); 7 ids added to
  `test-data/aliases.vcst.json`.
- **Data left on vcst:** orders CO261224-00008 (Completed), -00009, -00010, -00013 (Cancelled), -00011, -00014
  (New, the second on MULTI_ORG_USER in AGENT-TEST-Org-Cypress-Company-Kft). Everything else the lanes created was
  deleted and checked (22 + 3 orders, 4 returns, throwaway products).
- **Fixture drift:** SR_REP_PRIMARY holds one order, so the "several orders on one day" setup moved to the lane account.
- **Lane incidents:** clicking Print order (ORD-048) opened the native print dialog and froze the edge lane ~1.5 h —
  check print layout with print media emulation, never click Print. Firefox hung on viewport changes inside a loop.
- **kb:** queued locally, not published. Confirmed: KB-14546AED, KB-1205B62A, KB-1187CB14, KB-67D0AB31, KB-7D877EBE,
  KB-A80A435A, KB-17E74050, KB-F3A9F204, KB-FEC126AB, KB-FD4363C6, KB-E2CD66B4, KB-07960D14, KB-1E098549. Captured:
  KB-AF38E405. Disputed: KB-0C163966.
