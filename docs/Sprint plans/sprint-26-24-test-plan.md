# Sprint 26-24 Test Plan

**Document status:** Draft
**Author:** test-management-specialist (orchestrated by /qa-test-plan)
**Created:** 2026-12-09
**Target environment:** QA (`FRONT_URL` / `BACK_URL`), `TEST_ENV=vcst`
**Sprint dates:** 2026-11-30 – 2026-12-14 *(from the Jira sprint object `VCST Sprint 26-24`, id 2951, board 126)*
**Regression ticket:** VCST-7097 (Regression test on QA (only theme)-24)
**Flags:** `Sprint26-24` (defaults: `--env vcst`, module PRs reviewed as well as `vc-frontend`). The waves cover the §5.1.1 Frontend suites only ("only theme"); §5.1.2 is listed, not waved.

> **⚠ This sprint is still OPEN.** The plan was built on 2026-12-09, five days before the sprint closes. The scope below is the **70 Done** items as of that date. 23 Stories and Bugs are in Ready for test, Testing or Tested and are **not** in scope yet — among them the Subscriptions stories VCST-6863…6866, Push notifications in Redis (7036), Background jobs from the admin UI (6934) and Login on behalf with Entra ID (7174). Re-run `/qa-test-plan 26-24 --update` after the sprint closes.

