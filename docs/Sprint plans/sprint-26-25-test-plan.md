# Sprint 26-25 Test Plan

**Document status:** Draft
**Author:** test-management-specialist (orchestrated by /qa-test-plan)
**Created:** 2026-12-23
**Target environment:** QA (`FRONT_URL` / `BACK_URL`), `TEST_ENV=vcst`
**Sprint dates:** 2026-12-14 – 2026-12-28 *(from the Jira sprint object `VCST Sprint 26-25`, id 2952, board 126)*
**Regression ticket:** VCST-7302 (Regression test on QA (only theme)-25)
**Flags:** `26-25 --ticket VCST-7302` (defaults: `--env vcst`, module PRs reviewed as well as `vc-frontend`). The waves cover the §5.1.1 Frontend suites only ("only theme"); §5.1.2 is listed, not waved.

> **⚠ This sprint is still OPEN.** The plan was built on 2026-12-23, five days before the sprint closes. The scope below is the **63 Done** items as of that date. Re-run `/qa-test-plan 26-25 --update` after the sprint closes for the items that reach Done later.

> **⚠ The stand was restored on 2026-12-23.** On 2026-12-21 12:09 UTC a regression script deleted every category and product on vcst. The platform now runs on a restored database (vc-deploy-dev#7369 removed the `dbName` override); the Product and Category indexes were rebuilt on 2026-12-23 (5,307 products, 646 categories). Before W0: confirm the seeded fixtures each wave needs still exist (`npm run models:check -- --plan <profile>`), and re-seed what the restore point lost.

> **Build under test (re-pinned 2026-12-23):** **Platform 3.1120.0**, theme **`2.66.0-alpha.2764`**, deployed by [vc-deploy-dev#7370](https://github.com/VirtoCommerce/vc-deploy-dev/pull/7370). The stand ran 3.1119.0 / alpha.2763 at planning time, without VCST-5508 (vc-platform#3119, #3218) and VCST-7415 (vc-frontend#2816). A later deploy is recorded by the wave that sees it and re-pinned with `--update`.

---

## 1. Sprint Summary

| Field | Value |
|-------|-------|
| Sprint | Sprint 26-25 (`VCST Sprint 26-25`, Jira sprint id 2952). Goal: client support (DOT); Security; AI Factory |
| Date range | 2026-12-14 – 2026-12-28 (**active** at drafting) |
| Theme | **A new account Orders area, a new product configurator and a storefront-wide re-skin.** AI Factory shipped the Orders area that replaces the account orders table: Quick reorder, Order by item, status chips, All/My orders, search by product name and SKU (VCST-7320…7324, 7362, across vc-frontend, x-order, order and x-cart). The configurable-product page got a new configurator with long option lists and a changeable quantity (7308, 7290). The Bridge soft look reached the product card, the catalog grid, the mobile header, the auth pages and the home page, with a new empty-state system and the ui-kit styles moved into the app (6246, 6952, 6244, 6243, 6298, 7415, 7389). Under them: cart and order line totals are rounded once from the exact unit price (6824, five modules), MFA gets a default mode per store (7225), and a security iteration hardens xAPI against null commands and unknown stores (7351, 7353) |
| Done tickets | **63**: 14 Stories, 10 Bugs, 33 Tasks, 6 Review tasks |
| **Of which out of scope** | **20** (§2.4) |
| **Test-relevant Done tickets** | **43**: 13 Stories + 10 Bugs + 20 Tasks |
| Merged PRs in `vc-frontend` | **31** in the window (plus 2 in `vc-frontend-ui-kit`); 3 are CI pins or tooling, and #2775 / #2776 were reverted by #2781 |
| Merged PRs in modules + platform | **97** in `vc-module-*` and `vc-platform` that this plan reads (per ticket in §2) |
| Storefront sitemap | **Not refreshed.** Step 0 showed platform line 3.1109.0 → 3.1117.0, modules 95 → 94 and one added navigation category, `agent-test-r1443-bgj052` — a leftover of the 2026-12-21 run, not product data. Route axis not read (no `vc-frontend` checkout) |

**The risk this sprint is breadth, then arithmetic.** The re-skin renders on every storefront page and
replaces selectors, so W0 and the shell wave read it first. The new Orders area replaces a page that
several suites walk through, so those suites fail on navigation before they reach what they test. And
the rounding change moves cart and order totals by a cent where the old code rounded twice: a case that
asserts a stored total is the oracle, and a case that reads a price only from the page is not.

---

## 2. Scope

### 2.1 Stories Delivered (QA-relevant — 13)

| Key | Pri | Summary | Domain | PRs |
|-----|-----|---------|--------|-----|
| VCST-7225 | High | MFA: default MFA mode for new users, globally and per store | Authentication, MFA & passkeys | mfa#20 (+#21 port to `support/3.1000`) |
| VCST-7036 | High | Push notifications: keep the notification history in Redis on scaled-out platforms | Push notifications | vc-platform#3175 |
| VCST-7362 | Medium | Orders: status chips, All/My orders in the account menu, Orders/Items tabs | Orders | vc-frontend#2795 |
| VCST-7324 | Medium | Orders: Quick reorder and Order by item in the Mercury theme | Orders | — *(theme styles; no PR in the window: code path unverified)* |
| VCST-7323 | Medium | Orders: "Order by item" view — one row per bought product, history, quick filters, multi-select Reorder | Orders | vc-frontend#2789, x-order#63 |
| VCST-7322 | Medium | Orders: Quick reorder view — products in rows, row expand, quick view, Reorder popup, search by product | Orders | vc-frontend#2784, #2785, #2789, x-cart#164 |
| VCST-7321 | Medium | xAPI: purchased products of the buyer for "Order by item" | Orders | order#521, x-order#62, #63 |
| VCST-7320 | Medium | xAPI: search orders by product name and SKU, line items in the order list | Orders | order#519, x-order#62 |
| VCST-7308 | Medium | Configurable products: new configurator — new look, long option lists with filters, changeable quantity | Configurable products | vc-frontend#2780, #2782, #2797, x-cart#162 |
| VCST-7272 | Medium | Role management UI: empty scopes do not read as "all"; whether an account is an administrator | Back office | — *(no PR in the window: code path unverified)* |
| VCST-6934 | Medium | Background jobs: start a manual job from the admin UI and see its progress | Back office | background-jobs#10 |
| VCST-6666 | Medium | Catalog translation API tool: Excel export/import of product translations | Back office | — *(no PR in the window: code path unverified)* |
| VCST-6531 | Medium | Mercury dark theme aligned with the design system | Storefront shell | vc-frontend#2606 |

### 2.2 Bugs Fixed (QA-relevant — 10)

| Key | Pri | Summary | Domain | PRs |
|-----|-----|---------|--------|-----|
| VCST-7410 | High | Sign-in methods fail with 500 for an account with an unnamed passkey | Authentication, MFA & passkeys | passkeys#8 |
| VCST-7344 | High | A promotion can be saved with an expiration date before its start date | Back office | marketing#300 |
| VCST-7175 | High | Login on behalf with "Sign in with Passkey" ends on /403 for an operator with a store-scoped permission | Authentication, MFA & passkeys | — *(no PR in the window: code path unverified)* |
| VCST-7114 | High | Invoice PDF renders unescaped order fields (SSRF, server file read) | Storefront authorization & security | order#516 |
| VCST-7113 | High | A client-supplied payment price gives zero or negative order totals | Pricing & rounding | — *(no PR in the window: code path unverified)* |
| VCST-7351 | Medium | xAPI: a null command or an unknown store crashes resolvers before authorization | Storefront authorization & security | profile-xapi#171, x-api#102, x-cart#163, x-catalog#119 |
| VCST-7340 | Medium | Azure Blob: creating a subfolder fails with 500 when CdnUrl/PublicUrl is set | Back office | azureblob-assets#43 |
| VCST-7334 | Medium | xAPI telemetry: request name taken from the client-supplied operationName | Storefront authorization & security | x-api#101 |
| VCST-6824 | Medium | x-catalog: actualWithTax 1 cent off when the list price has more than 2 decimals | Pricing & rounding | cart#203, order#514, x-cart#157, x-catalog#118, x-api#98 (+ backports cart#207, order#524, x-cart#167, x-catalog#120, x-api#105) |
| VCST-6382 | Low | Asset Library: Next / Last enabled when there are no results | Back office | — *(no PR in the window: code path unverified)* |

### 2.3 TechDebt / Structural / Tasks (QA-relevant — 20)

| Key | Pri | Summary | Domain | PRs |
|-----|-----|---------|--------|-----|
| VCST-7333 | High | Security iteration 3: close open Medium findings | Storefront authorization & security | content#235, customer#333, export#126, notification#216, order#520, profile-xapi#173, vc-platform#3217 |
| VCST-7307 | High | Security iteration 2: triage High and Medium findings | Storefront authorization & security | customer#332, export#125, notification#215, profile-xapi#170, vc-platform#3205, vc-frontend#2779 |
| VCST-7253 | High | SQL Queries hardening part 2 | Back office | sql-queries (2 PRs) |
| VCST-7415 | Medium | [Bridge][Home] Demo home page | Storefront shell | vc-frontend#2816 |
| VCST-7325 | Medium | Mercury dark theme: popover colours and status text | Storefront shell | vc-frontend#2606 |
| VCST-7306 | Medium | [UI kit] Empty states: review fixes | Storefront shell | vc-frontend#2685 |
| VCST-7290 | Medium | [UI kit] Focus zone: highlight the section a checklist link leads to (configurator, cart) | Configurable products | vc-frontend#2782 |
| VCST-7288 · 7287 | Medium | Remove the duplicate link under the Customize / variations button | Configurable products | vc-frontend#2776, #2775 — **reverted by #2781**: no net change |
| VCST-6958 | Medium | Cart: mark a selected line with a left edge | Storefront shell | — *(no PR in the window)* |
| VCST-6952 | Medium | Empty states: one system for empty pages and lists | Storefront shell | vc-frontend#2685, #2788 |
| VCST-6766 | Medium | [Bridge][App] Pick the logo by the background | Storefront shell | vc-frontend#2783, #2606 |
| VCST-6300 | Medium | [Bridge][Home] Home and landing pages (BEM) | Storefront shell | vc-frontend#2794 |
| VCST-6299 | Medium | [Bridge][Catalog] Segmented sort rail | Storefront shell | — *(no PR in the window)* |
| VCST-6298 | Medium | [Bridge][Auth] Sign-in and sign-up pages | Storefront shell | vc-frontend#2788 |
| VCST-6246 | Medium | [Bridge][Catalog] Product card and the remaining catalog work | Storefront shell | vc-frontend#2786, #2798, #2799, #2800, #2801, #2802, #2812 |
| VCST-6244 | Medium | [Bridge][Header][Mobile] Mobile header and menu | Storefront shell | vc-frontend#2792, #2793, #2783 |
| VCST-6243 | Medium | [Bridge][UI-kit] Soft form fields and buttons | Storefront shell | vc-frontend#2788, #2783 |
| VCST-6985 | Low | Storefront MFA widget: "Confirm your email" advice, missing switch explained | Authentication, MFA & passkeys | vc-frontend#2692 |
| VCST-5591 | Medium | Statistics widgets on Dashboard and Customer page | Back office | — *(no PR in the window)* |

Structural: vc-frontend#2805 (soft design moved out of ui-kit into the app) and #2809 (one style file per kit component), ui-kit#3, #4 — no ticket in the sprint of their own (VCST-7389, 7390), but they change class names on every page.

### 2.4 Out of Scope (20)

| Key(s) | Reason |
|--------|--------|
| VCST-7189 | Merge 64 Release to Next — vc-frontend-next only (own stand) |
| VCST-7138, 7137 | Marketplace vendor portal MFA — a separate product |
| VCST-7385 | Hotfix to Stable 16 — a stable line, not this stand |
| VCST-7396 | Image vulnerability scan: dependency bumps (content, pagebuilder), no behaviour change |
| VCST-6837 | Heineken automated QA — client tooling |
| VCST-6576, 5992 | Documentation (Site Builder GA, Push recipients query) |
| VCST-7145, 6955 | Certification preparation |
| VCST-7097 | Sprint 26-24 regression task, closed in this sprint |
| VCST-6317, 6193, 5702 | Agentic QA tooling (this repository), resolved 2026-12-01, before the sprint |
| VCST-7386, 7365, 7279, 7277, 7168, 7167 | Code review tasks (no user-facing change of their own; the fixes they review are in §3 domains) |

---

## 3. Risk Assessment

5×5 Likelihood × Impact per `.claude/skills/qa-risk/risk-prioritization-framework.md`. Grouped by **domain**, not by ticket.

| Domain | L | I | Score | Level | Rationale |
|--------|---|---|-------|-------|-----------|
| **Storefront shell — Bridge soft look, empty states, UI kit split** | 5 | 5 | **25** | Critical | **13 tickets, about 20 vc-frontend PRs** re-skin the product card, catalog grid, mobile header, auth pages and home; the ui-kit styles moved into the app (#2805, #2809). Every page and its selectors change |
| **Orders — quick reorder, order by item, status chips, search** | 5 | 4 | **20** | Critical | A new account Orders area **replaces** the orders table (#2784); six stories across vc-frontend, x-order, order and x-cart; Reorder writes into the cart |
| **Configurable products — new configurator** | 4 | 5 | **20** | Critical | A new configurator on the PDP with long option lists and a quantity, `optionsPrice` on the configured line item (x-cart#162), the focus zone (7290) |
| **Pricing & rounding** | 4 | 5 | **20** | Critical | VCST-6824 changes rounding in cart, order, x-cart, x-catalog and x-api, with backports; VCST-7113 (client-supplied payment price) has no PR in the window. Checkout totals |
| **Authentication, MFA & passkeys** | 4 | 5 | **20** | Critical | Default MFA mode per store (7225), code lifetime and the wait after the wrong-code limit (7167), passkey sign-in methods (7410) and login on behalf with a passkey (7175), sessions revoked on lock (7365, 7374) |
| **Storefront authorization & security** | 3 | 5 | **15** | High | Null command / unknown store hardening in four xAPI modules (7351); store-access checks in `productConfiguration` and recommendations (7353); security iterations 7333 / 7307; invoice PDF renderer (7114) |
| **Push notifications** | 3 | 4 | **12** | High | Notification history moved to Redis on scaled-out platforms (vc-platform#3175) — the storefront push inbox |
| **Back office** | 3 | 3 | 9 | Medium | Promotion date validation (7344), Azure Blob subfolders (7340), Asset Library paging (6382), manual background jobs (6934), role management UI (7272), translation tool (6666), SQL Queries (7253) |
| *Out of scope* | — | — | — | — | §2.4. Not scored; not gaps |

**Five Critical domains, and three of them change what a suite navigates through** (the shell, the Orders
page, the configurator). So a FAIL there is first read as a stale step — is the page gone, or the
behaviour? — before it is filed.

---

## 4. Test Strategy

### 4.1 Testing Layers Matrix

| Domain | Storefront | Admin SPA / Shell | REST | GraphQL xAPI | A11y | Analytics |
|--------|-----------|-------------------|------|--------------|------|-----------|
| Storefront shell | ✅ **primary** (every page × desktop / mobile × light / dark, empty states) | — | — | — | ✅ **primary** (soft fields, focus, contrast in dark) | — |
| Orders | ✅ **primary** (Orders / Items tabs, status chips, Reorder popup, search by product) | ✅ (order state after reorder) | — | ✅ (order search by keyword, purchased products, `productsPricesSum`) | ✅ (tabs, chips by keyboard) | ✅ (add-to-cart from reorder) |
| Configurable products | ✅ **primary** (configurator, option filters, quantity, focus zone) | ✅ (configuration sections) | — | ✅ (`productConfiguration`, `createConfiguredLineItem`, `optionsPrice`) | ✅ | — |
| Pricing & rounding | ✅ (cart, checkout, order totals) | ✅ (order totals) | ✅ (order and payment API) | ✅ **primary** (line totals, `actualWithTax`, currency decimals) | — | — |
| Authentication, MFA & passkeys | ✅ **primary** (sign-in, MFA widget, sign-in methods, login on behalf) | ✅ (MFA store setting, lock) | ✅ | ✅ | — | — |
| Storefront authorization & security | ✅ (invoice download) | — | ✅ | ✅ **primary** (null command, unknown store, store access) | — | — |
| Push notifications | ✅ **primary** (push inbox history) | — | — | ✅ | — | — |
| Back office | — | ✅ **primary** | ✅ | — | — | — |

### 4.2 Testing Approach by Priority

**Step zero for every verdict: read the build, then the data.** The stand runs Platform 3.1120.0 and theme
`2.66.0-alpha.2764` on a database restored on 2026-12-23. Each wave's `report.md` records the build; a missing
fixture is a data gap to re-seed, not a FAIL.

1. **Storefront shell (25): sweep, do not sample.** 042, the shell and a11y suites over the whole storefront: product card in grid and list, catalog toolbar by breakpoint, mobile header and menu, sign-in and sign-up, home, empty states, dark theme. Selectors re-synced first (`selectors:sync`), because #2805 and #2809 rename classes.
2. **Orders (20): the new page first, then the old paths through it.** The Orders and Items tabs, status chips, All/My orders, Reorder of a whole order and of selected items, search by product name and SKU. Every suite that reaches order history through the old table is read for stale steps first.
3. **Configurable products (20):** the configurator with a long option list and a filter, quantity change, the configured line item price (`optionsPrice`) in the cart, the focus zone from a checklist link.
4. **Pricing & rounding (20): assert the stored number.** Cart line total = unit price × quantity rounded once; order total equals the cart total; `actualWithTax` with a list price of more than two decimals. A client-supplied payment price never lowers the total (7113).
5. **Auth (20): one sign-in decision table.** Store MFA default mode × new / existing user; passkey with and without a name; login on behalf with a store-scoped operator. Changing the MFA store setting is environment-wide: it runs only in **WX**, restored in Cleanup.
6. **High:** xAPI with a null command and an unknown store answers a validation error, never a 500 or widened results; push inbox history survives a platform restart (EXP or WX — a restart is env-wide).
7. **Medium:** back-office fixes run on §5.1.2 suites, outside the waves.

### 4.3 Test Design Techniques by Domain

| Domain | Techniques | Why this one |
|--------|-----------|--------------|
| Storefront shell | **Coverage sweep** (every page × width × theme) + WCAG 2.2 AA + Classification tree (card type × layout × stock state) | A shell change lands on pages no ticket names |
| Orders | **State Transition** (order status → chip; tab → view) + **EP** (one order / many / none; own / organization orders) + Decision Table (selection × availability → Reorder result) | A new page with filters and a write into the cart |
| Configurable products | **Classification tree** (section type × required × option count) + **BVA** (quantity min, max, step) | Long lists and quantities are the change |
| Pricing & rounding | **BVA** on decimals (2, 3, 4 places; .005 boundaries) + **Equivalence** across cart, order, xAPI | One cent is the bug |
| Authentication, MFA & passkeys | **Decision Table** (store default × user age × passkey named) + **State Transition** (locked → sessions revoked) | Several switches on one page |
| Storefront authorization & security | **Error guessing** (null, unknown store, blank store) + **Divergent pair** (allowed store still answers) | A fix that refuses everyone also passes |
| Push notifications | State Transition (message → read → restart) | History persistence is the change |

---

## 5. Regression Suite Mapping

### 5.1 Suites Activated by This Sprint

#### 5.1.1 Frontend Suites (`regression/suites/Frontend/`)

> 36 suites. Layer classified by the CSV directory in `config/test-suites.json`. The regression is "only theme", so the waves are built over this table. Suites 121 and 122 (vc-frontend-next, own stand) are out of scope and not listed. Suite 111 flips env-wide MFA settings: it runs alone (WX), never beside another wave. VCST-7287 and VCST-7288 (card "Customize" / "Show on a separate page" link removal) were reverted by vc-frontend#2781: no net change, no suite triggered by them. The orders table was replaced by the new Orders area (vc-frontend#2784): rows of 014/014b/120 written against the old table need a repair pass (`/qa-test-lifecycle`), see 5.2.

| Suite | Name | Module | Sprint trigger | Pri |
|-------|------|--------|----------------|-----|
| 001 | Catalog Navigation | Catalog | VCST-6246, VCST-6299, VCST-6952, VCST-6531 | P1 |
| 002 | Product Detail | Catalog | VCST-6246, VCST-7308, VCST-6824 | P1 |
| 003 | Catalog Filters | Catalog | VCST-6246 (filters toolbar, price filter heading, columns by width) | P1 |
| 004 | Search Core | Search | VCST-6246, VCST-6299, VCST-6952 | P1 |
| 006 | B2B Organization | B2B | VCST-6244 (mobile menu), VCST-7362 (All/My orders in the account menu), VCST-6531 | P1 |
| 007 | B2B Lists & Shared | B2B | VCST-6246 (maker line in wishlist rows), VCST-6952 | P1 |
| 009 | B2B Variations & Configs | B2B | VCST-7308, VCST-7290 | P1 |
| 011 | Checkout Flow | Checkout | VCST-6824, VCST-7113, VCST-7322 (reorder into cart) | P1 |
| 013 | Checkout B2B | Checkout | VCST-6824, VCST-7113 | P1 |
| 014 | Orders Frontend — History, Detail, Status & Reorder | Orders | VCST-7322, VCST-7323, VCST-7362, VCST-7320, VCST-6952 | P1 |
| 014b | Orders Frontend — Returns, Documents & Date Filtering | Orders | VCST-7322, VCST-7362 (date filter lived in the replaced toolbar) | P1 |
| 028 | Cart Core | Cart | VCST-6824, VCST-6958, VCST-6246, VCST-7290 | P1 |
| 029 | Cart Validation & Persistence | Cart | VCST-6824, VCST-7308 | P1 |
| 031 | Auth Login & Register | Auth | VCST-6298, VCST-6243 | P1 |
| 032 | Auth Session & RBAC | Auth | VCST-7365, VCST-7374 | P1 |
| 033 | Auth Company & Account Menu | Auth | VCST-6244, VCST-7362 | P1 |
| 042 | Smoke Tests | Smoke | every deploy; VCST-7415, VCST-6300, VCST-6244, VCST-6298 | P0 |
| 044 | Security Tests | Security | VCST-7113, VCST-7351, VCST-7353 | P0 |
| 045 | Accessibility Tests | Accessibility | VCST-6531, VCST-7325, VCST-6952, VCST-7290, VCST-7308 | P2 |
| 046 | Localization Tests | Localization | VCST-6243, VCST-6298, VCST-6985 | P2 |
| 048 | Browser Compatibility | Browser | every storefront page re-skinned (VCST-6246, 6243, 6244, 6298, 6300) | P1 |
| 048c | Layout Stability (runner-native) | Layout | VCST-6246, VCST-6244, VCST-6300, VCST-7389, VCST-7390, VCST-6952 | P1 |
| 070 | Whitelabeling Storefront | Whitelabeling | VCST-6766, VCST-7389, VCST-7390, VCST-6531, VCST-6244 | P1 |
| 071 | Whitelabeling Branding | Whitelabeling | VCST-6766, VCST-7389, VCST-7390 | P1 |
| 072 | Configurable Products UI — Sections, Cart & Checkout | Configurable | VCST-7308, VCST-7290 | P1 |
| 072b | Configurable Products E2E | Configurable | VCST-7308 | P1 |
| 072c | Configurable Products Cross-Cutting | Configurable | VCST-7308 (optionsPrice), VCST-6824 | P1 |
| 072d | Configurable Products File & Text Sections | Configurable | VCST-7308 | P1 |
| 072e | Configurable Products UI — Conditional Sections & Field Behaviour | Configurable | VCST-7308 | P1 |
| 072f | Configurable Products UI — Promotions | Configurable | VCST-7308, VCST-6824 | P1 |
| 077 | Coupons & Promotions Storefront | Marketing | VCST-6824 (discounts unrounded), VCST-7344 | P1 |
| 082 | Auth Impersonation / Login on Behalf | Auth | VCST-7175 | P1 |
| 111 | Auth MFA Sign-In (storefront) | Auth | VCST-7225, VCST-7167, VCST-7168, VCST-6985 (exclusive: env-wide MFA settings) | P1 |
| 114 | Auth Passkey Sign-In (storefront) | Auth | VCST-7175, VCST-7410 | P1 |
| 114a | Auth Passkey on an MFA store (storefront) | Auth | VCST-7175, VCST-7225 | P1 |
| 120 | Orders - Account dashboard (storefront, live data) | Orders | VCST-7362 ("All orders" link of ORD-DASH-008 now opens the new Orders area), VCST-7322 | P1 |

#### 5.1.2 Backend Suites (`regression/suites/Backend/`)

> 33 suites. Listed, not waved ("only theme" regression); they run only if the owner adds `--with-backend`. Where a row already holds Draft cases for a ticket (110, 110a, 057, 049) it gets a regression run, not a new gap.

| Suite | Name | Module | Sprint trigger | Pri |
|-------|------|--------|----------------|-----|
| 017 | Orders Admin Management | Orders | VCST-7114 (invoice PDF renderer), VCST-6824 | P1 |
| 020b | Platform Admin Shell — Classic theme | Platform | VCST-7277, VCST-7279, VCST-7310 | P1 |
| 020d | Platform Scoped User Administration | Platform | VCST-7272 | P1 |
| 023 | Marketing Promotions | Marketing | VCST-7344 | P1 |
| 026 | Customer Contacts | Customer | VCST-7333 (contact clone copies security accounts) | P1 |
| 027 | Customer Orgs & Invites | Customer | VCST-7307, VCST-7333, VCST-7347 | P1 |
| 035 | Store Rounding & Email | Store | VCST-6824 | P1 |
| 049 | Platform API | API | VCST-7307, VCST-7333, VCST-7253, VCST-7365, VCST-7374, VCST-7277 | P0 |
| 050a | GraphQL xCatalog | GraphQL | VCST-6824, VCST-7351 | P1 |
| 050b1 | GraphQL xCart — Basic CRUD & Quantity | GraphQL | VCST-6824, VCST-7351, VCST-6185 | P1 |
| 050b3 | GraphQL xCart — Shipment, Payment, Merge, Remove | GraphQL | VCST-7113, VCST-6185 | P1 |
| 050b4 | GraphQL xCart — Cross-Domain & Schema Coverage | GraphQL | VCST-7308, VCST-7322 | P1 |
| 050c | GraphQL xOrder | GraphQL | VCST-7320, VCST-7321, VCST-6824 | P1 |
| 050d | GraphQL xProfile | GraphQL | VCST-7351, VCST-7358, VCST-7333 | P1 |
| 050g | GraphQL Cross-Cutting | GraphQL | VCST-7334 | P1 |
| 050i | GraphQL Configurable Products | GraphQL | VCST-7308, VCST-7353 | P1 |
| 050l | GraphQL xAPI — Push Messages | GraphQL | VCST-7036 | P2 |
| 054 | Pricing Logic | Pricing | VCST-6824 | P1 |
| 057 | Notifications Templates | Notifications | VCST-7307 (e-mail attachment reading), VCST-7333 | P1 |
| 060c | Page Builder — Asset Library | Assets | VCST-6382 | P1 |
| 062 | Assets | Assets | VCST-7386 | P1 |
| 062a | Assets — Azure Blob folders | Assets | VCST-7340 | P1 |
| 064 | CSV Import Export | Import/Export | VCST-7307, VCST-7333 (export hardening), VCST-6666 | P1 |
| 068 | Push Messages | Push | VCST-7036 | P2 |
| 078 | Backend Smoke — Platform, API & GraphQL | Smoke | every deploy; VCST-7277, VCST-7351 | P0 |
| 078b | Backend Smoke — Catalog, Search & Pricing Admin | Smoke | VCST-6824 | P0 |
| 078c | Backend Smoke — Orders, Customers & Marketing Admin | Smoke | VCST-7344, VCST-7114 | P0 |
| 078d | Backend Smoke — Content & Admin Workflows | Smoke | VCST-7310, VCST-5591 | P0 |
| 095 | Background Jobs — Hangfire Migration | Background jobs | VCST-6934 | P1 |
| 110 | MFA Sign-In API and Backoffice | API | VCST-7167, VCST-7168, VCST-7225 | P1 |
| 110a | MFA modes: REST, xAPI and Backoffice | API | VCST-7225 | P1 |
| 115 | Passkey Sign-In API and Backoffice | API | VCST-7410, VCST-7175 | P1 |
| 119 | Azure Monitor OpenTelemetry telemetry | Telemetry | VCST-7334 | P2 |

### 5.2 Coverage Gaps — New Test Cases Needed

> 45 gaps from the checklist diff (Critical and High domains) and the ticket acceptance criteria. Existing coverage was checked by ticket stamp and by keyword on case titles in the suite CSVs (not item by item against every checklist), so "no row" means that search found none. `none` = no suite holds it today. **Already covered, no gap:** VCST-7225 (default MFA mode: stamped in 110, 110a, 111, 057); VCST-7287 and VCST-7288 (reverted by vc-frontend#2781: no net change). **Tickets without a stand case:** VCST-7189, 7145, 6955, 6837, 6317, 6193, 5702 (internal / certification / agentic-QA tasks), VCST-7396, 7421 (dependency bumps, covered by the smoke run), VCST-7137 and VCST-7138 (Marketplace vendor portal, separate product), VCST-6576 (docs only).

| Gap | Ticket | Gap description | Target suite(s) | Owner |
|-----|--------|-----------------|-----------------|-------|
| GAP-01 | VCST-7322 | Quick reorder list replaces the account orders table: each order row shows its products, the row expands, a product quick view opens on hover, search by product works. 014/014b/120 rows are written against the old table (ORD-020, ORD-021, ORD-023 column sort, ORD-019 multi-status filter, ORD-026..028 mobile table): repair them first, then add the new rows. No BL-ORD invariant covers reorder (candidate for `/qa-review-oracles`) | 014 (repair), proposed new Frontend/orders suite | qa-frontend-expert |
| GAP-02 | VCST-7322 | "Reorder" popup from the list (vc-frontend#2785): quantities equal the order's, current prices not the old ones, a discontinued or out-of-stock line is reported and the rest is added, merge into a non-empty cart adds quantity to the same line instead of a duplicate (BL-CART-007), a pack-size line follows BL-CART-006. 014 ORD-001..003, 007, 008, 034..036 hold the same rules for the old control: question to verify whether they still reach the new one | 014, 028, 011 | qa-frontend-expert |
| GAP-03 | VCST-7323, VCST-7321 | "Order by item" view and `purchasedProducts` query: one row per bought product aggregated across orders, history per product, quick filters, multi-select Reorder. Divergent pair: buyer with two orders of one product vs buyer with none; org switch changes the list (BL-CROSS-008). Cancelled orders and orders of another store: counted or not is a question to ask the ticket | proposed new Frontend/orders suite, 050c | qa-frontend-expert |
| GAP-04 | VCST-7320 | Order search by product name and SKU returns the order plus its matching lines, and the list returns line items. A keyword that matches no line returns none; the existing "OR clause shows empty state" row ORD-104 and order-number search ORD-015 still hold. 014 holds order-number search only | 050c, 014 | qa-backend-expert |
| GAP-05 | VCST-7362 | Status chips (facets) in the Orders and Items views, "All orders / My orders" in the account menu, Orders/Items tabs in the toolbar: chip counts follow the filter, switching tab keeps the filter, "My orders" shows only the signed-in user's orders in a B2B organization. 120 ORD-DASH-008 ("All orders opens") and 006 hold the old link target | 014, 033, 006, 120 | qa-frontend-expert |
| GAP-06 | VCST-7324 | Mercury theme styling of Quick reorder and Order by item: light and dark, 1280 / 768 / 390 px, no overflow, touch targets (BL-UI-004, BL-UI-006, BL-UI-001). 048c, 045 hold no row for either view | 048c, 045 | qa-frontend-expert |
| GAP-07 | VCST-7322 | `productsPricesSum` prices products and quantities without a cart (x-cart#164): the sum equals the cart price of the same products and quantities (tier price, discount, rounding — BL-PRICE-003, BL-PRICE-008), an unknown product or quantity 0 is refused. Divergent pair: anonymous vs signed-in organization price (BL-PRICE-007). No row names the query | 050b4, 054 | qa-backend-expert |
| GAP-08 | VCST-7308 | New configurator on PDP: long option lists with filters, changeable quantity, desktop and mobile; a section filter narrows the list and the selection survives the filter. BL-CAT-006 (all sections filled) and BL-CART-014 apply. 009 and 072 hold the old picker; 072e conditional sections need a re-check against the new layout | 072, 072e, 009, 072b | qa-frontend-expert |
| GAP-09 | VCST-7308 | `optionsPrice` on the configured line item (x-cart#162): line price = base + selected options, changes with the selection and the quantity (BL-CART-010), shown in cart and checkout. No row in 050i, 050b4 or 072c names the field; question: is it deployed on vcst (released is not deployed)? | 050i, 050b4, 072c | qa-backend-expert |
| GAP-10 | VCST-7290 | Focus zone: the checklist link next to "Add to cart" / "Place order" scrolls to and highlights the section or field it names (configurable product, cart); highlight is removed after use, does not trap keyboard focus, respects reduced motion. Exact behaviour not documented: ask the ticket, do not assume | 072, 028, 045 | qa-frontend-expert |
| GAP-11 | VCST-6824 | Line totals round once from the exact unit price (cart#203, order#514, backports to 3.1039): unit price with 3+ decimals × quantity, rounded once; cart total = order total for the same lines. Boundaries: 0.005 and 0.0049 steps, quantity 1 and 7, store rounding mode (035 STORE-058/059). BL-PRICE-003, BL-PRICE-008 apply; 054 and 035 hold rounding of the unit price only (verify) | 054, 050b1, 050c, 050b3, 035, 014 | qa-backend-expert |
| GAP-12 | VCST-6824 | x-catalog: `actualWithTax` is no longer 1 cent off for a list price with more than 2 decimals (catalog discounts kept unrounded so actual price equals sale price, x-catalog#118); the per-language currency copy keeps its decimal digits (x-api#98). Divergent pair: list price with 2 decimals (unchanged) vs 3 decimals. Storefront shows the same figure on card, PDP and cart | 050a, 054, 002, 001 | qa-backend-expert |
| GAP-13 | VCST-6824 | Tier prices copied exactly into cart line items (x-cart#157): quantity at the tier boundary (below, at, above) gives the exact tier price in the cart and the order, no cent drift after reload. BL-PRICE-004 applies | 050b1, 054, 028 | qa-backend-expert |
| GAP-14 | VCST-7113 | A payment price supplied by the client cannot give a zero or negative order total: checkout with a tampered price (0, negative, below the order total) is refused or ignored, the order total stays the cart total. Divergent pair: untampered payment still completes | 050b3, 044, 011 | qa-backend-expert |
| GAP-15 | VCST-7167, VCST-7168 | MFA code lifetime: a code used after its lifetime is refused with `code_expired`; the wait after the wrong-code limit; a fresh code after expiry works. BL-AUTH-003 and ECL-4.2 apply. 110 MFA-006..013 hold the wrong-code cap only; 111 holds no row for expiry (OTP expiry in 105 is another module) | 110, 111 | qa-backend-expert |
| GAP-16 | VCST-7175 | "Login on behalf" with "Sign in with Passkey" for an operator with a store-scoped permission ends on the storefront, not `/403`. Divergent pair: store-scoped vs global operator (BL-AUTH-005). 082 IMP-036..038 hold the permission without passkey; 114 holds no impersonation row | 082, 114 | qa-frontend-expert |
| GAP-17 | VCST-7410 | An account whose passkey has no name: sign-in methods can be viewed and changed (no 500), storefront and back office both. Already seen failing on vcptcore (SBTM-VCST-7360, X2): re-assert after the fix lands. Divergent pair: named vs unnamed passkey | 115, 114 | qa-backend-expert |
| GAP-18 | VCST-7365, VCST-7374 | Sessions are revoked when a lock replaces an expired lockout end date, and terminated explicitly when a user is locked on purpose: the old access and refresh tokens fail, the user lands on Sign In (BL-AUTH-001, ECL-1.2). Divergent pair: lock vs unlock keeps the session. 032 holds session death by expiry only | 032, 049, 101 | qa-backend-expert |
| GAP-19 | VCST-6985 | Storefront MFA widget: the "Confirm your email" advice shows only when it applies, and the missing switch is explained when lockout is disabled. Text in every storefront language (046). 111 holds no row | 111, 046 | qa-frontend-expert |
| GAP-20 | VCST-7351 | xAPI with a null command or an unknown or blank store returns a validation error, never a server error or widened results (profile, x-catalog, x-api, x-cart); BL-GQL-004 applies. Each operation as a divergent pair: valid store vs unknown store. 050a, 050b1 and 050d hold no row | 050d, 050a, 050b1, 044 | qa-backend-expert |
| GAP-21 | VCST-7353, VCST-7358 | Store-access checks in `productConfiguration`, `createConfiguredLineItem` and the recommendations query; `checkDuplicateAddress` is authorized before answering. Divergent pair: user with vs without access to the store. Recommendations (x-recommend) have no suite | 050i, 050d, none (recommendations) | qa-backend-expert |
| GAP-22 | VCST-7307, VCST-7333, VCST-7253, VCST-7347 | Module hardening iteration (export, webhooks, notification attachments, customer roles and membership, profile address count limits, contact clone, avatax URL, content folders, sql-queries, settings and sandboxed static files, order create like update): the findings sit in the ticket comments, not the PR titles. Read each comment, then write one denial or validation case per finding with a divergent pair. Count firm only after that | 049, 064, 026, 027, 057, 062, 050d | test-management-specialist |
| GAP-23 | VCST-7114 | Invoice PDF renderer: order fields render escaped, the renderer has no network access by default (order#516), a normal invoice still downloads. Divergent pair: payload with markup vs normal order. PDF generation moved to a separate module: question whether it is deployed on vcst | 017, 049 | qa-backend-expert |
| GAP-24 | VCST-7334 | xAPI telemetry names the request from the executed operation, not the client-supplied `operationName`; introspection skip cannot be forced by a client name. Divergent pair: honest vs spoofed operationName. Needs read access to telemetry: question whether the stand exposes it | 050g, 119 | qa-backend-expert |
| GAP-25 | VCST-7335 | Marketplace vendor API: seller sees and changes only own orders, offers, conversations, quotes; vendor roles limited; controllers require authentication. Question: is the marketplace module installed on vcst? | **none** (no marketplace suite) | test-management-specialist |
| GAP-26 | VCST-7344 | Promotion cannot be saved with an expiration date earlier than the start date, in the Admin UI and through the API. 023 MKT-025 "start/expiration date validation" exists: re-run it first, add a row only if it does not assert the block on save. Divergent pair: valid range saves | 023 | qa-backend-expert |
| GAP-27 | VCST-7340, VCST-7386 | Azure Blob: subfolder creation works when CdnUrl/PublicUrl is set (no 500 InvalidResourceName); an upload is answered with the URL it was written to. Needs a stand with CdnUrl set and the Azure Blob provider: ask first | 062a, 062 | qa-backend-expert |
| GAP-28 | VCST-7277, VCST-7279 | With the admin UI turned off the platform root and the admin module page answer 200 with a short page. Setting is env-wide: run exclusive, restore in Cleanup. Divergent pair: UI on vs off | 049, 020b | qa-backend-expert |
| GAP-29 | VCST-6934 | Background jobs: a manual job starts from the Admin UI and shows its attempts and outcome on every engine. 095 holds on-demand triggers by endpoint (BGJ-026, 028, 034), none from the UI with progress | 095 | qa-backend-expert |
| GAP-30 | VCST-7036 | Push notification history is kept in Redis on scaled-out platforms: two platform instances show the same history. Needs a scaled-out stand with Redis; on vcst only the single-instance read is assertable | 068, 050l | qa-backend-expert |
| GAP-31 | VCST-7272 | Role management UI: an empty scope list does not read as "all"; support sees whether an account is an administrator. 020d holds scoped role administration | 020d, 020 | qa-backend-expert |
| GAP-32 | VCST-6666 | Catalog translation tool: Excel export of product translations with category selection, import round-trips unchanged. No row names it | 064, proposed Backend/catalog translations | test-management-specialist |
| GAP-33 | VCST-6246 (PRs #2786, #2798..#2802, #2812) | Product card and catalog grid, soft look: maker line, badges, low-stock chip text, carousel dots, stepper, columns by listing width, category picture and filters toolbar by breakpoint, price filter heading with the currency. Content boundary and touch targets (BL-UI-004, BL-UI-006); selectors changed, re-sync. Row skeletons in wishlist and back-in-stock rows | 001, 002, 003, 004, 007, 048c | qa-frontend-expert |
| GAP-34 | VCST-6299 | Segmented sort rail replaces the sort dropdown: choose each option, the URL and the list follow, a hidden or custom admin sort option still appears (CAT-064..067, written for the dropdown: repair), keyboard and mobile | 001, 004, 005 | qa-frontend-expert |
| GAP-35 | VCST-6244 | Mobile header and menu, soft look (#2792, #2793): menu opens, every link reachable in the configured order, account and organization entries present; 390 px, no overflow | 033, 006, 070, 048c | qa-frontend-expert |
| GAP-36 | VCST-6243, VCST-6298 | Sign-in and sign-up pages and soft field captions (#2788): caption position, error text, focus ring, all storefront languages (long German/Spanish captions) | 031, 046, 048c | qa-frontend-expert |
| GAP-37 | VCST-6300, VCST-7415, VCST-6766 | Demo home replaces the built-in home (#2816) and home / landing blocks move to BEM (#2794); store logo is picked by the colour of the surface in both designs and themes. Smoke "home loads" rows and whitelabel logo rows need a re-sync. Question: does the demo home need content the stand lacks? | 042, 070, 071 | qa-frontend-expert |
| GAP-38 | VCST-6531, VCST-7325 | Dark theme aligned to the design system: elevated surfaces, dark labels on solid fills, lifting hovers, popover colours and status text. Text contrast on every touched component (BL-A11Y-003). Divergent pair: light vs dark | 045, 048c, 070 | qa-frontend-expert |
| GAP-39 | VCST-6952, VCST-7306 | Empty-state system (VcEmptyView sizes, reasons, drawn icons): each reason variant on orders, lists, wishlist, search no-results, compare. 014 ORD-024/025 and 120 hold empty states for the old markup: repair, then add the reasons | 014, 007, 004, 048c, 045 | qa-frontend-expert |
| GAP-40 | VCST-7389, VCST-7390, VCST-7388 | ui-kit styles moved into the app (#2805, #2809, kit#3, #4): no visual regression on any page, an app can replace the kit's dark and print stylesheets, print view of an order. Structural: data-test-id and class names may have moved, run `selectors:sync` check | 048c, 070, 071, 042 | qa-frontend-expert |
| GAP-41 | VCST-6958 | Cart: a selected line is marked by a left edge, not a tinted background, its buttons unchanged; selected + hovered + disabled line, light and dark | 028, 048c | qa-frontend-expert |
| GAP-42 | VCST-6382 | Asset Library: "Next" and "Last" page buttons are disabled when there are no results (and on the last page) | 060c | qa-backend-expert |
| GAP-43 | VCST-7310, VCST-5591 | Admin shell "My notifications" screen and "View all" from the bell and the dashboard; restyled statistics widgets on Dashboard and Customer page (no layout break at 1920 and 1280) | 020b, 078d | qa-backend-expert |
| GAP-44 | VCST-6185 | `mergeCart` authorizes the second cart (x-cart#161, BL-CART-016): merging a cart owned by another user is refused, own anonymous cart merges. Divergent pair. Question: is the 3.1039 backport the build on vcst? | 050b3, 030 | qa-backend-expert |
| GAP-45 | VCST-7322, VCST-6824 | Cross-check of reorder against pricing: a reordered line shows the same price in cart and checkout as a freshly added one (6824 rounding meets 7322 reorder). Chain across 014, 028, 011, 050c, 054 | 014, 028, 011, 050c, 054 | qa-frontend-expert |

### 5.3 Exploratory Charters (discovery — what the suites cannot assert)

> 4 charters × 30 min. Lane: any free browser slot (chrome or edge), at most 3 at once, isolated from the regression pool. Run with `/qa-exploratory sprint`. Ranked C1 first, then signal count, then §3 score. **EXP-04 flips MFA and lockout state: run it only when no wave is active (and not beside WX) and restore every setting.** D3 check: the only SBTM session of the last 24 h is `reports/tickets/Sprint26-22/VCST-7360/vcptcore/exploratory/SBTM-VCST-7360-signin-methods-2026-12-22.md` (platform per-account sign-in methods, back office); EXP-04 stays on the storefront seams and extends that report for sign-in methods instead of repeating it.

| ID | Domain | Signals | Mission (discover X that suites Y don't cover) | Candidate scenarios | Technique | Lane | Owner |
|----|--------|---------|-----------------------------------------------|---------------------|-----------|------|-------|
| EXP-01 | Orders — quick reorder, order by item, status chips | C1, C2, C3 | Discover what breaks where the new Orders area meets the cart and the organization context: no suite holds the new views (GAP-01, 03, 05), 014/120 still describe the old table, and one reorder spans vc-frontend, x-order, order and x-cart | 1. Reorder from Quick reorder, then from Order by item, into a cart that already holds the same product at another quantity. 2. Switch organization or All/My orders with a chip filter and a search term applied, then change tab. 3. Reorder an order holding a line that is now out of stock, price-changed or pack-size-bound, then open checkout | Feature-pair matrix · Soap Opera | playwright-chrome | qa-frontend-expert |
| EXP-02 | Storefront shell — Bridge soft look | C2 | Discover visual and interaction faults where about twenty re-skin PRs meet across widths, themes and pages: 048c, 045, 070 and 071 each see one slice and none sees the whole shell; ui-kit styles moved into the app this sprint | 1. Product card, sort rail and filters toolbar at 1920, 1280, 768 and 390 px in light and dark. 2. Mobile header and menu opened over a page with an empty state, then sign-in and sign-up with long captions in German or Spanish. 3. Logo on each surface, demo home and a printed order page after the kit split | Classification tree (page × width × theme) · Galumphing | playwright-edge | qa-testing-expert |
| EXP-03 | Configurable products — configurator, focus zone, optionsPrice | C2, C3 | Discover what breaks where the new configurator, the focus-zone highlight, the optionsPrice line and the cart edit meet: 072*, 009, 050i and 028 each hold one link, and VCST-7287/7288 were shipped then reverted in the same sprint | 1. Long option list with a filter and a changed quantity, then edit the line from the cart and from checkout. 2. Click the checklist link next to "Add to cart" / "Place order" with a section missing, then fill it by keyboard. 3. Configured line with a promotion and a tier price (rounding meets optionsPrice) in cart, checkout and the order | Scenario tour · Feature-pair matrix | playwright-chrome | qa-frontend-expert |
| EXP-04 | Authentication, MFA & passkeys (storefront seams) | C2, C3 | Discover seams between the default MFA mode, the code lifetime and wrong-code wait, passkey sign-in and login on behalf, and session revoke on lock: 031, 032, 110, 111 and 114 each hold one link. Sign-in methods in the back office are already charted (VCST-7360 report): extend, do not repeat | 1. New user in a store with default MFA on: code at first sign-in, let the code expire, request a new one, hit the wrong-code limit and wait. 2. Operator with a store-scoped role uses Sign in with Passkey for login on behalf, then the target user is locked. 3. Locked user with a live session on a second browser, lock lifted, then re-sign-in | State transition · Soap Opera | playwright-edge | qa-testing-expert |

**Not chartered (and why):** Pricing & rounding (VCST-6824, 7113) — D1 exact oracle: one rounding rule and one refused payment price are assertable, so they go to GAP-11..14 and section 6 however high the score; the reorder-against-price seam is in EXP-01 and EXP-03. Storefront authorization via xAPI & security hardening (VCST-7351, 7353, 7358, 7333, 7307, 7253) — D1: each finding is a denial or a validation error, so they go to GAP-20..22; its C4 signal (I=5, L=3) does not override D1. Push notifications (Redis history) — no signal: I=4, L=3, one exact oracle, GAP-30. Back office (marketing, assets, background jobs, roles, translations) — Medium risk, no signal; GAP-26..32. Marketplace vendor (VCST-7335, 7137, 7138) — D2: separate product, no suite in this repo (GAP-25 asks whether the module is on vcst). vc-frontend-next suites 121/122 — D2: own stand.

## 6. New Test Cases Needed (Per Ticket)

> 33 rows, **129-175** new cases estimated (the rows sum to 152). Counts and targets only: the cases are written per ticket with `/qa-test-cases-generator` or `/qa-test`. Every denial or validation row is a divergent pair: the forbidden actor or bad input is refused and the allowed one still succeeds. "Proposed" suites get their id from suite-sync, not from this plan. Repair of stale rows (014 / 014b / 120 table rows, 001 sort dropdown rows CAT-064..067, 042/070/071 home and logo rows) is a `/qa-test-lifecycle` job and is not counted here. Not counted, no stand case: VCST-7287 and VCST-7288 (reverted, no net change), VCST-7225 (already covered), the tickets listed under 5.2 as having no stand case. Candidate invariants with no BL-* today, to route to `/qa-review-oracles` (not written here): reorder into a cart, purchased-products aggregation, options price on a configured line, a null or unknown store never reaching authorization.

| Ticket | Layers | Case type | Suggested count | Target suite | Technique |
|--------|--------|-----------|-----------------|--------------|-----------|
| VCST-7322 | Storefront UI + xAPI | Positive + state transition (journey) | 7 | proposed Frontend/orders, 014, 028 | State transition (row collapsed → expanded → Reorder popup → cart) + decision table (line status × cart state); one `[JOURNEY]` case first |
| VCST-7323, VCST-7321 | Storefront UI + xAPI | Positive + boundary | 6 | proposed Frontend/orders, 050c | EP (0, 1, many orders of one product) + divergent pair (org A vs org B) |
| VCST-7320 | xAPI + Storefront UI | Positive + negative | 4 | 050c, 014 | EP (name, SKU, partial, no match) + error guessing (OR clause, wildcard, long keyword) |
| VCST-7362 | Storefront UI | Positive | 5 | 014, 033, 006, 120 | Pairwise (view × chip × All/My × organization) |
| VCST-7324 | Storefront UI | Visual / layout | 3 | 048c, 045 | Classification tree (view × width × theme) + BVA (width edges) |
| VCST-7322 (productsPricesSum) | xAPI | Positive + negative | 4 | 050b4, 054 | Divergent pair (cart price vs query price) + BVA (quantity 0, 1, tier boundary) |
| VCST-7308 | Storefront UI | Positive + boundary | 6 | 072, 072e, 009, 072b | BVA (option count, quantity) + EP (desktop, mobile; filtered, unfiltered) |
| VCST-7308 (optionsPrice) | xAPI + Storefront UI | Positive + cross-layer | 4 | 050i, 050b4, 072c | Decision table (selection × quantity) + cross-layer (xAPI line price = cart UI) |
| VCST-7290 | Storefront UI | Positive + accessibility | 3 | 072, 028, 045 | Error guessing (missing section, keyboard, reduced motion) |
| VCST-6824 (line totals) | xAPI + REST + Storefront UI | Boundary / regression | 8 | 054, 050b1, 050c, 050b3, 035, 014 | BVA (rounding step) + decision table (store rounding mode × quantity) + cross-layer (cart = order) |
| VCST-6824 (catalog + tier) | xAPI + Storefront UI | Boundary / regression | 6 | 050a, 054, 050b1, 028, 002 | Divergent pair (2 vs 3+ decimals) + BVA (tier boundary) |
| VCST-7113 | REST + xAPI | Negative / security | 4 | 050b3, 044, 011 | Divergent pair (tampered vs honest price) + EP (0, negative, below total) |
| VCST-7167, VCST-7168 | REST + Storefront UI | State transition + negative | 5 | 110, 111 | State transition (code issued → expired → reissued) + BVA (lifetime edge) |
| VCST-7175 | Storefront UI | Positive + negative (RBAC) | 3 | 082, 114 | Divergent pair (store-scoped vs global operator) |
| VCST-7410 | REST + Storefront UI | Regression | 3 | 115, 114 | Divergent pair (named vs unnamed passkey) |
| VCST-7365, VCST-7374 | REST + Storefront UI | State transition | 4 | 032, 049, 101 | State transition (session alive → locked → unlocked) × lock reason |
| VCST-6985 | Storefront UI | Positive | 2 | 111, 046 | EP (lockout enabled, disabled) + locale |
| VCST-7351 | xAPI | Negative / robustness | 6 | 050d, 050a, 050b1, 044 | Error guessing (null command, unknown, blank store) + divergent pair (valid store) |
| VCST-7353, VCST-7358 | xAPI | Negative / security | 4 | 050i, 050d, none (recommendations) | Divergent pair (access vs no access to the store) |
| VCST-7307, VCST-7333, VCST-7253, VCST-7347 | REST + xAPI | Negative / security | 10 | 049, 064, 026, 027, 057, 062, 050d | Error guessing; count is firm only after each ticket comment is read |
| VCST-7114 | REST + Admin UI | Negative / security | 3 | 017, 049 | Divergent pair (markup payload vs normal order) |
| VCST-7334 | xAPI | Negative | 2 | 050g, 119 | Divergent pair (honest vs spoofed operationName) |
| VCST-7335 | REST | Negative / security | 5 | none (proposed marketplace suite), if installed | Divergent pair (seller vs other seller) × resource |
| VCST-7344 | Admin UI + REST | Negative + boundary | 2 | 023 | BVA (end before, equal to, after start) |
| VCST-7340, VCST-7386 | REST + Admin UI | Regression | 2 | 062a, 062 | EP (CdnUrl set vs unset) |
| VCST-7277, VCST-7279 | Admin UI + REST | Config (UI on vs off) | 2 | 049, 020b | Divergent pair (UI on vs off) — exclusive |
| VCST-6934 | Admin UI | Positive | 3 | 095 | EP (engine) + state transition (started → running → finished or failed) |
| VCST-7036 | REST + xAPI | Positive (env-bound) | 2 | 068, 050l | EP (single vs scaled-out instance) |
| VCST-7272 | Admin UI | Positive + negative | 3 | 020d, 020 | EP (empty scope, one scope, all) |
| VCST-6666 | REST + Admin UI | Positive + round-trip | 3 | 064, proposed catalog translations | EP (category selection) + round-trip (export → import → unchanged) |
| VCST-6246, VCST-6299, VCST-6244, VCST-6243, VCST-6298, VCST-6300, VCST-7415, VCST-6766 (Bridge) | Storefront UI | Visual / layout | 14 | 001, 002, 003, 004, 007, 031, 033, 042, 046, 048c, 070, 071 | Classification tree (page × width × theme) + pairwise (component × state × theme); one `[JOURNEY]` case: browse → card → cart on mobile |
| VCST-6531, VCST-7325, VCST-6952, VCST-7306, VCST-6958, VCST-7389, VCST-7390 | Storefront UI | Visual / contrast / structural | 9 | 045, 048c, 070, 071, 028, 014, 007 | Pairwise (component × tone × light or dark) + error guessing (print stylesheet, empty reasons) |
| VCST-6382, VCST-7310, VCST-5591, VCST-6185 | Admin UI + xAPI | Regression + negative | 5 | 060c, 020b, 078d, 050b3 | Divergent pair (merge own vs foreign cart) + EP (no results, last page) |


---

## 7. Entry and Exit Criteria

### 7.1 Entry Criteria

1. **The build is still the pinned one.** `/preflight` shows no drift and the stand answers Platform 3.1120.0 / theme `2.66.0-alpha.2764`, as `release.json` `env` records (pending vc-deploy-dev#7370). A later deploy is recorded and re-pinned with `--update`.
2. **The restored data is whole.** Product and Category indexes rebuilt (met 2026-12-23: 5,307 / 646); `npm run models:check -- --plan <profile>` green for every profile in §8; what the restore point lost is re-seeded **before W0**, never during a wave.
3. **W0 green** on that build: `042` passes. A red W0 stops every wave.
4. **Selectors re-synced** (`npm run selectors:sync`) before W0: #2805 / #2809 moved the kit styles into the app and renamed classes.
5. **Stale order rows repaired or marked** before WS claims: 014 / 014b / 120 rows written against the removed orders table (§5.2 GAP-01, 05, 39) go through `/qa-test-lifecycle`, or are recorded as stale in WS's ledger, never filed as bugs.
6. **MFA settings at their defaults** for W0–W6. Only WX changes them, and it restores each in Cleanup.
7. **Persona clones seeded once, before W0**: `npm run seed:wave-personas -- --fixtures` (sets S1–S6). WS needs its buyer to have several orders with repeated products (Order by item counts products across orders).

### 7.2 Exit Criteria

1. Every wave is `TRIAGED` or `DONE`, with `untriaged = 0`.
2. **Each of the eight AI Factory stories has its own `/qa-test` verdict** (WS): every acceptance criterion PASS, FAIL with a bug, or a recorded decision; the 2026-12-22 scope decisions applied (no status chips in Items, no price chart, the cart part of 7290 moved to VCST-7049).
3. No open Critical or High bug against a Critical domain (§3) without a decision recorded in the ledger.
4. The rounding cases (GAP-11…13) assert stored numbers — cart line, cart total, order total — not only the rendered price.

---

## 8. Test Data Requirements

| Need | Source | Wave |
|------|--------|------|
| Per-wave persona clones and their orders | `npm run seed:wave-personas -- --fixtures`; bind with `npm run persona:use -- <set> --release sprint-26-25 --wave <W>` | W0–W4, W6, WS |
| A buyer with many orders that repeat products, one with no orders, orders in several statuses, an organization with "All orders" permission and a member without it | the WS set's clones; extra orders created in the case (FIFTH RULE: the case creates what it reads) | WS |
| A product now out of stock, one whose price changed since the order, one with a pack size | live-discover; a price change made in the case and restored in Cleanup | WS, W2 |
| Configurable products: a section with 10+ options (list mode), an optional section (None tile), a file and a text section, a section that allows a quantity change | existing configurable fixtures (`seed:configurable`); whether a section with "allow quantity change" exists on vcst is a question for the ticket (VCST-7308 backend note) | WS, W4 |
| A list price with 3+ decimals and a tier price boundary | live-discover a product, or set in the case and restore | W2 |
| Users with and without a passkey name; a store-scoped operator | created in the case | W1 |
| MFA store default mode | set in the WX case, restored in Cleanup | WX |

Never assert exact prices, IDs or order numbers: resolve through `@td()` / live-discover (`.claude/rules/test-data.md`).

---

## 9. Schedule and Milestones

| Date | Milestone |
|------|-----------|
| 2026-12-23 | Plan drafted; waves written to `regression/releases/sprint-26-25/`; stand restored and reindexed |
| 2026-12-24 | Fixtures checked and re-seeded; selectors synced; persona clones seeded; W0 smoke gate |
| 2026-12-24 – 2026-12-26 | WS and W1–W6 in parallel, one owner each (WS: eight `/qa-test` runs plus its suites) |
| 2026-12-27 | WX exclusive window (MFA setting + `[EXCLUSIVE]` cases), one owner, alone |
| 2026-12-28 | Sprint close: `--update` for late Done items |
| 2026-12-29 – 2026-12-30 | Triage closed, ledger `DONE`, release PR merged |

---

## 10. Resources — QA Agent Assignments

| Wave | Domain | Agent | Lane |
|------|--------|-------|------|
| W0 | Smoke gate | `test-runner-agent` via `/qa-run` | `playwright-chrome` |
| WS | AI Factory stories — full testing | `/qa-test` per story (its own specialists), then `test-runner-agent` for the suites | `playwright-chrome` |
| W1 | Security, sign-in & passkeys | `qa-frontend-expert` | `playwright-edge` |
| W2 | Cart, checkout & pricing | `qa-frontend-expert` | `playwright-chrome` |
| W3 | Catalog & search | `qa-frontend-expert` | `playwright-firefox` |
| W4 | Configurable products regression | `qa-frontend-expert` | `playwright-edge` |
| W5 | Company & lists | `qa-frontend-expert` | `playwright-firefox` |
| W6 | Shell, UI kit, a11y & i18n | `vc-test:ui-ux-expert` + `qa-testing-expert` | `playwright-firefox` / `playwright-chrome` |
| WX | Exclusive window | `qa-frontend-expert` + `qa-backend-expert` (settings) | `playwright-chrome` |
| §5.3 charters | Exploratory | `qa-frontend-expert`, `qa-testing-expert` | the lane each charter names, isolated from the regression pool |

At most three browser agents at once per machine (`.claude/rules/agents.md`).

---

## 11. JIRA Ticket Coverage Matrix

Every test-relevant Done ticket, the suites that cover it and the gaps §5.2 adds. Back-office tickets point at §5.1.2 suites, which are not waved.

| Key | Type | Domain | Frontend suites (wave) | Backend suites (not waved) | Gaps |
|-----|------|--------|------------------------|----------------------------|------|
| VCST-7322 | Story | Orders | **`/qa-test` (WS)**; 014, 014b, 120 (WS), 028, 011 (W2) | 050b4, 050c, 054 | GAP-01, 02, 07, 45 |
| VCST-7323 · 7321 | Story | Orders | **`/qa-test` (WS)**; 014 (WS) | 050c | GAP-03 |
| VCST-7320 | Story | Orders | **`/qa-test` (WS)**; 014 (WS) | 050c | GAP-04 |
| VCST-7362 | Story | Orders | **`/qa-test` (WS)**; 014, 120 (WS), 033 (W1), 006 (W5) | — | GAP-05 |
| VCST-7324 | Story | Orders | **`/qa-test` (WS)**; 045, 048c (W6) | — | GAP-06 |
| VCST-7308 | Story | Configurable | **`/qa-test` (WS)**; 009, 072 (WS), 072b–072f (W4), 002 (W3), 029 (W2) | 050i, 050b4 | GAP-08, 09 |
| VCST-7290 | Task | Configurable | **`/qa-test` (WS)**; 072 (WS), 028 (W2), 045 (W6) | — | GAP-10 |
| VCST-6824 | Bug | Pricing | 028, 029, 011, 013, 077 (W2), 002, 001 (W3), 072c, 072f (W4) | 035, 050a, 050b1, 050c, 054 | GAP-11, 12, 13 |
| VCST-7113 | Bug | Pricing | 011, 013 (W2), 044 (W1) | 050b3 | GAP-14 |
| VCST-7225 | Story | Auth | 111 (WX), 114a (W1) | 110, 110a, 057 | — (stamped rows exist) |
| VCST-7175 | Bug | Auth | 082, 114, 114a (W1) | 115 | GAP-16 |
| VCST-7410 | Bug | Auth | 114 (W1) | 115 | GAP-17 |
| VCST-6985 | Task | Auth | 111 (WX), 046 (W6) | — | GAP-19 |
| VCST-7351 | Bug | xAPI security | 044 (W1) | 050a, 050b1, 050d, 078 | GAP-20 |
| VCST-7334 | Bug | xAPI security | — | 050g, 119 | GAP-24 |
| VCST-7114 | Bug | Security | — | 017, 049, 078c | GAP-23 |
| VCST-7333 · 7307 | Task | Security | 044 (W1) | 026, 027, 049, 050d, 057, 064 | GAP-22 |
| VCST-7036 | Story | Push | — | 050l, 068 | GAP-30 |
| VCST-6246 · 6299 · 6952 · 7306 | Task | Shell | 001, 003, 004 (W3), 007 (W5), 048c (W6) | — | GAP-33, 34, 39 |
| VCST-6244 | Task | Shell | 033 (W1), 006 (W5), 070, 048c (W6) | — | GAP-35 |
| VCST-6243 · 6298 | Task | Shell | 031 (W1), 046, 048c (W6) | — | GAP-36 |
| VCST-6300 · 7415 · 6766 | Task | Shell | 042 (W0), 070, 071 (W6) | — | GAP-37 |
| VCST-6531 · 7325 | Story / Task | Shell | 045, 048c, 070 (W6) | — | GAP-38 |
| VCST-6958 | Task | Shell | 028 (W2) | — | GAP-41 |
| VCST-7288 · 7287 | Task | Configurable | — (reverted, no net change) | — | — |
| VCST-7344 | Bug | Back office | 077 (W2) | 023, 078c | GAP-26 |
| VCST-7340 | Bug | Back office | — | 062, 062a | GAP-27 |
| VCST-6382 | Bug | Back office | — | 060c | GAP-42 |
| VCST-6934 | Story | Back office | — | 095 | GAP-29 |
| VCST-7272 | Story | Back office | — | 020d | GAP-31 |
| VCST-6666 | Story | Back office | — | 064 | GAP-32 |
| VCST-7253 | Task | Back office | — | 049 | GAP-22 |
| VCST-5591 | Task | Back office | — | 078d | GAP-43 |

---

## 12. Cross-Layer Verification Checklist (P0/P1 E2E)

| Ticket | Storefront | API / xAPI | Back office | Check |
|--------|-----------|------------|-------------|-------|
| VCST-7322 reorder | Quick reorder → Reorder popup → cart | `productsPricesSum`, add-to-cart in one request | order unchanged | Selected lines and quantities land in the cart at current prices; unavailable lines skipped and reported; cart count updates |
| VCST-7323 / 7321 order by item | Items tab, chips, history, multi-select Reorder | purchased products query | — | Counts and last price match the buyer's orders in scope; Reorder adds the last quantity |
| VCST-7320 order search | search by product name / SKU | order search by keyword with line items | — | Every order containing the product, matched line first; other buyers' orders never returned |
| VCST-7362 scope and chips | account menu All / My orders, status chips | order search by status | — | Chips count per status in the current scope; My orders shows only the signed-in member's orders |
| VCST-7308 configurator | PDP configurator → cart → checkout | `productConfiguration`, `createConfiguredLineItem`, `optionsPrice` | configuration sections | Base + options equals the cart line; a changed option quantity reaches the line |
| VCST-6824 rounding | cart, checkout, order details | cart and order totals, `actualWithTax` | order totals | Line total rounded once; cart total = order total; 3+ decimal list price shows no cent drift |
| VCST-7225 / 7167 MFA | sign-up, sign-in with a code | MFA REST / xAPI | MFA store setting | New user gets the store default; expired code refused with a fresh one working |

---

## 13. References

- `vc-frontend` PRs merged in the window: #2606, #2685, #2692, #2775, #2776, #2779, #2780, #2781, #2782, #2783, #2784, #2785, #2786, #2788, #2789, #2792, #2793, #2794, #2795, #2798, #2799, #2800, #2801, #2802, #2805, #2809, #2812, #2816; CI and tooling: #2797, #2804, #2814. `vc-frontend-ui-kit` #3, #4.
- Module and platform PRs: per ticket in §2 (97 read).
- Stand: vc-deploy-dev#7369 (2026-12-23, restored database), Product and Category reindex 2026-12-23.
- Knowledge: `.claude/knowledge/domain/sitemap.md` (not refreshed this sprint), `.claude/knowledge/execution/module-suite-map.md`, `bl:extract` per domain, `.claude/knowledge/oracles/e-commerce-edge-cases-library.md`.
- Manifest: `config/test-suites.json`; sizes from `npm run regression:plan`.
- Waves: `regression/releases/sprint-26-25/` (`PLAN.md`, `release.json`, `PROGRESS.md`); regression ticket VCST-7302.
- Previous plan: `docs/Sprint plans/sprint-26-24-test-plan.md`.
