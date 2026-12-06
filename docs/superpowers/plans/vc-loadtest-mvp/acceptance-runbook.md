# vc-loadtest MVP — acceptance runbook

For the one person who runs the human acceptance session (spec §11a). Everything below needs the real stand, CI,
Jira or a merge — the offline half is already proven (`npm run loadtest:reference`, progress.md). Two sittings:
**A** (setup + smoke-level proofs, ≈2 h of attention, ≈1 h of CI) and **B** (two sprint runs, mostly waiting).
Record each result in progress.md's criteria table with the evidence path named here.

Conventions: `$H` = the harness clone (`/home/danil/_VIRTO/vc-loadtests`), `$P` = `<ai-tools>/plugins/vc-loadtest`.
Claude Code runs in `$H` with `claude --plugin-dir $P` until the plugin is in the catalog. Evidence goes to
`$H/test-results/acceptance/` (gitignored) and, summarised, into progress.md.

## 0. Before the session — the human gates

Work through `human-gates.md` §Before acceptance in order: G-01 push + PRs, G-04 tar copy, G-05/G-06/G-07 harness
secrets and accounts, G-08 merge the harness PR, G-09 branch rules, G-02 merge the ai-tools PR, G-03 the
`vc-init--v0.12.0` tag, G-10 the Dockerfile test build, then the owner decisions (thresholds approval, `cleanup.allow`).
Then reinstall/update vc-init so the bridge has the three tools (`node "$VC_RUN" --where` lists
`vc-init-loadtest*` once declared).

## Sitting A

### A1. Onboarding (`/loadtest-init`)
1. In `$H`: `/project-init` if there is no `project-profile.json` (github and jira as PAT axes), then
   `/project-init --add-env vcptcore_loadtest` (stand URLs + one `JmeterAccount1001–5000` walk account).
2. `/loadtest-init` → confirm the proposed pins (repo `VirtoCommerce/vc-loadtests`, `workflow.run=main.yml`,
   `workflow.export-es=es-export.yml`, host `vcptcore-loadtest.govirto.com`) and the Jira project.
3. In a terminal: `vc-secrets set loadtest-admin-password`, `vc-secrets set loadtest-account-password`, `vc-secrets trust`.
4. `/loadtest-init --check` → expected `status: ready` (or only the owner-decision problems).
**Evidence:** the check output → `test-results/acceptance/A1-init-check.json`.

### A2. History migration + the derived numbers (unblocks every verdict)
1. `node $P/scripts/migrate-legacy.mjs` — dispatches `es-export.yml`, downloads the artifact, writes the
   `legacy-sprint-closed` line to `loadtest-history` and pushes. Expected: ≈47 run indices, the 26-18 and 26-19 runs
   present (`platform__3.1071.0__2026-09-22__21-14-52`, `platform__3.1076.0__…`).
2. `node $P/scripts/derive-thresholds.mjs` → a proposed `model.json` patch with the rules applied. The **owner**
   reviews and merges it as a harness PR (owner decision O-01).
3. Re-prove the judge on real data (§11a items 2a and 7): copy the two migrated run folders (the JSON only — no raw
   error documents; check them for credentials and client data) into `$P/fixtures/reference/report-legacy-26-18/` and
   `…/report-legacy-26-19/` next to the synthetic ones with the approved `model.json` verdict values, and run
   `npm run loadtest:reference`.
**Expected:** 26-18 → INCONCLUSIVE with environment-data errors (18 "Changed quantity is unavailable" on
CreateOrderFromCart); 26-19 → INCONCLUSIVE by the completed-orders rule (114 orders), `clean: false`.
**Evidence:** the reference-check output → `A2-reference.txt`; the history commit sha.

### A3. Stand reference case (§11a item 2, third bullet; item 8 second half)
0. **Confirm the platform API shapes the build could not observe** (each an `UNCONFIRMED:` line in
   `$P/scripts/lib/platform-api.mjs`): `users/search` max `take`; order search `responseGroup: "WithItems"` returns
   line items with `productId` + `quantity`; `catalog/listentries` → `listEntries` with `type:"product"` and the
   tracking filter; `products/plenty?respGroup=ItemInfo` carries `trackInventory`; `PUT inventory/plenty` creates a
   missing warehouse record; `GET api/assets` lists `results[].name`; the golden ZIP entry name and casing
   (`VirtoCommerce.Inventory.json`); push-notification search returns `notifyEvents`; the wishlist cart type
   `"Wishlist"`; the platform's encrypted backup reads with the plugin's WinZip-AES reader (D-004 flip signal).
   `/loadtest-stand check` on the real stand exercises all of them; a shape that differs is a fix in that file, then
   `npm run loadtest:reference` again. Capture each confirmed shape in the kb (`kb_capture`, deployment
   `vcptcore_loadtest`, anchor = the endpoint).
