# Setting up an empty environment

A one-time setup of a new environment whose database has no store yet (`store-check.mjs` says `no-store`). Rare:
only on the operator's "Set this one up" (environment.md). Most tasks never read this file.

`<url>` is the platform (`https://<name>.govirto.com`), `<storefront>` its storefront, `<name>` the environment's
branch in `VirtoCommerce/vc-deploy-dev`.

## Who does what

| Through | What |
|---|---|
| The agent, with the platform's admin MCP tools | the store, its main warehouse, the readiness report, copying prices, a platform restart |
| A person, in the back office | currencies, the self-approval setting, rebuilding the search index, price lists and their assignments, accounts and passwords |
| A pull request into the environment's branch | the platform's configuration: MCP sign-in, the lock prefix |

For every step a person does, give the screen's address and what to do there in one line each, then wait for
"done". Give an address only when it is checked (this file, the module's code); a screen name taken from a tool's
message is not. The agent never types a password and never creates an account.

Configuration changes go by pull request, the same way as a deployment (deploy.md, steps 2 to 5: the plugin's
clone of vc-deploy-dev, a `<KEY>-<env>-deployment` branch, the operator's yes, merged by the operator on GitHub or
by the team), never by a direct commit; without push rights, the team message. The platform redeploys after the
merge.

## Steps

1. **Configuration** (pull request). The platform's `config` in `infra/environments.yml` needs, when missing:
   - `Authorization__Resources__<n>: <url>/admin/mcp` and `MCP__PublicOrigin: <url>`. Without them, signing in to
     the admin tools ends in `invalid_target` ("One of the specified 'resource' parameters is invalid").
   - `DistributedLock__KeyPrefix: <name>`. The environments share one Redis; without a prefix this platform's locks
     collide with another environment's, and its search indexing never runs (step 7).

   Both go in one pull request, before anything else when the file lacks them.
2. **The admin tools** (agent). A connected MCP server at `<url>/admin/mcp` has tools such as
   `get_store_setup_options`. None: ask "Add this environment's admin tools to Claude Code?" and on a yes run
   `claude mcp add --transport http --scope local vc-admin-<name> <url>/admin/mcp`. A server added during a session
   cannot be signed in to from it: write the task notes, then ask the operator to restart Claude (or open a new
   session in the same folder; intake.md resumes the task there), type `/mcp`, choose the server, sign in with an
   admin account of this environment, and say when done. No admin account: "Ask the team".
3. **What the store should be** (agent). `VirtoCommerce__Stores__DefaultStore` in the branch's
   `infra/environments.yml` is the store id, and the storefront host there is its address. Otherwise ask the
   operator (usually `B2B-store`).
4. **Currencies and approvals** (person).
   - Currencies: the store tools refuse a currency the platform lacks, and an empty platform has none. **Modules →
     Installed → Commerce core module → the Currencies widget** (no menu item). Per currency: code (`USD`), name
     (`US Dollar`), primary on for the default one only, exchange rate `1`, symbol (`$`); the rest as it is. A
     working environment's store shows its currencies (`store { availableCurrencies { code symbol } }` on its
     `/graphql`).
   - Approvals: every change the tools make waits for approval, and by default nobody approves their own.
     **Settings → MCP → Approval → Allow self-approval** (`MCP.Approval.AllowSelfApproval`, no restart) lets an
     account with `mcp:approve` approve its own. Approve with `approve_pending_change` only after the operator's
     yes in the chat to that change id; otherwise name the change ids and the Agent approvals screen the tool's
     message gives.
5. **The store** (agent), each a dry run first, its changes and `missing_after` shown in product terms, submitted
   on a yes:
   - `get_store_setup_options`, then `create_configured_store`: the id and address from step 3; languages and
     currencies from the options; an existing catalog (such as `B2B-mixed`) over a new empty one; a test payment
     method, a fixed shipping rate, a fixed tax rate. Another environment's store of the same id, when its admin
     tools are connected, is the template (`get_store`).
   - `set_up_fulfillment_center` with `link: main`, the template's main center's address when there is one.
6. **Check** (agent). `store-check.mjs` until it says `ok`, then open the storefront. A request for `themeSnapshot`
   answered 400 in the console is the theme asking for a field this platform lacks; the page works.

The storefront now opens. Steps 7 to 9 only when the task's pages need products, prices or a signed-in buyer: say
which.

7. **Products** (person). The storefront lists only what the search index holds: `<url>/#!/workspace/searchIndex`,
   tick **Product**, **Build index**. `get_catalog_overview` shows the indexed count. "Indexation is already in
   progress" with nothing indexed, and `search_errors` logging "the 'IndexationJob' lock is held by another run",
   is the missing prefix of step 1: a restart does not help.
8. **Prices** (person, then agent). A person creates price lists in the store's currencies and assigns them to the
   store or its catalog: `<url>/#!/workspace/pricing`, **Price lists** and **Price list assignments**. A new price
   list holds no prices. When another environment sells the same products (same product ids on both storefronts'
   `/graphql` `products(productIds: …)`; SKUs may differ), offer to copy its prices: read them per currency from
   that storefront, then `save_products` with rows `{ sku: <this environment's SKU>, price: { list, sale?,
   currency? } }`, inline (the file form needs a client hook), a dry run first. Prices it lacks in a currency: ask
   whether to convert from another currency or leave them out.
9. **A buyer** (person). A buyer registers at `<storefront>/sign-up`, which creates the contact and its account in
   the store; or a person adds a Contact and its account at `<url>/#!/workspace/customers`. The platform's `admin`
   has no buyer contact: signed in to the storefront with it, a reload lands on the 403 page. Back-office users:
   Admin Shell → Security → Users (open `<url>/apps/admin-shell/#/security`).

`get_store_readiness_report` lists what still keeps the store from opening to customers; a test environment
rarely needs it open.
