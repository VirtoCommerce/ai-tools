# Putting the change on a test environment

Each test environment is a branch of `VirtoCommerce/vc-deploy-dev` (`vcst-qa`, `vcst-dev`, `vcptcore-qa1`, …). Its
`theme/artifact.json` names the storefront build and its `backend/packages.json` the platform's modules. A merged
change to that branch redeploys the environment. A deployment is a pull request into that branch, named
`<KEY>-<env>-deployment`, that pins the builds the task's pull requests' CI published. The flow never merges it,
and never commits to an environment branch directly, even when the operator has the rights: every change to an
environment, a build or its configuration, goes through such a pull request.

## When

Run `node "<plugin folder>/bin/deploy.mjs" plan --key <KEY> --notes <worktree>/.claude/tmp/task-notes.md` (read-only)
whenever a part's build may have changed: a PR opened, a push landed, CI finished, a review round ended. Offer the
deployment yourself when `ready` is true and one of these holds: the task has a module PR (nothing to see locally),
the PR is approved or waits for review, or the operator or a reviewer wants to try it. One line, with what, and the
environment only as a suggestion: "The builds are ready: put the FE part and the BE part (x-cart) on a test
environment? Last time it was vcst-qa." The task status ([task-status.md](task-status.md)) carries the same offer.

On request ("задеплой", "выкати на qa", "put it on the environment"), ask nothing that the plan answers:

- **Which task:** the current one, or the one they name. A session with no task yet (no worktree, nothing about a
  task in the conversation) has nothing to go on: say so plainly and ask, without guessing and without listing
  tickets or pull requests: "In this session we haven't worked on a task yet, so I can't tell what to put on the
  environment. Which task is it? A Jira link or a few words about it is enough." From a few words, find it yourself
  (their tickets in progress, their open pull requests) and check it by what it is about: "The new look of the
  product configurator, right?".
- **Which pull requests:** `plan` picks them. In a stack the top PR carries everything below it, so it goes alone;
  each module PR of the task goes with it; merged PRs reach the environment with their release; a `[DO NOT MERGE]`
  build, a closed PR and a repository with no build (the autotests) stay out. `skipped` says why for each.
