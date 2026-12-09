---
description: Launch the load harness in CI for a profile (smoke or the sprint profile), wait for it, and register the run with its stand label — or continue a run after a dropped session (--resume).
argument-hint: "[sprint|smoke|<profile>] [--resume] [--run-id <id>]"
disable-model-invocation: true
---

# /loadtest-run

Spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` (ai-tools) §3, §6, §6.1, §7.1. Resolve `$pluginRoot`
(`$pluginRoot/knowledge/plugin-root.md`) and run every script **from the harness clone**. Profiles in the MVP:
`smoke` and the sprint profile (`sprint` = `model.json` → `sprint`, today `sprint-closed`); any other is refused.

## Resume (`--resume`, or a run already in `.vc-loadtest/state.json`)

```bash
node "$pluginRoot/scripts/run.mjs" resume [--run-id <id>] --once
```

It finds the run by its id in the state — or, given `--run-id` for a run this folder never recorded, by run-name
`loadtest <id>` among the harness's recent runs — and continues where it
stopped: still running ⇒ wait; completed ⇒ register; registered ⇒ the next step is `/loadtest-report <id>`. A run
already going in CI is never restarted.

## Launch

```bash
node "$pluginRoot/scripts/run.mjs" start --profile <profile>
```

`start` refuses (exit 3, with the reasons) when:

- a harness run is queued or running — one run on the stand at a time (§5.1; GitHub keeps only one launch
  waiting and a third cancels it);
- for a non-smoke profile: no GO from `/loadtest-stand`, or the stand was checked before the last run ended (a
  run must not start on data the previous one changed), or there is no sprint branch in the chain, or its debug
  smoke has not passed, or the branch head is not the `passedSha` the debug smoke passed at — a new commit needs a
  new debug smoke (§3a).

Relay a refusal in one line per reason and stop — never dispatch around it. It dispatches through the pinned
`loadtest-dispatch` tool — the official run with `--ref loadtest/sprint-<NN-NN> --sha <passedSha>`, a smoke on main —
with a run id it generates, and records the launch in the state. The tool itself refuses a sprint ref whose diff
against main leaves the allowed paths or changes a `check()` / `assertions()`.

## Wait

```bash
node "$pluginRoot/scripts/run.mjs" wait
```

Run it **in the background** (Bash `run_in_background`): it polls `gh run view` every 5 minutes and exits when the
run completes — never `gh run watch` (2.5 h of redraws). While waiting, say once what is running and that
`/loadtest-run --resume` continues it if the session drops. A run's `head_sha` other than the dispatched sha ⇒
discarded. A running run cannot be cancelled from here — a person cancels it in GitHub.

## Register

```bash
node "$pluginRoot/scripts/run.mjs" register
```

Downloads the `loadtest-<runId>` artifact (`run.json`, `summary.json`, `report.html`) and the job log into
`test-results/<runId>/`, appends the stand label (reset id from the `/loadtest-stand` result current at the launch,
else `unknown` — a separate history line) and checks `run.json` (schemaVersion; the engine fields k6 version, image
sha256, HTTP protocol; the reset id — missing ones become report caveats).

- An **aborted** run (no `summary.json`, or k6 exit neither 0 nor 99) is recorded as aborted. A retry goes only
  through a new `/loadtest-stand` (the stand has already changed) and at most once per chain without asking a person
  — never `gh run rerun`.
- Exit code 99 (thresholds breached) is a result, not a failure: the run is registered and judged.

Then: `/loadtest-report <runId>`. Runs launched in GitHub without Claude are picked up by
`node "$pluginRoot/scripts/run.mjs" reconcile` (the report runs it too).
