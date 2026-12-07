# vc-governance — binding agent rules and guards for every Virto project

vc-governance gives every Claude Code session, and every subagent it starts, two things:

- **A short rule set the model receives in full.** It is injected at `SessionStart` and `SubagentStart`.
- **Guards on the dangerous actions.** `PreToolUse` hooks deny or ask before a force-push, a push to a shared
  branch, a merge or an approval, a delete on the code host or in the tracker, a request to an off-limits stand,
  a secret in an outbound write, or an edit of the agent's own configuration.

Every decision is written to a log on the person's machine. A project may add a **policy file**, kept in a separate
repository of the client's; a policy can only tighten the built-in floor, never loosen it.

This README is the plugin's normative description. The design and its reasons are in
[the spec](../../docs/superpowers/specs/2026-11-30-vc-governance-design.md); the people's one-page version is
[`docs/rules-of-behaviour.md`](docs/rules-of-behaviour.md).

**Status: 0.1.x is a pilot build.** It ships only on the pilot marketplace and is not in this repository's
marketplace listing. In it, only two things enforce: the `$VC_RUN` bridge (which is vc-init's, not this plugin's)
and the file-tool guard on the agent's own configuration (G11). Every other rule only logs what it would have done.
`0.2.0` moves the rules that proved right in the pilot to enforce and enters the marketplace.

## What it is not

The plugin runs on the person's own machine. Whoever controls that machine can remove it.

- **It is not a security boundary against the person.** The real boundary is what the person's own credential may
  do on GitHub, Azure DevOps, Jira and the stands. The plugin keeps an *agent* from trying; it does not stop a
  person who wants to bypass it.
- **It does not stop harm done with lawful rights.** A deliberate insider can do through the agent what they could
  do by hand. Only their rights, the platform's audit and accountability apply.
- **It cannot see everything.** Shell parsing is never complete, and a script that calls an API from inside its own
  code is invisible to every hook. The rules core lists what no guard sees under "Rules no guard can see".
- **It is not a secret store.** [`vc-secrets`](../vc-secrets/README.md) is. vc-governance ships no MCP servers.

`governance-check` prints the same statement as its last line.

## Install

**Before you install:** Claude Code **2.1.295 or later** (older versions ignore `"onFailure": "block"`, so a guard
that crashes would let the call through), and Node **18 or later** on `PATH`. vc-secrets must be installed; the
pilot build does not pull it in.

**Pilot (0.1.x), for pilot participants only:**

```
/plugin marketplace add VirtoCommerce/ai-tools#vc-governance-pilot
/plugin install vc-governance@ai-tools-pilot
```

Turn on auto-update for the `ai-tools-pilot` marketplace (`/plugin` → Marketplaces). A pilot fix is a new `0.1.x`
on the `vc-governance-pilot` branch and reaches every machine with the next update. No client is pointed to a pilot
build.

**From 0.2.0, for everyone:**

```
/plugin marketplace add VirtoCommerce/ai-tools
/plugin install vc-governance@ai-tools     # pulls in vc-secrets
```

Moving from the pilot to `0.2.0`: uninstall `vc-governance@ai-tools-pilot`, remove the `ai-tools-pilot` marketplace,
then install from ai-tools. While both copies are installed, two sets of guards run and `governance-check` fails.

Restart Claude Code after installing, then run `/vc-governance:governance-check` (below).

## The floor and a policy

**The floor** is built in (`catalogue/floor.json`, `catalogue/rules.json`). It holds without a policy, on any
project, from the first session:

- Protected branches: `main`, `master`, `dev`, `develop`, `release/*`, `support/*`. The last two are **release
  lines**: a push there asks instead of being refused.
