# vc-loadtest MVP — human gates

Everything the build could not do itself, because only a person may: what, why, the owner-proxy's
recommendation, the exact action, and what it unblocks. Work in order within each group.

## Before acceptance

| # | Gate | Why a person | Recommendation | Exact action | Unblocks |
|---|---|---|---|---|---|
| G-01 | Push the two local branches and open the PRs | nothing leaves the machine without a person (brief §2) | push and open as written | see each row's `pr-<repo>.md` | everything below |
| G-02 | Merge the ai-tools PR (vc-init 0.12.0 part reviewed as credential code) | merges are a person's (spec §10 q10: `/code-review` with no blockers, then the author merges) | merge — `/code-review high` and the five-reader review left no open blocker (progress.md §VCST-6073) | GitHub: review, then merge the ai-tools PR from `feat/vc-loadtest-mvp` | G-03 |
| G-04 | Copy the frozen k6 tar to its versioned name | Azure Blob write, outside the repo | do it before merging the harness PR (the workflow's default image is the versioned name) | in the `k6containerimage` storage account, container `k6-image`: copy `k6-elasticsearch.tar` → `k6-elasticsearch-v1.3.0-es0.3.0.tar`; overwrite neither | first harness run |
| G-05 | Harness GitHub secret `LOADTEST_ACCOUNT_PASSWORD` | secrets are a person's | add it with the JmeterAccount pool's current password, then G-07 | `gh secret set LOADTEST_ACCOUNT_PASSWORD -R VirtoCommerce/vc-loadtests` (typed at the prompt, never in chat) | every harness run |
| G-06 | Read-only stand account for CI | stand accounts and repo secrets are a person's (spec §2.4, §10 q8) | create a platform user with read access to `/api/platform/diagnostics/systeminfo` only; put it in `PLATFORM_USER_NAME` / `PLATFORM_USER_PASSWORD` | platform admin UI + `gh secret set` ×2 | the admin account stays only in vc-secrets |
| G-07 | Rotate the JmeterAccount password | stand data + a secret | after G-05: change the pool's password on the stand, update `LOADTEST_ACCOUNT_PASSWORD` and the operator's `loadtest-account-password` in vc-secrets | stand admin; `gh secret set …`; `vc-secrets set loadtest-account-password` | closes the literal left in git history |
| G-08 | Merge the harness PR | merges are a person's (the owner or the person they name, §10 q8) | merge after G-04…G-06 | GitHub | every plugin step against the stand |
| G-09 | Branch rules on vc-loadtests | repository settings are a person's (§10 q8) | `main`: PR required, 0 approvals, no force-push, no deletion; `loadtest-history`: no force-push, no deletion | GitHub → Settings → Rules | history protection; `/loadtest-init` push check |
| G-10 | Build `Dockerfile.k6` once (§6.2 test build) | the build machine needs Docker running; the build agent did not start a daemon | run it and record the result in the harness PR | `cd vc-loadtests && docker build -f K6_Platform/Dockerfile.k6 -t k6-es-test K6_Platform && docker run --rm k6-es-test version` | §6.2 policy 3 evidence |
| G-03 | Tag `vc-init--v0.12.0` | a release tag is a person's (`docs/release-process.md` Step 5a) | tag right after G-02, before the first `/loadtest-run` | `git checkout main && git pull && git tag vc-init--v0.12.0 && git push origin vc-init--v0.12.0` | vc-loadtest's `vc-init >=0.12.0` dependency resolves |

| G-11 | Store the stand passwords and trust the declarations | secrets are typed by a person, never in chat (brief §2) | after `/loadtest-init apply` | in a terminal in the harness clone: `vc-secrets set loadtest-admin-password`, `vc-secrets set loadtest-account-password`, `vc-secrets trust` (check repo, both workflows and host in the printed `--pin` args) | every `loadtest-*` tool |
| G-12 | Make the golden Inventory ZIP and store its password | a stand-state judgement ("stock is known-good now") + a secret | once, on a freshly reset stand | `/loadtest-stand golden`, then `node $P/scripts/init.mjs golden-secret`, `vc-secrets set loadtest-golden-password` (paste from `.vc-loadtest/golden/inventory-golden.zip.password`), `vc-secrets trust`, delete the `.password` file; keep a copy of the ZIP outside the stand | the golden reset id (§11a items 2c, 8) |
| G-13 | Install the plugin for acceptance | a person runs Claude Code | until it is in the catalog | `claude --plugin-dir <ai-tools>/plugins/vc-loadtest` in the harness clone; vc-init updated to the tagged 0.12.0 | the acceptance session |

## Owner decisions

| # | Decision | Why a person | Recommendation | Exact action | Unblocks |
|---|---|---|---|---|---|
| O-01 | Approve the derived thresholds and verdict parameters | §10 q1 [decided]: the owner approves the numbers in the harness PR | run `derive-thresholds.mjs` on the migrated legacy line (runbook A2), take its patch; check `ownerChecks.ordersRuleConflicts` is empty (else §11a item 7 conflicts — decide, never tune) | copy the printed patch into `K6_Platform/load-tests/model.json` in a harness PR; merge | every sprint run (they refuse before) and every verdict |
| O-02 | Choose `standErrorLimit` | not derivable: a clean run has no env-data error (D-005 item 7) | 0 (strictest) unless sign-in flakiness makes runs INCONCLUSIVE too often; any value below 11.5 % keeps 26-18 INCONCLUSIVE | set it in the same PR as O-01 | the env-data share rule |
| O-03 | Write the standing cleanup permission | §5.1 [decided]: written by a person, reviewed in model.json's PR | `cleanup.allow: { environment: "vcptcore-loadtest", store: "B2B-store", accounts: { prefix: "JmeterAccount", domain: "yopmail.com", from: 1001, to: 5000 } }`; `maxOrders`: twice the orders of the last clean run once known — until then leave it null and run the first big cleanup attended (§5.1) | a harness PR | unattended chains (`/loadtest sprint` without questions) |
| O-04 | Confirm the groups' step → request-class map in model.json | §4.1: "a person fills in the table once"; the build filled it from main.js/scenarios | review `groups.*.requestMap` against `main.js` / `scenarios/`, drop the `_filledBy` notes | the harness PR | `/loadtest-script` walk plan |
| O-05 | Wire `npm run loadtest:reference` into `gates.yml`? | D-006: it would act as a committed test on every PR | no for the MVP; revisit after acceptance | one line in `.github/workflows/gates.yml` if yes | — |
| O-06 | Order notification emails on the stand (§10 q3, still open) | a stand setting | turn off `Order.SendOrderNotifications` on `vcptcore-loadtest` (each created order mails a yopmail account) | platform settings | nothing in the MVP depends on it |
| O-07 | Publish vc-loadtest 0.1.0 after acceptance | §10 q13 [decided]: after all §11a pass | a release PR: marketplace entry (off by default), `vc-loadtest--v0.1.0` tag | `docs/release-process.md` | the team's `/plugin install` |
