# Putting the change on a test environment

Each test environment is a branch of `VirtoCommerce/vc-deploy-dev` (`vcst-qa`, `vcst-dev`, `vcptcore-qa1`, …). Its
`theme/artifact.json` names the storefront build and its `backend/packages.json` the platform's modules. A merged
change to that branch redeploys the environment. A deployment is a pull request into that branch, named
`<KEY>-<env>-deployment`, that pins the builds the task's pull requests' CI published. The flow never merges it,
and never commits to an environment branch directly, even when the operator has the rights: every change to an
environment, a build or its configuration, goes through such a pull request.

## When

- **Offered** once the task's pull requests are open and their builds are ready (the PR body carries the build
  link), in the "After it opens" questions (pull-request.md): "Put it on a test environment so you and the team can
  try it there?". Recommend it for a module change (nothing to see locally otherwise) and when the operator or a
  reviewer wants to try it; otherwise recommend "Not now".
- **On request**, any time the operator asks ("выкати на среду", "put it on qa").
- A task in parts deploys the part being checked. A storefront change paired with a module change deploys both in
  one pull request: name both PRs.

## Steps

1. **Which environment.** Ask every time, with the last one used (task notes) as the first option; any branch of
   vc-deploy-dev is fine. Say what it means in one line: the environment is shared, so the build replaces what the
   team sees there until someone changes it back; on `vcst-dev` the next merge into vc-frontend's dev replaces the
   storefront again.
2. **Prepare.** Run `node "<plugin folder>/bin/deploy.mjs" prepare --env <branch> --key <KEY> --pr <owner/repo#n>`
   (one `--pr` per pull request). It only reads GitHub and edits the plugin's own clone of vc-deploy-dev on a new
   local branch; its JSON says what it changed and what stands in the way:
   - `notBuilt`: a PR has no build yet. Wait for its CI (phase 8 watches it) and run prepare again.
   - `unsupported`: this environment sets that part another way (no `theme/artifact.json`, a platform build). Give the
     operator the team message (below) for that part.
   - `deploysOnPush` false for a part: the branch has no deploy workflow that runs on a merge; the pin lands but
     nothing redeploys. Tell the operator and give the team message instead of opening the PR.
   - `drop: true` on a module: the PR's build is a lower version than the environment runs, because its branch is
     behind the module's base. Do not deploy it: bring the module branch up to date (pull-request.md, "Staying in
     sync") so CI builds again, then prepare again.
   - `modulesBehind`, `platformBehind`: the storefront build was made for newer modules or a newer platform than the
     environment runs, or for modules it lacks, per the build's own `backend-packages.json` (a PR's: the PR merged
     with vc-frontend's dev, as CI builds it; a release's: the one at its tag). Deployed as is, the storefront shows
     errors there. Offer, recommended: bring the environment up to that list in the same PR (run prepare again with
     `--align`); or pick another environment. Never deploy the storefront onto a mismatch without the operator's yes
     after hearing what will break.
   - `reformatted`: the manifest's layout changed beyond the pin; say so in the PR body ("review with Hide
     whitespace").
3. **Confirm.** Tell the operator in two or three lines what will change on which environment (the storefront
   build of PR …, module … build of PR …), and ask "Open the deployment pull request?". Nothing is written before a
   yes.
4. **Open it** (`canPush` true): in the clone, `git add` the files the JSON lists, commit `<KEY>: deploy to <env>`,
   push the branch to origin, and open the pull request into `<env>` with title `<branch>` and a short body: one line
   per change (from → to, with the PR link), the ticket link, and "Revert when <KEY> is verified." Then ask how it
   gets merged, with the operator's rights in mind: "Merge it yourself on GitHub" (give the link; the agent never
   merges) or "Send it to the team" (the message below). `canPush` false: no fork; give the team message with the
   `compare` link and the changes.
5. **Check it.** After the merge, run `node "<plugin folder>/bin/deploy.mjs" status --env <branch> --pr …` until
   the deploy runs end (a few minutes; check every couple of minutes, never more than 20 minutes in all). `pinned`
   says the branch carries each build, `runs` how the deploy workflows ended, `storefrontServesBuild` whether the
   storefront serves this build. Then open the storefront (`storefront`) in the browser pane, go to the changed page
   and show the operator, as in phase 5. The message always carries the link to open the page on the environment
   (the storefront address plus the changed page's path), so the operator and the team can open it themselves. A
   failed run or a storefront that does not show the build after the runs
   succeed: show the run link and give the team message.
6. **Record** in the task notes: `Deploy: <env> <deployment PR link> <what it replaced>`. The PR summary's
   "checked" line says where it runs.

The team message (asking.md, "When something has to come from the team"), in English:

> To check <KEY> (<one-line summary>), please deploy <PR links> to <env>. <The deployment PR link, when there is
> one.> From the ai-tools repository this is `/qa-deploy-pr <KEY> <env>`.

## Putting it back

At Finishing (SKILL.md), when the task notes carry a `Deploy:` line and the environment still pins the task's build:
ask "Put <env> back as it was?", and say in the same line that it is optional: the team often leaves a build there
or replaces it with the next one. On a yes, prepare with the values the `Deploy:` line replaced (`--theme-url <url>`,
`--release <Id>=<version>`) and open it the same way. A release that has the merged change since replaced it already
needs nothing; say so instead of asking.
