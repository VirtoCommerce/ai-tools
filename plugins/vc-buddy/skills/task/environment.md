# The environment — backend, dev server, sign-in, settings

Used at the end of phase 2 (choosing the backend; earlier for a screenshot of an unclear spot), in phase 3 (the
settings and the "before" look) and in phase 5 (showing the result). No environment address ships in the
plugin, and none ever goes into a commit, a branch name, a PR or a Jira ticket: vc-frontend and ai-tools are public.

## Choosing the backend (once per task, before the first run)

Yours to choose, once per task: a later part of a task in parts reuses the first part's choice and `.env.local`
(pull-request.md, "Parts stacked on each other").

`<plugin folder>` below is the plugin's folder, spelled out exactly as SKILL.md's commands show it.

1. Read what the operator used before:
   ```
   node "<plugin folder>/bin/state.mjs" env
   ```
   It prints a JSON list of addresses, the last used first.
2. Take the last used address and say it in one line ("Работаю с той же средой, что в прошлый раз: <its name>"); the
   operator can name another at any time. With nothing remembered, ask for the link of the test store's admin they use (it starts with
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
   again; another remembered one that works: take it and say so. `no-store`: an empty environment (a new one whose database has no store yet); the storefront would only
   show an error. Tell the operator that in one sentence and ask, with "Use another environment" recommended when
   one is remembered: "Use another environment", "Set this one up" ([new-environment.md](new-environment.md)), "Ask the team" (asking.md, the message
   names the environment and that it has no store).

Switching backends mid-task: repeat the steps above and restart the dev server.

## An environment for this task

A test environment of its own is offered for every medium or large task, a storefront-only one included, and for every task
that changes a module: it will be deployed for others to look at, and on a shared environment builds of different tasks
replace each other. **Medium or large** means any of: a new page, block or feature; several pages or states; work in stages
or parts; a change to checkout, cart, sign-in or the shared components. A small one (a text, a colour, a spacing, one
control, a bug in one place) gets none: the local dev server against the chosen backend is enough. In doubt, offer it.

**The task never waits for it.** Planning, building, the show and the review go on with the dev server against the shared
backend from the first minute. It uses the project's paid capacity, so it is created only on the
operator's yes in the chat.

`node "<plugin folder>/bin/state.mjs" task-env <KEY>` prints the task's environment, or `null`. When there is one, use
it and ask nothing. A story's subtask uses the story's.

**Can it be created?** Settle this before offering, all of it read-only. The `vc-start:cloud` skill creates
environments: load it and follow its rules (the plan first, each code used once, never a second create). Needed: that
skill, its `portal_*` and `deploy_*` tools in this session, and `true` from
`gh api repos/VirtoCommerce/vc-deploy-dev --jq .permissions.push`: without a branch in vc-deploy-dev nothing can be
deployed to the environment. The two plans, `portal_plan` and
`deploy_new_env_plan`, are run in the session that creates it: their codes work only there. Anything missing or
refused (the limit is reached, no rights): one line, "Отдельную среду сейчас не создать (<why, in a few words>), беру
общую", and go on with the shared one. Never set up vc-start in the middle of a task, and never let this hold the task.

**What vc-start asks a developer, you answer:**

| Question | Answer |
|---|---|
| Name | suggest the ticket key in lower case without the dash: `VCST-1234` → `vcst1234`; the operator may change it (below). Taken and not in `task-env`: ask whether to use the existing one for this task; on a no, the same name with `b` at the end |
| Service plan, image, frontend version | its defaults; pass no `taskCode`, the key names the work and not a build |
| Cluster, when it lists several | the first one listed |
| Base | an existing `vcptcore-*` branch whose `infra/environments.yml` has one `FE:` theme line and one storefront host, `front-<branch>`: the most recently changed of those with a `DistributedLock__KeyPrefix` line, which the plan renames (without it the search index may never be built). None has one: the most recently changed, and new-environment.md, step 1, before it is filled. The plan refuses a file without that theme line |
| `modulesFrom` | the shared environment this task would otherwise use; when the plan refuses its modules, plan once more without it |

