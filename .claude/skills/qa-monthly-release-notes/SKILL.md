---
name: qa-monthly-release-notes
description: "[QA Method] Use when the monthly \"Virto's Release Notes | <Month YYYY>\" post is due: drafts the forum post from the GitHub releases of VirtoCommerce modules, the platform and the frontend since the previous post, and — once a human has published it on virtocommerce.org — opens the vc-docs PR that adds its link to the release_notes block of the four mkdocs.yml files. Run by hand. Not for a sprint's or version's internal release notes (/qa-docs) or a ticket's documentation pages (/qa-docs-site)."
argument-hint: "<YYYY-MM> [--since <YYYY-MM-DD>] | link <YYYY-MM> <forum-url>"
disable-model-invocation: true
---

# /qa-monthly-release-notes — the monthly release-notes post and its docs link

The public release notes are a **forum post** on virtocommerce.org (category *news digest*), titled
`Virto's Release Notes | <Month YYYY>` by the month it is **published** in (around its 1st), and covering
what was released since the previous post — the "November 2026" post went out on 2 November. The docs site
links each post from a `release_notes` block. This skill does the two parts a machine can: it
**drafts** the post, and after a person publishes it, it **adds the link** to the docs. It never posts on
the forum.

It is a **Judge** (the post states what the platform now does), so it carries the `kb` read and write
steps ([`authoring-standard.md`](../../knowledge/agents/authoring-standard.md) §5).

| Supporting file | Read at |
|---|---|
| [`post-format.md`](post-format.md) | draft steps 2–5 — what goes in, the sections, one entry's shape |

## Modes

| Form | Does |
|---|---|
| `<YYYY-MM>` | draft the post titled with that month — the month it will be published in, not the month its releases came out → `reports/ba/release-notes/<YYYY-MM>-forum-draft.md` |
| `<YYYY-MM> --since <date>` | same, with the window start given instead of derived |
| `link <YYYY-MM> <forum-url>` | open the vc-docs PR that adds the published post to the four `release_notes` blocks |

## Draft

1. **Window.** The previous post is the newest entry in the `release_notes` block of `vc-docs`
   `mkdocs.yml` on `main`. If that entry is already titled with `<YYYY-MM>`'s month or a later month,
   the post exists: stop and say so.
   - **Start**, unless `--since`, is the day after the previous draft's window **end**: the `Window:`
     line of `reports/ba/release-notes/<previous YYYY-MM>-forum-draft.md`
     ([`post-format.md`](post-format.md) §The draft file).
   - No such file ⇒ the day after the newest release the previous post announces.
   - Never the entry's date: that is the day the post was published, and releases between drafting and
     publishing would land in neither post.
   - **End** = the day of the run (what ships after it belongs to the next post).
   - Read the previous post itself (its forum URL from that entry): it is the template for tone and
     order, and anything it already announced is not announced again.

2. **Collect releases** in the window, read through the bridge as in
   [`../qa-docs-site/SKILL.md`](../qa-docs-site/SKILL.md) step 1 (GitHub): the repos from
   `node "$VC_RUN" gh api "orgs/VirtoCommerce/repos?per_page=100&page=<n>"`, page by page until an empty
   one, archived repos and forks skipped — `vc-platform`, every `vc-module-*`, `vc-frontend`, and the
   repos the previous post had sections for; then per repo `repos/VirtoCommerce/<repo>/releases?per_page=100`
   (the next page only while the last entry of a full page is still in the window). Keep: published (not draft, not pre-release) in the window. Drop
   what [`post-format.md`](post-format.md) §What is left out drops (version-alignment-only releases,
   dependency bumps, CI). A new Stable bundle in the window = a new versions page in vc-docs
   (`platform/user-guide/docs/versions/`) or a new `vc-modules` `bundles/vN`.

