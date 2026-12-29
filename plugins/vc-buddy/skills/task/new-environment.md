# Setting up an empty environment

A one-time setup of a new environment whose database has no store yet. Rare: only on the operator's "Set this one
up", or for the environment created for a task (environment.md). Most tasks never read this file.

The sign: the storefront opens blank with an error in the console, its `/graphql` `pageContext(domain: …)` answers
null or a `NULL_REFERENCE` error, and `store-check.mjs` says `no-store`. The platform's database has catalogs but
no store, no currencies, no warehouse, no price lists and an empty search index.

Names used below: `<name>` is the environment's branch in `VirtoCommerce/vc-deploy-dev` (`vcst-…`, `vcptcore-…`), `<url>` the
platform (`https://<name>.govirto.com`), `<storefront>` its storefront (the `*-storefront.*` or `front-*` host in the
branch's `infra/environments.yml`).

## First choice: the demo store

The platform has a ready demo store, **B2B Sample Store**: the store `B2B-store`, currencies, warehouses with stock, and about two
hundred products with pictures and prices. With it steps 2 to 6, 8 and 10 are not needed. It is for a new environment
that nobody has filled: `<url>/api/platform/sampledata/state` answers `"Undefined"` (no sign-in needed) and
`store-check.mjs` says `no-store`. It is imported once and never over data somebody uses.

The yes to creating the environment covers all of this; for an environment that was there already, one question first:
"Наполнить <name> демо-магазином и завести входы для админа и покупателя?" Then, when `<url>/health` and `<storefront>` answer:

```
node "<plugin folder>/bin/env-fill.mjs" <url> <storefront>
```

A minute or two on a fast platform, so give it a long timeout. It sets a password of its own for the admin, imports the demo store, replaces the demo
buyers' known passwords, writes the storefront's address into the store, builds the search index and checks the result. It refuses
an environment somebody has already signed in to or filled, and changes nothing there.

- **`ok: true`:** hand it over ("The logins" below).
- **`reason` or `ok: false`:** run it once more, it goes on from where it stopped. The same again: "somebody has already set an admin
  password" or "already has a store" is not a new environment, so the long way below for what is missing; `indexErrors` with "already in
  progress" is step 9; `storefrontAnswers: false` is a storefront still being deployed: look again in ten minutes.

**The logins.** `credentials` is a file on the operator's computer with the two addresses, logins and passwords. Never open it, never
put its content into the chat, a ticket, a pull request or the notes: give its path, and open it for them when the app has a tool that
shows a file on this computer. "Среда готова: витрина <storefront>, админка <url>. Логины и пароли админа и покупателя в файле <path>, он только на твоём
компьютере." Whoever else needs in gets an account of their own from the operator.

Everything else in this file is the long way: the demo store was refused or failed, the environment is partly filled, or
the task needs particular products. Those are added on top of the demo store with steps 2, 4 and 8.

## Who does what

| Through | What |
|---|---|
| A pull request into the environment's branch | the platform's configuration: MCP sign-in, the lock prefix |
| A person, in the back office | the first sign-in, currencies, the self-approval setting, building the search index when it is empty, accounts and passwords |
| The agent, with the platform's admin MCP tools | the store, its main warehouse, categories, products, pictures, stock and prices, checking what is still missing |

**What it asks of the operator.** Gather their steps instead of coming back for each: one message for the back office
(first sign-in, currencies, self-approval: steps 2 to 4, about ten minutes), one yes to everything the agent then puts in.
That yes names the store, the warehouse and how many products from which environment; it covers approving exactly those
changes with `approve_pending_change`, each after a clean dry run. A dry run that refuses something or shows more than
was named: a new question. Say what is ready now and what comes next at each stop.

For every step a person does, give the address and the values from this file, one line each, then wait for
"done". The addresses here are checked against the modules' code; a screen name taken from a tool's message is not,
so say where it came from. The agent never types a password and never creates an account; the script above makes the first two by itself.

Configuration changes go by pull request, the same way as a deployment (deploy.md, steps 2 to 4: the plugin's
clone of vc-deploy-dev, a `<KEY>-<env>-deployment` branch, the operator's yes, merged by the operator
as deploy.md, step 4 says), never by a direct commit; without push rights, the team message. The merge starts the branch's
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

Read the file first: a branch made from another environment may carry these lines already, renamed. Use the next free `<n>` when `Authorization__Resources__<n>` lines exist. Without the first two, signing in to the
admin tools ends in `invalid_target` ("One of the specified 'resource' parameters is invalid"). Without the prefix,
this platform takes the same Redis locks as every other environment without one, and its search indexing never
runs (step 9). One pull request for all of them.

### 2. The admin tools (agent, then the operator)

The platform's MCP server is `<url>/admin/mcp`. None connected for this environment: add it (part of the yes to setting this environment up)

```
claude mcp add --transport http --scope local vc-admin-<name> <url>/admin/mcp
```

A server added during a session cannot be signed in to from it. Write the task notes, then ask the operator to
restart Claude (or open a new session in the same folder; intake.md resumes the task there), type `/mcp`, choose
`vc-admin-<name>`, sign in with an admin account of this environment, and say when done. An environment nobody signed in to yet: they
first open `<url>`, sign in (with the logins file, or with the platform's documented first account, setting their own password); the demo
data they are offered there is the first choice above. The password is theirs: never ask for it, and one sent in the chat is not used. No admin account: "Ask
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
`approve_pending_change`, only what the operator's yes in the chat named ("What it asks of the operator"). Without it, give the change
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
| catalog | the existing virtual catalog `B2B-mixed`, by the id the options list; on a platform without catalogs, only a `name` (`Demo`), which creates a new empty one |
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

The storefront now opens. In a task, steps 8 to 11 only when its pages need products, prices or a signed-in buyer: say
which.

### 8. Products (agent)

`get_catalog_overview` with the store id says what there is.

**The catalog has products, the index none:** the storefront lists only what the search index holds, and a person builds
it: `<url>/#!/workspace/searchIndex`, tick **Product** and **Category**, **Build index**. Check with
`get_catalog_overview` (`in_search_index`). Products the agent adds reach the index by themselves, within a minute.

**No products:** demo products come from another test environment, the shared one the operator uses when it has them:

```
node "<plugin folder>/bin/demo-data.mjs" products <source url> --count 30
```

It takes whole categories with real pictures and prices and prints the folder, the categories and the pictures. `--query
"<words>"` aims it at what the task shows. Look at the category names before going on: they are what the operator sees;
odd ones, another `--query`. Then, each write with `dryRun` first:

1. `setup_catalog` with the content of `categories.json` and the id of the store's physical catalog.
2. `upload_product_image` per picture with `store_id`, `sku` and `image_file` from the output, several at a time.
3. `save_products` with `store_id` and `products_file: <folder>/products.json`; a plugin hook sends the rows, so never
   retype them. It needs the store's main warehouse (step 6). A missing price list is created on the way. After approval
   `get_job_status` until it ends; `find_products_not_for_sale` says what still keeps any from being bought.

The hook works only for a server named `vc-admin-…` (step 2) and only for these files.

### 9. When indexing does not run

"Indexation completed with errors … Indexation is already in progress" with nothing indexed, and `search_errors`
logging "the 'IndexationJob' lock is held by another run": the prefix of step 1 is missing. `restart_platform` does
not help: another environment holds the lock in the shared Redis. Add the prefix (step 1), wait for the redeploy,
and the person builds the index again.

### 10. Prices for products already there (agent)

Products of step 8 bring their prices. Products that were there before may show $0.00, with no cart. Copy the prices from an
environment that sells the same products:

```
node "<plugin folder>/bin/demo-data.mjs" prices <source url> --for <url>
```

It matches products by id, then by SKU, and says how many got a price; then `save_products` with that `products_file`,
as in step 8. The dry run names the price list the prices go into. Products the source has no price for stay without one:
say how many. Never make a price up. Another currency: `--currency EUR`; one the source barely covers is left out.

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
