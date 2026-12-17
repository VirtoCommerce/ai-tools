# vc-dev-buddy — operator mode for non-developers

Status: for approval · 2026-12-14 · builder check done, its open questions answered by Ivan

## Intent

A designer or a product manager at Virto takes a task — a Jira link or a few sentences — and carries it to a pull
request on review **entirely through the agent**. They know nothing about the repositories, git, the code layout or
the toolchain, and they should never need to. What reaches the reviewer must be indistinguishable from a
developer's pull request: same conventions, same checks, same PR description.

The operator acts as the **product owner** of the task; the agent acts as the **development team**. The agent asks
only product questions and makes every technical decision itself, the way the repository already does things.

## Users and setting

- Virto designers and PMs (internal only; no customers, no forks of the theme, no Azure DevOps).
- Claude desktop app, Code tab, running locally on the operator's machine (macOS or Windows most likely, Linux possible).
- Task sources: a Jira VCST link, or free text (optionally with a screenshot or a Figma link).
- Task size: anything from a style tweak to a multi-part feature with business logic.
- Target repositories: **vc-frontend** (`VirtoCommerce/vc-frontend`) and `vc-module-*` backend modules (.NET), with
  the same quality bar (§2d).

## Goals

1. Task in → PR open for review, with the operator never touching a terminal, git, an editor or a file.
2. Code quality equal to a developer's: repo rules followed, existing components reused, every repo check green,
   an independent review passed before the PR opens.
3. The operator controls the **result**, not the code: they see it working (live page in the browser pane,
   screenshots) at the checkpoints and say "yes" or "change this".
4. After the PR opens, the agent keeps it alive: CI failures and review comments are handled by the agent and
   explained to the operator in plain words.
5. Developers' own Claude sessions are unaffected.

## Non-goals

- Merging, releasing, deploying.
- Replacing the human code review (CODEOWNERS `@VirtoCommerce/storefront-reviewers` still reviews).
- Changing the platform core (`vc-platform`); see Escalation.
- Supporting customer teams, theme forks, other trackers.

## Anti-goals — failure even if the PR gets made

- The operator is asked a technical question (which file, which component, which name, which branch, which
  library, "should I run the tests").
- Code, paths, diffs, stack traces, git vocabulary in the conversation unless the operator asked for them.
- Giving up or handing off as a normal outcome of a hard task.
- A workaround in place of asking for what is missing (§5a): a fork instead of access, mock data instead of an
  API, a detour around a check or a rule.
- A PR a developer has to rewrite: hand-rolled copies of existing kit components or composables, ignored rules,
  skipped checks, a PR body that does not follow the template.
- Operator-mode restrictions leaking into developers' sessions.
- Artificial limits on the size of the change. Large PRs are fine.
- Marking the PR as operator-made, adding sections or labels outside the repo's template.

## Constraints

- **Repo knowledge stays in the repo.** vc-frontend already carries `CLAUDE.md`, `AGENTS.md`, 12 path-scoped rule
  files in `.claude/rules/`, the `implement` skill (reuse inventory → checks), the `guard-styles` PreToolUse hook,
  `.github/pull_request_template.md` and `docs/prompts/pr-description-guide.md`. The plugin reads these at run
  time and never copies them. A `vc-module-*` repo is handled the same way through its own `CLAUDE.md`.
- **vc-frontend conventions the flow must honour:** default branch `dev`; branches `feat/VCST-1234-slug`,
  `fix/VCST-1234-slug`; Conventional Commits with the ticket as scope (`feat(VCST-1234): …`, commitlint); Node 22
  (`.nvmrc`), Yarn 4 via corepack; `yarn dev` serves https://localhost:3000 through mkcert and proxies to
  `APP_BACKEND_URL` in `.env.local`; PR body per the template and the guide (every section answered, `None` where
  it does not apply, full Jira URL, the line after `Artifact URL:` left for CI); an open PR notifies reviewers in
  Teams, so a PR that is not ready is opened as Draft.
- **vc-frontend is public.** Nothing from a customer, no private environment URL, no credential goes into a commit,
  a branch name or a PR body.
