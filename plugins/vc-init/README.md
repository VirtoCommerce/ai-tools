# vc-init — onboarding for the Virto Commerce QA plugins

`/project-init` stands the Virto Commerce plugins up on a deployment: it asks only the
environment name, the bug tracker (Jira / Azure Boards), the code host (GitHub / Azure Repos) and an
auth preference per axis, derives everything else from a live scan, and writes the **deployment
profile** (`project-profile.json`) every other command reads.

Two rules shape it (VCST-6402):

- **vc-init is the only writer of the profile.** Every plugin that reads it STOPs with
  "run /project-init" when it is missing; there are no silent native-platform defaults. A plugin that
  must persist something writes through `skills/project-init/profile-set.mjs` (`/qa-bug`'s first-run field
  answers, `/perf-init`'s `perf` block).
- **A short profile for a plugin that needs only a code host.** `skills/project-init/profile-minimal.mjs
  --for <plugin> --repo-url <url>` (first user: vc-loadtest's `/loadtest-init`): with no profile yet, vc-init
  writes one with the code host read from the URL (GitHub or Azure Repos), its token axis and
  `onboarding: { complete: false, by: "<plugin>" }`; an existing profile is left as it is. vc-fix, vc-test and
  vc-perf stop on a short profile ("run /project-init to complete it"); the full `/project-init` keeps that
  plugin's block and sets `onboarding.complete: true`.
- **No token in any file.** GitHub, Azure DevOps and Jira tokens are stored in
  [`vc-secrets`](../vc-secrets/README.md) by the operator, in a terminal, at a hidden prompt — never typed
  into the chat, never written to `.env.local`, `.mcp.json` or a settings `env`. A process receives a token
  only through the **`$VC_RUN` bridge**.

## Install

```
/plugin marketplace add VirtoCommerce/ai-tools
/plugin install vc-init@ai-tools     # pulls in vc-secrets
```

vc-init installs on its own and needs no other Virto plugin. A plugin that reads the profile installs
beside it, before or after, and pulls vc-init in when it is missing.

Nothing to set up by hand before it: `/project-init` installs the vc-secrets shim itself (§0d) and writes
`VC_SECRETS` into the project's `.claude/settings.local.json` next to `VC_RUN` — no edit to
`~/.claude/settings.json`, and the settings stay in the project folder. Restart Claude Code when it finishes.

## `/project-init`

```
/project-init            # the full interview + pipeline
/project-init --add-env  # another environment (URLs + per-env passwords) for an onboarded project
/project-init --add-user # another storefront user or admin (login + where its password goes) for an env
/project-init --check    # reconcile the profile, move any plaintext token into vc-secrets, verify
```

What it writes into the project (all gitignored):

| File | Holds |
|---|---|
| `project-profile.json` | the deployment profile (`schemaVersion` 3): tracker, code host, repos, `auth.{github,ado,jira}`, `governance` |
| `.env.<env>` | per-env URLs and identifiers (no secret) |
| `.env.test-env` | `TEST_ENV=<env>`, the project's default env (below) |
| `.env.local` | what is the same for every env — the tracker / code-host connection (`JIRA_BASE_URL`, `JIRA_PROJECT_KEY`, `JIRA_EMAIL` / `ADO_ORG`, `ADO_PROJECT`, `CLIENT_REPO_ORG`) |
| `test-accounts.local.json` | the test-account store: per env, every test account's login beside its password (`ADMIN`, `USER`, each `--add-user` user) — passwords of a role kept in vc-secrets excepted (below) |
| `.claude/vc-secrets.local.json` | the vc-secrets declarations: one `local` secret per PAT axis (`github-pat`, `ado-pat`, `jira-token`), the bridge's `vc-init-*` tasks (with vc-loadtest also `vc-init-loadtest*` and the stand's two password secrets), the GitHub MCP server, the project's own launchables from `config/vc-secrets-uses/*.json` (`skills/project-init/lib/secret-uses.mjs` — e.g. ai-tools' kb, bound to `github-pat`); with the passwords in vc-secrets also, per env, its password secrets, `vc-init-onboard.<env>`, `vc-init-runner.<env>` and the `playwright-<lane>.<env>` servers <!-- doclint:may-not-exist --> |
| `.mcp.json` + `.claude/settings.local.json` | MCP servers; the settings `env` holds `VC_RUN` and `VC_SECRETS` (paths) and no token |

