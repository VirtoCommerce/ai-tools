# PR — VirtoCommerce/vc-loadtests: `feat/vcst-6059-harness` → `main`

**Title:** VCST-6059: harness for vc-loadtest — model.json, summary/run.json, workflow inputs, ES export, pinned engine

**Push and open (a person — G-01):**

```bash
cd /home/danil/_VIRTO/vc-loadtests
git push -u origin feat/vcst-6059-harness
gh pr create -R VirtoCommerce/vc-loadtests --base main --head feat/vcst-6059-harness --title "VCST-6059: harness for vc-loadtest — model.json, summary/run.json, workflow inputs, ES export, pinned engine" --body-file /home/danil/_VIRTO/ai-tools-vc-loadtest-mvp/docs/superpowers/plans/vc-loadtest-mvp/pr-vc-loadtests.md
```

## Body

Harness changes the vc-loadtest plugin needs (spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` in
ai-tools, §6, §6.1, §6.2, §7.1, §7.4a; owner decisions §10 q1, q6, q8). The owner (Dan-BV) agreed to these
workflow changes in §10 q8.

**The load model is one file.** `K6_Platform/load-tests/model.json` holds the groups (shares, account ranges,
journey steps, step → request-class map), the profiles `smoke` and `sprint-closed` (as today: 50 VUs, 30 min
ramp-up, 120 min plateau), the thresholds per profile, the verdict and stand parameters and the cleanup
permission. `k6.config.js` builds scenarios and thresholds from it instead of the `LOAD` constant. Its versions
are hashes of the canonical JSON (`lib/model.js`); thresholds are not hashed.

**No invented numbers.** Thresholds, `minEffect*`, `minSamples`, `standErrorLimit`, `cleanErrorLimit`,
`minOrdersPct` and `stockFloor` are `null` until derived from the legacy runs and approved by the owner in a
follow-up PR. `sprint-closed` refuses to start while its thresholds are `null`; `smoke` runs.
`cleanup.allow` is `null` too: the owner writes the standing permission to delete group 3's orders.

**Results.** `handleSummary` writes `summary.json` (schemaVersion, profile, the two versions, the metrics with a
per-operation and per-group plateau breakdown, `op_errors` rate per operation, `orders_completed`) to a separate
`results/` volume; `pipeline/write-run-json.mjs` writes `run.json` on `always()` (k6 version + extensions, image
tar + sha256, HTTP protocols used, exit code, platform and module versions, runner); both and the k6 web
dashboard `report.html` are uploaded as `loadtest-<runId>`. Requests carry a `phase` tag (ramp / plateau).

**Workflow.** Inputs `profile`, `runId`, `thresholdFactor` (smoke only, 0–1, one run — to prove a failed run is
kept), `dumpRequests` (smoke only); `run-name: loadtest <runId>`; `concurrency: vcptcore-loadtest` without
cancelling the running one; `timeout-minutes` 20 / 200; k6 exit 99 is a result (statistics on `!cancelled()`,
artifact and run.json on `always()`, the job is marked failed at the end); `--include-system-env-vars=false`;
secrets per step, passed through env, never pasted into script text; `permissions: contents: read`.

**Secrets out of logs.** The test accounts' password is no longer a literal in `lib/utils.js` (secret
`LOADTEST_ACCOUNT_PASSWORD`, passed with `-e`). The error log was `JSON.stringify(response)` — the request
headers (bearer token) and, for a failed sign-in, the password — and the same went into the `httpErrors` tag in
ES. Now one `LOADTEST_ERROR {json}` line per failed request: status, codes, messages, short payload (never for
the sign-in), body. `LOADTEST_DUMP` lines only with `dumpRequests`, without `authorization`.

**Engine.** CI loads a frozen, versioned tar (`k6-elasticsearch-v1.3.0-es0.3.0.tar`); `Dockerfile.k6` pins
every version for the one test build (k6 v1.8.3, xk6 v1.5.1, the ES extension at a main commit, Go 1.26).

**History export.** `es-export.yml` + `pipeline/es-export.mjs`: one-off export of every run index's statistics
and its error documents (messages scrubbed) as an artifact, for the plugin's migration.

**Before merging / the first run (a person):** see `K6_Platform/README.md` §Before the first run — copy the tar
to its versioned name, add `LOADTEST_ACCOUNT_PASSWORD`, switch `PLATFORM_USER_*` to a read-only account, rotate
the accounts' password, set the branch rules, build `Dockerfile.k6` once.

**Verified offline:** the k6 config and `main.js` load with stubbed k6 modules (profiles, scenarios, the 95
thresholds, the sanity bound and a factor of 0.001); `write-run-json.mjs` on a complete exit-99 run and on an
aborted one; `es-export.mjs` against a mock Elasticsearch (pagination, scrub, one failed index). Not run here:
a real k6 run, the workflow, the Docker build — those are the acceptance session.

Reviewed: `/code-review high` (6 important, 3 nits — all fixed in the second commit) and a five-role review.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
