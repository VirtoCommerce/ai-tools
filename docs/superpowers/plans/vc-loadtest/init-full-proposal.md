# /loadtest-init that covers every later command — proposal (2026-12-15)

Source: inventory of the save branch `save/vc-loadtest-mvp-2026-12-14` (every command and tool) against the released
init 0.2.0. Goal (owner): after `/loadtest-init` no later command asks the operator for a setting or to store a
credential. Runtime decisions (which orders to delete, replace the golden ZIP) stay with the commands.

## What later commands need, and where it would come from

| Need | Used by | Proposed source |
|---|---|---|
| repository URL, code host, owner/name | all | **asked** (1); host and name derived (as 0.2.0) |
| stand URL, admin login | /loadtest-data | **asked** (2, 3) |
| stand name | data, script, report | derived: `model.json` `environment.name` (one value — fixes the "stand" vs model-name split) |
| harness clone (default branch) | everything | **init clones** into the empty folder through the bridge (MVP `clone`) |
| workflow pins `run`, `export-es` | run, script, report | derived from `.github/workflows` (MVP `proposeWorkflows`); asked only when not exactly one match |
| host pin | data | derived from the stand URL |
| `vc-init-loadtest*` tasks + pins | run, data, report | declared by vc-init `write-secrets-decl --loadtest` — **needs a vc-init release** |
| `github-pat` (`ado-pat`) | all | as 0.2.0: `has` → use/overwrite or `set` |
| `loadtest-admin-password` | data | same flow as the token |
| `loadtest-account-password` (pool) | data, script walk | same flow; the walk account = first pool account from `model.json` (no `/project-init` lane) |
| Jira site, project key, e-mail + `jira-token` | report publish | **asked** when Jira is on; same token flow |
| `VC_RUN` / `VC_SECRETS` in `.claude/settings.local.json` | all scripts | written by init (MVP), "restart Claude Code" at the end |
| readiness | — | final `check`: admin + one pool sign-in, GitHub push + Actions rights + ruleset, what `model.json` still lacks (thresholds, `cleanup.allow`, `stockFloor`) — reported, never written |

## Flow (the operator's view)

1. One form: repository URL · stand URL · admin login · Jira yes/no (+ a second form with site, key, e-mail when yes).
2. `trust`, then the code token (use/overwrite or `set`) — the clone needs it. The command is shown in the message
   AND inside the question (F-36).
3. Init clones, derives the pins and the stand name, declares the loadtest tasks → `trust` again (new tasks/pins).
4. Passwords and the Jira token: one question for those already stored («use / overwrite»), `set` for the rest.
5. `check` → one readiness table; "restart Claude Code".

Two `trust` rounds are unavoidable: the pins come from the clone, and the clone needs the trusted token.

## Work

1. **vc-init PR** (0.13.0 + tag `vc-init--v0.13.0`): port `write-secrets-decl --loadtest <pins>` and
   `--loadtest-golden` from the save branch.
2. **vc-loadtest PR** (0.3.0, `vc-init >=0.13.0`): init as above; F-36 in the command.
3. Bugs found in the other commands (migrate-legacy repo object, blocked report path, Jira host precedence, …) go
   with those commands' stages, not here.

## Decisions for the owner

- Test mode (`baseRef`, `--shim`): keep as hidden flags for developers, or drop from the client init.
- Walk account: the pool account + `loadtest-account-password`, or the `/project-init` Playwright lane (MVP).
- Golden ZIP password: ask at init (optional), or keep it lazy in `/loadtest-data golden` (the ZIP does not exist yet).
- Jira: asked at init, or asked later by `/loadtest-report`.
- Azure Repos: clone only (dispatch is GitHub-only today, F-28) — init says so and stops after the clone.

## Owner's answers (2026-12-15)

- **No test mode.** Every sprint works in its own branch until the current report, then it is merged into main — the
  sprint branch is the cycle's business (`/loadtest`), not init's. Init: no `baseRef`, no `--shim`; the default branch.
- **Walk account:** the load pool from `model.json` (first account of the pool), password `loadtest-account-password` —
  no `/project-init` lane; `/loadtest-script` is changed to read it at its own stage.
- **Golden ZIP password:** lazy, in `/loadtest-data golden`.
- **Jira:** not in init; `/loadtest-report` asks and sets up publishing itself.

So init asks: repository URL · stand URL · admin login (one form). Secrets in init: the code token,
`loadtest-admin-password`, `loadtest-account-password`.

## Plan (final)

1. **vc-init 0.13.0** (PR + tag `vc-init--v0.13.0`): port `write-secrets-decl --loadtest <pins>` from the save
   branch — pins `repo`, `workflows.run`, `workflows.export-es`, `host` (no `ref`: no test mode); the secrets
   `loadtest-admin-password`, `loadtest-account-password`; `--loadtest-golden` too (used later by `/loadtest-data`).
2. **vc-loadtest 0.3.0** (`vc-init >=0.13.0`): init = one form (repository, stand, admin login) → trust + code token
   → clone (default branch) → derived pins, stand name, pool account → `--loadtest` → trust → the two passwords
   (use/overwrite or set) → check (admin + pool sign-in, GitHub push/Actions/ruleset, `model.json` gaps) → readiness
   table + "restart Claude Code". F-36: the command goes into the question text.

## After the clone: what the repository holds (owner, 2026-12-15)

- **A harness** (`K6_Platform/load-tests/model.json`): go on — pins, stand name, pool, the loadtest tasks, passwords,
  check.
- **Empty (no branches) or no harness:** stop with a clear message — "this repository holds no harness yet;
  generating one for a client is a separate part, not built yet" (D-041, F-29). The profile and the token are kept.
  Later (F-29) this branch becomes the client questionnaire → generated `model.json`, k6 scripts and the two workflows
  as a PR to the client's repository (merged by a person), then init goes on as with a harness.
- **Azure Repos:** cloned, then stop — running the load on Azure Pipelines is not built yet (F-28).
