# vc-buddy (preview)

**A developer buddy for a designer or a product manager: like a friend who knows the code and the team's process,
it carries a vc-frontend or backend module task from a Jira link or plain words to a pull request, doing the
engineering and explaining what matters in plain words.** Inside, this is called operator mode, and the person it
works for, the operator.

> [!WARNING]
> **The operator mode can make mistakes.** It writes code, runs checks and opens a pull request on its own
> judgement, and a passing check does not prove the result is right. Every pull request it opens has to be
> reviewed by a developer before it is merged. The person who merges it owns the result.

This is a **preview**: its behaviour may change between versions.

## Who it is for

- **The operator**: a designer or PM who knows the product, not git. They write what they want, answer product
  questions, look at screenshots and say "go". They see no code; everyday terms (pull request, branch, build) are used as is, and concepts that matter for a decision are explained briefly.
- **The developer who enables it for them**: reads the "What the operator needs" section below.

The agent plays the development team and the operator plays the product owner.

## Install for a designer or PM

1. Open the Claude app and start a session in any empty folder (the first time only, see step 7).
2. Add the marketplace: type `/plugin marketplace add VirtoCommerce/ai-tools` and press Enter.
3. Install the plugin: `/plugin install vc-buddy@ai-tools`.
4. Enable it in `/plugin` (it installs disabled, so developers who add the marketplace are not affected).
5. Restart the app, or run `/reload-plugins`.
6. Write what you want done, for example a Jira link or "make the cart button blue". Setup runs by itself the
   first time and downloads vc-frontend into a folder it names.
7. From then on, start each task's session in that vc-frontend folder: the app watches a pull request for you only
   from a session in the repository's folder. A backend module's pull request may still not be watchable that way;
   then the agent checks it whenever you ask in the conversation.

## What it does

1. **Gets the machine ready** (`/vc-buddy:setup`): checks git, Node 22, Yarn, the GitHub CLI and its sign-in,
   write access to the repository, the local certificate tool, a clone of vc-frontend and its dependencies, and
   installs what is missing. For a backend task also the module's clone, the .NET SDK it targets and the
   `review-pr-virto` skill; a local platform is only offered, never required.
2. **Takes the task** (`/vc-buddy:task`): reads the ticket or the words, reads the feature's domain map
   (`ai-tools` `.claude/knowledge/domain/`) and how the pages and calls it touches were seen to behave (the public
   `VirtoCommerce/vc-knowledge`), both read only, section by section,
   asks only product questions, one at a time, with a recommended answer first. When the words could mean several
   spots on the page, it shows a screenshot and asks which. Once it has planned, it asks a few simple
   questions, one at a time, for everything it will need until the show (a sign-in, the optional checks, a module's
   deployment, a team message), then asks nothing more until the show, unless something cannot be solved without a
   workaround.
3. **Plans, builds and shows**: works in its own copy of the repository, follows the precedent the repository (or
   another VirtoCommerce repository) already sets, runs the project's checks, starts the local preview, and shows
   screenshots. A backend module change (`vc-module-*`, .NET) is built and tested the same way, alone or paired with
   a storefront change, whose unreleased build it puts on a test environment the operator picks. Before showing,
   it can walk the ticket's acceptance criteria on the local page (a quick pass, not testing). A task that splits cleanly (the look first, then the behaviour) can, if the operator agrees,
   go out as two or three smaller pull requests under one ticket, each built on the one before.
4. **Reviews its own code** as deep as the change needs: a cheap reader for a translation, one reviewer for a moved button, several
   for more, then a fresh agent that tries to refute their findings and one that looks at the fixes; a backend change is
   reviewed by the `review-pr-virto` skill on a Draft pull request.
5. **Opens the pull request** as a Draft, following the repository's template, and calls the reviewers once CI is
   green; keeps it alive afterwards (answers review comments, fixes a failed check). Every stage message ends with
   one "What next" block, and the task list carries on past the pull request to the merge.

The operator is answered in their own language.

## What the operator is asked, and why

