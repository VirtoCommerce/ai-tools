# vc-loadtest — load testing for Virto Commerce (in development; first stage: init)

**This file is the plugin's normative description.** Change it in the same commit as the behaviour it describes.

> Can make mistakes: check what it writes before relying on it.

This stage ships one command. The load-test cycle (script check, stand data, the CI run, the report) comes in later
stages, one at a time.

## Install

**In development**: listed in the ai-tools catalog as a preview; each stage of the cycle arrives in its own
release. Install it in the project folder (it pulls vc-init and vc-secrets with it):

```bash
claude plugin marketplace add VirtoCommerce/ai-tools
claude plugin install vc-loadtest@ai-tools --scope project
```

Working on the plugin itself, load it from a checkout instead, together with its dependencies:

```bash
claude --plugin-dir <ai-tools>/plugins/vc-loadtest --plugin-dir <ai-tools>/plugins/vc-init --plugin-dir <ai-tools>/plugins/vc-secrets
```

Depends on **vc-init ≥ 0.13.0** (the short profile, profile-set, the secret declarations with vc-loadtest's tasks, the
`$VC_RUN` bridge) and **vc-secrets ≥ 0.4.0** (`has`: is the token stored, without reading it). Node ≥ 22, built-ins
only — nothing to install.

## `/loadtest-init`

Run in the project folder; an empty folder is fine. It sets up **everything the later vc-loadtest commands need**, so
none of them asks for a setting or for a credential to be stored; the one exception is the golden Inventory ZIP's
password, created with the ZIP by `/loadtest-data golden`. Jira publishing is set up by `/loadtest-report`.

1. One form, three typed answers: the **harness repository URL**, the **stand URL**, the **stand's admin login**.
2. vc-init reads the code host from the link — `github.com` ⇒ GitHub, `dev.azure.com` / `<org>.visualstudio.com` ⇒
   Azure Repos, anything else is refused — and, with no `project-profile.json` yet, writes a **short** one
   (`onboarding: { complete: false, by: "loadtest" }`); an existing profile is kept. vc-fix, vc-test and vc-perf stop
   on a short profile and ask for the full `/project-init`, which completes it. The settings go to the profile's
   `loadtest` block through vc-init's `profile-set.mjs`:
   `{ repo: { host, url, name }, stand: { url, adminLogin, name } }`.
3. **The repository token** (`github-pat` or `ado-pat`) is declared in vc-secrets; `vc-secrets trust`, then the
   token — the clone needs it.
4. **The clone**: the harness repository's default branch into this folder, through the vc-init bridge (the token
   never leaves it). vc-init's ignore lines move to `.git/info/exclude`, so no tracked file of the harness changes. An
   empty repository, or one without `K6_Platform/load-tests/model.json`, stops here — generating a harness for a
   client is not built yet. Azure Repos is cloned and then stops — running the load on Azure Pipelines is not built
   yet.
5. **From the clone**: the workflow that runs the load (`run`) and the one that exports the results (`export-es`),
   found by their content in `.github/workflows` (asked only when that is not one file each); the stand name
   (`model.json` `environment.name`); the stand host. vc-init declares vc-loadtest's tasks with these as **pins**
   (`write-secrets-decl --loadtest`): with the repository token the dispatch task may start only those two workflows in
   that repository, and with the stand's passwords the stand task may sign in only to that host. `vc-secrets trust`
   again shows and approves them.
6. **The stand's passwords**: `loadtest-admin-password` (the admin above) and `loadtest-account-password` (the load
   accounts in `model.json`, which the script check also walks with).
7. **The check** — what the later commands still miss, reported, never written: `model.json` thresholds for the
   sprint, `cleanup.allow`, `stand.stockFloor`; on GitHub the token's push right, the two workflows active, the
   ruleset on `main`. Then: restart Claude Code once.

Every secret goes the same way: `vc-secrets has` says whether the project holds it (from the store, never the value,
and only in a folder trusted for the project); a stored one gets one question, «Use it or overwrite it?»; a missing one
the `set` command. The command shows each terminal step as a code block **and** inside the question that waits for it.

The stand URL is `https://<host>` (a DNS name, no port, no path) or `http://localhost:<port>` for a local copy of a
stand. An existing profile whose access to that code host is a session login (gh-cli / az-login) stops init: change
it to a PAT with `/project-init` first. A GitHub MCP server the project already declares is kept as it is.

Script: `scripts/init.mjs` (`--repo-url --stand-url --admin-login [--run-workflow --export-workflow]`), run again after
every operator step. One JSON report: `status` `needs-trust` | `needs-secrets` | `needs-workflows` | `no-harness` |
`ready` | `incomplete` | `stopped`; `secrets` (name, purpose, stored, and vc-secrets' reason for "unknown");
`setCommands`; `operatorSteps`; with `ready` / `incomplete` also `pins`, `standName`, `ok`, `problems`. Exit 1 = stopped
on what the repository holds; 2 = cannot go on — a plugin missing or too old (vc-init < 0.13.0, vc-secrets < 0.4.0,
checked before anything is written), an unreadable profile or trust file, a session-login axis, a failed write: relay
and stop; 3 = an answer refused: ask it again.
