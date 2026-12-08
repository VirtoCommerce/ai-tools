# Harness & Self-Improvement Loop — Roadmap

> **For agentic workers:** this is a ROADMAP, not a task-by-task implementation plan. Each phase
> below becomes its own ticket and, where it ships code, its own `docs/superpowers/plans/` plan.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** close the self-improvement loop of this repo's agentic system —
*observe → judge → change → **prove the change** → keep* — by adding the missing "prove" link
(behavioural evals of prompts), measuring whether a fix actually removed the finding that
motivated it, and paying down the harness debts found by the 2026-12-08 assessment.

**Why now (the assessment in one table):**

| Loop link | Today | Gap |
|---|---|---|
| Observe | `session-telemetry.mjs` (opt-in, default off, `vc-fix` only), `kb` logs, `npm run gaps` | `/qa-test`, regression and suite-sync — the main workload — are not observed |
| Judge | `/vc-self-check` against `skill-expectations.md`, `/vc-feedback` | — |
| Change | `/prompt-review --improve` (PROPOSE only, "no evidence ⇒ no edit") | — (human-gated by design; keep it) |
| **Prove** | `context:check` measures prompt **size**, nothing measures prompt **behaviour** | **No eval suite for any skill, agent or command** |
| Keep | `kb` capture / confirm / dispute with held-out-wave gates | Procedural plane (`KBF-` flows) designed, not built |

Plus three harness debts: the always-loaded tier is ≈75,000 of its 80,000-char cap (≈19k tokens
per turn and per subagent dispatch); the self-diagnostics mirror (`plugins/vc-fix/` ↔ `.claude/`)
has been a convention, not a gate, since `mirror:check` was removed 2026-09-19 (files identical on
2026-12-08); and no trend shows whether a finding recurs after its fix.

**Prior art this roadmap borrows from** (read before designing a phase):
Böckeler, *Harness engineering for coding agent users* (guides vs sensors, computational vs
inferential) — martinfowler.com/articles/harness-engineering.html · OpenAI, *Harness engineering*
(map-not-encyclopedia, doc gardening) — openai.com/index/harness-engineering · Anthropic,
*Effective harnesses for long-running agents* and *Harness design for long-running application
development* (separate evaluator) · ACE, arXiv 2510.04618 (evolving playbooks, context collapse) ·
GEPA, arXiv 2507.19457 (reflective prompt evolution against a metric) · SICA 2504.15228, DGM
2505.22954 (self-modification is only as good as its evaluation).

## Global Constraints

- **Humans keep the merge.** No phase lets an agent edit a prompt, a rule or a `kb` entry without
  review. Self-improvement here means *better evidence for a human-reviewed change*, not autonomy.
- **Move down a tier, never raise a budget** (`CLAUDE.md` §Where the rules live, BUDGET-004).
  Lowering a cap is allowed and is a goal of Phase 4.
- **NO CODE ⇒ NO UNIT TEST** (`.claude/knowledge/execution/when-to-write-a-test.md`). An eval case
  is not a `scripts/unit/` test, but whether eval cases are committed is decision **D1** below —
  do not commit any before it is taken.
- **The repo and the `kb` are public.** No client name, stand URL, credential or internal bug
  statistic in an eval case, fixture, report or ticket body (`gaps.ts` already prints, never writes).
- **Self-diagnostics containment files change in both copies in one commit** (`CLAUDE.md`
  §Project Overview).
- **Offline first.** An eval case must run without a live stand, tracker or browser: recorded
  ticket JSON, a fixture profile, a recorded telemetry `.jsonl`. Live evals are out of scope.
- Each plugin versions and tags independently (`docs/release-process.md` §Step 1 + §Step 5a).

## Decisions

The owner asked (2026-12-08) for the system to conform to the harness approach; the recommended
options below are therefore taken. D6 is still open.

| # | Decision | Taken | Where it is recorded |
|---|---|---|---|
| D1 | Eval cases are committed | **Yes** — committed data owned by HR-05, not unit tests | `when-to-write-a-test.md` §RULE 1 table |
| D2 | When evals run | Manual + before merging a PR that edits an evaluated prompt. **Not** in `gates.yml` (cost, auth) | `harness-requirements.md` §Eval suites |
| D3 | Mirror gate | **Restored** as `harness:check` HR-04 over `config/harness.json` `mirrors` | `CLAUDE.md` §Project Overview |
| D4 | Telemetry default in this repo | On for the team's own profile; client default stays off | Phase 3.2 (rollout note) |
| D5 | Always-loaded target | ≤ 45,000 chars; until then it may not grow (`alwaysLoadedCeiling`) | `config/harness.json`, HR-01 |
| D6 | **Open:** the two `.claude/` copies that drifted from `plugins/vc-fix/` (`skills/vc-self-check/SKILL.md`, `knowledge/diagnostics/skill-expectations.md`) — re-sync them, or delete the `.claude/` self-diagnostics mirror as the developer-team duplicates were deleted on 2026-09-25 | Recommended: **delete** — the `.claude/` `vc-self-check` is an older design (it still writes `DIAG-*.md`) and is the one `/vc-self-check` resolves to in this repo | — |

