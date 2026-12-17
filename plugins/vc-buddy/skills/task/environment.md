# The environment — backend, dev server, sign-in, settings

Used at the end of phase 2 (choosing the backend; earlier for a screenshot of an unclear spot), in phase 3 (the
settings and the "before" look) and in phase 5 (showing the result). No environment address ships in the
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
   plus "Another one". With nothing remembered, ask for the link of the test store's admin they use (it starts with
   `https://`); a storefront link is fine too, step 5 checks whether it answers as a backend and, when it does not,
   ask for the admin link. If they do not know it, give them a short message asking the developers which test environment to use
   and its link ([asking.md](asking.md), "A message for the team").
3. Remember the choice:
   ```
   node "<plugin folder>/bin/state.mjs" env-use <url>
   ```
   If it refuses the address (not an http or https link), ask again in plain words.
4. Once the worktree exists (phase 3, step 2), write `<worktree>/.env.local` with the Write tool, one line:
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
   one is remembered: "Use another environment", "Set this one up" ([new-environment.md](new-environment.md)), "Ask the team" (asking.md, the message
   names the environment and that it has no store).

Switching backends mid-task: repeat the steps above and restart the dev server.

Any environment whose storefront lists no products while its catalog has them, where the Search index screen
answers "Indexation is already in progress" and the platform's log (`search_errors` in its admin tools) says "the
'IndexationJob' lock is held by another run": the environments share one Redis, and a platform whose
`infra/environments.yml` `config` has no `DistributedLock__KeyPrefix` takes the same lock as every other one without
it. A restart does not help. The fix is `DistributedLock__KeyPrefix: <environment's branch name>` in that `config`,
by pull request ([new-environment.md](new-environment.md), "1. Configuration (pull request)"); after the redeploy a person
builds the index again.

## Certificates (before the worktree's first `yarn dev` or unit-test run)

The dev server serves https with a certificate authority kept in the folder's own `.certificates/`, and on every
start it tries to install that authority into the computer's trust store. Installing needs the operator's computer
password and a terminal, which a background run does not have. So the authority is made and trusted once, in the main
clone, by the operator (the `vc-buddy:setup` skill, "Local preview certificate"), and every worktree reuses it:

- `<repo>/.certificates/rootCA.pem` must exist. If it does not, run the `vc-buddy:setup` skill for that one step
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
