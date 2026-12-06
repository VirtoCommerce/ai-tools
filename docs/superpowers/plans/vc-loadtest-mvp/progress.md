# vc-loadtest MVP — build progress

Brief: `docs/superpowers/plans/2026-12-04-vc-loadtest-mvp-goal.md`. Spec: `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md`.
Started 2026-12-06 07:38 UTC. Hours are the wall-clock of the agent's work, not a person's.

Worktrees: `ai-tools` → `/home/danil/_VIRTO/ai-tools-vc-loadtest-mvp` (branch `feat/vc-loadtest-mvp`, no upstream);
harness → `/home/danil/_VIRTO/vc-loadtests` (branch `feat/vcst-6059-harness`).

## §11a criteria

| # | Criterion | State | Evidence |
|---|---|---|---|
| 1 | Two consecutive sprint runs through `/loadtest sprint` | not done | |
| 2a | Migrated 26-18 → INCONCLUSIVE | not done | |
| 2b | Substituted `summary.json` → DEGRADED / FAIL | not done | |
| 2c | Stand NO-GO (stock + group 3 orders) → GO after fixes; group 4 without orders → NO-GO that stays | not done | |
| 3 | Threshold-failed run (exit 99) in history and ES | not done | |
| 4 | Session drop → `/loadtest-run --resume` to the report | not done | |
| 5 | Debug run gates the PR | not done | |
| 6 | Cleanup permission → NO-GO, nothing deleted | not done | |
| 7 | Migrated 26-19 → INCONCLUSIVE by completed orders, not clean | not done | |
| 8 | `run.json` engine + reset fields; sampled stock = golden | not done | |

## Tasks

| Task | Status | Estimate h | Spent h |
|---|---|---|---|
| VCST-6073 vc-init bridge | done | 10 | ≈1.2 (agent wall-clock) |
| VCST-6059 harness | done | 22 | ≈1.5 (agent wall-clock) |
| VCST-6072 plugin core | in progress | 29 | |
| VCST-6065 /loadtest-stand | in progress (subagent) | 26 | |
| VCST-6070 /loadtest-script | in progress (subagent) | 31 | |
| VCST-6061 /loadtest-report | in progress (subagent) | 44 | |

## VCST-6073 — vc-init bridge tools — done

