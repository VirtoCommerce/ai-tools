---
name: remote
description: Use when scheduling a Claude Code cloud routine that needs a running Virto Commerce platform — a module repo's routine that installs start-local 2.0 on the cloud VM with the module as a binary, from source, or with the platform from source — or any unattended cloud routine on a Virto Commerce repo. Adds the pre-flight checks and the routine prompt on top of the built-in /schedule.
---

# Remote

Thin layer over the built-in **`/schedule`**, which owns the mechanics (create / list / update / run
via `RemoteTrigger`, cron and UTC, connectors, environments) — don't reimplement them. This skill adds
what decides whether an unattended run produces what you wanted. The limits behind every rule:
[cloud-routines.md](cloud-routines.md) (rows cited as *row N*).

## Steps

1. **Collect the inputs** ([Inputs](#inputs)). Ask for any the repo or the user hasn't given.
2. **Run the pre-flight** ([Pre-flight](#pre-flight)); resolve every box.
3. **Compose the prompt** from the [template](#prompt-template); fill every `<slot>`.
4. **Invoke `/schedule`** with the prompt. It confirms time, repository, environment, model and
   connectors; add the [routine config](#routine-config) to that review.

## Inputs

| Input | Example | Used for |
|---|---|---|
| Module repository | `VirtoCommerce/vc-module-catalog` | the routine's only source |
| Module id | `VirtoCommerce.Catalog` | the mixed modules folder (platform from source) |
| Web project path | `src/VirtoCommerce.CatalogModule.Web` | `dotnet build`, `MODULE_SOURCE_PATHS` |
| Module set | `-releaseChannel stable`, or `-releaseChannel custom -customPackagesJson <packages.json URL>` | which platform and modules install |
| Configuration | binary · module from source · platform from source | [Configuration](#configuration) |
| Services | `-skipFrontend`, `-skipElasticsearch`, `-skipKibana` | drop what the task doesn't use |
| start-local ref | `refs/pull/9/head` | `install.ps1 -branch` |

- **Module repository:** under `VirtoCommerce`. The prompt attaches `VirtoCommerce/vc-platform` and
  `VirtoCommerce/start-local` with `add_repo`, which works only for the sources' owner (row 9).
- **Module set:** a module that runs only with a minimal set (a deployment's `backend/packages.json`)
  uses that manifest, never `stable`. Platform from source always needs a manifest URL: it installs no
  release channel. A manifest's URL must be reachable without a token.
- **start-local ref:** start-local 2.0 is unreleased; `refs/pull/9/head` installs its pull request. The
  bootstrap downloads `archive/<ref>.zip`, which answers only once `VirtoCommerce/start-local` is attached
  (row 9).

## Pre-flight

- [ ] **Committed and pushed:** everything the run reads — nothing uncommitted, gitignored or local-only (row 1).
- [ ] **Branch:** the run starts on the default branch; the prompt runs `git fetch origin && git pull`.
      Another branch: `git fetch origin <branch> && git worktree add --detach /work/<name> FETCH_HEAD` —
      `git checkout` aborts on a file rewritten at session start (row 1). Push to `claude/…` (row 2).
- [ ] **Nothing asks:** a hook that answers `ask` stalls the run until a human approves (row 3). Read the
      repo's hooks; make the prompt avoid every call that asks, or give the hook a cloud branch on
      `CLAUDE_CODE_REMOTE` that denies instead.
- [ ] **One repository per routine:** a multi-repository session loads no repo hooks, permission rules
      or `.mcp.json` (row 3). The prompt attaches the rest.
- [ ] **Environment:** one with this plugin loaded and the tools in the plugin's README; plugins load
      only through the environment (row 6).
- [ ] **Self-contained prompt:** intent, success criteria, branch, file paths, the repo's commit rules;
      an Artifact's source is committed too (row 11).

## Routine config

| Field | Value |
|---|---|
| Environment | one that loads this plugin and has the tools its README lists |
| Model | the user's choice — `/schedule` confirms it |
| Sources | **the module repository only** |
| `allowed_tools` | `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `mcp__claude-code-remote__add_repo`, plus what the task needs (it gates nothing, row 3) |
| Connectors | none unless the task needs one (`clear_mcp_connections: true`) |

## How the work splits

- **This plugin's SessionStart hook** (cloud sessions only) starts `dockerd` and writes `/work/ca.yml`,
  the compose override that makes the platform container trust the agent proxy's CA (rows 8, 10). It
  runs at every start and `--cloud` resume.
- **The routine prompt** does the rest: attach the repositories, prepare the configuration, write
  `.env`, run the installer, do the task.

## Configuration

| Configuration | Before the install | `.env` adds | `COMPOSE_FILE` ends with |
|---|---|---|---|
| Binary | — | — | `;/work/ca.yml` |
| Module from source | `git fetch origin <branch> && git worktree add --detach /work/module FETCH_HEAD`, then `dotnet build <web project path>` there | `MODULE_SOURCE_PATHS=/work/module/<web project path>` | `;/work/ca.yml` |
| Platform from source (+ the module) | the module row; `git clone --depth 1 --branch <the manifest's PlatformVersion> https://github.com/VirtoCommerce/vc-platform /work/vc-platform` (after its `add_repo`), then `dotnet build src/VirtoCommerce.Platform.Web` there; then the [mixed modules folder](#mixed-modules-folder) | `PLATFORM_SOURCE_PATH=/work/vc-platform`, `MODULE_SOURCE_PATHS=/work/modules` | nothing — no `/work/ca.yml` |

- A detached worktree, not `git checkout` (row 1); `--detach` also works for the branch the session sits on.
- Platform from source drops `/work/ca.yml`: start-local removes `platform.yml`, and an override of
  `vc-platform-web` without an image breaks the project. No backslash in a path (pwsh folds it on Linux).
- Each `-skip*` switch makes start-local drop its files from `COMPOSE_FILE` itself, with a warning each.
  `-skipFrontend` on the `custom` channel also saves attaching `VirtoCommerce/vc-frontend`, which the
  storefront's release lookup needs.

### Mixed modules folder

Platform from source installs no release channel, so the prompt fills the modules folder:

1. `curl -fsSL -o /work/manifest.json <the manifest URL>`; create `/work/modules`, `/work/probing` and `/work/vcbuild-root`.
2. `env -u GITHUB_TOKEN -u GH_TOKEN vc-build install --package-manifest-path /work/manifest.json --discovery-path /work/modules --probing-path /work/probing --root /work/vcbuild-root --skip-dependency-solving --skip InstallPlatform`
3. Swap the module's binary for its build: remove `/work/modules/<module id>_<version>`, then
   `ln -s /work/module/<web project path> /work/modules/<module id>`.

## Prompt template

Keep the steps in this order.

````text
<task intent and success criteria>. Do not commit, push or edit tracked files <or the branch policy>. Never print secret values from .env. Record exit codes and durations. Leave the stack running at the end.

Rules:
- Prefix every pwsh / dotnet command with `env -u GITHUB_TOKEN -u GH_TOKEN`.
- Run each pwsh call from a script written with a quoted heredoc (`cat > /work/s1.sh <<'EOF'`), ending with `echo EXIT=$? > /tmp/s1.exit`; start it with `nohup bash /work/s1.sh > /tmp/s1.log 2>&1 &` and wait with `timeout 110 bash -c 'until [ -f /tmp/s1.exit ]; do sleep 5; done'`, repeated.

1. Call mcp__claude-code-remote__add_repo with owner VirtoCommerce, access push, for repo vc-platform, then for repo start-local. Stop and report if either is refused.
2. Check that `docker info` answers and /work/ca.yml exists (the vc-start SessionStart hook prepares both).
3. <the configuration's "Before the install" commands>
4. Write /work/VirtoLocal/.env before the install, with exactly these lines and no DB_PROVIDER:
   COMPOSE_PATH_SEPARATOR=;
   COMPOSE_FILE=docker-compose.yml;docker-compose/https.yml;docker-compose/postgres.yml;docker-compose/platform.yml;docker-compose/elasticsearch.yml;docker-compose/es-limited.yml;docker-compose/kibana.yml;docker-compose/redis.yml;docker-compose/frontend.yml<the configuration's ending>
   <the configuration's .env lines>
5. Install, build and start (script s1, from /work): `curl -fsSL -o /work/install.ps1 https://raw.githubusercontent.com/VirtoCommerce/start-local/<ref>/install.ps1`, then `env -u GITHUB_TOKEN -u GH_TOKEN pwsh -NoProfile -File /work/install.ps1 -branch <ref> -targetFolder VirtoLocal -nonInteractive <the module set> <the services' -skip switches> <-installSampleData, only if the task needs sample data>`. Expect exit 0 and `Modules installed: N (N expected)`.
6. <the task>. The platform is https://localhost:8090 (curl -k). Sign in with ADMIN_PASSWORD from /work/VirtoLocal/.env, once: 5 failed sign-ins lock the admin for 15 minutes. Send only grant_type, username and password: a `client_id` gets `401 invalid_client`, which is no password failure.

Final message: one summary under 1,800 characters with the evidence per step.
````

- `es-limited.yml` keeps Elasticsearch inside the VM's limits (row 8); `-skipElasticsearch` drops it too.
- `-installSampleData` is a switch; there is no `-skipSampleData`.

## Long runs

A task that runs for hours, such as a multi-agent scan or review, runs **whole**: never split by folder or
stage to fit a usage window. A usage limit freezes the session (row 20); a wake-up routine brings it back
after the reset, and the session resumes the workflow, re-running only what the limit refused (row 24).

1. **Kickoff typed by the user** in a cloud session, not a routine's prompt: plugins that require the
   user's consent (for example `claude-security`'s cost acknowledgment before a scan) refuse it from a
   routine (row 23). The kickoff carries the standing instructions below.
2. **Before launching anything, the session schedules its own wake-up:**
   `mcp__claude-code-remote__create_trigger` with `persistent_session_id` set to its own session, an hourly
   cron and the prompt `heartbeat` (row 21).
3. **Launch the workflow in the background and end the turn.** Its completion wakes the session; never
   hold the turn with waiting loops such as `timeout 110`, which re-read the whole context at every check
   (row 22). Keep those loops for short steps like the install.
4. **On every wake-up** (heartbeat or completion), read the run's journal. If any agent was refused or is
   missing, launch the same workflow again with `resumeFromRunId` and end the turn; finished agents replay
   from cache.
5. **Finish only when no agent is missing:** record the result, write the report (deleting the run's
   records makes a resume impossible, so never before), publish it, then disable the wake-up routine with
   `mcp__claude-code-remote__update_trigger`.

Kickoff template (the user pastes it, filling `<job>`):

````text
<job, for a plugin with a consent gate including its acknowledgment in the user's words, e.g. "/claude-security:claude-security scan the whole repository at medium effort. I understand this scan will take a long time and use a lot of tokens.">

Standing instructions for this job. They override a plugin's own recipe where they differ, and I accept the time and token cost of everything they cause, including re-running agents a usage limit refused.
1. Run unattended: ask nothing; note assumptions in the report.
2. Before launching anything, create an hourly wake-up into this session: mcp__claude-code-remote__create_trigger with persistent_session_id set to this session and the prompt "heartbeat".
3. Launch every workflow in the background, then end your turn. Never wait in loops.
4. On every wake-up, read the run's journal. If any agent was refused or is missing, relaunch the same workflow with resumeFromRunId (I approve every such resume) and end your turn.
5. Never record a result or write the report while an agent is missing; back up the run's journal before writing it.
6. When the job is complete, publish the report as a new private artifact, disable the wake-up routine, and end with a summary under 1,800 characters.
````

## After the run

- **Read the result** with `RemoteTrigger` `get_run_log`: it truncates each message at ~2,000
  characters, which is why the report is capped (row 14).
- **A green run is not a passed task** (row 19): open the transcript.
- **Follow up** with `claude -p "<prompt>" --cloud <session id>`: the VM restarts on the same disk, the
  hook restarts `dockerd`, and the prompt resumes the stack with
  `cd /work/VirtoLocal && env -u GITHUB_TOKEN -u GH_TOKEN pwsh -NoProfile -File start.ps1 -nonInteractive`
  (~1.5 min instead of a ~4.5 min install). The hook's status line doesn't reach a resumed session, so
  the follow-up checks `docker info` itself.
- **After a safeguard stop, use a new routine** (row 14). Never ask a run to repeat or re-split its own output.
