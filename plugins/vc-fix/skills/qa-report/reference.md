# /qa-report — reference

Read selectively by [`SKILL.md`](SKILL.md). Nothing here restates a number: budgets live in the template
front-matter, the verdict vocabulary in `lib/model.mjs`.

## The lede

Every comment opens with a required `{{LEDE}}`: one to three sentences saying what happened. It is the
one part no machine record can supply, so the **calling skill writes it**; the renderer validates that it
is present and within the template's `lede_max`, and will never compose, shorten or trim one. `--lede`
is a required flag; `lede` inside `--extra` satisfies it equally, and the flag wins. Absent or over
`lede_max` ⇒ exit 2.

What the opening must answer, per kind:

| Kind | Answer |
|---|---|
| `test` | What the ticket now does (or fails to do) on the surface a user touches — and, on a non-pass, what that blocks. |
| `fix` | Whether the reported behaviour is gone, in the words of the original STR; if not, what still happens. |
| `regression` | Whether the release can go out on this run; on a non-GO, which area fails and why it matters. |
| `smoke` | Whether the environment is fit to test on; on a NO_GO, what is broken first. |

Four ways a lede fails review:
1. **Restating the strip** — "12 of 14 passed" in words; the counts line under it already says so.
2. **Ticket-speak** — AC ids, internal phase names or pipeline vocabulary instead of what a user sees.
3. **Describing a code site** — a file, component or query name rather than observable behaviour.
4. **Hedging the verdict** — a lede that disagrees with, or softens, the verdict in the heading.

## Templates

`templates/comment-<kind>.md`, front-matter keys: `kind`, `budget` (max chars of the comment's
Markdown), `lede_max` (max chars of the lede), `trim` (the lists collapsed to `+N more` when over budget,
**in the order given**: the first list down to one item, then the next — so the list a reader needs most,
the filed bugs, goes last). Slot syntax: `{{KEY}}` value · `{{#L}}…{{/L}}` per item of list `L` (`{{.}}`
the item) · `{{^L}}…{{/L}}` when `L` is empty · `{{?L}}…{{/L}}` when `L` is non-empty (a scalar: when it
is set) · `{{L_MORE}}` the items that were collapsed — "in the full report" only when the comment carries
a page link, since every collapsible list is on the page in full. The budget is measured on the Markdown
**before** the dialect transform, so one run fits in every dialect (wiki and HTML markup are not
counted); the posting helper appends its `**Attached:**` line after fitting, so a comment carrying an
attachment measures slightly over — deliberate, not a defect. **A budget is changed in the template, in
a PR, never by hand in a run.** Exit 3 means the comment cannot fit even fully collapsed; the fix is the
template.

## Sources

| Kind | Machine record | Fields read |
|---|---|---|
| `test` | `summary.json` | ticket, verdict, environment, build, date, case totals, `ac_analysis.ac_dod_estimate` (AC / DoD), the regression block, business rules verified, `to_fix` (the **To fix** table: `id`, `what`, `severity`, `ref`, `status`; optional `repro` `{ impact, repo, file, where, steps[], expected, actual, found_by[], snippet: { caption, lang, text } }` → its row of the ONE **What to fix and how to reproduce** table: what is broken + why it matters · numbered steps + the check that found it **by title, never an internal id** · ✅ expected / ❌ actual · repo + file:line. Keep cells short (≤3 steps, one line each for expected and actual); the long explanation stays in the draft. Never trimmed. `snippet` is the server's own response as confirmation, rendered verbatim as a code block under the table ("Server response (evidence)"); keep it an excerpt, no tokens or hosts), `bugs_filed`, `suggested_tickets` (`type`, `what`, `severity`), `bugs_not_filed`, `release`, `report.page_url`, `screenshots`, `ac_rows` (`id`, `title`, `result`, `reason`, `rows` → the page's Conditions table as "title (AC-n)"), `operator_verdict` (§Verdicts) |
| `fix` | `verification-summary.json` | ticket, verdict, environment, build, date, checklist totals, STR and baseline results, `before_after[]`, regression / side-effect issues, `bugs_filed`, `evidence_artifact` |
| `regression`, `smoke` | the run folder `suite-*-results*.json` | per suite: id, name, environment, start / completion, each case's status, id and title. A suite with no `completedAt` is an unconsolidated run — refused |

**A `/vc-test:qa-ticket` round → `summary.json`** (`from-vc-test.mjs`; `render.mjs` runs it when the round's
`verdict.json` — in the run folder, or the newest `rounds/round-<N>/` after `close` — is newer than `summary.json`).
From `verdict.json`: `verdict`, `ac_rows` (its `acs`, with `ac_dod_estimate.ac_coverage_pct` = the share decided
PASS or FAIL), and the bugs — in scope with no key ⇒ `to_fix` (`F-n`, the check named by its checklist Item's first
clause, the row ids only as a citation), a key ⇒ `bugs_filed`, out of scope with no key ⇒ `bugs_not_filed`. From
`test-strategy.md`'s `## Round N`: `date`, `environment` (`Stand:`), `build.pr_build` (`Build:`). From the round's
`testing-checklist.md`: the case totals. Never supplied, so absent: the regression block, business rules,
`suggested_tickets`, `release`, a fix's repro steps. Kept from the old `summary.json`: `tracker`,
`status_transitions`, `report`, and an `operator_verdict` set after that `verdict.json` was written.

