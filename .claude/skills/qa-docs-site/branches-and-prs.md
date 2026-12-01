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

## Making the commits

Through the GitHub Git Data API with `GIT_TOKEN` (no local push needed, no token in a remote):

1. `GET /git/ref/heads/<base>` → base commit → its tree.
2. For each file: read the **bytes** at the base (`/contents/<path>?ref=<base>`, raw); remember BOM and
   CRLF; apply the edit to the text; write the same BOM/EOL back; `POST /git/blobs` (base64).
3. Images: one blob each; reuse the `main` branch's blob sha for the Stable branches.
4. Deleted images: tree entry with `sha: null`, only when no page on that branch references them.
5. `POST /git/trees` (`base_tree`), `POST /git/commits` (one parent), `POST /git/refs`
   `refs/heads/<branch>`.

Branch names: `<TICKET>-<slug>` for main, `<TICKET>-<slug>-stableNN` for each Stable line.
Commit message: `<TICKET>: <what the docs now say>` (+ ` (Stable NN, Platform <version>)`).

## The PR

One per target branch, `base` = that branch, **no reviewer, no assignee, not draft**, never merged here.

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