**`.env.test-env`** decides which env a command uses when it is given none. Every plugin's resolver looks at
`TEST_ENV` first, then this file, then the built-in `vcst`. Without it, a client project that has only
`.env.qa` stops on `unknown env "vcst"`. `/project-init` writes it once the project's envs exist (an env is
an `.env.<x>` holding `BACK_URL`): with one env, by itself; with several, it asks one question — which env
commands use by default — and offers first a non-production one (qa / test / dev / staging before uat; on a
host-governed project, one the host keeps test-user slots for). A lone production-looking env is asked too, and
the operator may decline a default: the file then holds only a comment, so it is not asked again. Nothing is
left to set up by hand. The file
is written only when it does not exist and git ignores it (onboarding adds it to `.gitignore`); an existing
file is never overwritten, `--add-env` does not change it, and a broken one is reported. A project onboarded
before 0.5.4 gets it from `/project-init --check`. To switch the default, edit the file (one line
`TEST_ENV=<env>`, saved as UTF-8 — Windows PowerShell 5.1's `>` writes UTF-16, which no resolver reads), or
pass the env to a single command. With vc-secrets passwords, restart Claude Code after a switch: our
Playwright lanes pick their env's passwords from this file when their MCP servers start. On a host-governed
project the browser servers and passwords are the host's and do not read this file.

One more file is meant to be **committed**: `.claude/rules/vc-browser.md`, the always-loaded rule that every <!-- doclint:may-not-exist -->
browser action goes through a Playwright MCP lane — never the built-in browser pane, Claude in Chrome,
Chrome DevTools or a browser started from a shell, none of which can type a password. It sits in the project,
not in a plugin, so it binds every plugin in it, including ones installed later (`write-agent-rules.mjs`,
source `templates/rules/`).

The token step: `/project-init` prints, per token, what it is, where to create it and the exact command
— `node "<VC_SECRETS>" set github-pat` — plus `node "<VC_SECRETS>" trust` when the declarations are new or
changed. The operator runs them in a terminal and replies "done"; `check-secrets.mjs` then reads
`vc-secrets doctor` and names whatever is still missing.

**Test-user passwords** go one of two ways, chosen at the auth question separately for admins and for
storefront users:

- **The test-account store (default)** — `test-accounts.local.json`, gitignored, one file: per env each
  account's login beside its password (`scripts/lib/test-accounts.mjs`). The env loader puts it over every
  `.env*` file, so a script outside vc-init (vc-fix's module registry, seeders) reads it too. Each Playwright
  lane in `.mcp.json` runs the bridge (`npx -p <pin> node ${VC_RUN} --playwright …`), which reads the store at
  start and hands `@playwright/mcp` the passwords in memory — no `--secrets` file. A project onboarded before
  0.8.0 moves its `.env.<env>` logins and `.env.local` passwords there with `/project-init --check`
  (`creds-to-store.mjs`: plan, then `--apply`, which proves every env resolves as before, backs up and cleans).
- **vc-secrets (optional)** — no password in any file. One secret per password per environment
  (`admin-password-<env>`, `user-password-<env>`), stored with `set` like a token. Each Playwright lane in
  `.mcp.json` is `node ${VC_RUN} playwright <lane>`: the bridge picks the current `TEST_ENV` and runs the
  declared vc-secrets server `playwright-<lane>.<env>`, which starts the pinned `@playwright/mcp` in-process
  (`bridge/playwright-mcp.mjs`) with the passwords as `config.secrets` — a browser agent types the NAME
  (`ADMIN_PASSWORD`), the lane types the value and masks it. The onboarding scripts that log in over the API
  run as `vc-init-onboard.<env>`. vc-test's `.spec` files and check scripts run as `node ${VC_RUN} runner
  playwright <spec…>` / `runner node <script>` — the task `vc-init-runner.<env>`, which holds that env's
  passwords and never a token, only for an env the profile's `test` block lists and only on files inside its
  `scriptRoots` (`bridge/runner.mjs`); `runner plugin <name>` starts one of vc-test's own scripts by name
  (`RUNNER_PLUGIN_SCRIPTS`, from the trusted install — F6's `deployed`). A lane also reads the passwords of the roles kept in the store for its
  env, so a mixed setup needs no generated file. With more than one env, `playwright-<lane>.all-envs` holds every env's
  passwords as `NAME_<ENV>`, so a session may switch env with no restart; the outer side tries it first and then the
  current env's server (`bridge/lane-launch.mjs`), so an env whose passwords are not stored yet breaks only itself. When
  no server starts, the lane answers with one tool, `lane_unavailable`, that names the reason (a secret not set, a
  locked gpg agent, a declaration not trusted). Each lane leaves `.vc-fix/lanes/<lane>-<pid>.json` (names and salted
  fingerprints, never a value) for a project hook to read. A project without vc-test gives the runner its folders with
  `profile-set.mjs --merge 'test=…'` (`RUNNER_SETUP` in `bridge/runner.mjs`; `/project-init` names it at the end).

**The lane HAR keeps no password.** The lane masks a typed password in its responses, but its `recordHar`
captures the sign-in request's body (`POST /api/platform/security/login`, `POST /connect/token`). Either
way the HAR is scrubbed (`bridge/har-scrub.mjs`): password-named body fields and every known password value
become `«redacted»`, the rest of the traffic stays — session tokens and cookies included, so a HAR is still not
a file to share. A bridged lane does it in-process: at start, after each
`browser_close` and at exit. A lane started straight from `.mcp.json` gets the `hooks/scrub-har.mjs` hook
after `browser_close` and at session start, with values from the store, `.env.playwright.*` and `.env.local`.

**A lane does not outlive its session (0.10.0).** `bridge/lane-watchdog.mjs` ends a lane when a process that was above it at start is gone, or when nothing crossed its stdin/stdout for `VC_LANE_IDLE_HOURS` (default 4, `0` = off) — reconnect it in `/mcp`. `node scripts/lanes-reap.mjs` (dry run; `--apply` stops) lists and stops the lane, chrome-devtools-mcp, serena and vc-secrets stacks whose owner is gone and lanes older than 24 h; the ai-tools repo runs it as `npm run lanes:reap`. Symptom, measurements and the rest: that repo's `.claude/knowledge/execution/browser-lanes.md` §Lanes that pile up.

## Host-governed projects

Some client projects run their own governance plugin: it injects binding rules, ships the approved MCP
servers and keeps every secret in its own wrapper. There vc-init, vc-fix and vc-perf are guests, and the
host's rules win. No host is known by name: `/project-init` looks for a plugin bound to the folder (installed
for it, or enabled in its settings) that ships MCP servers and a `SessionStart` hook, the operator confirms it
(`--governance <plugin@marketplace|none>` overrides detection either way), and the profile records:

```json
"governance": { "host": "<plugin>@<marketplace>", "secrets": "host",
                "servers": { "tracker": "…", "codeHost": "…", "github": "…", "telemetry": "…",
                             "testManagement": "…", "browsers": ["…"] },
                "stand": { "writable": false },
                "websiteAuth": "host-secrets|manual-operator", "envs": { "<env>": "<host env>" } }
```

The host's own setup command runs first and sets the person up (role, sign-in, its secrets, which servers
stay on); `/project-init` never repeats it and stops with its name when it has not run. The servers per role
are read from the ones left on — by the MCP package each runs — for the operator to accept or correct; the
code host is the operator's answer, never inferred. On such a project `/project-init` writes the profile and
`.env.<env>` (URLs, and test users on the host's password slots), and **nothing else**: no vc-secrets declaration, no `$VC_RUN` shim, no token step, no `.mcp.json` and no settings
`enabledMcpjsonServers`/`env`, no `az login`, no repo or tracker discovery (done through the host's
servers at run time), self-diagnostics off with no consent question. `verify-access` prints a host-mode
table: the host plugin installed and each mapped server among the servers it ships.

At run time the bridge refuses every token-bearing tool (exit 78, naming the server to use), self-diagnostics
delivery is disabled, and vc-fix follows its `knowledge/execution/host-governance.md`. `governance.host: null`
(the default) is the normal flow. Detail: `skills/project-init/host-governed.md`.

## The `$VC_RUN` bridge

```
node "$VC_RUN" gh pr create …                         # GitHub CLI
node "$VC_RUN" git-gh -C .fix-workspace/repo push …   # git on github.com
node "$VC_RUN" git-ado clone https://dev.azure.com/…  # git on Azure Repos
node "$VC_RUN" ado comment --id 967 --text-file c.txt # vc-fix's Azure DevOps CLI
node "$VC_RUN" jira edit-comment --key ABC-1 --id …   # vc-fix's Jira CLI (host pinned to the profile)
node "$VC_RUN" deliver …                              # vc-fix self-diagnostics delivery
node "$VC_RUN" onboard verify-access                  # /project-init's own token-holding scripts
node "$VC_RUN" playwright chrome                      # a Playwright lane, passwords from vc-secrets (.mcp.json runs it)
node "$VC_RUN" loadtest-dispatch run --profile smoke …  # vc-loadtest: workflow_dispatch, pinned repo, workflow and default branch
node "$VC_RUN" loadtest-stand check --profile smoke    # vc-loadtest: the pinned stand's platform API
node "$VC_RUN" loadtest-publish comment --key ABC-1 …  # vc-loadtest: the run's Jira comment
node "$VC_RUN" --where                                # what the bridge resolves
```

`$VC_RUN` is a stable shim (`~/.claude/plugins/data/vc-init-ai-tools/vc-run.mjs`, installed by
`scripts/install-bridge.mjs`) that resolves the current vc-init install on every call, so a plugin update
never changes the command the operator approved with `vc-secrets trust`.

- **Outer side** (what the caller runs; holds no secret): checks the command line against
  `bridge/allowlist.mjs`; when the project declares the task `vc-init-<group>` (a PAT axis) it runs
  `vc-secrets task vc-init-<group>`, otherwise (a session login — `gh auth login`, `az login`, Atlassian
  OAuth) it runs the tool directly.
- **Inner side** (started by vc-secrets with the secret): re-checks the command line, refuses another
  group's tool, builds the child's environment from an allowlist plus the group's secret, pins git to
  `bridge/git-credential.mjs` (answers only github.com / Azure DevOps hosts) with repository hooks and
  non-https transports off, and masks every spelling of the secret in the child's output.

Refused through the bridge, among others: `gh auth …` (prints the token), `gh pr merge` (no auto-merge),
`gh extension`/`alias`, `gh api` with a full URL or `--hostname`, any `gh api` write or GraphQL call (it reads
only), `git pull` (fetch, then merge locally), `git -c …`, `--upload-pack`, a remote on another host or with
credentials in its URL, an Azure DevOps API base off dev.azure.com / *.visualstudio.com (flag or profile).
The inner side gives gh an empty config directory and git an empty global config, takes the profile from the
declared project rather than the caller's environment, and finds vc-init through the OS account's home,
never HOME / USERPROFILE.

**vc-loadtest's three tools** (`loadtest-dispatch`, `loadtest-stand`, `loadtest-publish`) each start one
vc-loadtest script (`scripts/tools/*.mjs`) and have **no session route**: they run only through their own
tasks — `vc-init-loadtest-dispatch` (the stored `github-pat` again), `vc-init-loadtest` (the stand's
`loadtest-admin-password` and `loadtest-account-password`, the only new secrets) and
`vc-init-loadtest-publish` (the stored `jira-token` again, declared only while Jira is a PAT axis — added on its own
once the stand task exists and Jira becomes one, since it takes no pin); once the
golden Inventory ZIP exists, `--loadtest-golden on` also binds its one-time password, `loadtest-golden-password`,
to the stand task. The same `--loadtest` also declares **vc-loadtest's browser lane**, the vc-secrets server
`playwright-chrome.loadtest`: the template's chrome lane (with the project's `config/mcp-playwright-chrome.config.json`
when it has one) run with `--vc-env loadtest` and only `loadtest-account-password`, as `LOADTEST_ACCOUNT_PASSWORD` — the
script update signs in to the storefront with it, and the pool password stays one secret (0.14.0). **The pins** — the harness repository, the workflow it may dispatch, the harness's default
branch, the stand host — are
`--pin` arguments of those task declarations, written by `/loadtest-init` through `write-secrets-decl.mjs
--loadtest '{"repo":…,"workflow":…,"base":…,"host":…}'` and shown by `vc-secrets trust`; the inner
side hands them to the script as `VC_LOADTEST_PINS`, and a caller's command line can name none of them (no
`--repo`, `--workflow`, `--host` or URL; `--ref` only the pinned default branch or `loadtest/sprint-<NN-NN>`, the
sprint branch — checked on the inner side, where the pins are;
files only under `test-results/` or `.vc-loadtest/`, relative to the project root — judged again on the inner side
where they lead: symlinks followed, a link to a missing target and a file with a second hard link refused; the tool
then runs in the project root, so it opens the file that was checked. A link swapped between that check and the
tool's open by a process running alongside is not closed — the check stops a link planted by one command before
the call, see Scope). A directory value (`--state-dir`) is walked too: no link, no second hard link inside. The `base` pin is the clone's default branch, read by `/loadtest-init` — not an
operator's choice, so there is no test mode: a run starts from that branch or its sprint branch. The pins are never in `project-profile.json`, whose `loadtest` block
(`profile-set.mjs --merge loadtest=…`) holds the harness repository and the stand URL and admin login.

**Scope.** Like vc-secrets itself, this reduces accidental and prompt-injection leaks — a token printed, a
token sent to a host the caller picked, a token persisted into `.git/config`. It is not a boundary against
code already running as the user, which can read the credential store directly.

## Layout

| Path | |
|---|---|
| `skills/project-init/` | the skill and its scripts (`SKILL.md` §Scripts lists them) |
| `commands/project-init.md` | the `/project-init` command |
| `bridge/` | the dispatcher, allowlist, credential helper, redactor, plugin resolver, the Playwright lane launcher (`playwright-mcp.mjs`) and its HAR scrub (`har-scrub.mjs`), vc-test's script runner (`runner.mjs`) — and their committed tests (`node --test "plugins/vc-init/bridge/*.test.mjs"`) |
| `hooks/` | `SessionStart`: install the plugin's dependencies (`ensure-deps.mjs`); `SessionStart` + `PostToolUse` on a lane's `browser_close`: scrub the lane HAR files (`scrub-har.mjs`) |
| `vc-run-shim.mjs`, `scripts/install-bridge.mjs` | the stable `$VC_RUN` pointer and its installer |
| `scripts/lib/` | vc-init's own copies of the shared libs (plugins are self-contained) |
| `templates/.mcp.json.example` | the MCP template `gen-mcp.mjs` writes `.mcp.json` from |
