# Style — how a vc-docs page is written (step 5)

The site's own `CLAUDE.md` / `README.md` (repo root of `vc-docs`) wins where it differs from this file.
The model is the long-time author's edits (2025–2026, direct commits on `main`, messages such as
"Sprint NN updates. Part N"): she edited the existing page rather than adding a new one, kept pages
short, and showed each procedure as numbered steps with a picture.

## Page shape (user guide)

```markdown
# Managing API Keys

One or two sentences: what the feature is and who uses it.

## <Task, as a verb phrase>

To <do the task>:

1. Click **Security** in the main menu.
1. In the next blade, select the user.
1. Click **OK**.

    ![Readable alt text](media/<page>-<step>.png){: style="display: block; margin: 0 auto;" }

1. ...

The <thing> is <result the reader can see>.

!!! note
    One fact the reader needs and would not expect.

<br>
<br>

********

<div style="display: flex; justify-content: space-between;">
    <a href="../<previous>">← <Previous page title></a>
    <a href="../<next>">Next page title →</a>
</div>
```

- Steps: numbered list (`1.` throughout is the site's habit — keep the page's existing form), one action
  per step, UI labels in **bold** exactly as on screen, the menu path with ` → ` or "In the next blade".
- A picture sits **under the step it shows**, indented into the list; one picture per screen, not per
  click. Alt text says what is shown.
- A procedure ends with its **outcome** — what the reader sees when it worked.
- Admonitions: `!!! note` for a fact, `!!! warning` for data loss or a security consequence (a key
  shown only once), `!!! tip` sparingly. Four-space indented body.
- Footer: keep the existing `<br>`/`********`/nav div; when a page title changes, fix the arrow labels
  on both neighbours and the `.nav.yml` label.
- Developer guide pages: headings per concept, tables for settings and endpoints, fenced code with a
  `title=`; configuration goes in `Configuration-Reference/appsettingsjson.md` as a `### <Node>` section
  with the Node / Default / Description table and an example.

## Links

- Inside one guide: **relative** links to the `.md` file (`../Security/authentication/api-key-authentication.md`).
- Across guides: the site-absolute form already used on the page (`/platform/user-guide/latest/...`).
- A legacy `virtocommerce.com/docs` link met on the way is replaced (main only).
- Never link a page or an image that is not in the branch the PR targets.

## Writing lessons (the DocBuilder critic's list, condensed)

Each is a review check on the finished diff; fix before the PR.

| # | Check |
|---|---|
| W1 | Navigation steps name the exact menu path and blade — no "go to the settings" |
| W2 | No claim wider than its source: "the key is hashed" only where the bundle says so, for the versions it says |
| W4 | Every link and image exists on the target branch |
| W5 | Each fact once per page; cross-link instead of repeating |
| W6 | No invented roles or personas — name the permission the code checks |
| W7 | No configuration or developer terms in a user-guide step; put them in a note or the developer guide |
| W8 | Labels, never keys (`New API key`, not `platform.blades.api-key.new-key`) |
| W9 | A label belongs to one interface: the classic back office and a new UI with other labels are not mixed in one procedure |
| W10 | A supported fact the reader needs is not left out because it is awkward (a key cannot be recovered) |
| W11 | Every procedure ends with its outcome |
| W12 | Minimum versions stated once, near the top, from release tags |
| W13 | A new page has a nav entry and neighbours; no orphan |
| W17 | No open question, TBD or "to be confirmed" on a page — leave the fact out and report it |
| W18 | Keep pages short (most site pages are under ~650 words); split by task before by interface |
| W19 | A third interface is not crammed into a page: one short note pointing to its own page, or nothing |

## File hygiene

- Preserve each file's **BOM** and **line endings** exactly (several pages carry a BOM; most are LF).
  Read bytes, edit text, write the same encoding back.
- Images: `media/` next to the page, lower-case, hyphenated, prefixed by the page name; PNG.
- Remove an image only when no page on the branch references it any more (search the branch first).
- No trailing-space or whitespace-only churn outside the edited lines.
