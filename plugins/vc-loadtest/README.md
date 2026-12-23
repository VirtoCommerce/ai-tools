# vc-loadtest — load testing for Virto Commerce (in development; stage 1: script update + run)

**This file is the plugin's normative description.** Change it in the same commit as the behaviour it describes.

> Can make mistakes: check what it writes before relying on it.

This stage ships four commands: `/loadtest-init` (set up), `/loadtest-script` (bring the k6 script in step with the
live storefront), `/loadtest-run` (the CI run) and `/loadtest` (both, once per sprint). The report and the stand
preparation come in the next stages, one at a time; until then the stand is prepared by hand.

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

Depends on **vc-init ≥ 0.14.0** (the short profile, profile-set, the secret declarations with vc-loadtest's tasks and
its browser lane, the `$VC_RUN` bridge, install-deps) and **vc-secrets ≥ 0.4.0** (`has`: is the token stored, without
reading it). Node ≥ 22; one npm dependency, `graphql`, installed by `/loadtest-init` through vc-init's install-deps.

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
   never leaves it). Every commit is fetched, but no history file over 1 MB (old load results and archives): if the
   default branch itself holds a bigger file, init fetches everything. vc-init's ignore lines move to `.git/info/exclude`, so no tracked file of the harness changes. An
   empty repository, or one without `K6_Platform/load-tests/model.json`, stops here — generating a harness for a
   client is not built yet. Azure Repos is cloned and then stops — running the load on Azure Pipelines is not built
   yet.
5. **From the clone**: the workflow that runs the load, found by its content in `.github/workflows` (asked only when
   that is not one file); the repository's default branch; the stand name (`model.json` `environment.name`); the stand
   host. vc-init declares vc-loadtest's tasks with these as **pins** (`write-secrets-decl --loadtest`): with the
   repository token the dispatch task may start only that workflow in that repository, from the default branch or a
   sprint branch `loadtest/sprint-<NN-NN>`, and with the stand's passwords the stand task may sign in only to that host. `vc-secrets trust`
   again shows and approves them.
6. **The stand's passwords**: `loadtest-admin-password` (the admin above) and `loadtest-account-password` (the load
   accounts in `model.json`, which the script check also walks with).
7. **The browser lane** of the script update (D-060): `config/mcp-playwright-chrome.config.json` (Chromium, a HAR of
   every walk) and the `.mcp.json` entry `playwright-chrome` → `vc-secrets run playwright-chrome.loadtest`, both kept
   out of the harness's git (`.git/info/exclude`, with `test-results/`, `.vc-fix/`, `.vc-loadtest/`); vc-init declares
   that server bound to `loadtest-account-password` — the same secret, no copy.
8. **The check** — what a run still misses, reported, never written: `model.json` thresholds for the sprint; on
   GitHub the token's push right and the run workflow active; the lane declared, recording a HAR, in `.mcp.json`. Then
   the **live checks**, a table of real attempts: this folder writes `test-results/`; the repository holds every secret
   the run workflow reads (names only); the admin signs in on the stand; the first pool account of `model.json` signs in
   with the store, as the storefront and k6 do; the storefront answers; the browser lane of the script update starts
   (through vc-secrets, as Claude Code starts it), receives the pool password and opens the storefront
   (`scripts/lib/lane-check.mjs`, no sign-in). The sign-ins go through the bridge tool
   `loadtest-stand whoami` (`scripts/tools/stand.mjs`): the passwords stay in it, only the pinned host is called, each
   sign-in is tried once. The platform's `code` decides what a failure is: only `login_failed` (a wrong password, or on a
   Production stand also a locked account) is a refusal; `two_factor_required` and the rest are stand settings,
   reported with the stand's reason and never recorded. The tool itself writes a refusal to `.vc-loadtest/sign-in-refused.json` the
   moment it happens, per host and user name (`scripts/lib/sign-in.mjs`), so neither a timeout nor a re-run sends the
   same wrong password again; a sign-in whose answer never came counts the same. The tool checks that record before
   every sign-in, whoever calls it; the operator stores the right password, then init runs with `--retry-sign-in <id>`
   (`admin`, `pool`), which lifts that account only. An untrusted declaration (one an interrupted run wrote) makes it a `trust` step, before any
   sign-in. Then: restart Claude Code once.

The three answers are offered from this folder's `project-profile.json` when it holds them (`init.mjs --suggest`), each
as an option next to «Other». A clone an earlier run left part way (the branch checked out, the harness files missing)
is finished on the next run: the missing tracked files are written back, and nothing else is touched.

A first setup takes two terminal rounds, each one block of commands run in order: `trust` and the repository token
(the clone needs it); then, after the clone, `trust` of the pins it read and the stand's two passwords.

Every secret goes the same way: `vc-secrets has` says whether the project holds it (from the store, never the value,
and only in a folder trusted for the project); a stored one gets one question, «Use it or overwrite it?»; a missing one
the `set` command. The command shows each terminal step as a one-line `bash` block (the app gives it a Run button) and waits for "done" in
the chat — not in a question form, which would hide the block.

