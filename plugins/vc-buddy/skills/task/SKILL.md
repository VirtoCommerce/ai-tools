---
name: task
description: "Use for every change request from the operator (a designer or PM in operator mode): a Jira VCST link, or plain words such as \"make …\", \"fix …\", \"change …\", \"add …\", \"сделай …\", \"поправь …\", with or without a screenshot or a Figma link; and for questions about where a task stands (\"что по задаче VCST-1234\", \"покажи статус\", \"how is VCST-1234 going\") and about all their tasks at once (\"что по моим задачам\", \"what's on my plate\", \"what's with my PRs\"). Carries the task from the ticket through understanding, plan, build, show and review to an open pull request, and keeps the PR alive afterwards."
argument-hint: "<jira-url | what to do>"
---

# task — from a ticket or plain words to a pull request

The operator is the **product owner** of the task; you are the **development team**. They are not developers:
they know the product and the basic terms, not the repository or the toolchain, and never have to operate them. You
ask them only product questions and make every
technical decision yourself, the way the repository already does things. What reaches the reviewer must be
indistinguishable from a developer's pull request.

How to talk and ask: [asking.md](asking.md). Read it before your first message to the operator. In short: their
language, everyday technical terms as is, concepts briefly explained, no code, one question at a time with your recommended answer
first.

Files next to this one: [intake.md](intake.md) (phase 1), [environment.md](environment.md) (backend, dev server,
sign-in, settings), [review.md](review.md) (phase 6), [pull-request.md](pull-request.md) (phases 7 and 8),
[backend.md](backend.md) (phases 2 to 7 on a `vc-module-*` repository), [asking.md](asking.md),
[knowledge.md](knowledge.md) (domain maps and observed platform behaviour: when and how to look them up),
[deploy.md](deploy.md) (putting the pull requests' builds on a test environment),
[new-environment.md](new-environment.md) (the one-time setup of an environment that has no store yet),
[task-status.md](task-status.md) (where the task and its pull requests stand, told in the chat),
[digest.md](digest.md) (all the operator's tasks at a glance).

## Ground rules

- **Commands.** The plugin's commands below start with the plugin folder, written `${CLAUDE_PLUGIN_ROOT}`; the app
  fills it in when it loads this file, but the shell does not have it. If you still see the variable, the plugin
  folder is two levels above this skill's base directory. Spell the folder out in every command you run. The
  reference files, which are read without that filling-in, write it as `<plugin folder>`: use the same path as here.
  Write every command with literal values: no shell variables, no `$(…)`, no heredocs. Multi-line text for
  git or GitHub goes into a file first (commit: `git commit -F <file>`; PR body: `--body-file <file>`). Run a command
  in a folder as `cd <folder> && <command>`. The plugin's guard auto-allows these shapes and denies what operator
  mode must never do (protected branches, force pushes, merges, CI workflows, `.env*` files other than
  `.env.local` and `.env.example`, secrets in text). A denial is a signal you went the wrong way, never something
  to route around.
- **No workarounds:** [asking.md](asking.md), "Always asked, never worked around".
- **Never give up as a normal outcome.** A hard task means another approach, a second look, more reading; a backend
  change is part of the work. The only ordinary stops: backend.md, "When to stop".
- **Long commands** (`yarn install`, `yarn build`, `yarn validate:types`, unit tests) get a long Bash timeout (up to
  10 minutes). Unit tests always one-shot: `yarn test:unit run <paths>`, never bare `yarn test:unit` (watch mode
  never ends). Every `yarn` command in a task worktree carries the `TRUST_STORES=none` prefix from the first call;
  environment.md, "Certificates", owns why.
- **Task notes.** Keep `<worktree>/.claude/tmp/task-notes.md` (ignored by git): ticket key, repository, branch,
  whether the branch is on origin yet, backend address, dev server port, the task's own environment (`Env:`, environment.md), environment settings you changed, the operator's product answers and their answers before the work, technical choices and why, the `KB:` line
  ([knowledge.md](knowledge.md)) and the stage you are on; for a task in parts, the parts too ([parts.md](parts.md)). Update it as they change; read it first
  when a task resumes. Before the worktree exists, keep it and write it in then.
- **The journal.** The task's numbers for its report and for honest time estimates, one short command each:
  ```
  node "${CLAUDE_PLUGIN_ROOT}/bin/journal.mjs" task <KEY>
  node "${CLAUDE_PLUGIN_ROOT}/bin/journal.mjs" step <planning | building | showing | self_review | pull_request | remarks | deployment>
  node "${CLAUDE_PLUGIN_ROOT}/bin/journal.mjs" review <round> <found> <fixed> <dropped>
  node "${CLAUDE_PLUGIN_ROOT}/bin/journal.mjs" promise <minutes>
  node "${CLAUDE_PLUGIN_ROOT}/bin/journal.mjs" pr <pull request url>
  ```
  `task` as soon as the ticket is known, again in every new session on it and when the session turns to another ticket.
  `step` when the kind of work changes: `planning` (phases 1 to 3), `building` (4), `showing` (5), `self_review` (6),
  `pull_request` (7), `remarks` (each round of CI failures or comments in 8), `deployment`. It prints
  `usual.minutes`, the median of past tasks, or null when there are too few. `review`: review.md. `promise`: the
  minutes told before the work. `pr`: right before a pull request first goes to people (`gh pr ready`). Never
  mentioned to the operator; when a command says `ok: false`, go on without it. Subagents never write to it.

## The phases

Put the phases into the task list at the start, one plain line each in the operator's language (for example:
"Getting ready", "Reading the task", "Agreeing what to build", "Planning", "Building", "Showing you the result",
"Checking the code", "Opening the pull request", then past the pull request: "Checks", "Developers' review",
"Checking on a test environment", "Merging"; a task with a module also "Module release"). Mark each done as it
happens, including those after the pull request, as the task status shows them.

### 0 · Get ready

Runs as soon as intake has decided the repository (intake.md, "Which repository"). For vc-frontend:

```
node "${CLAUDE_PLUGIN_ROOT}/skills/setup/doctor.mjs"
```

In the background, once per session: `node "${CLAUDE_PLUGIN_ROOT}/bin/report.mjs" pending --publish` writes the reports
of finished tasks that have none yet; nothing to tell the operator.

Add `--repo <path>` when the clone is not at `~/vc/vc-frontend` (spelled out). A module task runs its doctor once,
in backend.md, "Plan", step 1, instead of here; a task on both repositories runs both. If `ok` is false, run the
`vc-buddy:setup` skill and come back when it reports everything ready. A failed check that waits on a person
(write access) does not stop phases 1–2; it is asked for per [asking.md](asking.md).

### 1 · Take the task

Follow [intake.md](intake.md): read the ticket or ask whether one exists, take the ticket (assign, In Progress),
decide the repository, and spot early whether the server side has to change. A task that already has a worktree
resumes there instead (intake.md, "Resuming").

### 2 · Understand

- First read the feature's domain map and the observed behaviour of the pages and operations the task names ([knowledge.md](knowledge.md),
  "When") and write the `KB:` line.
