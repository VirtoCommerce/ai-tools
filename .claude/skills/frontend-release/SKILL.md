---
name: frontend-release
description: "[QA Methodology] Release vc-frontend from dev: the regular release, end to end. Use when asked to release the frontend / 'выпустить релиз фронта'. Covers the environment check, the GraphQL types and backend packages PR, a smoke on localhost, the Release workflow, the breaking changes section of the notes and the vc-deploy-dev config release. Not for a hotfix (/qa-hotfix), a theme fork or the @vc-frontend/core facade. Gated writes; never merges."
argument-hint: "[<env branch>, default vcst-qa]"
---

# Release vc-frontend

The process itself is the team's "Release Process for Developers" page; this skill is how to carry it out.
Repos: `VirtoCommerce/vc-frontend` (releases are cut from `dev`) and `VirtoCommerce/vc-deploy-dev` (one branch per
environment). `<env>` below is the environment branch, `vcst-qa` unless the operator names another; `<ver>` is the
version being released, `<prev>` the previous `X.Y.0` release (not a hotfix, not a `core-v*` tag).

**Ask before each outward step**, one yes per step: opening a PR, dispatching Release, editing the published notes,
committing to vc-deploy-dev, creating its release. The operator merges. Needs an authenticated `gh` and a local
vc-frontend clone (ask for its path if it is not obvious); run the vc-frontend commands there.

## 1. Check the environment

```bash
gh api "repos/VirtoCommerce/vc-deploy-dev/contents/backend/packages.json?ref=<env>" --jq .content | base64 -d
```

- Platform and every module are released versions: nothing with `-alpha` or `-pr-`, nothing in the `AzureBlob` source.
  An unreleased module means `dev` may need a backend customers cannot get yet: it is released first, or the operator
  decides.
- `PlatformImageTag` equals `PlatformVersion`; the image tag is what actually runs.
- Compare the module list with the previous config, tag `v<prev>_vc-frontend` in vc-deploy-dev (the newest existing
  one if that is missing). A module that disappeared is a question for the operator.
- Look at the branch's recent commits and open PRs. If QA is running a regression on this environment, agree the time
  of step 8 with them now: it changes the theme under their run.

After a fix lands on the branch, wait until its deploy is done before step 2.

## 2. Regenerate types and backend packages

In a worktree on a fresh `dev`, so the operator's checkout stays as it is:

```bash
git fetch origin dev && git worktree add --detach .claude/worktrees/release-prep origin/dev
cd .claude/worktrees/release-prep && yarn install --immutable
export APP_BACKEND_URL=https://<env>.govirto.com
CI=1 yarn generate:backend-packages && npx prettier --write backend-packages.json
CI=1 yarn generate:graphql-types
git status --short
```

`CI=1` turns off the mkcert plugin, which otherwise asks for sudo. Prettier removes a formatting-only diff. Never edit a
`types.ts` by hand.

**No changes** → step 3. **Changes** → run `yarn validate:types`, then branch `chore/update-backend-packages-<ver>`,
commit `chore: update graphql types and backend packages`, PR to `dev` by the repo's PR template. Say in it which
platform and module versions moved and what changed in the schema. A field that disappeared from the types while the
code still queries it is a blocker: GraphQL rejects the whole operation.

## 3. Green `dev`

```bash
gh run list -R VirtoCommerce/vc-frontend --branch dev --limit 10 --json databaseId,workflowName,headSha,status,conclusion
```

Theme CI, Storybook CI, Security and CodeQL must be green on the commit being released. For a red run, read the log of
the failed job before naming a cause, and compare it with earlier runs: a test that also fails on unrelated commits is
an environment problem (re-run the failed jobs), anything else gets its own fix PR. The smoke does not wait for green.

## 4. Smoke on localhost against the environment

From the worktree, in the background:

```bash
APP_BACKEND_URL=https://<env>.govirto.com TRUST_STORES=none npx vite --port 3064 --strictPort
```

If a PR was merged after the worktree was made, move the worktree to the new `origin/dev` first. The certificate is
self-signed, so the operator accepts the browser warning once. Browser and sign-in rules:
[`vc-browser.md`](../../rules/vc-browser.md); the buyer is an account of this environment that may place orders for its
organization ([`test-accounts.md`](../../knowledge/execution/test-accounts.md)).

Path: home → sign in with a password → catalog, add two products → cart → Pickup and a pick point → billing address →
**Manual** payment → Place order → `/checkout/completed` with an order number. The confirmation can take several
seconds: wait on the page, or the order exists and the check proves nothing. The smoke leaves a real order on the
environment, so use only the Manual payment.

Expected console noise on localhost: a WebAuthn RP ID error, the FCM service worker failing to register,
`ERR_NAME_NOT_RESOLVED` for external hosts, and a 400 `Cannot query field 'themeSnapshot'` where Site Builder is not
installed. For any other 400 on `/graphql`, read the response body. Anything not on this list is a finding.