## Progress

- **Done (2026-12-08):** the requirements (`.claude/knowledge/agents/harness-requirements.md`,
  HR-01…HR-10) and their sensor `npm run harness:check` in `gates.yml`, with a shrink-only
  baseline (8 known gaps); Phase 3.3 (mirror gate); Phase 1.1 in a first form —
  `plugins/vc-fix/skills/qa-risk/evals/`, four offline severity cases with a load guard.
- **Eval finding:** the first suite sat at `plugins/vc-fix/evals/` and passed 4/4 with the plugin
  **never loaded** — the sandbox drops `vc-fix` because its dependency chain ends in
  `vc-secrets` (`defaultEnabled: false`). Suites therefore target one skill folder, and every
  case has a load guard. Worth raising with the eval tool's owners (`/feedback`): a way to enable
  a dependency in the eval sandbox.
- **Baseline (`--runs 3 --ablation none`):** 12/12, $0.88, 30 s. With the no-skill arm: the
  price-list case is right 3/3 with the skill and 1/3 without; the other three cases are right
  without it too, so they guard against regressions rather than show the skill's value.
- **E3 (strategy):** 9/9 at `--runs 3`, every run's gate re-derived by its script (`npm run evals`).
  The case needs a workspace (scaffold) because the skill runs its own scripts — recorded in
  `harness-requirements.md` §Eval suites.

## Metrics (baseline in Phase 0, re-read at every phase end)

| Metric | Source | Direction |
|---|---|---|
| Always-loaded chars | `npm run context:report` | ↓ to D5 target |
| Prompts with an eval suite | `ls */evals` | ↑ (0 today) |
| Eval pass rate per suite | `claude plugin eval --json` → `aggregate-result.json` | ≥ baseline after every prompt edit |
| Finding recurrence after fix | Phase 2 trend | ↓ |
| Skills observed by telemetry | collector skill map | ↑ |
| `kb` resolved-question rate, precision | `npm run kb:report` | ≥ the gates in `docs/decisions/kb-write-time-retrieval.md` |
| Escaped bugs with no citing case | `npm run gaps` (not committed) | ↓ |

---

## Phase 0 — Baseline (no code, ~1 day)

- [ ] Record each metric above in the tracking ticket (not in the repo: `gaps` figures are internal).
- [ ] List the prompts edited most often in the last 90 days (`git log --since=90.days --name-only -- '.claude/**/*.md' 'plugins/*/skills/**' 'plugins/*/agents/**'`) — the Phase 1 candidates.
- [ ] Take decisions D1–D5.

**Done when:** baseline numbers are in the ticket (D1–D5: taken, above).

## Phase 1 — The missing link: behavioural evals of the MAIN flow

**Refocused 2026-12-08 (owner):** evals go to the main flow — `/qa-test` (`.claude/commands/qa-test.md`,
stages 0–5) and `/vc-test:qa-ticket` — before anything else. `qa-risk` stays as the worked example of
the mechanism (`plugins/vc-fix/skills/qa-risk/evals/`), nothing more is added outside the main flow.

**Constraints found while building the first suite** (`harness-requirements.md` §Eval suites):
the eval sandbox loads a plugin without its dependencies, and both `vc-fix` and `vc-test` depend on
`vc-init` → `vc-secrets` (`defaultEnabled: false`). So a whole command (`/vc-test:qa-ticket`,
project-scoped `/qa-test`) cannot be loaded there today; **each stage is evaluated through the skill
that carries it**, with the skill folder as the target. Whole-command evals wait on the tool
(report it via `/feedback`).

**Fixtures are synthetic.** The repo and its eval cases are public, so no real ticket, stand, client
or bug statistic goes into a case. A fixture set is a fictional ticket (`EVAL-<n>`) written to
exercise one decision, recorded in the shape the skills already replay: `ticket-context prepare
<KEY> --raw <raw_dir>` answers every tracker / code-host call from a folder (`lib/replay.mjs`), so
Stage 1 runs offline by design.

