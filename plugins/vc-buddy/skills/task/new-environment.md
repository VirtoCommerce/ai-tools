# Setting up an empty environment

A one-time setup of a new environment whose database has no store yet. Rare: only on the operator's "Set this one
up", or for the environment created for a task (environment.md). Most tasks never read this file.

The sign: the storefront opens blank with an error in the console, its `/graphql` `pageContext(domain: …)` answers
null or a `NULL_REFERENCE` error, and `store-check.mjs` says `no-store`. The platform's database has catalogs but
no store, no currencies, no warehouse, no price lists and an empty search index.

Names used below: `<name>` is the environment's branch in `VirtoCommerce/vc-deploy-dev` (`vcst-…`, `vcptcore-…`), `<url>` the
platform (`https://<name>.govirto.com`), `<storefront>` its storefront (the `*-storefront.*` or `front-*` host in the
branch's `infra/environments.yml`).

## Who does what

| Through | What |
|---|---|
| A pull request into the environment's branch | the platform's configuration: MCP sign-in, the lock prefix |
| A person, in the back office | currencies, the self-approval setting, rebuilding the search index, price lists and their assignments, accounts and passwords |
| The agent, with the platform's admin MCP tools | the store, its main warehouse, copying prices, checking what is still missing |

For every step a person does, give the address and the values from this file, one line each, then wait for
"done". The addresses here are checked against the modules' code; a screen name taken from a tool's message is not,
so say where it came from. The agent never types a password and never creates an account.

Configuration changes go by pull request, the same way as a deployment (deploy.md, steps 2 to 4: the plugin's
clone of vc-deploy-dev, a `<KEY>-<env>-deployment` branch, the operator's yes, merged by the operator on GitHub or
by the team; whether they merge it, from `node "<plugin folder>/bin/state.mjs" deploy-merges`, as there is no plan), never by a direct commit; without push rights, the team message. The merge starts the branch's
"Cloud infra deployment" workflow, which redeploys the platform in a few minutes: wait for the run to succeed and
`<url>/health` to answer 200 several times in a row.

## Steps

### 1. Configuration (pull request)

In `infra/environments.yml`, under `platform: config:` (next to the other `Authorization__…` lines), add what is
missing:

```yaml
      # Admin MCP sign-in: the platform's own /admin/mcp is a resource it issues tokens for.
      Authorization__Resources__0: <url>/admin/mcp
      MCP__PublicOrigin: <url>
      # Redis is shared between environments: keep this one's locks (indexation and others) apart.
      DistributedLock__KeyPrefix: <name>
```

Use the next free `<n>` when `Authorization__Resources__<n>` lines exist. Without the first two, signing in to the
admin tools ends in `invalid_target` ("One of the specified 'resource' parameters is invalid"). Without the prefix,
this platform takes the same Redis locks as every other environment without one, and its search indexing never
runs (step 9). One pull request for all of them.

### 2. The admin tools (agent, then the operator)

The platform's MCP server is `<url>/admin/mcp`. None connected for this environment: ask "Add this environment's
admin tools to Claude Code?" and on a yes run

```
claude mcp add --transport http --scope local vc-admin-<name> <url>/admin/mcp
```

A server added during a session cannot be signed in to from it. Write the task notes, then ask the operator to
restart Claude (or open a new session in the same folder; intake.md resumes the task there), type `/mcp`, choose
`vc-admin-<name>`, sign in with an admin account of this environment, and say when done. No admin account: "Ask
the team".

### 3. Currencies (person)

The store tools refuse a currency the platform lacks, and an empty platform has none. In the back office (`<url>`):
**Modules → Installed → Commerce core module**, then the **Currencies** widget on its card (no menu item); **Add**
per currency:

| Field | USD | EUR |
|---|---|---|
| Code | `USD` | `EUR` |
| Name | US Dollar | Euro |
| Primary | on | off |
| Exchange rate | 1 | 1 |
| Symbol | `$` | `€` |
| Custom formatting, rounding | as they are | as they are |

A working environment shows its store's currencies: `store(storeId: "B2B-store") { availableCurrencies { code
symbol exchangeRate } }` on its `/graphql`.

### 4. Self-approval (person)

Every change the admin tools make waits in Agent approvals, and by default nobody approves their own. In the back
office: **Settings → MCP → Approval → Allow self-approval** on (`MCP.Approval.AllowSelfApproval`, no restart). The
account needs `mcp:approve` (an administrator has it). Then the agent approves each change with
`approve_pending_change`, only after the operator's yes in the chat to that change id. Without it, give the change
ids; the tools' message names the screen (Admin Shell → Configuration → AI agents (MCP) → Agent approvals, at
`<url>/apps/admin-shell/`).

### 5. The store (agent)

The store id is `VirtoCommerce__Stores__DefaultStore` in the branch's `infra/environments.yml` (usually
`B2B-store`); ask the operator when it is missing. `get_store_setup_options` lists what this platform offers; when
another environment's admin tools are connected, its store of the same id (`get_store`) is the template. Then
`create_configured_store` with `dryRun`, show the changes and `missing_after` in product terms, submit on a yes:

| Section | Value |
|---|---|
| basics | name = the store id; languages `en-US`, `de-DE`, `fr-FR` (those the options list); default currency `USD`, currencies `USD`, `EUR`; url `<storefront>`; email `noreply@mail.com`; country `USA` |
| catalog | the existing virtual catalog `B2B-mixed`, by the id the options list (not a new empty one) |
| settings | `Stores.IsSpa` true, `Stores.SeoLinksType` Long, `Quotes.EnableQuotes` true, `Customer.ContactDefaultStatus` Approved, `Frontend.CatalogMenuLinkListName` catalog-menu, `Frontend.PageTitleDivider` `\|` |
| payment | `DefaultManualPaymentMethod`, `AuthorizeNetPaymentMethod` |
| shipping | `FixedRate` (Ground 10, Air 50), `BuyOnlinePickupInStore` |
| tax | `FixedRate`, rate 2 |

`Customer.ContactDefaultStatus` Approved lets a buyer who signs up on the storefront shop at once (step 11).

### 6. Main warehouse (agent)

`set_up_fulfillment_center` with `store_id`, `link: main`, `dryRun` first. Center: name `Main Warehouse`, a
description, an address (line1, city, region, postal code, country `USA`, phone); the template's main center's
address when there is one.

### 7. Check (agent)

`store-check.mjs <url>` until it says `ok`, then open `<storefront>`: the home page, the header with `USD · EN`, the
sign-in form. A request for `themeSnapshot` answered 400 in the console is the theme asking for a field this
platform lacks; the page works.

The storefront now opens. Steps 8 to 11 only when the task's pages need products, prices or a signed-in buyer: say
which.

### 8. Products in the search index (person)

The storefront lists only what the search index holds. `<url>/#!/workspace/searchIndex`: tick **Product** (and
**Category**), **Build index**. The agent checks with `get_catalog_overview` and the store id (`in_search_index`),
or `products(storeId: …, first: 1) { totalCount }` on `<url>/graphql`.