- **ai-tools is a public marketplace.** The plugin's own text carries no secrets or private URLs either.
- **Safety rules of the agent.** It cannot type passwords or tokens: GitHub sign-in (`gh auth login`) is done by
  the operator, with the agent saying exactly what to click. Jira is read through the claude.ai Atlassian
  connector (and Figma through the Figma connector), so the operator manages no tokens.
- **No dependency on other ai-tools plugins** (vc-fix/vc-init pull in a profile wizard and a secrets store that
  a designer should not face), and no dependency on superpowers or other user-level plugins the operator will not
  have. Whatever process the flow needs ships inside this plugin. One exception: a backend task needs the
  `review-pr-virto` skill, which the team shares with the Virto organisation and the operator installs next to
  this plugin (§2d); it is used as it is, never copied in.

## Approaches

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **Standalone plugin `vc-dev-buddy` in ai-tools**, installed only on operators' machines; process, guardrails and communication in the plugin, repo knowledge read from the target repo | Process and repo knowledge live apart: a change to the repo's `implement` skill can need a plugin update | **Chosen** — operator mode exists only where the plugin is enabled, so developers are untouched; modules work without copies |
| B | Everything in vc-frontend's `.claude/` (an `operator` skill + project hooks) | Versioned with the code, but project hooks fire for developers too (needs a mode switch), and every module repo needs its own copy | Rejected |
| C | Extend vc-fix's `/qa-fix` (already fixes and opens PRs) | Bug-shaped, not feature-shaped; requires `/project-init`, a profile and vc-secrets | Rejected |

## Design

### 1. What the plugin ships

| Part | Role |
|---|---|
| Entry skill `task` (`/vc-dev-buddy:task <jira-url or text>`) | Runs the whole flow below. Also the target when an operator just writes "сделай …" / "do …" in a session where the plugin is on. |
| Skill `setup` | First-run and on-demand environment doctor (phase 0). Called by `task` when something is missing. |
| Output style `operator` with `force-for-plugin: true` | How to talk to the operator (§4). Claude Code applies a plugin's forced style whenever the plugin is enabled, overriding the user's own choice — so it is on for operators and absent for developers. |
| `SessionStart` hook | Injects the operator-mode context (`additionalContext`): who the user is, that every task goes through `task`, the decision policy (§3). Applies even when the operator just starts typing without `/task`. |
| Guardrail hooks | `PreToolUse` checks (§6): deny by reading `tool_input.command` / the file path. |
| Agent `reviewer` + `lenses.md` | Independent code review before the PR (§2 phase 6, §2a); a module change is reviewed by the `review-pr-virto` skill (§2d). |
| Agent `visual-check` | Looks at the running result against the task / mockup and reports in words what it saw (phase 5); the PR's screenshots come from the operator. |

Plugin paths go through `${CLAUDE_PLUGIN_ROOT}` (resolved in hooks, skills and agents, not in the Bash tool's
environment); anything the plugin installs or caches goes under `${CLAUDE_PLUGIN_DATA}`.

### 2. The flow

The operator sees each phase as one plain-language step in the desktop app's task list.

**0 · Ready the machine** (first run, or when a check fails; it runs once the repository is decided, and a module task runs only the module doctor). Verify and, where missing, install: git, Node 22,
corepack/Yarn 4, GitHub CLI and its sign-in, mkcert, a clone of the target repo (default location chosen by the
plugin, e.g. `~/vc/vc-frontend`), `yarn install`; for a backend task the .NET SDK the module targets and the
`review-pr-virto` skill (§2d). The backend is not part of setup — see "Choosing the backend" below. Installs that need the operator (an OS installer, `gh auth login`) are explained as clicks, one at a
time. Setup is idempotent and quick when everything is in place.

