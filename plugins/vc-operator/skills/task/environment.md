# The environment — backend, dev server, sign-in, settings

Used from phase 3 (choosing the backend) and phase 5 (showing the result). No environment address ships in the
plugin, and none ever goes into a commit, a branch name, a PR or a Jira ticket: vc-frontend and ai-tools are public.

## Choosing the backend (once per task, before the first run)

Asked once per task: a later part of a task in parts reuses the first part's choice and `.env.local`
(pull-request.md, "Parts stacked on each other").

`<plugin folder>` below is the plugin's folder, spelled out exactly as SKILL.md's commands show it.

1. Read what the operator used before:
   ```
   node "<plugin folder>/bin/state.mjs" env
   ```
   It prints a JSON list of addresses, the last used first.
2. Ask which backend this task should use: the remembered addresses as answers, the last one first and recommended,
   plus "Another one". With nothing remembered, ask for the address of the backend they test on (a link that starts
   with `https://`). If they do not know it, that is a missing access: give them the developers' message
   ([asking.md](asking.md)).
3. Remember the choice:
   ```
   node "<plugin folder>/bin/state.mjs" env-use <url>
   ```
   If it refuses the address (not an http or https link), ask again in plain words.
4. Write `<worktree>/.env.local` with the Write tool, one line:
   ```
   APP_BACKEND_URL=<url>
   ```
   Git ignores this file; it never gets committed. Touch no other `.env*` file.
5. Check that the backend has a store the storefront can open:
   ```
   node "<plugin folder>/bin/store-check.mjs" <url>
   ```
   `ok`: go on. `unreachable`: the address is wrong or the environment is down; say so in one sentence and ask
   again. `no-store`: an empty environment (a new one whose database has no store yet); the storefront would only
   show an error. Tell the operator that in one sentence and ask, with "Use another environment" recommended when
   one is remembered: "Use another environment", "Set this one up" (below), "Ask the team" (asking.md, the message
   names the environment and that it has no store).

Switching backends mid-task: repeat the steps above and restart the dev server.

## Setting up an empty environment

Only on the operator's "Set this one up". The platform's own admin tools create the store: its MCP server at
`<url>/admin/mcp`, whose store-setup tools come from the Store module (catalog, payment and tax modules add their parts); the operator signs in with an account that may change that platform's settings.