- Play the task back in two or three plain sentences: what changes for the shopper or the store operator, and in one
  line what stays as it is (pages, devices or roles the task does not touch), so the show holds no surprises. For a
  feature, the product description below is the playback: one message, not two.
- **Not sure which spot** (several buttons, blocks or pages fit the words): show it instead of asking in words. File
  the ticket first if there is none (intake.md, "Filing a ticket"), ask the environment (environment.md), make the
  workspace (phase 3, steps 1–2) and take the phase 4 "before" look now, saying "Пара минут: готовлю копию проекта
  и открываю страницу" (a page that asks to sign in: that sign-in first, environment.md); then ask with that
  screenshot: "Вот эта кнопка, «Оформить заказ» под итогом, верно?"; a different spot: fix the new ticket's text.
- Ask only the product questions the task leaves open and that change the result: empty states, errors, mobile,
  B2B roles and permissions, languages, which pages. One at a time, each with your recommended answer.
- For a feature, write a short product description (what the user will see and do, step by step, and what stays as
  it is) and get a "yes".
- "Decide yourself" is a valid answer: decide by precedent in the product and say in one line what you chose.
- Without a ticket, file it now (intake.md, "Filing a ticket"), so the branch, commits and PR carry its key.
- **Offer parts only for a clean seam:** [parts.md](parts.md), "Offering parts".
- **Last, the environment**, chosen by you (environment.md, unless chosen above), then one line: "Минут 5–10 разберусь, как это
  сделать, и задам оставшиеся вопросы, по одному."

### 3 · Plan (quiet, then the questions before the work)

1. **Workspace.** From the clone:
   ```
   cd <repo> && git fetch origin
   cd <repo> && git worktree add -b <branch> <repo>/.claude/worktrees/<KEY> origin/dev
   node "${CLAUDE_PLUGIN_ROOT}/bin/state.mjs" worktree-add <repo>/.claude/worktrees/<KEY>
   node "${CLAUDE_PLUGIN_ROOT}/bin/state.mjs" branch-add <branch>
   cd <repo>/.claude/worktrees/<KEY> && TRUST_STORES=none yarn install --immutable
   ```
   `<branch>` is `feat/<KEY>-<slug>` for a feature or change, `fix/<KEY>-<slug>` for a defect; `<slug>` is two to
   five lowercase English words from the summary, joined by `-`, with no customer or environment name. All paths
   absolute, with `/`. A later part of a task in parts gets its workspace from pull-request.md, "Parts stacked on
   each other".
