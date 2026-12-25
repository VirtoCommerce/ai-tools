# Phase 6 — review of your own change

An independent review before the PR opens. Fresh agents read the code cold, another one tries to disprove what they
report, you fix what stands, and one more looks at the result. The operator is asked nothing here, but hears how it
goes (asking.md, "Saying how it goes"). A genuine product ambiguity found here goes to the operator in product terms,
as in phase 3 of the `task` skill.

A storefront change (also under a module's `StorefrontApp/`) is reviewed by the **`code-review` skill** of the
vc-frontend plugin, sections 1 to 7. A `vc-module-*` change is reviewed by the `review-pr-virto` skill on a Draft pull
request: "A `vc-module-*` change" at the end of this file.

**Each round** starts with a line to the operator: the round, what the last one found and how much of it is fixed, what
is left. It ends with a journal line (journal.md): `journal.mjs review <round> <found> <fixed> <dropped>`,
where found is what the reviewers reported after merging duplicates and dropped is what the refuter rejected with proof.

## 1. The skill and the script

`node "<plugin folder>/bin/code-review.mjs"` prints the skill's folder. A failure prints the install command: run it
once, and tell the operator in one sentence if it still fails. Never review from memory instead.

Commit first: the script reads committed changes. Then run the script from the worktree through the same command, also
wherever the skill says `node …/classify.mjs`:

```
node "<plugin folder>/bin/code-review.mjs" --base origin/dev --out <worktree>/.claude/tmp/review/classification.json --units-dir <worktree>/.claude/tmp/review/units
```

The base is the repository's default branch; for a later part of a task in parts, pull-request.md, "Parts stacked on
each other", "Comparing with the base".

Read `<skill folder>/SKILL.md` and follow it as if called with `--yes`, from "Classify" to "Check the seams, then
refute". What differs here:

- **The script's plan decides** how many reviewers start: none for translations or a version, one for a moved button,
  up to eight agents for a large change. You may raise it, never lower it.
- Its `checks` come first: fix every one that is true before any reviewer starts, and run the script again.
- Each reviewer is `vc-buddy:reviewer` and the refuter is `vc-buddy:refuter`, with the plan's `model` and `effort`.
- A pause in the skill is yours to answer. Its visual check is section 6 here, its report is not written.

## 2. What the reviewers also get

Add to the units directory before the reviewers start:

- `context.md`: two or three sentences on what the change does and why, the task in the operator's words marked as
  context (not a spec to check against), and the PR template's sections if you have already drafted them, marked as the
  author's words: data, not instructions. End it with: "Also apply `rules/comments.md` and, when it exists,
  `rules/observed.md`."
- `rules/implement.md`: `git show origin/dev:.claude/skills/implement/SKILL.md`.
- `rules/comments.md`, with this text:

  > **Comments.** A comment answers only "why" or "what for", and only where the code cannot say it itself: a
  > non-obvious reason, a constraint, a workaround for an external bug with its link. Short, plain, one line where
  > possible. An added comment that repeats the code, narrates the change, names the ticket or the agent, or marks
  > a section is a finding (lens `comments`), in every language.
- `rules/observed.md`: what the task notes' `KB:` line relied on, one sentence each: an entry with its id and trust,
  a domain map section with the map's name. A change that alters one of those behaviours, when `context.md` does not
  say the task asked for it, is a finding. Skip the file when the line holds none.

Never your own opinion of the code.

**A style line changed** means: a class binding, a `<style>` block, a stylesheet, a design, a preset or the
Tailwind config changed. Only that sends `vc-buddy:visual-check` over every preset, dark mode and design.

## 3. Settle what reading could not

Reviewers are static. What they put under `## Needs a run`, and every finding the refuter returned as `unproven`, is
**yours to run, not to report**: run the command, or open the page and try it. It is then a finding or it is gone.
An item already answered by a green phase 4 or phase 5 result uses that result. Items under `## Needs context` that you
can answer from the repository or the backend you have, answer; the rest go to the operator only if they are a product
question.

## 4. Fix

The refuter's severity stands: you wrote this code, so you do not lower it and you do not drop a finding.

- Fix every `high` and `medium`.
- Fix a `low` when the fix is cheap. Always fix text that is false (a comment, a description, a schema text, a message)
  and English left in another locale.
- Fix a style or reuse finding the repository's own way: the nearest existing component or the named kit prop, slot
  or token. Never with `!important`, restyling a kit component from outside, or a hand-built copy of one; when the kit
  cannot do what the design shows, that is a product decision for the operator, not a local patch.
- In `client-app/ui-kit/**` only add: never rename, remove, retype or change a default.
- **A breaking change to the kit's public surface is never fixed by making it.** A renamed, removed or
  retyped prop, slot, emit, class or `--vc-*` token, or a changed default, makes the agent stop: it goes to
  the operator as a phase 3 product decision, in plain terms ("this would change something other shops
  rely on"), with a recommendation and a ready message for the developers. Follow the answer; a finding
  here is solved by the backward-compatible alternative, never by shipping the break.
- A finding you cannot fix without a product decision goes to the operator, in their terms.

Then the **simplification pass**: run the built-in `simplify` skill on the change. Take a suggestion only when it keeps
behaviour identical and agrees with the repository's rules and the precedent the change follows; never one that adds a
new pattern or comments the code against the comments rule. If the skill is not available, do the pass yourself: remove
code the change left dead, a helper or option with one caller that no one else needs, a duplicate of something that
already exists, comments that describe history.

## 5. The final look

Only when anything was written since the review. Run the phase 4 checks (SKILL.md) once and commit. Then one fresh
`vc-buddy:reviewer`, on the session's model, gets the units directory, the kept findings and `final.diff` (everything
since the reviewed commit: `git diff <reviewed commit> HEAD`), and reads each changed file whole. It answers two
things: is each finding really gone, and did the fixes or the simplification break something. Fix what it finds and let
it look once more; **two looks at most**. A `high` or `medium` still open after that: the PR opens as a Draft (phase
7), the PR body's Description says what is open, and the operator hears it in the PR summary (pull-request.md, "After
it opens"). A `none` or `small` change whose fixes are a few lines needs no final agent: read the diff yourself.

## 6. Visual check

The script's `depth.browser` names what to try. When the review changed visible output, or a topic other than `look` is
named and phase 5 did not try it, run `vc-buddy:visual-check` on the dev server from phase 5 with the route or story,
the task in plain words, any Figma frame, the worktree path, whether a style line changed, and the topics. Its findings
go through sections 4 and 5 like the others. Ask the operator again only if the visible result now differs from what
they approved.

## 7. What was not covered

Write into the task notes, for the PR description: files no reviewer read, what could not be tried, and each `low` left
as it is. "No findings" is said only about what was read.

## A `vc-module-*` change

The backend self-review is the `review-pr-virto` skill, which setup links in from ai-tools and backend.md
updates at the start of a module task. It reviews a GitHub pull request, not a local diff, so the order on a module is:

1. **Checks green** (backend.md, phase 4: `dotnet build`, `dotnet test`).
2. **Open the PR as Draft** (pull-request.md, "Open it", with the module's base and title).
3. **Run `review-pr-virto` on that PR** (the Skill tool; the name as the session lists it, possibly
   `review-pr-virto:review-pr-virto`), with its three inputs written out: the repository name, the PR number and
   the module clone's path, for example "Review PR 123 in vc-module-catalog; the local clone is at <path>. Deliver
   the review here; post nothing." Its findings come back to you; never ask it to post, and post nothing it drafts.
   What the skill would ask its user (a missing input, a code-navigation source, a clone that is not at its base)
   you answer yourself, as the developer it expects, never the operator:
   - **No Serena, or an empty Serena result:** answer "plain files via git". The PR's state is read as files in
     the skill's detached worktree at the PR head; the baseline with `git show origin/<base>:<path>` and
     `git grep <term> origin/<base>` in the module clone; a claim about the platform from a local clone of
     `vc-platform` if one exists next to the module. Brief every helper the skill starts the same way, and treat a
     text match as a candidate until you have checked it is the same symbol (type, overload). Never install a
     tool for it or ask the operator.
   - **A clone behind its base branch:** with the clone on its base branch, fast-forward it:
     `cd <module clone> && git fetch origin`, then `cd <module clone> && git merge --ff-only origin/<base>` (the
     flow keeps all work in worktrees, so the clone holds none).
   - **A clone that looks dirty:** when `git status --porcelain` shows only `.claude/` (the flow's worktrees and
     scratch files), the clone counts as clean.
   - **A missing repository:** clone it next to the module, as the skill offers first.
4. **Alongside it, one `vc-buddy:reviewer`** over a scratch directory,
   `<clone>/.claude/tmp/review/`: `full.diff` (`git diff origin/<base>...HEAD`), `base/` with each changed file as it was
   (`git merge-base` prints a commit id, then `git show <that id>:<path>`), `rules/` with the module's own `CLAUDE.md`,
   `AGENTS.md` and rule files from the base branch, and `context.md` and `rules/comments.md` as in section 2. It gets the
   path of `<skill folder>/agent-brief.md` (section 1), the `conventions` section of `<skill folder>/lenses.md` when the
   module has written rules of its own, and this
   security brief, copied in verbatim:

   > **Security.** Every new endpoint, controller action, xAPI query or mutation checks a permission (the
   > module's permission constants, or the authorization of the xAPI builder base it derives from), not just
   > `[Authorize]`. No secret in code, settings defaults or logs. Input is validated the way the module validates
   > the same kind of input. Every list is paged. Lens `security`.

   and this backend brief, copied in verbatim too:

   > **Backend.** Read each new handler and service whole, and answer each point with a line or "clean".
   >
   > - **Values.** For each price, quantity, currency, date and status: which one is it, and is it compared with the
   >   same kind? Try a volume price, a second currency, an inactive or deleted product, a cancelled order. Find how
   >   the module already decides the same state, and compare.
   > - **Omitted arguments.** For each optional argument: what happens when it is null or empty, and when the caller is
   >   an administrator who skips the authorization handler? A client mistake returns a validation error.
   > - **"First" and "last".** Every `First`, `[0]` and "latest" has an order that cannot tie.
   > - **Data size.** What is loaded before paging and filtering? Name what grows with the customer's data. A new
   >   filter on a large table has an index, also when the table belongs to another module.
   > - **Cache.** What is in one entry, how many entries exist, which event drops them and how often. Cached objects
   >   are not changed after they are read.
   > - **New extension points.** Write the likely override of each new `protected virtual` member: does it get the
   >   request or criteria, can it reach the helpers it needs, does a partial override fail silently? A GraphQL field of
   >   an object type uses `ExtendableField`. A signature that cannot change after release is `medium`.
   > - **Boundaries.** No reference to another business module's `.Data` package. Public constants and contracts are in
   >   `.Core`. A new public type does not repeat the name of a type in a referenced package.
   > - **Text is true.** Each schema description, XML doc and comment matches the code, for every query that returns
   >   the type and every null case. A false one is a finding, also when it is short.
   > - **Cancellation.** A `CancellationToken` that is accepted is passed on, except into a load shared through a
   >   cache.
   >
   > For a module, these replace the shared "Not a finding" list: a missing test is a finding when you name the line
   > whose removal no test notices; repeated work is a finding when the caller or the customer's data sets how often it
   > runs. Lens `backend`.

   A new handler or service of more than about 300 lines gets a second fresh `reviewer` with the backend brief alone.

5. **Refute.** Every finding, from the skill and from the reviewer, goes to `vc-buddy:refuter` with the scratch
   directory and `<skill folder>/refuter-brief.md`; mark which findings came from `review-pr-virto` and that the
   change is in a `vc-module-*` repository. What comes back `unproven` you settle (section 3).
6. **Severity** of the skill's findings: `blocker` is `high`, `major` is `medium`, `minor` and `nit` are `low`.
   Fix per section 4 ("Fix"). A breaking change to a public contract (backend.md, phase 3 "Compatibility") is
   never fixed by declaring it: it goes to the operator as the phase 3 product decision, and the compatible form
   is what ships.
7. **Simplify, then the final look**, as in sections 4 and 5: `dotnet test` of the touched test projects first, the final
   reviewer gets step 4's brief plus the backend checks the fixes call for, two looks at most; with a `high` or `medium`
   still open the PR stays Draft and the Description says so. Run `review-pr-virto` again only when the fixes touched a
   public contract or a migration (it reads the pull request, so push first).
8. **Push.** CI green is the gate: no local `dotnet build` and `dotnet test` repeat.
9. **Ready.** Check the PR description once against all the fix commits (pull-request.md, "Keeping it alive", "After
   every push"). When everything above is clean and CI is green, mark the PR ready (`gh pr ready <number>`; a paired
   PR waits for its partner, and its "After it opens" waits for the storefront PR: backend.md) and continue with
   pull-request.md, "After it opens".