1. **The tools.** A connected MCP server whose address is `<url>/admin/mcp` has tools such as
   `get_store_setup_options` and `create_configured_store`. None: ask "Add this environment's admin tools to Claude
   Code?" and on a yes run `claude mcp add --transport http --scope local vc-admin-<host's first label> <url>/admin/mcp`
   (one server per environment, private to the operator in this folder). A server added during a session cannot be
   signed in to from it: write the task notes, then ask the operator to restart Claude (or open a new session in the
   same folder; intake.md resumes the task there), type `/mcp`, choose that server, sign in with an admin account of
   this environment, and say when done. No admin account: "Ask the team" instead.
   A sign-in that ends in `invalid_target` ("One of the specified 'resource' parameters is invalid") means the
   platform does not list its own `/admin/mcp` among the resources it signs in for: its configuration (the
   environment's `infra/environments.yml` in vc-deploy-dev) lacks `Authorization__Resources__<n>: <url>/admin/mcp`
   and `MCP__PublicOrigin: <url>`. Offer to fix it by a pull request into the environment's branch, the same way
   as a deployment (deploy.md, steps 2 to 5: the plugin's clone of vc-deploy-dev, a `<KEY>-<env>-deployment`
   branch, the operator's yes, merged by the operator on GitHub or by the team), with those lines added to the
   platform's `config` in `infra/environments.yml`; without push rights, the team message.
   The same pull request adds `DistributedLock__KeyPrefix: <name>` when the platform's `config` has none: the
   environments share one Redis, and without a prefix this platform's locks collide with another environment's, so
   its search indexing never runs (step 6).
2. **What the store should be.** When the address is `https://<name>.govirto.com`, the environment's branch
   `<name>` in `VirtoCommerce/vc-deploy-dev` names it: `VirtoCommerce__Stores__DefaultStore` in
   `infra/environments.yml` is the store id, and the storefront host from the same file is its address. Otherwise
   ask the operator for the store id the team uses (usually `B2B-store`).
3. **What a person does first, in the back office.** The setup tools refuse a store whose currencies the platform
   lacks, and an empty platform has none. Currencies live on the Commerce core module's card: **Modules → Installed
   → Commerce core module → the Currencies widget**, which opens the list (there is no menu item for them). Give the
   operator the values to enter, per currency: code (`USD`), name (`US Dollar`), primary (on for the default one
   only), exchange rate `1`, symbol (`$`); custom formatting and rounding left as they are. A working environment's
   store shows its currencies (`store { availableCurrencies { code symbol exchangeRate } }` on its `/graphql`).
4. **Approvals.** The store and warehouse tools submit each change for approval. By default nobody approves their own
   change: the MCP module's platform setting `MCP.Approval.AllowSelfApproval` (back-office **Settings → MCP →
   Approval → Allow self-approval**, off by default, no restart) lets the operator approve their own, when their
   account has `mcp:approve`. Approve with `approve_pending_change` only after the operator's explicit yes in the chat
   to that change id; otherwise name the change ids and the Agent approvals screen the tool's message gives.
5. **Set it up**, each step a dry run first, its result and `missing_after` findings shown to the operator in product
   terms, then submitted on a yes:
   - `get_store_setup_options`, then `create_configured_store`: the id and storefront address from step 2;
     languages and currencies from the options; an existing catalog from the options (such as `B2B-mixed`) over a
     new empty one; payment, shipping and tax methods from the options (a test payment method, a fixed shipping rate,
     a fixed tax rate). When another environment's admin tools are connected, its store of the same id is the
     template (`get_store`): copy what this platform's options allow.
   - `set_up_fulfillment_center` with `link: main`: a main warehouse for the store, the template's main center's
     address when there is one.
   - `get_store_readiness_report`: what still blocks opening the store.
6. **Products: the search index.** The storefront lists only what the search index holds. A person rebuilds it:
   `<url>/#!/workspace/searchIndex`, tick **Product**, **Build index**. `get_catalog_overview` with the store id shows
   the indexed count. "Indexation is already in progress" with nothing indexed, and `search_errors` logging
   "Indexation skipped: the 'IndexationJob' lock is held by another run", is the lock collision of step 1: restarting
   the platform does not help; the prefix in the configuration does (the platform redeploys after the merge), then
   the person builds the index again.
7. **Prices.** Prices come from price lists in the store's currencies, each assigned to the store or its catalog, at
   `<url>/#!/workspace/pricing` (**Price lists**, **Price list assignments**); a new price list holds no prices.
   When another environment sells the same products (same product ids on both storefronts' `/graphql`
   `products(productIds: …)`; SKUs may differ), offer to copy its prices: read them per currency from that
   storefront, then `save_products` with rows `{ sku: <this environment's SKU>, price: { list, sale?, currency? } }`,
   a dry run first; the rows go inline (the file form needs a client hook). Prices it lacks in a currency: ask
   whether to convert from another currency or leave them out. Until then the storefront shows $0.00 and no cart.
8. **What stays with a person.** Accounts and passwords: the admin tools have no such tool, and the agent never
   sets a password. A storefront buyer registers on the storefront (`<storefront>/sign-up` creates the contact and
   its account in the store), or a person adds one at `<url>/#!/workspace/customers` (a new Contact, then its
   account in the store). Back-office users are under Admin Shell → Security → Users (open it through
   `<url>/apps/admin-shell/#/security`). The platform's `admin` has no buyer contact: signed in to the storefront
   with it, a reload lands on the 403 page.
9. **Check again** with `store-check.mjs` until it says `ok`, then open the storefront and go on with the task.
   A request for `themeSnapshot` answered 400 in the console is the theme asking for a field this platform does not
   have; the page works without it. Products and prices matter only when the task's pages show them: say which of
   steps 6 and 7 the task needs.

## Certificates (before the worktree's first `yarn dev` or unit-test run)

The dev server serves https with a certificate authority kept in the folder's own `.certificates/`, and on every
start it tries to install that authority into the computer's trust store. Installing needs the operator's computer
password and a terminal, which a background run does not have. So the authority is made and trusted once, in the main
clone, by the operator (the `vc-operator:setup` skill, "Local preview certificate"), and every worktree reuses it:

- `<repo>/.certificates/rootCA.pem` must exist. If it does not, run the `vc-operator:setup` skill for that one step
  first.
- Copy the whole folder (authority and certificate together, never one file alone) into the worktree before its
  first run: `cp -R <repo>/.certificates <repo>/.claude/worktrees/<KEY>/.certificates`.
- **Every `yarn` command in a task worktree** (install, scripts such as `check-locales`, unit tests, the dev server,
  Storybook) starts with `TRUST_STORES=none`, from the first call. The authority is already trusted, so this only
  skips the re-install that would wait for a password; without it a script can fail on the certificate tool. It is
  the repository's own practice for worktrees, not a workaround.
- If you have to mention this to the operator, say only: "a one-time step so the local preview opens in the
  browser". No word about certificates, secure connections or trust.

## Dev server, one per worktree

- Port: the first free one from 3100 upward. Start it in the background (the Bash tool's background mode) with
  `--strictPort`, so a busy port fails at once instead of moving silently:
  ```
  cd <repo>/.claude/worktrees/<KEY> && TRUST_STORES=none yarn dev --port 3100 --strictPort
  ```
  If the output says the port is in use, try 3101, then 3102, and so on. Wait until the output shows the local
  address, then use `https://localhost:<port>`. Write the port into the task notes.
- Reuse the same server for the whole task. If it stopped, start it again on the same port. Restart it after
  changing `.env.local` or installing dependencies.
- A failure in its output (a build error, the backend unreachable) is yours to fix or explain; tell the operator only
  what it means for them, in one sentence ("The test store does not answer right now; I'll try again in a few
  minutes.").
- Stop it when the task is finished (SKILL.md, "Finishing").

## The browser pane

Open a page for the operator with the browser pane's `preview_start` tool given the `url` (it opens the pane; no
launch configuration is needed) when the pane is not open yet, and with `navigate` when it is.

If the pane refuses the dev server's certificate (a privacy or security warning instead of the page): never click
past the warning and never switch to `http`. Treat it as a missing access per [asking.md](asking.md): tell the operator
plainly that the preview is not trusted on their computer yet, and give them a ready message for the developers.

## Signing in

You never type a password. When a page needs a signed-in user, open it in the browser pane (above) and ask: "Please sign in
here with the test account you use for this store, then tell me." The pane keeps the sign-in for later runs on the
same environment. A role the task needs (for example a B2B organization admin) that their account does not have is a
missing access: ask for it with the developers' message ([asking.md](asking.md)); never fake the role in the code.

## Environment settings

When the feature is invisible without a store or module setting:

1. Explain in one or two plain sentences what you will switch, where, and why, and that the environment is shared
   when it is: "To show the new filter I need to turn on 'Product filters' in the test store's settings. Other people
   use this store too, so I'll ask you to switch it back when we're done. May I?"
2. Change it **only after a yes**, and change nothing else. Use the platform's tools when they are connected,
   otherwise the platform's admin pages in the browser pane (opened and signed in as above).
3. Write what you changed and its old value into the task notes.
4. Switching it back is asked at the end of the task (SKILL.md, "Finishing").

A setting you are not allowed to change (no rights, or the operator says no) is a missing access, not a reason to
fake the setting in the code. If the feature depends on a setting, the PR's **Settings** section names it and its
default.
