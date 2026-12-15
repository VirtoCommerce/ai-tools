# vc-start

Run a Virto Commerce platform with your module inside a **Claude Code cloud routine** — a scheduled or
one-off agent on Anthropic's cloud — and let the routine test, probe or review against it unattended. Long
jobs, such as a full security scan of a module, run whole across subscription usage limits.

Or create a new **VirtoCloud** environment (portal.virtocommerce.cloud) from a session on your own machine,
with `/vc-start:cloud`: plan it, create it on your explicit yes, follow it to Healthy. The portal key stays in
vc-secrets and never reaches the chat. "Cloud" here means VirtoCloud; the routine side is `remote`.

> **Can make mistakes:** a green routine run means no infrastructure error, not a passed task. Open every
> run's transcript.

## What it has

| Part | Does |
|---|---|
| SessionStart hook `hooks/cloud-stack-session.mjs` | In a cloud session only (`CLAUDE_CODE_REMOTE=true`): starts `dockerd` and writes `/work/ca.yml`, the compose override that makes the platform container trust the agent proxy's CA. Elsewhere it does nothing. |
| Skill `/vc-start:remote` | The pre-flight and the routine prompt: attach the repositories, prepare one of three configurations (binary module, module from source, platform from source), install [start-local 2.0](https://github.com/VirtoCommerce/start-local/pull/9) non-interactively, do the task. Schedules through the built-in `/schedule`. Its *Long runs* section runs a long job whole: the session wakes itself hourly, resumes the workflow after a usage-limit reset, and reports only when nothing is missing; a kickoff template covers plugins that require the user's consent. |
| Skill `/vc-start:cloud` | A new VirtoCloud environment through the portal API: the boot image from the registry's tag list, a plan with every check made, the create on an explicit yes, then status until Healthy. See [VirtoCloud environments](#virtocloud-environments--vc-startcloud). |
| MCP server `cloud/portal-mcp.mjs` | `vc-start-cloud`: six `portal_*` tools, started by `vc-secrets run vc-start-cloud`. Node built-ins only. |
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
  - superpowers and andrej-karpathy-skills;
  - from claude-plugins-official: pr-review-toolkit, commit-commands, feature-dev, code-modernization, claude-security;
  - from knowledge-work-plugins: engineering, product-management;
  - every ai-tools plugin. vc-secrets, vc-perf, vc-test and vc-frontend are switched on in the user settings,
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

## VirtoCloud environments — `/vc-start:cloud`

Works on a person's machine, not in a cloud routine (no OS keystore there, and the portal is not on the
routine environment's network allowlist). Depends on **vc-secrets ≥ 0.4.0**.

### Setup, once per machine

```bash
node <vc-start install>/cloud/init.mjs           # what is in place; writes nothing
node <vc-start install>/cloud/init.mjs --write   # installs the shim, adds two declaration entries
```

`--write` copies `cloud/portal-mcp-shim.mjs` to `~/.claude/plugins/data/vc-start-ai-tools/portal-mcp.mjs` (a
path that survives plugin updates; it loads the newest installed vc-start) and adds to your vc-secrets user
declaration `~/.claude/vc-secrets.json`:

```json
{
  "secrets": { "virtocloud-portal-key": { "backend": "local" } },
  "servers": {
    "vc-start-cloud": {
      "command": "node",
      "args": ["~/.claude/plugins/data/vc-start-ai-tools/portal-mcp.mjs"],
      "env": { "VIRTOCLOUD_PORTAL_KEY": "secret:virtocloud-portal-key" }
    }
  }
}
```

(the path is written absolute). It keeps every other key of the file, never overwrites a different entry of
either name, and leaves a file with comments alone, printing the block instead. It then prints what is left,
for you to run in a terminal: `vc-secrets set virtocloud-portal-key` (hidden prompt; the key is a portal
user's API key and acts with that user's rights) and `claude mcp add-json --scope user vc-start-cloud …`
with the literal paths. Restart Claude Code; `portal_whoami` confirms the key.

### Tools

| Tool | Writes | Does |
|---|---|---|
| `portal_whoami` | no | the key's user and its `saas:` permissions |
| `portal_environments` | no | every environment: status, sync, plan, created, URLs (the portal does not say which image one runs) |
| `portal_boot_image` | no | the boot image the rule below picks, and the head of the tag list |
| `portal_plan` | no | name free, plan offered, `can-create` yes, image in the registry, vc-frontend-next zip answers 200; the exact create request and a confirmation code (30 minutes, this server process, single use) |
| `portal_create` | **yes** | creates the planned environment by its code; re-checks the name and `can-create` first, never retries |
| `portal_status` | no | portal status and sync, the platform's `/health` checks, whether the storefront host answers |

The key goes only to `https://portal.virtocommerce.cloud`, a constant; no input can point it elsewhere. It
never appears in a tool result, an error or a log. The project is `vcptcore` (`VIRTOCLOUD_PORTAL_PROJECT`
changes it, as a `literal:` env value in the declaration).

### The boot image

The portal starts only an image already in the registry, and its tag list
(`api/saas/environments/tags?imageName=vcptcore%2Fplatform`) has no plain release tag (`3.1113.0`): every tag is
an environment branch's build `x.y.z-<7 hex>`, a dev build, or a pull request's build carrying its task
code. In this order:

1. a tag named explicitly — it must be in the list;
2. else the **first** tag in list order carrying a task code the request names (`VCST-7307` matches
   `…-vcst-7307-…`, not `vcst-73070`);
3. else the release-shaped tag (`x.y.z-<7 hex>`) of the **highest platform version**; among several builds of
   it, the first in list order. Not simply the first release-shaped tag: the head of the list is the most
   recently pushed build, and on 2026-12-15 that was `3.1114.0-858c6b5`, one place ahead of `3.1115.0-92aa51b`.

Never empty: with no tag the portal applies its default `3.832.0-stable`, which is not in the registry, and
the platform never starts.

### Not covered

The environment's GitOps branch in the deploy repository (module set, theme), deleting or scaling an
environment, and ArgoCD pod logs.
