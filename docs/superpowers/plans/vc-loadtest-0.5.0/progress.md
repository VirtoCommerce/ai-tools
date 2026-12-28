# vc-loadtest 0.5.0 — progress

Goal: `docs/superpowers/plans/2026-12-16-vc-loadtest-0.5.0-goal.md`. Worktree `/home/danil/_VIRTO/ai-tools-lt050`,
branch `feat/vc-loadtest-0.5.0` (from `origin/main` 72a97211, up to date at start).

## Decisions

`date | question | decision | rests on | reversible`

- 2026-12-16 | env:check / seed:dry-run need .env.local secrets, absent in worktree | owner-proxy DECIDED: not run, documented exception §5.8 (option A); no secret file copied, not run from another checkout | spec §5.8 + §3; release-process.md Step 3 "Two prerequisites" | yes

- 2026-12-16 | `--debug` is refused by vc-init's bridge allowlist (loadtest-dispatch run flags) | owner-proxy DECIDED: option A — add `"--debug": BOOL` to `plugins/vc-init/bridge/allowlist.mjs`, two cases in the committed `bridge/loadtest.test.mjs`, vc-init 0.15.0 in the same release PR, vc-loadtest depends on vc-init >=0.15.0 | spec §5.7b (the interface is a flag), CHANGELOG precedent (0.13.0/0.14.0 shipped with vc-loadtest), release-process §Step 5a | yes, until the tag

## HUMAN_GATE

- Before merging #802: the owner runs `npm run env:check && npm run seed:dry-run` in a checkout of `feat/vc-loadtest-0.5.0` that has their own secrets, and confirms both exit 0 (release-process Step 3).
- Merge VirtoCommerce/ai-tools#802 (release PR, squash-merge recommended) — the owner.
- After that merge: push tags `vc-init--v0.15.0` (first) and `vc-loadtest--v0.5.0` (release-process §Step 5a).
- Merge VirtoCommerce/vc-loadtests#229 (debugMode input). Until merged: a smoke runs as before, a debug run of a full
  profile is refused with that reason.
- Close VirtoCommerce/vc-loadtests#228 — the owner; its content goes onto the sprint branch, with `_carriedOver`
  written and `_changes` dropped.
- Acceptance: `/loadtest-script 26-25` with the released plugin.
- Push tag `vc-init--v0.15.0` (first, or in the same step as `vc-loadtest--v0.5.0`) after the owner merges the release PR — vc-loadtest 0.5.0 needs vc-init >=0.15.0.

## Section 6 — real data (read only)

Inputs, built with `git archive` / `git show` into the session scratchpad (nothing in `lt-final` changed): base = harness
`origin/main` (88f4abd); branch = `origin/loadtest/sprint-26-25` with PR VirtoCommerce/vc-loadtests#228's three files
(`model.json`, `k6.config.js`, `lib/utils.js` from `origin/harness/26-25-model-config`, 7523351) on top. HAR:
`lt-final/test-results/chk-26-25-20261216T123517Z/har/` (8 walks, 4 groups). Versions with the harness's own `lib/model.js`.

1. **modelVersion `447ef39c → bde47e47`** — the owner's expectation, exactly. profileVersion unchanged (smoke `764a923b`,
   sprint-closed `c52a07b8`).
2. Branch + #228 as they are: `critical: comparability` for the step map of all four groups; four new pauses
   (`searchSubmit` 1–2, `cartReview` 3–6, `placeOrder` 2–4, `orderPage` 3–6) `critical: load`, each with its user
   action from the comment; `lib/utils.js` helpers (`think`, `checkoutAddress`, `addressInput`) → `script`;
   `logValidationErrors` → `script`; 7 new operations without a threshold listed. **Three refusals, as expected:**
   `GetStore → InitializeApplication` and `Categories → GetCategory_Tree` "renamed without _carriedOver", and
   `thresholds.sprint-closed._changes` (a new `_` key; only `_carriedOver` may change). With #228 corrected
   (`_carriedOver` written, `_changes` dropped): **no refusal**; two renames "carried over, re-derive" and the removal of
   `WhiteLabelingSettings` and `AddOrUpdateCartShipment_UpdateAddress`, all `critical: thresholds`.
