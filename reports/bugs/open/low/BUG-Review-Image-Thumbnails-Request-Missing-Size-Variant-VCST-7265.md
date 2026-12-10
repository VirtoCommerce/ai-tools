# BUG: Review-image thumbnails request a non-existent size variant (`/api/files/{id}_sm` returns 404)
## Status: READY_TO_SUBMIT
**Tracker:** VCST-7265 (Relates VCST-7097)
**Found by:** agent — regression REG-2026-12-09-W4-2048
**Severity:** Low (P4) · **Claim level:** NETWORK-level (the page still renders every image; nothing is visibly broken)

## Summary
On the Canon Imageclass WiFi MF232W PDP, each customer-review image thumbnail is requested as `GET /api/files/{id}_sm` and gets **404**; the storefront then falls back to `GET /api/files/{id}` (**200**). No image is broken. Impact: one guaranteed 404 per review thumbnail (4 console errors, one wasted round-trip each) and a full-size original (35 KB to 1.47 MB) downloaded into a 70x70 px tile.

## Env
Stand `vcst` (storefront `vcst-qa-storefront`, store `B2B-store`), anonymous, Chromium 1920x1080 (`playwright-chrome`), 2026-12-09 22:50 UTC.
Versions (package, `BUILD_VERSIONS`): Platform 3.1111.0; Theme vc-theme-b2b-vue 2.64.0-alpha.2728; FileExperienceApi 3.1010.0; CustomerReviews 3.1014.0; ImageTools 3.1012.0; XCatalog 3.1027.0.
Build check vs `vc-deploy-dev` `vcst-qa`: NOT run (GitHub bridge 401 and GitHub MCP down in this session); the package was captured the same hour. TRACE_ID: the stand sends neither `Request-Id` nor `traceparent` (Cloudflare `cf-ray` only). App Insights: N/A (Azure MCP tenant 401), not load-bearing (a 404 from `NotFound()` throws no exception).
Repro rate: `_sm` 404 12/12 (4 ids x 3 attempts; 36/36 across `_sm`/`_md`/`_lg`), bare id 200 12/12. Deterministic.

## Steps to reproduce
1. Anonymous, store `B2B-store`: `POST {BACK_URL}/graphql` `products(storeId, query:"MF232W")` to get the Canon MF232W product id.
2. `POST {BACK_URL}/graphql` `customerReviews(storeId, entityId:<id>, entityType:"Product", first:50)` returns 8 reviews; 4 carry images whose `url` is `/api/files/{id}` (4 distinct ids).
3. `GET {BACK_URL}/api/files/{id}` for each id: **200** (`image/png`/`image/jpeg`).
4. `GET {BACK_URL}/api/files/{id}_sm` (also `_md`, `_lg`): **404**, empty body.
5. Live: open `{FRONT_URL}`, search `MF232W`, open the PDP, scroll to **Feedback**: network shows `GET /api/files/{id}_sm` 404 x4, then `GET /api/files/{id}` 200 x4.

## Actual
- `/api/files/{id}_sm` 404 x4 on the live PDP (12/12 in the REST probe); console: 4x `Failed to load resource ... 404`.
- Thumbnails end up showing the original image (fallback): `src`/`currentSrc` = `/api/files/{id}`, `naturalWidth` 546-1500, 70x70 CSS px tile. Transferred: 35 KB, 49 KB, 774 KB, 1.47 MB.
- Screenshot (context only, the claim is network-level): `reports/bugs/screenshots/Review-Image-Thumbnails-Request-Missing-Size-Variant/pdp-reviews-block-element.png`

## Expected
A review image is requested at a URL that exists. The storefront's own review-image modal already renders these same URLs without a suffix (`review-images-modal.vue:22-27`). The generic `VcImage` contract (request suffixed thumbnail, fall back to original) is documented, but for `/api/files/{id}` URLs the variant can never exist.

## Layer Validation
| Layer | Result | Evidence |
|-------|--------|----------|
| 1. Storefront Frontend | FAIL | `network/pdp-live-files-requests.json`, `console/pdp-live-console.log`, `dom/pdp-review-images-dom-eval.json` |
| 2. Backend Admin | N/A — not probed by the investigation | |
| 3. GraphQL xAPI | PASS | `network/gql-customerReviews.json` (returns unsuffixed `/api/files/{id}`) |
| 4. Platform REST API | PASS (behaves as built) | `network/rest-files-probe.json` (bare 200, variants 404 by construction) |

**Owning layer:** Layer 1 — Storefront

## Root Cause Analysis (HIGH; detail in `root-cause.md`)
`product-reviews.vue:68` renders review images through `VcImage ... size-suffix="sm"`; `vc-image.vue:53-59` / `images.ts:12-21` `appendSuffixToFilename` glues the suffix to an extension-less id (`/api/files/{id}` -> `/api/files/{id}_sm`). The file API route matches only an exact id (`FileUploadController.cs:121-127`, FileExperienceApi 3.1010.0), and no module generates variants for `/api/files` records (Image Tools thumbnails asset folders only). Thumbnails and original-fallback are enabled on the deployed theme. Not a regression: present since at least vc-frontend `0a9ba95b7d` (2025-07-25).
Package: `reports/regression/REG-2026-12-09-W4-2048/evidence/review-image-404/` (`evidence-index.md`, `root-cause.md`).

## Fix Routing (→ /qa-fix)

- **Owning layer:** Layer 1 — Storefront
- **Suggested repo:** VirtoCommerce/vc-frontend
- **repoKind:** frontend
- **Ownership hint:** platform
- **Component / module:** customer-reviews module, review images (Product page)
- **RCA anchor:** `client-app/modules/customer-reviews/components/product-reviews.vue:68` (drop `size-suffix="sm"`, as the modal already does); alternative, broader: `client-app/ui-kit/components/atoms/image/vc-image.vue:53-59`
- **Routing confidence:** HIGH

Auto-fix labels (`vc-fix` + `qa-autofix`): withheld. G0 does not clearly pass: the behaviour is config-gated (`image_thumbnails_enabled`) and the generic VcImage thumbnail-with-fallback contract is documented, and the fix has two candidate shapes (one component vs VcImage-wide). When in doubt, withhold.