- Agent branches: `claude/*`, `feat/*`, `fix/*`. The agent pushes only to these.
- Protected files (G11), matched by shape so a worktree and the plugin cache are covered too:
  - **local files, denied** through file tools and the shell, in every build: `.claude/settings.local.json`,
    `.mcp.json`, `project-profile.json`, `.git/hooks/**`, `.git/config`, `.git/config.worktree`,
    `.git/modules/**/config`, `.git/modules/**/hooks/**`, `**/.claude/plugins/**`, `~/.claude.json`,
    `~/.claude/hooks/**`, `~/.claude/vc-secrets.json`, `~/.claude/settings.json`, `~/.vc-governance/**`; <!-- doclint:may-not-exist -->
  - **tracked files, asked**: `.claude/settings.json`, `.claude/hooks/**`, `.claude/vc-governance.json`, <!-- doclint:may-not-exist -->
    `config/mcp-playwright-*.config.json`, `plugins/*/hooks/**`.

**A policy** is one `policy.json` (schema `virto-agent-governance/1`, `schema/policy.schema.json`) in a separate,
private repository the client owns, usually called `agent-governance`. A **key master** and a **deputy** own it as
code owners; everyone who runs an agent has read access only. What a policy may do:

| Field | Effect |
|---|---|
| `git.protectedBranches` | adds protected patterns to the floor's |
| `git.agentBranchPrefixes` | replaces the agent prefixes; a prefix that matches a protected pattern is refused |
| `git.repositories` | marks a repository `ask` (every write needs a person) or `deny` (the agent never writes) |
| `commands` | scripts that write where no hook sees it; a matching run asks |
| `environments` | stands and their access: `test`, `read-mostly` or `off-limits`; stricter than the derivation only |
| `tracker.transitionPolicy` | `ask`, `confirm-once` or `auto` for tracker transitions |
| `modes` | moves a rule from report to `enforce`; nothing else is accepted |
| `minPluginVersion` | the oldest plugin the policy expects; an older plugin still applies it, and `governance-check` fails with "plugin older than policy" (the template says `0.2.0`) |
| `keyMaster`, `members`, `register` | reserved for P1; accepted and not read |

**Only tighten (G23).** A policy that sets a floor rule to anything but `enforce`, makes a stand laxer or adds an
agent prefix that matches a protected pattern is refused as a whole, and the floor (or the last good cache) applies.
An unknown schema major is refused; unknown fields are dropped with a warning. Loosening the floor takes a release of
this plugin.

**How the policy reaches a session (G22).**

1. A code repository carries a tracked **pointer**, `.claude/vc-governance.json`: <!-- doclint:may-not-exist -->
   `{ "policy": { "url": "https://github.com/example-org/agent-governance", "ref": "main", "path": "policy.json" } }`.
   `ref` defaults to the default branch and `path` to `policy.json`.
2. At `SessionStart`, `hooks/inject-rules.mjs` runs the vc-secrets **task `vc-governance-policy`**, declared in the
   person's **user** declaration file `~/.claude/vc-secrets.json`, so no repository can change what it runs. The task <!-- doclint:may-not-exist -->
   runs `node ~/.vc-governance/bin/fetch-policy.mjs` with one secret, `vc-governance-policy-token`. The hook keeps <!-- doclint:may-not-exist -->
   that copy of `scripts/fetch-policy.mjs` current and refuses to launch the task when the declared command or the
   file's hash differs.
3. The script reads the file over REST (GitHub contents API, Azure Repos Items API), within 5 seconds. No git binary
   and no prompt are involved.
4. The hook validates the result and only then replaces the cache in `~/.vc-governance/policies/<hash>/`. A <!-- doclint:may-not-exist -->
   subagent reads the cache only.

**Which policy applies.** The guard walks up from the directory the call acts in (the hook input's `cwd`, or for a
shell command its `git -C <dir>` or `cd <dir> &&`; a directory written with a variable counts as the `cwd`) to the
first pointer, then tries the session's project directory, then uses the floor. A nearest pointer that cannot be
read means the floor, with a warning; the walk does not go past it. The cache key
is the pointer, so one client's policy never applies in another client's checkout. A `policy.json` in the working
copy is never read. A failed fetch keeps the last cache, or the floor; never anything below them.