3. **Understand each kept change.** Its release body, the PRs it lists, their Jira tickets (fields, AC,
   decisions in comments). Group the releases into **features**: one feature may span the platform, a
   module and the frontend — that is one entry, with every version it needs.
   - **Ask the base for this run's coordinates** — for each feature's route / GraphQL operation / page
     path: `mcp__kb__kb_ask` (CLI: `npm run kb -- ask "<coordinate> <question>"`). Record hit ids; close
     each list by its handle (`kb_show`/`kb_none`); a miss is not a blocker. Rule: `CLAUDE.md`
     §Essential Rules → *Product context*. The `kb` tools are deferred: load them first with `ToolSearch` →
     `select:mcp__kb__kb_ask,mcp__kb__kb_show,mcp__kb__kb_none,mcp__kb__kb_capture,mcp__kb__kb_confirm,mcp__kb__kb_dispute`.
   - VirtoOZ and the docs site for the page each entry links to; an entry whose feature has no page yet
     says so in the draft's notes, and `/qa-docs-site <TICKET>` is the way to make one.

4. **Write the draft** in the post's shape ([`post-format.md`](post-format.md)): intro, Highlights,
   one section per feature, Stable section when one shipped, the trailing sections. Every version and
   link from a release tag; every behaviour from the release, its PR or ticket, or the kb — nothing from
   memory. A feature only one source mentions, or whose release body contradicts its PR, goes to the
   draft's **Open questions**, not into the text.

5. **Check** the draft: every link resolves (HTTP 200 on the GitHub release and docs URLs), every
   version matches its tag, no internal name (stand host, Jira key, test account, customer) in the
   public text, Highlights pick 3–5 entries that are in the body.

6. **Bank what the run established** — for each platform behaviour your output states: matched ⇒
   `mcp__kb__kb_confirm`, contradicted ⇒ `kb_dispute`, base held nothing ⇒ `kb_capture` (CLI:
   `npm run kb -- capture`). Anchor = the route or request, never a label; contract:
   `.claude/knowledge/execution/kb-capture-contract.md`. Public base. List the ids in your output.
   Never asked; a write that does not land is listed as its `⚠ kb` line (same file, §Not written).

7. **Report**: the draft path, the window, the counts (releases read, kept, features), the open
   questions, and the next step for a person — review, publish on the forum, then
   `/qa-monthly-release-notes link <YYYY-MM> <url>`.

## Link

1. Check the URL is a published forum topic whose title is `Virto's Release Notes | <Month YYYY>`
   (fetch it; a 404 or another title ⇒ stop). Its date = the topic's creation date.
2. In `VirtoCommerce/vc-docs` `main`, the `release_notes` block of **each** of `mkdocs.yml`,
   `platform/mkdocs.yml`, `storefront/mkdocs.yml`, `marketplace/mkdocs.yml` (list the files that carry
   the block each run; the four are the current set) gets the new entry **first**:

   ```yaml
       - title: <Month YYYY>
         link: <forum-url>
         type: Release Notes
         date: <Month D, YYYY>
   ```

   Same indentation as the existing entries; preserve each file's BOM and line endings. An entry for
   that month already present ⇒ stop and report it.
3. **Ask once**: show the person the diff of the files, then ask whether to open the PR; nothing is
   pushed before the yes, and a no or no answer stops here. Invoking `link` is not the
   yes: it names the post, not this diff.
4. One commit `Links to the <Month YYYY> release notes`, branch `release-notes-<YYYY-MM>`, PR into
   `main`, made in a working copy of `vc-docs` and opened exactly as in
   [`../qa-docs-site/branches-and-prs.md`](../qa-docs-site/branches-and-prs.md) §Preparing the branches,
   §Publishing and §The PR — no reviewer, never merged here. Stable branches are not touched.
5. Report the PR link.

## Rules

- **The forum is a person's.** This skill never posts, edits or replies on virtocommerce.org.
- **External writes are the one vc-docs PR** of `link`, after its step 3 yes. No Jira comment, no merge.
- **Nothing private in the draft** — it becomes a public post (draft step 5 lists what to look for).
- The draft is a report file under `reports/ba/release-notes/` ([`../../rules/reports.md`](../../rules/reports.md) §1).