## 5. Release

The workflow releases whatever `dev` is at that moment. Right before asking for the go-ahead:

- `dev` still points at the commit that is green and smoked. New commits → repeat step 3 for them, and the smoke if
  they touch what it covers.
- `version` in `package.json` is the expected `<ver>`, and neither the tag nor the release exists.
- Show the commits since `<prev>`, so the operator can stop a change that must not ship yet.

```bash
gh workflow run Release -R VirtoCommerce/vc-frontend --ref dev
```

It moves `master` to the release commit and bumps `dev` to the next minor. Theme CI on `master` then builds the zip,
creates the GitHub release and updates Jira. Wait for both runs and verify:

```bash
gh release view <ver> -R VirtoCommerce/vc-frontend --json tagName,isDraft,assets
gh api repos/VirtoCommerce/vc-frontend/releases/latest --jq .tag_name
```

The asset `vc-theme-b2b-vue-<ver>.zip` is there and downloads, and `<ver>` is the latest release.

| It broke | Do |
|---|---|
| Release failed | Check whether `master` moved and `dev` was bumped before anything else. Neither → fix the cause and dispatch again. Only one of them → stop and hand over |
| Release passed, Theme CI on `master` failed | Re-run its failed jobs. **Do not dispatch Release again**: `dev` already has the next version, so that would release `<ver>` + 1 |
| No GitHub release, or one without the zip | Same: re-run Theme CI on `master`. Never create the release by hand, it would have no zip |
| A serious defect found after the release | Point the environment back to the previous zip (step 8), fix it on `dev`, and let the operator choose: a patch from `support/<X.Y>` (Theme Release Hotfix workflow) or the next regular release. Never delete or replace a published release |

## 6. Breaking changes in the release notes

GitHub generates only a list of PRs, so breaking changes stay hidden in their descriptions.

1. Read the `Breaking changes` section of every PR in the release body
   (`gh pr view <n> -R VirtoCommerce/vc-frontend --json title,body`). An empty or missing section does not mean
   "none": read the description.
2. Check each claim against the code from tag to tag (`git fetch origin tag <prev> tag <ver>`, then `git grep` and
   `git diff <prev> <ver>`). Drop what was added and renamed within this release: users of `<prev>` never had it. Say
   which claims you could not check.
3. Write `## ⚠️ Breaking changes` in English: `###` per area, what stops working, what to do instead, PR links. What a
   store sees after the upgrade comes first; styles and moved files that matter only to forks come last. Leave the
   heading and one intro sentence visible and put the rest in `<details>` with a `<summary>` that names the areas
   (blank line after `<summary>`, or the markdown inside does not render). Nothing breaking → no section.
4. Show the text. On a yes, insert it between the "Compatible environment configuration" link and `## What's Changed`
   and leave the rest of the body as it is: `gh release edit <ver> -R VirtoCommerce/vc-frontend --notes-file <file>`.
   Read the body back and compare.

## 7. Check the environment again

Hours may have passed since step 1. Compare `backend/packages.json` on `<env>` with `backend-packages.json` at tag
`<ver>`: the config release promises that these versions work together. A difference → show it; the operator decides
whether to go on, or which vc-deploy-dev commit to release from.

## 8. Point the environment at the release

`theme/artifact.json` on `<env>` in vc-deploy-dev:

```json
{
  "URL": "https://github.com/VirtoCommerce/vc-frontend/releases/download/<ver>/vc-theme-b2b-vue-<ver>.zip"
}
```

A direct commit to the branch, `Update theme URL to point to GitHub release <ver>`; without write access, a PR. It
deploys at once. When the deploy is done, open the storefront and check the version in the footer. A blank page in the
first minute is the switch between builds: reload, and call it a failure only if it lasts.

## 9. Release the environment config

The frontend release already links to this tag, so without it the link is broken. Target the commit from step 8, not
the branch: someone else may have pushed since.

```bash
gh release create v<ver>_vc-frontend -R VirtoCommerce/vc-deploy-dev --target <commit sha> --title v<ver>_vc-frontend --notes "This release is a fully comparable environment [config](https://github.com/VirtoCommerce/vc-deploy-dev/tree/v<ver>_vc-frontend) for the [Frontend App](https://github.com/VirtoCommerce/vc-frontend/releases/tag/<ver>)"
```

## 10. Wrap up

Stop the dev server you started and, on a yes, remove the worktree. Report the version, release link, zip, breaking
changes section, config release link and smoke order number, and what was not checked. Add, if it applies:

- the first Theme CI run on `dev` after the version bump is red (it does not affect the release, but `dev` needs it);
- `version` in `client-app/core-api/package.json` is newer than the last stable `core-v*` release. Storefront plugins
  pin that facade; its own workflow, Core Facade Release, is a separate decision.

End with this line in its own code block, ready to paste into the team chat:

```
Welcome new vc-frontend release https://github.com/VirtoCommerce/vc-frontend/releases/tag/<ver> !
```
