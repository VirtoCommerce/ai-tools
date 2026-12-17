# vc-dev-buddy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code plugin `vc-dev-buddy` in the ai-tools marketplace that lets a Virto designer or PM carry a task from a Jira link or a few sentences to a reviewed-quality PR in vc-frontend (and, basically, a `vc-module-*`), without touching code, git or a terminal.

**Architecture:** The plugin carries process, guardrails and the way of talking to the operator; repository knowledge (rules, `implement`, PR template and guide) is read from the target repo at run time. Two Node hooks (a `PreToolUse` guard that denies dangerous commands and allows the flow's own, a `SessionStart` context injector), one small state store under `${CLAUDE_PLUGIN_DATA}`, a forced output style, two skills (`setup`, `task`) and three agents (`reviewer`, `refuter`, `visual-check`).

**Tech Stack:** Claude Code plugin format (skills, agents, hooks, output styles); Node ≥ 22 ESM with built-in modules only (`node:test`, `node:assert/strict`, `node:fs`, `node:child_process`); Markdown prompts.

**Spec:** `docs/superpowers/specs/2026-12-14-vc-dev-buddy-design.md` (read it before any task; section numbers below refer to it).

## Global Constraints

- Everything lands under `plugins/vc-dev-buddy/`, plus the marketplace entry, `plugins/CLAUDE.md`, the root `CLAUDE.md` overview, `CHANGELOG.md` and one step in `.github/workflows/unit-tests.yml`.
- No `package.json` in the plugin; scripts import Node built-ins only.
- No dependency on other plugins (`plugin.json` has no `dependencies`); no reliance on superpowers or other user-level plugins.
- Plugin paths via `${CLAUDE_PLUGIN_ROOT}` in hooks, skills and agents; persistent files via `${CLAUDE_PLUGIN_DATA}`. Neither is set in the Bash tool's environment: a skill passes `${CLAUDE_PLUGIN_ROOT}` expanded into the command it tells the agent to run.
- ai-tools and vc-frontend are public: no environment URL, account, customer name or token in any plugin file, commit or PR text.
- Works on macOS, Windows and Linux: normalise `\` to `/` and compare paths case-insensitively where the OS is.
- Committed tests only for the guard and the state store (permission boundary, root `CLAUDE.md` §Essential Rules exception "permission-boundary hooks"). Everything else follows NO CODE ⇒ NO UNIT TEST: a temporary test for a script is run and deleted before commit.
- Prompts in English; the operator is answered in their own language (spec §4).
- The "can make mistakes" warning appears in `README.md`, `plugin.json` and the `marketplace.json` entry, as for the other plugins.
- `version` `0.1.0`; `defaultEnabled: false`, like vc-frontend: an operator enables it once during install, developers who add the marketplace are untouched.
- Styles get their own care (spec §2b): every prompt that writes or reviews styles points at the repo's style rules and "nothing new without need"; the plugin ships no style rules of its own.
- Commits: Conventional Commits, `feat(vc-dev-buddy): …` / `docs(vc-dev-buddy): …`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Compound and quoted shell commands** — `cd wt && git push origin dev`, `git push origin HEAD:refs/heads/dev`, `git push origin +feat/x`, and a commit message that merely contains the words `git push origin dev` inside quotes: the first three are denied, the last is not. (Task 2 tests.)
2. **Windows paths and case** — `C:\repo\.GitHub\Workflows\ci.yml`, `.ENV`, backslashes in `cwd`: matched the same as their POSIX lower-case forms. (Task 2 tests.)
3. **Missing or corrupt state file** — the store reads as empty and never throws; with no known flow branches, `--force-with-lease` and branch deletion are denied (fail closed), everything else unaffected. (Task 1 and Task 2 tests.)
4. **Malformed hook input** — non-JSON stdin or a payload without `tool_input`: the guard exits 0 with no output (no decision, normal permission flow), never a stack trace in the chat. (Task 2 test.)
5. **`git push` with no refspec** — on a protected current branch it is denied; on a branch the flow created it is allowed. The guard asks git for the branch in the payload's `cwd`. (Task 2 tests.)

---

### Task 1: State store

**Files:**
- Create: `plugins/vc-dev-buddy/lib/state.mjs`
- Create: `plugins/vc-dev-buddy/bin/state.mjs`
- Create: `plugins/vc-dev-buddy/lib/state.test.mjs`

**Interfaces:**
- Produces:
  - `type State = { environments: string[]; branches: string[]; worktrees: string[] }` — `environments` most recent first; `worktrees` absolute paths with `/` separators.
  - `statePath(env = process.env): string` — `join(env.CLAUDE_PLUGIN_DATA || join(homedir(), ".claude", "plugins", "data", "vc-dev-buddy"), "state.json")`.
  - `readState(file = statePath()): State` — missing, empty or invalid JSON, or wrong field types → `{ environments: [], branches: [], worktrees: [] }`; never throws.
  - `useEnvironment(url: string, file?): State` — validates `http:`/`https:` via `new URL`, normalises (lower-case host, no trailing `/`), moves it to the front, de-duplicates, writes, returns the new state; invalid URL → throws `Error("not an http(s) URL: <url>")`.
  - `addBranch(name: string, file?): State`, `addWorktree(absPath: string, file?): State` — append once, write.
  - `isFlowBranch(name: string, state: State): boolean`, `isInWorktree(cwd: string, state: State): boolean` (prefix match on normalised paths, case-insensitive on `win32`/`darwin`).
  - Writes are atomic: write `state.json.tmp`, then `renameSync`.
  - CLI `node "<root>/bin/state.mjs" <cmd>`: `env` → prints `JSON.stringify(state.environments)`; `env-use <url>`; `branch-add <name>`; `worktree-add <path>`. Exit 1 with a one-line stderr message on bad input.

- [ ] **Step 1: Write the failing tests** in `lib/state.test.mjs` (each test sets `CLAUDE_PLUGIN_DATA` to a fresh `mkdtempSync` dir):
  - `readState on a missing file returns empty state`
  - `readState on "not json" returns empty state`
  - `readState on {"environments": "x"} returns empty environments`
  - `useEnvironment puts the newest first and de-duplicates` — use `https://a.example/` then `https://b.example` then `https://A.example` → `["https://a.example", "https://b.example"]`
  - `useEnvironment rejects ftp://x` — throws `/not an http\(s\) URL/`
  - `isInWorktree matches a child path and Windows separators` — state worktree `C:/r/.claude/worktrees/VCST-1`, cwd `C:\r\.claude\worktrees\VCST-1\client-app` → `true` on `win32` (pass platform as a test seam: `isInWorktree(cwd, state, platform = process.platform)`)
  - `CLI env-use then env prints the list` — spawn the CLI twice, parse stdout.

- [ ] **Step 2: Run** `node --test plugins/vc-dev-buddy/lib/state.test.mjs` — expected: FAIL (module not found).
- [ ] **Step 3: Implement** `lib/state.mjs` and `bin/state.mjs` to the interface above.
- [ ] **Step 4: Run** the same command — expected: all pass.
- [ ] **Step 5: Commit** `feat(vc-dev-buddy): state store for environments, flow branches and worktrees`.

### Task 2: Guard hook (deny, then allow)

**Files:**
- Create: `plugins/vc-dev-buddy/hooks/shell-split.mjs`
- Create: `plugins/vc-dev-buddy/hooks/guard-rules.mjs`
- Create: `plugins/vc-dev-buddy/hooks/guard.mjs`
- Create: `plugins/vc-dev-buddy/hooks/hooks.json`
- Create: `plugins/vc-dev-buddy/.claude-plugin/plugin.json`
- Create: `plugins/vc-dev-buddy/hooks/guard.test.mjs`
- Modify: `.github/workflows/unit-tests.yml` (new step after "vc-test store suite")
- Modify: `.claude-plugin/marketplace.json` (new entry)

**Interfaces:**
- Consumes: `readState`, `isFlowBranch`, `isInWorktree` (Task 1).
- Produces:
  - `splitCommands(command: string): string[][]` — splits on `&&`, `||`, `;`, `|`, newlines outside quotes; each segment tokenised shell-style (single and double quotes, backslash escapes); leading `cd <dir>` segments are kept as segments.
  - `decide(input: HookInput, state: State, gitBranch: (cwd: string) => string | null): { decision: "deny" | "allow"; reason: string } | null`, where `HookInput = { tool_name: string; tool_input: Record<string, unknown>; cwd?: string }`.
  - `guard.mjs` reads stdin, calls `decide`, prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":<decision>,"permissionDecisionReason":<reason>}}` or nothing; always exits 0. `gitBranch` runs `git -C <cwd> branch --show-current` with a 3 s timeout, `null` on any failure.

Rules for `decide`, in order (spec §6):

| Tool | Denied | Reason text (shown to the agent, not the operator) |
|---|---|---|
| Bash `git push` | a destination ref (explicit refspec right side, `HEAD:<ref>`, `refs/heads/<ref>`, or the current branch when no refspec) matching `dev`, `master`, `main`, `support/*`, `release/*` | `vc-dev-buddy: pushing to <ref> is not allowed; push the task branch and open a PR` |
| Bash `git push` | `--force`, `-f`, a `+` refspec; `--force-with-lease` to a ref that is not a flow branch | `vc-dev-buddy: force push only with --force-with-lease to a branch this flow created` |
| Bash `git push --delete` / `:ref`, `git branch -d/-D <name>` | `<name>` not a flow branch | `vc-dev-buddy: only branches this flow created may be deleted` |
| Bash `git reset --hard`, `git clean -f…`, `git checkout -- .`, `git restore .` | `cwd` (after any leading `cd`) not inside a state worktree | `vc-dev-buddy: destructive git only inside the task's own worktree` |
| Bash `gh` | `pr merge`, `repo edit`, `repo delete`, `secret`, `variable`, `workflow enable/disable/run`, `api` with a path containing `/protection`, `/rulesets`, `/actions/` and a method other than GET | `vc-dev-buddy: <subcommand> is outside what operator mode may do` |
| Bash `git commit`, `gh pr create`, `gh pr edit`, `gh pr comment` | message/body (`-m`, `--message`, `-F` file content, `--body`, `--body-file` content) matching `ghp_[A-Za-z0-9]{20,}`, `github_pat_\w{20,}`, `xox[abp]-`, `AKIA[0-9A-Z]{16}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`, `(password|passwd|secret|token)\s*[:=]\s*\S{6,}` (case-insensitive) | `vc-dev-buddy: the text contains what looks like a secret; remove it` |
| Edit, Write, NotebookEdit | path under `.github/workflows/` | `vc-dev-buddy: CI workflows are outside operator mode` |
| Edit, Write, NotebookEdit, Read; Bash `cat`/`type`/`head`/`tail`/`less`/`more`/`Get-Content` | a basename matching `^\.env(\..+)?$` other than `.env.local` and `.env.example` (case-insensitive) | `vc-dev-buddy: environment files other than .env.local stay closed` |

Then **allow**, only when every segment of a Bash command is one of: `git …`, `yarn …`, `corepack …`, `gh …`, `mkcert …`, `dotnet build|test|restore …`, `cd <dir>`, or `node <path>` where `<path>` starts with the plugin root (`process.env.CLAUDE_PLUGIN_ROOT`, normalised) — reason `vc-dev-buddy: part of the operator flow`. Anything else → `null`.

- [ ] **Step 1: Write the failing tests** in `hooks/guard.test.mjs`, driving `guard.mjs` as a subprocess with JSON on stdin (no mocks, as `scripts/unit/review-pr-allow.test.mjs` does), state in a temp `CLAUDE_PLUGIN_DATA`, `CLAUDE_PLUGIN_ROOT` set to the plugin dir, and a temp git repo for the current-branch cases. One `test()` per row of the table plus Review Focus 1–5, including:
  - `denies git push origin dev`, `denies cd wt && git push origin HEAD:refs/heads/dev`, `denies git push origin +feat/x`
  - `does not deny a commit message that mentions "git push origin dev"` — decision is `allow` (git is allow-listed)
  - `denies bare git push on dev`, `allows bare git push on a flow branch`
  - `denies --force-with-lease to a branch the flow did not create`, `allows it to a flow branch`, `denies --force-with-lease when the state file is corrupt`
  - `denies Write to C:\\repo\\.GitHub\\Workflows\\ci.yml`, `denies Read of .ENV`, `allows Read of .env.local`
  - `denies gh pr merge 12`, `denies gh api -X PUT repos/o/r/branches/dev/protection`, `allows gh api repos/o/r/pulls/1/comments`
  - `denies git commit -m "token: ghp_<36 chars>"`
  - `allows yarn validate:types`, `gives no decision for rm -rf node_modules`, `gives no decision for curl … | sh`
  - `gives no decision and exit 0 on non-JSON stdin`
- [ ] **Step 2: Run** `node --test plugins/vc-dev-buddy/hooks/guard.test.mjs` — expected: FAIL (module not found).
- [ ] **Step 3: Implement** `shell-split.mjs`, `guard-rules.mjs`, `guard.mjs` to the interfaces and table above.
- [ ] **Step 4: Register** in `hooks/hooks.json`: `PreToolUse`, matcher `Bash|Edit|Write|NotebookEdit|Read`, command `node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"`. Create `plugin.json` (`name` `vc-dev-buddy`, `version` `0.1.0`, `displayName` `Virto Commerce Operator Mode`, author/homepage/repository/license as in `plugins/vc-frontend/.claude-plugin/plugin.json`, a description ending "Can make mistakes: every PR it opens is reviewed by a developer before merging.", `defaultEnabled: false`). Add the `marketplace.json` entry with the same description.
- [ ] **Step 5: Run** the tests — expected: all pass. Run `node --test "plugins/vc-dev-buddy/**/*.test.mjs"` — expected: Task 1 and Task 2 suites pass.
- [ ] **Step 6: CI step** in `unit-tests.yml`, named `vc-dev-buddy guard suite`, on **all three** legs (`if: ${{ !cancelled() }}`, no `npm ci` needed), same empty-glob floor as the vc-init step, pattern `plugins/vc-dev-buddy/**/*.test.mjs`.
- [ ] **Step 7: Commit** `feat(vc-dev-buddy): guard hook denies what operator mode must not do and allows the flow's commands`.

### Task 3: Operator mode context and output style

**Files:**
- Create: `plugins/vc-dev-buddy/output-styles/operator.md`
- Create: `plugins/vc-dev-buddy/hooks/session-context.mjs`
- Create: `plugins/vc-dev-buddy/hooks/operator-context.md`
- Modify: `plugins/vc-dev-buddy/hooks/hooks.json` (add `SessionStart`)

**Interfaces:**
- Produces: `session-context.mjs` prints `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":<contents of operator-context.md>}}`, exit 0; on a read error prints nothing.

- [ ] **Step 1: Write `output-styles/operator.md`** — frontmatter `name: operator`, `description`, `force-for-plugin: true`, `keep-coding-instructions: true`; body = spec §4 as instructions: operator's language; no code, paths, diffs, command output or git words unless asked; progress through the task list, results as screenshots and one-line summaries; questions only about the product, one at a time, recommended answer first, as buttons; plain honesty about what was not done; technical detail goes to the PR.
- [ ] **Step 2: Write `hooks/operator-context.md`** — who the user is (a designer or PM, not a developer); every task request goes through `/vc-dev-buddy:task` (start it when they ask for any change); the decision table of spec §3; spec §5a verbatim in substance (no workarounds — ask, plainly, with a metaphor if it helps, with a ready message for developers); the escalation rule of §5. At most ~60 lines.
- [ ] **Step 3: Implement `session-context.mjs`** and register `SessionStart` (matcher `startup|resume|clear|compact`) in `hooks.json`.
- [ ] **Step 4: Verify** — `echo '{}' | node plugins/vc-dev-buddy/hooks/session-context.mjs | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8")).hookSpecificOutput.additionalContext.length>0||process.exit(1)'` exits 0.
- [ ] **Step 5: Commit** `feat(vc-dev-buddy): operator output style and session context`.

### Task 4: `setup` skill

**Files:**
- Create: `plugins/vc-dev-buddy/skills/setup/SKILL.md`
- Create: `plugins/vc-dev-buddy/skills/setup/doctor.mjs`

**Interfaces:**
- Consumes: CLI `bin/state.mjs` (Task 1).
- Produces: `node "<root>/skills/setup/doctor.mjs" [--repo <path>]` prints JSON `{ ok: boolean, checks: Array<{ id: "git"|"node22"|"corepack"|"yarn"|"gh"|"gh-auth"|"gh-access"|"mkcert"|"clone"|"deps"|"dotnet", ok: boolean, detail: string }> }`. `node22` checks `node --version` major ≥ 22; `gh-auth` = `gh auth status` exit 0; `gh-access` = `gh api repos/<owner>/<name> --jq .permissions.push` prints `true`, where `<owner>/<name>` comes from `--repo`'s `origin` URL (default `VirtoCommerce/vc-frontend`); `clone` = `<repo>/.git` exists and its `origin` is a `github.com/VirtoCommerce/` repository; `deps` = `<repo>/node_modules/.yarn-state.yml` exists; `dotnet` only with `--module`. Every probe has a 10 s timeout and never throws.

- [ ] **Step 1: Write `doctor.mjs`** to the interface. Check it with a temporary test (missing `gh` simulated by `PATH` without it → `gh` check `ok:false`, process exit 0), run it, delete the test.
- [ ] **Step 2: Write `SKILL.md`** — `description` triggers on first run and "set up / ready the machine"; called by `task` when doctor is not ok. Procedure: run doctor; for each failed check, fix in this order, one at a time, telling the operator in one plain sentence what is happening:
  - `git`, `node22`, `gh`, `mkcert` missing → install with the OS package manager (`brew` on macOS, `winget` on Windows, the distro's on Linux); the operator approves the installer prompt.
  - `corepack`/`yarn` → `corepack enable`, then `yarn --version` inside the clone.
  - `gh-auth` → the operator signs in: tell them to run `gh auth login` in the app's terminal and pick "GitHub.com → HTTPS → Login with a web browser" (the agent never types tokens or codes).
  - `gh-access` false → stop per spec §5a: a one-line plain explanation with a metaphor ("you need a key to the shared folder") and a ready message for the team: "Please give <GitHub login> write access to VirtoCommerce/vc-frontend so I can open pull requests." No fork.
  - `clone` → `git clone https://github.com/VirtoCommerce/vc-frontend.git` into `~/vc/vc-frontend` unless the operator already has one (ask only if two candidates exist).
  - `deps` → `yarn install --immutable` in the clone.
  - `mkcert -install` once (the OS asks the operator to trust the certificate: say so before it appears).
  - Ask the operator to select **Auto** in the app's permission mode, once, as one click, explaining in one sentence that it lets the agent work without asking about every step.
  Rerun doctor; done when `ok`.
- [ ] **Step 3: Commit** `feat(vc-dev-buddy): setup readies the operator's machine`.

### Task 5: `task` skill — the flow

**Files:**
- Create: `plugins/vc-dev-buddy/skills/task/SKILL.md`
- Create: `plugins/vc-dev-buddy/skills/task/intake.md`
- Create: `plugins/vc-dev-buddy/skills/task/environment.md`
- Create: `plugins/vc-dev-buddy/skills/task/pull-request.md`
- Create: `plugins/vc-dev-buddy/skills/task/asking.md`

**Interfaces:**
- Consumes: doctor (Task 4), CLI `bin/state.mjs` `env`, `env-use`, `branch-add`, `worktree-add` (Task 1); `review.md` and the agents (Task 6).

- [ ] **Step 1: Write `SKILL.md`** — `argument-hint: "<jira-url | what to do>"`; description triggers on any change request from the operator. The phases of spec §2 as a numbered procedure, each a one-line task-list step in plain words; each phase names its reference file. Phase 3 pins: `git fetch origin`, worktree at `<repo>/.claude/worktrees/<KEY>` on branch `feat/<KEY>-<slug>` or `fix/<KEY>-<slug>` from `origin/dev`, then `state.mjs worktree-add` and `branch-add`; `yarn install --immutable` in the worktree. Phase 3–4 say: read the repo's `CLAUDE.md`, follow `.claude/skills/implement/SKILL.md`, apply spec §3 where it says "ask the developer". Phase 4: run every check `implement` lists; a red check is fixed, never skipped. Any change to classes, `<style>`, stylesheets, designs or presets first follows spec §2b (read the listed repo rules, copy the nearest existing solution, no new token or pattern without the justification §2b requires). Large features: stages, each ending in phase 5. A `vc-module-*` task (spec §5, "basic"): clone it next to vc-frontend, branch from its default branch, run doctor with `--module`, build and test with the commands its `CLAUDE.md` names; phase 5 is the test results plus a plain account of the new behaviour, except a `StorefrontApp/` change, shown through the storefront dev server.
- [ ] **Step 2: Write `intake.md`** — Jira link: read through the Atlassian connector (summary, description, acceptance criteria — VCST keeps them in a custom field, read the full issue, attachments, Figma links → Figma connector). Text: ask whether a ticket exists, offering open VCST issues found by a text search; none → file one after phase 2 (type Bug for a defect, Story or Task otherwise per the project's types; required fields read from the project's create metadata; English; operator's screenshots attached). On start: assign to the operator and move to In Progress (ask before reassigning someone else's). Backend-needed detection and the §5 message.
- [ ] **Step 3: Write `environment.md`** — choose the backend: `state.mjs env` → offer the list, last first, plus "another one"; `env-use <url>`; write `<worktree>/.env.local` with `APP_BACKEND_URL=<url>`. Dev server per worktree: `yarn dev --port <p> --strictPort` where `<p>` is the first free port from 3100 upward. Signing in: open the page in the browser pane, ask the operator to sign in there. Settings on the environment: spec §2 "Environment settings" — explain in one or two sentences, wait for yes, change, ask to switch back when done.
- [ ] **Step 4: Write `pull-request.md`** — commit per Conventional Commits with the key as scope; push the task branch; PR via `gh pr create --base dev` with the body built from `.github/pull_request_template.md` per `docs/prompts/pr-description-guide.md` (every section, `None` where it does not apply, full Jira URL, the line after `Artifact URL:` left empty); Draft when anything in phases 4–6 is not green, with the reason told to the operator. Screenshots: with a file-upload browser tool available, attach them through the PR page; otherwise open the PR in the browser pane, reveal the screenshots folder and ask the operator to drag them into the description (one step, said plainly). After opening: ask whether to move the ticket to In Review (and again after each round of review fixes); bind the PR to the app's PR monitoring and turn on Auto-fix; handle comments and CI as spec §2 phase 8.
- [ ] **Step 5: Write `asking.md`** — how to ask the operator (one question, plain words, recommended answer first, buttons, a metaphor when it helps); the message-for-developers template (what, for whom, why, one or two sentences); the list of things that are always asked rather than worked around (spec §5a).
- [ ] **Step 6: Commit** `feat(vc-dev-buddy): task skill takes a task from Jira or words to a PR`.

### Task 6: Review — lenses and agents

**Files:**
- Create: `plugins/vc-dev-buddy/skills/task/review.md`
- Create: `plugins/vc-dev-buddy/skills/task/lenses.md`
- Create: `plugins/vc-dev-buddy/skills/task/agent-brief.md`
- Create: `plugins/vc-dev-buddy/agents/reviewer.md`
- Create: `plugins/vc-dev-buddy/agents/refuter.md`
- Create: `plugins/vc-dev-buddy/agents/visual-check.md`

**Interfaces:**
- Consumes: the source at `git show 66a2566b:plugins/vc-frontend/skills/code-review/{lenses.md,agent-brief.md}`.
- Produces: `review.md` is what `task` phase 6 follows; agents are invoked as `vc-dev-buddy:reviewer`, `vc-dev-buddy:refuter`, `vc-dev-buddy:visual-check`.

- [ ] **Step 1: Copy `lenses.md` and `agent-brief.md`** from `66a2566b`; line 1 of each: `<!-- copied from plugins/vc-frontend/skills/code-review/<file> at 66a2566b -->`. Trim only what refers to the removed machinery (tiers R0–R3, units, map, `impact.md`, `questions.md`, the classification script, `plan`). Keep every lens, every "Not a finding" list and the severity scale unchanged.
- [ ] **Step 2: Write `review.md`** — spec §2a and §2b (`styles` always in its own `reviewer` on the session's model when a style line changed; its findings fixed whatever their severity): prepare a scratch dir with `full.diff` (`git diff origin/dev...HEAD`), `base/` (changed files at the merge-base) and `rules/` (`CLAUDE.md`, `AGENTS.md`, `.claude/rules/*`, `.claude/skills/implement/SKILL.md` from `origin/dev`); lens selection table from spec §2a verbatim; ≤ 3 changed non-test files and ≤ 150 changed lines → one `reviewer` with all chosen lenses, otherwise one `reviewer` per lens, at most five at once; merge duplicates; one `refuter` over all findings; fix surviving `high`/`medium`, `low` when cheap; re-run phase 4 checks and review only what changed, until no `high`/`medium` survives; then a simplification pass over the diff. For `vc-module-*` drop `styles` and `ui-kit`.
- [ ] **Step 3: Write the agents** — `reviewer.md`: tools `Read, Grep, Glob` only; reads its lens sections and `agent-brief.md`; output format of the brief. `refuter.md`: same tools; the refute rules of the source `SKILL.md` step 5 (path reaches the line, guarded elsewhere, existed before, rule really in `rules/`, race input can change); keeps only findings with a concrete trigger. `visual-check.md`: browser-pane tools; opens the route on the worktree's dev server, compares against the task and any Figma frame, takes before/after screenshots into `<worktree>/.claude/tmp/screens/`, checks another preset, dark mode and every design for visual changes per `implement` step 6; reports in plain words.
- [ ] **Step 4: Verify** — `grep -c "^## " plugins/vc-dev-buddy/skills/task/lenses.md` equals the count in the source at `66a2566b`; `grep -nE "R[0-3]\b|units|impact\.md|classify" plugins/vc-dev-buddy/skills/task/{lenses,agent-brief}.md` prints nothing.
- [ ] **Step 5: Commit** `feat(vc-dev-buddy): review by lenses with a refutation pass`.

### Task 7: Docs, catalogue and changelog

**Files:**
- Create: `plugins/vc-dev-buddy/README.md`
- Create: `plugins/vc-dev-buddy/LICENSE` (copy of `plugins/vc-frontend/LICENSE`)
- Modify: `plugins/CLAUDE.md` (new `## vc-dev-buddy` section)
- Modify: `CLAUDE.md` (one paragraph in §Project Overview after `vc-frontend`)
- Modify: `CHANGELOG.md` (new top entry)

- [ ] **Step 1: Write `README.md`** — normative, in the shape of `plugins/vc-frontend/README.md`: one-line purpose; the "can make mistakes" warning; **Install for a designer or PM**, click by click (add the marketplace, install, enable, restart; then "write what you want done" — setup runs itself); what the operator will be asked and why (GitHub sign-in, Auto mode, the certificate prompt, the backend choice, signing in on the page); what the plugin never does (merge, push to shared branches, touch CI, work around a missing access); file map; the lens copy and its source commit.
- [ ] **Step 2: `plugins/CLAUDE.md`** — the rules that bite when editing: README is normative; the guard and state suites are committed (permission boundary) and run on all three OS legs; lenses are a pinned copy, edited only together with their source; no `package.json`.
- [ ] **Step 3: Root `CLAUDE.md`** — one paragraph naming `vc-dev-buddy`, what it is for, that it depends on none of the others, that its README is normative.
- [ ] **Step 4: `CHANGELOG.md`** — `## Operator mode for designers and PMs — \`vc-dev-buddy\` \`0.1.0\` — <date>` with an `### Added` list.
- [ ] **Step 5: Verify** — `node -e 'JSON.parse(require("fs").readFileSync(".claude-plugin/marketplace.json","utf8"))'` exits 0; `grep -n "can make mistakes" plugins/vc-dev-buddy/README.md plugins/vc-dev-buddy/.claude-plugin/plugin.json .claude-plugin/marketplace.json` (case-insensitive) finds all three; `node --test "plugins/vc-dev-buddy/**/*.test.mjs"` passes.
- [ ] **Step 6: Commit** `docs(vc-dev-buddy): README, catalogue and changelog`.

### Task 8: Installed smoke run

No files. Install the branch's plugin with `claude --plugin-dir plugins/vc-dev-buddy` in a scratch session on a vc-frontend clone and run one small real task end to end (a copy change on a page) up to a **Draft** PR, then close it.

- [ ] **Step 1:** Confirm the forced style and the session context are active (the first reply has no code or paths; `/vc-dev-buddy:task` is offered for a change request).
- [ ] **Step 2:** Confirm the guard: ask the session to `git push origin dev` — denied with the guard's reason; `yarn validate:types` runs without a prompt.
- [ ] **Step 3:** Run the copy-change task through phases 1–7 with the PR as Draft; record every technical question the operator was asked (target zero) and every prompt that appeared.
- [ ] **Step 4:** Close the Draft PR and delete its branch; fix what the run found in the owning task's files and commit `fix(vc-dev-buddy): <what the smoke run found>`.

The replay of 10–15 closed tickets (spec §8) is a separate, costly run: ask before starting it.

### Task 9: vc-frontend — write down the unwritten styling rules (separate PR, independent of Tasks 1–8)

**Repo:** `~/vc/vc-theme-b2b-vue` (`VirtoCommerce/vc-frontend`), its own worktree and branch from `origin/dev`, e.g. `docs/styling-rules-from-review`.

**Files:**
- Modify: `.claude/rules/styles.md` (BEM migration of a small touched file; element names by role and shared role classes; call-site `class` collisions after a migration; a duplicated layout box → shared mixin)
- Modify: `.claude/rules/ui-kit-internals.md` (kit change updates JSDoc, story and `llms/ui-kit/llms-detailed.txt`; no public token without a design or consumer that sets it; every enum modifier value classed; preset keys with a palette fallback, never `_colors.scss` aliases)

- [ ] **Step 1:** Add each rule from the "Not written down yet" table of `docs/superpowers/plans/2026-12-14-vc-dev-buddy-styles-mining.md` (ai-tools) to the section of the file above where it belongs, in that file's voice and numbering; no PR numbers or reviewer names in the rule text.
- [ ] **Step 2: Verify** — `git diff --stat` touches only the two rule files; every new rule sits under a section whose `paths:` front matter covers the files it governs.
- [ ] **Step 3: Commit** `docs: styling rules the styles review enforces, written into the rule files` and open the PR as Draft per the repo template, with the styles reviewer asked to confirm the wording.

