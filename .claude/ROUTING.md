# Routing Guide — When to Use What

Quick decision tree for the project-scoped `vc-qa` surface under `.claude/` — commands, skills and
agents auto-discovered in this repo with no plugin manifest (`ls .claude/{commands,skills,agents}` for the
live counts; they are never transcribed here — `CLAUDE.md` §Where the rules live).

**Standing up a deployment?** `/project-init` → `/qa-env-check` → `/qa-smoke`.
**New to the repo, already configured?** `/qa-onboarding` → `/qa-env-check` → `/qa-smoke`.

> **The bug-lifecycle commands come from the `vc-fix` plugin, not from `.claude/commands/`** (and `/project-init` from the `vc-init` plugin, which vc-fix installs with it): `/qa-env-check`, `/qa-bug`, `/qa-fix`, `/qa-verify-fix`, `/qa-monitoring`, `/vc-self-check`, `/vc-feedback` live in `plugins/vc-fix/commands/` and appear in the `/` menu once the plugin is installed (`/plugin install vc-fix@ai-tools`; the team has it enabled at user level). The `.claude/` copies were removed on 2026-09-08 — they were the older Jira-only versions and had silently forked from the tracker-agnostic plugin (audit D1); the plugin copy is the only copy now.

> This file is an INDEX, not a contract. Where a decision has a single source of truth, it is named
> in §Single Sources of Truth below — read that file, don't re-derive the rule from this table.

## By Action

