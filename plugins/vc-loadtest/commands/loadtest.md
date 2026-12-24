---
description: "One command per sprint — bring the k6 script in step with the live storefront on the sprint branch loadtest/sprint-<NN-NN> (/loadtest-script), then prepare the stand (/loadtest-data), launch the run (/loadtest-run), then judge it and write its report page (/loadtest-report), resumable from the first unfinished step. Usual call: /loadtest 26-25."
argument-hint: "<sprint NN-NN> [sprint|smoke] [--resume]"
disable-model-invocation: true
---

# /loadtest

Write to the operator in the language they write in. Present results as [`knowledge/presenting.md`](../knowledge/presenting.md) says. Resolve `$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`),
work **from the harness clone**, and keep the chain's state through `scripts/chain.mjs` — never by editing
`.vc-loadtest/state.json`.

## Start or continue

```bash
node "$pluginRoot/scripts/chain.mjs" begin --sprint <NN-NN> [--profile <sprint|smoke>]   # a new /loadtest <NN-NN>
node "$pluginRoot/scripts/chain.mjs" next                                                # --resume, or after a step
```

On an unfinished chain `begin` does not start a new one: it names the next step. A chain of another sprint that is
not finished stops `begin` — finish it, or `chain.mjs end`.

## The steps

Before each step print one line: `Launching /loadtest-<step>`. Run each step exactly as its own command file says
(`$pluginRoot/commands/loadtest-<step>.md` — read it when you reach the step), then record the outcome with
`node "$pluginRoot/scripts/chain.mjs" set <step> <done|blocked|stopped|failed> [--note …]`.

1. **script** — `/loadtest-script <NN-NN>`: two browser walks per group, the comparison with the script's files,
   the fixes on the sprint branch (within `knowledge/harness-rules.md`), the dry-run, the short smoke, the
   interactive report page and the sprint's ONE pull request. `passed` ⇒ `set script done` and go on at
   once. `blocked-product` or `blocked-smoke` ⇒ `set script blocked --note "<outcome>"`, show the page and the PR, and
   stop: no run is made. `blocked-secret` ⇒ give the operator its command, wait, then continue the script step.
2. **data** — `/loadtest-data`: check the stand, delete the pool's orders since the zero point after the operator's
   yes to the exact question (D-091), clear the pool's carts, restock, reindex only if the search lags, check again.
   GO ⇒ `set data done` and go on. NO-GO ⇒ `set data stopped --note "<the first reason>"` and stop: no run on a stand
   that is not ready. The operator declined the deletion ⇒ the same stop.
3. **run** — `/loadtest-run <profile>` on the sprint branch at the sha the smoke passed (the official run: the only
   one that does not go to the debug index), right after the stand's GO. A run already going in CI is waited for again
   by id, never relaunched. Registered ⇒ `set run done` and go on. Aborted ⇒ `set run failed --note "aborted"` and
   stop: a retry needs the stand prepared again — the next `/loadtest` sends it to `/loadtest-data` first.
4. **report** — `/loadtest-report <runId>`: the verdict and the page, recorded in `reports/<NN-NN>/` on the sprint
   branch, so the sprint's PR carries it. The script marks the step done itself; then `chain.mjs end`. A stop ⇒
   `set report stopped --note "<its line>"`.

## Summary

One line per step (✓ / ✗ / …), the verdict with its reasons, the two pages (the script update's — shown when its
step ended — and the run's `report.html`, opened in the browser as `knowledge/presenting.md` says), the PR link with the request to the operator to merge it when they
agree (`/loadtest-script` §6 — the plugin never merges), the run's id and k6 exit code.
