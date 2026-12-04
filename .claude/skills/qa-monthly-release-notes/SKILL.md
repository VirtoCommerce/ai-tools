---
name: qa-monthly-release-notes
description: "[QA Method] Use when the monthly \"Virto's Release Notes | <Month YYYY>\" post is due: drafts the forum post from the GitHub releases of VirtoCommerce modules, the platform and the frontend since the previous post, and — once a human has published it on virtocommerce.org — opens the vc-docs PR that adds its link to the release_notes block of the four mkdocs.yml files. Run by hand. Not for a sprint's or version's internal release notes (/qa-docs) or a ticket's documentation pages (/qa-docs-site)."
argument-hint: "<YYYY-MM> [--since <YYYY-MM-DD>] | link <YYYY-MM> <forum-url>"
disable-model-invocation: true
---

# /qa-monthly-release-notes — the monthly release-notes post and its docs link

The public release notes are a **forum post** on virtocommerce.org (category *Release Notes*), titled
`Virto's Release Notes | <Month YYYY>`, published around the 1st for the month before. The docs site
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
| `<YYYY-MM>` | draft the post for that month → `reports/ba/release-notes/<YYYY-MM>-forum-draft.md` |
| `<YYYY-MM> --since <date>` | same, with the window start given instead of derived |
| `link <YYYY-MM> <forum-url>` | open the vc-docs PR that adds the published post to the four `release_notes` blocks |

## Draft

1. **Window.** Start = the date of the newest entry in the `release_notes` block of `vc-docs`
   `mkdocs.yml` on `main` (the previous post), unless `--since`; end = the last day of `<YYYY-MM>`.
   Read the previous post itself (its forum URL from that entry) — it is the template for tone and
   order, and anything it already announced is not announced again.

2. **Collect releases** in the window — GitHub `GET /repos/VirtoCommerce/{repo}/releases` with
   `GIT_TOKEN` (`loadEnv()`), for `vc-platform`, every `vc-module-*`, `vc-frontend`, and the repos the
   previous post had sections for. Keep: published (not draft, not pre-release) in the window. Drop
   what [`post-format.md`](post-format.md) §What is left out drops (version-alignment-only releases,
   dependency bumps, CI). A new Stable bundle in the window = a new versions page in vc-docs
   (`platform/user-guide/docs/versions/`) or a new `vc-modules` `bundles/vN`.

3. **Understand each kept change.** Its release body, the PRs it lists, their Jira tickets (fields, AC,
   decisions in comments). Group the releases into **features**: one feature may span the platform, a
   module and the frontend — that is one entry, with every version it needs.
   - **Ask the base for this run's coordinates** — for each feature's route / GraphQL operation / page
     path: `mcp__kb__kb_ask` (CLI: `npm run kb -- ask "<coordinate> <question>"`). Record hit ids; close
     each list by its handle (`kb_show`/`kb_none`); a miss is not a blocker. Rule: `CLAUDE.md`
     §Essential Rules → *Product context*.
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
3. One commit `Links to the <Month YYYY> release notes`, branch `release-notes-<YYYY-MM>`, PR into
   `main` through the Git Data API as in
   [`../qa-docs-site/branches-and-prs.md`](../qa-docs-site/branches-and-prs.md) — no reviewer, never
   merged here. Stable branches are not touched.
4. Report the PR link.

## Rules

- **The forum is a person's.** This skill never posts, edits or replies on virtocommerce.org.
- **External writes are the one vc-docs PR** of `link`. No Jira comment, no merge.
- **Nothing private in the draft** — it becomes a public post
  ([`../qa-evidence/evidence-capture-policy.md`](../qa-evidence/evidence-capture-policy.md)).
- The draft is a report file under `reports/ba/release-notes/` ([`../../rules/reports.md`](../../rules/reports.md) §1).
