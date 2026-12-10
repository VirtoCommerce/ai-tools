## Documentation — VCST-7110: Move Page Builder pages to Site Builder

### What's new
For stores moving their pages from Page Builder to Site Builder. Pages made in Page Builder keep their heading and breadcrumbs in page settings. The Site Builder designer has no field for those settings, so you can't edit them there.
**Move page settings** moves them into two sections, a heading section and **Breadcrumbs**, in drafts and published versions. You then edit, move or hide them in the designer like any other section. **Check** shows what would change and changes nothing; **Roll back** undoes the move.
Shipped in: VirtoCommerce.SiteBuilder 3.1004.0-pr-29-aa87 (prerelease build holding [vc-module-site-builder#13](https://github.com/VirtoCommerce/vc-module-site-builder/pull/13)) · storefront 2.64.0-pr-2698-0fe6 (holds [vc-frontend#2721](https://github.com/VirtoCommerce/vc-frontend/pull/2721))

### How to set it up
- **Storefront:** a theme build that has the page heading and breadcrumbs section types (vc-frontend#2721 or later). For a store whose storefront lacks them, the check and the move are refused, and the status names the missing sections.
- **Permissions:** the walk ran as a user with `builder:access`, `builder:read`, `builder:update` and `builder:publish` on the store. Users without builder permissions are refused.
- **Scripts and agents (REST, as the signed-in user):**
  - `GET /api/site-builder/page-settings-migration?storeId=` — status; `POST …?storeId=&dryRun=true` — the check; `POST …?storeId=` — the move.
  - `GET /api/site-builder/page-settings-migration/documents?storeId=&runId=&outcome=&skip=&take=` — the report page by page (`take` defaults to 20).
  - `POST /api/site-builder/page-settings-migration/rollback?storeId=&dryRun=` — the rollback, with a preview.
  - A second start while a run is going answers `409`.

### How it works

#### Before: a Page Builder page in the designer
1. Open the page in the designer (example: **Our story**). The preview shows its heading, but the **Sections** list holds only its content (here, **Text**).
2. Click **Page settings** under **TEMPLATE**. The panel has **Template** and **Layout** only: no field for the heading or breadcrumbs.
   ![Our story in the designer: Sections holds only Text; Template shows Page settings and Page Header](VCST-7110-shots/01-designer-before.png)

#### 1. Check what will change
1. Open the store's page list. A banner above the list points you to the move. Click **Move page settings**.
   ![Page list with the banner and its Move page settings link](VCST-7110-shots/02-page-list-banner.png)
   The banner's wording depends on the store's earlier checks. On the walk it read: *The last check found pages that keep their heading or breadcrumbs in the page settings. Move them to sections.*
2. Click **Check**. It only reads the pages. The result line warns that *the move reads every page again, so its result can differ from this list.*
3. Read the totals (**Will change**, **Published pages among them**, **Unchanged**, **Skipped**, **Failed**) and the rows. Each row names the page, language, version (**Draft** or **Published**), result and details.
   ![Our story, Draft and Published: Will change, New sections: breadcrumbs and heading.](VCST-7110-shots/03-check-our-story.png)
   Filter the rows with **All except unchanged**, **Failed**, **Skipped**, **Will change** or **Unchanged**.

#### 2. Move the pages
1. Click **Move pages**. The confirmation says how many published pages customers see will change right away, and that you can roll the move back. Click **Confirm**.
   ![Confirmation: Move the heading and breadcrumbs of this store's pages to sections? … You can roll the move back.](VCST-7110-shots/04-move-confirm.png)
2. When the run ends, the panel reads **The pages are moved.** with the totals (**Changed**, **Published pages among them**, **Unchanged**, **Skipped**, **Failed**) and each row's result.
   ![The pages are moved: Changed 20, Published pages among them 12, Unchanged 2](VCST-7110-shots/05-move-result.png)

Each version is moved from its own content: a draft stays a draft, and a published version changes in place. File pages and blog articles stay files.

!!! note "What is skipped"
    A page whose heading is not plain text, or whose content cannot be read, is skipped and listed with the reason. A page that hid its breadcrumbs gets no **Breadcrumbs** section. File pages kept in git that have an unpublished draft are deferred.

!!! tip
    You can close the panel while a run is going. When you open it again, it shows the run's progress.

#### 3. Edit the new sections
1. Open the page in the designer. The **Sections** list now starts with **Breadcrumbs** and the heading section, listed by its text with an H1 icon. The preview shows *Home / Our story*.
   ![Sections after the move: Breadcrumbs, Our story (heading), Text](VCST-7110-shots/06-designer-after.png)
2. Click the heading section and change **Heading** (example: *Our story since 2009*). The preview follows.
3. Click the eye on **Breadcrumbs** to hide them. Edit, move or hide either section like any other, then save and publish as usual.
   ![The heading typed in the Heading field, the preview following, Breadcrumbs hidden](VCST-7110-shots/07-edit-and-hide.png)

A new page made in the designer already starts with a **Breadcrumbs** section.

#### 4. Roll back the move
1. In **Move page settings**, click **Roll back**. The confirmation counts the documents to restore, the published pages among them, and the documents that will be left as they are. Click **Confirm**.
   ![Confirmation: Roll back the move? Documents to restore: 20 … Documents that will be left as they are: 0.](VCST-7110-shots/08-rollback-confirm.png)
2. The panel reads **The move is rolled back.** with **Restored** and the other totals.
   ![The move is rolled back: Restored 20, Published pages among them 12](VCST-7110-shots/09-rolled-back.png)

Pages not edited since the move go back exactly as they were. A page edited after the move keeps the edit and is left as it is; a page deleted or archived since is skipped. After a rollback, the move cannot be rolled back again.

Video: [VCST-7110 — Move Page Builder pages to Site Builder (film)](https://claude.ai/artifact/Ka78q9gvjgYU5h8GdLwAvE) · MP4: added after export.

Not documented: **an AI agent (MCP) running the move** — the run tested the admin screen and REST only · **git-connected stores** — the stand had no file page in git and no hand-assigned repository, so that path was checked only as a dry run that wrote nothing · **the storefront look** — not shown: the demo page had no breadcrumbs before the move, so there is no before/after to show · known Low issues, filed separately: VCST-7234 (the status call with the store id in another letter case reports the storefront as not ready), VCST-7235 (a page moved to another store after the move cannot be rolled back), VCST-7236 (screen details: a skipped page dropped from the next check, banner language until reload, a cut Result badge) · the run tested build 3.1004.0-pr-29-b8c8; the frames come from 3.1004.0-pr-29-aa87, captured for the film · a page archived and restored after a completed rollback stays converted (raised with the owner).
Verified on vcst_dev · run VCST-7110 GA check, 2026-12-08 · verdict PASS WITH NOTES · captured 2026-12-09 · versions capture

Sources: Page Builder template settings (`header`, "Page Header / H1") — vc-docs `platform/developer-guide/docs/Extensibility/cms-integrations/PageBuilder/schemas.md` · vc-module-site-builder#13 (`PageSettingsConverter.cs`, en.json `MIGRATION.*`) inside the integration build #29 · run files `reports/tickets/Sprint26-20/VCST-7110/vcst_dev/` (testing-checklist A1–A9, B1–B14, M1–M4, X1–X16) · kb KB-52DE79A1, KB-618170F8 · film capture log `test-results/docs/vcst-7110-film-v2/capture-log.json`. No VirtoOZ page covers the move yet (new feature).