**Two short questions, in two places.** In the task, right after reading it (SKILL.md phase 2), once its size is clear, not saved for
the end of the planning: "Сделать для этой задачи отдельную тестовую среду? Назову vcptcore-vcst1234, можешь написать своё имя. Создам в
соседней сессии, задачу это не задержит. Рекомендую да." The options: "Yes", "Another name", "No, use the shared one". For a
small task it is not asked unless the operator brings it up; when it grows on the way, ask then. On a yes start the environment's session
([side-session.md](side-session.md), "The environment") and go on with the task.

**In the environment's session**, the plans and the yes to them: "Создаю vcptcore-vcst1234? Там будет только наша сборка.
Займёт платную мощность проекта (план B1), пока её не удалят; будет готова минут через 30–40." Under it, one line of details: the
platform image, the storefront version, the cluster, the base, the two addresses. The options: "Yes, create it", "Another
name", "No". That yes covers exactly the two plans shown. A plan that changed or expired (30 minutes) before it was used is
planned again and needs a new yes.

**The name:** 3 to 32 lower-case Latin letters and digits, starting with a letter; `vcptcore-` is added by itself. Theirs does
not fit ("Мой тест"): offer the nearest that does (`moytest`). Say that it cannot be changed after the environment is created.

**On a yes, in that session:**

1. `portal_create`, once. Then remember it at once, before it is healthy; the task's session finds it there:
   ```
   node "<plugin folder>/bin/state.mjs" task-env-use <KEY> <branch> <platform url> <storefront url>
   ```
   Do not `env-use` it: that list is offered to other tasks.
2. Look at `portal_status` every few minutes. `Healthy` (about 7 minutes): create the
   branch (`deploy_new_env_create`), then `deploy_env_status` until its runs end. The storefront's address starts to
   answer about 20 minutes after `Healthy`. Not healthy after 40 minutes: say so in one line and give the devops
   message ([asking.md](asking.md), "Who to go to").
   A theme run missing from `deploy_env_status` ten minutes after the branch was created: you may not start it, the
   developers message asks for it ("Cloud theme deployment" on that branch).
3. Check the store ("Choosing the backend", step 5). On `no-store` follow [new-environment.md](new-environment.md);
   this yes is its "Set this one up". A restart it asks for touches this session only.

**On a no**, or when it cannot be created, the shared environment stays, with one line in the deployment's
confirmation: "среда общая, сборку может заменить другая задача".

**Deleting it.** It uses capacity until it is deleted, and only a person can do that. Once the task's pull requests are
merged (finishing.md) or the task is dropped: "Среда vcptcore-vcst1234 больше не нужна. Удали её, пожалуйста,
на портале, https://portal.virtocommerce.cloud, раздел Environments, и скажи мне." They do not see it there or may not
delete it: the devops message. A merged module that still has to be checked after its release keeps the environment
until then. Only when they say it is deleted: when the task was tested here, `node "<plugin folder>/bin/test-stand.mjs" forget <KEY> --qa <ai-tools clone>`, then `node "<plugin folder>/bin/state.mjs" task-env-release <KEY>`, and take
the `Env:` line out of the notes. "Later" is a fine answer: the binding stays, and you remind them the next time they
ask about the task.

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
- Stop it when the task is finished (finishing.md).

## The browser pane

Open a page for the operator with the browser pane's `preview_start` tool given the `url` (it opens the pane; no
launch configuration is needed) when the pane is not open yet, and with `navigate` when it is.

If the pane refuses the dev server's certificate (a privacy or security warning instead of the page): never click
past the warning and never switch to `http`. Treat it as a missing access per [asking.md](asking.md): tell the operator
plainly that the preview is not trusted on their computer yet, and give them a ready message for the developers.

## Signing in

You never type a password. When a page needs a signed-in user, open it in the browser pane (above) and ask in the form of
asking.md, "When only they can do it": "Please sign in here with the test account you use for this store." The pane keeps the sign-in for later runs on the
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
4. Switching it back is asked at the end of the task (finishing.md).

A setting you are not allowed to change (no rights, or the operator says no) is a missing access, not a reason to
fake the setting in the code. If the feature depends on a setting, the PR's **Settings** section names it and its
default.