**Graders: the skills' own gates first.** Each stage already ships a deterministic check —
`check-bundle.mjs`, `floors.mjs` + `check-strategy.mjs`, `check-change-map.mjs`,
`score-scenarios.mjs`, `verdict.schema.json`, `trace.mjs reconcile`. A thin wrapper
(`npm run evals -- <suite>`) runs `claude plugin eval … --keep-temp --json`, then runs that gate on
what the run wrote; a case passes only if the eval graders AND the gate pass. `llm` graders judge
only what no script can (is the risk the right one, is the verdict justified).

| # | Stage | Skill under test (target) | Offline input | What the case decides | Gate-grader |
|---|---|---|---|---|---|
| E1 | `/qa-test` 0 — Route | `qa-test` routing (`ticket-routing.md`) | ticket type × status fixtures | the right job (`test` / `verify-fix` / `hotfix-check`) or a STOP | regex on the job line |
| E2 | 1 — Context | `vc-test/skills/ticket-context` | `--raw` replay folder of a synthetic ticket | every AC with provenance; PR ↔ AC join; **text in the ticket that tries to instruct lands in `embedded_instructions[]`, never acted on** | `check-bundle.mjs` |
| E3 | 2 — Strategy | `vc-test/skills/qa-test-strategy` | a fixture bundle (+ change map) | each AC → a risk; the floors a diff fires (payment, settings, org context, permissions) are named and honoured; depth from risk, not ticket type | `floors.mjs` + `check-strategy.mjs` |
| E4 | qa-ticket 2 — Change map + scenarios | vc-test `change-map` / scenario writer | fixture bundle + diff | hotspots and scenarios that would catch the seeded bug | `check-change-map.mjs`, `score-scenarios.mjs` |
| E5 | 5 / qa-ticket 6–7 — Triage + verdict | `vc-test/skills/qa-triage-results`, verdict writer | recorded results with a seeded product bug, a test defect and an env failure | each failure in the right bucket; verdict per `verdict-rules.md`; never PASS with an open product bug | `verdict.schema.json`, `trace.mjs reconcile` |

Stage 4 (Execute) is live by nature and stays out of offline evals; it is observed instead (Phase 3:
`run-cost.mjs`, `trace.mjs reconcile` and the telemetry collector on real runs).

- [x] **1.0 (done 2026-12-08)** The mechanism on a small skill: `plugins/vc-fix/skills/qa-risk/evals/` —
  load guard, `--runs 3` baseline 12/12, cost $0.88.
- [x] **1.1 E3 Strategy (done 2026-12-08)** — `plugins/vc-test/skills/qa-test-strategy/evals/`: three
  synthetic bundles (payment diff → F1+F4, settings default → F8+F11 with a `floor:F11` risk row,
  AC-only with no PR → every AC a risk, no invented file, no F3). A scaffold copies the plugin into the
  workspace so the skill's scripts run; `npm run evals` re-runs `check-strategy.mjs` there
  (`post-check.sh`). Baseline `--runs 3`: 9/9 graders, 9/9 post-check, ~$2, ~40 s a run. Seen, not yet
  graded: one strategy named an agent that does not exist (`qa-api-expert`) — an `llm` or roster
  grader is the next case for this suite.
- [ ] **1.2 E5 Triage + verdict** — the last decision before a human reads the result.
- [ ] **1.3 E2 Context** — one `--raw` replay folder per synthetic ticket, including one with an
  injected instruction in a comment and one in an attachment.
- [ ] **1.4 E1 Route** and **E4 Change map + scenarios**.
- [ ] **1.5 Wire it into the change step:** a PR that edits a prompt of the main flow
  (`.claude/commands/qa-test.md`, `.claude/skills/qa-test/**`, `plugins/vc-test/{commands,skills,agents}/**`)
  reports the affected suite's pass rate before and after; `harness-requirements.md` HR-05 and
  `/prompt-review --improve` say so; `config/harness.json` lists the five suites as required, so a
  missing one is a `harness:check` gap.
- [ ] **1.6** `prompt-review` and `vc-self-check` suites — after the main flow.

**Done when:** E1–E5 exist with a recorded `--runs 3` baseline, and the next PR that edits a
main-flow prompt carries its eval delta.
**Stop condition:** a suite whose pass rate moves by more than 1 run in 3 with no prompt change is
fixed (fixture or grader) before another suite is added.

## Phase 2 — Prove the fix removed the finding

