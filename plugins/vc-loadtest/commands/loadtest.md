---
description: The whole load-test cycle in one command — /loadtest-script → /loadtest-stand → /loadtest-run → /loadtest-report — resumable from the first unfinished step. Usual call: /loadtest sprint.
argument-hint: "[sprint|smoke|<profile>] [--resume]"
disable-model-invocation: true
---

# /loadtest

The chain of spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §3. Resolve `$pluginRoot`
(`$pluginRoot/knowledge/plugin-root.md`), work **from the harness clone**, and keep the chain's state in
`.vc-loadtest/state.json` through `scripts/chain.mjs` — never by editing the file.

## Start or continue

```bash
node "$pluginRoot/scripts/chain.mjs" begin --profile <profile or sprint>     # a new /loadtest <profile>
node "$pluginRoot/scripts/chain.mjs" next                                    # --resume, or after any step
```

`begin` on an unfinished chain does not start a new one: it says which step is next — continue from there (a
repeated `/loadtest` continues from the first unfinished step, §3).

## The steps

Before each step print one line: `Launching skill /loadtest-<step>`. Run each step exactly as its own command file
says (`$pluginRoot/commands/loadtest-<step>.md` — read it when you reach the step), then record the outcome with
`node "$pluginRoot/scripts/chain.mjs" set <step> <done|waiting-pr|stopped|failed> [--note …] [--pr N --pr-state …]`.

1. **script** — `/loadtest-script`. No change ⇒ `set script done --note "no change"` and go on at once. A fix opened
   a PR (only after its debug run passed) ⇒ `set script waiting-pr --pr N --pr-state OPEN` and **stop the chain**:
   "waiting for PR #N; run /loadtest --resume after the review". The official run is always from main after the
   merge (§3 [decided]). Three failed debug runs ⇒ `set script stopped` and hand the person the branch.
   - On `--resume` with a waiting PR: check it (`node "$VC_RUN" gh pr view N -R <repo> --json state,mergedAt,mergeCommit`).
     MERGED ⇒ `set script done --pr N --pr-state MERGED --merge-commit <sha>` and go on with the stand — the stand is
     prepared right before the run, not before the wait. CLOSED without merge ⇒ ask the person whether to run on
     the old script; never decide it.
2. **stand** — `/loadtest-stand` (check → fixes → repeat check). GO ⇒ `set stand done`. A NO-GO after the repeat
   check, or a cleanup outside `cleanup.allow` / over `cleanup.maxOrders` in an unattended run ⇒ `set stand stopped
   --note "<reason>"` and stop. Attended, a cleanup outside the permission is the one-line question of §5.1.
3. **run** — `/loadtest-run <profile>`. `run.mjs` records the run id in the chain; a run already going in CI is waited
   for again by id, never relaunched. Aborted ⇒ `node "$pluginRoot/scripts/chain.mjs" retry` (stand and run back to pending, at most
   once per chain — a second retry is refused and goes to the person), then the stand step again.
4. **report** — `/loadtest-report <runId>`: verdict, delta, errors, the Jira comment, the history commit. Then
   `set report done` and `node "$pluginRoot/scripts/chain.mjs" end`.

## What the person decides

Only what the individual steps decide: the merge of the script PR, a non-mechanical script change, a cleanup outside
the standing permission, a closed-unmerged PR, whether a DEGRADED signal is a regression. Everything else runs on.

## Summary

End with the §3.1 shape: one line per step (✓ / ✗ / …), the verdict and the comment link — not a dump.