| I want to... | Use | Type |
|--------------|-----|------|
| **Stand the tooling up on a new machine / customer** | `/project-init` (`--check` to reconcile + verify) | Command |
| **Onboard as a new user** | `/qa-onboarding [env\|smoke\|tour\|troubleshoot]` | Command |
| **Check environment health** | `/qa-env-check [vars\|endpoints\|mcp\|env]` | Command |
| **See QA dashboard** | `/qa-status [run\|jira\|env]` | Command |
| **Run smoke tests** | `/qa-smoke [storefront\|admin]` | Command |
| **Run regression suites** | `/qa-regression [smoke\|critical\|sprint\|full\|frontend\|backend\|IDs] [--cases <tier>] [--also-ids <ids>] [--no-plan]` | Command |
| **Triage a finished regression run's failures** | `/qa-triage-results [RUN_ID\|latest] [--fix] [--verify]` | Command |
| **Plan any regression — a sprint or a stable bundle** (split into waves for several QA) | `/qa-test-plan <sprint> \| stable <N> [--ref <branch>] [--ticket <KEY>] [--no-waves]` | Command |
| **Run any regression, then triage and publish it** (one-off, or one wave of a sprint or stable-bundle regression) | `/qa-run <selection> \| sprint:<XX-YY> <wave> \| stable:<N> <wave> [--claim\|--continue\|--handover]` · `sprint:<XX-YY> status` · `stable:<N> status` | Command |
| **Test a ticket** (context → approved strategy → only the artifacts it marks RUN: checklist ‖ exploratory ‖ visual ‖ regression of existing cases → triage → investigate → bugs → verdict, one comment) | `/qa-test <ticket-key> [<env>] [--yes] [--dry-run]` | Command |
| **Run an exploratory session** | `/qa-exploratory [sprint\|sprint:XX-YY\|checkout\|catalog\|B2B\|mobile\|new]` | Command |
| **File or investigate a bug** | `/qa-bug description \| <ticket-key> \| screenshot` | Command |
| **Pick up bugs reported in Teams chats** (classify → dedup against Jira → file + label for `/qa-fix`) | `/qa-teams-watch [--since=HOURS] [--dry-run] [--chats=<id>,…]` | Command |
| **Autonomously fix a filed bug** | `/qa-fix VCST-XXXX` | Command |
| **Verify a bug fix** | `/qa-verify-fix VCST-XXXX` | Command |
| **Post a finished run's result comment + report page** | `/qa-report <TICKET \| RUN_ID>` (`vc-fix` plugin skill) | Skill |
| **Deploy a PR's prerelease artifacts to a test env** | `/qa-deploy-pr <ticket-key> [--apply] [--verify]` | Command |
| **Upgrade an env to the latest released modules + platform** | `/qa-env-upgrade <env>` | Skill |
| **Check a stable bundle for missed hotfixes** | `/qa-bundle-check vN \| <package.json-url>` | Command |
| **Release a hotfix into stable bundles** | `/qa-hotfix VCST-XXXX [bundles] [--dry-run]` | Command |
| **Deliver a released hotfix onto the deployed envs** | `/qa-hotfix-check VCST-XXXX [--envs=…] [--dry-run]` | Command |
| **Monitor live errors (App Insights)** | `/qa-monitoring [frontend\|backend\|both] [--since=MIN] [--dry-run]` | Command |
| **Measure backend work per request / prove a perf change** | `/qa-perf-measure <ticket-key> \| <surface> [--ab a:b] [--scale] [--load]` | Command |
| **Audit component/page design + UX + design spec** | `/qa-design component \| page \| flow [--storefront-only] [--design <project>]` | Command |
| **Spin up a local VC stack** | `/qa-local-env [VCST-XXXX] [postgres\|mysql\|sqlserver]` | Command |
| **Full test-case lifecycle (sync → … → promote)** | `/qa-test-lifecycle suite <ID> \| domain <name> \| PR <owner/repo>#N \| module <name> \| diff \| changelog <ver> \| promote VCST-XXXX` | Command |
| **Build a sprint test plan** | `/qa-test-plan SprintXX-YY \| current \| last` | Command |
| **Generate coverage at scale** | `/qa-coverage-gap [analyze \| generate \| validate \| full \| domain <name> \| suite <ID>]` — run per domain | Skill |
| **Seed / teardown test data** | `/qa-seed-data [bootstrap\|minimal\|catalog\|b2b\|pricing\|inventory\|loyalty\|promotions\|bopis\|configurable\|users\|full\|teardown]` | Command |
| **Review an oracle (BL: sync from human sources · ECL: docs+live+source)** | `/qa-review-oracles [bl\|ecl\|all] <scope> [--dry-run]` (alias `/qa-review-bl`) | Command |
| **Refresh the storefront sitemap knowledge file** | `/qa-sitemap [--check] [--no-browser]` | Command |
| **Review THIS repo's own code diff** | `/code-review-full [branch \| SHA \| PR \| path]` (or the harness's own `/code-review`, `/security-review`, `/simplify`) | Command |
| **Review a PR in `vc-platform` or a `vc-module-*` repo** (backward compatibility of the NuGet surface first) | `/review-pr-virto` — asks for repo, PR number and local clone | Skill |
| **Review a PR that changes GitHub Actions** (`VirtoCommerce/.github` workflows, actions, module templates, or a repo's own `.github/workflows/` — untrusted input vs secrets first, then the contract for consumers; GitHub only, not Azure DevOps) | `/review-pr-gh-workflow <repo> <pr> [<clone>]` | Skill |
| **Self-diagnose the plugin from session telemetry** | `/vc-self-check [latest \| <session-id>] \| deliver` | Command |
| **Review / heal / improve a skill, command or agent prompt** | `/prompt-review <name \| path \| changed \| all> [--fix] [--improve] [--dry-run]` | Skill |
| **Check the stand is fit before testing or analysing against it** (env health, declared vs deployed build, MCP availability) | `/preflight <ticket \| exploratory \| lifecycle \| domain-map \| ba> [--ticket KEY] [--components A,B] [--expect Module.Id@version]` (CLI: `npm run preflight`) | Skill |
| **Run business analysis** | `/ba-analyze [full\|flows\|api\|docs\|stories\|ui\|module <name>]` | Command |
| **Generate or review user stories** | `/ba-analyze stories <feature> \| stories --review VCST-XXXX` | Command |
| **Get a test checklist for a domain** | `/qa-checklist domain \| feature \| VCST-XXXX [--from-model] \| new <domain> \| admin <module>` | Skill |
| **Generate test cases** | `/qa-test-cases-generator VCST-XXXX \| domain \| suite ID \| migrate <suite>` | Skill |
| **Map a domain (actors, value chain, surfaces per layer, coverage shape)** | `/qa-domain-map <domain-slug> [--refresh]` | Command |
| **Ask what the platform was OBSERVED to do** | `mcp__kb__kb_ask` (fallback `npm run kb -- ask "<q>"`) — rule: `CLAUDE.md` §Essential Rules → *Product context* | MCP / CLI |
| **Report on the knowledge base itself** (what was asked, what it could not answer) | `/kb-report` | Skill |
| **Settle a disputed knowledge-base entry** (live investigation, verdict as a reviewed PR on the base) | `/kb-judge <KB-id> \| cluster <KB-id> \| next` | Skill |
| **Settle disputes unattended, in batches** (the prompt of a scheduled task: one `judge/batch-*` PR per run) | `/kb-judge-routine [--dry-run]` | Command |
| **Build a ticket's test model (fault model) on its own** | `/qa-test-model <ticket-key> [--context <file>]` | Skill |
| **Choose a ticket's test strategy before running anything** (risks, mix, technique + oracle per risk, artifacts, criteria; one approval) | `/vc-test:qa-test-strategy <ticket-key> [--domain <slug>] [--yes]` | Skill (vc-test) |
| **Model how a domain behaves (behaviour graph, stable ids, evidence)** | `/qa-test-mind-map build \| update \| audit <domain-slug>` | Skill |
| **Declare the data state each behaviour needs / seed one profile** | `/qa-test-data-model build \| update \| audit <domain-slug>` · `/qa-seed-data --profile <id>` | Skill |
| **Design the test-data combinations a feature needs** | `/qa-generate-data <feature \| flow \| VCST-XXXX>` | Skill |
| **Analyze test coverage gaps** | `/qa-coverage-gap analyze \| generate \| validate \| full \| domain <name> \| suite <ID>` | Skill |
| **Review test-case quality / triangulate staleness** | `/qa-review-tests suite <ID> \| file <path> \| diff \| --triangulate \| --fix` | Skill |
| **Create Postman collections** | `/qa-postman create <purpose> \| env <profile> \| verify <collection>` | Skill |
| **Document a tested ticket** (What's new · How to set it up · How it works, one Jira comment, a Motion film) | `/qa-docs <TICKET>[,<TICKET>…] \| --epic <KEY> \| --jql "<q>" [--video]` (a set: a film per ticket or one for the set) · `/qa-docs release --sprint <S> \| --version <V>` | Skill |
| **Show a sprint's key stories** — release notes, a Slides deck (editable in PowerPoint) and/or a short film, from real stand frames | `/qa-docs <sprint> [--notes] [--slides] [--film]` | Skill |
| **Bring a ticket's change into the docs site** — every vc-docs page it touches, house style, numbered screenshots, PRs into `main` and each Stable branch its hotfix reached | `/qa-docs-site <TICKET> [--dry-run] [--no-stable]` | Skill |
| **Monthly release-notes post** — draft "Virto's Release Notes \| <Month>" from the month's GitHub releases; after it is published, the vc-docs PR adding its link | `/qa-monthly-release-notes <YYYY-MM>` · `link <YYYY-MM> <forum-url>` | Skill |
| **Look up VC documentation** | VirtoOZ connector — `knowledge/execution/doc-sources.md` | Knowledge |

> `/qa-sync-tests` was **removed** — the command file is deleted and there is no redirect or alias.
> Use `/qa-test-lifecycle PR #NNN \| module <name> \| diff` instead.

## By Category

### Run Tests (Commands — execute immediately)
- `/qa-smoke` — Daily smoke (P0 set, GO/NO-GO verdict)
- `/qa-test` — Test ONE tracker ticket in six stages (Route · Context · Strategy · Prepare · Execute · Close). Stage 0 routes by ticket type × status (fix-ready Bug → `/qa-verify-fix`; hotfix-status Bug → `/qa-hotfix-check`; Sub-task → its parent's row; everything else the `test` job); the approved `/vc-test:qa-test-strategy` then decides which artifacts run. It writes no suite case and no seeder — `stale_cases` / `candidate_cases` go to `/qa-test-lifecycle`. The command is the orchestration shell; the `/qa-test` **skill** holds the methodology
- `/qa-regression` — Run suites in parallel. `sprint` resolves the most recent sprint plan → `suitesActivated[]`; `--cases critical` narrows to a priority tier within each suite
- `/qa-triage-results` — Classify a completed run's FAIL/BLOCKED/SKIPPED into real bug vs test defect vs flaky/env; live-verify, route test fixes, draft bugs. Never files a ticket, never triggers `/qa-fix`
- `/qa-run` — Runs any regression, triages the failures automatically after the run and ALWAYS asks to put the result in GitHub after triage; the successor of `/qa-regression`, built to move into a plugin (skill `qa-run`). With `/qa-test-plan stable <N>` or `/qa-test-plan <sprint>`: a stable-bundle or sprint regression in waves (W0 first, then independent domain waves) that several QA run in parallel on one env: the plan, per-wave state and the triage ledger (every verdict, filed or not) live in git under `regression/releases/<release>/` (`stable-<N>`, `sprint-<XX-YY>`). Contract: `.claude/skills/qa-run/release-folder.md`
- `/qa-exploratory` — Scenario-discovery session. `sprint` runs the plan's §5.3 charters (≤5, in series). Lane: any free browser slot (all 3 click since 2026-09-08)
- `/qa-bug` — Reproduce, document, optionally file
- `/qa-fix` — Autonomous fix of an already-filed bug: G0 triage → G1 single-repo route → reproduce-as-test → minimal fix → review → PR → **STOP for human review** (never auto-merges)
- `/qa-verify-fix` — Reproduce the original bug, confirm the fix, regression checks, transition the ticket (stops at TESTED)
- `/qa-deploy-pr` — Gather every fresh CI prerelease artifact a change produced and deploy them together in ONE `vc-deploy-dev` manifest update. Unblocks `/qa-test <TICKET>` and `/qa-verify-fix`
- `/qa-env-upgrade` — Compare an env's `vc-deploy-dev` manifest with the latest releases (`modules_v3.json` + `vc-platform`), move PR/alpha pins to the release that contains them, ask where none does, and open ONE deploy PR on a yes. Never merges
- `/qa-bundle-check` → `/qa-hotfix` → `/qa-hotfix-check` — the three-link hotfix chain: find bundles missing a shipped patch → cherry-pick onto `support/<X.Y>` and release → deliver onto the deployed envs and close the ticket
- `/qa-monitoring` — App Insights: query → dedup by fingerprint → triage → live repro → report. Detect-and-report only.
- `/qa-perf-measure` — Backend work per request on a **deployed** env (dependency counts via the `operation_Id` join, N+1 by input scaling, paired controls). Measure-and-report only
- `/qa-local-env` — Local VC stack (start-local + Docker) pinned to the deployed manifest; fresh DB every run

### Plan & Manage Test Cases (Commands + Skills)
- `/qa-test-lifecycle` — Unified pipeline: scope → sync stale → analyze gaps → generate → review → fix → verify → approve → **promote** (`qa-case-promotion` is the **full** promoter — handoff / re-promotion / non-`/qa-test` sources / the `Draft` cases a `/qa-test` run left; `--run-id` reaches `Automated`. A direct `/qa-regression` flips already-grounded cases at its Step 6.5)
- `/qa-test-plan` — Plans any regression. `sprint`: tracker Done + merged vc-frontend PRs → risk-scored domains → suites (§5.1/§5.2), §5.3 exploratory charters and the waves (`regression/releases/sprint-<XX-YY>/`). `stable <N>`: bundle diff → classified scope → W0 first, then independent domain waves for several QA in parallel (`regression/releases/stable-<N>/`)
- `/qa-coverage-gap` — autonomous coverage gap analysis + generation, 4-cycle pipeline (single-agent; the orchestrated `/qa-coverage-generation` twin was removed 2026-09-08 with zero recorded runs)
- `/qa-plan` — Test plans from the E2E scenario catalog
- `/qa-checklist` — Oracle-grounded test-writing checklists (storefront + backend/admin + GraphQL domains)
- `/qa-test-design` — Derivation techniques. **`FLOW` runs FIRST** on any state-changing feature (model the value chain; the parameter-space techniques EP/BVA/DT/ST/PW/CT/EG only refine a link FLOW has already named)
- `/qa-test-cases-generator` — Agent-native enriched-CSV cases from tickets, features, checklists or legacy suites
- `/qa-test-automation` — Writing or repairing the Playwright `.spec` beside a CSV case (loaded only while writing a spec)
- `/qa-risk` — Risk-based prioritization (5×5 matrix)
- `/qa-sbtm` — SBTM charters, heuristics, tours, debrief, sprint charter selection
- `/qa-domain-map` (command) — Build or refresh `domain/<slug>.md`: the persistent, feature-scoped answer to "what is this and where are its surfaces"; freshness `npm run domain:check`
- `/qa-test-mind-map` — The behaviour graph of a domain (`domain/<name>.mind-map.json`): behaviours, branches, states, data needs, evidence, stable ids. Cases link to it with `Behavior:` stamps; `npm run models:check -- --json` derives coverage and the suspect-case list
- `/qa-review-tests` — 11-dimension quality review; `--triangulate` (Dim 11) checks whether a provenance tag is *true*, not merely present
- `/qa-test` (skill) — the methodology behind the `/qa-test` command, one supporting file per stage (`execution.md`, `close-out.md`, `triage.md`, `reporting.md`, …)
- `/qa-test-model` — a ticket's Test Model (fault model): the method, the gate and the prior-model rules; `/qa-test` Stage 3 invokes it when the strategy's `Test model` row is `RUN`

### Test Data (Skills)
- `/qa-test-data-model` — The data STATE each mind-map behaviour requires, as profiles pointing at existing seeders + `@td()` aliases; `npm run models:check -- --plan <profile>` is the seed order
- `/qa-generate-data` — Design the cross-entity combinations a feature needs, reuse fixtures that already cover a case, author only the gaps + `@td()` aliases (offline)
- `/qa-seed-data` — Seed / teardown via repo seed scripts (`npm run seed*`) or Postman MCP
- `/qa-postman` — Postman MCP collections: create, configure, verify, export (Newman/Postman CLI executes, not MCP)

### QA Methodology (Skills — process frameworks)
- `/qa-investigate` — Bug investigation + evidence-to-claim root-cause worksheet
- `/qa-defect` — Defect lifecycle, Bug workflow
- `/qa-evidence` — Evidence capture & report formatting, output paths
- `/qa-metrics` — Quality metrics & gate enforcement
- `/qa-review-oracles` — Two-axis oracle review: `bl` syncs `bl/<slug>.yaml` from human sources (AC, docs, Jira) and re-checks `SUSPECT` rules; `ecl` triangulates `e-commerce-edge-cases-library.md` against docs + live + source and auto-applies confirmed changes. **Value gates GROWTH only**, never a correction

### Specialized Testing (Skills — domain expertise)
- `/qa-storybook` — Responsive breakpoints, state variations, in-story a11y
- `/qa-visual-regression` — Pixel regression (`PIXEL`) for any web front: Storybook stories or app pages (API replayed from one HAR), base build vs head build, then triage intended / regression / noise. Which visual instrument a risk takes: `plugins/vc-test/skills/qa-design/visual-axis.md` §2a
- `/qa-accessibility` — WCAG 2.2 AA audits (POUR + the 2.2 additions, axe-core, keyboard walk)
- `/qa-design` — Dual Storybook + Storefront BL-UI audit, design-system consistency, UX heuristics, and the **`vs. DESIGN` axis** (tokens / control geometry / icon name→glyph parity vs a Claude Design project's local files via `npm run design:extract`; reports `SKIPPED`, never PASS, when no copy is on disk)
- `/qa-api` — REST + GraphQL xAPI: reference lookup, execution, case generation
- `/code-review-full` — 9 parallel review agents over a diff **of this repo** — not a QA flow against the VC platform
- `/qa-perf-measure`, `/qa-monitoring`, `/qa-triage-results`, `/qa-deploy-pr`, `/qa-hotfix`, `/qa-hotfix-check`, `/qa-bundle-check`, `/qa-local-env` — the skills backing the same-named commands above

### Development (Skills — used by the `developers/` team in `/qa-fix`)

> **These skills and the developer agents live ONLY in `plugins/vc-fix/`.** The `.claude/` copies were
> removed 2026-09-25 for the same reason the bug-lifecycle commands were on 2026-09-08 (see the note at the top of
> this file): they had silently forked, and `/qa-fix` — the only caller — is plugin-only. They appear in the `/` menu
> once `vc-fix@ai-tools` is installed.

- `/dotnet-unit-test` — Reproduce a backend bug as a failing xUnit test (red → green)
- `/dotnet-fix` — Minimal, idiomatic .NET 10 fix in one VC module
- `/angular-admin` — Fix a module's Admin SPA (AngularJS) UI; scratch harness for logic, visual render harness + numeric geometry for layout/CSS
- `/vue-unit-test` — Reproduce a vc-frontend bug as a failing vitest test (red → green)
- `/vue-fix` — Minimal, idiomatic Vue 3 / TS fix in vc-frontend
- `/vc-shell-fix` — Fix a module-embedded Vue 3 shell sub-app (declared in `moduleFrontendSubApps`); the sub-app's own `tsx --test` for state/logic, an ephemeral never-committed vitest harness for DOM
- `/qa-fix-routing` — Not a step you run: the routing library `/qa-fix` and `/project-init` call to decide which repo owns a bug, how the fix delivers (direct PR / fork PR / upstream issue) and which tracker/host to talk to

### Tooling & Diagnostics
- `/project-init` (`vc-init` plugin) — Onboard onto a deployment: tracker + code host + auth per axis, every token stored in `vc-secrets` (never in a file), derive client-vs-platform, write `project-profile.json` / `.env.<env>` / `.mcp.json`, verify access
- `/vc-self-check` — Read this session's telemetry + transcript against `plugins/vc-fix/knowledge/diagnostics/skill-expectations.md`; per-finding verdict + severity; `deliver` contributes a consent-gated GitHub Issue upstream
- `/prompt-review` — Review / heal / improve this repo's own skill, command and agent prompts (gated by `context:check`)
- `/preflight` — Read-only environment + build pre-flight at the start of a `/qa-test`-family or BA run: one result, one output form, then a diagnose → fix → re-check loop on what is not READY
- `/kb-report` — The observed-behaviour knowledge base's own report: what agents asked, what it could not answer, which answers were useless
- `/kb-judge` — Settle disputed knowledge-base entries: dossier, full live investigation, a verdict per dispute as a reviewed PR on the base (`npm run kb:disputes`)
- `/kb-judge-routine` (command) — `/kb-judge` unattended, for a scheduled task: a fresh clone of the base, a batch of clusters, one commit each, one PR for a human to merge
- `/qa-teams-watch` (command) — Teams group chats → newly reported bugs → dedup against Jira → a VCST Bug labelled for `/qa-fix`

### Knowledge
- `knowledge/execution/doc-sources.md` — which documentation source answers which question. **Primary: the VirtoOZ connector** (12 topic-scoped tools); Context7 `/virtocommerce/vc-docs` is the fallback. The vc-fix plugin still ships its own `/vc-docs` for client installs that have no VirtoOZ connector

### Agents (use directly for complex multi-step work)

Roster detail (model, colour, team framework): [`knowledge/agents/README.md`](knowledge/agents/README.md); counts: `ls .claude/agents`.

**QA Team (+ shared-instructions):**
- `qa-lead-orchestrator` — Coordinates testing, go/no-go. **Also the independent verifier** of `qa-case-promotion`'s flip (§Verifier Mode — a fresh instance, never the step's own doer)
- `qa-frontend-expert` — Storefront, checkout, mobile, cross-browser
- `qa-backend-expert` — APIs, GraphQL xAPI, Admin SPA, background jobs
- `qa-testing-expert` — Interactive testing, Claude Design spec comparison, debugging
- `test-management-specialist` — Test planning, case writing, coverage
- `test-data-engineer` — Owns test data end-to-end: designs combinations, **authors** the seeders / fixtures / `@td()` aliases / validators **and runs them live** (no browser)
- `vc-test:ui-ux-expert` — Storybook, WCAG 2.2 AA, design system, the `vs. DESIGN` axis (a Playwright lane)
- `regression-orchestrator` — Parallel regression, retries, consolidated reports
- `test-runner-agent` — Parameterized suite runner (spawned by regression-orchestrator)
- `owner-proxy` — Read-only stand-in for a spec's owner during an autonomous build: answers one design question against the spec and the repo rules with one structured decision, and returns `HUMAN_GATE` for anything only a person may do
- `vc-test:ticket-context-analyst` (the vc-test plugin's) — Read-only, no-browser ticket reader for `/vc-test:ticket-context` (TICKET / MATERIALS / CHANGE modes); never writes to a tracker, a PR or the `kb`
- `vc-test:fetch` (the vc-test plugin's) — Host-governed reads for `/vc-test:ticket-context`: answers one `needs-fetch` pass through the host's MCP servers (read tools only), writes only answer files in the raw folder and returns a count line, never content.
- `vc-test:strategy-verifier` (the vc-test plugin's) — Read-only, independent gate check `/vc-test:qa-test-strategy` dispatches on a Critical risk before approval: re-derives §Gate from the bundle and the strategy, `APPROVE`/`REJECT`, never edits.
- `vc-test:change-map` (the vc-test plugin's) — Layer 0 of `/vc-test:qa-ticket`: Read/Grep/Glob only, returns the change map as JSON, which `check-change-map.mjs --agent` saves from its transcript and gates.
- `vc-test:checklist-writer` (the vc-test plugin's) — Writes the thin AC checklist (`testing-checklist.md`) of a `/vc-test:qa-ticket` run; no shell, no network, no browser.
- `vc-test:verdict-writer` (the vc-test plugin's) — Writes `verdict.md` and `verdict.json` of a `/vc-test:qa-ticket` run from its result files; Read/Write only.
- `vc-test:goal-judge` (the vc-test plugin's) — Independent, read-only judge at the end of a `/vc-test:qa-goal` run: re-derives every criterion and finding from the journal's evidence (Bash only for `goal.mjs check` and `replay`), `APPROVE`/`REJECT`.
- `pr-review-reader` — Read-only helper of `/review-pr-gh-workflow` (Read only, by the paths its brief lists — no search, no shell, no writes, no network); reads what the lead saved and returns requests for anything else

**BA Team (+ shared-instructions):**
- `ba-system-analyzer` — Repo structure, module inventory, user flows, pain points; **gathers the evidence for both shared oracles** (BL from human sources only; never edits a CSV)
- `ba-api-specialist` — API surface via Postman/Swagger, health assessment
- `ba-story-writer` — Agile user stories with BDD acceptance criteria
- `ba-doc-writer` — UX improvement specs from BA analysis (product documentation is `/qa-docs`)

**Developers Team (plugin-only — `plugins/vc-fix/agents/`, picker name `vc-fix:<name>`; the only write-capable team, used by `/qa-fix`; one dev + one reviewer per repo kind):**
- `fullstack-backend` — One `vc-module-*` / `vc-platform` repo (.NET 10 + the module's Admin Angular): reproduce-as-test → minimal fix → PR
- `backend-reviewer` — Gate-4 reviewer of the C#/Angular diff before the PR
- `fullstack-frontend` — `vc-frontend`, **and** a module's declared embedded Vue 3 sub-app: reproduce-as-test → minimal fix → PR
- `frontend-reviewer` — Gate-4 reviewer of the Vue/TS diff before the PR

Browser lane assignments and the firefox click-capability prerequisites (the lane is click-capable since 2026-09-08; the historical "firefox cannot click" rule is retired): `.claude/rules/agents.md`.

### Knowledge Base (shared agent references in `.claude/knowledge/`)

**The file roster is generated, not typed here** — [`knowledge/README.md`](knowledge/README.md) §File index
(`npm run knowledge:index`, gated by `knowledge:index:check`). A per-folder file list stood here until 2026-10-09
and had drifted the same way the one in §Knowledge bases below did (it named 6 of the domain files). What each
folder answers, which never drifts:

- **`oracles/`** — is this behaviour correct, has it failed before (BL-* in `bl/<slug>.yaml`, read via `bl:extract`; ECL-*; VC-* archetypes)
- **`domain/`** — what a feature IS and where its surfaces are: domain maps (`/qa-domain-map`), mind maps (`*.mind-map.json`), reference files (sitemap, release ledger, store settings, …)
- **`api/`** — REST + GraphQL surface, schema and authoring contracts
- **`automation/`** — driving the live UI as a real user (selectors, config flags, browser quirks)
- **`execution/`** — routing, gates, data, evidence, regression mechanics, tracker ops — the files `.claude/rules/` cites
- **`architecture/`** — repo anatomy for the developers team
- **`agents/`** — per-team `shared-instructions.md` + `README.md` + `authoring-standard.md` (a plain reference dir, not scanned as components)
- **`ba/`** — BA documentation style · **`diagnostics/`** — the self-diagnostics oracle

Also: `.claude/architecture/TIER.md` (A/B/C/D classification — read before any standardization or
cross-product-reuse change), `.claude/templates/` (`test-model.md`, `agent-dispatch.md` and the
`qa-test-summary` / `mind-map` / `test-data-model` JSON schemas) and `.claude/hooks/` (the hooks the tracked
`.claude/settings.json` registers — browser-auth and tracker-comment guards, the `kb` session hooks, the
post-edit typecheck).

### Plugins (distributed separately — NOT part of this `.claude/` surface)
- **`vc-init`** (`plugins/vc-init/`) — onboarding: `/project-init`, the only writer of `project-profile.json` (`profile-set.mjs` for the other plugins), and the `$VC_RUN` bridge that hands a `vc-secrets`-stored GitHub / Azure DevOps / Jira token to `gh`, `git` and the plugin scripts — no token in any project file. Depends on `vc-secrets`; `vc-fix` and `vc-perf` depend on it. Docs: [`plugins/vc-init/README.md`](../plugins/vc-init/README.md)
- **`vc-fix`** (`plugins/vc-fix/`) — the bug-lifecycle slice shipped to teammates/customers via the `ai-tools` marketplace: `/qa-env-check`, `/qa-bug`, `/qa-fix`, `/qa-verify-fix`, `/qa-monitoring`, `/vc-self-check`, `/vc-feedback`, plus the Developers team and its `[Development]` skills (§Development above). Its own agents beyond that team: `monitor-triage-agent` (classifies one deduplicated App Insights signature for `/qa-monitoring`; read-only), `self-check-diagnostician` (reads one session's telemetry and returns the finding struct for `/vc-self-check`) and `self-check-deliverer` (files that struct as a GitHub Issue after the operator's one yes). Self-contained; the canonical copy of the self-diagnostics subsystem. Docs: [`plugins/vc-fix/README.md`](../plugins/vc-fix/README.md)
- **`vc-perf`** (`plugins/vc-perf/`) — the three-layer performance loop (`/perf-init`, `/perf-benchmark`, `/perf-loop`, `/perf-fix`, `/perf-verify`). Reach for a layer directly when you know which question you are asking: `/perf-benchmark` (L1, BenchmarkDotNet — did this change regress allocations or time), `/perf-loadtest` (L2, k6 against the live backend — throughput, p95, GC pressure under load), `/perf-trace` (L3, dotnet-trace + perftools — WHO is responsible for what L2 observed). `perf-analyst` ranks optimization candidates from those artifacts for `/perf-fix`; read-only. Depends on `vc-init` and `vc-fix`; advisory only, never a CI gate
- **`vc-test`** (`plugins/vc-test/`, preview) — one testing flow per ticket: `/vc-test:qa-ticket <KEY>` (context → change map → scored scenarios approved at one human point → one agent per scenario + a background AC run → verdict, costed), `/vc-test:qa-goal <KEY>` for a non-trivial ticket (its skill `vc-test:qa-goal`: a goal approved first, free research, derived criteria + strategy approved together, inline testing, the `goal-judge` agent before the verdict), and `/vc-test:init` for its own profile block (which envs a run may write to, the knowledge store). `/vc-test:ticket-context` and `/vc-test:qa-test-strategy` are the plugin's own (P1d-1); triage, investigation and some context scripts still need an ai-tools checkout until P1d-3. Depends on `vc-init` and `vc-fix`. Docs: [`plugins/vc-test/README.md`](../plugins/vc-test/README.md)
- **`vc-secrets`** (`plugins/vc-secrets/`) — a launcher that resolves an MCP server's secrets per launch from the OS credential store or Azure Key Vault, so no client config holds a token (`/vc-secrets:install` puts the shim at a stable path, `/vc-secrets:migrate` moves old flat-prefix keys once — both human-invoked only — and `/vc-secrets:doctor` diagnoses a wrapped server that shows failed). Depends on none of the others (`vc-init` depends on it); enabled in this repo's `.claude/settings.json`. Normative description: [`plugins/vc-secrets/README.md`](../plugins/vc-secrets/README.md)
- **`vc-frontend`** (`plugins/vc-frontend/`) — for storefront theme forks (vc-frontend-next, customer themes), and for backend modules that ship a storefront plugin: `/merge-upstream` brings upstream vc-frontend into the fork, keeping the fork's look and upstream's behavior; `/port-upstream-to-fork` finds upstream changes the merge did not deliver because the fork renders its own component there; `/mf-new-plugin` makes a backend module ship a storefront plugin (scaffold, module wiring, `check:plugin-module`). `/mf-upgrade-plugin` moves modules' storefront plugins onto a newer storefront — one, a list, or all picked from a table — and moves only what has to move (the bundler when a minor or major behind, the facade off an older line). Independent of the others; normative description: `plugins/vc-frontend/README.md`.
- **`vc-loadtest`** (`plugins/vc-loadtest/`, in development) — load testing, built stage by stage. `/loadtest-init` sets a harness project up (three answers; the clone, the pins, the stand's passwords in vc-secrets, the browser lane); `/loadtest-script` brings the k6 script in step with the live storefront on the sprint branch (browser walks, comparison with the script's files, fixes, a CI smoke, a before/after HTML page); `/loadtest-data` prepares our stand before a run (GO/NO-GO, orders deleted after the operator's yes, carts, stock, reindex if needed); `/loadtest-run` launches the CI run and downloads `run.json` / `summary.json`; `/loadtest-report` judges the run (PASS / DEGRADED / FAIL / INCONCLUSIVE against its history line) and writes one `report.html` into the sprint folder; `/loadtest` does all four once per sprint. Depends on `vc-init` and `vc-secrets`. Normative description: [`plugins/vc-loadtest/README.md`](../plugins/vc-loadtest/README.md)
- **`vc-start`** (`plugins/vc-start/`) — a Virto Commerce platform with a module inside a Claude Code cloud routine: a SessionStart hook (cloud sessions only) starts `dockerd` and makes the platform container trust the agent proxy's CA; `/vc-start:remote` composes the routine prompt that installs start-local 2.0 (binary module, module from source, or platform from source). The cloud environment loads it through `CLAUDE_CODE_PLUGIN_DIRS`. `/vc-start:cloud` creates a new VirtoCloud environment through the portal API (plan, create on an explicit yes, status) via the `vc-start-cloud` MCP server, the portal key kept in vc-secrets. Depends on `vc-secrets`; normative description: `plugins/vc-start/README.md`.

## Single Sources of Truth (read these, don't re-derive)

| Decision | Lives at |
|---|---|
| Which **flow** a tracker item takes (type × status) | `.claude/knowledge/execution/ticket-routing.md` |
| The bug auto-fix **gate ladder** G0–G7, no-auto-merge, client-code containment | `.claude/knowledge/execution/quality-gates.md` |
| Which **repo / tracker / host** a fix delivers to | `plugins/vc-fix/skills/qa-fix-routing/repo-router.ts` + `plugins/vc-fix/skills/qa-fix-routing/fix-repos.json` (+ `project-profile.json`) |
| Tracker/host-agnostic ops (resolve / comment / transition / PR) | `.claude/knowledge/execution/tracker-ops.md` |
| Which **suites** a change needs | `npm run regression:select` (`scripts/lib/suite-selection.ts`) |
| Which **lane** a case runs on | `scripts/lib/case-classifier.ts` (via `npm run suites:lanes`) |
| Report categories, size caps, what stays terminal-only | `.claude/rules/reports.md` |
| Testing modes, suite manifest, selection groups | `.claude/rules/regression.md` |
| Agents, browser assignments, delegation rules | `.claude/rules/agents.md` |
| Full command + skill argument reference | the frontmatter of each `commands/*.md` and `skills/*/SKILL.md` (rendered as the `/` menu) |
| Test-data resolution + the no-hardcode GOLDEN RULE | `.claude/rules/test-data.md` |

## Cross-References

| Command | Related | Notes |
|---------|---------|-------|
| `/qa-exploratory` | `/qa-sbtm` | Command runs sessions; skill provides the methodology + the sprint charter-selection rule |
| `/qa-smoke` | `/qa-plan` | Smoke uses the E2E scenario catalog for P0 selection |
| `/qa-regression` | `/qa-triage-results`, `/qa-metrics` | Run → triage the failures → results feed the quality gates |
| `/qa-test-plan` | `/qa-regression`, `/qa-exploratory`, `/qa-triage-results` | One planner for every regression: `sprint` → each owner claims a wave with `/qa-run sprint:<XX-YY> <wave> --claim` (`--no-waves`: `/qa-run sprint` runs it whole) + `/qa-exploratory sprint`; `stable <N>` → each owner claims a wave with `/qa-run stable:<N> <wave> --claim`, triages it seeded with the ledger, publishes it as a PR |
| `/qa-regression` | `/qa-coverage-gap` | Gap analysis validates suite completeness before a run |
| `/qa-bug` | `/qa-investigate`, `/qa-defect` | Bug command uses the investigation flow + defect templates |
| `/qa-fix` | `/qa-bug` (upstream), `/qa-verify-fix` (downstream) | `/qa-bug` files the ticket → `/qa-fix` triages, fixes, opens a PR (STOP for human review) → after merge `/qa-verify-fix` closes the loop. Gate ladder: `.claude/knowledge/execution/quality-gates.md` |
| `/qa-fix` | `/qa-deploy-pr` | A PR's prerelease has to be deployed before `/qa-test <TICKET>` (its PRs come from the ticket context) or `/qa-verify-fix` can see the change |
| `/qa-fix` | `/qa-bundle-check` → `/qa-hotfix` → `/qa-hotfix-check` | After a fix ships to master: find the bundles that lack it → cherry-pick + release → deliver onto the deployed envs |
| `/qa-monitoring` | `/qa-bug`, `/qa-fix` | Monitoring drafts confirmed bugs → a human picks them up (monitoring never files a ticket or auto-fixes) |
| `/qa-teams-watch` | `/qa-fix` | Teams-reported defects are filed as VCST Bugs and labelled so `/qa-fix` can pick them up |
| `/qa-domain-map` | `/qa-test`, `/qa-test-mind-map` | The map is read FIRST by any analysis of a surface; the mind map is its machine-readable behaviour graph |
| `/qa-test` | `/qa-test` skill, `/qa-test-design`, `/qa-checklist`, `/qa-risk` | Command = the stages + their gates; skill = the methodology. The strategy, not a path, decides whether a Test Model is built |
| `/qa-test` | `/qa-test-lifecycle`, `/qa-generate-data` | `/qa-test` writes no case and no seeder: stale and candidate cases go to `/qa-test-lifecycle` (which uses `/qa-test-cases-generator` and `/qa-review-tests`), a `FIXTURE-GAP` to `/qa-generate-data` + `/qa-seed-data` |
| `/qa-test` | `/qa-verify-fix`, `/qa-hotfix-check`, `/qa-regression` | Stage 0 sends a fix-ready Bug to `/qa-verify-fix` and a hotfix-status Bug to `/qa-hotfix-check` (it STOPs and names the command); Stage 4's regression lane runs `/qa-regression` on the strategy's non-stale cases |
| `/qa-test-lifecycle` | `/qa-suite-sync`, `/qa-case-promotion`, `/qa-coverage-gap`, `/qa-review-tests` | Thin router: `/qa-suite-sync` (sync + gap analysis + quality review + live check) then, for a ticket, `/qa-case-promotion` |
| `/qa-test-plan` | `/qa-regression`, `/qa-risk`, `/qa-exploratory` | Plan maps risk-scored domains to suites (§5.1/§5.2) and derives the exploratory charters (§5.3) |
| `/qa-verify-fix` | `/qa-investigate`, `/qa-checklist` | Verification uses the investigation flow + the Bug Fix Verification checklist |
| `/qa-coverage-gap` | `/qa-test-cases-generator` | Coverage generation uses gap analysis + the case generator |
| `/qa-seed-data` | `/qa-generate-data`, `/qa-test`, `/qa-regression` | Design combinations → seed → run |
| `/qa-review-oracles` | `/qa-review-tests --fix`, `/qa-checklist`, `/qa-exploratory` | The oracle skill never edits a CSV — citation remaps go to `/qa-review-tests`; exploratory feeds it `[THEORETICAL]`→`[OBSERVED]` proposals |
| `/qa-sitemap` | `/qa-test-plan` | Refreshes `.claude/knowledge/domain/sitemap.md`; wired into `/qa-test-plan` Step 0 at per-sprint cadence |

## Knowledge bases — inventory and read-before-you-write rules

> Moved verbatim from `.claude/rules/agents.md` on 2026-09-08 (PR 2 of the agentic-system audit): these rules bind only when a task touches the named file, so they load on demand.

**Shared knowledge bases** — the file-level roster lives in [`.claude/knowledge/README.md`](knowledge/README.md) §File index, GENERATED by `npm run knowledge:index` and gated by `knowledge:index:check`; each row is the file's own opening line. A hand-written copy of that roster stood here until 2026-09-25 and had drifted to 38 of 60 files — it listed no `regression-*.md`, no `quality-gates.md`, no `reports-policy.md`, no `when-to-write-a-test.md` and none of the eight domain maps added since it was typed. Nothing caught it: `DOC-003` ratchets DANGLING paths, so a roster is only ever caught SHRINKING, never lagging, and a reader who trusts a short list concludes the missing file does not exist. The rules below are what this section keeps, because no generator can derive them.

**And one knowledge base that is NOT a file in this repo** — `kb`, the shared record of what the platform was **OBSERVED** to do, held in the public `VirtoCommerce/vc-knowledge` and reached with `kb_ask` (MCP) or `npm run kb -- ask "<q>"` (no server needed). It is deliberately not in the list above, and the difference decides which one you reach for: **the files above say what the platform SHOULD do** — oracles, domain maps, contracts, all of them editable here — **`kb` says what it WAS SEEN doing**, on a named deployment, with a trust count and a dispute count. So it belongs *between* this repo's knowledge and a live check: it is the banked result of the live check somebody already ran. Writing to it is `kb_capture` / `kb_confirm` / `kb_dispute`, never an edit — there is no file here to open. Rule and question shape: [`../CLAUDE.md`](../CLAUDE.md) §Essential Rules → *Product context*.

**Non-obvious read-before-you-write rules** (these do NOT follow from the filenames):
- `api/graphql-schema.md` — MUST be consulted before writing or reviewing any GraphQL query/mutation (field names drift; verify against live introspection). **Refreshing it is the CALLER's step, never the reading agent's judgment** — `/qa-test` Stage 3 (contract refresh) and `/qa-test-lifecycle` Pre-Flight 2 run `npm run schema:refresh` and pass the rev into the brief; an agent handed no rev must treat the snapshot as UNKNOWN age rather than deciding whether it "looks stale", which the file gives it no basis to do. **`schema:refresh` writes this doc ONLY** — the runner's `scripts/.graphql-schema.cache.json` is refreshed by `npm run graphql:fixtures:validate:refresh`, and because `loadSchemaCache` has no age check, the plain `graphql:fixtures:validate` passes clean against an arbitrarily old (and possibly other-env) cache. Single source of truth: `.claude/skills/qa-test/contract-refresh.md`.
- `api/graphql-test-cases-runner.md` — the **canonical authoring contract** for runner-native GraphQL test cases (`scripts/graphql/graphql-runner.ts`): full tag grammar, predicate shapes, `@td()` resolver, capture chaining. Every agent that writes/reviews/migrates GraphQL cases MUST read it first; gold-standard reference suite: `regression/suites/Backend/graphql/050i-graphql-configurations.csv`.
- `execution/live-discovery.md` — read before authoring any test naming a product / address / cart / coupon entity that may drift between seeds.
- **`domain/<domain>.md` — the DOMAIN MAP. Read it FIRST** when analysing or designing against a surface: actors, value chain, surface inventory per layer, where the layers disagree, and the shape of existing coverage. Feature-scoped and persistent, unlike a per-ticket model. **It never grounds an assertion as `{DOC}`** — pointer index plus surface inventory only. Absent for most domains; build one with `/qa-domain-map <slug>`. Its machine-readable companion, where one exists, is `domain/<name>.mind-map.json` (`/qa-test-mind-map`) — also never an oracle.
- **Prior art per ticket** — read the sources directly after the map: `reports/ba/<domain folder>/` (prior BA analysis), `reports/ba/test-models/` (prior test models — the same ticket's is amended, another ticket's has its Part 0 carried forward into a new file, never re-derived), `.claude/knowledge/domain/<domain>.md`, and every run folder's `summary.json` (tickets already tested; `npm run --silent run:dir -- --all` lists the folders). Prior art is a **hypothesis** to triangulate against the release ledger + live, never a baseline; it carries no behaviour and can never ground a `{DOC}` claim. (The generated `functionality-map.md` index that fronted these was removed 2026-09-08.)
- `domain/release-ledger.md` — MUST be consulted before **designing a test for**, or **triaging a failure in**, a component the ledger records a release for since the env's deployed version. It is the only source in the repo that answers "what shipped recently": VirtoOZ's release corpus stops at Platform 3.917.1 while production is past 3.1050, so the docs MCP cannot see roughly nine months of releases. Generated — `npm run releases:refresh`; never hand-edit. **Three rules travel with it, and skipping any one of them produces a confidently wrong verdict:** (1) it says what is **released upstream**, never what is **deployed on the env under test** — a capability it records that the live `/api/platform/modules` probe does not carry is `NOT_DEPLOYED`, never a `FAIL` and never a bug; (2) it is an editorial monthly digest that **declares itself non-exhaustive**, so presence is evidence but absence is not — a miss never licenses "nothing changed"; (3) it carries **no behaviour** (no ACs, field lists, or expected-value literals), so it can raise a *hypothesis* about a failure but can never settle a verdict, and it can never ground an assertion as `{DOC}`.
- `domain/store-settings.md` §The storefront capability manifest — read before concluding a storefront feature is **missing, disabled or undeployed**. `npm run store:caps` replays vc-frontend’s own anonymous app-boot query (`InitializeApplication`) and prints which modules the STOREFRONT can see, at which version, with their public flags (`--settings`). This is a THIRD vantage, not a cheaper `/api/platform/modules`: a module installed and healthy at the platform level can expose no capability the storefront sees, and the platform manifest calls that env green while the button never renders. No token, so any lane can pre-flight it. Read the probe’s mode line first — with `XAPI.Security.ReturnModuleVersion` OFF, versions blank out and settings-less modules vanish, and absence stops being evidence.
- `oracles/critical-ui-scope.md` — **currently UNCOVERED** (its only covering suite `048b` was removed 2026-07-25, so every applicable cell is `GAP`); it is the scope definition + `/qa-design` audit reference, not a regression gate.
- `oracles/bl/<slug>.yaml` (the BL oracle) — **never hand an agent a path to it.** `npm run bl:extract -- --domain <cart|pricing|auth|…>` slices the invariants verbatim (ids, bodies and severity tags unchanged) so a brief can carry them as DATA: measured, `--domain cart` is 15 of 216 invariants, 7.5% of the file, ~7.2K tokens against ~96K. `npm run bl:extract:list` shows the domains; `--id`, `--severity` and `--json` narrow further. An agent that receives an extract must not re-read the oracle (`knowledge/agents/qa/shared-instructions.md` §Business Logic Reference), and an extract declares itself a subset so a filtered-out domain is never read as "no rule applies".
- `oracles/e-commerce-edge-cases-library.md` — **same rule as the BL oracle above.** `npm run ecl:extract -- --domain <d>` (or `--chapter <n>`) slices the `ECL-N.M` sections verbatim, whole pattern table included; `npm run ecl:extract:list` shows the chapters. `--domain` matches chapter AND section titles deliberately, so a payment brief still carries chapter 14's VC-specific payment section. When you are packing a brief, extract BOTH oracles or neither — one extract beside one path makes "the brief already carries it" ambiguous ([`skills/qa-test/dispatch-pack.md`](skills/qa-test/dispatch-pack.md)).
- `oracles/vc-bug-catalog.md` — the "Familiar Problems" oracle (HICCUPPS-F) for exploratory sessions + Bad Neighborhood Tours.
- Note: `test-case-template.md` (enriched CSV column spec) lives in `skills/qa-test-cases-generator/`, NOT in `knowledge/`.

