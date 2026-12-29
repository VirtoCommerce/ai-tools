# ai-tools

Agentic QA system for the **Virto Commerce B2B e-commerce platform**.

> **Not a traditional `.spec.js` test suite.** Tests run as natural-language prompts through MCP servers — LLM-powered browser automation with AI agents that navigate, test, and report.

This repo hosts two things:

1. **The `ai-tools` Claude Code marketplace** ([`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json)) —
   each plugin versions and tags independently:
   - **[`vc-fix`](plugins/vc-fix/)** — self-contained bug lifecycle: filing, autonomous fixing,
     verification, monitoring, self-diagnostics. **The flagship offering** — see Quick Start below.
   - **[`vc-init`](plugins/vc-init/)** — project setup (`/project-init`): writes the deployment profile and keeps
     every GitHub / Azure DevOps / Jira token (and, if you choose, the test-user passwords) in `vc-secrets`, handed
     to a process only through the `$VC_RUN` bridge. **Install it first**; it installs on its own and pulls in
     `vc-secrets`. Every plugin that reads the profile depends on it.
   - **`vc-perf`** ([`plugins/vc-perf/`](plugins/vc-perf/)) — the three-layer performance loop (BenchmarkDotNet
     A/B → k6 load → dotnet-trace attribution → perf verdict → optimization PRs). Depends on `vc-init` + `vc-fix`;
     advisory only, never a CI gate.
   - **[`vc-test`](plugins/vc-test/)** (preview): one testing flow per ticket. It scores scenarios that hunt
     significant bugs, you approve them at one human point, and each gets its own agent; the run is costed per step.
     `/vc-test:init` sets which environments a run may write to. Depends on `vc-init` + `vc-fix`. Its QA command
     needs an ai-tools checkout until its skills move into the plugin.
   - **[`vc-secrets`](plugins/vc-secrets/)** — a launcher that resolves an MCP server's secrets per launch
     from the OS credential store or Azure Key Vault, so no client config holds a token. `vc-init` depends on it.
   - **[`vc-frontend`](plugins/vc-frontend/)** — for the storefront theme: brings upstream vc-frontend into a
     fork without losing the fork's look, and adds a storefront plugin to a backend module. Independent of the others.
   - **[`vc-loadtest`](plugins/vc-loadtest/)** (in development) — load testing, built stage by stage; today
     `/loadtest-init` sets a project up from an empty folder (repository, stand, admin login). Depends on `vc-init` + `vc-secrets`.
   - **[`vc-start`](plugins/vc-start/)** — runs a platform with your module inside a Claude Code cloud
     routine: a hook prepares the VM, a skill composes the routine that installs start-local 2.0. The cloud
     environment loads it. `/vc-start:cloud` creates a new VirtoCloud environment through the portal API
     and gives it its GitOps branch, and changes an existing one by a pull request; keys kept in vc-secrets. Depends on `vc-secrets`.
2. **The full `vc-qa` agent crew** (regression, BA analysis, the regression suites, the agent crew) — the source
   `vc-fix` was extracted from. It lives project-scoped under `.claude/` (auto-discovered on any
   clone, no plugin manifest) but is **not marketplace-installable**: not listed in the marketplace,
   not currently packaged as a plugin. Kept for direct-clone use and as the
   base for a future full-regression/BA offering — see [Full `vc-qa` Agent Crew](#full-vc-qa-agent-crew--direct-clone-only) below.

## Quick Start — `vc-init`, then the plugins you work with

```
/plugin marketplace add VirtoCommerce/ai-tools
/plugin install vc-init@ai-tools       # project setup (/project-init); pulls in vc-secrets
/plugin install vc-fix@ai-tools        # bug lifecycle
/plugin install vc-test@ai-tools       # one testing flow per ticket: /vc-test:qa-ticket (preview)
```

Restart Claude Code, then, in your deployment project, run (it installs the vc-secrets shim itself and writes
`VC_SECRETS` into the project's `.claude/settings.local.json` — nothing to add to `~/.claude/settings.json`):

```
/project-init
```

Every token is stored by you, in a terminal, with `node "<VC_SECRETS>" set <name>` — never typed into the chat
and never written to a file. Full flow: [`plugins/vc-init/README.md`](plugins/vc-init/README.md).

It asks for an env name (any: `qa`, `staging`, `client_eu`…), the bug tracker (Jira or Azure Boards), the code
host (GitHub or Azure Repos), auth per axis (PAT recommended), where test-account passwords live
(`test-accounts.local.json`, recommended, or vc-secrets; separately for admins and storefront users) and the stand's
URLs and logins — then derives the rest (native-platform vs client project, fork account) from your token + a live
repo scan, and writes `project-profile.json`, `.env.<env>`, `.env.test-env` (the default env), `.env.local` (the
tracker connection), `test-accounts.local.json` (every test account's login and password, per env), `.mcp.json` and
the vc-secrets declarations. That profile routes every `/qa-fix` to the right repo and tracker. Restart Claude Code
when it finishes.

**Day-2 modes** skip the interview:

```
/project-init --add-env   # add another environment (URLs + per-env passwords) to an onboarded project
/project-init --add-user  # add another storefront user or admin to an env
/project-init --check     # reconcile the profile after a plugin upgrade, move stray tokens into vc-secrets, verify
```

`--add-env` reuses the project's tracker/host and only adds a new `.env.<name>` + its per-env creds
(a second QA env, staging, a customer's second site); a different tracker or code host is a
different *project*, not an environment. `/project-init --check` is also the quickest health check of a setup.

Then try:

```
/qa-bug <description>        # Reproduce, document, optionally file a bug
/qa-fix VCST-1234            # Autonomous fix of an already-filed bug — never auto-merges
/qa-verify-fix VCST-1234     # Verify a fix, transition the ticket
/qa-monitoring both          # Query App Insights, dedup, triage, live-repro, report
```

Full plugin docs: **[`plugins/vc-fix/README.md`](plugins/vc-fix/README.md)** (agent/command/skill
inventory, self-containment rationale, gate ladder reference). The other plugins install the same way
(`/plugin install vc-perf@ai-tools`, `/plugin install vc-frontend@ai-tools`, `/plugin install vc-loadtest@ai-tools`);
`vc-secrets` and `vc-frontend` are described normatively in [`plugins/vc-secrets/README.md`](plugins/vc-secrets/README.md)
and [`plugins/vc-frontend/README.md`](plugins/vc-frontend/README.md).

---

## Full `vc-qa` Agent Crew — direct clone only

> Everything below this point documents the **full `vc-qa` agent crew** — regression orchestration,
> BA analysis, Storybook/a11y, the CSV suites and the agent crew. It is **not** the `vc-fix` plugin above:
> it is **not marketplace-installable**, and only usable by cloning this repo directly. If you just
> want the bug-lifecycle plugin, stop here and use Quick Start above instead.

### Install (direct clone)

```bash
git clone https://github.com/VirtoCommerce/ai-tools && cd ai-tools
npm install
npx playwright install chromium firefox   # Edge uses the system msedge channel
```

Then, in Claude Code in that folder: install the plugins as in Quick Start (`vc-init` first, then `vc-fix` and
`vc-test` — the tracked `.claude/settings.json` enables them, installing is per machine) → restart →
`/project-init` → `npm run kb:install` (puts the `kb` knowledge-base server back into the `.mcp.json` that
`/project-init` just wrote) → restart → `/project-init --check`. Reading the kb needs no token; writing to it needs
push access to `VirtoCommerce/vc-knowledge` (the `GITHUB_TOKEN` in vc-secrets, else in `.env.local`). Step by step:
[`docs/onboarding.md`](docs/onboarding.md) §VC QA team quick start. New here? Start at
[`.claude/ROUTING.md`](.claude/ROUTING.md).

Without `.env.test-env` the default `TEST_ENV` is `vcst`. Switch with `TEST_ENV=vcptcore npm run env:check` or `TEST_ENV=virtostart …`, or set a
per-checkout default in a gitignored `.env.test-env` (`TEST_ENV=vcptcore_dev`). **Several envs at once:** a command's env
argument binds one Claude Code session only (`/qa-test VCST-1234 vcptcore_dev`, or `npm run env:use -- vcptcore_dev`), so
two sessions in one checkout run two envs without editing a shared file. Order: `TEST_ENV` → the session's binding →
`.env.test-env` → `vcst`. The browser lanes already hold every env's passwords, so switching env needs no lane change (`.claude/knowledge/execution/browser-lanes.md`).
**Envs outside the repo:** `QA_ENV_PATH` in `.env.local` lists folders whose `.env.<env>` files are envs too — a ticket's own
stand, cloud stands — and beat the repo's key by key; `PASSWORDS=master` in a stand's file signs every test account in with
one password, `MASTER_PASSWORD` — the `master` of `test-accounts.local.json` (`.claude/knowledge/execution/run-env.md`).

> **New deployment or new customer?** Run **`/project-init`** (vc-init) in Claude Code instead of hand-writing the files below. It asks only what shapes config (env name, bug tracker — Jira or Azure Boards, code host — GitHub or Azure Repos, auth per axis, where test-user passwords live) and **derives** the rest (native-platform vs client project, client org, fork account) from your token + a live repo scan, then writes `project-profile.json` + `.env.<env>` + `.env.test-env` + `.env.local` + `.mcp.json`, keeps every plugin token in `vc-secrets`, and verifies access. That profile is what routes each `/qa-fix` to the right repo (client custom code vs native VirtoCommerce platform) and the right tracker.

### Prerequisites

- **Node.js 18+**, **Git**, **GitHub CLI** (`gh`), and Claude Code (desktop app, CLI, or an IDE extension: VS Code + [extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), Cursor, Windsurf).
- From your team lead: **QA env credentials** (URLs + admin/test users), a **GitHub PAT** and **Jira** access (both stored in vc-secrets by `/project-init`), **payment test cards**; an **Anthropic API key** only for the headless `ci/` pipelines. BrowserStack is optional.

### Configuration

#### 1. Environment variables (layered loader, keyed by `TEST_ENV`)

Files load in order; later overrides earlier:

| File | Tracked | Purpose |
|------|---------|---------|
| `.env.defaults` | git | Cross-env constants (sandbox cards, Builder.io) |
| `.env.${TEST_ENV}` | git | Per-env URLs/IDs (`.env.vcst`, `.env.vcptcore`, `.env.virtostart`, …) — no secrets |
| `.env.local` | **gitignored** | Machine-local values — create this locally (the repo scripts' API tokens, `QA_ENV_PATH`) |
| `.env.<env>` in a `QA_ENV_PATH` folder | outside the repo | A stand that belongs to a ticket or a machine — the same file; it beats the repo's key by key |
| `test-accounts.local.json` | **gitignored** | Every test account's login and password, every env (`accounts` — login and password side by side — and `shared`, top level and per `envs.<env>`), plus `master` — the one password of every `PASSWORDS=master` stand. Shape: [`templates/test-accounts.example.json`](templates/test-accounts.example.json); `npm run creds:check` lists what is missing (names only), `npm run creds:migrate` moves old credential files into it. Tokens never go here (vc-secrets) |

Validate with `npm run env:check` (it prints which variables are set, empty and required). Variable *names* are stable across envs — only values differ. In code: `import './config.js'` (or `loadEnv()` from `scripts/lib/load-env.mjs` for a script that must run without the CORE variables), then read `process.env.X` (ES modules — always `.js`).

`.env.local` for this repo's own scripts — the plugins never read a token from it (theirs live in vc-secrets), but the deploy / hotfix / bundle-check scripts read `GIT_TOKEN`:

```env
GIT_TOKEN=ghp_...         # read-only PAT for the repo's GitHub scripts
QA_ENV_PATH=...           # optional: folders whose .env.<env> files are envs too
```

Test-account logins and passwords (`ADMIN` / `ADMIN_PASSWORD`, `USER_EMAIL` / `USER_PASSWORD`, …) do not go here: they are in `test-accounts.local.json`. **Get the team's copy from its secret store and put it at the repo root** — the whole team works from the same file; coming from old `.env.local` / `.env.playwright.*` passwords, `npm run creds:migrate` (then `-- --apply`) moves them in. Check it with `npm run creds:check -- <env>` (names the gaps) and `npm run creds:verify -- <env>` (signs each account in). Working with the store: [`.claude/knowledge/execution/test-accounts.md`](.claude/knowledge/execution/test-accounts.md).

Safe non-prod defaults ship in [`templates/.env.local.template`](templates/.env.local.template). App Insights monitoring vars (`APPINSIGHTS_APP_ID_*`, `APPINSIGHTS_RESOURCE_*`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP`) are committed in `.env.${TEST_ENV}` — no secrets needed.

#### 2. `.mcp.json` (gitignored — `/project-init` writes it; the shape below is for reference, a fuller example is [`templates/.mcp.json.example`](templates/.mcp.json.example). With test-user passwords in vc-secrets, each lane is instead `node ${VC_RUN} playwright <lane>`: [`plugins/vc-init/README.md`](plugins/vc-init/README.md))

```json
{
  "mcpServers": {
    "playwright-chrome":  { "type": "stdio", "command": "cmd", "args": ["/c", "npx", "-y", "-p", "@playwright/mcp@<pinned>", "node", "scripts/lanes/playwright-lane.mjs", "playwright-chrome", "@playwright/mcp@<pinned>", "--config", "config/mcp-playwright-chrome.config.json"] },
    "playwright-firefox": { "type": "stdio", "command": "cmd", "args": ["/c", "npx", "-y", "-p", "@playwright/mcp@<pinned>", "node", "scripts/lanes/playwright-lane.mjs", "playwright-firefox", "@playwright/mcp@<pinned>", "--config", "config/mcp-playwright-firefox.config.json"] },
    "playwright-edge":    { "type": "stdio", "command": "cmd", "args": ["/c", "npx", "-y", "-p", "@playwright/mcp@<pinned>", "node", "scripts/lanes/playwright-lane.mjs", "playwright-edge", "@playwright/mcp@<pinned>", "--config", "config/mcp-playwright-edge.config.json"] }
  }
}
```

> **Pin `@playwright/mcp` to an exact version** — never `@latest`: the Firefox lane's click capability depends on the
> server binary that reads its config ([`.claude/rules/agents.md`](.claude/rules/agents.md)). `/project-init` writes
> the file for you, including `github` (its token from vc-secrets); the optional `playwright-mobile` lane is added by
> hand from `config/mcp-playwright-mobile.config.json`; the **`kb`** server (the observed-behaviour
> knowledge base) is merged in automatically by a tracked `SessionStart` hook — `npm run kb:install` is the manual fallback.
> **macOS/Linux:** drop `"command": "cmd"` and the `"/c"` arg — use `"command": "npx"` with the remaining args.
> **WebKit is not supported on Windows** — use Chromium, Firefox, or Edge. **Restart the IDE after any `.mcp.json` change.**

Optional user/IDE-level MCP servers (not in `.mcp.json`): Chrome DevTools, **Azure** (App Insights for `/qa-monitoring` — authenticate with `az login` / AAD), Atlassian (JIRA), Figma, Microsoft Learn, VirtoOZ. Full server table: [`.claude/knowledge/execution/browser-lanes.md`](.claude/knowledge/execution/browser-lanes.md).

#### 3. Verify

```bash
npm run env:check       # SET/EMPTY report — fails if required vars missing
```

Then in Claude Code: `/project-init --check` (profile, every credential, readiness table), and before work against a
stand `/preflight` (`npm run preflight`: env health, deployed build, MCP availability).

**Common issues:** restart Claude Code after `.mcp.json` edits · close all Chrome windows before `playwright-chrome` (user-data-dir conflict) · `Browser "chromium" is not installed` / `Executable doesn't exist` → `npx playwright install chromium firefox`, and keep `@playwright/mcp` pinned in `.mcp.json` · a typed password name lands in the field as text → restart, then `/project-init --check`.

### How Testing Works

Two pipelines:

1. **Interactive MCP-driven** (primary) — tell Claude Code what to test: `/qa-smoke storefront`, `/qa-test VCST-1234` (one ticket key; its approved strategy decides how deep the run goes), `/vc-test:qa-ticket VCST-1234`, `Use qa-frontend-expert to verify checkout`. Real browser via Playwright MCP → HAR/screenshots/console → reports.
2. **Monitoring** (`/qa-monitoring`) + **auto-fix** (`/qa-fix`) — App Insights triage / bug-fix-to-PR (gate ladder G0–G7, never auto-merges).

> Regressions run interactively (`/qa-regression`); there is no headless runner. `ci/` holds only the shared planning
> library and the App Insights probes. `gates.yml` (incl. `npm run context:check`) and `unit-tests.yml` run on every PR.

### Commands, Skills & Agents

Start at **[`.claude/ROUTING.md`](.claude/ROUTING.md)** — "I want to… → use…". Full argument reference: each command and skill file's own frontmatter (`description` + `argument-hint`), which the harness renders as the `/` menu.

- **Slash commands** (`ls .claude/commands` for the current set; the bug-lifecycle ones — `/qa-bug`, `/qa-fix`, `/qa-verify-fix`, `/qa-monitoring`, `/qa-env-check`, `/vc-self-check`, `/vc-feedback` — come from the `vc-fix` plugin, `/project-init` from `vc-init`, `/vc-test:qa-ticket` and `/vc-test:init` from `vc-test`) — `/qa-smoke`, `/qa-test`, `/qa-regression`, `/qa-triage-results`, `/qa-exploratory`, `/qa-test-lifecycle`, `/qa-test-plan`, `/qa-domain-map`, `/qa-seed-data`, `/qa-deploy-pr`, `/qa-bundle-check`, `/qa-hotfix`, `/qa-hotfix-check`, `/qa-design`, `/qa-local-env`, `/qa-onboarding`, `/ba-analyze`, `/code-review-full`, …
- **Skills** in [`skills/`](.claude/skills) — one `skills/<name>/SKILL.md` each, category as a `[Tag]` in the description; see [skills/README.md](.claude/skills/README.md) for how the counts are derived.
- **Agents** in [`agents/`](.claude/agents) across QA and BA teams; the Developers team ships in `plugins/vc-fix/agents/` — roster in [`.claude/rules/agents.md`](.claude/rules/agents.md). Each parallel agent uses its own browser. Max 3 concurrent browser agents.

Use an agent by name: `Use the qa-backend-expert to test the Platform API`.

### Key npm Commands

```bash
npm run env:check          # Validate env vars (active TEST_ENV)
npm run regression:plan -- smoke   # Resolve a selection to its suites (critical / frontend / backend / full)
npm run seed[:minimal|:catalog|:full|:teardown]   # Test-data seeding (repo seed scripts; per-domain seed:<name>)
npm run graphql:validate   # Run GraphQL fixtures  ·  schema:check (drift gate)
npm run suites:lint        # Manifest selections in sync; prints suite + case totals
npm run context:check      # Docs/prompt budget + dangling-reference gate (runs on every PR)
npm run kb -- ask "<q>"    # Ask the observed-behaviour knowledge base
```

Full list: `package.json`.

### Repository Structure

`vc-qa`'s component dirs (`agents/`, `skills/`, `commands/`, `hooks/`, `knowledge/`) are
**project-scoped under `.claude/`** — Claude Code auto-discovers them in this repo with no plugin
manifest (the old `.claude-plugin/plugin.json` was deleted). The plugins keep their own copies under
`plugins/<name>/`. Full map: [`INDEX.md`](INDEX.md).

```
ai-tools/
├── CLAUDE.md             # Claude Code project instructions
├── .claude-plugin/       # marketplace.json ONLY (lists the plugins under plugins/)
├── plugins/
│   ├── vc-fix/           # self-contained bug-lifecycle plugin (own agents/skills/commands + own copies
│   │                     #   of knowledge/, .claude/rules/, scripts/, config.js)
│   ├── vc-init/          # project setup: /project-init, the profile, the $VC_RUN bridge (depends on vc-secrets)
│   ├── vc-perf/          # performance loop (depends on vc-init + vc-fix)
│   ├── vc-test/          # testing flow per ticket (preview; depends on vc-init + vc-fix)
│   ├── vc-secrets/       # secrets launcher
│   ├── vc-frontend/      # theme-fork upstream merges, storefront plugins
│   ├── vc-loadtest/      # load testing, in development (depends on vc-init + vc-secrets)
│   └── vc-start/         # a platform in a Claude Code cloud routine; new VirtoCloud environments (needs vc-secrets)
├── .claude/              # PROJECT-SCOPED vc-qa surface (auto-discovered — no plugin manifest)
│   ├── agents/           #   agents, flat *.md (QA / BA) — no subfolders
│   ├── skills/           #   skills, each skills/<name>/SKILL.md ([Category] tag in the description)
│   ├── commands/         #   slash commands, flat *.md (the / menu is the inventory)
│   ├── hooks/            #   hook scripts registered by the tracked .claude/settings.json
│   ├── knowledge/        #   shared reference files (api/ oracles/ execution/ domain/ …) + agents/ team instructions
│   ├── rules/            #   the always-loaded tier: agents, regression, reports, test-data
│   ├── templates/        #   test-model, dispatch and summary / mind-map / data-model schemas
│   ├── architecture/     #   TIER.md classification
│   └── ROUTING.md        #   "New here?" entry point
├── config/               # vc-qa: Playwright browser configs + test-suites.json manifest
├── ci/                   # shared regression planning library + App Insights probes (tracked)
├── vc/shared/            # vc-qa: VC internal shared data (sprint plans, prompt templates, workshop) — customers ignore
├── regression/suites/    # vc-qa: CSV suites under Frontend/ + Backend/, module-aligned dirs (`npm run suites:lint` prints the totals)
├── test-data/            # vc-qa: Alias registry + CSV fixtures
├── reports/              # vc-qa: Bug, regression, ticket, BA reports
├── scripts/              # vc-qa: Resolvers, GraphQL runner, seeders, deploy, kb, sync/lint utilities
├── docs/                 # onboarding, distribution, release process, decisions/
└── config.js             # vc-qa: Layered env loader (TEST_ENV-keyed)
```

**Gitignored:** `.env`, `.env.local`, `test-accounts.local.json`, `.mcp.json`, `results/`, `.newman-run/`, `.fix-workspace/`, `.vc-fix/`, `project-profile.json`, `.claude/settings.local.json`. (`ci/` and `.github/` are tracked and ship.) `.claude/settings.json` is tracked — the shared project config (hooks + `enabledPlugins`).

### Regression Suites

CSV suites in enriched agent-native format, organized under `Frontend/<module>/` and `Backend/<module>/`. **Authoritative definitions + selection groups live in [`config/test-suites.json`](config/test-suites.json)** (groups: `smoke`, `critical`, `frontend`, `backend`, `sprint`, `full`, plus module/feature-aligned groups like `catalog`, `orders`, `returns`, `b2b`, `payment`, `loyalty`, `sales-rep` — `npm run regression:plan -- <name>` resolves one). Per-module index: [`regression/suites/README.md`](regression/suites/README.md).

Priority is per suite — the `priority` field in the manifest, shown beside every suite in the [per-module index](regression/suites/README.md). The `critical` selection is a curated subset of the P0 suites, not all of them: `npm run regression:plan -- critical` lists it.

Authoring guides: browser-mode tags ([`test-runner-tags.md`](.claude/knowledge/execution/test-runner-tags.md)) · GraphQL ([`graphql-test-cases-runner.md`](.claude/knowledge/api/graphql-test-cases-runner.md)) · test data ([`.claude/rules/test-data.md`](.claude/rules/test-data.md)) · cases that catch bugs ([`cases-that-catch-bugs.md`](.claude/knowledge/execution/cases-that-catch-bugs.md)).

### Notes

- **Payment flow:** CyberSource, Skyflow, and Authorize.Net render the card form directly on the cart page (`allowCartPayment=true`). Datatrans is the only redirect processor — "Place Order" → `/checkout/payment`.
- **Browsers:** Chrome (`playwright-chrome`, primary), Edge (`playwright-edge`), Firefox (`playwright-firefox`, click-capable since 2026-09-08). Safari/WebKit not on Windows — use BrowserStack. Theme: **Coffee** (only Coffee passes a11y). Comms: **Microsoft Teams**.

## Resources

- [Playwright MCP](https://github.com/microsoft/playwright-mcp) · [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk) · [Virto Commerce Docs](https://docs.virtocommerce.org/)
- Internal reference: [`.claude/ROUTING.md`](.claude/ROUTING.md), [`.claude/rules/`](.claude/rules/), [`CLAUDE.md`](CLAUDE.md), [`INDEX.md`](INDEX.md)
