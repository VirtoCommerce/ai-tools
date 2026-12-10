## Documentation — VCST-7111: Plugin sections, two editors on one page, and the designer in your language

### What's new
For teams that build store pages in the Site Builder designer. Three changes:
- **Plugin sections.** For storefronts with plugins: a plugin's sections now appear in the designer's **Add section** list, next to the built-in ones. You place one on a page or in a template; after you publish, the storefront shows it.
- **Two people, one page.** When someone else saved the page while you edited it, **Save** keeps both changes if you changed different sections. If you both changed the same sections, you choose, section by section, whose version to keep.
- **Your language.** Built-in section and setting names were English only; now they come in fifteen languages. Pick one in your Site Builder user menu.

Shipped in: VirtoCommerce.SiteBuilder 3.1004.0-pr-29-b8c8 (prerelease build holding [vc-module-site-builder#15](https://github.com/VirtoCommerce/vc-module-site-builder/pull/15), [#18](https://github.com/VirtoCommerce/vc-module-site-builder/pull/18), [#19](https://github.com/VirtoCommerce/vc-module-site-builder/pull/19)) · storefront 2.64.0-pr-2698-0fe6 (holds [vc-frontend#2753](https://github.com/VirtoCommerce/vc-frontend/pull/2753), [#2754](https://github.com/VirtoCommerce/vc-frontend/pull/2754)). Plugin sections end to end: SiteBuilder 3.1004.0-pr-29-355a with storefront 2.64.0-pr-2770-95a9, a build with a test plugin.

### How to set it up
- **Editors:** `builder:access`, `builder:read` and `builder:update` on the store let a person edit and save pages. Without `builder:templates` and `builder:theme`, the designer shows no **HEADER**, **TEMPLATE** and **FOOTER** groups and no **Theme** tab.
- **Plugin sections:** a storefront build whose plugin declares section types. The designer takes the section list from the storefront preview. After a storefront deploy, reload the designer fully: a hash-only navigation keeps the old preview and its list.
- **Two editors:** nothing to set up.
- **Language:** each person picks it in the Site Builder user menu (**Language**). The designer follows that choice, not the language of the platform profile. Open the menu from the page list, then open the designer.

### How it works

#### 1. Add a plugin's section
1. In the designer, click **Add section** in the page's own **Sections** list. The footer has its own **Add section**, with the footer's sections only.
2. Find the plugin's section among the built-in ones (example: **Promo banner**) and click it. It is added, and its settings open.
3. Fill in its settings and blocks, as the plugin defines them. The preview shows the section.
4. Click **Save**, then **Publish**. The storefront shows the section to guests and to signed-in B2B customers.
5. To show it on every product page, open the template switcher and pick **Product templates** › **Default**, add it the same way, click **Save**, then **Publish theme**.

!!! note "When the storefront lacks the plugin"
    The section stays on the page or template, marked **Not in this storefront**, with an explanation. The plugin's type is gone from **Add section**. Pages still save and publish, with that section left as it is. A changed or new section of a missing type is refused. The storefront draws the page without it. When the plugin is back, the section returns with its settings.

Video: [VCST-7111 — Plugin sections in Site Builder (film)](https://claude.ai/artifact/ATBnbR3ohiuDz6rsHsWoun) · MP4: added after export.

#### 2. Two people, one page
Example: Maya Chen and Daniel Ortiz both have the page **Spring order week** open.

**Different sections — both changes are kept**
1. Daniel changes the **Text** section and clicks **Save**.
2. Maya changes the **Call to Action** title and clicks **Save**. The toast reads: *Someone else saved this meanwhile. Your changes were merged with theirs and saved. They changed: Text*
   ![Maya's toast after the automatic merge, Text named as their change](VCST-7111-shots/01-auto-merged.png)

**The same sections — you choose**
1. Both change the page heading and **Text**. Daniel also changes the **Features** subtitle and saves first.
2. Maya clicks **Save**. Nothing is saved yet: the dialog **Someone else saved changes** opens.
   - **Changed by both of you: pick the version to keep** lists the heading and **Text**, each with **Mine (changed)** and **Theirs (changed)**.
   - **Only they changed (kept by a merge)** lists **Features**.
   ![Someone else saved changes: heading and Text changed by both, Features changed only by them](VCST-7111-shots/02-conflict-dialog.png)
3. Pick a version for each section: here **Mine** for the heading, **Theirs** for **Text**. **Merge** is available once every section has a pick.
   ![Mine picked for the heading, Theirs for Text; Merge enabled](VCST-7111-shots/03-picks.png)
4. Click **Merge**. The toast reads *Your changes were merged with the other version and saved.* The page now holds Maya's heading, Daniel's text and Daniel's **Features** subtitle.
   ![After Merge: Maya's heading SPRING ORDER WEEK: SHIP BY MAY 20 and the merged toast](VCST-7111-shots/04-merged.png)

The dialog has two other ways out:
- **Save over theirs** replaces what they saved with your version.
- **Load their version** discards your unsaved changes and loads the page as they saved it.

!!! note
    The dialog names a section the way the **Sections** list does. Several sections of one type (three **Text** sections, for example) look alike in both places.

An AI agent editing through the Site Builder MCP tools gets the same check. An `edit_page_draft` call based on an older version is refused, and the answer gives the current version and section list, so the agent can read the page again and repeat its edit. This was checked as a dry run.

Video: [VCST-7111 — Two people, one page (film)](https://claude.ai/artifact/AbaPRT9JZs9uw2pGRrQA6J) · MP4: added after export.

#### 3. The designer in your language
1. On the Site Builder page list, open your user menu, click **Language** and pick one (example: Deutsch).
2. Open the designer (in German, **Designer öffnen**). **Add section** lists the built-in sections in that language: **Breadcrumbs** becomes **Breadcrumb-Navigation**, **Favorite products** becomes **Lieblingsprodukte**. The list sorts in the new language.
   ![Add section in English: Breadcrumbs, Call to Action, Favorite products…](VCST-7111-shots/05-add-section-en.png)
   ![Abschnitt hinzufügen in German: Breadcrumb-Navigation, Lieblingsprodukte…](VCST-7111-shots/06-add-section-de.png)
3. Click a section. Its settings are in that language too: **Content**, **Title** and **Heading level** of a **Text** section read **Inhalt**, **Titel** and **Überschriftenebene**.
   ![Text section settings in English: Content, Title, Heading level](VCST-7111-shots/07-settings-en.png)
   ![The same settings in German: Inhalt, Titel, Überschriftenebene](VCST-7111-shots/08-settings-de.png)

The storefront keeps its own texts for shoppers. Default values of a new section are not translated. A few shell strings stay English in another language (the **Has unsaved changes** banner, the user menu, **Filters**).

Video: [VCST-7111 — The designer speaks your language (film)](https://claude.ai/artifact/GjqNC9RLgaxxMbGLrRtwuL) · MP4: added after export.

Not documented: **plugin sections on vc-frontend-next** and **before the preview loads** — not tested (the preview on the stand loads before the button appears) · **plugin-section screenshots** — the check ran with a test plugin's test names; demo frames come with the film · **an agent adding a plugin section** — not run · **the agent's refusal and retry** — dry run only · theme-level conflicts (header, palette, rules), per-language labels of custom section types, the Hebrew pass — not tested · a known Low issue: when a theme save is refused for a section type the storefront lacks, the message names only the item id and type and gives no way out · the frames of part 2 come from build 3.1004.0-pr-29-aa87, those of part 3 from an earlier take on the same stand.
Verified on vcst_dev · run VCST-7111 GA check, 2026-12-08, and plugin check, 2026-12-09 · verdict PASS WITH NOTES · captured 2026-12-09 · versions run

Sources: vc-module-site-builder#15, #18, #19 inside the integration build #29 (en.json `SAVE_CONFLICT.*`, `SECTION_NOT_IN_STOREFRONT`; `schemas/locales/`, 14 files plus English) · vc-frontend#2753, #2754 · run files `reports/tickets/Sprint26-20/VCST-7111/vcst_dev/` (testing-checklist M1–M13, P1–P9, L1–L6; plugin-check.md 1–6) · film capture log `test-results/docs/vcst-7111-merge-film-v2/capture-log.json`. No VirtoOZ page covers these yet (new features).
