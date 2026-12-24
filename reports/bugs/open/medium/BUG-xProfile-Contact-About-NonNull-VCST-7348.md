# BUG: xAPI `ContactType.about` is non-null but null for contacts without About — contacts vanish from responses

## Status: READY_TO_SUBMIT
**Tracker:** [VCST-7348](https://virtocommerce.atlassian.net/browse/VCST-7348)
**Found by:** agent — regression REG-2026-12-16-1840

**Severity:** Medium (P2) · **Env:** vcptcore-qa (ProfileExperienceApi 3.1033.0-pr-170-35e1), vcst (3.1031.0), qa1 (3.1032.0), regression (3.1020.8), stable (3.1009.7) · API only; no request/trace id is returned by `/graphql`

## Summary
`ContactType.about` is declared `String!`, but `Contact.About` is optional. For a contact with no About, any query selecting `about` returns HTTP 200 with an error, and the nearest nullable parent becomes null: `me.contact`, or each row of `organization.contacts.items`.

## Steps to reproduce
1. Sign in as a storefront customer whose contact has no About (password grant with storeId).
2. Query `{ me { contact { id about } } }`.
3. Query `organization(id){ contacts(first:50){ items { id fullName about } } }` for that customer's organization, then the same without `about`.

## Actual
- `me.contact = null`, `errors[0]`: "Cannot return null for a non-null type. Field: about, Type: String!."
- Org contacts: every row with empty About is null (vcptcore 3/3, vcst 36/36); without `about` all rows are returned.

## Expected
- `about` is null (or empty) for a contact without About; the contact and the list rows are returned.

## Layer Validation
| Layer | Result | Evidence |
|---|---|---|
| 1. Storefront | N/A — not probed by the investigation | |
| 2. Backend Admin | N/A — not probed by the investigation | |
| 3. GraphQL xAPI | FAIL | `evidence/CUST-175-contact-about-null/network/repro-*.json` |
| 4. Platform REST | PASS | `GET /api/members/{id}` → `about: null` (same files) |

**Owning layer:** xAPI.

## Root Cause Analysis
`src/VirtoCommerce.ProfileExperienceApiModule.Data/Schemas/ContactType.cs:75` (3.1031.0) — `Field(x => x.Contact.About);` without `nullable: true` (siblings such as `MiddleName` pass it). Since PT-8151 (#17, 2022); not related to VCST-7307. Package: `reports/regression/REG-2026-12-16-1840/evidence/CUST-175-contact-about-null/`.

## Fix Routing (→ /qa-fix)
- **Owning layer:** Layer 3 — xAPI
- **Suggested repo:** VirtoCommerce/vc-module-profile-experience-api
- **repoKind:** module
- **Ownership hint:** platform
- **Component / module:** xProfile `ContactType`
- **RCA anchor:** `src/VirtoCommerce.ProfileExperienceApiModule.Data/Schemas/ContactType.cs:75`
- **Routing confidence:** HIGH