### 9. When indexing does not run

"Indexation completed with errors … Indexation is already in progress" with nothing indexed, and `search_errors`
logging "the 'IndexationJob' lock is held by another run": the prefix of step 1 is missing. `restart_platform` does
not help: another environment holds the lock in the shared Redis. Add the prefix (step 1), wait for the redeploy,
and the person builds the index again.

### 10. Prices (person, then agent)

A price list holds prices in one currency and reaches the storefront only once assigned. At
`<url>/#!/workspace/pricing`:

- **Price lists → Add**: Name (`usd`), Currency (`USD`).
- **Price list assignments → Add**: Assignment name, Price list (`usd`), Store (the store) or Catalog (`B2B-mixed`),
  Priority `0`, no conditions and no dates, so every buyer gets it.

A new price list is empty, and the storefront shows $0.00 with no cart until it has prices. When another
environment sells the same products, offer to copy its prices (the agent):

1. Read this storefront's products: `products(storeId, cultureName: "en-US", currencyCode: "USD", first: 50,
   after: "<offset>") { totalCount items { id code } }` on `<url>/graphql`.
2. Read the same ids on the other environment (`vcst-qa` held the most):
   `products(…, currencyCode: "USD", productIds: [...]) { items { id price { list { amount } sale { amount } } } }`.
   Product ids match between environments copied from the same data; SKUs (`code`) may not. A script calling
   `/graphql` needs a `user-agent` header such as `curl/8.5.0`: the default one of Python's urllib gets 403.
3. `save_products` with the store id and rows `{ "sku": "<this environment's code>", "price": { "list": …, "sale":
   … } }` (sale only when below list; `"currency": "EUR"` for another currency), sent inline (the file form needs
   a client hook), `expected_count`, `dryRun` first. The dry run names the price list the prices go into. After
   approval, `get_job_status` follows the job.

Products the other environment has no price for stay without one. A currency it barely covers: ask whether to
convert from another currency or leave it out.

### 11. A buyer (person)

A buyer registers at `<storefront>/sign-up`, which creates the contact and its account in the store (approved at
once, step 5). Or a person adds one at `<url>/#!/workspace/customers`: **Add → Contact**, name and email, save; then,
on the contact, the **Accounts** widget → **Add** → pick the store → the new account: login, email, password. The contact: status **Approved**. The account: status **Approved**, **Validated** on, and **Is administrator**
only when the buyer should manage the organization. A contact without an account in the store, or one left unapproved or
unvalidated, cannot sign in to the storefront. The platform's `admin` has no buyer contact: signed in to the storefront with it, a
reload lands on the 403 page; sign out or use a private window. Back-office users: Admin Shell → Security → Users
(open `<url>/apps/admin-shell/#/security`).

## What is left open

`get_store_readiness_report` with the store id lists what still keeps the store from opening to customers (closed
store, a currency without a price list); a test environment rarely needs it open. Tell the operator what was done
and what was left, with the environment's links.
