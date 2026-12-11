# Claude Code cloud routines — capabilities and limits

> **Research preview:** behavior, limits and the API change; re-verify a row before relying on it.
> Verified 2026-11-21 against the official docs and probes in cloud routines; rows 2, 12 and 15 against the docs 2026-11-23.

A routine is a saved config (prompt, repositories, environment, connectors, triggers) that runs on
Anthropic's cloud. Each fire is a **fresh, isolated session** with zero prior context. How-to (create /
list / update / run): the built-in **`/schedule`**.

**Source legend:** 📄 official docs · 🧪 probed in a cloud routine · 👤 owner observation

| # | Area | Finding | Src |
|---|------|---------|-----|
| 1 | **Checkout** | Each repository is cloned from its default branch, **on the branch**, tracking its remote. Anything the run reads must be committed and pushed. A file rewritten at session start (Serena's `.serena/project.yml`) makes `git checkout` of another branch abort — use `git worktree add --detach`. | 📄🧪 |
| 2 | **Branch push** | Claude pushes to a `claude/`-prefixed branch unless the prompt names another. The git proxy restricts no branch: protect the default branch with GitHub branch protection or rulesets — a rule the connected GitHub account can bypass doesn't block the push. Unprobed (a probe would push). | 📄 |
| 3 | **Permissions** | No approval prompts, apart from reading someone else's artifact. The repo's `.claude/settings.json` `deny` rules are enforced; other tools run — `Agent` and `Artifact` run under `preset:default`; `allowed_tools` gates no tool. **A hook's `ask` stalls the run** in `requires_action` until a human approves, then the run resumes. Repo hooks, permission rules and `.mcp.json` load only in a **single-repo** session. | 📄🧪 |
| 4 | **Multi-agent** | `Agent` (a real subagent) and `Workflow` (`parallel(...)` fan-out) run on Sonnet and Opus. `Task*` tools are a to-do list, not a spawner. Both are core tools, absent from `ToolSearch` — only invoking one proves it. | 🧪 |
| 5 | **MCP** | A committed `.mcp.json` server starts if its binary exists (the environment's setup script installs it). Connector attachment is `/schedule`'s; Claude may use any connector tool, writes included, without asking; connector traffic needs no allowlist entry; org-admin connectors reach a run even with `clear_mcp_connections: true`. | 📄🧪👤 |
| 6 | **Plugins** | Repo `enabledPlugins` installs nothing, and account plugin sync is slow and nondeterministic — treat every plugin as absent unless the environment loads it. A setup script that clones plugin repos for `CLAUDE_CODE_PLUGIN_DIRS` loads their skills, agents and hooks at startup; that list must track `enabledPlugins`, nothing syncs the two. `claude plugin install` works in the setup script; in-session it reaches child processes only. | 📄🧪 |
| 7 | **Network** | **None**, **Limited** or **Full**. Limited = the default allowlist (package registries, GitHub, cloud SDKs) while **Allow package managers** is checked, plus your **Allowed domains** (`*.x` matches subdomains, not `x`). Other hosts get `403` from the agent proxy. Team/Enterprise **Owners** create **org-shared environments** (claude.ai/admin-settings > Cloud environments). | 📄🧪 |
| 8 | **Environment** | Root on Ubuntu 24.04, 4 vCPU, 15 GB RAM, 30 GB disk. **Setup script:** env vars unset while it runs; a non-zero exit fails the session start; snapshot reused until the script or allowlist changes or ~7 days pass, not cached past ~5 min. The snapshot keeps files, **not processes**: start `dockerd` per session. memlock 8 MiB and nofile 20,000, unraisable (no `CAP_SYS_RESOURCE`). Foreground `sleep` is blocked; a background task plus end of turn is safe (the run resumes on its notification). Working dir `/workspace/<repo>` (a multi-repo session: `/workspace`, above the clones), `$HOME=/root`. | 📄🧪 |
| 9 | **GitHub proxy** | The API answers only for repos **attached** to the session (sources, or mid-session `mcp__claude-code-remote__add_repo`, `access: push`, same owner as the sources); others, and their `archive/<ref>.zip`, get `403 GitHub access to this repository is not enabled`. `git clone` and `raw.githubusercontent.com` of public repos work. `GITHUB_TOKEN` / `GH_TOKEN` hold a proxy placeholder that `raw.githubusercontent.com` answers with 404 (vc-build) — run such tools under `env -u GITHUB_TOKEN -u GH_TOKEN`. | 📄🧪 |
| 10 | **TLS inside containers** | The agent proxy intercepts TLS with its own CA (`/root/.ccr/ca-bundle.crt`). The VM trusts it; containers don't — their outbound HTTPS fails with `UntrustedRoot` until the bundle is mounted and `SSL_CERT_FILE` points at it. | 🧪 |
| 11 | **Artifact** | Publishes with no prompt; artifacts start **private**. Reading someone else's artifact always asks. Commit the generated file too, for durability. | 📄🧪 |
| 12 | **Triggers** | Combinable on one routine: **Schedule** (cron), **API** (`/fire` + per-routine bearer token), **GitHub** (pull request / release events, filtered). `/schedule` (alias `/routines`) does create / list / update / run and adds Schedule and GitHub triggers; API triggers are web-only (claude.ai/code/routines). CLI-created routines may not show on the owner's web page — check the browser's account and org against `/status`. | 📄🧪 |
| 13 | **Schedule** | Runs may start a few minutes late (consistent per-routine stagger). Cron and one-off rules: `/schedule`. | 📄 |
| 14 | **Follow-ups** | `claude -p "<prompt>" --cloud <session id or URL>` queues a prompt into a finished run, no Remote Control needed. The VM restarts on the same disk: files, Docker images and volumes stay, processes don't, allowlist changes apply. Read a run with `get_run_log`, which truncates each message at ~2,000 characters. A follow-up resends the whole history: once a model safeguard flags a turn, every later follow-up fails — continue in a new routine. | 📄🧪 |
| 15 | **Usage caps** | Normal subscription usage, not a separate pool. Scheduled runs, one-offs included: **100/hour per account** (excess waits). Run now, API fires and re-arming a one-off: **30/hour per routine**, shared, plus 100/hour per account each for run now and API fires (excess fails). GitHub events: hourly caps per routine and account (excess dropped). No daily cap documented. | 📄 |
| 16 | **Identity** | Pushes and connector actions use **your** linked accounts; commits are authored **`Claude <noreply@anthropic.com>`** and signed. Routines are **personal**; Team/Enterprise Owners can disable them org-wide. | 📄🧪 |
| 17 | **Model** | Per-routine model, used on every run; request higher effort in the prompt. | 📄🧪 |
| 18 | **Lifecycle** | `/schedule` is unavailable under Console-API-key or Bedrock/Vertex auth, inside a web session, or with telemetry-disabling env vars. | 📄 |
| 19 | **Green ≠ success** | Green means no *infrastructure* error. Blocked hosts, missing connector tools and task failures show only in the transcript — always open it. A skipped or refused fire leaves no entry in `list_runs` — check the routine with `get`. | 📄 |

## References

- [Automate work with routines](https://code.claude.com/docs/en/routines)
- [Use Claude Code in the cloud](https://code.claude.com/docs/en/claude-code-on-the-web) · [Cloud environments](https://code.claude.com/docs/en/cloud-environments)