> **Build under test (pinned 2026-12-09, `/preflight`, no drift):** **Platform 3.1111.0**, theme **`2.64.0-alpha.2728`** = vc-frontend `dev` @ `01657d29` (contains the Bridge header/footer #2701). The deploy vc-deploy-dev#7245 (10 components) has settled.
> - **Six modules run PR builds** for the Subscriptions work, not releases: Orders `3.1025.0-pr-516-4640`, ProductSubscription `3.1000.0-pr-1-3aaa`, XCart `3.1050.0-pr-152-7908`, Payment `3.1016.0-pr-81-7937`, XOrder `3.1020.0-pr-56-8568`, Authorize.Net `3.1006.0-pr-16-24cd`. A cart, order or payment FAIL may belong to those branches: check the module version before filing.
> - **Not delivered (release:delivery, verdict NOT READY):** **PARTIAL VCST-6920** (Catalog manager MCP toolset — not Done; catalog#924, pricing#246, inventory#174 not merged; back office only, outside the waves). **UNKNOWN on PR builds — confirm the fix is there before reading a FAIL:** VCST-7115 (order#515), 6559 / 6554 / 6553 / 6547 (order#512) in W3; 7107 (x-order#60) in W1/W3; 6485 (x-cart#159) in W2. INCOMPLETE 6296 / 6245 / 6239 / 6236 is feature-branch noise: their PRs reached `dev` through #2701, which is IN. Details: `regression/releases/sprint-26-24/PLAN.md` §Not delivered.

---

## 1. Sprint Summary

| Field | Value |
|-------|-------|
| Sprint | Sprint 26-24 (`VCST Sprint 26-24`, Jira sprint id 2951). Goal: Security; client requests; AI Factory (Motions, MCP) |
| Date range | 2026-11-30 – 2026-12-14 (**active** at drafting) |
| Theme | **A security sprint, and a new storefront header and footer.** Seventeen security tickets close holes in the platform REST API, the admin UI and xAPI: a guest order id that set any order status (7107), a quote anyone could approve (7112), a store admin who could overwrite another store (7106), payment methods any signed-in user could change (7086), SQL Queries that committed writes (7116), a localization path traversal (7069), password hashes on an anonymous member endpoint (7039), entity names run as AngularJS templates (7048), and a module-by-module security review over 19 modules (7207). Beside them: the Bridge desktop header (preferences and account menus, header plate, sticky collapse) and footer (vc-frontend#2701, #2768), new UI-kit pieces (VcSelect Select all, VcSortable, VcAlert, tonal badges), pack-size multiples in the cart (6485), and searches no longer read `Take = int.MaxValue` in a dozen modules (7158) |
| Done tickets | **70**: 8 Stories, 34 Bugs, 22 Tasks, 6 Review tasks *(8 more were Cancelled and are not counted)* |
| **Of which out of scope** | **18** (§2.4) |
| **Test-relevant Done tickets** | **52**: 8 Stories + 27 Bugs + 17 Tasks |
| Merged PRs in `vc-frontend` | **55** in the window: 42 on `dev`, 5 on `feat/VCST-6507` (Subscriptions), 3 on `feat/VCST-6235-preferences-menu` (merged into `dev` by #2701), 5 on `fix/VCST-6531` (dark presets — VCST-6531 is Reopen, not in scope). 11 are CI, dependency or tooling only |
| Merged PRs in modules + platform | **173** in `vc-module-*`, `vc-platform`, `vc-shell` and `vc-frontend-next` across 72 repos; **155** functional. The ones that carry a sprint ticket are listed per ticket in §2 |
| Storefront sitemap | Refreshed to **rev 16** at Step 0: platform line 3.1101.0 → **3.1109.0**, modules 92 → **95**, products 4,658 → **4,661**. Route axis read from `vc-frontend` `dev` @ `01657d29` (2026-12-09): **no route change** |

**The risk this sprint is a refusal that is too narrow or too wide.** Most of the security fixes are
denials: a case that checks only the happy path passes on the vulnerable build too, and a fix that
blocks everyone passes a case that checks only the refusal. So every denial in §5.2 is a **divergent
pair** — the forbidden actor refused and an allowed actor still accepted. The second risk is breadth:
the header and footer render on every page and their `data-test-id` / BEM names changed, so W0 and W6
read them first.

---

## 2. Scope

### 2.1 Stories Delivered (QA-relevant — 8)

| Key | Pri | Summary | Domain | PRs |
|-----|-----|---------|--------|-----|
| VCST-7205 | High | Granular permissions for role management: assign only allowed roles (role and account-type scopes), separate role editing, account type and administrator accounts | Platform & REST API security | admin-angular-js#12, admin-shell#27, vc-platform#3197 (+#3199 backport to `support/3.1076`) |
| VCST-7103 | High | Production-ready platform configuration in `appsettings.Production.json` | Platform & REST API security | vc-platform#3186 (+CI pins vc-frontend#2716, site-builder#20) |
| VCST-7102 | High | MFA: store setting to enable MFA by default for new users | Authentication, session & MFA | mfa#16, vc-frontend#2762 |
| VCST-7087 | High | Notification journal: keep message content only until delivery (security hotfix) | Platform & REST API security | notification#212 |
| VCST-7074 | High | Store platform API keys as hashes, generate them on the server and show them once | Platform & REST API security | — *(no PR in the window: code path unverified)* |
| VCST-5923 | High | VcSelect Select all and loader (load-more items) | Storefront shell | vc-frontend#2482, #2696, #2697 |
| VCST-6583 | Medium | Lighter badge and chip colours: tonal background on the -50 step, icons on -500 | Storefront shell | vc-frontend#2614 |
| VCST-5902 | Medium | VcSortable component | Storefront shell | vc-frontend#2520 |

### 2.2 Bugs Fixed (QA-relevant — 27)

| Key | Pri | Summary | Domain | PRs |
|-----|-----|---------|--------|-----|
| VCST-7048 | Highest | Admin: blade title renders entity names as AngularJS expressions | Platform & REST API security | admin-angular-js#8, profile-experience-api#167 (+vc-platform#3187/3188/3189 to support lines) |
| VCST-7039 | Highest | Anonymous member endpoint leaks password hashes; customer name runs as an AngularJS template in admin | Platform & REST API security | — *(code path unverified)* |
| VCST-7207 | High | Fix the High and Medium findings of the Module Security Review, module by module | Platform & REST API security | 19 PRs on `dev`: assets#45, authorize-net#17, cart#206, core#278, customer#331, datatrans#33, native-payment-methods#24, notification#214, order#518, otp#6, payment#89, profile-experience-api#168, quote#183, return#36, skyflow#28, store#206, x-api#100, x-cart#160, x-order#61 |
| VCST-7116 | High | SQL Queries: saved reports run any SQL with writes committed, POST overwrites queries, column aliases run as AngularJS | Platform & REST API security | sql-queries#38 |
| VCST-7115 | High | `DELETE api/order/payments` needs only `order:read`; no ids deletes the newest payments | Platform & REST API security | order#515 |
| VCST-7106 | High | `PATCH api/stores/{id}` lets a store-scoped admin change the store Id and overwrite or create another store | Platform & REST API security | store#197 |
| VCST-7086 | High | Any signed-in user can create or change payment methods and gateway settings via `api/payment` | Platform & REST API security | payment#87 (`support/3.1000` only — the `dev` PR is outside the window) |
| VCST-7072 | High | Basic authentication never triggers account lockout | Platform & REST API security | — *(code path unverified)* |
| VCST-7069 | High | Path traversal in anonymous `GET /api/platform/localization` exposes `appsettings.*.json` | Platform & REST API security | — *(code path unverified)* |
| VCST-7080 | Medium | Every `client_credentials` token gets the Administrator role | Platform & REST API security | — *(code path unverified)* |
| VCST-7077 | Medium | Anonymous changed-entities request grows a static token registry without bound | Platform & REST API security | — *(code path unverified; no black-box signal)* |
| VCST-7023 | Medium | Platform does not validate the version of an optional module dependency when that module is installed | Platform & REST API security | vc-platform#3176 |
| VCST-7112 | High | `approveQuoteRequest` does not check that the caller owns the quote | Storefront authorization via xAPI | quote#178 |
| VCST-7107 | High | X-Order `changeOrderStatus` lets anyone with a guest order id set any status, including markup | Storefront authorization via xAPI | x-order#60 |
| VCST-6525 | Low | `me.contact.selectedAddressId` intermittently fails with INVALID_OPERATION right after a sign-in that switches the organization | Storefront authorization via xAPI | — *(no PR: read the resolution first)* |
| VCST-6506 | High | MFA wrong-code attempt limiter is per platform instance | Authentication, session & MFA | mfa#13 |
| VCST-6741 | Medium | After the session dies, the user lands on /sign-in or on /403 at random | Authentication, session & MFA | vc-frontend#2678 |
| VCST-7150 | Medium | A signed-in user without access to the store's search history gets /403 on every page on desktop | Authentication, session & MFA | vc-frontend#2718 |
| VCST-7165 | Medium | Sign-up shows no error when the server rejects the email: the InvalidEmail message fails to compile | Authentication, session & MFA | vc-frontend#2725 |
| VCST-6485 | High | Cart: a quantity that is not a multiple of the pack size is stored (7 for a pack of 6) | Cart quantity & module search limits | x-cart#159 |
| VCST-7158 | Medium | Modules search with `Take = int.MaxValue`, so a finite `Crud:MaxResultWindow` breaks them | Cart quantity & module search limits | 12 PRs: admin-angular-js#11, cart#205, catalog#925, customer#330, customer-review#93, event-bus#34, image-tools#137, marketing#296, pricing#247, punchout#14, x-api#99, vc-platform#3193 |
| VCST-7176 | Medium | Mobile menu shows link list links in reverse order | Storefront shell | vc-frontend#2738 |
| VCST-6684 | Medium | VcSwitch does not expose its on/off state to assistive technology (WCAG 4.1.2) | Storefront shell | vc-frontend#2766 |
| VCST-6118 | Medium | Share list "Who can access" switcher implements neither the tabs nor the radio pattern | Storefront shell | vc-frontend#2679 |
| VCST-6606 | Low | VcTable: a newly sorted column starts in the inverse of the previous direction | Storefront shell | vc-frontend#2711 |
| VCST-6676 | Medium | After a module redeploy, storefront plugin pages stay broken for up to 4 h (unversioned `remoteEntry.js`) | Storefront plugins | vc-frontend#2714, #2715, sales-rep#55 |
| VCST-7108 | Medium | [Next] Storefront footer columns squeeze to ~94 px at 1024–1390 px | vc-frontend-next | vc-frontend-next#29 |

### 2.3 TechDebt / Structural / Tasks (QA-relevant — 17)

| Key | Summary | Test impact | PRs |
|-----|---------|-------------|-----|
| VCST-6235 | [Bridge][Header][Desktop] Preferences menu | **Selectors** — header `data-test-id` and BEM changed; suites synced in ai-tools#752 | vc-frontend#2701 |
| VCST-6236 | [Bridge][Header][Desktop] Account menu | Selectors (as above) | vc-frontend#2701 (#2717, #2756 into the feature branch) |
| VCST-6239 | [Bridge][Header][Desktop] Header plate | Layout, every page | vc-frontend#2701 |
| VCST-6240 | [Bridge][Header][Desktop] Sticky header collapse | Layout, scroll | vc-frontend#2701 |
| VCST-6294 | [Bridge][Header][Desktop] Rename Notifications link to Alerts | Copy, all languages | vc-frontend#2701 |
| VCST-6296 | [Bridge][Footer] Rebuild the footer layout | **Selectors** — footer not yet synced (GAP-21) | vc-frontend#2701, #2768 |
| VCST-6245 | [Bridge][Footer][Mobile] Remove the accordion from footer link groups | Mobile layout | vc-frontend#2701, #2768 |
| VCST-6911 · 7154 | VcAlert: action button, tonal 50 tint, 500 icons, first-line alignment, small padding | Visual, contrast | vc-frontend#2670 |
| VCST-7089 | Bring the VcVariantPicker card PR #2668 to merge | PDP variation cards | vc-frontend#2668 (VCST-6907) |
| VCST-7090 | [Subscriptions] Rework product subscriptions PR #2602 on the VcVariantPicker cards | PDP plan cards — **on the feature branch #2602, not in theme alpha.2728**; its module half (product-subscription#4) is IN the ProductSubscription PR build | product-subscription#4 (`feat/VCST-6507`) |
| VCST-6881 · 6882 · 6883 · 6884 · 6925 | [UI Kit][Step 2] Component tokens, Tailwind preset, soft styles, fallback palette and colour presets move into ui-kit | Whitelabel presets, dark and print styles | — *(no PR in the window: merged before 2026-11-30)* |
| VCST-7055 | Merge 63 Release to Next | vc-frontend-next only | vc-frontend-next#28, #30 |

### 2.4 Out of Scope (18)

| Key(s) | Reason |
|--------|--------|
| VCST-6551, 6552, 6553, 6554, 6547, 6559, 6809 | Admin Shell bugs resolved 2026-11-20/21, before the sprint started — carried over, already tested in Sprint 26-23 |
| VCST-7149, 7005, 6999, 6402 | Agentic QA tooling (this repository), no product change |
| VCST-6853 | Sprint 26-23 regression task, closed in this sprint |
| VCST-7221, 7142, 7053, 7022, 6979, 6844 | Code review tasks (no user-facing change of their own) |
| *Cancelled, not counted:* VCST-4680, 7209, 7104, 6982, 7172, 5950, 7230, 6858 | Cancelled in the sprint |

---

## 3. Risk Assessment

5×5 Likelihood × Impact per `.claude/skills/qa-risk/risk-prioritization-framework.md`. Grouped by **domain**, not by ticket.

| Domain | L | I | Score | Level | Rationale |
|--------|---|---|-------|-------|-----------|
| **Platform & REST API security** | 5 | 5 | **25** | Critical | **Sixteen tickets, over 40 PRs, on authorization, secrets and admin rendering.** Payment methods and payments (7086, 7115), store overwrite (7106), SQL Queries writes (7116), localization traversal (7069), Basic-auth lockout (7072), `client_credentials` admin role (7080), hashed API keys (7074), member endpoint and admin template injection (7039, 7048), the 19-module security review (7207), role-management permissions (7205). A refusal fails silently in either direction |
| **Authentication, session & MFA** | 5 | 5 | **25** | Critical | MFA on by default for new users (7102), the wrong-code cap across instances (6506), a dead session landing on /403 at random (6741), /403 on every page without search-history access (7150), sign-up with no error for a rejected email (7165). Each is a sign-in wrongly refused or a user stranded |
| **Storefront authorization via xAPI** | 4 | 5 | **20** | Critical | A quote approved by someone who does not own it (7112) and an order status set from a guest order id (7107) — both on the buyer's revenue path; plus an intermittent organization-switch error (6525) |
| **Storefront shell — Bridge header & footer, UI kit, a11y** | 5 | 4 | **20** | Critical | **Seventeen concurrent changes that render on every page**: the desktop header (5 tasks, #2701, 162 files) and footer (#2768), VcSelect Select all, VcSortable, VcAlert, tonal badges, ui-kit presets, VcSwitch and share-list a11y, VcTable sort, mobile menu order. Selectors changed |
| **Cart quantity rules & module search limits** | 4 | 5 | **20** | Critical | Pack-size multiples enforced in x-cart (6485); 12 PRs replace unbounded reads in catalog, cart, customer, pricing, reviews, punchout, x-api and the platform (7158) — facets, shipping and payment lists at checkout |
| **Product Subscriptions storefront** | 4 | 5 | **20** | Critical | Only VCST-7090 is Done (plans on VcVariantPicker cards), but **six modules run Subscriptions PR builds** (Orders, ProductSubscription, XCart, Payment, XOrder, Authorize.Net), so every cart, order and payment case of this regression runs on feature-branch module code. No subscription suite exists (GAP-23) |
| **Storefront plugins (Module Federation)** | 3 | 4 | **12** | High | Versioned `remoteEntry.js` and a bundler check (6676). A stale plugin shows as a missing page, not an error |
| **vc-frontend-next** | 3 | 3 | 9 | Medium | Footer columns (7108) and the 63-release merge (7055). A separate redesign, **not deployed on vcst**: suites 121 and 122 run on its own stand |
| *Agentic QA · review tasks · carried-over Admin Shell bugs* | — | — | — | *Out of scope* | §2.4. Not scored; not gaps |

**Six Critical domains, and the two largest pass silently when they are wrong.** So every denial case
is a divergent pair (§4.3), and every storefront verdict first records which build it ran on — this
sprint six modules run feature-branch PR builds.

---

## 4. Test Strategy

### 4.1 Testing Layers Matrix

| Domain | Storefront | Admin SPA / Shell | REST | GraphQL xAPI | A11y | Analytics |
|--------|-----------|-------------------|------|--------------|------|-----------|
| Platform & REST API security | ✅ (payment methods at checkout, offline payment) | ✅ **primary** (blade titles, member views, SQL Queries, role management, API keys) | ✅ **primary** (`api/payment`, `api/order/payments`, `api/stores`, `api/platform/localization`, Basic auth, token endpoint) | ✅ (Profile xAPI membership checks) | — | — |
| Authentication, session & MFA | ✅ **primary** (sign-up error, dead session, search history, MFA by default) | ✅ (MFA store setting, sign-in log) | ✅ (110, 110a) | ✅ (`me`) | — | — |
| Storefront authorization via xAPI | ✅ (quote approve, order cancel) | ✅ (order and quote state after the call) | — | ✅ **primary** (`approveQuoteRequest`, `changeOrderStatus`, `me.contact.selectedAddressId`) | — | — |
| Storefront shell | ✅ **primary** (every page × desktop / mobile × light / dark) | — | — | — | ✅ **primary** (VcSwitch, share switcher, Select all, contrast) | — |
| Cart quantity & search limits | ✅ **primary** (cart field, stepper, quick add, facets, checkout lists) | ✅ (back-office filter values) | ✅ | ✅ (`changeCartItemsQuantity`, catalog facets) | — | — |
| Product Subscriptions | ✅ **primary** (PDP plan and variant cards) | — | — | ✅ | ✅ (card group by keyboard) | — |
| Storefront plugins | ✅ **primary** (hub plugin pages load) | — | — | — | — | — |

### 4.2 Testing Approach by Priority

**Step zero for every storefront verdict: read the build.** The stand runs Platform 3.1111.0 and theme
`2.64.0-alpha.2728` (`dev` @ `01657d29`), with six module PR builds. Each wave's `report.md` records the theme and
platform it ran on; a later deploy is recorded and `--update` re-pins `env`.

1. **Platform security (25): refused AND accepted, per endpoint.** For each fixed endpoint, the forbidden caller (permission missing, foreign Id, empty ids, anonymous, template probe) is refused and changes nothing; the allowed caller still succeeds (GAP-01..12). The back-office half runs on §5.1.2 suites, outside the waves.
2. **Auth (25): one sign-in decision table.** A dead session always lands on Sign In (6741); no /403 without search-history access (7150); the sign-up error shows in every language (7165). **Turning MFA by default on is environment-wide**: suite 111 runs only in **WX**, with the setting restored in Cleanup.
3. **xAPI authorization (20):** quote approval as owner vs another customer (GAP-01), order status as anonymous / buyer / order manager (GAP-02), the organization-switch race as a repeat loop (GAP-24).
4. **Storefront shell (20): sweep, do not sample.** 042, 048c, 045, 046, 070, 071 over the whole storefront: header and footer at every width, light and dark, a whitelabel preset swap; footer selectors re-synced before W6 (GAP-21).
5. **Cart & search limits (20):** pack-size boundary on every entry path (GAP-14); facets and checkout lists at the page border (GAP-15). The finite-window proof needs a stand with a finite `Crud:MaxResultWindow`: `NOT_TESTABLE` on vcst unless it sets one.
6. **Subscriptions (20):** the picker on PDP for products with variants and plans; stories 6863–6866 wait for `--update` when they reach Done.
7. **High / Medium:** plugin pages after a version change (093b); vc-frontend-next on its own stand.

### 4.3 Test Design Techniques by Domain

| Domain | Techniques | Why this one |
|--------|-----------|--------------|
| Platform security | **Divergent pair** (forbidden refused, allowed accepted) + **Decision Table** (permission × target × payload) + Error Guessing (traversal encodings, template probes) | The fix fails silently in either direction |
| Auth, session & MFA | **State Transition** (session alive → dead; MFA off → default on) + **Decision Table** (store MFA mode × setting × new / existing user) | One sign-in page, several switches |
| xAPI authorization | **Decision Table** (caller × current status × target status) + concurrency (two approvals at once) | Exact contracts |
| Storefront shell | **Coverage sweep** (every page × width × theme) + Classification tree (viewport × footer group) + WCAG 2.2 AA | A shell change lands on pages no ticket names |
| Cart & search limits | **BVA** (pack size ±1, page size and one more) + EP across entry paths and modules | Boundaries are the bug |
| Subscriptions | State Transition (card default → selected) + EP (guest, signed in, store without subscriptions) | New interaction, no suite |
| Storefront plugins | EP (first load, load after a version change) | Fails by absence |

---

## 5. Regression Suite Mapping

### 5.1 Suites Activated by This Sprint

#### 5.1.1 Frontend Suites (`regression/suites/Frontend/`)

> 33 suites: 32 activated by the orchestrator plus 005 (added by specialist). Suites 121 and 122 are `vc-frontend-next`: listed, not run on vcst. Suite 111 changes env-wide MFA settings and runs alone, never beside another wave.

| Suite | Name | Module | Sprint trigger | Pri |
|-------|------|--------|----------------|-----|
| 001 | Catalog Navigation | Catalog | VCST-7158 | P1 |
| 002 | Product Detail | Catalog | VCST-7158, VCST-7089 | P1 |
| 003 | Catalog Filters | Catalog | VCST-7158 | P1 |
| 004 | Search Core | Search | VCST-7158 | P1 |
| 005 | Search Filters & Advanced | Search | VCST-7158 (added by specialist: facet value labels of a dictionary property were read with `Take = int.MaxValue`) | P1 |
| 006 | B2B Organization | B2B | VCST-6236, VCST-6235, VCST-6525 | P1 |
| 007 | B2B Lists & Shared | B2B | VCST-6118, VCST-5923 | P1 |
| 008 | B2B Members | B2B | VCST-5923 | P1 |
| 009 | B2B Variations & Configs | B2B | VCST-7089, VCST-7090 | P1 |
| 011 | Checkout Flow | Checkout | VCST-7158, VCST-7107, VCST-7207 | P1 |
| 014 | Orders Frontend — History, Detail, Status & Reorder | Orders | VCST-7107, VCST-7207 | P1 |
| 015 | Quotes | Orders | VCST-7112, VCST-7207 | P1 |
| 028 | Cart Core | Cart | VCST-6485 | P1 |
| 029 | Cart Validation & Persistence | Cart | VCST-6485, VCST-7158 | P1 |
| 031 | Auth Login & Register | Auth | VCST-7165, VCST-6741, VCST-7150 | P1 |
| 032 | Auth Session & RBAC | Auth | VCST-6741, VCST-7150 | P1 |
| 033 | Auth Company & Account Menu | Auth | VCST-6235, VCST-6236, VCST-6239, VCST-6240, VCST-6294, VCST-7176 | P1 |
| 040a | Payment - Skyflow | Payment | VCST-7207 (Skyflow module security fix) | P0 |
| 040b | Payment - Authorize.Net | Payment | VCST-7207 (Authorize.Net module security fix) | P0 |
| 040c | Payment - Datatrans | Payment | VCST-7207 (Datatrans module security fix) | P0 |
| 041 | Payment Cross-Cutting | Payment | VCST-7207 (payment and native payment methods), VCST-7086 | P0 |
| 042 | Smoke Tests | Smoke | every deploy; VCST-6296, VCST-6245 (footer), VCST-6235, VCST-6236, VCST-6239 (header), VCST-7165, VCST-6741 | P0 |
| 044 | Security Tests | Security | VCST-7069, VCST-7107, VCST-7112, VCST-7039, VCST-7048 | P0 |
| 045 | Accessibility Tests | Accessibility | VCST-6684, VCST-6118, VCST-6606, VCST-5902, VCST-5923, VCST-7089 | P2 |
| 046 | Localization Tests | Localization | VCST-6294, VCST-6296, VCST-6245, VCST-7165 | P2 |
| 048c | Layout Stability (runner-native) | Layout | VCST-6296, VCST-6245, VCST-6240, VCST-6239, VCST-6583, VCST-6911, VCST-7154, VCST-6881 | P1 |
| 070 | Whitelabeling Storefront | Whitelabeling | VCST-6925, VCST-6884, VCST-6883, VCST-6583, VCST-6296 | P1 |
| 071 | Whitelabeling Branding | Whitelabeling | VCST-6925, VCST-6884, VCST-6882 | P1 |
| 081 | Select Shipping Address Popup | Checkout | VCST-6606, VCST-5902, VCST-6525 | P1 |
| 093b | Sales Rep — Hub Plugin Delivery (Module Federation, storefront) | Sales Rep | VCST-6676 | P1 |
| 111 | Auth MFA Sign-In (storefront) | Auth | VCST-7102, VCST-6506 (exclusive: env-wide MFA settings) | P1 |
| 121 | Next P0 Smoke (vc-frontend-next) | Next | VCST-7055, VCST-7108 (listed, not run on vcst) | P0 |
| 122 | Next Release-Merge Regression (vc-frontend-next) | Next | VCST-7055, VCST-7108 (listed, not run on vcst) | P1 |

#### 5.1.2 Backend Suites (`regression/suites/Backend/`)

> 28 suites: 25 listed by the orchestrator plus 020b, 095 and 105 (added by specialist). Listed, not waved ("only theme" regression). Several rows already hold Draft cases for this sprint's tickets (049, 020c, 020d, 034): they get a regression run, not a new gap.

| Suite | Name | Module | Sprint trigger | Pri |
|-------|------|--------|----------------|-----|
| 017 | Orders Admin Management | Orders | VCST-7115, VCST-7207, VCST-7087 | P1 |
| 018 | Orders Admin Payments | Orders | VCST-7115, VCST-7086 | P1 |
| 020 | Platform Users Roles & Settings | Platform | VCST-7205, VCST-7074, VCST-7103 | P1 |
| 020b | Platform Admin Shell — Classic theme (menu, search, Settings v2 save, responsive) | Platform | VCST-7048, VCST-7023, VCST-7116 (added by specialist: blade titles and the module list live here) | P1 |
| 020c | Platform OAuth Applications | Platform | VCST-7080, VCST-7074 | P1 |
| 020d | Platform Scoped User Administration — role-management permissions (VCST-7205) | Platform | VCST-7205 | P1 |
| 026 | Customer Contacts | Customer | VCST-7039, VCST-7158, VCST-7207 | P1 |
| 027 | Customer Orgs & Invites | Customer | VCST-7158, VCST-7207 | P1 |
| 034 | Store Management | Store | VCST-7106, VCST-7086, VCST-7207 | P1 |
| 049 | Platform API | API | VCST-7069, VCST-7072, VCST-7080, VCST-7086, VCST-7106, VCST-7039, VCST-7103, VCST-7023 | P0 |
| 050a | GraphQL xCatalog | GraphQL | VCST-7158 | P1 |
| 050b1 | GraphQL xCart — Basic CRUD & Quantity | GraphQL | VCST-6485, VCST-7158, VCST-7207 | P1 |
| 050b5 | GraphQL xCart — Per-RuleSet Validation & Line-Item Validity | GraphQL | VCST-6485, VCST-7207 | P1 |
| 050c | GraphQL xOrder | GraphQL | VCST-7107, VCST-7207 | P1 |
| 050d | GraphQL xProfile | GraphQL | VCST-7205, VCST-7207, VCST-6525 | P1 |
| 057 | Notifications Templates | Notifications | VCST-7087 | P1 |
| 058 | Notifications Triggers | Notifications | VCST-7087 | P1 |
| 062 | Assets | Assets | VCST-7207 (assets module), VCST-7103 (blocked file extensions) | P1 |
| 073 | Returns | Returns | VCST-7207 (return module) | P1 |
| 078 | Backend Smoke — Platform, API & GraphQL | Smoke | every deploy; VCST-7103, VCST-7069 | P0 |
| 078b | Backend Smoke — Catalog, Search & Pricing Admin | Smoke | VCST-7158 | P0 |
| 078c | Backend Smoke — Orders, Customers & Marketing Admin | Smoke | VCST-7158, VCST-7115 | P0 |
| 078d | Backend Smoke — Content & Admin Workflows | Smoke | VCST-7048, VCST-7116 | P0 |
| 095 | Background Jobs — Hangfire Migration | Background jobs | VCST-7087 (added by specialist: send and purge jobs carry only a message id) | P1 |
| 101 | Platform — Sign-in Log | Platform | VCST-7072, VCST-7103 | P1 |
| 105 | OTP Sign-In API | API | VCST-7207 (OTP module), VCST-7087 (added by specialist: codes no longer readable in the journal) | P1 |
| 110 | MFA Sign-In API and Backoffice | API | VCST-6506, VCST-7102 | P1 |
| 110a | MFA modes: REST, xAPI and Backoffice | API | VCST-7102, VCST-6506 | P1 |

### 5.2 Coverage Gaps — New Test Cases Needed

> 25 gaps from the Step 6c checklist diff (Critical and High domains) and the ticket acceptance criteria. Existing coverage was checked by ticket stamp and keyword on the suite CSVs, so "no row" means that search found none. `none` = no suite holds it today. **Already covered, no gap:** VCST-7205 (suite 020d), VCST-7074 (020, 020c, 020d), VCST-7080 (020c PLAT-147..151, 049 API-053), VCST-7072 (049 API-057), VCST-7086 (049 API-058..063, 034 STORE-070/071), VCST-6606 (045 A11Y-SORT-001..003), VCST-7087 (058, 095, 105 carry its stamp). **Testability limits:** VCST-7103 changes only the Production profile, so the stand's run mode decides what can be asserted (`.claude/knowledge/execution/platform-run-modes.md`). VCST-7158 needs a finite `Crud:MaxResultWindow`, and VCST-7103 removed that value from the Production profile, so the finite-window proof is a unit test in the PRs until a stand sets it. VCST-6506 (multi-instance limiter) cannot be tested on one instance. VCST-7077 (growing token registry) has no black-box signal. Cases for these say `NOT_TESTABLE` with the reason, never FAIL. Several security tickets have no BL invariant behind them (quote ownership, order-status rules, SQL Queries, platform endpoint exposure): the candidates go to `/qa-review-oracles`, not into this plan.

| Gap | Ticket | Gap description | Target suite(s) | Owner |
|-----|--------|-----------------|-----------------|-------|
| GAP-01 | VCST-7112 | `approveQuoteRequest` by a customer who does not own the quote is refused with `Forbidden` for every quote status, and the quote and orders stay unchanged. The owner, or an organization member with the quote permission, still approves a quote in Proposal sent and exactly one order appears. Two parallel approvals create one order. Divergent pair: owner vs other customer. 015 QUOTE-006 holds only the happy approve; no GraphQL suite holds quotes (BL-GQL-004: resolvers enforce authorization) | **none** for the xAPI denial (proposed new Backend/graphql suite "GraphQL xQuote"), 015 for the owner path | qa-backend-expert |
| GAP-02 | VCST-7107 | `changeOrderStatus`: an anonymous call is refused (`Unauthorized`), also for a guest order. A status outside the `Order.Status` dictionary, markup included, is refused (`ValidationError`) and the order is unchanged. A buyer may cancel their own New or Pending order and nothing else. A user with global `order:update`, or an Administrator, may set any dictionary status. 050c holds only a coverage placeholder (ORD-GQL-TODO-001); BL-ORD-001 (order state machine guards) and BL-GQL-004 apply | 050c, 014 | qa-backend-expert |
| GAP-03 | VCST-7115 | `DELETE api/order/payments`: a user with only `order:read` gets 403; an empty `ids` list gets 400 and deletes nothing; a user with `order:delete` deletes exactly the payments named. 017 and 018 hold no row | 018, 017 | qa-backend-expert |
| GAP-04 | VCST-7106 | `PATCH api/stores/{id}` by a store-scoped admin cannot change the store Id, overwrite or create another store; patching the admin's own store still works. Divergent pair: own store vs foreign Id. 034 holds none | 034, 049 | qa-backend-expert |
| GAP-05 | VCST-7116 | SQL Queries module: a saved report runs read-only (a write statement is refused and nothing is committed), `POST` with an existing query name does not overwrite it, and a column alias shows as plain text in the grid, not evaluated. A normal SELECT report still runs. No suite and no BL invariant exist for this module | **none** (proposed new Backend/sql-queries suite, P1) | test-management-specialist |
| GAP-06 | VCST-7048, VCST-7039 | Entity-derived text shows literally in Admin: blade titles of an entity whose name holds a template expression, and the customer name in the member views. The anonymous member endpoint returns no password hashes and refuses an anonymous caller. A normal name with braces or quotes still displays. 020b, 026 and 049 hold no row for either | 020b, 026, 049, 078d | qa-backend-expert |
| GAP-07 | VCST-7069 | Anonymous `GET /api/platform/localization` with traversal sequences (plain and encoded) returns no `appsettings.*.json` content; a normal culture request still returns its dictionary. 044 SEC-INPUT-004 covers storefront URL paths and a search term only | 049, 044 | qa-backend-expert |
| GAP-08 | VCST-7207 | Profile xAPI fixes (root causes RC-1, RC-3, RC-4 in the ticket): an invited, rejected or removed organization member no longer passes the membership check; anonymous account flows follow the store's email-verification policy; the password-reset link rejects a raw `urlSuffix`. Each as a divergent pair (active member vs removed member). 050d, 044 and 027 hold no row (BL-GQL-004, BL-B2B-010: self-service grants org roles only) | 050d, 044, 027 | qa-backend-expert |
| GAP-09 | VCST-7207 | Payment modules: an offline payment can no longer be marked Paid from the storefront unless the new setting allows it (setting off vs on); Skyflow needs its allow-list configuration. The ticket still lists native-payment-methods as "fix in progress": check it is deployed before writing (released is not deployed). Gateway sandbox end-to-end needs credentials the stand may lack | 041, 040a, 011 | qa-backend-expert |
| GAP-10 | VCST-7207 | The other fixed modules (xCart, xOrder, Cart, Order, Customer, Return, Assets, OTP, Store, Core, Quote): the ticket body lists findings only for Profile xAPI; the per-module findings sit in comments on the ticket. Read each comment, then write one denial or validation case per finding. Do not guess findings from PR titles | 050b1, 050b5, 050c, 034, 062, 073, 105 | test-management-specialist |
| GAP-11 | VCST-7103 | Production profile: Swagger UI and GraphQL Playground off, password of 12 characters with a digit and 4-password history, 5 wrong passwords lock for 30 minutes, 15 minutes idle sign-out, executable file extensions refused in Assets, sign-in log retention 365 days, MFA on by default. Divergent pair: a Development stand stays unchanged. Asserted only where the stand runs that mode | 049, 020, 101, 062 | qa-backend-expert |
| GAP-12 | VCST-7023 | Installing a module whose optional dependency is present at an incompatible version is refused with a clear message; a compatible version installs. Needs a stand where a module may be installed | 049, 020b | qa-backend-expert |
| GAP-13 | VCST-7102 | Store setting "enable MFA for new users by default" (works only in `CustomerChoice` mode): off, behaviour is as before; on, a new user gets mode Enabled, enters the code at sign-in and may turn MFA off; users created before the change and users of other stores are unaffected; the setting does nothing in other modes. BL-AUTH-019, BL-AUTH-021, BL-AUTH-022 apply; 110a and 111 hold no row for this setting | 111, 110a, 110 | qa-frontend-expert |
| GAP-14 | VCST-6485 | A quantity that is not a multiple of the pack size (7 for a pack of 6) is not stored by `changeCartItemsQuantity`, add-to-cart, bulk add or the cart field; a multiple (12) is stored. BL-CART-006 (pack size enforcement). 028 CART-054 holds the stepper only; no row in 050b1 or 050b5 names `PRODUCT_PACK_SIZE_LIMIT` | 050b1, 050b5, 028, 029 | qa-backend-expert |
| GAP-15 | VCST-7158 | Reads that were `Take = int.MaxValue` now page: a dictionary property with more values than one page shows every facet label once (listing, search, back-office filter values); shipping rates and payment methods at checkout; price operations; membership cleanup on user change; product ratings. Boundary: values equal to the page size and one more. No row names paging. Finite-window part: see testability limits | 003, 005, 050a, 050b1, 011 | qa-backend-expert |
| GAP-16 | VCST-7165 | Sign-up with an email the server rejects shows a visible error (the `InvalidEmail` message compiles) in every storefront language. 031 holds no row; 046 holds none | 031, 046 | qa-frontend-expert |
| GAP-17 | VCST-7150 | A signed-in user without access to the store's search history gets no `/403` on any desktop page; a user with access still sees the history. Divergent pair (BL-AUTH-005: RBAC permission model). 032 holds no row | 032, 031 | qa-frontend-expert |
| GAP-18 | VCST-6741 | When the session dies, the user always lands on `/sign-in`, never on `/403 Access denied`, from a page load and from in-page navigation, repeated several times (the failure was random). BL-AUTH-001 (session expiry) and edge-case section ECL-1.2 (session and timeout) apply; 032 holds no row | 032, 031 | qa-frontend-expert |
| GAP-19 | VCST-6684, VCST-6118 | VcSwitch exposes its on/off state to assistive technology (role and checked state, WCAG 4.1.2); the share-list "Who can access" switcher follows the tabs or the radio pattern and works by keyboard (BL-A11Y-002, BL-A11Y-004, BL-A11Y-001). 045 holds no switch row | 045, 007 | qa-frontend-expert |
| GAP-20 | VCST-5923, VCST-5902 | VcSelect "Select all" selects every loaded item and, after "load more", the newly loaded ones; deselect and count stay right. VcSortable reorders by pointer and by keyboard. The pages that use each component are not named in the tickets: read PRs #2482, #2696, #2697, #2520 before choosing | 008, 007, 045 | qa-frontend-expert |
| GAP-21 | VCST-6296, VCST-6245, VCST-7176 | Rebuilt footer (#2701, #2768): link groups on mobile show every link with no accordion; the footer fits at each width; menu links on mobile follow the configured order, not reversed. data-test-id and BEM names changed, so selectors need a re-sync. The header was synced in ai-tools#752: only the footer remains. BL-UI-004 (content stays in its container), BL-UI-006 (touch targets) | 042, 048c, 046, 033, 070 | qa-frontend-expert |
| GAP-22 | VCST-6583, VCST-6911, VCST-7154, VCST-6925, VCST-6884, VCST-6883, VCST-6882, VCST-6881 | Tonal badges, chips and VcAlert (background on the -50 step, icons on -500, action button, small padding), and the ui-kit presets moved out of the theme: text meets contrast in light and dark, and a whitelabel preset swap still recolours them (BL-A11Y-003 contrast, BL-UI-002 spacing grid). One divergent pair: default preset vs a changed preset | 048c, 045, 070, 071 | qa-frontend-expert |
| GAP-23 | VCST-7089, VCST-7090 | Product subscriptions reworked on VcVariantPicker cards: choose a plan card, choose a variant card, add to cart, light and dark, keyboard. Only VCST-7090 is Done; stories 6863–6866 are Ready for test, so cart-line, account and order-history subscription cases wait for them. Verify the product-subscription module is installed on vcst first. No suite exists; no BL invariant exists | **none** (proposed new Frontend subscriptions suite, P1), 009, 045 | qa-frontend-expert |
| GAP-24 | VCST-6525 | `me.contact.selectedAddressId` right after a sign-in that switches organization: repeat the sign-in and the query many times and expect no `INVALID_OPERATION` (BL-AUTH-015: organization resolution, BL-CROSS-008: organization switch swaps the context). The ticket is Done with no linked PR: read its resolution first, it may be "cannot reproduce" | 050d, 006 | qa-backend-expert |
| GAP-25 | VCST-6676 | A plugin page loads after a module redeploy: the `remoteEntry.js` request is versioned or not served from a stale cache (exact observable from PRs #2714, #2715 and sales-rep #55). The redeploy itself is an env-wide operation and not run on the shared stand | 093b, 106 | qa-frontend-expert |

### 5.3 Exploratory Charters (discovery — what the suites cannot assert)

> 5 charters × 30 min. Lane: any free browser slot (firefox included since 2026-09-08, `.claude/rules/agents.md`); at most 3 run at once. Run isolated from the regression pool. Run with `/qa-exploratory sprint`. Ranked C1 first, then signal count, then §3 score. **EXP-03 flips env-wide MFA settings: it runs only when no wave is active, and it restores the settings.**

| ID | Domain | Signals | Mission (discover X that suites Y don't cover) | Candidate scenarios | Technique | Lane | Owner |
|----|--------|---------|-----------------------------------------------|---------------------|-----------|------|-------|
| EXP-01 | Platform & REST API security | C1, C2 | Discover other places where entity-derived text runs as a template or an endpoint leaks fields, beyond the three fixed surfaces (blade titles, customer name, SQL Queries aliases). SQL Queries has no suite (GAP-05); 020b and 049 assert only the known surfaces. The denials themselves (GAP-02, 03, 04, 07) are cases, not this charter | 1. Create a store, a role, a price list and an organization whose names hold a template probe with a visible arithmetic result; open every blade title, grid, widget and breadcrumb for them: an evaluated result is a defect (GAP-06, template text in Admin) 2. A saved SQL report with a write statement, a duplicate name sent by `POST`, and an alias probe, then the same report opened by a read-only user (GAP-05, SQL Queries) 3. Anonymous and low-permission tokens against list and search endpoints next to the fixed member endpoint: compare the fields returned with the fields the grid shows (GAP-06, anonymous member endpoint) | Saboteur + Error guessing | playwright-edge | qa-backend-expert |
| EXP-02 | Product Subscriptions — storefront | C1, C2 | Discover what breaks when the reworked VcVariantPicker cards carry subscription plans: no subscription suite exists (GAP-23) and 009 and 045 see only variation cards. Scope is VCST-7090 and VCST-7089 only; the cart-line, account and order-history stories are not Done | 1. On a product with variants and a plan, pick the variant, then the plan, then change the variant: does the plan stay, reset visibly or silently drop; add to cart and read the line (GAP-23, picker rework) 2. Keyboard only and a screen-reader pass over the card group in light and dark and at a narrow width: arrow keys, focus ring, selected state announced (GAP-23, GAP-19 switch state) 3. Guest, signed-in, and a store without subscriptions enabled: cards shown or hidden, no half-rendered plan area, no raw string keys in a non-English language (GAP-23) | Feature-pair matrix + Boundary-of-features | playwright-chrome | qa-frontend-expert |
| EXP-03 | Authentication — session, MFA, search history | C2, C3 | Discover seams between session death, the new MFA-by-default store setting, the wrong-code cap and the search-history `/403` fix: 031, 032, 111, 110 and 110a each hold one link. MFA is env-wide: run when no wave is active and restore the settings | 1. A new user registers in a `CustomerChoice` store with the default on: code at first sign-in, turn MFA off in the profile, sign out, sign in again; then a user made before the change and a user of another store (GAP-13, MFA by default) 2. The session dies (cookie cleared, token expired) on the cart, a profile page and a page needing search history, as a user with and without that permission: always `/sign-in`, never `/403`, never a loop (GAP-17 search history, GAP-18 session death) 3. Three wrong codes then the right one, in two tabs at once: does the cap hold across tabs (GAP-13; the multi-instance part of VCST-6506 cannot be tested on one instance) | State transition + Soap opera | playwright-firefox | qa-testing-expert |
| EXP-04 | Cart quantity rules & module search limits | C2, C3 | Discover what breaks where pack-size enforcement and the paged reads meet on the buy path: one ticket touched about a dozen modules; 028, 050b1, 003, 005 and 011 each assert one link. First check whether the stand sets a finite `Crud:MaxResultWindow`; if not, only the page-border probe applies | 1. A pack-of-6 product: type 7, paste 13, 0, -6 and a very large number in the cart field, the stepper, quick add on the listing and the PDP; reload, sign out, sign in: the stored quantity is always a multiple and the hint matches the line (GAP-14, pack size) 2. A dictionary property with more values than one page: facets on listing and search, and the shipping and payment method lists at checkout: nothing missing, nothing twice at the page border (GAP-15, paged reads) 3. A guest cart with an off-pack quantity merged on sign-in: what the merge stores (GAP-14) | Boundary-of-features + BVA | playwright-chrome | qa-frontend-expert |
| EXP-05 | Storefront shell — footer and UI kit | C2 | Discover what breaks where the rebuilt footer, VcSelect Select all, VcSortable, VcAlert and tonal badges meet across widths and in dark mode; 048c, 045 and 070 each see one component. The header is out: it was charted on 2026-12-08 (`reports/tickets/Sprint26-24/VCST-6235/vcst/exploratory/SBTM-VCST-6235-preferences-2026-12-08.md`), extend that report rather than re-run | 1. The footer at 360, 768, 1024, 1280 and 1440 px, with a long group name, many links, whitelabel footer links and a non-English language: nothing clipped, no heading cut mid-word (GAP-21, footer) 2. A members or lists page: Select all, load more, Select all again, deselect one, then keyboard only with a switch on the same page (GAP-19, GAP-20 Select all) 3. A page with an alert and tonal badges in light, dark and after a whitelabel preset change: read the text contrast (GAP-22, tonal colours) | Feature-pair matrix + Galumphing | playwright-edge | qa-testing-expert |

**Not chartered (and why):** Storefront authorization via xAPI (quotes, orders, organization context) — D1 exact oracle: VCST-7112 and VCST-7107 are each one assertable denial, so they go to GAP-01 and GAP-02 and section 6, however high the score; VCST-6525 (intermittent) becomes a repeat-loop case in GAP-24. Platform denials (VCST-7115, 7106, 7069, 7080, 7072, 7086) — D1 for the same reason (GAP-03, 04, 07); EXP-01 takes only the open-ended sweep. Storefront plugins (Module Federation) — no signal reached (one ticket, one suite 093b) and the failure needs a redeploy, which is env-wide: GAP-25 case instead. Storefront shell, Bridge header — D3, charted on 2026-12-08 (VCST-6235 preferences menu); the footer and UI-kit part is EXP-05. vc-frontend-next — D2 separate product, not deployed on vcst (suites 121 and 122 run elsewhere).

---

## 6. New Test Cases Needed (Per Ticket)

> 25 rows, **86-112** new cases estimated (the rows sum to 99). Counts and targets only: the cases are written per ticket with `/qa-test-cases-generator` or `/qa-test`. Every denial row is a divergent pair: the forbidden actor is refused and an allowed actor still succeeds, so a blanket block cannot pass. "Proposed" suites get their id from suite-sync, not from this plan. Not counted, no stand case: VCST-7077 (growing token registry, unit test only), VCST-6506 multi-instance limit, VCST-7158 finite-window proof and VCST-7103 Production-only values on a stand that does not run Production (`NOT_TESTABLE`, reason recorded).

| Ticket | Layers | Case type | Suggested count | Target suite | Technique |
|--------|--------|-----------|-----------------|--------------|-----------|
| VCST-7112 | xAPI + Storefront UI | Negative / security + concurrency | 5 | proposed GraphQL xQuote, 015 | Divergent pair (owner vs other customer) × status decision table, plus a two-request parallel check |
| VCST-7107 | xAPI | Negative / security + role matrix | 6 | 050c, 014 | Decision table (caller × current status × target status) + EP (dictionary value, outside value, markup) |
| VCST-7115 | REST | Negative / security | 4 | 018, 017 | Decision table (permission × ids) + BVA (no ids, one id, two ids) |
| VCST-7106 | REST | Negative / security | 3 | 034, 049 | Divergent pair (own store vs foreign store Id) |
| VCST-7116 | REST + Admin UI | Negative / security + positive | 5 | proposed Backend/sql-queries | Error guessing (write statement, duplicate name, alias) + divergent pair (SELECT vs write) |
| VCST-7048, VCST-7039 | Admin UI + REST | Negative / security | 5 | 020b, 026, 049, 078d | Error guessing (template probes) + EP across rendering surfaces (title, grid, widget) |
| VCST-7069 | REST | Negative / security | 3 | 049, 044 | Error guessing (traversal encodings) + divergent pair (probe vs normal culture) |
| VCST-7207 (Profile xAPI) | xAPI | Negative / security | 6 | 050d, 044, 027 | Decision table (membership status × operation) + divergent pair |
| VCST-7207 (payment modules) | Storefront UI + REST | Negative / security | 3 | 041, 040a, 011 | Divergent pair (setting off vs on) |
| VCST-7207 (other modules) | REST + xAPI | Negative / security | 8 | 050b1, 050b5, 050c, 034, 062, 073, 105 | Error guessing; count is firm only after each module comment on the ticket is read |
| VCST-7103 | REST + Admin UI | Config (Production vs Development) | 4 | 049, 020, 101, 062 | Divergent pair (Development unchanged vs Production changed) + BVA (password length 11 and 12) |
| VCST-7023 | Admin UI + REST | Negative + positive | 2 | 049, 020b | EP (version compatible, incompatible) |
| VCST-7102 | Admin UI + Storefront UI + REST | Positive + state transition | 4 | 111, 110a | Decision table (setting × store mode × existing vs new user) |
| VCST-6485 | xAPI + Storefront UI | Boundary / negative | 5 | 050b1, 050b5, 028, 029 | BVA (multiple, off by one, zero, large) + EP across entry paths (stepper, field, bulk, GraphQL) |
| VCST-7158 | xAPI + Storefront UI + REST | Regression + boundary | 5 | 003, 005, 050a, 050b1, 011 | BVA (values equal to the page size and one more) + EP across modules |
| VCST-7165 | Storefront UI | Negative | 2 | 031, 046 | EP (rejected email, locale) |
| VCST-7150 | Storefront UI | Positive + negative (RBAC) | 2 | 032 | Divergent pair (with vs without search-history access) |
| VCST-6741 | Storefront UI | State transition | 3 | 032, 031 | State transition (session alive → dead) × entry (page load, in-page navigation) |
| VCST-6684, VCST-6118 | Storefront UI | Accessibility | 3 | 045, 007 | Error guessing (keyboard, state exposure) |
| VCST-5923, VCST-5902 | Storefront UI | Positive + accessibility | 4 | 008, 045 | State transition (selected → all → load more → deselect) |
| VCST-6296, VCST-6245, VCST-7176 | Storefront UI | Visual / layout | 4 | 048c, 042, 046, 033 | Classification tree (viewport × footer group) + BVA (viewport edges) |
| VCST-6583, VCST-6911, VCST-7154, VCST-6925, VCST-6884, VCST-6883, VCST-6882, VCST-6881 | Storefront UI | Visual / contrast | 4 | 048c, 045, 070, 071 | Pairwise (component × tone × light or dark × preset) |
| VCST-7089, VCST-7090 | Storefront UI | Positive + accessibility | 5 | proposed Frontend subscriptions, 009, 045 | State transition (card default → selected) + EP (guest, signed in, store without subscriptions) |
| VCST-6525 | xAPI | Repeat / race | 2 | 050d, 006 | Error guessing (repeat loop of sign-in + query) |
| VCST-6676 | Storefront UI | Regression | 2 | 093b, 106 | EP (first load, load after a version change) |

### 6c — Checklist diff (Critical / High domains only)

> Item counts are approximate (rows of the named checklist section). Zero BL-* invariants cover: quote ownership, order-status rules, SQL Queries, platform endpoint exposure, product subscriptions, subscription picker cards. A candidate list goes to `/qa-review-oracles`, not into this plan.

| Domain | Checklist items compared | → §5.2 | → §5.3 | Note |
|--------|--------------------------|--------|--------|------|
| Platform & REST API security | about 35 (checklist 28 Security, A13 Platform Security and Users, API1 Platform REST) vs 049, 020, 020c, 020d, 034, 044, 101, 078 | 7 | 1 | Each denial and the localization probe is an exact oracle (GAP-03, 04, 05, 06, 07, 11, 12); the open-ended template and field-leak sweep goes to EXP-01 |
| Authentication, session & MFA | about 20 (checklist 1 Auth, 25 Account) vs 031, 032, 033, 111, 110, 110a, 101 | 4 | 1 | MFA default, sign-up error, search-history 403 and session-death landing go to gaps (GAP-13, 16, 17, 18); their combination goes to EXP-03 |
| Storefront authorization via xAPI | about 18 (graphql checklist xOrder, xProfile, xQuote, Authorization and Security) vs 050c, 050d, 015, 027 | 4 | 0 | Quote ownership, order-status rules, Profile xAPI membership checks and the org-switch race are exact: gaps (GAP-01, 02, 08, 24), no charter |
| Storefront shell — Bridge header & footer, UI kit, a11y | about 24 (checklist 29 Accessibility, 22 Localization, 24 White Labeling) vs 045, 046, 048c, 070, 071, 033 | 4 | 1 | Header is already covered by 033 (AUTH-090 and the 6235, 6236, 6239, 6240, 6294 stamps): no new header gap. Footer, switch state, Select all and tonal colours go to gaps (GAP-19..22); their combination goes to EXP-05 |
| Cart quantity rules & module search limits | about 30 (checklist 5 Add to Cart, 8 Cart/Checkout, 6 Search, graphql Pagination) vs 028, 029, 050b1, 050b5, 011, 003, 004, 005 | 2 | 1 | Server-side pack-size refusal and paged reads go to gaps (GAP-14, 15); the buy-path seam goes to EXP-04 |
| Product Subscriptions storefront | about 20 (checklist 33 Subscriptions, A19) vs none | 1 | 1 | Only the picker rework (VCST-7090) is in Done scope; the rest of the checklist waits for stories 6863–6866. Picker cases go to GAP-23, the card interactions to EXP-02 |
| Storefront plugins (Module Federation) | about 6 (checklist 35 Sales Rep Hub, plugin delivery rows) vs 093b, 106 | 1 | 0 | Versioned remote entry is one observable: GAP-25, no charter |

---

## 7. Entry and Exit Criteria

### 7.1 Entry Criteria

1. **The build is still the pinned one.** `/preflight` shows no drift and the stand still answers Platform 3.1111.0 / theme `2.64.0-alpha.2728`, as `release.json` `env` records (met 2026-12-09). A later deploy is recorded and re-pinned with `--update`.
2. **W0 green** on that build: `042` passes. A red W0 stops every wave.
3. **Footer selectors synced** before W6 claims (GAP-21): the header was synced in ai-tools#752, the footer (#2768) was not.
4. **MFA settings at their defaults** for W1–W6 (`MultiFactorAuthentication`, the new "MFA by default for new users" store setting). Only WX changes them, and it restores each in Cleanup.
5. **Persona clones seeded once, before W0**: `npm run seed:wave-personas -- --fixtures` (sets S1–S5, contract §7.1). Other fixtures per §8, by the owner of the wave that consumes them; nobody re-seeds while another wave runs.

### 7.2 Exit Criteria

1. Every wave is `TRIAGED` or `DONE`, with `untriaged = 0`.
2. No open Critical or High bug against a Critical domain (§3) without a decision recorded in the ledger.
3. The storefront-facing denials (7107, 7112) each have a PASS for the refusal **and** for the allowed call (§12).
4. The build each wave ran on is recorded; a cart, order or payment FAIL is checked against the module PR build it ran on before it is filed.

---

## 8. Test Data Requirements

| Need | Source | Wave |
|------|--------|------|
| Per-wave persona clones and their orders | `npm run seed:wave-personas -- --fixtures`; bind with `npm run persona:use -- <set> --release sprint-26-24 --wave <W>` | W0–W4, W6 |
| Product with a pack size (and one without) | existing catalog fixtures via `@td()`; live-discover a product whose pack size is greater than 1 | W2 |
| Payment processors in sandbox (Skyflow, Authorize.Net, Datatrans) and an offline method | existing payment fixtures; sandbox credentials from the env (`{{VAR}}`), never literals | W2 |
| An order per status and a quote in Proposal sent, owned by the wave's buyer, plus a second buyer | the S3 clones' orders (`--fixtures`); the quote created in the case | W3 |
| Dictionary property with more values than one page (GAP-15) | live-discover; a seeded property only if none exists | W4 |
| Product with variants and a subscription plan | `npm run seed:subscriptions` if the module is installed on the stand | W4 / EXP-02 |
| Organization with a list to share, members to select (Select all) | B2B originals (no persona set) | W5 |
| A user without search-history access | live-resolved role; created in the case if absent | W1 |
| MFA store settings | set in the WX case, restored in Cleanup | WX |

Never assert exact prices, IDs or order numbers: resolve through `@td()` / live-discover (`.claude/rules/test-data.md`).

---

## 9. Schedule and Milestones

| Date | Milestone |
|------|-----------|
| 2026-12-09 | Plan drafted; waves written to `regression/releases/sprint-26-24/` |
| 2026-12-10 | Build re-checked (pinned 2026-12-09); persona clones seeded; W0 smoke gate |
| 2026-12-10 – 2026-12-11 | W1–W6 in parallel, one owner each |
| 2026-12-12 | WX exclusive window (MFA settings + `[EXCLUSIVE]` cases), one owner, alone |
| 2026-12-14 | Sprint close: `--update` for late Done items (Subscriptions stories, 7036, 6934, 7174) |
| 2026-12-15 – 2026-12-17 | Triage closed, ledger `DONE`, release PR merged |

---

## 10. Resources — QA Agent Assignments

| Wave | Domain | Agent | Lane |
|------|--------|-------|------|
| W0 | Smoke gate | `test-runner-agent` via `/qa-run` | `playwright-chrome` |
| W1 | Security, sign-in & session | `qa-frontend-expert` | `playwright-chrome` |
| W2 | Cart, checkout & payments | `qa-frontend-expert` | `playwright-chrome` / `playwright-edge` |
| W3 | Orders & quotes | `qa-frontend-expert` + `qa-backend-expert` (xAPI pairs) | `playwright-edge` |
| W4 | Catalog, search & product page | `qa-frontend-expert` | `playwright-firefox` |
| W5 | Company, members, lists & plugins | `qa-frontend-expert` | `playwright-edge` |
| W6 | Header, footer, UI kit, a11y & i18n | `vc-test:ui-ux-expert` + `qa-testing-expert` | `playwright-firefox` / `playwright-chrome` |
| WX | Exclusive window | `qa-frontend-expert` + `qa-backend-expert` (settings) | `playwright-chrome` |
| §5.3 charters | Exploratory | `qa-backend-expert`, `qa-frontend-expert`, `qa-testing-expert` | the lane each charter names, isolated from the regression pool |

At most three browser agents at once per machine (`.claude/rules/agents.md`).

---

## 11. JIRA Ticket Coverage Matrix

Every test-relevant Done ticket, the suites that cover it and the gaps §5.2 adds. Back-office tickets point at §5.1.2 suites, which are not waved.

| Key | Type | Domain | Frontend suites (wave) | Backend suites (not waved) | Gaps |
|-----|------|--------|------------------------|----------------------------|------|
| VCST-7205 | Story | Platform security | — | 020, 020c, 020d | — (Draft cases in 020d) |
| VCST-7103 | Story | Platform security | — | 020, 049, 062, 078, 101 | GAP-11 |
| VCST-7087 | Story | Platform security | — | 017, 057, 058, 095, 105 | — (stamped rows exist) |
| VCST-7074 | Story | Platform security | — | 020, 020c | — (stamped rows exist) |
| VCST-7048 · 7039 | Bug | Platform security | 044 (W1) | 020b, 026, 049, 078d | GAP-06 |
| VCST-7207 | Bug | Platform security | 011, 040a, 040b, 040c, 041 (W2), 014, 015 (W3), 044 (W1) | 026, 027, 034, 050b1, 050b5, 050c, 050d, 062, 073, 105 | GAP-08, GAP-09, GAP-10 |
| VCST-7116 | Bug | Platform security | — | 020b, 078d | GAP-05 |
| VCST-7115 | Bug | Platform security | — | 017, 018, 078c | GAP-03 |
| VCST-7106 | Bug | Platform security | — | 034, 049 | GAP-04 |
| VCST-7086 | Bug | Platform security | 041 (W2) | 018, 034, 049 | — (stamped rows exist) |
| VCST-7072 | Bug | Platform security | — | 049, 101 | — (stamped row exists) |
| VCST-7069 | Bug | Platform security | 044 (W1) | 049, 078 | GAP-07 |
| VCST-7080 | Bug | Platform security | — | 020c, 049 | — (stamped rows exist) |
| VCST-7077 | Bug | Platform security | — | — | `NOT_TESTABLE` (no black-box signal) |
| VCST-7023 | Bug | Platform security | — | 020b, 049 | GAP-12 |
| VCST-7112 | Bug | xAPI authorization | 015 (W3), 044 (W1) | proposed GraphQL xQuote | GAP-01 |
| VCST-7107 | Bug | xAPI authorization | 014 (W3), 044 (W1) | 050c | GAP-02 |
| VCST-6525 | Bug | xAPI authorization | 006 (W5), 081 (W5) | 050d | GAP-24 |
| VCST-7102 | Story | Auth & MFA | 111 (WX) | 110, 110a | GAP-13 |
| VCST-6506 | Bug | Auth & MFA | 111 (WX) | 110, 110a | `NOT_TESTABLE` on one instance |
| VCST-6741 | Bug | Auth & MFA | 031, 032 (W1), 042 (W0) | — | GAP-18 |
| VCST-7150 | Bug | Auth & MFA | 031, 032 (W1) | — | GAP-17 |
| VCST-7165 | Bug | Auth & MFA | 031 (W1), 046 (W6), 042 (W0) | — | GAP-16 |
| VCST-6485 | Bug | Cart & search limits | 028, 029 (W2) | 050b1, 050b5 | GAP-14 |
| VCST-7158 | Bug | Cart & search limits | 001, 002, 003, 004, 005 (W4), 011, 029 (W2) | 026, 027, 050a, 050b1, 078b, 078c | GAP-15 |
| VCST-6235 · 6236 · 6239 · 6240 · 6294 | Task | Storefront shell | 033 (W1), 006 (W5), 042 (W0), 046, 048c (W6) | — | — (synced in ai-tools#752) |
| VCST-6296 · 6245 · 7176 | Task / Bug | Storefront shell | 042 (W0), 033 (W1), 046, 048c, 070 (W6) | — | GAP-21 |
| VCST-6684 · 6118 | Bug | Storefront shell | 007 (W5), 045 (W6) | — | GAP-19 |
| VCST-5923 · 5902 | Story | Storefront shell | 007, 008 (W5), 045 (W6) | — | GAP-20 |
| VCST-6606 | Bug | Storefront shell | 081 (W5), 045 (W6) | — | — (A11Y-SORT rows exist) |
| VCST-6583 · 6911 · 7154 · 6881 · 6882 · 6883 · 6884 · 6925 | Story / Task | Storefront shell | 045, 048c, 070, 071 (W6) | — | GAP-22 |
| VCST-7089 · 7090 | Task | Subscriptions | 002, 009 (W4), 045 (W6) | — | GAP-23 |
| VCST-6676 | Bug | Storefront plugins | 093b (W5) | — | GAP-25 |
| VCST-7108 · 7055 | Bug / Task | vc-frontend-next | 121, 122 (not on vcst) | — | — |

**Coverage summary:** 52 test-relevant tickets. Every Story and Bug reaches at least one activated suite, except VCST-7116 (SQL Queries — no suite, GAP-05), VCST-7090 (no subscription suite, GAP-23) and VCST-7077 (no black-box signal). Back-office tickets run on §5.1.2 suites, outside this "only theme" regression.

---

## 12. Cross-Layer Verification Checklist (P0/P1 E2E)

| Ticket | Storefront | API / xAPI | Back office | Check |
|--------|-----------|------------|-------------|-------|
| VCST-7112 quote approval | account quotes: approve | `approveQuoteRequest` as owner and as another customer | quote status, orders | Other customer refused, quote unchanged; owner approves and exactly one order appears |
| VCST-7107 order status | order details: cancel | `changeOrderStatus` anonymous, as buyer, as order manager, with a value outside the dictionary | order status | Anonymous and outside values refused; buyer cancels own New/Pending order only |
| VCST-7207 / 7086 payments | checkout with each processor, offline payment | `api/payment` as a buyer and as an admin | payment methods, store payment settings | Buyer cannot change methods or mark an offline payment Paid; checkout still pays |
| VCST-6485 pack size | cart field, stepper, quick add | `changeCartItemsQuantity` | product pack size | Off-multiple refused on every path; a multiple is stored |
| VCST-7158 paged reads | facets, checkout shipping and payment lists | catalog facets | filter values | Nothing missing or doubled at the page border |
| VCST-7102 MFA by default | sign-up then sign-in | MFA REST / xAPI | MFA store setting | New user gets MFA on and may turn it off; existing users unchanged |
| VCST-6235…6296 header and footer | every page, desktop and mobile, light and dark | — | whitelabel preset | Menus, plates and footer groups render and keep their content at every width |

---

## 13. References

- `vc-frontend` PRs merged in the window (`dev` unless noted): #2482, #2520, #2614, #2668, #2670, #2678, #2679, #2696, #2697, #2701, #2707, #2709, #2710, #2711, #2714, #2715, #2716, #2718, #2721, #2725, #2738, #2739, #2753, #2754, #2755, #2757, #2758, #2759, #2762, #2766, #2769; into `feat/VCST-6235-preferences-menu`: #2717, #2756, #2768; into `feat/VCST-6507`: #2719, #2720, #2724, #2760, #2761; into `fix/VCST-6531`: #2660–#2664; tooling and dependencies: #2708, #2712, #2722, #2723, #2728, #2730, #2731, #2733, #2734, #2742, #2767.
- Module and platform PRs: per ticket in §2 (173 merged in the window across 72 repos, 155 functional).
- Deploys: vc-deploy-dev#7230 / #7232 (Subscriptions PR build, VCST-7090), #7231 (58 components to latest releases, 2026-12-08), #7245 (10 components, 2026-12-09 — settled: Platform 3.1111.0, theme alpha.2728).
- Knowledge: `.claude/knowledge/domain/sitemap.md` (rev 16), `.claude/knowledge/execution/module-suite-map.md`, `bl:extract` per domain, `.claude/knowledge/oracles/e-commerce-edge-cases-library.md`, `.claude/knowledge/execution/platform-run-modes.md` (VCST-7103).
- Manifest: `config/test-suites.json`; sizes from `npm run regression:plan`.
- Waves: `regression/releases/sprint-26-24/` (`PLAN.md`, `release.json`, `PROGRESS.md`); regression ticket VCST-7097.
- Previous plan: `docs/Sprint plans/sprint-26-23-test-plan.md`.
