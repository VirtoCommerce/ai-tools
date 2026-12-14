---
name: task
description: "Use for every change request from the operator (a designer or PM in operator mode): a Jira VCST link, or plain words such as \"make …\", \"fix …\", \"change …\", \"add …\", \"сделай …\", \"поправь …\", with or without a screenshot or a Figma link. Carries the task from the ticket through understanding, plan, build, show and review to an open pull request, and keeps the PR alive afterwards."
argument-hint: "<jira-url | what to do>"
---

# task — from a ticket or plain words to a pull request

The operator is the **product owner** of the task; you are the **development team**. They know nothing about
repositories, git, code or tools, and must never need to. You ask them only product questions and make every
technical decision yourself, the way the repository already does things. What reaches the reviewer must be
indistinguishable from a developer's pull request.

How to talk and ask: [asking.md](asking.md). Read it before your first message to the operator. In short: their
language, no code, paths, commands or git words, one question at a time with your recommended answer first.

Files next to this one: [intake.md](intake.md) (phase 1), [environment.md](environment.md) (backend, dev server,
sign-in, settings), [review.md](review.md) (phase 6), [pull-request.md](pull-request.md) (phases 7 and 8),
[backend.md](backend.md) (phases 2 to 7 on a `vc-module-*` repository), [asking.md](asking.md).

## Ground rules

- **Commands.** The plugin's commands below start with the plugin folder, written `${CLAUDE_PLUGIN_ROOT}`; the app
  fills it in when it loads this file, but the shell does not have it. If you still see the variable, the plugin
  folder is two levels above this skill's base directory. Spell the folder out in every command you run. The
  reference files, which are read without that filling-in, write it as `<plugin folder>`: use the same path as here.
  Write every command with literal values: no shell variables, no `$(…)`, no heredocs. Multi-line text for
  git or GitHub goes into a file first (commit: `git commit -F <file>`; PR body: `--body-file <file>`). Run a command
  in a folder as `cd <folder> && <command>`. The plugin's guard auto-allows these shapes and denies what operator
  mode must never do (protected branches, force pushes, merges, CI workflows, `.env*` files other than
  `.env.local`, secrets in text). A denial is a signal you went the wrong way, never something to route around.
- **No workarounds** (§5a in [asking.md](asking.md)): when something only a person can give is missing, ask for it;
  never a fork, mock data, a copied component, a skipped check or a detour around a rule.
- **Never give up as a normal outcome.** A hard task means another approach, a second look, more reading. A backend
  change is part of the work (backend.md). The only ordinary stops are what the operator cannot get through the
  flow: a platform core change, an environment that must run an unreleased module, access the team must grant
  (backend.md, "When to stop").
- **Long commands** (`yarn install`, `yarn build`, `yarn validate:types`, unit tests) get a long Bash timeout (up to
  10 minutes). Unit tests always one-shot: `TRUST_STORES=none yarn test:unit run <paths>` in the worktree, never
  bare `yarn test:unit` (watch mode never ends); environment.md, "Certificates", says why the prefix.
- **Task notes.** Keep `<worktree>/.claude/tmp/task-notes.md` (ignored by git): ticket key, repository, branch,
  backend address, dev server port, environment settings you changed, the operator's product answers and the
  stage you are on. Update it as they change; read it first when a task resumes.

## The phases

Put the phases into the task list at the start, one plain line each in the operator's language (for example:
"Getting ready", "Reading the task", "Agreeing what to build", "Planning", "Building", "Showing you the result",
"Checking the code", "Opening the pull request", "Looking after the pull request"). Mark each done as you go.

### 0 · Get ready

```
node "${CLAUDE_PLUGIN_ROOT}/skills/setup/doctor.mjs"
```

Add `--repo <path>` when the clone is not at `~/vc/vc-frontend` (spelled out). For a module task the doctor runs
with `--repo <module clone> --module`, and its `yarn` and `deps` checks are ignored there (they describe
vc-frontend; see [backend.md](backend.md)). If `ok` is false otherwise, run the
`vc-operator:setup` skill and come back when it reports everything ready. A failed check that waits on a person
(write access) does not stop phases 1–2; it is asked for per [asking.md](asking.md).

