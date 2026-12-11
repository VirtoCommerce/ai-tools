# vc-start

Run a Virto Commerce platform with your module inside a **Claude Code cloud routine** — a scheduled or
one-off agent on Anthropic's cloud — and let the routine test, probe or review against it unattended.

> **Can make mistakes:** a green routine run means no infrastructure error, not a passed task. Open every
> run's transcript.

## What it has

| Part | Does |
|---|---|
| SessionStart hook `hooks/cloud-stack-session.mjs` | In a cloud session only (`CLAUDE_CODE_REMOTE=true`): starts `dockerd` and writes `/work/ca.yml`, the compose override that makes the platform container trust the agent proxy's CA. Elsewhere it does nothing. |
| Skill `/vc-start:remote` | The pre-flight and the routine prompt: attach the repositories, prepare one of three configurations (binary module, module from source, platform from source), install [start-local 2.0](https://github.com/VirtoCommerce/start-local/pull/9) non-interactively, do the task. Schedules through the built-in `/schedule`. |
| `skills/remote/cloud-routines.md` | What a routine can and can't do: checkout, permissions, plugins, network, the GitHub proxy, follow-ups, usage caps. |

## Install — in the cloud environment, not with `/plugin install`

A cloud session installs nothing from `enabledPlugins` or the account's plugins: the environment loads
plugins (`cloud-routines.md` row 6). In the environment's setup script:

```bash
git clone --depth 1 https://github.com/VirtoCommerce/ai-tools /opt/ccp/ai-tools
```

and add `/opt/ccp/ai-tools/plugins/vc-start` to the environment variable `CLAUDE_CODE_PLUGIN_DIRS`
(colon-separated). In the Virto Commerce organization, an Owner adds both to the shared environment
`start-remote` (claude.ai/admin-settings > Cloud environments).

Locally, `/plugin install vc-start@ai-tools` gives you the skill for scheduling; the hook stays inactive.

## What the environment needs

- **Tools:** the cloud image's Docker and Node (the hook), plus what the setup script installs: .NET 10 SDK
  (`DOTNET_ROOT`), PowerShell 7.4+, `vc-build` on `PATH`.
- **Docker registry mirror:** `"registry-mirrors": ["https://mirror.gcr.io"]` in `/etc/docker/daemon.json`;
  Docker Hub answers `429` to the cloud's shared egress.
- **Network:** Limited, *Allow package managers* checked, plus these Allowed domains:

  ```text
  builds.dotnet.microsoft.com
  docker.elastic.co
  docker-auth.elastic.co
  vc3prerelease.blob.core.windows.net
  virtocommerce.azureedge.net
  ```

  The .NET SDK download, the Elasticsearch and Kibana images, and the module packages; the default list
  covers the rest.

## Rules that bite

- **One repository per routine, under `VirtoCommerce`.** A multi-repository session loads no repo hooks,
  permission rules or `.mcp.json`, so the prompt attaches `VirtoCommerce/vc-platform` and
  `VirtoCommerce/start-local` with `add_repo` — which works only for the sources' owner.
- **`env -u GITHUB_TOKEN -u GH_TOKEN`** before every start-local, `dotnet` or `vc-build` call: the session's
  placeholder token makes `raw.githubusercontent.com` answer 404.
- **start-local 2.0 is unreleased:** the skill installs `refs/pull/9/head` until a release tag exists.
