# vc-start

Run a Virto Commerce platform with your module inside a **Claude Code cloud routine** — a scheduled or
one-off agent on Anthropic's cloud — and let the routine test, probe or review against it unattended. Long
jobs, such as a full security scan of a module, run whole across subscription usage limits.

> **Can make mistakes:** a green routine run means no infrastructure error, not a passed task. Open every
> run's transcript.

## What it has

| Part | Does |
|---|---|
| SessionStart hook `hooks/cloud-stack-session.mjs` | In a cloud session only (`CLAUDE_CODE_REMOTE=true`): starts `dockerd` and writes `/work/ca.yml`, the compose override that makes the platform container trust the agent proxy's CA. Elsewhere it does nothing. |
| Skill `/vc-start:remote` | The pre-flight and the routine prompt: attach the repositories, prepare one of three configurations (binary module, module from source, platform from source), install [start-local 2.0](https://github.com/VirtoCommerce/start-local/pull/9) non-interactively, do the task. Schedules through the built-in `/schedule`. Its *Long runs* section runs a long job whole: the session wakes itself hourly, resumes the workflow after a usage-limit reset, and reports only when nothing is missing; a kickoff template covers plugins that require the user's consent. |
| `environment/setup.sh` | The setup script of the cloud environment `start-remote`: .NET 10, Node 24 and Yarn 4, PowerShell, `vc-build`, Serena, the plugin clones and the Docker registry mirror. |
| `skills/remote/cloud-routines.md` | What a routine can and can't do: checkout, permissions, plugins, network, the GitHub proxy, follow-ups, usage caps and limits, waking a session, waiting, resuming a workflow. |

## Install — in the cloud environment, not with `/plugin install`

A cloud session installs nothing from `enabledPlugins` or the account's plugins: the environment loads
plugins (`cloud-routines.md` row 6). The environment's setup script clones ai-tools:

```bash
git clone --depth 1 https://github.com/VirtoCommerce/ai-tools /opt/ccp/ai-tools
```

and the environment variable `CLAUDE_CODE_PLUGIN_DIRS` (colon-separated) lists
`/opt/ccp/ai-tools/plugins`: a folder of plugins loads every plugin in it, vc-start included.

In the Virto Commerce organization this is the shared environment **`start-remote`**: its whole setup
script is [`environment/setup.sh`](environment/setup.sh). An Owner pastes it at claude.ai/admin-settings >
Cloud environments on every change.

Locally, `/plugin install vc-start@ai-tools` gives you the skill for scheduling; the hook stays inactive.

## What `start-remote` has

Another environment needs at least the hook's Docker and Node, .NET 10, PowerShell, `vc-build`, the registry
mirror and the network below.

- **VM:** Ubuntu 24.04, root, 4 vCPU, 15 GB RAM, 30 GB disk.
- **Docker:** from the image; the hook starts `dockerd` in every session. Docker Hub goes through the mirror
  (`"registry-mirrors": ["https://mirror.gcr.io"]` in `/etc/docker/daemon.json`): it answers `429` to the
  cloud's shared egress.
- **.NET 10 SDK** (`/opt/dotnet`, `DOTNET_ROOT`), **`vc-build`** on `PATH` (`VirtoCommerce.GlobalTool`) and
  **PowerShell 7.4+** for start-local.
- **Node 24 + Yarn 4.9.2** (through corepack, no prompts), **mkcert** for `yarn serve`, and the image's headless
  **Chromium** (`/opt/pw-browsers/chromium`).
- **Serena MCP** (`serena-agent` through uv), started by a repository's `.mcp.json`.
- **Claude Code plugins** through `CLAUDE_CODE_PLUGIN_DIRS` (below):
  - **superpowers** and **andrej-karpathy-skills**;
  - from claude-plugins-official: **pr-review-toolkit**, **commit-commands**, **feature-dev**, **code-modernization**, **claude-security**;
  - from knowledge-work-plugins: **engineering**, **product-management**;
  - **every ai-tools plugin**. vc-secrets, vc-perf, vc-test and vc-frontend are switched on in the user settings,
    and the npm packages of vc-fix, vc-init and vc-test are in the snapshot.
- **Network:** Limited, *Allow package managers* checked, plus these Allowed domains:

  ```text
  repo.yarnpkg.com
  builds.dotnet.microsoft.com
  globalcdn.nuget.org
  docker.elastic.co
  docker-auth.elastic.co
  vc3prerelease.blob.core.windows.net
  virtocommerce.azureedge.net
  ```

  Yarn 4, the .NET SDK, Serena's C# language server, the Elasticsearch and Kibana images, and the module
  packages; the default list covers the rest.
- **Environment variables** (`start-remote`):

  ```text
  CLAUDE_CODE_PLUGIN_DIRS=/opt/ccp/superpowers:/opt/ccp/official/plugins/pr-review-toolkit:/opt/ccp/official/plugins/commit-commands:/opt/ccp/official/plugins/feature-dev:/opt/ccp/official/plugins/code-modernization:/opt/ccp/kwp/engineering:/opt/ccp/kwp/product-management:/opt/ccp/andrej-karpathy-skills:/opt/ccp/official/plugins/claude-security:/opt/ccp/ai-tools/plugins
  COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  DOTNET_ROOT=/opt/dotnet
  ```

  The variable is capped at 512 characters: list a folder of plugins once rather than each plugin.

## Rules that bite

- **One repository per routine, under `VirtoCommerce`.** A multi-repository session loads no repo hooks,
  permission rules or `.mcp.json`, so the prompt attaches `VirtoCommerce/vc-platform` and
  `VirtoCommerce/start-local` with `add_repo` — which works only for the sources' owner.
- **`env -u GITHUB_TOKEN -u GH_TOKEN`** before every start-local, `dotnet` or `vc-build` call: the session's
  placeholder token makes `raw.githubusercontent.com` answer 404.
- **start-local 2.0 is unreleased:** the skill installs `refs/pull/9/head` until a release tag exists.
- **A plugin that requires the user's consent starts only from a typed message.** `claude-security` refuses a
  scan whose cost acknowledgment arrives in a routine's prompt, so the user types the kickoff into a cloud
  session, and routines only wake that session.