1. `/loadtest-stand golden` once on a known-good stock state → the golden Inventory ZIP (encrypted; then gate
   G-12: `init.mjs golden-secret`, `vc-secrets set loadtest-golden-password`, `trust`, delete the `.password` file).
2. Zero the stock of 3 products the scenarios buy (admin UI) and leave group 3 orders from the previous run.
3. `/loadtest-stand check` → expected **NO-GO** with both reasons (stock, orders).
4. `/loadtest-stand` (fixes) → deletion under `cleanup.allow`, stock return wait, carts cleared, restore, reindex,
   repeat check → expected **GO**; the summary shows sampled stock equal to the golden ZIP's values.
5. Remove all orders of one group 4 account (951–1000), run `/loadtest-stand` → expected **NO-GO** "group 4 account
   without orders" that the fixes do not clear; restore that account's order afterwards (place one by hand).
**Evidence:** `.vc-loadtest/stand.json` after each step → `A3-*.json`.

### A4. Cleanup permission live (§11a item 6, live half — the offline proof is reference case `stand`)
1. Temporarily set `cleanup.maxOrders` below the current group-3 order count **on a local branch only** (never
   pushed), run `/loadtest-stand --unattended`.
**Expected:** NO-GO "more orders than cleanup.maxOrders", the order count unchanged afterwards. Revert the edit.
**Evidence:** `A4-stand.json` + the order count before/after.

### A5. Debug run gates the PR (§11a item 5, live half)
1. On a scratch sprint id, make `/loadtest-script` find a mechanical diff, then make its fix wrong in a way the
   schema check PASSES but the run fails — e.g. edit the fix branch's request class (or the document's variable
   name) so the changed operation returns a GraphQL error at run time. (A field the schema lacks is caught by the
   schema check before any smoke: that also counts as an attempt, but dispatches nothing.)
   `/loadtest-script` → expected: three debug smokes fail, **no PR**, a hand-off with the branch and the last run.
   Only this live run proves: the `LOADTEST_DUMP` / `LOADTEST_RESP` / `LOADTEST_ERROR` parsing of a real Actions
   log, a real lane HAR with the password masked (and the HARs masked or removed after compare), the head_sha
   discard rule, and `script-check.mjs verify-main` before the official run.
2. Let it fix correctly → expected: debug smoke green, the PR opened with the run link and the per-operation table,
   `/loadtest` stops "waiting for PR #N". Merge it (a person), `/loadtest --resume` → continues from main.
**Evidence:** the three run links, the PR URL, the state.json excerpt → `A5-*.md`.

### A6. Threshold-failed run kept (§11a item 3)
`node $P/scripts/run.mjs start --profile smoke --threshold-factor 0.0001`, then `node $P/scripts/run.mjs wait`,
`node $P/scripts/run.mjs register`, then `node $P/scripts/report.mjs <runId> --no-publish` (judges the run and commits
it to `loadtest-history`, posts nothing to Jira). The factor reaches k6 only as this run's workflow input
`thresholdFactor` → `-e THRESHOLD_FACTOR=…` from `main` (spec §11a item 3: "an `-e` override, never committed"); no file
changes.
**Expected:** k6 exit 99, the job red at its last step, `run.json` `thresholdsBreached: true`, the run registered and
in the history (`official: false`), and the ES debug index plus its `__statistic` index present (Grafana / ES query).
**Evidence:** `A6-run.json`, the history path, the ES index names.

## Sitting B

### B1. Two consecutive sprint runs through `/loadtest sprint` (§11a item 1; items 4 and 8 on real runs)
1. Start a stopwatch for the person's own time. `/loadtest sprint` → script (no change, or a PR the person reviews
   and merges) → stand (cleanup under the standing permission) → run (≈2.5 h) → report → Jira comment.
2. **Session drop (item 4):** during the first run's wait, close Claude Code; reopen and `/loadtest-run --resume`
   (or `/loadtest --resume`) → expected: finds the run by id and goes on to the report.
3. Second run: the next day or after the next build — the same `/loadtest sprint`.
**Expected:** two published comments on the sprint tasks — two runs **with no vc-loadtest code change between them**
(spec §11a item 1: they may be the "Debugging" runs of §1a only then; otherwise two more runs are needed); `run.json` of both carries the k6 version, the image
sha256, `HTTP/2.0` and the golden reset id (item 8); the person's time is measured and compared with ≈1.2 h (§1a).
**Evidence:** the two comment links, the two history paths, the stopwatch numbers → progress.md.

## After acceptance
All criteria green ⇒ the owner decides publishing: the catalog entry and `vc-loadtest--v0.1.0` (release process
Step 5a), off by default (spec §10 q13). That is a separate release PR, not part of this build.