`before_after[]` items: `check`, `before`, `after`, and optionally `before_shot`, `after_shot`. A
VERIFIED / VERIFIED_WITH_NOTES / NEW_REGRESSION verdict without a pair is refused: a fix is proven by a
red-to-green pair. A `verification-summary.json` written before `/qa-verify-fix` reported through `qa-report` has no
`before_after[]`, so `/qa-report <KEY>` on an old verified fix exits 2 — add the pair from the run's
evidence, or leave the old comment as it is. Case `notes` are dropped on purpose — they are free text that carries account emails and fixture detail, which
belong in the run folder and never in a ticket comment.

## Verdicts

The vocabulary per kind is `lib/model.mjs` `VERDICTS`. A `test` and a `fix` verdict come from the machine
record; a `regression` / `smoke` verdict is the pipeline's own quality-gate verdict and is passed in
with `--verdict`, because a run folder records none.

**`operator_verdict` `{ value, reason, by, at }`** (`test` only): the operator's override of the generated
`verdict`, which stays as it was. It drives the heading, and the comment adds "Verdict: X (operator) — generated: Y,
because <reason>". No `reason` ⇒ exit 2. Set it with `from-vc-test.mjs <run folder> --operator-verdict <V> --reason
"<why>" --by <who>`; a newer round's `verdict.json` drops it, since it answered another verdict.

## Internal ids

A comment never carries a bare internal id — `AC-n`, `C-n`, `SC-n`, `S-n`, `VIS-n`, `PIX-n`, `PB-n`, `R-n`, `B-n`: a
developer cannot read them. One is allowed only in brackets after plain words in the same line or table cell
("Discount shown on the cart (AC-2)"). Tracker keys, file names, URLs and code blocks pass. `render.mjs` refuses
(exit 2, each line named) before writing, and the ai-tools repo's `tracker:comment` before posting — one function,
`../../scripts/lib/report-ids.mjs`. The page may show ids: it has room to say what each one is.

## Dialects

| Tracker | `--dialect` | Why |
|---|---|---|
| Jira | `markdown` | A Jira comment body is Markdown. |
| Jira, with screenshots | `wiki` | A screenshot shows inline only if the file is attached to the issue first and then referenced as `!name.png\|width=N!` (N = the image's own width, capped at 700; the renderer reads it from the file) through the Jira **v2** comment API, which makes the whole body wiki markup. A Markdown image path posts `200 OK` and renders nothing. |
| Azure Boards | `html` | An Azure Boards work-item comment body is HTML. |

Fuller treatment in the ai-tools repo: `.claude/knowledge/execution/tracker-ops.md` §5a / §5c.

## Publish gate

The one source for whether a report page is published (moved here from `/qa-verify-fix` 6A).

- **Native project** (`projectType` other than `client`): publishing uploads a run's
  evidence to an external host, so publish `page.html` as an Artifact **only after the operator agrees**
  (`--confirmed` covers posting the comment, never this). On agreement the link goes into the comment and
  the ticket's machine record; a private page reaches no one, so the operator sets sharing to the
  organisation. A decline keeps the page local and the comment stands alone.
- **Client project**: nothing is published by default. The page is a local file (`evidence.html` for a
  fix, in the ticket folder) and may ride on the post as an attachment inside the client's own tracker.
  An Artifact only on the operator's explicit request, after scrubbing every client host, path,
  identifier and datum — and **NEVER for a client-owned-code bug** (the fix lives in the client's own
  repository, not a VirtoCommerce one), whatever the operator asks: client code and data never leave the
  client's project. When unsure whether the code is the client's, keep the page local. (In the ai-tools
  repo: `.claude/knowledge/execution/quality-gates.md` §2a.)

## Extras

`--extra file.json` accepts a closed key list; an unknown key is exit 2.

| Key | Shape |
|---|---|
| `title` | string — page title |
| `lede` | string — the same slot as `--lede`; the flag wins |
| `rows` | array of `{ id, text, result, evidence }` — the page's case table |
| `areas` | array of `{ area, cases, result }` — accepted for the page; the `test` comment has no "What was tested" table since 2026-11-10 (it shows what failed and how to reproduce it instead) |
| `questions` | array of strings — the "Open questions" section. A question is what needs a DECISION, not a defect: a defect goes in Findings with a ticket. Absent ⇒ no section at all |
| `notTested` | array of `{ item, reason }` |
| `context` | array of `{ label, value }` — page-only context lines |
| `shots` | array of image paths, appended to the model's own — **relative to the source record's folder** (the image root); one outside it, or missing, is exit 2 when embedding |

An entry that is not an object, in `rows`, `areas`, `notTested` or `context`, is exit 2 naming the key and shape. `questions` is a plain string array.

`--set KEY=VALUE` overrides one template line (e.g. `BUILD`) and is for a fact the record lacks.

## Out of scope: the round-delta comment

A re-test round's delta block is still hand-typed (`--same-round`, `tracker-ops.md` §0 rule 5).
Deliberately not a `qa-report` kind on this branch: giving it one is a feature, not a fix.

## Why no hook

Rendering is invoked by the pipelines that finish a run, not by a hook on a file write: a hook cannot
ask the one yes/no question, cannot know the tracker, and would post from a half-written record. The
skill is the step; `render.mjs` is the deterministic part it calls.

## Callers

| Caller | Call |
|---|---|
| `/qa-test` Close | `qa-report <TICKET> --kind test --extra <extra.json>` from the run's `summary.json`, **no `--confirmed`**: it hands the question to `qa-report`, which asks once |
| `/qa-verify-fix` Step 6 | `qa-report <TICKET> --kind fix --lede "…" --confirmed` |
| `/qa-regression` | `qa-report <RUN_ID> --verdict <v> [--ticket K] --lede "…"` |
| `/qa-smoke` | `qa-report <RUN_ID> --verdict <v> --lede "…"` |
| A person | any of the above without `--confirmed`; the skill asks once |