### 1 · Take the task

Follow [intake.md](intake.md): read the ticket or ask whether one exists, take the ticket (assign, In Progress),
decide the repository, and spot early whether the server side has to change.

### 2 · Understand

- Play the task back in two or three plain sentences: what changes for the shopper or the store operator.
- Ask only the product questions the task leaves open and that change the result: empty states, errors, mobile,
  B2B roles and permissions, languages, which pages. One at a time, each with your recommended answer.
- For a feature, write a short product description (what the user will see and do, step by step) and get a "yes".
- "Decide yourself" is a valid answer: decide by precedent in the product and say in one line what you chose.
- Without a ticket, file it now (intake.md, "Filing a ticket"), so the branch, commits and PR carry its key.

### 3 · Plan (internal; the operator sees only the task-list line)

1. **Workspace.** From the clone:
   ```
   cd <repo> && git fetch origin
   cd <repo> && git worktree add -b <branch> <repo>/.claude/worktrees/<KEY> origin/dev
   node "${CLAUDE_PLUGIN_ROOT}/bin/state.mjs" worktree-add <repo>/.claude/worktrees/<KEY>
   node "${CLAUDE_PLUGIN_ROOT}/bin/state.mjs" branch-add <branch>
   cd <repo>/.claude/worktrees/<KEY> && yarn install --immutable
   ```
   `<branch>` is `feat/<KEY>-<slug>` for a feature or change, `fix/<KEY>-<slug>` for a defect; `<slug>` is two to
   five lowercase English words from the summary, joined by `-`, with no customer or environment name. All paths
   absolute, with `/`. If the worktree for this key already exists, the task is resuming: continue there, read
   the task notes and sync it (pull-request.md, "Staying in sync").
2. **Environment.** Certificates, backend and `.env.local` per [environment.md](environment.md).
3. **Read the repository's own rules** in the worktree: `CLAUDE.md`, `AGENTS.md`, the `<worktree>/.claude/rules/`
   files that match what you will touch, and follow `<worktree>/.claude/skills/implement/SKILL.md` from its first
   step. Read them every task; never rely on memory of them. Where `implement` says to ask or show the developer, apply the table below.
4. **Reuse first, precedent named.** The reuse inventory from `implement` (kit components with their stories,
   composables, helpers). Anything on it gets reused, never hand-rolled. Find how the repository already does the
   same thing and do it that way; when it has no precedent, look in other VirtoCommerce repositories (the search
   commands are in backend.md, "Find the precedent", with `--language vue` or `--language typescript` for
   vc-frontend, never `"C#"`). The plan names it: "done the way <component or module> does
   it", and the task notes keep it.
5. **Kit components (`client-app/ui-kit/**`) only when unavoidable.** Change one only when the task cannot be done
   in app code with what the kit already offers (props, slots, modifiers, tokens); wrapping, composing or
   configuring it from the app comes first. The plan names why the kit itself has to change ("it was easier" is not
   a reason). Before planning the change, read `ui-kit.md`, `ui-kit-internals.md`, the component, its story, its
   tests and `llms/ui-kit/llms-detailed.txt`, and find every consumer in the repository with Grep. The change is **additive only**: add, never rename, remove, retype or
   change a default; an addition is optional and its absence gives today's result. A change that cannot be made that
   way is not made: it is the product decision below, with a ready message for the developers.
6. **Product decisions found while planning go to the operator here**, in their terms, with your recommendation
   (review.md sends them back to this phase too):

   | `implement` or the review says | You do |
   |---|---|
   | Show the reuse inventory to the developer | Keep it internal; it drives the code and the review. |
   | Agree new public kit names (props, slots, emits, `--vc-*` tokens) with the developer | Choose them per `ui-kit.md` / `ui-kit-internals.md`; list them under **New public surface** in the PR. |
   | A kit component looks different in the mockup than in the kit: stop and tell the developer | Ask the operator: "The design shows a different button than the design system's standard one. Use the standard one, or change the design system for every shop?" Recommend; follow the answer. |
   | A kit change would break something others rely on | Do not make it. Tell the operator plainly ("this would change something other shops rely on"), recommend the compatible way, and give a ready message for the developers ([asking.md](asking.md)). |

   Anything else the repository leaves to "the developer" you decide by precedent in the repository and record in
   the PR where the template has a place for it.