- **Which environment, when the task has its own** (`ownEnvironment` true; environment.md, "An environment for this
  task"): that one, without asking. `plan` and `prepare` take it when `--env` is left out; pass `--own` with the
  story's and the other subtasks' keys, whose environment counts as this task's too. `withoutBranch`: it exists but
  has no branch yet; finish that step first, or use a shared one when the operator cannot wait. A `stop` saying that
  the environment belongs to another task is final: use this task's own or a shared one, and never release the other
  task's to get through.
- **Which environment, when it is a shared one: the operator's yes.** The environment is shared by the team, so putting a build
  there needs their yes for every task. Choose one yourself and ask about that one: the `suggested` one with where it comes
  from (`suggestedFrom`: this task's last deployment, the last one they chose, the backend they work against), or the
  first of the other `recent` ones. "Выкатить на vcst-qa, как в прошлый раз?" They can name another in their own words. An environment named in the request ("на qa") is their choice; still say it back in the
  confirmation. Then plan again with `--env <their choice>`: `alreadyThere` true means it already runs these
  builds; say so and stop.

## Before it goes: the environment itself

`plan --env` also looks at the environment (`environment`); pass `--own` with the story's and the other subtasks'
keys so their deployments count as this task's. Say what it finds in the confirmation, in plain words, never as a
list of fields:

- `down`: the storefront does not answer (`live` false) or the last deploy of the environment failed
  (`failedRuns`, each with its run). A deployment onto a broken environment shows nothing. Do not open one: tell the
  operator in one line ("the environment is broken right now, its last deploy failed") and give the devops message
  ([asking.md](asking.md), "Who to go to"). Offer another environment meanwhile. The task's own environment,
  created within the hour, is not broken but still starting: wait, its storefront's address answers last.
- `others` with an `overlap`: another task's deployment into this environment waits for its merge and sets the same
  storefront or modules. Whichever is merged last wins, and the other task's check breaks. Say whose work it is in
  plain words (its title, its link) and let the operator choose: another environment, or this one after that
  deployment is merged and checked. Others without an overlap change nothing here; say nothing about them.
- `replaces`: the environment runs another pull request's build (the storefront or a module) that this deployment
  replaces, someone's test in progress, maybe a sibling subtask's. Name it in the confirmation: "on vcst-qa the
  cart module is subtask 2's build now; this replaces it". When it is a sibling subtask's module, both cannot run at
  once: suggest one deployment for the story (prepare, step 3) or another environment.
- `sameModule`: two of the task's pull requests build the same module; one environment runs one of them. Deploy
  them in turn, or ask the developer side to stack one on the other.

`ready` is false while the environment is down or two builds of one module are picked.

## Before it goes: the modules and the storefront's backend packages

The storefront build was made for the modules in its `backend-packages.json`. What the plan finds, and what to do:

- `modulesBehind`, `platformBehind`: the environment runs older modules or an older platform than the storefront
  build needs (a PR's list is the PR merged with vc-frontend's dev, as CI builds it; a release's, the one at its
  tag). The environment catches up: prepare with `--align`, in the same deployment PR. Never deploy the storefront
  onto a mismatch without the operator's yes after hearing what will break.
- `frontendTypes`: a module PR of the task changes the GraphQL schema and the FE part does not know it: `notYet`
  (the FE part never took it), `stale` (the schema changed after the FE part last did). Put the module PR's build on
  a test environment (this deployment), point the FE worktree's `.env.local` `APP_BACKEND_URL` at it, run
  `yarn generate:graphql-types`, commit `chore(<KEY>): regenerate GraphQL types from <module> PR <number>` (the
  repository's commit format) and push. The storefront's
  `backend-packages.json` keeps listing releases: a PR build never goes there. Nothing listed means the FE part is
  in step with the module; say nothing about it.
- `taskModuleBehind`, or a change with `drop: true`: the task's module build is older than the storefront needs or
  the environment runs, because the module branch is behind its base. Bring the module branch up to date
  (pull-request.md, "Staying in sync"), let CI build again, then plan again. Do not deploy the older build.
- The environment runs a newer module than the storefront lists: nothing to do; refreshing the storefront's list is
  the release's job, not this task's.

## After the task is tested

The full test is [testing.md](testing.md). The team merges only once the whole task is tested (Jira says so), never because a part is approved. Then the
module goes first: the team merges and releases it (the release is theirs, not yours). Once the release is out,
put it on the environment (`prepare --release <ModuleId>=<version>`), and update the FE part to it: in its worktree
`node "<plugin folder>/bin/deploy.mjs" packages --file <worktree>/backend-packages.json --release
<ModuleId>=<version>`, regenerate the types against that environment, commit and push; then the FE part is merged.

## Steps

1. **Plan** as above, then with the chosen `--env` (the task's own environment: one plan is enough). `notBuilt`: wait for that PR's CI (phase 8 watches it) and plan again. `blockers`: failed
   checks, running checks or a conflict; fix or wait first, and say in one line why the deployment waits.
2. **Confirm** (when the questions before the work already gave the yes, only what goes where, in one line, and no
   question) in two or three lines, in plain words (asking.md, "How to talk"): what goes where (each PR as its
   part, "the FE part", "the BE part (x-cart)"), what `--align` raises and why ("the environment's cart module is
   older than the storefront needs"), and that the environment is shared: the build replaces what the team sees there
   until someone changes it; on `vcst-dev` the next merge into vc-frontend's dev replaces the storefront again. On
   the task's own environment say instead that only this task runs there. Ask
   "Open the deployment pull request?". Nothing is written before a yes.
3. **Prepare:** `node "<plugin folder>/bin/deploy.mjs" prepare --key <KEY> --env <their choice> --notes <task notes>
   [--align]`. Without `--pr` it deploys what plan picked, and it remembers a shared environment for the next suggestion.
   A new environment starts with the vc-frontend-next storefront: a module without a FE part needs vc-frontend there
   once, `--theme-url <the zip of vc-frontend's latest release>` together with its `--pr`.
   A story's subtasks go in one deployment: `--key <the story's key>` and every part the status names as `--pr`
   (the status recognises that one deployment for each subtask whose modules it pins). It reads GitHub and edits the plugin's own clone of
   vc-deploy-dev on a new local branch; its JSON says what it changed and what stands in the way:
   - `unsupported`: this environment sets that part another way (no `theme/artifact.json`, a platform build). Give the
     operator the devops message for that part ([asking.md](asking.md), "Who to go to").
   - `deploysOnPush` false for a part: the branch has no deploy workflow that runs on a merge; the pin lands but
     nothing redeploys. Tell the operator and give the devops message instead of opening the PR.
   - `reformatted`: the manifest's layout changed beyond the pin; say so in the PR body ("review with Hide
     whitespace").
4. **Open it** (`canPush` true): in the clone, `git add` the files the JSON lists, commit `<KEY>: deploy to <env>`,
   push the branch to origin, and open the pull request into `<env>` with title `<branch>` and a short body: one line
   per change (from → to, with the PR link), the ticket link, and "Revert when <KEY> is verified." Then the merge
   (the agent never merges): the operator does it, asked in the form of asking.md, "When only they can do it", with
   what the merge is for ("так серверная часть попадёт на тестовую среду"). First
   `node "<plugin folder>/bin/deploy.mjs" merge-way --pr <deployment PR url>` says what they will meet:
   - `plain`: the first line is only "влей", with the link.
   - `bypass`: GitHub shows the merge as blocked and still lets them do it. The first line says so: "GitHub напишет, что
     слияние заблокировано: здесь это нормально, всё равно влей".
   - `team`: they have no right to it: no request to them, the team message below at once.
   - `conflict`: yours to fix first. `unknown`: ask as `plain`, and add "если GitHub не даёт, нажми «Не получается»".
   They answer "Не получается": ask for a screenshot or look at the page yourself, never guess what is on it.
   They answer "Пусть вольют разработчики": the team message. `canPush` false: no fork; the team message with the
   `compare` link at once. Then wait for the merge in the background:
   `node "<plugin folder>/bin/deploy.mjs" wait-merge --pr <deployment PR url> --env <env>` as a background command
   (it costs nothing while it waits, wakes you when the PR is merged or closed, and remembers when the operator's
   own account merged it), and say: "Замечу сам, когда вольют; потом среда обновится за несколько минут, и покажу."
   Merged: step 5. Closed: one line, and ask what to do. `timedOut`: say nothing; the task status picks it up.
5. **Check it.** After the merge (when it was seen without `wait-merge`, first
   `node "<plugin folder>/bin/state.mjs" deploy-merged <env> <deployment PR url>`, which remembers it the same way),
   run `node "<plugin folder>/bin/deploy.mjs" status --env <branch> --pr …` until
   the deploy runs end (a few minutes; check every couple of minutes, never more than 20 minutes in all). `pinned`
   says the branch carries each build, `runs` how the deploy workflows ended, `storefrontServesBuild` whether the
   storefront serves this build. Then open the storefront (`storefront`) in the browser pane, go to the changed page
   and show the operator, as in phase 5. The message always carries the link to open the page on the environment
   (the storefront address plus the changed page's path), so the operator and the team can open it themselves. A
   failed run or a storefront that does not show the build after the runs succeed: show the run link and give the
   devops message (asking.md, "Who to go to").
6. **Check it against the ticket, on a yes.** Once the storefront serves the build, ask first, in two or three short
   plain lines: what you will do, how long it takes, what they get. "Проверить задачу на vcst-qa по критериям из
   тикета? Пройду каждый пункт как покупатель, займёт минут 10. Пришлю список: что работает, что нет, со ссылками."
   Count about two minutes per criterion. Criteria that already passed on the local page (SKILL.md, phase 5) are
   not walked again: the check covers the rest, and the list marks those "passed locally". A storefront that asks to sign in (most B2B stores do): say in the same
   question that they sign in there first in the browser pane with the store's test account (environment.md,
   "Signing in"); otherwise most points come back "could not check". On a yes, start `vc-buddy:env-check` with
   the storefront address, the ticket's acceptance criteria numbered in the ticket's order, the changed pages, the
   task in plain words and the test data the task notes name. It walks each criterion on the environment. Show the operator
   one line per criterion, in their language, the criterion in their words and a link to the spot:
   ```
   Проверил на vcst-qa по критериям из задачи:
   ✅ 1. Ссылка из чек-листа ведёт к секции и подсвечивает её — [открыть](<address>)
   ❌ 2. Подсветка гаснет через 2 секунды — не гаснет ([открыть](<address>)); чиню
   ❔ 3. Работает для покупателя с подпиской — нужен такой покупатель, проверь сам: [открыть](<address>)
   ```
   A failed criterion is your work: fix it (phase 4 in the part's worktree, then the review round), deploy the new
   build the same way and check again. A criterion it could not check goes to the operator with what they need to
   check it themselves. Then offer, once: "Add this check to the pull request so the reviewer sees it?" On a yes,
   post the same list in English as a comment on the FE part's pull request (no FE part: the first BE part's) (`gh pr comment <number> --body-file
   <file>`), with the environment and the build.
7. **Record** in the task notes: `Deploy: <env> <deployment PR link> <what it replaced>`. The PR summary's
   "checked" line says where it runs. A new build of a deployed part (a push after review): plan again and offer to
   deploy it in the same way. A deployment PR still open when a part gets a newer build is stale (the task status
   says so): never ask the team to merge it. Plan again with the same `--env` and `--own`, and only when "Before it
   goes" finds nothing in the way, prepare, open the new one, close the stale one with a comment linking it, and
   it gets merged as step 4 says. This replacement needs no new yes: the operator chose this environment
   for the task already.

The team message, when the operator cannot merge or does not want to (asking.md, "A message for the team"; an environment problem goes to devops, "Who to go to"), in
English, with one link: the deployment pull request, or without one (no fork) the `compare` link with the changes:

> To check <KEY> (<one-line summary>) on <env>, could you merge this deployment? <the one link>

## Putting it back

The task's own environment is not put back but deleted (environment.md, "Deleting it").

At Finishing (SKILL.md), when the task notes carry a `Deploy:` line and the environment still pins the task's build:
ask "Put <env> back as it was?", and say in the same line that it is optional: the team often leaves a build there
or replaces it with the next one. On a yes, prepare with the values the `Deploy:` line replaced (`--theme-url <url>`,
`--release <Id>=<version>`) and open it the same way. A release that has the merged change since replaced it already
needs nothing; say so instead of asking.
