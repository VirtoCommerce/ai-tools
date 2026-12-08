---
description: Set up vc-loadtest for a harness clone — the stand's env and walk account (through /project-init), the loadtest profile block and the three pinned bridge tasks (through vc-init), and an access check. Run once per machine and harness clone.
argument-hint: "[--check]"
disable-model-invocation: true
---

# /loadtest-init

Onboarding **on top of vc-init** (spec `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md` in ai-tools, §2.4,
§3, §8). vc-init is the only writer of `project-profile.json` and of the vc-secrets declarations; this command
never edits either by hand, never asks for or types a password or token, and never writes a pin into the profile.

Resolve `$pluginRoot` first (`$pluginRoot/knowledge/plugin-root.md`). Every script runs **from the harness clone**
(`VirtoCommerce/vc-loadtests` for us; the client's own harness repository for them) — `cd` there.

`$ARGUMENTS` = `--check` ⇒ do only step 5.

## 1. The harness clone and vc-init

- The working folder must be a clone of the harness with `K6_Platform/load-tests/model.json` (the VCST-6059
  harness). If it is not, stop and say so.
- `project-profile.json` missing ⇒ run vc-init's `/project-init` here first. The github and jira axes must be
  **PAT** axes (stored in vc-secrets): `loadtest-dispatch` and `loadtest-publish` have no session route.
- The stand must be a project env of this clone (`.env.<env>` with `BACK_URL`, `FRONT_URL`), and the browser walk
  needs one group-3 pool account (`JmeterAccount1001–5000`) in `test-accounts.local.json`. Both come from
  `/project-init --add-env <env>` (the env name is `model.json` → `environment.name` with `_` for `-`), never
  from this command.

## 2. Propose

```bash
node "$pluginRoot/scripts/init.mjs" propose
```

It prints the pins it read from the clone — `repo` (the origin remote), `workflows.run` and
`workflows.export-es` (the workflow files in `.github/workflows/`), `host` (the env's `BACK_URL` host) — and the
profile block. Show them to the operator in one short table and ask for the Jira project key the sprint load-test
tasks live in. **Ask the operator to confirm each pin** — they are the security boundary of the three tools
(§2.4): the repository and the only workflows `loadtest-dispatch` may start, and the only stand host
`loadtest-stand` may touch. Never invent a value the proposal left empty; fix the clone (or the env) instead.

## 3. Apply

```bash
node "$pluginRoot/scripts/init.mjs" apply --repo <owner/name> --run-workflow <file.yml> \
  --export-workflow <file.yml> --host <stand host> --jira-project <KEY> [--ref <branch>]
```

`--ref <branch>` is **test mode**: the harness PR is not merged yet, so runs and the ES export dispatch from that
branch instead of `main`. It becomes the trusted pin `ref` of `vc-init-loadtest-dispatch` (the operator sees it at
`vc-secrets trust`) and `loadtest.baseRef` in the profile. Such runs are never official and stay out of the trend
(the verdict says "run from <branch>, not main"); `/loadtest-script` still needs `main`. Use it only when the
operator asks for it, say so in the summary, and re-apply without `--ref` once the harness PR is merged.

`--shim <path>` (test mode, with `golden-secret` too) makes the tasks start that vc-init bridge instead of the
installed shim — `<ai-tools checkout>/plugins/vc-init/bridge/run.mjs` while vc-init 0.12.0 is not released. The
session then needs `VC_RUN` set to the same file. Whatever that file holds when a tool runs is what receives the
tokens, so only on the operator's request, on their own checkout; re-apply without `--shim` after the release.

It writes the `loadtest` block (harness path, env, Jira project) through vc-init's `profile-set.mjs`, and the
tasks `vc-init-loadtest-dispatch`, `vc-init-loadtest`, `vc-init-loadtest-publish` with their `--pin` args through
vc-init's `write-secrets-decl.mjs --loadtest`. Relay its `operatorSteps` exactly — the operator runs them **in a
terminal**, never in chat:

- `vc-secrets set loadtest-admin-password` — the stand's admin account (order deletion, the Inventory restore,
  reindex). It lives only in vc-secrets; CI has a separate read-only account (§2.4).
- `vc-secrets set loadtest-account-password` — the JmeterAccount pool's password (the sample sign-in check).
- `vc-secrets trust` — it prints each task with its pins; the operator checks repo, workflows and host before `y`.

Then the operator restarts nothing: the bridge reads the declaration on every call.

## 4. The load model is a person's

Tell the operator what in `model.json` is still theirs (`check` lists it): the groups' step → request-class
table (filled from the code, to confirm), the thresholds and verdict parameters (derived by
`scripts/derive-thresholds.mjs` from the migrated legacy runs and approved in a harness PR — a sprint run refuses
to start before that), and `cleanup.allow` / `cleanup.maxOrders` — the standing permission to delete group 3's
orders (§5.1). This command never writes any of them. The client questionnaire (no model yet) is Post-MVP.

## 5. Check

```bash
node "$pluginRoot/scripts/init.mjs" check
```

Print its `ok` and `problems` as two short lists. `ready` ⇒ the next step is `/loadtest sprint` (or the history
migration, `node "$pluginRoot/scripts/migrate-legacy.mjs"`, once). Problems that only a person can fix (branch
rules on `loadtest-history`, a secret not set, a model value not approved) are named as such — never worked around.
