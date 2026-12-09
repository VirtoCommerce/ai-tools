---
description: The whole load-test sprint cycle in one command — /loadtest-script → /loadtest-stand → /loadtest-run → /loadtest-report on the sprint branch loadtest/sprint-<NN-NN>, resumable from the first unfinished step; the harness's loadtest-gate merges the result. Usual call: /loadtest 26-20.
argument-hint: "<sprint NN-NN> [--resume]"
disable-model-invocation: true
---

# /loadtest

The sprint cycle of spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §3 and §3a. Resolve
`$pluginRoot` (`$pluginRoot/knowledge/plugin-root.md`), work **from the harness clone**, and keep the chain's state in
`.vc-loadtest/state.json` through `scripts/chain.mjs` — never by editing the file.

**Nobody is asked anything in this cycle.** Each sprint has its own branch `loadtest/sprint-<NN-NN>`; everything the
sprint changes — the script, the journal `reports/<NN-NN>/decisions.json`, the run, the verdict, the report — is
committed there. When the report is pushed, the harness's `loadtest-gate` workflow judges the branch by machine rules
and squash-merges it into main: an official PASS, DEGRADED or FAIL merges (FAIL is an official result); INCONCLUSIVE,
a smoke, or a branch that touched the methodology does not. Nothing here opens a PR or merges.

## Start or continue

```bash
node "$pluginRoot/scripts/chain.mjs" begin --sprint <NN-NN> [--profile <profile>]   # a new /loadtest <NN-NN>
node "$pluginRoot/scripts/chain.mjs" next                                           # --resume, or after any step
```

`begin` continues the sprint branch from origin when it exists, else cuts it from main and pushes it. On an
unfinished chain it does not start a new one: it says which step is next. A chain of another sprint that is not
finished stops `begin` — finish it, or `chain.mjs end`.

## The steps

Before each step print one line: `Launching skill /loadtest-<step>`. Run each step exactly as its own command file
says (`$pluginRoot/commands/loadtest-<step>.md` — read it when you reach the step), then record the outcome with
`node "$pluginRoot/scripts/chain.mjs" set <step> <done|blocked|stopped|failed> [--note …]`.

1. **script** — `/loadtest-script <NN-NN>`: smoke of the branch, two walks per group, triage, fixes, debug smoke
   (≤ 3 attempts, mechanics only). `passed` ⇒ `set script done` and go on at once. `blocked-product` or
   `blocked-debug` ⇒ `set script blocked --note "<outcome>"`: `next` then names the report step — run
   `/loadtest-report --blocked --sprint <NN-NN>` (no run; the sprint's report says why), and end.
2. **stand** — `/loadtest-stand` (check → fixes → repeat check). GO ⇒ `set stand done`. A NO-GO after the repeat
   check, or a cleanup outside `cleanup.allow` / over `cleanup.maxOrders` ⇒ `set stand stopped --note "<reason>"` and
   stop: the stand is not ready, and that is said in the summary.
3. **run** — `/loadtest-run <profile>`: the official run on the sprint branch at the sha the debug smoke passed. A run
   already going in CI is waited for again by id, never relaunched. Aborted ⇒ `chain.mjs retry` (stand and run back
   to pending, at most once per chain), then the stand step again; a second abort is reported as INCONCLUSIVE.
4. **report** — `/loadtest-report <runId>`: verdict, delta, findings, the sprint folder `reports/<NN-NN>/` with
   `report.md` and `report.html`, the commit and push on the branch, the Jira comment. Then `set report done` and
   `chain.mjs end`.

## What stays a person's

Only what the cycle never does by itself: a change of the methodology (`model.json`, thresholds, `check()`,
the pipeline) — a person's PR to main; and the ruleset on main. A new epoch is not a question: the report says which
actions started one and why.

## Summary

End with the §3.1 shape: one line per step (✓ / ✗ / …), the verdict (or BLOCKED and why), new epochs, and where the
report and the comment are — not a dump.
