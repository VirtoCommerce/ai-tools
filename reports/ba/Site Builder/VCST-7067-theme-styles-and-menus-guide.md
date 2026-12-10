## Documentation — VCST-7067: Fonts, styles and menus of a store theme, by hand or by an agent

### What's new
For people who set up a store's look, by hand in the designer or with an AI agent. Until now, a theme's fonts and styles could only be changed in the storefront's code.
A theme now holds fonts and styles, not only colors and a logo. In the designer, the **Fonts and styles** panel under **Theme** adds Google Fonts, picks the text and heading fonts, and sets the basic styles: letter case, corner radii, content width, spaces, the background around the page and the shadow of blocks. They stay a draft until you publish the theme.
An AI agent connected to the back office (MCP) can set far more styles than the designer's fields: single components, text sizes and spacing. It can also create and change the store's menus (link lists), and upload images and fonts from your computer into the store's library, with your OK for each file. When an agent publishes the theme or changes a menu, a second person approves; its theme drafts and uploads need no approval.
Shipped in: VirtoCommerce.SiteBuilder 3.1004.0-pr-29-ba2c (prerelease build holding [vc-module-site-builder#12](https://github.com/VirtoCommerce/vc-module-site-builder/pull/12) and [#14](https://github.com/VirtoCommerce/vc-module-site-builder/pull/14)) · storefront 2.64.0-pr-2698-0fe6 (holds [vc-frontend#2739](https://github.com/VirtoCommerce/vc-frontend/pull/2739)) · the designer Save fix (VCST-7245) rechecked on SiteBuilder 3.1004.0-pr-29-355a

### How to set it up
- **Designer:** a user with `builder:read`, `builder:update` and `builder:theme` on the store.
- **Agent:** an MCP client (for example Claude Code) connected to the back office's MCP endpoint, signed in as such a user. Tools: `edit_theme_draft` (`part`: `styles`, `header`, `footer`), `publish_theme`, `search_link_lists` (`builder:read`, `content:read`), `change_link_lists` (`builder:read`, `content:update`), `upload_asset`.
- **Approver:** a second user with `mcp:approve`, plus the permission the approved tool needs itself: `content:update` for a menu change. Without it, **Approve** of a menu change fails with 403, although the list offers it. With `MCP.Approval.AllowSelfApproval` off, the requester cannot approve their own change.
- **Where approvals are:** the tool's answer names *Configuration → AI agents (MCP) → Agent approvals* in the Admin Shell. An approver who works in an assistant can use `approve_pending_change`.
- **File types:** the platform's upload whitelist decides which extensions the asset library takes. On the test stand it refused `.woff2` and `.gif`.

### How it works

#### 1. Set fonts and styles in the designer
1. Open a page in the designer, click the **Theme** tab, then **Fonts and styles**. An empty field shows *Storefront's own* and keeps the storefront's value.
2. Under **Google Fonts**, type a family as Google Fonts names it (example: `Barlow`) and click **Add font**. Add a second one the same way (`Oswald`).
3. Set **Text font** to `Barlow` and **Heading font** to `Oswald`. The preview changes as you pick.
4. Set the basic fields, for example **Button radius** `24px`, **Product card radius** `16px`, **Content width** `1200px`, **Heading letter case** `Uppercase`, **Shadow of blocks** `Strong`. Each field states its range, such as *From 0px to 64px, or the equivalent in rem.*
   ![Fonts and styles: radii, content width and Strong shadow set; Publish theme (1) in the toolbar; the hint about the AI agent at the end](VCST-7067-shots/v2-01-fonts-and-styles.png)
   The line at the end of the panel says an AI agent connected to the back office (MCP) can change more styles: single components, text sizes and spacing.
5. Click **Save**. The change is a draft: the toolbar shows **Publish theme (1)**, and the storefront does not change.
6. Click **Publish theme**. The toast reads *Theme published: publication N.* Customers now see the fonts and styles, on desktop and on a phone.
   ![Toast: Theme published: publication 2.](VCST-7067-shots/v2-02-theme-published.png)
   ![The storefront home page after the publication](VCST-7067-shots/v2-03-storefront-after.png)

To drop an unpublished styles draft, click **Discard all changes**: the dialog lists *Fonts and styles*.

#### 2. A value out of range
1. Type a value outside a field's range (example: `200px` in **Button radius**). The field turns red and shows its range.
2. Press **Ctrl+S** while still in the field: nothing is saved. The toast reads *Nothing was saved: Button radius is out of range. Correct or clear it, then save.*
   ![Button radius 200px marked red; the toast Nothing was saved](VCST-7067-shots/v2-04-ctrl-s-nothing-saved.png)
3. Click **Save** with the mouse instead, and the field first returns to its last valid value (`20px` after typing `200px`). That value is saved, so check the field before you save.

#### 3. An agent restyles the store
1. The agent calls `edit_theme_draft` with `part: "styles"`, `dryRun: true` and nothing else. The answer lists the current values and every style token with its type and level (`basic` or `advanced`).
2. It sends fonts, tokens and the shadow, first as a dry run, then saved. A color token takes a palette token, not a hex value:
   ```json
   { "store_id": "<store id>", "part": "styles",
     "fonts": [ { "source": "google", "family": "Barlow", "weights": [400, 700] },
                { "source": "google", "family": "Oswald", "weights": [400, 700] } ],
     "style_tokens": { "vc_heading_letter_spacing": "0.04em", "vc_widget_radius": "16px",
                       "vc_frame_max_width": "1360px", "vc_frame_bg_color": "color_neutral_200" },
     "shadow": "strong" }
   ```
   `fonts` replaces the whole list. Saving the draft needs no approval. The answer adds: *Customers see this change only after the theme is published (publish_theme), which a second person approves.*
3. A wrong value is refused, and the answer names each rule broken (checked in dry runs), for example:
   - `'vc_button_radius' must be 0, or up to 64px or 4rem, not '00'`
   - `'vc_frame_bg_color' must be a palette token such as color_body_bg, not '#ff0000'`
   - `'vc_base_font_family' names the font 'Comic Neue', which 'fonts' does not have`
   - `'vc_banana_radius' is not a style token the storefront has`
4. The agent runs `publish_theme`, first with `dryRun: true`, then without it. The answer is `pending_approval` with a change id; the theme stays unpublished.
5. The approver opens **Agent approvals**. The row reads **Publish theme**, requested by the agent's user, **Pending**.
   ![Agent approvals: Publish theme, requested by the agent's user, Pending](VCST-7067-shots/07-approvals.png)
6. Click the row, check **What will change**, click **Approve**, then **Confirm**. The status turns **Applied**, and customers see the new look.

#### 4. An agent changes the menus
1. `search_link_lists` reads the store's link lists: name, language, links in order, and each link's sub-links.
2. `change_link_lists` with `dryRun: true` and the whole list returns the changes and `expected_versions`. Each language has its own list, and a link's sub-links are saved as the list named after the link's title. The answer warns: *A link list has no draft: once approved, the storefront shows the links at once wherever a header, a footer, a store setting or white-labeling names the list.*
3. The same call without `dryRun`, with `expected_versions`, returns `pending_approval` and a change id. The list does not exist until the change is approved.
4. To show the list in the header, the agent sets the header's menu setting to the list's name with `edit_theme_draft` (`part: "header"`), then requests `publish_theme`.
5. The approver approves the menu change and the theme publication in **Agent approvals**.

A link with a `javascript:` address is refused: *The link '<title>' of '<list>' has a javascript: url, which a storefront does not open.*

#### 5. An agent uploads images and fonts
1. `upload_asset` with `dryRun: true` says what it would upload and where, and returns the size limits (`max_file_bytes`, `max_request_bytes`).
2. Before the client sends a file from your computer, it asks you, naming the file, its type, its size and the store.
3. The upload needs no approval. The answer gives the file's url, to use as a logo or favicon (`edit_theme_draft`, `part: "brand"`) or as an image setting of a section.

What is taken and what is not:
- JPEG, PNG, GIF, WebP and ICO images, and WOFF2, WOFF, TTF and OTF fonts, judged by the file's first bytes, within the platform's whitelist.
- An upload never writes over a file: a file under a taken name is kept with a short hash added to its name. The same content again changes nothing.
- An SVG is refused (it can carry scripts), and so is a folder outside the store's library. Nothing is downloaded from a web address.

Video: [VCST-7067 — Fonts, styles and menus for a store theme (film)](https://claude.ai/artifact/Y6bM5bZpToQWF49pNEwY6a) · MP4 attached to the ticket's documentation comment.

Not documented: **an own font file from the asset library** — not tested (the stand's whitelist refuses `.woff2`) · **heading letter case on page titles** — *Uppercase* reaches plain headings, not h1/h2 page titles such as the category name (known, vc-frontend#2739) · **the menu after approval, in the storefront header** — not verified by the run: its approver lacked `content:update`; only the film shows the menu approved and in the header · **an agent's styles save and publication for real** — checked as dry runs; the designer covered the real save and publication · palette, logos and favicon set by the agent · the dark theme, a B2C buyer, the styles' version history, the German and Hebrew UI live · the approvals frame comes from a local build (2026-12-03), the out-of-range frame from the admin's dark theme.
Verified on vcst_dev · run VCST-7067 GA check, 2026-12-08, and VCST-7245 recheck, 2026-12-09 · verdict PASS WITH NOTES · captured 2026-12-08 and 2026-12-09 · versions run

Sources: vc-module-site-builder `README.md` and `docs/theme-styles.md` at `ba2cd2d` (integration build #29, holding #12 and #14) · vc-frontend#2739 · run files `reports/tickets/Sprint26-20/VCST-7067/vcst_dev/` (testing-checklist T1–T25; evidence `styles-mcp-dryruns.txt`, `link-lists-calls.txt`, `upload-asset-calls.txt`, `hook-linux.txt`; `vcst-7245-recheck.md`). No VirtoOZ page covers this yet (new feature).
