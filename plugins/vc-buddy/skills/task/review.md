# Phase 6 — review of your own change

An independent review before the PR goes to people, done by a review skill: `code-review` of the vc-frontend plugin for a
storefront change (also under a module's `StorefrontApp/`), `review-pr-virto` for a `vc-module-*` change. The skill owns
how the code is read, how deep, and how findings are checked; this file holds what you give it and what you do with
the result. Never review from memory instead of the skill.

**It runs in a session of its own** ([side-session.md](side-session.md), "The code review"). Here: the questions before it, the
Draft, the context file, and everything the operator hears. There: from the step that runs the review skill to the last
commit. The closing question's yes starts it.

## Before it starts

The product is settled first, so that nothing is reviewed and then redone. With the page open, and its empty, error and
mobile states named when the change has them, ask your own open product questions, then the closing one, always with
the reason in one sentence: "Всё работает и выглядит так, как ты хотел? Дальше проверка кода, она пойдёт в соседней сессии. Если хочешь что-то
поменять, лучше сейчас: после правок её придётся запускать ещё раз, а это долго и дорого." Buttons: yes, check the code /
I want changes. A change with nothing to see
needs no question. After the yes, or at once without a question: `cd <worktree> && node "<plugin folder>/bin/state.mjs" shown`
(a hook stops the review without it).

When they want something changed later, do it:

- **while the review runs:** stop its session, build the change, show it, ask the closing question again, start the review anew;
- **after the review:** build, show, ask, commit, and review again: the skill's `own-change.md`, "A change after the review", says
  from which base and what to add to the context, because new code can change how the reviewed code behaves. Keep the
  commit the review ended on, and what it fixed, in the task notes.

## What the operator hears

A review skill speaks to developers. **Its output is for you: never pass it on**, not as a table, a list of findings or a
quote, also when the skill says to show or ask. No tiers, severities, file names or agents. Three lines at most:

- **At the start:** what is happening and how long, with a basis (asking.md, "Saying how it goes").
  > Код готов. Сейчас его независимо проверяют на ошибки, обычно это минут 10. От тебя ничего не нужно.
- **When the findings are in:** how many are real, the one or two a user would have noticed, what is next.
  > Нашлось 4 проблемы, исправляю. Самая заметная: при медленном интернете кнопка срабатывала дважды.
- **At the end:** the result, and honestly what is left. Nothing found is one short line.
  > Всё исправил и перепроверил. На экране ничего не поменялось. Пройдут проверки, позову ревьюеров.

They are asked only when the answer changes what the shop does or shows, one question at a time (asking.md, "How to ask"):

- **A finding against what they decided or approved** is never fixed silently. Say what happens to the shopper, and
  recommend: "Ты просил скрывать пустой блок. Но тогда покупатель не поймёт, что доставки нет. Предлагаю короткую
  надпись вместо пустоты."
- **A fix changed what they saw:** show the new look and say why.
- **A choice the task does not settle** goes to them in product terms, as in phase 3 of the `task` skill.

A technical choice, a disagreement between reviewers, an agent that failed or a second look are yours.

When it is over, on the final commit: `cd <worktree> && node "<plugin folder>/bin/state.mjs" reviewed`. A hook keeps the PR a
Draft while its code is newer than that. After a small later fix (CI, a typo) read its diff yourself and run it again; after
anything more, "Before it starts" above.

Close with a journal line (journal.md): `journal.mjs review <round> <found> <fixed> <dropped>`, where dropped is what the refuter rejected with proof.

**A style line changed** means: a class binding, a `<style>` block, a stylesheet, a design, a preset or the
Tailwind config changed. Only that sends `vc-buddy:visual-check` over every preset, dark mode and design.

## A storefront change

1. **Checks green and committed** (phase 4): the skill reads commits. Then open the pull request as a **Draft**
   (pull-request.md, "Open it"), so CI and its build run during the review; one line to the operator with the link. Its
   summary ("After it opens") waits for the end of the review.
2. **Write what you know** into `<worktree>/.claude/tmp/review/context.md`:
   - two or three sentences on what the change does and why; the task in the operator's words, marked as context, not a
     spec to check against; never your own opinion of the code;
   - what the operator decided or approved, one line each, from the task notes, and: "a finding against one of these is
     a question, not a fix";
   - what the task notes' `KB:` line relied on, one sentence each (an entry with its id and trust, a domain map section
     with the map's name), and: "a change that alters one of these, when the task did not ask for it, is a finding".
3. **Start the review's session. It runs `code-review`** (the Skill tool; the name as the session lists it, `vc-frontend:code-review`) with
   `--own --base origin/dev --context <that file>`. The base of a later part of a task in parts: pull-request.md, "Parts
   stacked on each other", "Comparing with the base". When the session does not list the skill, run
   `claude plugin install vc-frontend@ai-tools` and ask the operator to open a new session in the same folder.
4. **Its browser step** is `vc-buddy:visual-check` on the dev server from phase 5, with the route or story, the task in
   plain words, any Figma frame, the worktree path, whether a style line changed, and the topics the script named that
   phase 5 did not try.
5. **What it hands back:**
   - its questions: "What the operator hears". A breaking change to the kit or to what plugins use is said as "this would
     change something other shops rely on", with a recommendation and a ready message for the developers;
   - a proposed split: yours to decide by parts.md; the operator is offered it only when parts.md would offer it;
   - a `high` or `medium` still open: the PR stays a Draft, its Description says what is open, and the
     operator hears it in the PR summary (pull-request.md, "After it opens");
   - what was not covered goes into the task notes, for the PR description.

## A `vc-module-*` change

The backend self-review is the `review-pr-virto` skill, which setup links in from ai-tools and backend.md
updates at the start of a module task. It reviews a GitHub pull request, not a local diff, so the order on a module is:

1. **Checks green** (backend.md, phase 4: `dotnet build`, `dotnet test`).
2. **Open the PR as Draft** (pull-request.md, "Open it", with the module's base and title).
3. **Start the review's session. It runs `review-pr-virto` on that PR** (the Skill tool; the name as the session lists it, possibly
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
4. **Alongside it, one `vc-buddy:reviewer`** over a scratch directory, `<clone>/.claude/tmp/review/`: `full.diff`
   (`git diff origin/<base>...HEAD`), `base/` with each changed file as it was (`git merge-base` prints a commit id, then
   `git show <that id>:<path>`), `rules/` with the module's own `CLAUDE.md`, `AGENTS.md` and rule files from the base
   branch, and `context.md` as for a storefront change. When the module has written rules of its own, it also checks the
   added lines against them, rule file by rule file, quoting the rule. `rules/comments.md` holds this text:

   > **Comments.** A comment answers only "why" or "what for", and only where the code cannot say it itself: a
   > non-obvious reason, a constraint, a workaround for an external bug with its link. Short, plain, one line where
   > possible. An added comment that repeats the code, narrates the change, names the ticket or the agent, or marks
   > a section is a finding (lens `comments`), in every language.

   It gets this security brief, copied in verbatim:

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
   >   filter on a large table has an index, also when the table belongs to another module. A `Contains` over a list with no
   >   upper bound is read in batches: SQL Server takes at most 2,100 parameters in one command, and tests on SQLite or
   >   PostgreSQL do not show it.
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
   directory; mark which findings came from `review-pr-virto`. What comes back `unproven`, and what a reviewer put under
   `## Needs a run`, you settle by running it: it is then a finding or it is gone.
6. **Severity** of the skill's findings: `blocker` is `high`, `major` is `medium`, `minor` and `nit` are `low`.
   The refuter's severity stands: do not
   lower it. Fix every `high` and `medium`, a `low` when the fix is cheap, and always text that is false. A breaking change to a public contract (backend.md, phase 3 "Compatibility") is
   never fixed by declaring it: it goes to the operator as the phase 3 product decision, and the compatible form
   is what ships.
7. **Simplify, then the final look.** Run the built-in `simplify` skill; take only what keeps behaviour identical and
   follows the module's rules and precedent. Run `dotnet test` of the touched test projects and commit. If anything was
   written since the review, one fresh `reviewer` gets the kept findings, the diff since then and step 4's briefs the
   fixes call for: is each finding gone, did the fixes break something. Two looks at most; with a `high` or `medium`
   still open the PR stays Draft and the Description says so. Run `review-pr-virto` again only when the fixes touched a
   public contract or a migration (it reads the pull request, so push first).
8. **Push**, back in the task's session. CI green is the gate: no local `dotnet build` and `dotnet test` repeat.
9. **Ready.** Check the PR description once against all the fix commits (pull-request.md, "Keeping it alive", "After
   every push"). When everything above is clean and CI is green, mark the PR ready (`gh pr ready <number>`; a paired
   PR waits for its partner, and its "After it opens" waits for the storefront PR: backend.md) and continue with
   pull-request.md, "After it opens".
