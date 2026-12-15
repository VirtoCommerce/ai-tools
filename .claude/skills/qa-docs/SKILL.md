---
name: qa-docs
description: "[QA Method] Use when a ticket, or a set of tickets (keys, an epic, a JQL), needs its documentation (per ticket: one Jira comment that links its Motion film — a film per ticket, or one for the set), or when a sprint's or version's tickets need release notes, or its key stories a Slides deck and/or a film. Called by /qa-test at its Stage 5 docs step; run by hand after /vc-test:qa-ticket. Not for BA analysis or user stories (/ba-analyze) or bug reports (/vc-fix:qa-bug)."
argument-hint: "<TICKET>[,<TICKET>…] | --epic <KEY> | --jql \"<query>\" [--video [<film-link>]] | release --sprint <SprintXX-XX> [--slides] [--film] | release --version <X.Y.Z> | <sprint> [--notes] [--slides] [--film]"
---

# /qa-docs — the documentation of a ticket or a set of tickets, and of a sprint

One ticket, one document, one comment — for a single ticket or for each ticket of a set (the keys named, an
epic's tickets or a JQL's, step 0); a film per ticket, or one for the whole set, as the person chooses. The document has three parts — **What's new**, **How to set it
up**, **How it works** — and is written for everyone who reads the ticket; there are no audience
variants. Its shape is [`template.md`](template.md); what may go into it is [`rules.md`](rules.md); the
screenshots, GIFs and the film are [`media.md`](media.md); the release aggregate is
[`release.md`](release.md).

**Runs in the main session and dispatches no subagent**: it needs a browser lane, the Artifact tool and
the tracker in one place — except the sprint mode, which dispatches its capture walks to lane specialists
([`sprint.md`](sprint.md)). It is an Observer and a Judge under
[`authoring-standard.md`](../../knowledge/agents/authoring-standard.md) §5.2 — it walks the stand and
states how the platform behaves — so it carries the `kb` read step (2) and write step (7); and, in the
sprint mode only, a Dispatcher, whose brief follows
[`agent-dispatch.md`](../../templates/agent-dispatch.md) ([`sprint.md`](sprint.md) §Material).

## Invocations

| Form | Does |
|---|---|
| `/qa-docs <TICKET>[,<TICKET>…]` · `--epic <KEY>` · `--jql "<query>"` | steps 0–8 below: a document and a comment per ticket; a film per ticket or one for the set |
| the same set `--video [<film-link>]` | put the film's link into each ticket's posted comment — the link given, else `film.url`: [`media.md`](media.md) §Hand-off |
| `/qa-docs release --sprint <S>` · `--version <V>` | the plain aggregate, no question and no stand: [`release.md`](release.md) §Aggregate |
| `/qa-docs <sprint>` [`--notes`] [`--slides`] [`--film`] · `release --sprint <S> --slides` / `--film` | the sprint mode — release notes, slides and/or a film of the sprint's key stories: [`sprint.md`](sprint.md) |

An argument that is not a ticket key and names a sprint (`sprint26-22`, `Sprint 26-22`, `26-22`) is the
sprint mode; read [`sprint.md`](sprint.md) and follow it instead of the steps below. `release --sprint <S>`
with no flag, or with `--notes` alone, is **not** the sprint mode: it keeps the plain aggregate, as it did
before the sprint mode existed.

`/qa-test` calls `/qa-docs <TICKET>` at its docs step, after the status hop, when its own run ends in Tested or
Done — that is `/qa-test`'s condition, not a gate of this skill (step 1). `/vc-test:qa-ticket` does not call it — QA runs it by hand when the ticket needs documentation.

## Steps

0. **Resolve the set.** Keys as given (comma- or space-separated), in that order. `--epic <KEY>`: JQL
   `parent = <KEY> AND issuetype not in subTaskIssueTypes() ORDER BY key ASC`; no result ⇒ the same with
   `"Epic Link" = <KEY>` (older company-managed projects). `--jql`: the query as given. Ask the tracker
   for `summary, status, issuetype` only. **No status filter**: the set is what the person named. Over
   `config/qa-docs.json` `film.maxSetTickets` tickets ⇒ ask once: narrow it, or go on. One key is a set of one,
   and nothing below changes for it.

   **The film question** — a set of two or more only, asked with step 1's: **a film per ticket** (the default)
   or **one film for the set** — and for one film, its shape, proposed from the tickets' titles and AC: **one
   feature** told as one, or **parts**, one per capability that does not touch the others ([`media.md`](media.md)
   §Film, step 5); the person may change it. One film ⇒ its title (the **set's name** below): for one feature,
   the feature's name; for parts, the epic's summary, else the person's (default: the features, joined).
   Record the answer as `film.set` (step 8).

   Every step runs **per ticket** — each ticket gets its own document and its own comment — except step 5
   with one film for the set (made once, from every ticket still in the set) and the questions: step 1's and
   step 6's are asked **once** for the whole set. A ticket refused at step 1 or 3 leaves the set with its reason (its
   `documentation.json` records it) and the rest go on; none left ⇒ stop. Show the set as one table before
   anything is captured — key, title, status, run folder, documentation already on it — and ask step 1's
   update / make question once for the whole table (per-ticket answers allowed).

