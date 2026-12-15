# Branches and PRs (steps 7–8)

## The branches of vc-docs

- `main` is the **Edge** (latest) documentation. Every change goes here.
- `release/stableNN` is a frozen copy of `main` cut when Stable NN shipped. After the cut only
  infrastructure commits land there; nobody updated those pages for features. A hotfix that brings a
  change onto a Stable line is the one reason to edit one.
- List them each run (`GET /repos/VirtoCommerce/vc-docs/branches?per_page=100`); never assume the set.

## Which Stable branches, and what goes in

From the bundle's **Versions** section ([`gather.md`](gather.md) §3):

| The Stable line… | Its branch gets |
|---|---|
| received the change by a released, content-verified hotfix | **everything that hotfix changed or added on that line** — the same pages as `main`, adapted |
| did not receive it | nothing |
| received only part (e.g. the API, not a UI) | only the pages about the part it received |

Adapt, per branch:

- the version is that line's hotfix version (`Starting with Platform 3.1076.20`), never main's;
- drop any text about an interface, setting or module the line does not ship (a new UI on main only);
- **a page or the exact text an edit targets is not on the branch ⇒ skip that edit** and list it in the
  PR body as "not changed (page or text not on this branch)". Never port a whole page that the branch
  never had, unless the hotfix added the feature the page describes;
- a pre-existing defect fixed on `main` on the way (a dead link) is **not** carried to the Stable branches.

Every Stable diff is checked before its PR: no main-only version, no main-only interface named
(search the changed files for them — fail loud).

## Preparing the branches (step 7, local only)

Plain local git runs in the working copy `{WORK}/vc-docs` (SKILL step 1). Every bridge call — the
PR lookup, the fetch of a branch — runs from the project root (SKILL step 1, GitHub):
`node "$VC_RUN" git-gh -C {WORK}/vc-docs …`, `node "$VC_RUN" gh … --repo VirtoCommerce/vc-docs`.
Local branches and commits are made here, before the yes — they are what step 8 shows. Nothing is
pushed here.

1. **Existing work first** (a re-run, e.g. for a hotfix that came later), per target branch:
   `node "$VC_RUN" gh pr list --repo VirtoCommerce/vc-docs --head <branch> --state all --json number,state,url`.
   An open PR ⇒ this run updates it: its branch is the base, and the new commit goes on top. A merged or
   closed one ⇒ a new branch `<branch>-2` (then `-3`…). Never reopen, never force-push.
2. **`main`.** Step 5's edits sit uncommitted on the detached `main` tip. `git switch -C <branch>`
   (`-C`: a re-run finds its earlier local branch, and `-c` would refuse). Updating an open PR instead:
   `git stash`, `node "$VC_RUN" git-gh -C {WORK}/vc-docs fetch --depth 1 origin <branch>`,
   `git switch -C <branch> FETCH_HEAD`, `git stash pop`, and where the pop conflicts keep this run's text.
   Then **commit** (step 4 below).
3. **Each Stable line**, after `main` is committed:
   `node "$VC_RUN" git-gh -C {WORK}/vc-docs fetch --depth 1 origin release/stableNN` (or the open PR's
   branch), then `git switch -C <branch> FETCH_HEAD` and make the adapted edits on it.
4. **On each branch:** keep each file's BOM and line endings ([`style.md`](style.md) §File hygiene) —
   check with `git diff --stat`: a file shown as wholly rewritten had its BOM or EOL changed, restore it.
   **Images:** `git add` the PNGs; `git rm` an image only when no page on that branch references it.
   `git commit` (message below), locally.
5. **The diff for step 8:** note each branch's base commit when you create it (`git rev-parse HEAD`
   right after the switch, before any commit); `git diff --stat <base> <branch>` and
   `git diff <base> <branch>` are what step 8 shows, and what `--dry-run` writes to the work folder.

Branch names: `<TICKET>-<slug>` for main, `<TICKET>-<slug>-stableNN` for each Stable line.
Commit message: `<TICKET>: <what the docs now say>` (+ ` (Stable NN, Platform <version>)`).

## Publishing (step 8, after the yes)

Per prepared branch, from the project root: `node "$VC_RUN" git-gh -C {WORK}/vc-docs push origin <branch>`,
then the PR below — or, for an open PR this run updated, refresh its body with
`node "$VC_RUN" gh pr edit <number> --repo VirtoCommerce/vc-docs --body-file {WORK}/pr-<branch>.md`.

## The PR

One per target branch, `base` = that branch, **no reviewer, no assignee, not draft**, never merged here:
`node "$VC_RUN" gh pr create --repo VirtoCommerce/vc-docs --base <base> --head <branch> --title "<title>"
--body-file {WORK}/pr-<branch>.md`.

Title: `<TICKET>: <change in the docs' words>` — Stable PRs add ` (Stable NN)`.

Body (English), short:

```markdown
Updates the docs for <TICKET> (<released versions>; hotfixes <line: version>, …).
<One sentence: what the current pages say that is now wrong.>

**Pages**
- <guide> → **<page title>** (`<path>`): <what changed>.
- …

**Media:** <new screenshots, what they show>; <removed images and why>.

**Not changed** (page or text not on this branch): <list> — Stable PRs only.

<Backport line for a Stable PR: "Backport of #<main PR> for the Platform hotfix <version> ([release](<tag url>))">

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

Not in the body: where or by whom it was verified, stand hosts, run ids, test accounts. A preview
link (an artifact rendering the changed page) may be added when one was made.

After opening, read each PR's file list back and compare it with the plan; a missing or extra file is
fixed on the branch before reporting.