**Plan.** Spec §2.4, §3, §6, §10 q10. Files: `plugins/vc-init/bridge/{allowlist,run}.mjs`, new committed
`bridge/loadtest.test.mjs`, `skills/project-init/{write-secrets-decl,profile-set,gen-profile}.mjs`,
`scripts/lib/project-profile.mjs` (+ vc-fix's copy), `README.md`, `plugin.json` 0.12.0, `CHANGELOG.md`.
Proxy: D-001 (groups, pins as task args, who enforces what). Review decisions: D-003.

**Built.** Tools `loadtest-dispatch` (group `loadtest-dispatch`, re-binds `github-pat`), `loadtest-stand`
(group `loadtest`, the two new stand password secrets), `loadtest-publish` (group `loadtest-publish`,
re-binds `jira-token`). Each resolves `scripts/tools/{dispatch,stand,publish}.mjs` from the vc-loadtest
install (`trustedOnly` on the inner side). Pins `--pin repo=…`, `--pin workflow.run=…`,
`--pin workflow.export-es=…`, `--pin host=…` live only in the task declarations; the inner side validates
them and sets `VC_LOADTEST_PINS` after dropping the caller's env. No session route.

**Commits.** `b55c14ef` (code), `b66144d8` (ledger).

**Gates.**
- `node --test plugins/vc-init/bridge/*.test.mjs` → `ℹ pass 141` / `ℹ fail 0` (131 before; 10 new loadtest tests).
- `npm run context:check` → exit 0; `0 breach(es)`, DOC-002…DOC-008 all at baseline.
- `npm run env:sync:check` → `every env-loader copy matches its source (31 copies)`.
- `npx tsx --test scripts/unit/gen-profile.test.mjs scripts/unit/reconcile-profile.test.mjs` → `ℹ pass 23`.
- Temporary check (not committed): a fresh `gen-profile` run in an isolated `VC_FIX_HOME` keeps
  `loadtest: {"harnessPath":"/x"}` next to `perf`.

**Review.** `/code-review high`: 4 findings — 3 fixed (axis switch left a dangling secret binding; a value
flag swallowed the next flag; a shadowed helper name), 1 moved to VCST-6065 (the stand script reads
`LOADTEST_*` before loading the env layers). Five-reader review (fresh subagent): 1 blocker (gen-profile
dropped the `loadtest` block — fixed) and 5 should-fix (all fixed or recorded in D-003).

**Open gates.** G-02 merge the vc-init change, G-03 tag `vc-init--v0.12.0` (human-gates.md).

## VCST-6059 — harness — done

**Plan.** Spec §6 (harness list), §6.1, §6.2, §7.1, §7.4a, §10 q1/q6/q8. Repo `/home/danil/_VIRTO/vc-loadtests`, branch
`feat/vcst-6059-harness`. Files: `K6_Platform/load-tests/{model.json, k6.config.js, main.js, lib/model.js, lib/metrics.js,
lib/utils.js, requests/{_ParentRequest,Token,Logout,CreateOrderFromCart}.js}`, `K6_Platform/{docker-compose.yml,Dockerfile.k6,README.md}`,
`K6_Platform/pipeline/{write-run-json.mjs, es-export.mjs, get-installed-version.ps1}`, `.github/workflows/{main.yml, es-export.yml}`, `.gitignore`.
No proxy question needed: every item is spelled out in §6; numbers are placeholders by the GOLDEN RULE (brief §3).

**Commits (local).** `7058e8c` (harness), `f92e16e` (review fixes). PR text: `pr-vc-loadtests.md`.

**Gates / checks (offline; temporary scripts in the session scratchpad, nothing committed).**
- k6 config and `main.js` loaded in Node with stubbed `k6/*` modules: `smoke` → 4 `per-vu-iterations` scenarios, 95 thresholds
  (per-operation empties from `InitRequests()`), sanity bound `p(95)<200000`, with `THRESHOLD_FACTOR=0.001` → `p(95)<200`;
  `sprint-closed` → throws "thresholds.sprint-closed are not derived yet"; unknown profile → throws.
- modelVersion `447ef39c` computed identically by k6 (`k6/crypto`) and by `write-run-json.mjs` (Node).
- `write-run-json.mjs`: exit-99 run with summary → `complete`, `thresholdsBreached: true`, `httpProtocols {"HTTP/2.0":120}`,
  k6 version line, platform version, `resetId: null`; no summary → `aborted`, runId `gh-<id>`.
- `es-export.mjs` against a mock ES → `statistic 1, errors 2`, tokens/password/cookies masked, exit 0.
- `python3 yaml.safe_load` on both workflows; `pwsh` parse of `get-installed-version.ps1` → ok.

**Review.** `/code-review high` (subagent): 6 important + 3 nits; five-role review: 0 blockers, ~12 should-fix. All fixed in
`f92e16e` except: `textSummary` from jslib stays (the harness already imports jslib at runtime); the derivation script and the
real ES/k6/Docker runs are acceptance steps (human-gates G-04…G-10).

**Not provable offline (→ acceptance-runbook):** a real smoke run (artifact, run.json engine fields, report.html), the exit-99
run kept in ES statistics, the `Dockerfile.k6` build, the ES export on the real cluster.

## VCST-6072 — plugin core — in progress

**Plan.** Spec §2.4, §3, §6. Files: `plugins/vc-loadtest/{.claude-plugin/plugin.json, package.json, LICENSE, README.md}`,
`knowledge/{run-folder.md, plugin-root.md}`, `scripts/lib/{core,history,branch-rules}.mjs` + the env-loader copies
(`scripts/maintenance/sync-env-loader.mjs` now lists vc-loadtest), `scripts/{run,init,chain,reference-check}.mjs`,
`scripts/tools/{guard,dispatch}.mjs`, `scripts/reference/run.mjs` + `fixtures/reference/run-json-engine/`,
`commands/{loadtest,loadtest-init,loadtest-run}.md`, root `package.json` (`loadtest:reference`), `plugins/CLAUDE.md`.
Wave 3 runs in parallel in three subagents on disjoint paths (stand / script / report); the lead integrates,
reviews and commits. No marketplace entry: publishing is after acceptance (spec §10 q13, brief §2 — gate).

**Checks so far (temporary, scratchpad, nothing committed).**
- `History` against a local bare remote: first sync creates the orphan branch, two runs written, pin, commit+push,
  a second clone syncs and sees both runs, the pin and `find()`; a non-JSON file is refused.
- `dispatch.mjs` with a fake `gh`: dispatch on main (`profile=sprint` resolved to `sprint-closed` at that sha);
  head ≠ checked sha → refused; fix branch touching `model.json` → refused; branch touching only `graphql/` →
  dispatched with `dumpRequests=true`; unknown profile → refused; dump on a sprint run → refused; export-es → its
  pinned workflow; without the bridge → exit 2.
- End to end through the real bridge: `run.mjs --inner loadtest-dispatch --pin …` with a caller-set
  `VC_LOADTEST_PINS={"repo":"evil/repo"}` → the plugin script dispatched to the TRUSTED pins
  (`VirtoCommerce/vc-loadtests`, `main.yml`).
- `preflight()`: a stand checked before the last run ended → refused with the reason.
- `npm run loadtest:reference -- run` → `6 of 6 reference cases pass` (item 8, incl. the harness's real
  `write-run-json.mjs` on fixture inputs).