**1 · Take the task.** Jira link → read the issue (summary, description, acceptance criteria, attachments, linked
Figma) through the connectors. Text → the agent first asks whether a ticket already exists (it may just have been
forgotten), offering any open VCST issues that look like the same task; with a link given, it continues as for a Jira
link. Otherwise it files a VCST issue through the Atlassian connector once phase 2 has settled what the task is, so
branch, commit scope and the PR's Jira link carry a key as usual. *(Builder-check call:)* the issue type follows the
task (a defect → Bug, anything else → Story or Task, whichever the project offers); the agent reads the project's
required fields from Jira at run time and fills them from the conversation, asking the operator only for content it
cannot know; the summary and description follow the team's shape for the type (Bug: steps, actual, expected; Story:
what the user gets and acceptance criteria; Task: what changes, why, done when), in English, with the operator's
screenshots attached. **The ticket follows the work:** at the start the agent assigns the issue to the operator and
moves it to In Progress (an issue already assigned to someone else is reassigned only after asking the operator).
Moving it to In Review is never automatic, because edits often follow the PR: when the PR opens, and again when a
round of review fixes lands, the agent asks the operator whether to move it. Decide the target repo (vc-frontend
unless the task is clearly about a module) and whether the task needs backend changes (§2d).

**2 · Understand.** Play the task back in plain words: what changes for the shopper or the store operator. Ask only
the product questions the task leaves open and that change the result — empty states, errors, mobile, B2B roles
and permissions, languages, which pages. Each question comes with the agent's recommended answer (buttons). For a
feature, write a short product description (what the user will see and do, step by step) and get a "yes". The
operator may answer "decide yourself"; the agent then decides and says what it chose.

**3 · Plan (internal).** Fresh branch from `origin/dev` in its own worktree, so several tasks can run side by side.
Explore the repo, follow the repo's `implement` skill (reuse inventory, where a style change goes), make the
technical plan. A large feature is split into stages that each end in something the operator can see. If the repo
convention calls for a design spec next to the code (`client-app/modules/<module>/specs/<TICKET>-<topic>/`), write
it as a developer would.

**4 · Build.** Implement, with subagents for independent parts of a large feature. Tests where the repo's
`tests.md` rule expects them. Run every command check the repo's `implement` skill lists for the change (lint,
types or build, design checks, unit tests; the look at the result is phase 5); a red check is fixed, never skipped
or reported away.

**Choosing the backend** (before the first run of a task). The environment can differ from task to task, and no
environment address ships in the plugin (ai-tools and vc-frontend are public). The agent asks which backend to
use, offering the ones the operator used before with the last one first; a new one is typed in once. Choices are
remembered on the operator's machine (under `${CLAUDE_PLUGIN_DATA}`), never in a repo. The task's worktree gets
its `.env.local` with that `APP_BACKEND_URL`.

**Signing in.** The agent does not type passwords. For a page that needs a signed-in user, the agent opens it in
the browser pane and asks the operator to sign in there with the test account they use; the pane keeps the
sign-in for later runs on the same environment.

