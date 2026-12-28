# W0 — Smoke gate · Sprint 26-25

Owner: Elena Kutasina · Sub-task: VCST-7424 · Run: `REG-2026-12-23-1939-W0` · persona set S1 · vcst

**Build:** Platform 3.1120.0, theme `2.66.0-alpha.2764`. The stand was moved to this build before the run
(vc-deploy-dev#7370 and #7371) so that VCST-7415 and VCST-5508 are on it. A first run on 3.1119.0 / alpha.2763
(`REG-2026-12-23-1836-W0`) was stopped at 20/20 PASS when the deploy started. It is void and not counted.

| Suite | Cases | Pass | Fail | Blocked | Skipped (Manual) |
|---|---|---|---|---|---|
| 042 Smoke Tests | 34 | 27 | 2 | 0 | 5 |

**Verdict: W0 green for the product.** Both FAILs have one stand cause, and every DOM check in them passed.

## FAILs by verdict

- **ENV_CONFIG (2): SMK-001, SMK-027.** On every page load, `POST /graphql` ThemeSnapshot answers 400 `FIELDS_ON_CORRECT_TYPE`.
  - Why: the theme has `site_builder_enabled` true by default since vc-frontend#2698 (VCST-6950), and the field comes from
    vc-module-site-builder, which vcst-qa does not have.
  - Site Builder declares Page Builder incompatible, so the module cannot simply be added (vc-deploy-dev#7372 was closed).
  - The 400 is not new: the alpha.2763 run showed it too.
  - **Pending decision:** the frontend team is asked whether the theme should skip the query without Site Builder, or
    whether vcst-qa should move from Page Builder to Site Builder.

## Delivery

`delivery.json` reports READY. VCST-6244 still reads INCOMPLETE, but that is a tool false flag: vc-frontend#2793 was
merged into the feature branch, which reached `dev` with #2792. The tool checks merge commits only.

## Before the next owner continues

- **Case repairs, all passing cases (not done in this wave):**
  - SMK-017: the bound USER_EMAIL is an org account and has no Addresses page, so the case needs USER_DEFAULT; it also
    expects a success toast that is not shown by design.
  - SMK-007, 011, 023, 032, 033: selector and copy drift.
  - SMK-020: now uses the cart link in the main menu; the old header selector issue is gone.
- **Cleanup left on vcst:**
  - two AGENT-TEST registration accounts and one AGENT-TEST organization from SMK-002/003;
  - orders CO261223-00003 and CO261223-00004.
- **Pre-flight blind spot:** the service account `svc-qa-automation` (`PLATFORM_API_KEY_VCST`) has one permission left
  after the DB restore, so persona and store checks come back UNKNOWN (403). They were verified by hand with the admin
  account for this wave.
- **Known ground that did not reproduce:** SMK-034 (Skyflow), SMK-028 (alert) and SMK-025 (profile edits).