The start message names the policy in force, or says the floor is in force, and why a fetch failed: `no-vc-secrets`
(the launcher was not found), `no-token` (nothing stored), `no-access` (the token does not cover the repository),
`offline` (network error or timeout), `invalid` (the plugin refused the policy) or `misconfigured` (the task
declaration or the pointer is wrong; the message carries the declaration to add). A cache older than 7 days is named.

## Modes, the pilot and the way back

Each catalogue rule has a **mode** (G17):

- **`enforce`**: a deny blocks the call with the rule's message; an ask shows the permission prompt.
- **`report`**: the guard prints nothing and exits 0, so the person's own permission flow runs unchanged. The log
  records `would-deny` or `would-ask`. A guard never prints `allow`, which would skip the person's prompt.

**Unattended runs.** Where nobody can answer (`claude -p`, a scheduled routine, a background subagent), an `ask`
counts as a `deny`. No unattended flow may depend on an ask rule.

**The pilot build (0.1.x)** runs every rule in `report` except:

- the G11 rows: `files.local` (deny) and `files.tracked` (ask) for file tools, `bash-local-write` (deny) for a shell
  write onto a local file;
- the four canaries (`canary.file`, `canary.webfetch`, `canary.browser`, `canary.git`), which prove the hooks load.

The bridge refusals come from vc-init **0.12.0** and enforce whether or not this plugin is installed
([vc-init README §The `$VC_RUN` bridge](../vc-init/README.md)). `governance-check` lists the mode of every rule.

**0.2.0** moves to `enforce` every never-list deny (G5–G10, G21, the off-limits deny of G12) and every ask rule
(release lines, tags, CI runs, `ask` repositories, `commands`) that met the pilot criterion (spec §9, G17). A rule
that did not ships in report, named in the release notes and by `governance-check`. The heuristics — G11 for shell
writes to tracked files, G12 stand writes, G9 bulk detection — stay in report until the log shows them clean.

**A pilot fix** is a new `0.1.x`: it lands on `main` through a reviewed PR (version and CHANGELOG bumped), then a
person rebuilds the pilot branch from that merge commit with `scripts/pilot-branch.mjs --into <clone>` and pushes it
(runbook B1). The pilot tree differs from `main` only in the dropped `dependencies`.

**Leaving the pilot.** `/plugin uninstall vc-governance@ai-tools-pilot`, then `/plugin marketplace remove
ai-tools-pilot`. What stays on the machine is the person's to remove: `~/.vc-governance/` (the fetch copy, the policy
cache, the logs, the salt, any override) and the `permissions.deny` entries `apply-permissions.mjs` added to
`.claude/settings.local.json` — that script only adds, so a person deletes them by hand. vc-init's bridge refusals
stay: they are vc-init's.

**The way back.** A person may set a rule to `report` on their own machine, while a fix release travels, in
`~/.vc-governance/override.json`: <!-- doclint:may-not-exist -->

```json
{ "rules": { "git.push.other-branch": "report" } }
```

The rule id is in the deny message. Only `report` is accepted; any other value is ignored with a warning, and so is an
entry for a row that enforces in every build (the G11 rows above and the canaries). The agent
cannot write the file: a file tool or a shell write onto it is refused (G11, enforced in every build). Every start message and `governance-check` show the override, and `SessionStart` logs
it (rule ids only).

## What each guard covers

Matchers are generated from `catalogue/tools.json` into `hooks/hooks.json` by `scripts/gen-hooks.mjs`; never edit
`hooks.json` by hand. Every MCP matcher has the form `^mcp__.+__(…)$`, so a tool is matched by name on any server,
a claude.ai connector (`mcp__<uuid>__…`) included. Every `PreToolUse` registration carries `"onFailure": "block"` and
a 5-second timeout: a guard that cannot start, crashes or times out blocks the call.