3. **dry-run passes** on branch + #228 with the sprint's HAR: Group1 165 requests / 328 checks, Group2 155 / 308,
   Group3 106 / 210, Group4 45 / 88; 0 failed checks, 1.5 s. On the branch alone (no #228) it fails, as it should:
   `conf.delay.searchSubmit / cartReview / placeOrder / orderPage` are read and k6.config.js has none (the workaround in
   `scenarios/think-time.js`). Two things the HAR taught the dry-run: one operation name carries two documents
   (`GetCategory` tree vs info) — answers are matched by name AND root fields; the walk puts one line in the cart, so
   the order loop runs to one line (it checks the wiring, not the volume).
4. Refusals on the corrected branch: `conf.probability` changed → "k6.config.js: conf.probability changed — …";
   `GetMe` p95 +100 → "thresholds are derived, never written by the script update"; `.github/workflows/main.yml` →
   "the workflow, the pipeline and the image never change on a sprint branch"; an existing pause changed → refused;
   a new host in `requests/` → refused.
5. `script-update.html` built in the scratchpad: the critical block starts right after the verdict (before the cards),
   `447ef39c` and `bde47e47` in it, no `<script>`, `<link>`, `src=` or `url(`. The PR description was built too
   (section "Critical — owner approval needed" first).

## Not verified

- Nothing ran against a stand or in CI (forbidden here): `fix` push with real classes, `pr` against GitHub, the
  dispatch tool's contents-API path, `blocked-secret` with a real whoami, the workflow change of #229 — all covered only
  by offline reference cases and the scratchpad runs of section 6.
- `npm run env:check` — exit 1, "Missing CORE environment variables (required for any run): ADMIN, ADMIN_PASSWORD,
  USER_EMAIL, USER_PASSWORD". Cause: the worktree has no `.env.local` / `test-accounts.local.json` (release-process Step
  3 names this as a prerequisite, not a failure). Not run by exception §5.8, no values substituted.
- `npm run seed:dry-run` — exit 1, the same message (`[config] Missing CORE environment variables …`), the same cause.
  Not run by exception §5.8, no values substituted.
- `npm run graphql:fixtures:validate` — RUN with the main checkout's (gitignored) schema cache copied into the worktree:
  exit 1 = drift findings (the documented outcome, not a crash): 81 passed / 5 failed, all five sales-rep fixtures
  (`customerSalesReps`, `salesRepCustomer`, `salesRepCustomers`, `salesRepOrderFilterRules`, `salesRepOrders`) against
  a cache from 2026-12-10. This branch changes nothing under `test-data/` — pre-existing drift, reviewed.
- The plan's decision journal (`feat/vc-loadtest-plan:docs/superpowers/plans/vc-loadtest/decisions.md`) does not yet
  have the D-063 row: that branch is outside this goal's push permission. D-063 is recorded in
  `plugins/vc-loadtest/knowledge/harness-rules.md` and the README.

## Log

- 2026-12-16 ai-tools `feat/vc-loadtest-0.5.0`: 9 commits in section order (5.1 rules → 5.2 classify → 5.3 pr → 5.4
  page → 5.5 fixes + dry-run → 5.7b debug → 5.6 reference → 5.8 release → review fixes). reference-check 80/80,
  bridge suite 17/17, `npm test` 3901 pass / 0 fail, `context:check` exit 0.
- `/code-review high` ai-tools: 7 findings, 6 fixed (k6/http alias, host-suffix address, removal of a still-sent
  operation's threshold, whole `operations` deleted, versions error shown, poll stop on head lookup), 1 skipped (README
  in the release commit → squash-merge).
- Harness worktree `/home/danil/_VIRTO/lt-debug-mode`, branch `feat/loadtest-debug-mode` from origin/main 88f4abd: 2
  commits. `/code-review high`: 1 finding (early-failed debug run recorded debug:false), fixed.
- PRs: https://github.com/VirtoCommerce/ai-tools/pull/802 · https://github.com/VirtoCommerce/vc-loadtests/pull/229 —
  open, not merged.

- 2026-12-16 start. `git fetch origin` in `/home/danil/_VIRTO/lt-final` updated remote-tracking refs only (no branch,
  file or index of the clone changed).
