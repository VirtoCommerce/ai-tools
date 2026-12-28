## Documentation — VCST-7308: A clearer product configurator, with long option lists you can search

### What's new
The product configurator on the product page has a new look. A section with many options now shows them as a table: you can search it, filter it by the options' properties, and sort it by any column. Every section is numbered, the price block lists what is still missing and takes you there, and on a phone a bar at the bottom shows the status and the price.
Shipped in: vc-theme-b2b-vue@2.66.0-pr-2780-8da7-8da7f2bf, VirtoCommerce.XCart@3.1052.0-pr-162-792c

### How to set it up
Nothing to set up on the storefront. The configurator shows the sections and options of the product's configuration, made in the Backoffice on the **Product configuration** blade.
The filter groups come from the option products' properties (here **Brand**, **Rim** and **Size**), plus **Price**.

### How it works

#### Find an option in a long list

**1.** Open a configurable product. The **Tyres** section has 20 options, so it shows them as a table.

**2.** Type in **Search by name, brand or size**. The table keeps only the matching rows.

![Search narrows the Tyres table](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-01-search.png)

**3.** Click a row to pick that tyre. **Total** in **Price and delivery** changes at once: an included tyre gives $450 + $550 = $1,000.

![The picked tyre and the new total](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-02-pick.png)

**4.** Clear the search and click **Filters**. Each value shows how many options have it.

![Filters with a count for each value](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-03-filters.png)

**5.** Tick **Virto Road** and click **Apply**. A chip shows the filter, and **Filters** shows how many are on. The tyre you picked stays in the list even though it does not match.

![The brand filter applied as a chip](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-04-applied.png)

**6.** Click a column header to sort, here **Price**. Click it again to reverse the order. The filter stays on.

![Tyres sorted by price, highest first](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-05-sorted.png)

![Walkthrough: search, pick, filter, sort](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-long-list.gif)

#### Build a kit

**1.** Open the rider kit. Short sections show their options as tiles: a tile shows a sale price with the old price struck out, or a fixed quantity such as **· 2 pcs**. **Frame colour** is a row of small buttons. An optional section ends with **None**.

![Tiles with a sale price and a fixed quantity](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-06-tiles.png)

**2.** Pick **Quad-lock handlebar mount** in **Phone mount**. A required **Mount adapter** section appears, and the sections after it are numbered again. **Before you add to cart** in the price block lists it, and **Add to cart** stays off until it is chosen.

![The adapter section appears and the price block lists it](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-07-adapter.png)

**3.** Click **Check it out**. The page scrolls to **Mount adapter** and highlights it.

**4.** Pick **Stem adapter**. The list in the price block goes away and **Add to cart** turns on. **Total** is $571.00.

![The kit is ready to add](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-08-ready.png)

**5.** Type a name in **Name on the frame**. The counter shows the characters used, here **4 / 20**. A text you clear, or a text of spaces only, is not added to the configuration.

![The text section with its counter](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-09-text.png)

**6.** Click **Add to cart**, then open **Cart**. The kit is one line at $571.00, the same as on the product page. **Components list** shows every choice.

![The cart line and its components](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-10-cart.png)

![Walkthrough: tiles, adapter, text, cart](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-kit.gif)

#### On a phone

**1.** A long list shows compact rows. **Filters** opens a side panel with the same groups and counts.

![Rows and the Filters panel on a phone](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-11-phone-filters.png)

**2.** A bar at the bottom shows the status, such as **1 required option left** or **Ready**, the price, and **Add to cart**. Tap **Details** to see the base price, the options and the total.

![The status bar and Details on a phone](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-12-phone-bar.png)

![Walkthrough on a phone](../../tickets/Sprint26-20/VCST-7308/vcst_aifactoryilya/docs/vcst-7308-phone.gif)

Video: [VCST-7308 — Product configurator: long option lists (film)](https://claude.ai/artifact/MSdseWP9tfnubM2jKLFffz)

Not documented: **Reset filters** clears the filters but keeps the search text (open question to the product owner); file upload in a file section (not available on the test stand); a quantity you can change inside an option, and a price per piece (not in this change); whether a required section should preselect an extra-cost option (open question to the product owner).
Verified on vcst_aifactoryilya · run VCST-7308 of 2026-12-17 · verdict PASS WITH NOTES · captured 2026-12-18 · versions run

Sources: https://github.com/virtocommerce/vc-docs/blob/main/storefront/user-guide/docs/shopping/products-purchase-options.md · https://github.com/virtocommerce/vc-docs/blob/main/platform/user-guide/docs/catalog/managing-product-configurations.md · kb KB-665AEFB6, KB-0C163966