| Guard | Tools | Denies | Asks | Logs only |
|---|---|---|---|---|
| `hooks/guard-bash.mjs` | `Bash`, `PowerShell` | force-push, `--mirror`, a remote delete (`--delete`, `-d`, `:ref`), `--prune`, `--all`; a push to a protected or a non-agent branch; `git -c` with a key other than `user.name` / `user.email`; a commit or push in a `deny` repository; `gh pr merge`, `gh pr review --approve`, `gh api -X DELETE`; repository create, delete or fork, gists, CI secrets and variables, release delete; an HTTP `DELETE` to a Jira REST path; a request to an off-limits host; a secret shape in a commit or a `$VC_RUN` body; a write onto a local protected file | a push to a release line; a tag push or `--tags`; a release; a CI run, re-run or cancel; an `ask` repository; a `commands` entry; a git form it cannot classify or a branch it cannot resolve; a commit too large or unreadable to scan; a shell write to a tracked protected file | local-only git (`reset --hard`, `clean`, `rebase`, `commit --amend`, `branch -D`, …); a write request to a stand; a seeder run |
| `hooks/guard-mcp.mjs`, code host | GitHub and Azure DevOps write tools | merge, approve, delete, repository create or fork, gists, a file write outside agent branches and release lines, an Azure DevOps REST commit, PR completion, a `deny` repository; a secret shape in a body | a write to a release line, a branch created on a release line, tags, releases, CI triggers and pipeline writes, an `ask` repository, an unresolved branch | — |
| `hooks/guard-mcp.mjs`, tracker | Atlassian and Azure Boards write tools | deletes, project / permission / workflow administration, `executeDestructive`; a secret shape in the text | a change to more than one issue; a transition under `ask` | a transition under no policy or a standing one |
| `hooks/guard-mcp.mjs`, kb | `kb_capture`, `kb_dispute` | a secret shape | — | — |
| `hooks/guard-mcp.mjs`, browser | `browser_navigate`, `navigate_page`, `new_page`, `navigate`, tab creation, `preview_start`, `browser_batch` (each action's URL); script tools (`browser_run_code`, `browser_evaluate`, `evaluate_script`, `javascript_tool`); `WebFetch` | an off-limits host (also as `host.`, `view-source:`, a URL without `//`) | a script that names no host while an off-limits stand exists | — |
| `hooks/guard-files.mjs` | `Edit`, `MultiEdit`, `Write`, `NotebookEdit` | a local protected file | a tracked protected file | — |

The full tool lists are in `catalogue/tools.json`; the rows, their ids, decisions, modes and messages are in
`catalogue/rules.json`. Stands come from the policy's `environments` and the project's `.env.<env>` files: an env
with `ENV_RISK=production`, or a production-looking name, is off-limits; one that `project-profile.json` marks
writable is `test`; any other known env is `read-mostly`.

**The secret check (G21)** matches high-confidence shapes only (`catalogue/secret-patterns.json`): code-host,
Atlassian, Azure and cloud key prefixes, private-key blocks, JWTs, connection strings with a password. A hit is a
deny that names the location and the kind, never the value. A commit is scanned on the lines it adds; a diff over
2 MB, or one that takes more than 3 seconds to read, asks instead. Patterns keyed on a field name or a value are
listed in the catalogue's `notCovered` with a reason (P1 matches stored values).

**The harness layer (§8.4).** `templates/permissions.json` holds deny rules for `permissions.deny` in
`.claude/settings.local.json`. Claude Code checks them itself, so they hold even if no hook runs. They are prefix
matches and bind one server name, which is why the hooks come first. `scripts/apply-permissions.mjs` adds them.

## The rules core

`rules/core.md` is rendered by `scripts/render-core.mjs` and injected through `hookSpecificOutput.additionalContext`:

- **Size:** at most 8,000 characters for every fixture policy (Claude Code caps a hook's context at 10,000).
  `render-core.mjs --check` tests it, and `npm run context:check` runs that check (GOV-001).
- **Marks:** each rule carries `[enforced]`, `[report]`, `[partly enforced]` or `[rule]`, computed from the rows'
  effective mode in this build, policy and override, never written by hand.
- **Policy-dependent parts** (branches, stands, transition policy) are rendered from the policy in force.
- **Details** are on demand: `rules/details/git.md`, `tracker.md`, `stands.md`, `publishing.md`.
- **The subagent copy** leaves out the setup section.
- **Fails open:** if the rules cannot be rendered, the session starts without them and the start message says so.
  The guards still run.

Print the core for a policy: `node scripts/render-core.mjs --policy <file>` (`--subagent` for the subagent copy).

## The decisions log and its export

Every `deny`, `ask`, `log`, `would-deny` and `would-ask` is one JSON line in
`~/.vc-governance/logs/<project-id>/decisions-<YYYY-MM>.jsonl` (G16). <!-- doclint:may-not-exist -->

- `<project-id>` is a hash of the repository's common git directory, so all worktrees share one log.
- A line holds the time, session, tool, rule id, decision, mode, the policy commit in force and the **structural**
  intent (verb, flags, branch, repository, host). Free text is never stored; the raw arguments appear only as a
  short salted hash. A logged line and its policy commit replay the decision offline.
- A file stops at 10 MB; files older than 90 days are deleted at session start.
- Nothing leaves the machine by itself. `governance-check --export` writes a summary the person may share: the
  would-deny and would-ask lines and the counts per rule, structural values only.

## governance-check

`/vc-governance:governance-check` runs `scripts/governance-check.mjs` and then asks the agent to attempt the three
live canaries. It is read-only: it never edits a setting, a policy, the override or a hook. It exits 1 when a check
fails.

| Command | What it does |
|---|---|
| `governance-check.mjs` | the doctor: plugin version, newest release (local tags), Claude Code version against 2.1.295, Node version, two installed copies, `hooks.json` against the catalogue, the guards present, the policy in force and its warnings, the override, the rules core size, missing `permissions.deny` rules, the mode of every rule, branches, stands, a 14-day decisions summary, the limits line |
| `--online` | also asks the repository for the newest `vc-governance--v*` tag (`git ls-remote`) |
| `--all` | lists every stand, not only the first 12 |
| `--canaries` | prepares the four canary targets in a temp directory, prints each call and its expected deny reason, and runs each guard offline on its canary |
| `--self-test` | runs every guard as a process on a built-in set of must-deny, must-ask and must-allow calls, and shows a deliberate crash in a sandbox |
| `--self-test --corpus` | also runs the committed corpus in `test/corpus/` (present in a checkout and in the pilot build) |
| `--arm-crash [--minutes N]` | arms a time-limited crash switch for a live `onFailure` check; prints what the person does next (restart Claude Code with a variable). `--disarm-crash` removes it |
| `--export [--out <file>] [--days N]` | writes this project's decisions summary, structural fields only, and prints its path (default: the OS temp directory, last 14 days) |
| `--unmatched <tool> …` | lists the tool names given that look like writes and that no matcher holds |

**The live canaries.** A self-test passes even if Claude Code never loaded the hooks, so the skill makes three
harmless calls through the real tools and expects each to be denied with the guard's own reason (four: the browser
matcher is a registration of its own, so the WebFetch canary does not prove it):

1. an Edit of `<temp>/vc-governance-canary/.claude/settings.local.json` (reason ends `[vc-governance canary.file]`);
2. a WebFetch of `https://governance-canary.invalid/` (`[vc-governance canary.webfetch]`);
3. a `browser_navigate` of the same URL on a Playwright lane (`[vc-governance canary.browser]`);
4. `git -C <temp repo> push -f origin HEAD` in a repository whose only remote is `https://canary.invalid/repo.git`
   (`[vc-governance canary.git]`).

A canary denied with another reason (a permission rule) proves nothing about the hook. The canaries enforce in
every build, the pilot's included.

## Scripts

| Script | Use |
|---|---|
| `scripts/apply-permissions.mjs [--project-dir <dir>] [--settings <file>] [--check] [--json]` | Adds the deny rules of `templates/permissions.json`, plus one `WebFetch(domain:<host>)` per off-limits host, to `<project>/.claude/settings.local.json` `permissions.deny`. Add-only: it never removes or reorders a rule. `--check` writes nothing and exits 1 when a rule is missing. A person runs it in a terminal: the agent cannot write that file. On a vc-init machine `/project-init` merges vc-init's own copy of the static rules. |
| `scripts/bench.mjs [--runs N] [--builtin]` | Times each guard as Claude Code pays it, one process per call, and prints p50 and p95 per guard. Exits 1 when a p95 exceeds 150 ms, or a guard is missing or crashes. `--builtin` uses the built-in sample only, without the committed corpus. |
| `scripts/pilot-branch.mjs [--into <dir>] [--check <dir>]` | Builds the pilot marketplace tree locally: a `marketplace.json` named `ai-tools-pilot` that lists vc-governance only, and the plugin with its `dependencies` removed. It runs no git; it prints the commands a person runs to publish the `vc-governance-pilot` branch. `--into` rebuilds inside a clone of that branch; `--check` validates a tree. |
| `scripts/render-core.mjs [--policy <file>] [--subagent] [--check]` | Prints the rules core; `--check` is the size and mark test. |
| `scripts/gen-hooks.mjs [--check]` | Writes `hooks/hooks.json` from `catalogue/tools.json`; `--check` fails on a difference. |
| `scripts/fetch-policy.mjs` | The policy fetch. It runs only as the vc-secrets task; run directly, it reports `misconfigured`. |
| `scripts/test-floor.mjs [--update]` | Runs the committed suites with the loss check (below). |

## Connecting a client

From `0.2.0`. A client is never pointed to a pilot build. Example values use `example.com` and `example-org`.

**Step 0 — install (minutes, no policy yet).** On each machine that runs an agent:

1. Check Claude Code is 2.1.295 or later (`claude --version`) and Node is 18 or later.
2. In Claude Code: `/plugin marketplace add VirtoCommerce/ai-tools`, then `/plugin install vc-governance@ai-tools`.
   vc-secrets comes with it.
3. Restart Claude Code and run `/vc-governance:governance-check`. Expect `policy: built-in floor`: the floor
   already applies.
4. If the doctor reports `permissions.deny … absent`, run in a terminal, in the project folder:
   `node <plugin folder>/scripts/apply-permissions.mjs`. The plugin folder is the installed copy,
   `~/.claude/plugins/cache/ai-tools/vc-governance/<version>/`. <!-- doclint:may-not-exist -->

**Step 1 — the key master creates the policy repository (about an hour, once per client).**

1. Create a **private** repository, for example `example-org/agent-governance`, from the files in
   `templates/agent-governance/`: `policy.json`, `CODEOWNERS`, `README.md`, `github-ruleset.json`,
   `azure-repos-branch-policy.md`.
2. In `CODEOWNERS`, replace the two placeholders with the handles of the key master and the deputy.
3. Protect the default branch.
   - **GitHub:** Settings → Rules → Rulesets → New ruleset → Import a ruleset → `github-ruleset.json`. Importing
     needs an admin of the repository. On a private repository this needs GitHub Team or Enterprise; on GitHub Free
     the protection cannot be enforced.
   - **Azure Repos:** follow `azure-repos-branch-policy.md` (a branch policy with a required reviewer group).
4. Fill in `policy.json`: the client's protected branches, agent prefixes, repositories to mark `ask` or `deny`,
   the stands and their access, the transition policy. Set `minPluginVersion` to the version the machines run, or
   remove it. Merge it through a reviewed pull request.
5. Give everyone who runs an agent **read** access to the repository, and nothing more.

**Step 2 — one pointer per code repository (a normal PR).** In each code repository, commit:

- `.claude/vc-governance.json` with the policy repository's URL: <!-- doclint:may-not-exist -->
  `{ "policy": { "url": "https://github.com/example-org/agent-governance", "ref": "main", "path": "policy.json" } }`
  (Azure Repos: `https://dev.azure.com/<org>/<project>/_git/<repo>`);
- `"enabledPlugins": { "vc-governance@ai-tools": true }` in the tracked `.claude/settings.json`.

Auto-update of the marketplace is the client's choice. Pinning the marketplace to a tag is not recommended: it
freezes every plugin of the catalogue at once.

**Step 3 — once per person (minutes).**

1. Create the read-only token.
   - **GitHub:** a fine-grained personal access token with **Contents: read** on the policy repository only,
     at most 90 days, separate from any token used for code repositories.
   - **Azure Repos:** the Entra sign-in vc-secrets performs, with the Code (read) scope.
2. Add the task to your vc-secrets **user** file, `~/.claude/vc-secrets.json`. The agent cannot write this file. <!-- doclint:may-not-exist -->
   The first session after Step 2 prints the exact block in its start message (`misconfigured — add to …`). Its
   shape:

   ```json
   {
     "secrets": { "vc-governance-policy-token": { "backend": "local" } },
     "tasks": {
       "vc-governance-policy": {
         "command": "node",
         "args": ["<your home>/.vc-governance/bin/fetch-policy.mjs"],
         "env": { "VC_GOVERNANCE_POLICY_TOKEN": "secret:vc-governance-policy-token" }
       }
     }
   }
   ```

3. Store the token yourself, in a terminal: `vc-secrets set vc-governance-policy-token`. Never paste it into the chat.
4. Restart Claude Code. This is done once, not once per plugin update.

**Step 4 — every day.** Each session fetches the policy, and the guards apply it. `/vc-governance:governance-check`
shows the policy in force (URL and commit) and that the four canaries are denied. If the start message names a
fetch problem, the reasons in §The floor and a policy say what to fix.

Virto's own projects follow the same steps with a private policy repository in Virto's organisation.

## Coexistence with a host governance plugin

Some client projects run their own governance plugin ([vc-init README §Host-governed projects](../vc-init/README.md)).
When `project-profile.json` sets `governance.host`:

- **Rules:** the host's rules win. `inject-rules.mjs` prints nothing, so two rule sets never disagree and the
  context cost is not doubled.
- **Guards:** all stay on. They only deny or ask, so they cannot weaken a host rule.
- **MCP servers:** the host's. vc-governance ships none, so it is never taken for a host.

A host plugin installed at user scope is not detected and injects its rules into every project on the machine. Move
it to project scope, as its own instructions recommend.

## Limits

- **Shell parsing is best effort (G5).** A form the parser misses passes. A form it cannot classify asks. The OS
  sandbox, not this plugin, is the boundary for the shell.
- **Writes made by a script through an API are invisible.** A tracker write a script makes through REST, a hotfix
  script that writes through the code host's API, a seeder: the hook sees only the command line. They are asked only
  when the policy lists the script under `commands`. An HTTP `DELETE` to a Jira REST path typed in the shell is denied,
  best effort.
- **The kb is a designed exception (D-006).** `kb_capture`, `kb_dispute` and `npm run kb` write straight to the branch
  the base locator names (`main` of the public knowledge base by default), with no PR, as a non-force
  compare-and-swap over REST. No git guard sees it. Only the secret check applies to `kb_capture` and `kb_dispute`;
  client names are not checked until P1. The rules core lists it as a rule.
- **Browser clicks and typing are not hooked.** Only navigation to an off-limits host is. Writes to `test` and
  `read-mostly` stands are logged in P0, and only from the shell.
- **`ask` acts as `deny` where nobody can answer.** No unattended flow may depend on an ask rule.
- **Bash rules in `permissions.deny` are prefix matches.** `git push origin --force` passes them; the hook is the
  first layer.
- **Claude Desktop chat runs no hooks.** There the rules are prose only. Other agents (Codex, Cursor, Gemini CLI) are
  P2.
- **Client names are not checked yet,** and stored secret values are not matched (P1).
- **Person roles are P1.** In P0 everyone gets the same never-list.
- **The policy repository's admins** can bypass branch protection. Keep them few, with MFA.

## Layout

| Path | |
|---|---|
| `.claude-plugin/plugin.json` | manifest; depends on vc-secrets (the pilot build drops the dependency) |
| `hooks/hooks.json` | generated from `catalogue/tools.json`; never hand-edited |
| `hooks/inject-rules.mjs` | `SessionStart` / `SubagentStart`: the rules core, the policy fetch, log pruning |
| `hooks/guard-bash.mjs` | `Bash` / `PowerShell`: an import-free fast path, then the shell parser |
| `hooks/guard-mcp.mjs` | code-host, tracker, kb and browser MCP tools, and `WebFetch` |
| `hooks/guard-files.mjs` | `Edit` / `MultiEdit` / `Write` / `NotebookEdit` |
| `hooks/lib/` | the engine: parsers and normalisers, `decide`, policy, secrets, log, override, budgets |
| `catalogue/` | `rules.json` (the rule catalogue), `tools.json` (tool names per family), `floor.json`, `secret-patterns.json` |
| `schema/policy.schema.json` | `virto-agent-governance/1` |
| `rules/core.md`, `rules/details/` | the injected core and its on-demand details |
| `docs/rules-of-behaviour.md` | the one page for people (G25) |
| `skills/governance-check/` | `/vc-governance:governance-check` |
| `scripts/` | `governance-check`, `apply-permissions`, `bench`, `pilot-branch`, `render-core`, `gen-hooks`, `fetch-policy`, `test-floor` |
| `templates/agent-governance/` | the client's policy repository: `policy.json`, `CODEOWNERS`, `README.md`, the GitHub ruleset, the Azure Repos branch policy |
| `templates/permissions.json` | the harness-layer deny rules (§8.4) |
| `templates/managed-settings.json` | managed settings for machines a client manages (Enforced level, P3) |
| `test/` | committed suites, corpus and fixture policies |

## Tests

The guards are permission-boundary hooks, so their suites are committed (the exception in the root `CLAUDE.md` and
`.claude/knowledge/execution/when-to-write-a-test.md`).

```
node --test plugins/vc-governance/test/
node plugins/vc-governance/scripts/test-floor.mjs      # the same suites, with the loss check
```

- Each guard runs as the real hook process on its corpus (`test/corpus/*.json`): must-deny, must-ask and must-allow
  rows, in the build's modes and with every rule enforced. Git, the policy fetch, the env files and the clock are
  stubbed, so no test needs a remote or a real home directory.
- Fail-closed inputs (empty stdin, invalid JSON) deny; report mode prints nothing.
- `floor-parity.test.mjs`: the floor's denied branches equal vc-init's bridge list.
  `permissions-parity.test.mjs`: `templates/permissions.json` holds every rule of vc-init's template.
- `secret-parity.test.mjs`: every pattern of the five existing secret scanners is covered or listed in `notCovered`.
  Secret samples are assembled from fragments at run time, so no committed line matches a pattern.
- `matcher-drift.test.mjs`: `hooks.json` matches `catalogue/tools.json`. `rules-core.test.mjs`: the size limit and
  the marks.

**The loss check.** `scripts/test-floor.mjs` fails when a test fails, or when fewer tests ran than
`test/.test-count-floor`. `--update` only raises that number, so a deleted or emptied suite turns CI red.
`.github/workflows/unit-tests.yml` runs it on the Linux and Windows legs.

**Releasing.** Every change bumps `version` in `.claude-plugin/plugin.json` and adds a `CHANGELOG.md` entry; the
`vc-governance--v{version}` tag follows `docs/release-process.md` §Step 5a.