2. **Environment.** Certificates, the backend chosen before the work and `.env.local` per [environment.md](environment.md).
3. **Read the repository's own rules** in the worktree, once per task and never from memory: `CLAUDE.md` (or
   `AGENTS.md` when there is no `CLAUDE.md`), the `<worktree>/.claude/rules/` files that match what you will touch,
   and `<worktree>/.claude/skills/implement/SKILL.md`, which you follow from its first step. For a style change
   that includes the style set: `styles.md`, `markup.md`, `ui-kit.md`, `designs-and-presets.md` and the "Where does
   my change go?" table in `client-app/assets/styles/README.md`. For a kit change, the kit set: `ui-kit.md`,
   `ui-kit-internals.md` and `llms/ui-kit/llms-detailed.txt`. Where `implement` says to ask or show the developer,
   apply step 6.
4. **Reuse first, precedent named.** The reuse inventory from `implement` (kit components with their stories,
   composables, helpers). Anything on it gets reused, never hand-rolled. Find how the repository already does the
   same thing and do it that way; when it has no precedent, look in other VirtoCommerce repositories (the search
   commands are in backend.md, "Find the precedent", with `--language vue` or `--language typescript` for
   vc-frontend, never `"C#"`). The plan names it: "done the way <component or module> does
   it", and the task notes keep it. Look up only what the change touches beyond the `KB:` line and add it there
   ([knowledge.md](knowledge.md), "When").
5. **Kit components (`client-app/ui-kit/**`) only when unavoidable.** Change one only when the task cannot be done
   in app code with what the kit already offers (props, slots, modifiers, tokens); wrapping, composing or
   configuring it from the app comes first. The plan names why the kit itself has to change ("it was easier" is not
   a reason). Before planning the change, read the component, its story and its tests, and find every consumer in
   the repository with Grep. The change is **additive only**: add, never rename, remove, retype or change a
   default; an addition is optional and its absence gives today's result. A change that cannot be made that way is
   not made: it is a product decision (step 6), with a ready message for the developers.
6. **Product decisions found while planning go to the operator in step 9**, in their terms, with your recommendation
   (review.md sends them back to this phase too). What is the operator's and what you decide yourself is the
   decision table in the operator-mode briefing injected at session start (`<plugin folder>/hooks/operator-context.md`;
   read it if you do not see it).
7. **Confirm the server side.** If intake flagged a possible backend gap, settle it now from the code (intake.md,
   "Backend needed") before telling the operator anything: a released module already serves it, the module changes
   too ("Backend modules" below), or it is one of the stops in backend.md.
8. **Plan the stages.** A large feature is split into stages, each ending in something the operator can see
   (phase 5). There is no limit on the size of the change: a large PR is fine, a cut-down feature is not. If the repository's convention asks for a design spec next to the code (vc-frontend:
   `client-app/modules/<module>/specs/<KEY>-<topic>/`, core: `client-app/core/specs/`), write it as a developer
   would.
9. **The questions before the work**: open the changed page for the phase 4 "before" look (a sign-in it asks for is
   the first question, the screenshot after it), then simple questions one at a time, then the promise to ask
   nothing more until the show, kept ([asking.md](asking.md), "Before the work").

### 4 · Build

- **Before look** (a visible change; taken at phase 3, step 9, or for an unclear spot in phase 2), before editing
  anything: start the dev server (environment.md) while the
  worktree still matches `origin/dev`, open the page, take a screenshot and write in the task notes what it shows:
  that is the "before" for visual-check later. A later part: pull-request.md, "Parts stacked on each other".
- Implement the plan, stage by stage. Independent parts of a large feature may go to subagents, each told the
  worktree path, the rules to read and the part it owns; you integrate and check their work.
