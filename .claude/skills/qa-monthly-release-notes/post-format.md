# Post format — Virto's Release Notes | <Month YYYY>

Derived from the posts of 2025–2026 (forum category *Release Notes*). The previous post, read in draft
step 1, beats this file where they differ — follow the newest shape.

## What goes in

- **Feature releases**: a release whose notes carry new behaviour (the "🎯 Development" / "Features"
  items, or a PR titled as a feature).
- **Notable fixes** that change what a user or developer sees — one line each in the module's section,
  or skipped when minor.
- **A new Stable** in the window: its own section.

## What is left out

- Releases whose only content is "Platform version aligned", a dependency bump, CI or build changes.
- Pre-releases, alphas, drafts, PR builds.
- Anything the previous post already announced.
- Internal tickets, stand names, test accounts, customer or partner names.

## Sections, in order

```markdown
<Intro: one or two sentences — "Here is what's new in Virto Commerce in <Month YYYY>.">

<Banner image line, if the previous post had one — leave a placeholder for the person to add.>

## Highlights

- **<Feature>** — <one line>.
- … (3–5)

## <Feature title>

<2–3 sentences: what the user or developer can now do, and why it matters. Present tense. No internal
jargon.>

Released in [<Module name> <version>](<github release url>) with Frontend [<version>](<release url>).
Read more in the [documentation](<docs url>).

## … one section per feature …

## Stable <NN>

<When a new Stable shipped: its platform and frontend versions and a link to its versions page.>

## Frontend
## UI Kit
## VC-Shell
## Marketplace
## QA

<Each trailing section only when the window has something for it; short bullet list with release links.>
```

## One entry

- Title: the feature in the reader's words, not the ticket summary.
- Versions: every release the feature needs (platform, module, frontend), each linked to its GitHub
  release. "with Frontend X" only when the storefront part ships separately.
- Docs link: the page on docs.virtocommerce.org that describes it (Edge, `/latest/`). No page ⇒ no link,
  and the draft's notes say which ticket needs `/qa-docs-site`.
- Length: 2–3 sentences of prose; no screenshots in the draft (a person adds images on the forum).

## The draft file

`reports/ba/release-notes/<YYYY-MM>-forum-draft.md` — the post text, then:

```markdown
---
## Draft notes (not for the post)
- Window: <start> … <end>; releases read N, kept M, features K
- Sources per entry: <entry> ← <release urls>, <PRs>, <tickets>, kb <ids>
- Open questions: <entry — what is unsettled, and which sources disagree>
- Missing docs pages: <feature — ticket>
```

Cap: the post part ≤ 150 lines.
