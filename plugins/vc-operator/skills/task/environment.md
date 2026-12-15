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
2. **What the store should be.** When the address is `https://<name>.govirto.com`, the environment's branch
   `<name>` in `VirtoCommerce/vc-deploy-dev` names it: `VirtoCommerce__Stores__DefaultStore` in
   `infra/environments.yml` is the store id, and the storefront host from the same file is its address. Otherwise
   ask the operator for the store id the team uses (usually `B2B-store`).
3. **Set it up** with the setup tools: `get_store_setup_options` first, then `create_configured_store` with
   `dryRun` (basics with the id, the storefront address, languages and currencies the options list; an existing
   catalog the options list, such as `B2B-mixed`, over a new empty one; payment, shipping and tax methods the options
   list), then a fulfillment center. When another environment's admin tools are connected, its store of the same id
   is the template (`get_store`): copy what this platform's options allow. Show the operator what the dry run will
   create and its `missing_after` findings in product terms, and ask before submitting. Changes the server sends for
   approval wait for a user with the approval permission: give the operator the change ids and say who approves
   (the team, or themselves when their account may).
   What the tools cannot do, a person does in the back office (the tool's error or finding names the screen): an
   empty platform may lack currencies (Commerce core module, Currencies), and its search index may hold no products
   (Search index: rebuild). Give the operator that screen's link and what to do there in one line each, and wait.
4. **Check again** with `store-check.mjs` until it says `ok`, then go on with the task. An empty or unindexed
   catalog shows an empty storefront: say so; the task's pages may need products the team adds.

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