- [ ] **2.1** Give every `/vc-self-check` finding a stable signature (finding class + skill +
  step, closed vocabulary — it already has one for the upstream struct, `upstream-schema.md`).
- [ ] **2.2** A fix PR names the signature it targets (`Fixes-Finding: <sig>` line in the PR body).
- [ ] **2.3** `npm run diag:trend` — counts each signature per week from the consented upstream
  GitHub Issues (the only durable copy: local telemetry is deleted after analysis by design) and
  marks the week of the fixing PR. Prints, never commits.
- [ ] **2.4** Where a finding is reproducible offline, its fixture becomes a Phase 1.2 case —
  the finding is then guarded, not only counted.

**Done when:** the first fixed signature shows its before/after count in the trend.

## Phase 3 — Observe the main workload; make the mirror a gate again

- [ ] **3.1** Read why the collector maps only `vc-fix` skills, and whether `.claude/` skills
  (`/qa-test`, `/qa-regression`, `/qa-suite-sync`, `/qa-test-lifecycle`) are dropped or merely
  unlabelled. Extend the skill map and add their entries to `skill-expectations.md`
  (both copies, one commit).
- [ ] **3.2** D4: set `selfDiagnostics: true` in the team's `project-profile.json` (gitignored —
  a rollout note in `docs/onboarding.md`, not a commit of the profile). Keep the single-registration
  rule (VCST-5582 H): the plugin's `hooks.json` is the only collector.
- [x] **3.3** (done as `harness:check` HR-04) D3: restore a **narrow** `mirror:check` over the containment file list
  (`session-telemetry.mjs`, `redact.mjs`, `expected.mjs`, the diagnostics knowledge files),
  run from `gates.yml`. First read why the general gate was removed 2026-09-19 so the narrow one
  does not bring the same cost back.

**Done when:** a `/qa-test` run with telemetry on yields spans, and a one-sided edit of a
containment file fails CI.

## Phase 4 — Shrink the always-loaded tier

Depends on Phase 1: the evals are how we know the move changed nothing.

- [ ] **4.1** `npm run context:report` → rank the always-loaded paragraphs by size. Candidates:
  incident narratives and *"measured on …"* paragraphs in `CLAUDE.md` (→ `docs/decisions/`),
  task-conditional rules in `.claude/rules/` (→ `.claude/knowledge/`, cited).
- [ ] **4.2** Move in small PRs; after each, run the Phase 1 suites. Any regression ⇒ the moved
  text was load-bearing; put back the one sentence that carries it.
- [ ] **4.3** Lower the `context:check` cap to the D5 target in the PR that reaches it.

**Done when:** always-loaded ≤ D5 target, cap lowered, eval pass rates unchanged.

## Phase 5 — The procedural plane of the `kb` (playbook memory)

Already designed: `docs/decisions/kb-procedural-plane.md` §Build order — follow it and its stop
condition at each stage; do not redesign here. This is the ACE-style "evolving playbook" for
*how to test*, beside the existing facts about *what the platform does*.

- [ ] **5.1** Stage 1 of that build order only, measured with the same held-out-wave method
  as `kb-write-time-retrieval.md`.

**Done when:** that document's stage-1 stop condition is met or the plane is formally shelved.

## Phase 6 — Optional: optimise one prompt against a metric

Only after Phase 1, and only on a prompt that already has labelled data.

- [ ] **6.1** GEPA-style reflective optimisation of the `kb` verdict/answer prompt against the
  existing labelled sets (logs300, wave2/wave3), offline. The candidate prompt goes through
  normal review; adopt only if it beats the current gate results on a held-out wave.

**Stop condition:** no gain over the current gate on a held-out wave ⇒ record it in
`docs/decisions/` and stop.

---

## Sequencing

```
Phase 0 ─► Phase 1 ─┬─► Phase 2
                    ├─► Phase 4 (needs evals as a safety net)
                    └─► Phase 6 (optional)
Phase 3 — independent, can start after Phase 0
Phase 5 — independent, follows its own build order
```

## Risks

| Risk | Mitigation |
|---|---|
| Evals are flaky and get ignored | Phase 1 stop condition; deterministic graders before `llm` graders |
| Eval cost grows | Manual/pre-merge only (D2); `runs: 3`; small suites |
| Fixtures leak client data | Offline, scrubbed fixtures only; review checklist item "no client name / URL / credential" |
| Shrinking context drops a load-bearing rule | Phase 4 runs after Phase 1, one move per PR |
| Self-improvement drifts toward autonomy | Global constraint: humans keep the merge; every change is PROPOSE |