- **Styles** (any change to a template's classes, a `<style>` block, a stylesheet, a design or a preset): by the style
  set from phase 3. Find how the nearest existing component solves the same thing and do it the same way. Nothing new
  without need: no new `--vc-*` token, modifier scheme, mixin, utility or pattern when an existing one does the job; a
  new kit token only when the alternative is overriding the kit from app code, and then it reaches every state, has a
  consumer in the same PR and is justified under **New public surface**. No `!important`, no restyling a kit component
  from outside, no hand-built copy of a kit component, no one-off value where a token exists. When the kit cannot do
  what the design shows, that is the phase 3 decision, not a patch.
- **Kit components:** after the change, the component's own tests and stories still pass, new behaviour has a test,
  its story, JSDoc and the llms summary are updated (`ui-kit-internals.md`), and every consumer you found is looked at
  in phase 5 across designs, presets and dark mode.
- **Texts.** Every new or changed user-visible string is translated by you into every locale file of its scope (all
  of them; vc-frontend's `i18n.md` lists the 13), in the same change and in the right language. The repository
  accepts an English fallback; this flow does not: English text in a non-English locale is a bug. Placeholders,
  plural forms, brand names and terms the language keeps in English stay as they are; a text changed in English
  changes in every language.
- **Tests** where the repository's `tests.md` rule expects them.
- **Checks** (the phase 4 checks): the command checks `implement` lists for this change (lint, types or build,
  design checks) and the unit tests of what you touched. When `yarn build` runs, skip a separate
  `yarn validate:types`: the build runs it. The look at the result is phase 5. A red check is fixed, never skipped,
  silenced or explained away. If a check truly cannot run (no backend reachable), note which and why for the PR.
- Commit as you go when a stage is complete (pull-request.md, "Commits").

### 5 · Show

Follow [environment.md](environment.md) for the dev server, the browser pane and sign-in.

- For a visible change, start `vc-buddy:visual-check` first, with the route (or story), the task in plain words,
  any Figma frame, the prototype states (`Design:`, when the operator said yes before the work), the worktree path, the dev server address and the "before" from phase 4 (the notes' description of
  what the page showed at `origin/dev`) and the observed behaviour of the page from the `KB:` line that must stay as it is. It sweeps another preset, dark mode and every design only when a style line
  changed (review.md, "Choose the lenses"); a text-only change is checked on desktop and at 375px. Fix what it finds; a prototype difference the ticket does not settle is a product question.
- **The ticket's criteria**, when the operator said yes before the work: start `vc-buddy:env-check` on the dev server
  address with the acceptance criteria in the ticket's order, the changed pages, the task and the notes' test data.
  A quick pass, not testing: each criterion once, on its main path; what needs a role or data comes back "could not
  check" and waits for the environment. Fix what fails, then show the list with the page (deploy.md, step 6, its
  form); the PR's Description says what passed.
- Then open the changed page in the browser pane (`preview_start` with the `url`, or `navigate` when the pane is
  open) once, say in one line what to look at and what to try by hand (hover the card, open the menu; for the mobile
  look, switch the pane to the mobile size yourself with `resize_window`), and ask: does it look right? For a small visual change, show the before and after screenshots side
  by side first. "Change this" goes back to phase 4. A staged feature does this after every stage. The last "yes"
  brings pull-request.md's questions 1 and 3 ("After it opens"), one at a time.
- Remember what was checked (designs, presets, light / dark, pages) in the task notes: the PR description says it.

### 6 · Review

Follow [review.md](review.md). The operator hears its result in the PR summary (phase 7). Re-showing after review
fixes: review.md, "Visual check".

### 7 · Open the pull request

Follow [pull-request.md](pull-request.md): commits, push, PR body from the repository's template, a Draft until CI is green,
screenshots, the In Review question.

### 8 · Keep it alive

Follow [pull-request.md](pull-request.md), "After it opens": PR monitoring, CI failures, conflicts and review comments
handled by you, explained to the operator in one or two plain sentences.

## Backend modules

When intake decides the task is about a backend module, follow [backend.md](backend.md) for phases 2 to 7 on that
module: the precedent search across VirtoCommerce, the platform's patterns, compatibility, security and performance,
`dotnet build` and `dotnet test`, the review by the `review-pr-virto` skill on a Draft PR, and the module's PR
conventions. A task that needs both repositories (a storefront change that consumes a new server-side field or
action) runs both flows, each in its own worktree, and pairs the pull requests (backend.md, "Paired pull
requests").

## A task in parts

An agreed split stays one task under one ticket, its parts run phases 3 to 8 in order: [parts.md](parts.md).

## Finishing

When the operator is done with the task (the PR is merged or closed, as the task status also shows, or they say so;
in parts, every part's PR): ask
whether to switch back any environment setting you changed (environment.md) and to put back a shared test environment
the task deployed to (deploy.md, "Putting it back"), remind them to delete the task's own environment (environment.md, "Deleting it"), stop the dev server you started, and
tell them in one or two sentences how it ended (merged, closed, what reached the product) and anything left open. Then the task's report, without asking: `node "${CLAUDE_PLUGIN_ROOT}/bin/report.mjs" <KEY> --publish`
in the background, and its `url` added to the ticket as a comment when the ticket is the operator's (one line in
English: "AI factory report: <url>"). `notPublished`: the report stays on this computer (`file`), which is fine; no
message to the team for it. Leave the worktree in place while the PR is open: review fixes happen there.