The stand URL is `https://<host>` (a DNS name, no port, no path) or `http://localhost:<port>` for a local copy of a
stand. An existing profile whose access to that code host is a session login (gh-cli / az-login) stops init: change
it to a PAT with `/project-init` first. A GitHub MCP server the project already declares is kept as it is.

Script: `scripts/init.mjs` (`--repo-url --stand-url --admin-login [--run-workflow] [--retry-sign-in admin|pool]`, or `--suggest` alone), run again after
every operator step. One JSON report: `status` `needs-trust` | `needs-secrets` | `needs-workflow` | `no-harness` |
`ready` | `incomplete` | `stopped`; `secrets` (name, purpose, stored, and vc-secrets' reason for "unknown");
`setCommands`; `operatorSteps`; with `ready` / `incomplete` also `pins`, `standName`, `ok`, `problems`, `live` (id, ok true/false/null, detail). Exit 1 = stopped
on what the repository holds; 2 = cannot go on — a plugin missing or too old (vc-init < 0.14.0, vc-secrets < 0.4.0,
checked before anything is written), an unreadable profile or trust file, a session-login axis, a failed write: relay
and stop; 3 = an answer refused: ask it again.

## The harness contract

The plugin reads only: `K6_Platform/load-tests/model.json` (`schemaVersion: 1` — groups, profiles, thresholds, verdict
parameters) with the harness's own `lib/model.js`; the run workflow's inputs `profile`, `runId`, `thresholdFactor`
(smoke only); the artifact `loadtest-<runId>` with `run.json`, `summary.json`, `report.html`; the `LOADTEST_ERROR {json}`
lines of the job log. No versioning: before every run the plugin checks the script against the live site and updates
it (ADR, D-044).

## `/loadtest-script <NN-NN>` — the script update

On the sprint branch `loadtest/sprint-<NN-NN>` (made from the harness's default branch, or continued from origin):

1. **Two browser walks per VU group** on the lane above, signed in as the first account of the order-creating group's
   pool — the login typed as text, the password by its NAME `LOADTEST_ACCOUNT_PASSWORD`; each step marked before it
   starts; the HAR saved per walk.
2. **Triage** against the script's **files** (no request dump, D-046): the calls of each group from `model.json`
   (`steps` × `requestMap`), the documents from `graphql/`, the variables' shape from `getVars()` in `requests/`. Every
   difference and every misbehaviour goes into one bin — follow, finding, noise — by rule; nobody is asked (D-052).
   Only the steps a walk performed are compared (a step marked missing — no control, no password — is left out),
   and a step whose calls the previous step's action already sent is not a stop. A finding that stops a user action
   the run needs blocks the run.
3. **Fix** on the branch: the mechanical follows are applied (documents, variables, renames); the agent wires the rest
   in `requests/` / `scenarios/`. Before every push the whole branch diff against the default branch may touch only
   `graphql/`, `requests/`, `scenarios/` and `reports/<NN-NN>/`, and no `check()` / `assertions()` may be removed or
   changed (D-051).
4. **Smoke** in CI on the branch at the pushed sha, at most three attempts: complete, k6 exit 0, no k6 exception, no
   `LOADTEST_ERROR` of class product or script, every changed operation called. Its sha is where the official run goes.
5. **One before/after HTML page**, `K6_Platform/load-tests/reports/<NN-NN>/script-update.html`, built from the one
   journal `reports/<NN-NN>/decisions.json` (D-053): what the live site does, what the script did, what changed (the
   diff), what was left as a finding, the smoke. A person reviews the branch through a normal PR.

Script: `scripts/script-check.mjs` — `begin`, `walk-plan`, `mark`, `save-har`, `triage`, `schema`, `fix`, `smoke`,
`report`.

## `/loadtest-run [sprint|smoke]` — the CI run

Dispatches the run workflow through the pinned bridge tool `loadtest-dispatch` (repository, workflow and default
branch are the trusted task's pins), waits (polls every 5 minutes, resumable), and downloads the artifact and the job
log into `test-results/<runId>/`. Where a run starts: the default branch or the sprint branch; an **official** run only
from the sprint branch, at the sha its smoke passed (a later commit that touches only `reports/<NN-NN>/` keeps it). The
tool itself refuses a sha that is not the head of the ref, and a sprint branch that leaves the allowed paths or loosens a
check. One run on the stand at a time. Aborted runs are recorded as such; exit 99 (thresholds breached) is a result.
Every run carries `resetId: "unknown"` until the stand stage. Script: `scripts/run.mjs` — `start`, `wait`,
`register`, `resume`.

## `/loadtest <NN-NN>` — once per sprint

The script update, then the run, resumable from the first unfinished step (`scripts/chain.mjs`). The verdict and the
report come with the next stage.

## Offline reference cases

`node scripts/reference-check.mjs` (from the plugin folder) runs the real modules on
`fixtures/reference/` — preflight, branch rules, run.json, the log lines, the script side from files, the comparison
with a walk, the smoke judge, the page. No bridge, no network.
