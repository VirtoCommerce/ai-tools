# vc-operator (preview)

**Lets a designer or a product manager carry a vc-frontend task, from a Jira link or plain words, to a pull
request, with the agent doing the engineering.**

> [!WARNING]
> **The operator mode can make mistakes.** It writes code, runs checks and opens a pull request on its own
> judgement, and a passing check does not prove the result is right. Every pull request it opens has to be
> reviewed by a developer before it is merged. The person who merges it owns the result.

This is a **preview**: its behaviour may change between versions.

## Who it is for

- **The operator**: a designer or PM who knows the product, not git. They write what they want, answer product
  questions, look at screenshots and say "go". They never see code, paths or git words.
- **The developer who enables it for them**: reads the "What the operator needs" section below.

The agent plays the development team and the operator plays the product owner.

## Install for a designer or PM

1. Open the Claude app and start a session in any empty folder.
2. Add the marketplace: type `/plugin marketplace add VirtoCommerce/ai-tools` and press Enter.
3. Install the plugin: `/plugin install vc-operator@ai-tools`.
4. Enable it in `/plugin` (it installs disabled, so developers who add the marketplace are not affected).
5. Restart the app, or run `/reload-plugins`.
6. Write what you want done, for example a Jira link or "make the cart button blue". Setup runs by itself the
   first time.

## What it does

1. **Gets the machine ready** (`/vc-operator:setup`): checks git, Node 22, Yarn, the GitHub CLI and its sign-in,
   write access to the repository, the local certificate tool, a clone of vc-frontend and its dependencies, and
   installs what is missing.
2. **Takes the task** (`/vc-operator:task`): reads the ticket or the words, asks only product questions, one at
   a time, with a recommended answer first.
3. **Plans, builds and shows**: works in its own copy of the repository, runs the project's checks, starts the
   local preview, and shows screenshots.
4. **Reviews its own code** with several independent reviewers, then tries to refute their findings.
5. **Opens the pull request** following the repository's template, and keeps it alive afterwards (answers review
   comments, fixes a failed check).

The operator is answered in their own language.

## What the operator is asked, and why

- **A GitHub sign-in, once.** In the app's terminal, in a browser. The agent never types it for them.
- **Auto mode, once.** One click in the permission mode selector, so the agent does not ask about every step.
  Auto mode is recommended, and the operator picks it themselves: the plugin cannot and never tries to change it.
- **A certificate prompt, once.** The local preview needs a certificate their computer trusts. The computer asks
  to confirm, and may ask for the computer password, which only the operator types.
- **Which backend to use** for the local preview, when it matters for the task.
- **Signing in on the preview page.** The operator types credentials into the page themselves.
- **Product questions** during the task: what the shopper sees, empty states, errors, mobile, roles, languages.

## What the operator needs from the team

Ask the team for these before the first task:

- **Write access to `VirtoCommerce/vc-frontend`**, so the agent can open pull requests from a branch. Without
  it the agent stops, gives the operator a ready message to send, and carries on with what does not need it. It
  never forks the repository instead.
- **The Atlassian (Jira) connector connected, and a Jira account allowed to create, edit and transition VCST issues.** The agent reads the ticket, files tickets when a task needs one, assigns them and moves them to In Progress. Without write rights it stops, and gives the operator a message for the developers.
- **The Figma connector**, when the task comes with designs.
- A **backend** to run the preview against, when the task needs real data.

## What it never does

- Merge a pull request.
- Push to `dev`, `master`, `main`, `support/*` or `release/*`, or force-push except as `--force-with-lease` to a branch the flow created.
- Edit CI workflows (`.github/workflows/`).
- Read environment files other than `.env.local` and `.env.example`, or write what looks like a secret into text.
- Type a password, token or sign-in code. The operator does those parts.
- Work around a missing access, permission or backend change: a fork, mock data, a copied component or a skipped
  check. It asks, and gives a message for the developers.
- Mark the pull request as made by an operator or add text outside the repository's template.

These are enforced by a guard hook (`hooks/guard.mjs`) that denies such commands before they run, not only by
instructions. The same hook auto-allows the commands of the flow itself, so the operator is not interrupted.

## Limits

- It works on `vc-frontend` (and, for a task that needs it, a `vc-module-*` storefront plugin), not on other repositories.
- A task that needs a backend change stops there: the agent says what the server side lacks, gives a message
  for a developer, and does the frontend part if it is useful alone.
- Visual checks run on the operator's own machine against the backend they chose.
- The guard is a safety net, not a security boundary against a hostile session. GitHub branch protection and
  the reviewer remain the real controls.

## Files

| Path | What it is |
|---|---|
| `skills/setup/` | `/vc-operator:setup` and `doctor.mjs`, the machine check |
| `skills/task/` | `/vc-operator:task`: intake, environment, review, pull request, agent brief, asking rules |
| `skills/task/lenses.md` | The review lenses, a copy (see below) |
| `agents/` | `reviewer`, `refuter`, `visual-check` |
| `hooks/` | `guard.mjs` and its rules (PreToolUse), `session-context.mjs` and `operator-context.md` (SessionStart: the operator-mode briefing), with tests |
| `lib/state.mjs`, `bin/state.mjs` | The flow's state store: which branches and worktrees the flow created |
| `output-styles/operator.md` | How the agent talks to the operator |

The plugin has no `package.json` and imports only Node's own modules. It depends on no other plugin.

## The lens copy

`skills/task/lenses.md` is a copy of the code-review `lenses.md` that the vc-frontend repository ships in its own
plugin, as of that repository's commit `66a2566b`. It is pinned: edit it only together with its source, and say which
source commit it now matches (the first line of the file).

## Tests

The guard and the state store are a permission boundary and carry committed tests:
`node --test "plugins/vc-operator/**/*.test.mjs"`. They run on all three operating systems in CI.
