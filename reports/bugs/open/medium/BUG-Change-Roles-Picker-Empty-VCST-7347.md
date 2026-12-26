# BUG: Admin "Change roles" picker on the organization member list opens empty

## Status: READY_TO_SUBMIT
**Tracker:** [VCST-7347](https://virtocommerce.atlassian.net/browse/VCST-7347)
**Found by:** agent — regression REG-2026-12-16-1840

**Severity:** Medium (P2) · **Env:** vcptcore-qa · Platform 3.1116.0 · VirtoCommerce.Customer 3.1039.0-pr-332-26f5 (also present in 3.1029.4, bundle v16) · Chromium-based Edge (Playwright lane; HAR not copied, network list in the package)

## Summary
Contacts → organization → select a member → More → **Change roles**: the Roles picker offers no roles, although the store's membership roles whitelist holds 7 existing roles. Docs: only roles allowed by the membership roles whitelist appear in the dropdown — so they are expected there.

## Steps to reproduce
1. Have a store whose `Customer.MembershipRolesWhitelist` (store setting) lists existing roles, and a platform with more than 20 roles where the whitelisted ones are not among the first 20 returned by roles search.
2. Admin → Contacts → open an organization of that store → select a member row.
3. More → **Change roles** → click the **Roles** field.

## Actual
- No roles offered (only the already-assigned chip) — `../../screenshots/Change-Roles-Picker-Empty/02-change-roles-picker-empty.png`.
- Requests: `GET settings/values/Customer.MembershipRolesWhitelist` (global value) and `POST security/roles/search {"keyword":"","take":20}` (20 of 129). No store tenant settings call; `storeId` nowhere.

## Expected
The picker lists the roles allowed by the store's membership roles whitelist (global value when the store value is empty).

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront | N/A — not probed by the investigation | |
| 2. Backend Admin | FAIL | screenshot above; `evidence/ORGROLE-006-role-picker/network/requests.txt` |
| 3. GraphQL xAPI | N/A — not probed by the investigation | |
| 4. Platform REST | PASS | `network/rest-control.txt` (all 7 whitelisted roles exist, positions 25–126) |

**Owning layer:** Admin SPA.

## Root Cause Analysis
1. `Scripts/blades/member-list.js:283-292` — the Change roles command opens `organizationMembershipDetail` without `storeId`, so `Scripts/services/rolesPickerService.js:13` skips the store whitelist (the Organization memberships widget passes it: `widgets/organizationMembershipsWidget.js:33-37`).
2. `Scripts/services/rolesPickerService.js:67-73` — one `take:20` page with an empty keyword is filtered client-side by the whitelist; whitelisted roles outside page 1 never show.
Pre-existing (#300/#304/#314), not introduced by PR #332. Package: `reports/regression/REG-2026-12-16-1840/evidence/ORGROLE-006-role-picker/` (no DOM snapshot in the package).

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 2 — Admin
- **Suggested repo:** VirtoCommerce/vc-module-customer
- **repoKind:** module
- **Ownership hint:** platform
- **Component / module:** Customer Admin SPA — membership roles picker
- **RCA anchor:** `src/VirtoCommerce.CustomerModule.Web/Scripts/services/rolesPickerService.js:67-73`; `Scripts/blades/member-list.js:283-292`
- **Routing confidence:** HIGH