7. **Confirm the server side.** If intake flagged a possible backend gap, settle it now from the code (intake.md,
   "Backend needed") before telling the operator anything: a released module already serves it, the module changes
   too ("Backend modules" below), or it is one of the stops in backend.md.
8. **Plan the stages.** A large feature is split into stages, each ending in something the operator can see
   (phase 5). There is no limit on the size of the change: a large PR is fine, a cut-down feature is not. If the repository's convention asks for a design spec next to the code (vc-frontend:
   `client-app/modules/<module>/specs/<KEY>-<topic>/`, core: `client-app/core/specs/`), write it as a developer
   would.

### 4 · Build

- **Sync first**, and again whenever a task resumes in a new session: pull-request.md, "Staying in sync".
- **Before look** (a visible change), before editing anything: start the dev server (environment.md) while the
  worktree still matches `origin/dev`, open the page, take a screenshot and write in the task notes what it shows. If
  the chosen environment has a live storefront showing the same page, note its address too (ask the operator once for
  the store's web address if you do not know it): that is the "before" for visual-check later.
- Implement the plan, stage by stage. Independent parts of a large feature may go to subagents, each told the
  worktree path, the rules to read and the part it owns; you integrate and check their work.
- **Styles** (any change to a template's classes, a `<style>` block, a stylesheet, a design or a preset): before
  writing, read `styles.md`, `markup.md`, `ui-kit.md`, `designs-and-presets.md` and the "Where does my change go?"
  table in `client-app/assets/styles/README.md`. Find how the nearest existing component solves the same thing and
  do it the same way. Nothing new without need: no new `--vc-*` token, modifier scheme, mixin, utility or pattern
  when an existing one does the job; a new kit token only when the alternative is overriding the kit from app code,
  and then it reaches every state, has a consumer in the same PR and is justified under **New public surface**. No
  `!important`, no restyling a kit component from outside, no hand-built copy of a kit component, no one-off value
  where a token exists. When the kit cannot do what the design shows, that is the phase 3 decision, not a patch.
- **Kit components:** after the change, the component's own tests and stories still pass, new behaviour has a test,
  its story, JSDoc and the llms summary are updated (`ui-kit-internals.md`), and every consumer you found is looked at
  in phase 5 across designs, presets and dark mode.
- **Tests** where the repository's `tests.md` rule expects them.
- **Checks:** run every check `implement` lists for this change (lint, types, build, design checks, the look at the
  result) and the unit tests of what you touched. A red check is fixed, never skipped, silenced or explained away. If
  a check truly cannot run (no backend reachable), note which and why for the PR.
- Commit as you go when a stage is complete (pull-request.md, "Commits").

### 5 · Show

Follow [environment.md](environment.md) for the dev server, the browser pane and sign-in.

- Open the changed page in the browser pane (`preview_start` with the `url`, or `navigate` when the pane is open) so
  the operator sees it live; say in one line what to look at.
- For a visible change, start `vc-operator:visual-check` with the route (or story), the task in plain words, any
  Figma frame, the worktree path, the dev server address and the "before" from phase 4 (the live storefront address,
  or the notes' description of what the page showed). It checks another preset, dark mode and every design.
  Fix what it finds before asking the operator.
- Ask: does it look right? "Yes" moves on; "change this" goes back to phase 4. A staged feature does this after every
  stage.
- Remember what was checked (designs, presets, light / dark, pages) in the task notes: the PR description says it.

### 6 · Review

Follow [review.md](review.md). Tell the operator only one line in their language, like "Code check: fixed 4
findings." Re-show (phase 5) only when the fixes changed what is visible.

### 7 · Open the pull request

Follow [pull-request.md](pull-request.md): commits, push, PR body from the repository's template, Ready or Draft,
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

## Finishing

When the operator is done with the task (the PR is merged or closed, or they say so): ask whether to switch back any
environment setting you changed (environment.md), stop the dev server you started, and tell them in one line where
things stand. Leave the worktree in place while the PR is open: review fixes happen there.
