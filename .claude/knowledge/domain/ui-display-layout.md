---
domain_slug: ui
applicability: universal
rationale: |
  UI display and layout stability is a cross-cutting presentation-quality domain, not a business feature.
  Its rules are BL-UI-001..007 (CLS, spacing grid, state-induced shift, content boundary, alignment,
  touch targets, admin editor chrome). This map records WHERE presentation is produced, configured and
  observable — design-system tokens, kit components, Storybook, the theme build, the stand's design and
  preset, the rendered storefront per viewport, and the two back offices — so a BL-UI case or audit
  starts from the right surface and the right build instead of re-deriving it per ticket.
generated: 2026-12-08
rev: 1
# stale_after_days is shorter than usual because an open vc-frontend PR (#2701) is deployed and moves the header (§3 call-out)
stale_after_days: 30
expires_after_days: 120
sources:
  - reports/ba/ — no UI-domain deliverable; 2 adjacent docs (Sales-rep customize-layout 67 lines, missions design gaps 40 lines)
  - live enumeration on vcst (storefront guest + B2B buyer, AngularJS back office + Admin Shell as admin, QA + dev Storybook), 2026-12-08, Platform 3.1109.0, theme 2.64.0-pr-2701-be3f-be3fba7d
  - vc-frontend dev @ c6bf9afe (2026-11-26, PR #2674) — client-app/ui-kit/tailwind-preset.ts, ui-kit/presets/, ui-kit/styles/designs/soft/_tokens.scss, vc-button.vue, constants/tailwind.ts; PR #2600 (VCST-6232)
  - VirtoOZ StorefrontUserGuide, StorefrontDeveloperGuide, FrontendSourceCode, PlatformUserGuide, PlatformDeveloperGuide (2026-12-08)
  - scripts/lib/measure-layout.ts, scripts/lib/design-tokens.generated.ts, scripts/maintenance/sync-design-tokens.mjs, scripts/layout/layout-runner.ts
  - config/test-suites.json + regression/suites/** (BL-UI citations)
excludes: vc-frontend-next (separate redesign); performance / Core Web Vitals beyond CLS (suite 047); White Labeling configuration (white-labeling.md); mobile navigation flows (mobile-navigation.md); page/site-builder content styling (page-builder.md, site-builder.md); the GraphQL contract layer. Each has a one-line existence note in §2.
---

# UI display & layout stability — domain map

> Refresh with `/qa-domain-map ui`. This file answers **what the presentation layers are and where their
> surfaces are**. It does **not** carry behavioural rules — those are `BL-UI-*` (`npm run bl:extract -- --domain ui`)
> — and it can **never ground an assertion as `{DOC}`**.

**Every claim carries a verdict.** `CONFIRMED` = observed live or read at source this pass · `DRIFT` = prior
art says otherwise and prior art is wrong · `MISSING` = documented, does not exist · `UNVERIFIED` = not
established, and **not** to be treated as true.

## §1 — Purpose and value chain

**Purpose: `UNDECLARED`.** No statement of intent for UI display quality or layout stability as a domain was
found in StorefrontUserGuide, StorefrontDeveloperGuide, PlatformUserGuide, PlatformDeveloperGuide or the BL-UI
oracle. The nearest are non-functional bullets, quoted verbatim:

- "**Fully responsive**: Ensure the application works seamlessly on multiple devices, from desktops to mobile phones, providing an excellent UI and UX." — https://docs.virtocommerce.org/storefront/developer-guide/
- "VC themes ship WCAG-AA contrast in the default light and dark palettes." — https://docs.virtocommerce.org/platform/developer-guide/custom-apps-development/vc-shell/guides/accessibility-checklist (not measured — `G9`)

The chain below is reconstructed from source + live: **the first written statement, to be cited against, not an authority.**

| # | Link, in the customer's words | Mechanism | Verdict |
|---|---|---|---|
| 1 | The look is defined as tokens | `client-app/ui-kit/tailwind-preset.ts` (moved from root `tailwind.config.ts` by PR #2674): palette names `--color-*`, `screens` = `BREAKPOINTS` (xs 480 · sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1500), spacing additions 4.5=18 / 17=68 / 18=72 / 19=76 px, and `var(--vc-<property>-<key>, <classic value>)` scales for radius, font size/line height, weight, letter spacing, shadow. Root config only lists presets + `extend.maxHeight`. Spacing itself is **not** tokenised | `CONFIRMED` source |
| 2 | Tokens become kit components | ui-kit atoms / molecules / organisms; `vc-button` `--size` 26 / 32 / 38 / 44 / 52 px | `CONFIRMED` source |
| 3 | Components are shown in Storybook | per-component stories; toolbar globals Design (Classic/Soft), preset (8), color mode | `CONFIRMED` live |
| 4 | A theme build bakes design + presets in | bundled `settings_data.json` `"design": "classic"`, `"current": "default"`; design read at build time → `html[data-design]`; 8 stock light/dark preset pairs in `ui-kit/presets/` | `CONFIRMED` source (KB-C0877474) |
| 5 | The stand selects the preset | White Labeling record names the preset at runtime (`white-labeling.md`); no per-store design. Live: `data-design="classic"`, `data-preset="mercury"` | `CONFIRMED` live |
| 6 | The shopper picks light / dark | client-side only: localStorage `vc-color-mode` (light/dark/system) → `html.dark`; offered only when the active preset has a dark pair; no GraphQL write | `CONFIRMED` live |
| 7 | The page renders per viewport | header switches `.mobile-header` (≤1023) → desktop (≥1024); guest home has no horizontal overflow at 375…1500 | `CONFIRMED` live (home only) |
| 8 | The user perceives it — or does not | keyboard (skip links, Esc), touch target size, stability, alignment — what BL-UI-* judge | `CONFIRMED` live (spot) |
| 9 | Back office is an independent chain | AngularJS blades: no theme control. Admin Shell (vc-shell): Appearance / Theme / Language per user, server-persisted (KB-6EE8A17D, KB-93DF5113); embedded classic frames stay light (KB-8CF8E62F) | `CONFIRMED` live (shell popover); KB for the rest |

### Actors

| Actor | Can do | Verdict |
|---|---|---|
| Guest (storefront) | Preferences (Currency / Appearance / Language), Light/Dark/System, skip links; "Sign in" instead of account menu | `CONFIRMED` live |
| B2B buyer | same controls + Account menu, Alerts, Cart count; design/preset do not differ by role | `CONFIRMED` live |
| Org member with own White Labeling preset | sees the org's preset and its dark twin | `UNVERIFIED` (KB-29A75D95 only) |
| Administrator | Admin Shell Account popover: Language, Appearance (Match the system / Light / Dark), Theme; AngularJS profile blade: Language, Regional format, Time zone | `CONFIRMED` live |
| Theme developer / deployer | **only** actor who changes the design (build time); bundles presets; runs `yarn check:designs`, Storybook | `CONFIRMED` source |

## §2 — Surface inventory

### §2a Design-system layer (vc-frontend ui-kit + Storybook)

| Surface | Address | Verdict |
|---|---|---|
| ui-kit source | `client-app/ui-kit/{components/{atoms,molecules,organisms},styles,presets,constants,tailwind-preset.ts}` | `CONFIRMED` source |
| QA Storybook | `process.env.STORYBOOK_URL` — index v5, 920 entries (819 stories, 101 docs) | `CONFIRMED` live |
| Dev Storybook | `process.env.STORYBOOK_DEV_URL` — 913 entries (813 stories, 100 docs) | `CONFIRMED` live |
| Storybook toolbar | grid, background, outlines, color mode (Light/Dark), preset (Black gold, Default, Mercury, Purple pink, Watermelon, Coffee, Red, Paprika), design (Classic, Soft), Tag filters | `CONFIRMED` live (KB-9B9E38B4) |
| Designs | `classic` (no folder — the fallbacks) · `soft` (`client-app/designs/soft/` + `ui-kit/styles/designs/soft/`) | `CONFIRMED` source |
| Presets | `ui-kit/presets/`: 8 light + 8 dark JSON; `paprika.scss` the only preset stylesheet; `client-app/assets/presets/` keeps only `index.ts` | `CONFIRMED` source |
| Design checks | `yarn check:designs`, `client-app/assets/styles/README.md` token table | `CONFIRMED` source |

- **Hidden by default:** design / preset / color mode are toolbar globals (default Classic / Default / light); deprecated stories sit behind Tag filters.
- **Absent:** per-design stories; a viewport toolbar item; an a11y panel on the deployed Storybook (`UNVERIFIED`, `G10`).
- **Erroring story:** `Shared/Reporting/ReportingPanel` "No Data" renders "Currency code is required with currency style." — `CONFIRMED` live.

| Not manageable from this layer | Lives instead | Verdict |
|---|---|---|
| Which design a store runs | bundled `settings_data.json`, build time | `CONFIRMED` source |
| Which preset a store/org runs | White Labeling (`white-labeling.md`) | `CONFIRMED` |
| A shopper's light/dark choice | the shopper (localStorage) | `CONFIRMED` live |
| Admin Shell theme | vc-shell framework | `UNVERIFIED` (not read) |
| vc-frontend-next | separate redesign — excluded | existence note |

### §2b Storefront layer (`process.env.FRONT_URL`)

| Surface | Observed | Verdict |
|---|---|---|
| Active design / preset | `html[data-design="classic"][data-preset="mercury"]`, `lang=en-US`, no `dir` | `CONFIRMED` live |
| Preferences (desktop ≥1024, guest + buyer) | `data-test-id=preferences-menu-button` pill "USD · EN" 98×32 → dialog "Preferences": Currency (9), Appearance radiogroup Light/Dark/System (System default), Language (15; en-GB and en-US both read "English"). Esc closes, focus returns to the pill | `CONFIRMED` live (KB-3CE1F389) |
| Desktop header, signed-in buyer | Barcode 32×32, Search 32×32, Bulk order, Compare, Lists, Orders, Alerts, Cart (42 px tall), Preferences 98×32, Account menu 34×34 | `CONFIRMED` live |
| Mobile header (≤1023) | Main menu 56×55, logo, phone 32×40, search 32×40, Alerts 24×24, Cart 32×40. Drawer: `mobile-dark-mode-toggle` "Theme: auto" 38×38 + language selector; **no currency control in the DOM**, no Preferences pill | `CONFIRMED` live (KB-773552A0) |
| Skip links | "Skip to main content" → `#main-content`, "Skip to footer" → `#footer`; off-screen until first Tab, 2 px solid outline when focused | `CONFIRMED` live |
| Breakpoint behaviour | guest home: header mobile at 375/767/768/1023, desktop at 1024; no horizontal overflow at 375, 767, 768, 1023, 1024, 1280, 1500 | `CONFIRMED` live (home only — `G6`) |
| Touch targets, guest home | 375: 137 interactive, 5 below 24 px (rating stars 18×18, a 16 px product-title link, a 17 px footer link), 131 in 24–43; 768: 31 below 24 (incl. the 2 hidden skip links) | `CONFIRMED` live (spot) |
| Print | `_print.scss`, `shared/layout/components/print` | source-only (`G5`) |
| RTL | no RTL language among the 15; logical utilities in use | `UNVERIFIED` (`G1`) |

- **Hidden by default:** the Preferences dialog (in DOM, `display:none`); the dark control when the preset has no dark pair; skip links until first Tab.
- **Absent:** a design switcher; a desktop header language/currency/dark control on this build (moved into Preferences — §3 call-out); currency on mobile.
- **Excluded, existence notes:** mobile navigation flows → `mobile-navigation.md`; page/site-builder content → `page-builder.md`, `site-builder.md`; CWV beyond CLS → suite 047.

| Not manageable from this layer | Lives instead | Verdict |
|---|---|---|
| Design | theme build | `CONFIRMED` |
| Preset | White Labeling | `CONFIRMED` |
| Language / currency list | store settings | `CONFIRMED` |
| Breakpoints, tokens | ui-kit | `CONFIRMED` |

### §2c Back-office layer (`process.env.BACK_URL`)

| Surface | Observed | Verdict |
|---|---|---|
| AngularJS back office | login `#!/login`; after sign-in `#!/workspace`, version in the left menu, `lang=en`, no `dir`. Unauthenticated cold load showed a blank page ~13 s before the login once | `CONFIRMED` live (blank load: 1 observation, `G11`) |
| AngularJS at 375 | off-canvas nav + hamburger, `scrollWidth=375`; dashboard widgets use intentional scrollers | `CONFIRMED` live |
| AngularJS user menu | Manage profile / Sign out; Esc does not close it (375) | `CONFIRMED` live |
| AngularJS profile blade `#!/workspace/userProfile` | Language, Regional format, Time zone, date-format options, access token — **no theme or dark control** | `CONFIRMED` live |
| Apps list | Admin Shell `/apps/admin-shell`, App Search, Application Insights, Builder.io, Google Analytics (new tab) | `CONFIRMED` live |
| Admin Shell `/apps/admin-shell/` | **installed**: section rail, Pinned/Recent, Ctrl K search, 11-widget dashboard with keyboard rearrange, "Customize for everyone" / "Reset layout", `dir="ltr"` | `CONFIRMED` live |
| Admin Shell Account popover | License, Language (15 incl. Arabic, Hebrew), Appearance, Theme (Virto), Help, Open classic admin, Profile, Sign out, build footer | `CONFIRMED` live (KB-3D9443F6) |
| Admin Shell at 375 | single-column cards, `scrollWidth=375`; "Customize for everyone" 167×20 | `CONFIRMED` live |
| Embedded classic frames / embedded vc-shell apps | stay light (KB-8CF8E62F); double env badge (KB-A8067930) | `UNVERIFIED` (`G8`) |

| Not manageable from this layer | Lives instead | Verdict |
|---|---|---|
| Storefront design / preset | theme build; White Labeling blade | cited |
| Admin Shell Appearance / Theme / Language | per-user setting writes (KB-6EE8A17D, KB-93DF5113) | KB; not toggled this pass |
| AngularJS theme | offered nowhere found | `CONFIRMED` (profile blade) |

## §3 — Where the layers DISAGREE

> **Mid-change.** vc-frontend PR #2701 (VCST-6235, Preferences + account menus in the desktop header, soft
> header plate) is **open and unmerged but deployed on vcst** as of 2026-12-08; `dev` and 2.63.0 still carry the
> top-header dark toggle. **Re-read D6 and every header row in §2b after it merges or reverts.**

| # | Disagreement | Verdict |
|---|---|---|
| D1 | **Guide vs source.** "Dark mode is available for **Mercury** (default), **Coffee**, **Watermelon**, **Black-Gold**, **Red** themes." — https://docs.virtocommerce.org/storefront/developer-guide/customization/visual-theme-customization (same sentence at https://docs.virtocommerce.org/platform/user-guide/content/managing-themes). Source exports dark pairs for all 8 stock presets (incl. default, purple-pink, paprika). The guide under-states | `CONFIRMED` source; live for Mercury only |
| D2 | **Guide vs source.** The same §Presets links `client-app/assets/presets/<name>.json` and calls `mercury.json` "The default preset". At `dev` those paths 404 (presets moved to `client-app/ui-kit/presets/`), and the bundled default is `"current": "default"` | `CONFIRMED` source |
| D3 | **Guides vs source + Storybook.** The Themes page and the Glossary list "purple-pink, black-gold, watermelon, ocean, peach, coffee, red". Source and the Storybook preset menu have black-gold, default, mercury, purple-pink, watermelon, coffee, red, paprika — no ocean, no peach | `CONFIRMED` live + source |
| D4 | **Guide vs live.** "Automatically switches between right-to-left and left-to-right layout for Arabic, Hebrew, Persian, and Urdu interface languages." — https://docs.virtocommerce.org/platform/user-guide/admin-shell/overview. The Admin Shell language list offers Arabic and Hebrew, **no Persian, no Urdu** | `CONFIRMED` live (list); RTL render KB-only (KB-D328D8DD) |
| D5 | **Guide vs live, customer-facing.** "Note that the **Dashboard** feature is not available in the mobile version." — https://docs.virtocommerce.org/storefront/user-guide/account/dashboard. The signed-in mobile drawer at 375 lists "Dashboard" | `CONFIRMED` live (entry); page render `UNVERIFIED` |
| D6 | **Desktop vs mobile, one capability.** Desktop: one Preferences dialog with Appearance radios Light/Dark/System and Currency. Mobile drawer: a cycling "Theme: auto" toggle, a separate language selector, no currency control | `CONFIRMED` live — mid-change |
| D7 | **Guide vs live, keyboard.** Homepage Layout table: "**Tab** — Open a new line of navigation for quick access to the main content or footer." / "**Esc** — Close dropdowns and modals." — https://docs.virtocommerce.org/storefront/user-guide/navigation/homepage-layout. Live: first Tab reveals the skip links and Enter moves to `#main-content`; Esc closes Preferences and returns focus. **Agree** on the storefront. (The AngularJS user menu ignoring Esc is outside that guide's scope) | `CONFIRMED` live — agree |
| D8 | **Classic vs soft.** Soft's `_tokens.scss` sets component spacing off the Tailwind grid: `--vc-frame-gap` 13 px (26 px from `sm`), `--vc-tab-switch-group-padding` 3 px — none in `SPACING_GRID_PX`. Classic sets none. Not observable on vcst (classic) | source-only |
| D9 | **Storybook vs storefront.** Storybook switches design and 8 presets per story; the stand has one build-time design and one White Labeling preset. Soft is observable on this stand **only in Storybook** | `CONFIRMED` live |
| D10 | **Our tooling vs source.** `npm run tokens:check` failed because `sync-design-tokens.mjs` parsed `extend.spacing` from root `tailwind.config.ts` only; after PR #2674 that block lives in the ui-kit preset, so a blind `tokens:sync` would have shrunk `SPACING_GRID_PX` 39 → 35 values and made BL-UI-002 flag legitimate 18/68/72/76 px as off-grid. **Fixed 2026-12-08:** the script now follows the config's local `presets: [...]` imports and fails loud on an unresolvable one; `tokens:check` OK at `dev`, grid unchanged | `CONFIRMED` — resolved in this repo |
| D11 | **AngularJS vs Admin Shell.** Admin Shell has per-user Appearance / Theme / Language; AngularJS has Language only. A classic frame inside the shell stays light | `CONFIRMED` live; frame KB-only |
| D12 | **QA vs dev Storybook.** 920 vs 913 entries | `CONFIRMED` live |
| D13 | **Guest vs buyer.** Compared on presentation controls: same design, preset and Preferences; differ only in Sign in vs Account menu + Alerts + Cart. **Agree** | `CONFIRMED` live — agree |
| D14 | **"Fully responsive" claim vs live.** Holds on guest home 375–1500; the guide does not name the 1024 header switch. Other pages not walked (`G6`) | `CONFIRMED` (home only) |

## §4 — Coverage shape

**Basis:** rows (cases) whose text cites `BL-UI-*`, counted over `regression/suites/**` with a CSV parser on
2026-12-08; selection membership resolved with `npm run regression:plan -- <selection> --json`.

**151 cases in 30 suites cite a BL-UI rule.** Per invariant (a case citing two counts twice): BL-UI-004 **76** ·
BL-UI-003 23 · BL-UI-006 23 · BL-UI-001 16 · BL-UI-005 16 · BL-UI-002 13 · BL-UI-007 **6**.

| Suite | BL-UI cases / all | Suite | BL-UI cases / all |
|---|---|---|---|
| 048c Layout Stability (runner-native) | **41** / 49 | 120 Account dashboard | 5 / 35 |
| 014c Orders — returns (storefront) | 16 / 46 | 057 Notification templates (admin) | 5 / 54 |
| 098 Product compare | 12 / 68 | 072f Configurable — promotions | 4 / 41 |
| 083c Loyalty missions (storefront) | 10 / 99 | 106 Sales-rep tasks | 4 / 58 |
| 020b Admin Shell — classic theme | 8 / 21 | 15 more suites | 1–3 each |
| 004 Search core | 8 / 64 | | |

- **Carries the domain's tag but little of it:** `045 Accessibility Tests` cites BL-UI in only **2 of 32** cases (it is WCAG-shaped, not BL-UI-shaped) and is **22 Manual / 5 Automated / 3 Reviewed / 2 Draft** — the a11y suite is mostly not executable by a runner.
- **Selection groups:** `layout-stability` = 048c only. 048c is in `sprint` and `full`. **045 is in `full` and `frontend` but excluded from `sprint`.** Sales-rep suites citing BL-UI (106, 093, 097, 112) are outside `sprint` and `full` and run only via `frontend`; 089 is in none of the three.
- **048c executability:** runner `npm run layout:run` (no browser agent), 43 Automated / 6 Draft. Viewports it uses: 320, 375 (20 cases), 768, 1050, 1280 (27 cases). **None of the breakpoint edges the derived `AUDIT_VIEWPORTS_PX` sweep names** (479, 639, 767, 1023, 1279, 1499) — and 320 / 1050 are outside that sweep. Whether this is deliberate is not recorded: **hole until someone says otherwise.**
- **Zero / near-zero:**

| Area | Cases | Deliberate or hole |
|---|---|---|
| Soft design (any page) | 0 BL-UI (1 suite mentions soft: 071 white-labeling) | **hole** — soft is not deployed anywhere we test (`G2`), so deliberate in effect, undeclared |
| Dark mode layout | dark mentioned in 16 suites, none as a BL-UI layout sweep | **hole** (`G3`) |
| RTL (storefront, back office) | 4 suites mention RTL, none layout | **hole** (`G1`) |
| Admin Shell (vc-shell) keyboard / AT | BL-UI-007 has 6 cases total, its worked example is AngularJS | **hole** (`G4`) |
| Storybook as a test surface | 3 suites mention Storybook | **hole**; owned by `/qa-storybook`, not the regression corpus |

- **Over-covered relative to risk:** BL-UI-004 (overflow) holds half of all BL-UI citations (76/151), much of it in feature suites as one-line overflow checks; BL-UI-007 (keyboard trap, accessible name, contrast — higher impact per defect) has 6. Make the argument at the next `/qa-test-plan`.

## §5 — Open gaps

| # | Gap | State |
|---|---|---|
| G1 | RTL on storefront and AngularJS | **OPEN** — needs a store with an RTL language (store-settings mutation) or a stand that has one |
| G2 | Soft design live | **OPEN** — needs a deployment whose bundled `settings_data.json` sets `design: soft`; until then Storybook only (D9) |
| G3 | Dark mode across pages and presets, with contrast | **OPEN** — needs an `axe-runner.ts` contrast run per preset in dark |
| G4 | Admin Shell Appearance / Theme / Language effects, RTL render | **OPEN** — needs a throwaway admin account (selection writes per-user settings) |
| G5 | Print | **OPEN** — needs print-media emulation |
| G6 | PDP, cart, checkout, account at the breakpoint edges | **OPEN** — needs a seeded cart and an authenticated sweep; only guest home was swept |
| G7 | AngularJS blade responsiveness beyond dashboard + profile at 375 | **OPEN** — needs a per-blade walk |
| G8 | Embedded vc-shell apps inside the AngularJS host (double env badge, frame theme) | **OPEN** — needs the embedded route + screenshot pair |
| G9 | Contrast (BL-UI-007; the vc-shell "WCAG-AA" claim) | **OPEN** — needs contrast measurement, light and dark |
| G10 | Storybook a11y panel; per-design/preset layout on the deployed Storybook | **OPEN** — needs the addon panel opened under `&globals=` |
| G11 | ~13 s blank AngularJS first load | **OPEN** — one observation; needs a repeat cold start |
| G12 | Where currency changes on mobile; the account Settings page | **OPEN** — needs a walk of the Settings row |
| G13 | A platform-fetched (unbundled) preset has no dark pair ⇒ no dark control | **OPEN** — needs a White Labeling record with an unbundled preset (mutation) |
| G14 | Mega-menu arrow keys; Space on checkboxes/radios (Homepage Layout table) | **OPEN** — needs a keyboard walk |
| G15 | FOUC script and the `vc-dark-available` flag (read `true` for a guest) | **OPEN** — needs a fresh-context load-order check |

## §6 — Prior-art verdicts

Proposals only — a `BL-*` changes only through `/qa-review-oracles` from a human source.

| Claim | Verdict |
|---|---|
| BL-UI-002 — spacing additions are "in `tailwind.config.ts`" | **DRIFT** — since vc-frontend PR #2674 (2026-11-26) in `client-app/ui-kit/tailwind-preset.ts`; values 18/68/72/76 px unchanged |
| BL-UI-002 — "only COLORS are theme-driven CSS custom properties" | **DRIFT** — since PR #2600 radius, font size/line height, weight, letter spacing and shadow are `var(--vc-*, <classic>)`; soft sets radius, fonts and component tokens incl. off-grid spacing (D8). The Tailwind spacing scale itself is still static |
| BL-UI-002 — "`tokens:check` fails when the design system drifts" | **was DRIFT, now holds** — it failed on tooling, not design (D10); fixed 2026-12-08 |
| BL-UI-006 — `vc-button` tiers 26/32/38/44/52 | `CONFIRMED` at `dev` |
| BL-UI-007 — scope + worked example are AngularJS-only | **gap, not drift** — propose an Admin Shell (vc-shell) example |
| PR #2600 description — "soft sets `--vc-radius: 1rem`" and the type/shadow scales | **DRIFT at `dev`** — soft sets `--vc-radius: 0.75rem`, the two font families and component tokens; no `--vc-font-size-*`, `--vc-shadow-*`, `--vc-font-weight-*`, `--vc-letter-spacing-*` (KB-1BFFC7EB); KB-9BCB34C7 stale, version-scoped |
| KB-29A75D95 — header carries a Theme toggle; 7 presets | **superseded on 2.64.0-pr-2701** by KB-3CE1F389 (Preferences dialog); 8 presets at `dev` (paprika) |
| KB-5D6746FB — no `data-preset` attribute | **DRIFT** on 2.64.0-pr-2701 — `data-preset="mercury"` is written |
| KB-4C2EF958 — mobile bell named only by its count | on 2.64.0-pr-2701 the signed-in button reads "Alerts" (KB-773552A0); unread-count case not re-tested |
| KB-6B0E2FF7, KB-90D262B9, KB-F3B1E987, KB-4B94B80E, KB-4593FC41, KB-A8067930 | not re-verified this pass |

**Resolved here:** which controls hold language, currency and dark mode on vcst (D6); Admin Shell is installed on
vcst; design is build-time and the preset comes from White Labeling.

## §7 — Amendments

| Date | By | What moved |
|---|---|---|