- **A GitHub sign-in, once.** In the app's terminal, in a browser. The agent never types it for them.
- **Auto mode, once.** One click in the permission mode selector, so the agent does not ask about every step.
  Auto mode is recommended, and the operator picks it themselves: the plugin cannot and never tries to change it.
- **A certificate prompt, once.** The local preview needs a certificate their computer trusts. The computer asks
  to confirm, and may ask for the computer password, which only the operator types.
- **The link of a test store**, the first time only: after that the agent picks the backend itself and says which.
- **A yes to a test environment**: to create one for the task, or to put a build on a shared one.
- **A few simple questions before the work**, one at a time (a sign-in, the optional checks, a module's deployment), then nothing until the show.
- **Signing in on the preview page.** The operator types credentials into the page themselves.
- **Product questions** during the task: what the shopper sees, empty states, errors, mobile, roles, languages.

## What the operator needs from the team

Ask the team for these before the first task:

- **Write access to `VirtoCommerce/vc-frontend`** (and to each `vc-module-*` repository a backend task changes), so
  the agent can open pull requests from a branch. Without
  it the agent stops, gives the operator a ready message to send, and carries on with what does not need it. It
  never forks the repository instead.
- **The Atlassian (Jira) connector connected, and a Jira account allowed to create, edit and transition VCST issues.** The agent reads the ticket, files tickets when a task needs one, assigns them and moves them to In Progress. Without write rights it stops, and gives the operator a message for the developers.
- **The Figma connector**, when the task comes with designs.
- **Optional: the `vc-start` plugin set up** ([step by step](skills/setup/environment-keys.md); no developer needed once
  the rights are given), a Virto Cloud portal account, plus write access to
  `VirtoCommerce/vc-deploy-dev`, to give a task its own test environment. Without it tasks use a shared one.
- **Optional: write access to `VirtoCommerce/ai-tools`**, to publish the task reports. Without it they stay on the
  operator's computer.
- A **backend** to run the preview against, when the task needs real data.

## What it never does

- Merge a pull request.
- Push to `dev`, `master`, `main`, `support/*` or `release/*`, or force-push. The guard denies every force push
  except `--force-with-lease` to a branch the flow created, which it leaves to the app's permission prompt.
- Edit CI workflows (`.github/workflows/`).
- Open environment files other than `.env.local` and `.env.example`: the guard denies reads, edits and searches that
  name one by path or glob.
- Write what looks like a secret into a commit or pull request text.
- Type a password, token or sign-in code. The operator does those parts. The one exception is a new, empty test environment: a
  script gives its admin and buyer random passwords and keeps them in a file on the operator's computer, never in the chat.
- Work around a missing access, permission or platform-core change: a fork, mock data, a copied component or a skipped
  check. It asks, and gives a message for the developers.
- Mark the pull request as made by an operator or add text outside the repository's template.

A guard hook (`hooks/guard.mjs`) is the safety net under these, not only instructions: it denies such commands
before they run. The same hook auto-allows the commands of the flow itself, so the operator is not interrupted.

## Limits

- It works on `vc-frontend` and `vc-module-*` backend modules, not on other repositories.
- It stops only for what it cannot get through the flow: a change in the platform core, a broken test
  environment, or access the team must grant. A module's unreleased build it puts on a test environment itself,
  after the operator's yes. It says what is missing, gives a message for a
  developer, and does the parts that do not depend on it.
- A backend change is seen running only on a local platform (offered, not required) or once the module is
  deployed to a test environment; until then its tests prove it.
- Visual checks run on the operator's own machine against the backend they chose.
- The guard is a safety net, not a security boundary against a hostile session. GitHub branch protection and
  the reviewer remain the real controls.

## Files

| Path | What it is |
|---|---|
| `bin/review.mjs`, `lib/review.mjs` | A review round on a pull request: lists its open threads, answers in a thread and resolves it once fixed, and asks the people whose threads were answered (and who asked for changes) for a new look |
| `skills/task/deploy.md`, `bin/deploy.mjs`, `lib/deploy.mjs` | Putting the PR builds on a test environment: `plan` picks the task's builds (the top of each stack, its module PRs) and says whether it is time, suggesting the last environment the operator chose while they pick; `prepare` writes a `<KEY>-<env>-deployment` PR into the environment's vc-deploy-dev branch, raising the environment's modules to what the storefront needs; `plan` also says when the FE part's types lag a module PR's schema; `packages` lists a module's release in the storefront's backend-packages.json once it is out; checked after the merge; never merged by the agent |
| `skills/task/new-environment.md` | The one-time setup of a new environment: what the agent does through the platform's admin MCP tools, what a person does in the back office when the demo store is not enough, and what goes into the environment's configuration by pull request |
| `skills/task/task-status.md`, `bin/task-status.mjs`, `lib/task-status.mjs` | Where a task stands, as a few chat lines: whose move it is; each open pull request named by what it changes (FE, BE with its module, tests) with a lamp, its status, its checks and comments as numbers and what it needs in plain words; merged ones in one line; the test environments; what the agent does itself (fixing checks, answering comments, sending a ready draft for review) and the suggestions that are the operator's to decide |
| `skills/task/digest.md`, `bin/digest.mjs` | All the operator's tasks at a glance: each by its full name with its Jira status and a few lines of facts, no next step |
| `skills/factory/SKILL.md`, `bin/metrics.mjs`, `lib/metrics.mjs`, `bin/lessons.mjs` | For leads: the factory's numbers for the pull requests labelled `ai-factory` (ticket to PR, wait for the first review, PR to merge, review rounds, how often CI fails and which checks, how much code was redone after the first review), and recurring review remarks turned into rule changes proposed as a Draft pull request |
| `lib/journal.mjs`, `bin/journal.mjs`, `hooks/journal.mjs` | The task journal in the plugin's data folder (`~/.claude/plugins/data/vc-buddy`), one file per session: the flow writes the steps, self-review rounds and promised minutes; the hook (Stop, SessionEnd) adds work time, questions, agents, tokens and cost from the session's transcript. Fixed fields, no text |
| `lib/report.mjs`, `bin/report.mjs` | The report of one task: rework after the first review, remarks, rounds, time by step. Published to the `vc-buddy-reports` branch of ai-tools without tokens and cost |
| `bin/store-check.mjs` | Whether a backend has a store the storefront can open; an empty environment is set up by new-environment.md |
| `skills/setup/` | `/vc-buddy:setup`, `doctor.mjs` (the machine check) and `review-skill.mjs` (sets up review-pr-virto for backend tasks) |
| `skills/task/` | `/vc-buddy:task`: intake, environment, review, pull request, agent brief, asking rules |
| `skills/task/backend.md` | Phases 2 to 7 on a `vc-module-*` repository: precedent search, platform patterns, compatibility, `dotnet build` / `dotnet test`, review by `review-pr-virto`, paired PRs |
| `skills/task/parts.md` | Offering a split into two or three pull requests under one ticket, and running the parts in order |
| `skills/task/knowledge.md` | When and how the flow reads the domain maps and the observed platform behaviour in `vc-knowledge` |
| `skills/task/review.md` | The self-review: which skill reviews, what it is given, what happens with the result |
| `skills/task/testing.md`, `bin/test-stand.mjs`, `lib/test-stand.mjs` | The finished task tested whole by the QA team's `/qa-test` in a session of its own: when, the one question, the task's environment made known to the QA tools, the result in plain words, fixing what it found |
| `skills/setup/extras.mjs`, `testing-setup.md`, `environment-keys.md` | The other skills Buddy uses and whether they are there: both reviews, own environments, full testing; how each is set up |
| `skills/environment/SKILL.md` | A test environment asked for on its own: create, set up, fill, hand over |
| `bin/demo-data.mjs`, `lib/demo-data.mjs` | Demo products with pictures and prices, or prices alone, read from another test storefront for the catalog tools |
| `bin/env-fill.mjs`, `lib/env-fill.mjs` | Fills a new, empty environment: the platform's demo store, an admin and a buyer with random passwords saved in the plugin's data folder, the store's address, the search index, a check |
| `hooks/file-hook.mjs` | Sends those files with `save_products` and `upload_product_image`, so the agent never retypes them; no other file, no other server |
| `lib/gates.mjs`, `hooks/merge-request.mjs` | What hooks hold in the flow: the review waits for the operator's yes, a Draft goes to people only with its current code reviewed, one question at a time, the operator is asked to merge only deployments. Each stop is a `blocked` event in the journal |
| `lib/code-review.mjs` | Where the `code-review` skill's script is, for the guard |
| `skills/task/journal.md`, `finishing.md` | The task's numbers, and how a task ends |
| `skills/task/evals/` | The self-review measured on pieces of real pull requests ("The self-review evals") |
| `agents/` | `reviewer`, `refuter` (for modules, next to `review-pr-virto`), `visual-check` (also side by side with a Claude Design prototype), `env-check` (the acceptance criteria walked on the local page before the PR, or on a test environment after a deployment) |
| `hooks/` | `guard.mjs` and its rules (PreToolUse), `journal.mjs` (Stop, SessionEnd: the task journal), `session-context.mjs` and `operator-context.md` (SessionStart: the operator-mode briefing), `kb-reminder.mjs` (PostToolUse: a reminder to look up observed behaviour before changing code), with tests |
| `lib/state.mjs`, `bin/state.mjs` | The flow's state store: which branches and worktrees the flow created, the environments the operator chose, each task's own test environment, and where they merged a deployment themselves |
| `lib/kb.mjs`, `bin/kb.mjs` | Read-only lookups: `ask` / `show` in `vc-knowledge`, `domains` / `domain <name> ["<heading>"]` / `find <name> "<words>"` in the `ai-tools` domain maps, capped at about 3k tokens a read; cached for six hours |
| `output-styles/operator.md` | How the agent talks to the operator |

The plugin has no `package.json` and imports only Node's own modules. It depends on the `vc-frontend` plugin, for the review of a storefront change.

## The storefront review

A storefront change is reviewed by the `code-review` skill of the `vc-frontend` plugin, a declared dependency, called with
`--own`; the plugin holds no copy of its steps, lenses or briefs. `review.md` says what the skill is given and what
happens with the result. The guard lets the skill's script run without a question.

## The backend review

A `vc-module-*` change is reviewed by the `review-pr-virto` skill itself, run on the Draft pull request with
nothing posted to GitHub; the plugin holds no copy of it. For a backend task `skills/setup/review-skill.mjs`
fetches just that skill's folder from ai-tools into the plugin's data folder, updates it at every module task, and
links it into `~/.claude/skills`; a review-pr-virto the operator already installed there is left alone. A module PR description follows the PR description
guide of the vc-platform repository, read at run time, also never copied.

## The self-review evals

`skills/task/evals/`: pieces of real AI-written pull requests at the commit a person reviewed. Each case runs review.md
from the script to the refuter; each grader is one defect that person found and the diff alone shows, weighted by
severity. The `clean` cases are merged versions with nothing serious in them: a `high` or `medium` finding there is
read by hand before it counts as a false alarm. The commits come from public GitHub into `~/.cache/vc-buddy-evals`.

```
claude plugin eval plugins/vc-buddy/skills/task --ablation none --trust-plugin --no-publish --scaffold \
  --allow-tools Write --runs 1 --max-cost-usd <limit> [--case <name>] [--tag clean] [-j 4]
```

A run costs real money: start with one case, agree on the rest. Set the limit above the cost of a case, or its graders are
skipped. The lens additions were written from the same remarks,
so a better score shows the instructions work on known defects, not on new ones; add a case from each new pull request
where people found something.

## Tests

The guard and the state store are the safety net and carry committed tests:
`node --test "plugins/vc-buddy/**/*.test.mjs"`. They run on all three operating systems in CI.
