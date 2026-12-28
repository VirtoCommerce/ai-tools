# vc-loadtest — where we are (2026-12-24) and how to continue

The resume point for work on the plugin. Answer the owner in Russian, briefly; the owner's principle is "as simple as
possible". Full history: [progress.md](progress.md); decisions: [decisions.md](decisions.md) (latest D-105); deferred
items: [followups.md](followups.md); stages: [stages.md](stages.md).

## State

**Stages 0–3 are closed; vc-loadtest 0.8.4 is on main.**

| Version | ai-tools PR | What | Tag |
|---|---|---|---|
| 0.8.2 | #827 | fixes from the first live sprint check (26-27) | — |
| 0.8.3 | #828 | values from answers (H1), the coverage walk | `vc-loadtest--v0.8.3` |
| 0.8.4 | #831 | the stand's module set comes from VirtoStart, MFA excluded (D-105) | `vc-loadtest--v0.8.4` |

**The live check of sprint 26-27** went through the whole chain. The script is in vc-loadtests PR #242 (branch
`loadtest/sprint-26-27`, **open, not merged**). The official run `lt-sprint-closed-20261222-144133Z-eecb` was **FAIL**:
p95 failed for GetProductRecommendations, GetFullCart, Token, ClearCart and GetOrders; 21 % of CreateOrderFromCart failed.

**Why it failed (lab, 2026-12-23/24).** Scripts, report and slides are in vc-loadtests, branch `lab/ab`, folder `lab/`
(`lab/README.md` lists what is where).
- The harness is not the cause. The storefront's new `bought-together` recommendation is (x-recommend
  `GetBoughtTogetherProductIdsAsync`). Every call runs two uncached queries over `HistoricalEvents`: a COUNT
  (p50 1.4–2.2 s) and a JOIN on `SessionId`, which has no index (p50 4.4–7 s). They take about 60 % of the database, and
  every other SQL query slows from 1.5 to 44–69 ms.
- Without this call the new harness passes every p95 threshold of `sprint-closed`, with medians 3–8× lower. Confirmed by
  CI run 51521292460 (branch `loadtest/new-no-bought-together`, not for merge).
- Filed as **VCST-7437** (x-recommend, Draft). Slides: https://claude.ai/artifact/2FHxX9bUsqGaBus3n22NUg.
- Left for stage 2 of the study: GetFullCart makes about 80 SQL queries per call against 30 in the archive (48 to prices
  against 16), and GetMe 24.6 against 11. Prompt: `lab/NEXT-SESSION.md`.
- The 21 % of failed orders is a script defect, not the stand: `operations/cart.ts` sends `quantity: 1`, and products with
  `packSize` 2 get `PRODUCT_PACK_SIZE_LIMIT` (F-62).

**The vcptcore-loadtest stand.**
- VirtoStart's module set without MFA (vc-deploy-dev #7362, #7363).
- App Insights reports again (vc-deploy-dev #7368): the ApplicationInsights module ≥ 3.1007 (SDK 3.x) reads only
  `APPLICATIONINSIGHTS_CONNECTION_STRING` (Key Vault `vcptcore`, secret `appinsights-connectionstring-vcptcore-loadtest`).
  There was no telemetry from 2026-12-22 09:47 to 2026-12-23 16:21.
- The old stand PRs vc-deploy-dev #7348 and #7349 are open and stale; they can be closed (on the owner's yes).

## Next for the plugin (in order)

1. **F-62, quantity in the script.** The next `/loadtest-script` takes the quantity from `packSize` / `minQuantity` of the
   GetProduct response (H1 names the place). Then finish PR #242; only the owner merges it.
2. **F-66, the owner's decision on bought-together while VCST-7437 is open.** The storefront makes this call, so the script
   keeps it, and official runs will FAIL. Options: (a) keep it, and the report names the cause; (b) drop the call from the
   script for now, with a note in the report. Thresholds are not changed.
3. **F-63, App Insights in the stand check.** `/loadtest-data` gives NO-GO when the stand's App Insights is silent.
   Otherwise the cause cannot be proven from the database, as happened on December 22–23.
4. **F-64, report breakdown.** GetProductRecommendations by `model` (a request tag) and SQL per call per operation from
   App Insights (together with VCST-6071, Post-MVP). The per-operation p95 without these breakdowns is what hid the cause.
5. **F-65, HistoricalEvents growth.** Every run adds rows, and bought-together gets more expensive run after run.
   `/loadtest-data` at least shows the row count; whether to delete the pool's events after the zero point is the owner's call.
6. **F-47 (extended), local runs.** The recipe was proven in the lab (`lab/lab-run.sh`): image `k6-elasticsearch:local`,
   network `vc-loadtests-local_default`, lowercase index names only, a profile of at least 15 min ramp-up + 40 min plateau
   (a 40-line cart takes about 20 min to fill; a short profile places no orders).
7. After 1–2: `/loadtest-data` → a new official 26-27 run (the owner starts it) → `/loadtest-report`.

## Rules in force

- The owner starts CI load runs. Local load only from docker against vcptcore-loadtest, strictly one at a time.
- Merging PRs, tags, closing PRs, Jira — only on the owner's yes. The plugin never merges a PR.
- Secrets only through vc-secrets; never read or print the values. If the gpg agent is locked — `vc-secrets unlock`.
- Every plugin PR goes through `/code-review high` in a loop until a clean pass.
- App Insights: `az login` (with expired MFA — `az login --use-device-code --tenant bc03e660-5e3a-45c4-bf5c-b75489f78923`),
  app id `558ca102-6b96-4509-823d-d3f0dd25081f`. In KQL `last` and `kind` are reserved words. Tell COUNT from the JOIN by
  `startswith 'SELECT COUNT(*)'`: the JOIN also has `ORDER BY COUNT(*)`.
- The local Grafana (:3000) mounts provisioning from the folder it was started from. With no datasource, recreate it from
  `~/_VIRTO/vc-loadtests/K6_Platform/local`: `docker compose -p vc-loadtests-local up -d --no-deps --force-recreate grafana`.

## Where things are

| What | Where |
|---|---|
| The plugin | ai-tools `main`, `plugins/vc-loadtest/` |
| Load-test project state (no secrets), 26-27 reports, Claude's memory, the general RESUME | vc-loadtests, branch `backup/2026-12-23-loadtest-workspace` |
| The lab: scripts, stage-1 report, stage-2 prompt, slides source, run summaries | vc-loadtests, branch `lab/ab`, folder `lab/` |
| Lab harnesses | vc-loadtests: `lab/old-12.26` (archive), `lab/ab` (archive with the new requests), `lab/new` (new, profile `lab`), `loadtest/new-no-bought-together` |
| A/B run of 12-23 | vc-loadtests, branch `loadtest/legacy-ab-26-27` |
| Governance (VCST-7135) | ai-tools: `feat/VCST-7135-agent-governance`, `governance/pr1…pr3`; `docs/superpowers/plans/vc-governance-p0/RESUME.md` on `governance/pr3-vc-governance` |
