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
| Skill `/vc-start:cloud` | A new VirtoCloud environment through the portal API (the boot image from the registry's tag list, a plan with every check made, the create on an explicit yes, status until Healthy), its GitOps branch in `VirtoCommerce/vc-deploy-dev`, and module or theme changes to an existing environment as a pull request into its branch. See [VirtoCloud environments](#virtocloud-environments--vc-startcloud). |
| MCP server `cloud/portal-mcp.mjs` | `vc-start-cloud`: six `portal_*` tools, started by `vc-secrets run vc-start-cloud`. Node built-ins only. |
| MCP server `cloud/deploy-mcp.mjs` | `vc-start-deploy`: five `deploy_*` tools, started by `vc-secrets run vc-start-deploy`; reads with a read-only token, writes through `gh`. Node built-ins only. |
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

## VirtoCloud environments — `/vc-start:cloud`

Works on a person's machine, not in a cloud routine (no OS keystore there, and the portal is not on the
routine environment's network allowlist). Depends on **vc-secrets ≥ 0.4.0**; the deploy writes need the
GitHub CLI signed in as an account with write on `VirtoCommerce/vc-deploy-dev`.

Two MCP servers, set up and started independently — vc-secrets starts no server whose declared secrets are
not all stored, so one missing secret never takes the other server's tools away:

| Server | Secret | For |
|---|---|---|
| `vc-start-cloud` | `virtocloud-portal-key` → `VIRTOCLOUD_PORTAL_KEY` | the portal: create an environment |
| `vc-start-deploy` | `vc-deploy-dev-read-token` → `VC_DEPLOY_READ_TOKEN` | the deploy repository: environment branches |
| task `vc-start-deploy-write` (optional) | `vc-deploy-dev-write-token` → `VC_DEPLOY_WRITE_TOKEN` | deploy writes when `gh` cannot write |

### Setup, once per machine

```bash
node <vc-start install>/cloud/init.mjs [portal|deploy]           # what is in place; writes nothing
node <vc-start install>/cloud/init.mjs [portal|deploy] --write   # installs the shims, adds the declaration entries
```

No argument means both. `--write` copies `cloud/mcp-shim.mjs` to `~/.claude/plugins/data/vc-start-ai-tools/`
as `portal-mcp.mjs` and `deploy-mcp.mjs` (paths that survive plugin updates; the file name says which server the
shim starts, from the newest installed vc-start) and adds to your vc-secrets user declaration
`~/.claude/vc-secrets.json` — shown here for the portal; the deploy pair is the same shape:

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
the same name, and leaves a file with comments alone, printing the block instead. It then prints what is left,
for you to run in a terminal: `vc-secrets set <secret>` (hidden prompt) and `claude mcp add-json --scope user
<server> …` with the literal paths, and checks `gh auth status`. The portal key is a portal user's API key
(portal → **Environments** → **API key** in the toolbar → **Generate**) and acts with that user's rights. The
deploy token is a **read-only** fine-grained token on `VirtoCommerce/vc-deploy-dev` (Contents, Actions, Pull requests: read): every write goes through `gh` with
`GITHUB_TOKEN`/`GH_TOKEN` removed from its environment, so it runs on your own keyring login, the way
`/qa-env-upgrade` does. Restart Claude Code; `portal_whoami` and `deploy_env_status` confirm the secrets.

### Writing without `gh` — optional

Where `gh` cannot write (not installed, not signed in, or its account has no write on the deploy repository),
a write token can carry the deploy writes instead:

```bash
node <vc-start install>/cloud/init.mjs deploy-write --write
```

It declares the secret `vc-deploy-dev-write-token` (a fine-grained token on `VirtoCommerce/vc-deploy-dev`:
Contents and Pull requests, read and write) and the vc-secrets **task** `vc-start-deploy-write`
(`cloud/deploy-write.mjs`), then prints the `vc-secrets set` line. It is a task rather than part of the
server's environment for two reasons. The server must keep starting when no write token is stored, and the
token must stay out of the long-running server process. For each write, the server tries `gh` first; only if
`gh` cannot write does it run `vc-secrets task vc-start-deploy-write` and send the planned operation on its
stdin. The task accepts exactly the two operations below, for the one repository, environment branches and
the three environment files only, refuses a new branch that exists and a pull request whose base moved, and
answers one JSON line without the token. No MCP registration and no restart are needed.

### Tools

| Tool | Writes | Does |
|---|---|---|
| `portal_whoami` | no | the key's user and its `saas:` permissions |
| `portal_environments` | no | every environment the key's user was given: status, sync, plan, cluster, created, URLs (a non-admin may see none of the project's; the portal does not say which image one runs) |
| `portal_boot_image` | no | the boot image the rule below picks, and the head of the tag list |
| `portal_plan` | no | name accepted by the portal's `validate-name` (letters and digits, unique), plan offered, the project's cluster, `can-create` yes, image in the registry, vc-frontend-next zip answers 200; the exact create request and a confirmation code (30 minutes, this server process, single use) |
| `portal_create` | **yes** | creates the planned environment by its code; re-checks the name and `can-create` first, never retries |
| `portal_status` | no | portal status and sync (when the key's user sees it), the platform's `/health` checks, whether the storefront host answers — the hosts even when the portal shows the user nothing |
| `deploy_env_status` | no | an environment branch: head, platform, module counts, the theme artifact and the infra theme line (and whether they agree), the last workflow runs, open pull requests into it, `/health` |
| `deploy_new_env_plan` | no | a new environment's branch composed from a base branch: the base's released modules (or, with `modulesFrom`, those of any branch, another project's too, read only) bumped to the boot image's platform (container pins kept, known holds and exclusions applied, dependency minima checked), every package URL checked, the infra diff; a code |
| `deploy_new_env_create` | **yes** | creates the planned branch by its code — only if it does not exist and the environment's `/health` is Healthy, after checking the base files did not move; through `gh`, or the write token when `gh` cannot write |
| `deploy_change_plan` | no | add, set or remove released modules and/or point the theme at a vc-frontend-next release or zip on an existing branch: platform, dependencies, minima, dependants, package URLs; the diffs and a code |
| `deploy_change_pr` | **yes** | opens a pull request with the planned change into the environment branch, from a new `vc-start/<branch>-<time>` branch, refused if the branch moved since the plan; through `gh`, or the write token when `gh` cannot write; never merges |

The portal key goes only to `https://portal.virtocommerce.cloud`, and the read and write tokens only to
`https://api.github.com`, all constants; no input can point them elsewhere. Neither appears in a tool result,
an error or a log. Nothing pushes to an existing environment branch, merges, deletes a ref or force-updates
one: an existing branch changes only through a pull request a person merges, and the one direct write — a new
environment's branch — is refused when that branch exists. The project is `vcptcore` (`VIRTOCLOUD_PORTAL_PROJECT`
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

### Deploy repository rules the tools keep

- **A new branch = the base branch's tree plus one commit** changing exactly `infra/environments.yml`,
  `theme/artifact.json` and `backend/packages.json`. Pushed only once the environment is Healthy: a branch
  that lands during the portal's first sync leaves the workflows waiting ~16 minutes for it to give up.
- **Holds and exclusions.** Xapi stays at 3.1031.0 (and XCatalog with it) while AIDocumentProcessing is
  declared: 3.1032+ dropped the AutoMapper shim and the pod never gets ready. MFA is left out of a new
  environment: its admin login sends a code to a mailbox nobody reads.
- **One 404 rolls back the whole deploy**, every module: every package URL a plan adds or changes is checked
  for 200 first.
- **The theme lives in two places.** `theme/artifact.json` deploys it, and `infra/environments.yml` carries a
  `themes.FE` line that the next infra commit re-applies. A theme change that leaves them disagreeing says so.

### Not covered

Deleting or scaling an environment, bringing one to every latest release (`/qa-env-upgrade`), deploying a pull
request's build or a prerelease-container module (`/qa-deploy-pr`), and ArgoCD pod logs.
