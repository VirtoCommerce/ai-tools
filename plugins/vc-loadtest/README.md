# vc-loadtest — load testing as a Claude-driven cycle (MVP)

**This file is the plugin's normative description.** Change it in the same commit as the behaviour it describes.
The design is `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` in the ai-tools repository; where this file
and the spec differ on a decided point, the spec wins and this file is wrong.

> Can make mistakes: review every PR it opens and every verdict before acting on it. Advisory only — never a CI gate.

The cycle is **model → script → stand → run → report → history**. The harness (k6 scenarios, GraphQL documents, the
load model `model.json`, the CI workflow) lives in its own repository and runs without Claude; this plugin generates,
judges, compares and writes outward. MVP scope: our stand `vcptcore-loadtest`, the profiles `smoke` and
`sprint-closed`, no App Insights, no DB-copy reset, no client questionnaire (spec §1a — Post-MVP is not built here).

## Install

Depends on **vc-init ≥ 0.12.0** (the profile, the `$VC_RUN` bridge and its three `loadtest-*` tools) and
**vc-secrets** — the `vc-init--v0.12.0` tag must exist first, or the dependency does not resolve. Needs git ≥ 2.42
(the history worktree is created with `--orphan` on first use). It is not in the ai-tools catalog until its acceptance (spec §11a, §10 q13: 0.1.0, off by default);
until then load it from a checkout: `claude --plugin-dir <ai-tools>/plugins/vc-loadtest`. Node ≥ 22. Runtime
dependencies (`dotenv`, `graphql`) are installed by vc-init's `install-deps` like every plugin's.

## Commands

| Command | What it does | Spec |
|---|---|---|
| `/loadtest <NN-NN>` | the sprint cycle script → stand → run → report on `loadtest/sprint-<NN-NN>`, resumable (`scripts/chain.mjs`, `.vc-loadtest/state.json`); asks nobody; the harness's `loadtest-gate` merges the result | §3, §3a |
| `/loadtest-init` | the stand's env and walk account (through `/project-init`), the `loadtest` profile block and the three pinned bridge tasks (through vc-init), an access check (`scripts/init.mjs`) | §2.4, §8 |
| `/loadtest-script` | two browser walks per group, the smoke request log, the triage (follow / finding / noise, E1–E5 / S1–S9), the fixes and the journal on the sprint branch, a debug smoke (≤ 3 attempts, mechanics only) | §4.1, §4.1a |
| `/loadtest-stand` | `check` GO/NO-GO; order cleanup under `cleanup.allow`; cart clearing; Inventory restore from the golden ZIP (restock to target until it exists); reindex; repeat check; `golden` makes the ZIP once | §5, §5.1 |
| `/loadtest-run` | dispatch through the pinned tool, wait (polls every 5 min), register the run with its stand label; `--resume` | §6 |
| `/loadtest-report` | verdict (PASS / DEGRADED / FAIL / INCONCLUSIVE), delta to the line, error signatures with classes, one Jira comment per run, the sprint folder with `report.md` + `report.html` pushed for the gate; `--blocked`, `--pin` | §7.1, §7.2, §7.4, §7.4a |

## The security boundary — the tools, not the token

Every token-holding call goes through vc-init's bridge. Three tools carry vc-loadtest's writes, each running one
script of this plugin with only its own secrets and the **pins** of its trusted vc-secrets task:

| Tool | Script | Secrets | Pins (task args, approved at `vc-secrets trust`) |
|---|---|---|---|
| `loadtest-dispatch` | `scripts/tools/dispatch.mjs` | the stored GitHub PAT | `repo`, `workflow.run`, `workflow.export-es` |
| `loadtest-stand` | `scripts/tools/stand.mjs` | `loadtest-admin-password`, `loadtest-account-password` | `host` |
| `loadtest-publish` | `scripts/tools/publish.mjs` | the stored Jira token | none (Jira's host is the profile's `tracker.baseUrl`) |

A caller's command line cannot name a repository, a workflow, a host or a URL, and files stay under
`test-results/` or `.vc-loadtest/` (vc-init `bridge/allowlist.mjs`). `dispatch.mjs` also refuses a ref whose head is
not the checked sha, a sprint branch that changes anything but `load-tests/graphql/`, `load-tests/requests/`,
`load-tests/reports/<NN-NN>/` and `load-tests/reports/epochs.json`, or that changes a `check()` / `assertions()`
(`scripts/lib/branch-rules.mjs`), a profile that is not in `model.json` at that sha, and a threshold factor or a
request dump on anything but a smoke. Reading runs (`gh run list/view/download`) and pushing the sprint
branch (`git-gh push`) use the bridge's shared allowlist. Nothing here can merge: the harness's `loadtest-gate`
workflow does, by machine rules (an official verdict, the allowed paths, an unchanged oracle, append-only epochs).

## Files

- Working folder = the **harness clone** (spec §2.4). What the steps write there, and every file's shape:
  [`knowledge/run-folder.md`](knowledge/run-folder.md) (normative).
- History: `K6_Platform/load-tests/reports/` in the harness — one folder per sprint `<NN-NN>/` (run, summary, stand,
  signatures, verdict, decisions, `report.md`, `report.html`), `epochs.json`, `pins.json` and `legacy/<run>/`, through
  one module (`scripts/lib/history.mjs`); it reaches main by the gate's merge. Runs are compared only within a line —
  same profile, profile version, settings-file version and reset id (§6.1) — and per action within its epoch
  (§6.1a). Migrated legacy runs form `legacy-sprint-closed` (`scripts/migrate-legacy.mjs`).
- The error-class table: [`knowledge/error-classes.json`](knowledge/error-classes.json) — extended through PRs.
- `$pluginRoot` resolution: [`knowledge/plugin-root.md`](knowledge/plugin-root.md).

## Numbers are derived, never written here

Thresholds, `minEffectPct`/`minEffectMs`, `minSamples`, `standErrorLimit`, `cleanErrorLimit`, `minOrdersPct` and
`stockFloor` live in the harness's `model.json` and stay `null` until `scripts/derive-thresholds.mjs` proposes them
from the migrated legacy runs and the owner approves them in a harness PR. A `null` makes a sprint run refuse to
start and the report say INCONCLUSIVE ("verdict parameters not derived") — never a guess. `cleanup.allow` — the
standing permission to delete group 3's orders — is written by a person only.

## Re-proving the judge

```bash
npm run loadtest:reference          # from the ai-tools root; or: node plugins/vc-loadtest/scripts/reference-check.mjs
```

Runs the plugin's real verdict, signature, migration, stand-decision, script-check and run-registration code on the
fixtures in `fixtures/reference/` (the offline §11a cases: DEGRADED / FAIL on a substituted summary, the migrated
26-18 and 26-19 runs INCONCLUSIVE, the cleanup permission ending in NO-GO with nothing deleted, the debug run gating
the PR, run.json's engine fields), each with a control that a broken judge would fail. Run it after any edit to the
class table, the verdict code or the stand rules. Fixture numbers are synthetic and marked so; they are never
copied into a model. It is not a CI gate (decision D-002).

## What only a person does

Merges (the script PR, the harness and vc-init changes), the `vc-init--v0.12.0` tag, storing the two stand
passwords and `vc-secrets trust`, GitHub secrets and branch rules on the harness, approving the derived numbers,
writing `cleanup.allow`, a cleanup outside it, cancelling a running CI run, and deciding whether a DEGRADED signal is
a regression.