**Environment settings.** When a feature is invisible without a store or module setting, the agent may change it
on the chosen environment **only with the operator's yes**, after explaining in one or two plain sentences what it
will switch, where, and why (and that the environment is shared, when it is). When the task no longer needs it, the
agent asks whether to switch it back, and does so on a yes. It changes nothing else. How it reaches the setting
(the platform's tools if connected, otherwise the admin UI in the browser pane) is the builder's.

**5 · Show.** Run the dev server, open the result in the browser pane, take before/after screenshots (the before is
the dev server at `origin/dev`). For visual
changes that touch a style line, also the checks `implement` asks for (another preset, dark mode, every design); the visual check runs first and its findings are fixed before the operator is asked. The operator says "yes"
or what to change; changes loop back to phase 4. For a staged feature this happens after every stage.

**6 · Review.** Independent review by lenses (§2a), then refutation; surviving findings are fixed by the builder (lint
and the unit tests of touched files between rounds), and the review repeats on what changed until nothing of `medium`
or `high` survives. A simplification pass follows, then the full checks once, only if review or the pass changed code. The operator sees only "проверка кода —
исправлено N замечаний".

**7 · Open the PR.** Conventional commit(s), push the branch to origin (write access to the repo is a basic
requirement; without it the agent stops and asks for it per §5, never a fork or another detour; once on origin the
branch is never rebased or force-pushed, so developers' commits on it stay intact), open the PR with the template
filled per the guide (screenshots in Description for a visible change, `None` where a section does not apply, full
Jira link, the Artifact URL line left empty). Ready for review when phases 4–6 are green; Draft otherwise, with the reason
told to the operator. CODEOWNERS assigns reviewers; the agent does not pick them. A module PR is titled
`VCST-1234: <Sentence-case summary>` and always opens as Draft first, for the `review-pr-virto` review (§2d).

**8 · Keep it alive.** Bind the PR to the desktop app's PR monitoring (Auto-fix) so CI failures, conflicts and review
comments come back to the session. The agent fixes them, replies on the PR as a developer would, and tells the
operator in one or two plain sentences what the reviewer asked and what changed. Only a product question from a
reviewer goes to the operator.

### 2a. The review, by lenses

Taken from the risk-based `code-review` skill built for vc-frontend in November 2026 (ai-tools branch
`feat/vc-frontend-code-review`, `plugins/vc-frontend/skills/code-review/`), **without** its machinery: no
classification script, no tiers, no units, no map or seam agents, no agent budget. What carries over:

- **Lenses** — one focused brief each, from that skill's `lenses.md`: `correctness`, `conventions`, `styles`,
  `ui-kit`, `ui` (a11y, i18n), `consumers`, `architecture`/`design`, `security`, `commerce`, `tests`. Each with its
  own "Not a finding" list, plus the shared one (the objections authors rejected again and again).
- **Lens choice by a short table, not a script.** Always `correctness` + `conventions`. Add `styles` for any
  template or style change, `ui` for templates and messages, `ui-kit` for `client-app/ui-kit/**`, `consumers` for
  anything exported from `shared/*/index.ts`, `core`, `core-api` or the kit, `architecture`/`design` for new files
  or a new pattern, `security` for `v-html`, URLs, auth, permissions, `commerce` for cart, checkout, prices,
  orders, `tests` for changed tests. A small change runs its lenses in one agent (except `styles`, and `ui-kit` and `consumers` for kit files, which get their own, §2b–2c); a large one runs one agent per
  lens (at most five at once).
- **Conventions rule file by rule file**, with a ledger of which section covered which lines; a violation only
  with the rule quoted.
- **Rules from the base branch**, never the branch under review (a change must not rewrite the rules it is
  checked against).
- **Agents read, they do not guess:** read the whole changed file and the callers before judging a hunk; two
  passes (candidates, then trace each).
- **Refutation by a fresh agent:** every finding must survive an attempt to disprove it from the code (does the
  path reach the line, is it guarded elsewhere, did it exist before the change). Only findings with a concrete
  trigger are kept.
- **Severity by harm and reach** (`high` / `medium` / `low`) from that skill's agent brief.

What changes in operator mode:

- The reviewer's "Needs a run" items are **run**, not reported: the builder owns the machine, so the visual and
  type checks they name happen in phases 4–5.
- "Questions to a product owner or designer" stay out of the review, as in the original; when the review hits a
  genuine product ambiguity, it goes to the operator in product terms (§3).
- `low` findings are fixed when cheap, otherwise left; nothing is shown to the operator.
- A `vc-module-*` change is reviewed per §2d instead.

The lens briefs are a copy inside vc-dev-buddy (ai-tools plugins duplicate rather than reference each other), taken
from `feat/vc-frontend-code-review` at `66a2566b`; the first line names that source and commit. *(Builder-check
call: a pinned commit, because the branch is unmerged. If it merges, later edits follow the merged copy.)*

### 2b. Styles get their own care

Styles are where a non-developer's PR most often goes wrong, and where the styles reviewer spends
most review comments. Any change that touches a template's classes, a `<style>` block, a stylesheet, a design or a
preset goes through this, in build and in review:

- **Before writing:** read `styles.md`, `markup.md`, `ui-kit.md`, `designs-and-presets.md` and the "Where does my
  change go?" table in `client-app/assets/styles/README.md`. Find how the nearest existing component solves the
  same thing and do it the same way. The few rules the styles reviewer enforces that no rule file holds yet are added to the repo's
  own rule files by a separate vc-frontend PR, so the plugin keeps reading only the repo (Constraints).
- **Nothing new without need:** no new `--vc-*` token, modifier scheme, mixin, utility or pattern when an existing
  one does the job. A new kit token is right when the only alternative is overriding the kit from app code; it
  then reaches every state, has a consumer in the same PR that sets it, and is named and justified under **New
  public surface** (what it controls, why nothing existing fits).
- **No workarounds** (§5a applies in full): no `!important`, no restyling a kit component from outside, no
  hand-built copy of a kit component, no one-off value where a token exists. When the kit cannot do what the design
  shows, that is the §3 product decision for the operator, not a local patch.
- **Review:** the `styles` lens always runs in its own reviewer agent on the session's model when such a line
  changed, never folded into a combined pass, and its findings are fixed regardless of severity. Kit files get the
  same for `ui-kit` and `consumers` (§2c).

### 2c. UI-kit components get their own care

`client-app/ui-kit/**` is a public contract: themes, customer storefronts and Module Federation plugins use its
components, props, slots, emits, CSS classes and `--vc-*` tokens, and the repo cannot see them (`ui-kit.md`). A
change there breaks people nobody can test. Any change that touches a kit component goes through this, in plan,
build and review:

- **Not without need.** Change a kit component only when the task cannot be done in app code with what the kit
  already offers (its props, slots, modifiers and tokens). Wrapping, composing or configuring the kit from the app
  comes first. The plan names why the kit itself has to change; "it was easier" is not a reason.
- **Backward compatible by default.** Existing props, slots, emits, classes, tokens and default looks keep working
  exactly as before: add, never rename, remove, retype or change a default. An addition is optional and its absence
  gives today's result. If the task truly needs a breaking change, the agent does not make it: it is the §3 product
  decision for the operator, told plainly ("this would change something other shops rely on"), with a ready
  message for the developers (§5a).
- **Thought through and checked.** Before writing: read `ui-kit.md`, `ui-kit-internals.md`, the component, its
  story, its tests and `llms/ui-kit/llms-detailed.txt`; find every consumer in the repo with Grep. After writing:
  the component's own tests and stories still pass, new behaviour has a test, the story and JSDoc and the llms
  summary are updated (`ui-kit-internals.md`), and every consumer found renders as before (visual check across
  designs, presets and dark).
- **Visible to the reviewer.** Every addition to the kit's public surface is listed under **New public surface**
  with what it controls and why nothing existing fits; "Breaking changes" in the PR body says `None` and means it.
- **Review:** the `ui-kit` and `consumers` lenses always run, each in its own reviewer agent on the session's
  model, whenever a kit file changed, never folded into a combined pass, and their findings are fixed regardless
  of severity.

### 2d. Backend modules (vc-module-*, .NET)

The pilot includes backend changes, so a task may change a Virto Commerce backend module, alone or together with
the frontend. The bar is the same as for the frontend: a developer reading the PR cannot tell an agent wrote it.

- **Before writing — find the precedent.** Read the module's own `CLAUDE.md`/`AGENTS.md`/README and the code around
  the change. Then find how the platform and other modules solve the same thing: search across the VirtoCommerce
  organisation (`gh search code --owner VirtoCommerce …`, then read the files found with `gh api` GET or a shallow
  clone into a scratch folder) and copy the established pattern — project layout and naming (`.Core`, `.Data`,
  `.Web`, `.Xapi`), extension points (`AbstractTypeFactory`, module `Initialize`/`PostInitialize`, overrides via
  `OverrideType`, events and handlers, settings declared in `ModuleConstants`), repositories and migrations, xAPI
  queries and builders, permissions. No legacy pattern when the platform has moved on; no new pattern when one
  exists. The plan names the precedent it follows ("done the way vc-module-X does Y").
- **Compatibility.** Public types, xAPI schema, REST contracts, settings, permissions and database schema are
  public contracts for downstream projects nobody here can see: additive only, the same rule as §2c. A migration
  is additive and reversible. A breaking change is the §3 product decision for the operator with a ready message
  for developers.
- **Security and performance** are reviewed on every backend change: authorization on every new endpoint or
  query (permission checks, not just `[Authorize]`), no secrets in code or logs, input validated, no N+1 queries,
  paging on lists, caching where the platform caches the same kind of data.
- **Build and tests.** `dotnet build` and `dotnet test` of the module pass; new behaviour has a unit test in the
  module's own test project and style.
- **Review.** The `review-pr-virto` skill itself (shared with the Virto organisation and installed next to this
  plugin, never copied into it) reviews the module PR, which opens as Draft once build and tests pass; nothing is
  posted to GitHub. Its findings go through the same refute pass and fix loop as §2a, plus a simplification pass.
  Findings of `high`/`medium` are fixed before the PR is marked ready.
- **Seeing it.** The operator sees a backend change only when the module runs. If a local platform is set up
  (setup offers it as an optional step for backend tasks), the agent runs the module there and shows the result
  in the browser pane; otherwise the PR says what tests proved it, and the operator is told plainly that the
  visible check happens once the module is deployed to a test environment.
- **Paired PRs.** When frontend and backend change together, the frontend PR's Backend requirements names the
  module PR; both open as Draft until both are green.
- **Escalation (§5)** now covers only what the operator cannot get through the flow: a change in the platform
  core, an environment that must run an unreleased module, or access the team must grant.

### 2e. Comments in code

Comments answer only "why" or "what for", and only where the code cannot say it itself: a non-obvious reason, a
constraint, a workaround for an external bug with its link. Short, plain, one line where possible. No comments
that repeat the code, narrate the change, name the ticket or the agent, or mark sections. This applies to every
language and both repositories, and the review treats an unneeded comment as a finding to fix.

### 2f. A task in parts

Once the task is understood (phase 2), the agent offers to split it only when one PR would be hard to review in one
sitting (several areas, a long change) and it sees a clean seam: two or three parts, each reviewable on its own, each
with something the operator can see, and each leaving `dev` working when merged alone (the old behaviour stays until
the next part lands). When unsure, the task stays whole. Typical seams are the look, then the behaviour; the server
contract, then the storefront using it; a refactor, then the feature. A small task stays whole, and a split is never
made for its own sake. The offer is in plain words (what each part holds, what the operator sees after each, smaller
and faster reviews); the operator decides, and "no" runs the task as one.

- **One ticket.** No sub-tasks or new tickets: every part's commits and PR carry the same key. Each PR title states
  that part's own outcome; the body says "Part N of M" and links the other parts' PRs. The In Review question comes
  once, after the last part's PR is open.
- **Stacked branches.** Part 1 starts from `origin/dev`; each later part starts from the previous part's branch in its
  own worktree, right after the previous PR opens, and its PR targets that branch, so the reviewer sees only that
  part. Changes to an earlier part reach the later one by merge, never by rebase or force push, and a merge commit
  is never rebased. When the earlier part merges, the next PR is retargeted to `dev` (if GitHub has not done it) and
  `dev` is merged in. A later part stays Draft until its PR targets `dev`, since vc-frontend's end-to-end tests run
  only on PRs into `dev`.
- **Per part.** Phases 3 to 8 (show, review, Ready or Draft) run for each part on its own. The task notes record
  the parts, their branches and PRs and which part is current, so a new session resumes at the right part.

### 3. Decisions the agent makes in place of "ask the developer"

The repo's `implement` skill stops and asks the developer in a few places. In operator mode:

| `implement` says | Operator mode does |
|---|---|
| Show the reuse inventory to the developer | Keep it internal; it drives the code and the review. |
| Agree new public UI-kit names (props, slots, emits, `--vc-*` tokens) with the developer first | Choose names per `ui-kit.md` / `ui-kit-internals.md`, list them under **New public surface** in the PR; the human reviewer has the final word. |
| A kit component looks different in the mockup than in the kit: stop and tell the developer | This is a product decision and the operator is the right person for it. Explain in their terms ("the design shows a different button than the design system's standard one: use the standard one, or change the design system for everyone?") with a recommendation, then follow the answer. |

Anything else the repo leaves to "the developer" is decided by the agent, by precedent in the repo, and recorded in
the PR where the template has a place for it.

### 4. How the agent talks to the operator

- In the operator's language (Russian or English, whichever they write in).
- No code, file paths, diffs, command output or git terms unless asked. Progress is the task list; results are
  screenshots and one-line summaries.
- Questions only about the product; one at a time; each with a recommended answer and buttons.
- Plain honesty: if something could not be done or checked, say so in one sentence and what it means for the task.
- Technical detail goes to the PR and the commits, where the reviewer reads it.

### 5. Escalation — almost never

The agent does not hand off because a task is hard: it retries, takes another approach, gets a second opinion.
A backend change is part of the work (§2d): a frontend task that needs one changes the module too, and a task about
a `vc-module-*` repo runs the flow there. The only ordinary stops are what the operator cannot get through the
flow: a change in the platform core (`vc-platform`), an environment that must run an unreleased module, or access
the team must grant. Then the agent:

1. tells the operator in two sentences what is missing and what that means;
2. gives a ready-to-paste message for a developer (and offers to file it as a Jira issue through the connector,
   linked to the original);
3. does the parts that do not depend on it, and says what will work once it lands.

Setup adds the .NET SDK the module targets only when a backend task first needs it; a local platform is offered,
never required. Without one, the "show" phase for server-side code is the tests and a plain-words account of the
new behaviour (§2d, "Seeing it"); a module's storefront plugin (`StorefrontApp/`) is shown through the storefront
dev server like any frontend change.

### 5a. No workarounds — ask instead

Sparing the operator is a priority, but **never at the price of a workaround.** When the right way is blocked by
something only a person can give — write access to a repo, a Jira permission, a test account, a platform-core
change, a setting the agent may not touch — the agent does not route around it (no fork instead of access, no
mock data instead of an API, no copied component instead of a kit change, no skipped check). It asks:

- as one would ask a non-technical person: short, plain, no jargon; a non-technical metaphor when it helps
  ("it's like needing a key to the office: the team has to hand you one");
- with a ready-to-send message for the developers (what is needed, for whom, why, in a sentence or two, in the
  language the team uses there);
- and it waits, or carries on with the parts of the task that do not depend on it, saying which.

A workaround that "works for now" is an anti-goal even when it would spare the operator a step.

### 6. Guardrails (hooks, enforced, not advisory)

Active only where the plugin is enabled.

- No push to `dev`, `master`, `main`, `support/*`, `release/*`; no force push except `--force-with-lease` to a
  branch this flow created (the flow itself never force-pushes, phase 7).
- No `gh pr merge`, no change to branch protection, repo settings or GitHub Actions workflows (`.github/workflows/**`).
- `.env.local` (which setup writes) and `.env.example` (a template without secrets) stay open; every other `.env*`
  file is closed to reading, editing and searching by name. No secrets printed into the chat or
  written into commits / PR bodies.
- No destructive git outside the task's own worktree (`reset --hard`, `clean -fd`, branch deletion of branches the
  flow did not create).
- The repo's own hooks (`guard-styles`) keep working as they are.

**Permission prompts.** The operator runs in **auto mode** (`setup` asks them to pick it once in the app, as one
click), and the plugin's own `PreToolUse` hook **allows** the commands the flow runs (git, yarn, corepack, gh,
mkcert, dotnet, the plugin's own scripts) after its deny rules have passed, so the operator never meets an
"Allow …?" prompt — that would be a technical question in disguise. The allowlist lives in the hook rather than in
the operator's settings file: an agent rewriting its user's permission settings is a change it should not make
on its own, while a hook arrives with the plugin the operator chose to install and leaves with it. The deny rules
are the real guard; the allow rules only remove friction.

No limit on diff size, files touched, or dependencies added — dependencies are a review matter (the PR template's
**New dependencies** section) rather than a hook.

### 7. Distribution

- New `plugins/vc-dev-buddy/` in ai-tools, a `marketplace.json` entry, own `plugin.json` version and
  `vc-dev-buddy--v{version}` tag per `docs/release-process.md`; `README.md` is the normative description and carries
  the "can make mistakes" warning like the other plugins.
- Operators install it with two commands (add the marketplace, install the plugin) — written up in the README as a
  click-by-click guide for a non-developer, including what `setup` will ask of them.

### 8. How we know it works

- Replay 10–15 closed VCST tickets of mixed size (style, copy, component, feature with logic) from their parent
  commit: the PR is one the original reviewer would accept with at most minor comments.
- Pilot with two or three designers/PMs on real tasks; count technical questions asked of them (target: zero) and
  escalations (target: only the stops of §5).

## Left to the builder

- Plugin file layout, prompt wording, how the lens briefs are trimmed from the source skill.
- How screenshots get into the PR description (GitHub has no CLI image upload): choose a mechanism that keeps
  them out of the repo's history.
- Where the worktrees and the clone live, and how the dev server port is chosen per worktree.
- How `setup` installs prerequisites on each OS.
