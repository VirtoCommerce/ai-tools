# Landing an upstream merge as a merge commit

Read by `merge-upstream` step 9. A squash or a rebase drops upstream as a parent, so the next merge replays
every upstream commit and conflict of this one. Whoever clicks Merge reads the PR, not the skill.

## The PR body's first line

```
⚠️ Merge with "Create a merge commit" — not squash or rebase. Squashing drops <ref> as a parent and the next upstream merge replays all of these conflicts.
```

## Before opening the PR: the repository's settings

Merge commits must be allowed and linear history off on the PR's target, `<target>`: `<base>`, or the redesign
branch `<branch>` for a redesign merge:

```bash
gh api repos/<owner>/<repo> --jq '{allow_merge_commit, allow_squash_merge, allow_rebase_merge}'
gh api repos/<owner>/<repo>/rules/branches/<target> --jq '[.[].type]'                          # rulesets
gh api repos/<owner>/<repo>/branches/<target>/protection --jq .required_linear_history.enabled  # a protected target
```

Without admin rights these read `null` or 404: unknown, not allowed — tell the user to check them. If merge
commits are not allowed, say so in the PR and to the user rather than squash. When squash is allowed too —
the usual case — the warning line is what prevents it.

## After the user merges

```bash
git fetch origin
git rev-list --parents -1 <merge sha on the target>         # the commit and its two parents
git merge-base --is-ancestor <ref> origin/<target> && echo merged   # redesign merge: <ref> = origin/<base>
```

If it was squashed, say so at once: the fix is a fresh merge of `<ref>`, cheap while `rerere` and the log are
fresh.

## A redesign branch absorbing its base

An agent pushes only to an agent branch (`claude/`, `feat/`, `fix/`, and `chore/` where the policy adds it), so the
long-lived redesign branch is never pushed directly — that push is refused once vc-governance enforces, and it would bypass the
redesign branch's review. The merge travels on its own branch and lands through a PR into the redesign branch.

Names here: `<redesign>` is the redesign branch, `<merge-branch>` is `chore/merge-<base>-into-<redesign>` (no date,
slashes in either name → `-`), so a re-run on a later day finds the same branch and its open PR. First, if a local
`<redesign>` exists and `git rev-list origin/<redesign>..<redesign>` prints anything, stop and ask: those unpushed
commits would be left out of the merge. If `<merge-branch>` exists and neither it (`git log origin/<redesign>..<merge-branch>`)
nor `origin/<merge-branch>` (`git merge-base --is-ancestor origin/<merge-branch> origin/<redesign>`) has commits
`origin/<redesign>` lacks, it is finished or a leftover: recreate it (`-C` below) and say so. Otherwise ask whether to
resume it or start over as `<merge-branch>-2`; never recreate or force-push it.

```bash
git fetch origin
git switch --no-track -c <merge-branch> origin/<redesign>                     # -C to recreate a leftover
git merge-base --is-ancestor origin/<base> HEAD && echo "nothing to merge"   # then say so and stop
yarn check-locales > <scratchpad>/locales-before.txt 2>&1                   # step 4 compares against it
git merge --no-ff --no-commit origin/<base>                                  # step 1; resolve per steps 2–8
git push -u origin <merge-branch>                                            # step 9, after the user's word
gh pr list --repo <owner/repo> --head <merge-branch> --state open           # one open already: update it (SKILL.md step 9)
gh pr create --repo <owner/repo> --base <redesign> --head <merge-branch> \
  --title "chore: merge <base> into <redesign>" --body-file <scratchpad>/pr-body.md
```

The redesign branch's own PR (into `<base>`) is not edited: its diff shrinks by itself once this PR is merged
— with a merge commit, as above. A person merges it.

## If the push is refused

A `chore/` branch is an agent branch only where the policy adds it. If the step-9 push is refused, do not rename,
retry or force anything: give the person the two commands to run, then continue once the PR exists:

```bash
git push -u origin <merge-branch>
gh pr create --repo <owner/repo> --base <target> --head <merge-branch> --title "<title>" --body-file <scratchpad>/pr-body.md
```
