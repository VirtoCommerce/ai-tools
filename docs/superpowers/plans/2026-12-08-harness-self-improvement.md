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

## Phase 1 — The missing link: behavioural evals (the priority)

Tool: `claude plugin eval` (cases in `<plugin>/skills/<skill>/evals/<case>/prompt.md` — see `harness-requirements.md` §Eval suites for why not `<plugin>/evals/`; graders `regex` /
`tool_used` / `tool_order` / `file_exists` / `llm` / `baseline`, `--json` → `aggregate-result.json`,
exit 0 at threshold). Confirm flags with `claude plugin eval --help` on the team's build first.

- [x] **1.1a First suite (done 2026-12-08):** `plugins/vc-fix/skills/qa-risk/evals/qa-risk-severity-*` — mechanism, cost, load guard and a 3-run baseline.
- [ ] **1.1 Spike on a plugin skill with a deterministic answer:** `vc-fix` `qa-fix-routing` —
  fixture `project-profile.json` + a bug description → expected repo, kind and tracker. 3–5 cases,
  graders `regex` + `tool_order`. Outcome: the suite shape, cost per run, flakiness at `runs: 3`.
- [ ] **1.2 `vc-self-check` against recorded telemetry:** scrubbed `.jsonl` fixtures with a known
  finding (and one clean run that must yield no finding) → expected verdict and severity.
  This makes the judge itself regression-tested.
- [ ] **1.3 A project-scoped skill (`.claude/skills/`):** prove the path — a case declaring
  `plugins: ["../.."]`, or packaging the skill for the eval — on `/qa-test` **Stage 0 routing**
  (recorded ticket JSON → route per `ticket-routing.md`). If neither path works, record it and
  stop at plugin skills.
- [ ] **1.4 `prompt-review`:** a deliberately flawed prompt fixture → the findings it must report.
- [ ] **1.5 Wire it into the change step:** `/prompt-review --improve` and
  `.claude/knowledge/agents/authoring-standard.md` require, for an evaluated prompt, the eval
  delta (before/after pass rate) in the PR body. A prompt edit that lowers the pass rate is not merged.
- [ ] **1.6 `npm run evals`** — a thin script listing suites and running them; prints one JSON
  object (house convention). Not in `gates.yml` (D2).

**Done when:** ≥ 4 suites exist, each with a recorded baseline, and the next PR that edits one of
those prompts carries its eval delta.
**Stop condition:** if a suite's pass rate varies by more than 1 run in 3 with no prompt change,
fix the case (fixture or grader) before adding more suites.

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