1. **Read the run and the ticket.** Bind the run folder (`npm run --silent run:dir -- --ticket <TICKET>`,
   [`run-output.md`](../../knowledge/execution/run-output.md)). Input, either kind:
   - a `/qa-test` run — `summary.json` + `testing-checklist.md`;
   - a `/vc-test:qa-ticket` run — `verdict.json` + `testing-checklist.md` (no `summary.json`, no probed
     versions: §Shipped in in [`rules.md`](rules.md) takes them at capture time).

   Read the ticket's **status live** from the tracker ([`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §2)
   and record it (step 8). **No status is refused**: what the document may state is decided by the run's
   `PASS` rows and the change being on the stand, not by the board — the build check (step 1 of
   [`media.md`](media.md) §Capture) asks before it captures a stand redeployed since the run.
   Refuse, write nothing, and say why, when:

   | Refusal | When |
   |---|---|
   | `no-run` | the bound folder lacks `testing-checklist.md` plus `summary.json` or `verdict.json` — pruned by `reports:prune`, or the folder of another env. Name the folder read |
   | `verdict-not-pass` | the run's verdict (`summary.json` or `verdict.json` `verdict`) is not `PASS` or `PASS WITH NOTES` (`PASS_WITH_NOTES`): `FAIL`, `BLOCKED`, or none yet (a run still in progress). Its `PASS` rows do not make the change work: a *What's new* from them states what the run found broken. Say the verdict read |
   | `not-deployed` | the probed versions do not carry the change ([`rules.md`](rules.md) §Shipped in). A run that probed no versions (a `/vc-test:qa-ticket` run) is judged right after the capture probe (step 1 of [`media.md`](media.md) §Capture), before any frame is taken |
   | `not-user-visible` | no `PASS` row a person can act on ([`rules.md`](rules.md) §Evidence bar) |
   | `build-changed` | the stand runs another build than the run tested, and the person declines to document from it (step 1 of [`media.md`](media.md) §Capture) |

   A refusal is an outcome: no guide and no comment — only `documentation.json` (step 8) records it; the
   ticket leaves the set (step 0).

   **Then look for documentation already on the ticket** — it may have been posted from another machine or
   by the old 5-docs, which this checkout's ledger does not know. Read the ticket's comments
   ([`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §2; Jira: `getJiraIssue` with the `comment`
   field) and find one whose first line is **`Documentation — <TICKET>`** (wiki `h2.` or Markdown `##`),
   or the `comment_id` that `documentation.json` already holds. Also count as documentation the old 5-docs
   format — *For shoppers* / *For administrators* sections, sometimes one comment per audience — and any
   comment that is plainly a user guide for this ticket in another shape (a hand-written one);
   when unsure, show it and ask.
   - **Found** ⇒ say so, with its author and date, and ask once: **update that comment** (the steps below,
     then step 6 amends it — `--doc --amend <its id> --wiki --same-round "documentation update"`) or **leave it**
     (stop; record `comment_id`, `published: false`, `refusal: null`, `existing: true`). Never a second
     documentation comment. Several old per-audience comments ⇒ update the first; name the others and leave
     them for a person — never delete one. The update is refused with 403 (another person's comment) ⇒ hand
     the person the rendered body to paste; never retry with another token.
   - **Not found** ⇒ say the ticket has no documentation yet and **offer to make it**; on a yes, go on; on a
     no, stop and record nothing. This yes (and step 0's) starts the work only: it never approves a post —
     step 6's question is always asked, once the comments and film links exist to show.

2. **Ground what the document will state.** The `PASS` rows give the behaviour and the settings. Before
   the first live check:

   **Ask the base for this run's coordinates** — for each page path / GraphQL operation / endpoint in
   scope: `mcp__kb__kb_ask` (CLI: `npm run kb -- ask "<coordinate> <question>"`). Record hit ids; close
   each list by its handle (`kb_show`/`kb_none`); a miss is not a blocker. Rule: `CLAUDE.md` §Essential
   Rules → *Product context*.

   The documented mechanism comes from [`doc-sources.md`](../../knowledge/execution/doc-sources.md) —
   VirtoOZ through the connector, the module's README at the deployed tag — quoted with its URL.

3. **Capture** on a Playwright lane: build check first, then a demo data set made for the walk (never the
   run's fixtures; deleted by id after the last frame), then one full-viewport frame per step of every
   `PASS` scenario, the walk recorded as `{RUN_DIR}/capture-plan.json` and checked on a contact sheet before
   anything is built — [`media.md`](media.md) §Capture. Build the scenario GIFs — §GIF.

4. **Write the document** from [`template.md`](template.md) under [`rules.md`](rules.md), and save it as
   `reports/ba/<Domain>/<ticket>-<slug>-guide.md`. An existing guide for the ticket is amended in place,
   never forked. Check the size cap (§Size cap) and the payload rules (§Payload hygiene) before step 6.

5. **Make the film** — one Motion artifact per ticket, or one for the set (step 0), its length set by [`media.md`](media.md) §Film, from the same frames, at the pace and with the voice rule of [`media.md`](media.md) §Film.
   Its link becomes the guide's `Video:` line ([`template.md`](template.md) `{video_line}`) before step 6 renders
   it — with one film for the set, every guide's. Then a set's `film-narration.md` goes to the first ticket's run folder.

6. **Post — ask once.** Show the composed comments and film links (one each per ticket), and ask before
   posting; a yes posts each ticket's comment, a no posts none, and the person may drop single tickets. Each
   comment is an external write, and it is its run's one sanctioned documentation comment
   ([`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §0 rule 4). A decline posts nothing.
   With a film, the same question carries its sharing step and the post waits for the answer; a person who
   will not share it gets the comment without the `Video:` line (`film.linked` stays `false`) —
   the wording and the reason are in [`media.md`](media.md) §Hand-off, step 2.

   **The body is wiki markup, not the guide's Markdown.** The comment goes through the v2 API, where the whole
   body is wiki (tracker-ops.md §5c); a Markdown body shows literal `##` and renders no image. Render it, and
   post THAT file — always with `--wiki`: `tracker:comment` takes the v2 API only with `--wiki` or `--attach`,
   so a guide with no image, or an amend that re-attaches nothing, would otherwise go to the Markdown API,
   which refuses a wiki body:

   ```
   npm run tracker:wiki -- <guide.md> {RUN_DIR}/documentation.wiki.txt
   npm run tracker:comment -- --ticket <TICKET> --doc --wiki --body-file {RUN_DIR}/documentation.wiki.txt \
     --attach <img> …            # one --attach per screenshot and GIF the body names; none ⇒ leave it out
   ```

   **`--doc`, never a plain post or an amend of the result comment.** It records the documentation comment
   under its own ledger entry, so the run's result comment (5-report) stays the one every later correction
   amends and `summary.json` is not repointed. **A re-run amends** the comment `documentation.json` already
   holds — `… --doc --amend <comment_id> --wiki --same-round "documentation re-run"` — and `--doc` refuses a second
   post for a ticket this checkout's ledger already holds (another machine's comment is step 1's to find). The helper verifies the rendered body (one `<img>` per attached image, none left literal,
   [`reports-policy.md`](../../knowledge/execution/reports-policy.md) §5.0) — read its check, not the status
   code. Keep the comment's id. **Azure Boards:** `tracker:comment` is Jira-only — stop and post through
   `plugins/vc-fix/skills/qa-fix-routing/ado.mjs` (`upload-attachment`, then an HTML body with `<img src>`), [`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §5c.

7. **Bank what the run established** — for each platform behaviour the document states: matched ⇒
   `mcp__kb__kb_confirm`, contradicted ⇒ `kb_dispute`, base held nothing ⇒ `kb_capture` (CLI:
   `npm run kb -- capture`). Anchor = the route or request, never a label; contract:
   `.claude/knowledge/execution/kb-capture-contract.md`. Public base. List the ids in your output.
   Never asked; a write that does not land is listed as its `⚠ kb` line (same file, §Not written).

8. **Record** `{RUN_DIR}/documentation.json`:

   | Key | Value |
   |---|---|
   | `published` | `true` when the document was written |
   | `files` | the guide path(s) under `reports/ba/` |
   | `status` | the ticket's tracker status read at step 1 |
   | `film` | `{ "url": <film artifact URL or null>, "linked": false, "set": null }` — `linked` turns `true` once the posted comment carries the film link (step 6, or `--video`); `set` lists the tickets when one film covers the set |
   | `comment_id` | the posted comment's id, or `null` |
   | `comment_posted` | `false` when the person declined the post |
   | `refusal` | `no-run` · `verdict-not-pass` · `not-deployed` · `not-user-visible` · `build-changed` · `null` |
   | `versions_source` | `run` or `capture` |
   | `aggregated_into` | set later by `/qa-docs release` — the aggregate file that includes this ticket |
   | `existing` | `true` when step 1 found documentation already on the ticket (its id is `comment_id`) |

   A `null` refusal with `published: false` happens only with `existing: true` (the person chose to leave the
   ticket's documentation as it is): otherwise either the document exists or the reason does.

Then give the person the film link — and `--video`, when the comment went without it ([`media.md`](media.md)
§Hand-off) — and stop.

## What this skill never does

- Writes an instruction with no `PASS` row, documents a run that did not end `PASS` / `PASS WITH NOTES`, or a change the stand does not carry.
- Makes one film for several tickets unless the person chose it at step 0.
- Posts a documentation comment beside one already on the ticket — it updates that one, or leaves it.
- Creates a video or audio file, renders stills of the film, or attaches a video — the film travels as a link to its artifact.
- Posts a second documentation comment for the same run — `--video` amends the one there is.
- Drives any browser other than a Playwright lane ([`../../rules/vc-browser.md`](../../rules/vc-browser.md)).
