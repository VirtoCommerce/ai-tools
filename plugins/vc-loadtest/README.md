# vc-loadtest — load testing for Virto Commerce (in development: setup, script update, stand, run, report)

**This file is the plugin's normative description.** Change it in the same commit as the behaviour it describes.

> Can make mistakes: check what it writes before relying on it.

It ships six commands: `/loadtest-init` (set up), `/loadtest-script` (bring the k6 script in step with the live
storefront, in one pull request per sprint), `/loadtest-data` (prepare the stand), `/loadtest-run` (the CI run),
`/loadtest-report` (the verdict and its page) and `/loadtest` (all four, once per sprint).
What a sprint branch may change in the harness is **[`knowledge/harness-rules.md`](knowledge/harness-rules.md)**, the
one normative list (D-063, D-071). **D-051 superseded by D-063 (knowledge/harness-rules.md).** Since 0.5.0 the plugin
works only with **harness v2** — the TypeScript script in layers (`journeys/` → `pages/` → `operations/` → `core/`,
every load lever in `model.json` `methodology`); on the old script it stops with «harness is not v2». The stand
preparation (`/loadtest-data`) is for our stand only so far.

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

Depends on **vc-init ≥ 0.15.0** (`--debug` of the dispatch tool through the bridge; the short profile, profile-set, the secret declarations with vc-loadtest's tasks and
its browser lane, the `$VC_RUN` bridge, install-deps) and **vc-secrets ≥ 0.4.0** (`has`: is the token stored, without
reading it). Node ≥ 22; two npm dependencies, `graphql` and `typescript` (pinned to the harness's own version; the
dry-run transpiles the harness with it), installed by `/loadtest-init` through vc-init's install-deps.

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
parameters, `methodology`) with the harness's own `lib/model.js` (`modelVersion` = the hash of `modelVersionInput`:
groups, methodology and data); the files of harness v2 (`main.ts`, `operations/`, `pages/`, `journeys/`, `graphql/`,
`core/Step.ts` for the dry-run's step map, `core/AuthClient.ts` for the names of its REST calls); the run workflow's inputs `profile`, `runId`, `thresholdFactor`
(smoke only) and `debugMode` (when the workflow declares it, harness-rules.md §Debug mode); the artifact `loadtest-<runId>` with `run.json`, `summary.json`, `report.html`; the `LOADTEST_ERROR {json}`
lines of the job log. No versioning: before every run the plugin checks the script against the live site and updates
it (ADR, D-044).

## `/loadtest-script <NN-NN>` — the script update

On the sprint branch `loadtest/sprint-<NN-NN>` (made from the harness's default branch, or continued from origin):

1. **Two browser walks per VU group** on the lane above, signed in as the first account of the shared pool
   (`model.json` `accounts`, D-084; in an older harness, of the order-creating group's range) — the login typed as text, the password by its NAME `LOADTEST_ACCOUNT_PASSWORD`; each step marked before it
   starts; the HAR saved per walk. Then **one coverage walk** of no group (D-104): every kind of product the
   catalogue has — simple, with variations, configurable, sold in packs, with a minimum quantity — added to the cart
   with the page's own controls, then the checkout; its HAR feeds the forms and the hard-coded values only and never
   changes a group's steps, path or dry-run.
2. **Triage** against the script's **files** (no request dump, D-046): the calls of each group from `model.json`
   (`steps` × `requestMap`), the documents from `graphql/`, the variables' shape from the object `variables()` returns
   in the operation class of `operations/` that sends each operation (`super('<Name>'[, '<sub>'])`). Every
   difference and every misbehaviour goes into one bin — follow, finding, noise — by rule; nobody is asked (D-052).
   Only the steps a walk performed are compared (a step marked missing — no control, no password — is left out),
   and a step whose calls the previous step's action already sent is not a stop. A finding that stops a user action
   the run needs blocks the run. **H1** holds every constant of every `variables()` against what the page sent in
   every walk, the coverage walk included, and names the earlier answer's field the page took the value from — the
   script takes such a value from that answer, never as a constant (D-103; sprint 26-27 lost 21 % of its orders to a
   hard-coded `quantity: 1`).
3. **Fix** on the branch: the mechanical follows are applied (documents, variables, renames in `operations/`); the
   agent wires the rest — an operation class, its call in a page, and the step map, a carried-over threshold, a new
   pause in `methodology.think` or a journey when the storefront's path needs it. The base must be harness v2, else
   `fix` stops («harness is not v2»). Before every push the whole branch diff against the default branch is
   classified by the zones of [`knowledge/harness-rules.md`](knowledge/harness-rules.md)
   (`scripts/lib/branch-rules.mjs` `classifyBranchDiff`: `script` or `critical: comparability | load | thresholds`,
   `modelVersion` before and after), and a refused zone, a threshold number, a changed methodology value, a broken
   code rule of the sprint zone (its code is read against an allowlist: a k6 import, `http.`, `sleep(`, `__ENV`, a pause
   or chance that is not a methodology key, a number in a journey, anything the list lacks), a new host, or a removed or changed `checks()` entry stops the push. The classes go
   into the journal.
4. **Dry-run** in Node: every group once on this sprint's HAR — the TypeScript transpiled on load with `typescript`'s
   `transpileModule`, stub k6 modules, no stand, no password (D-076). It catches exceptions, journeys that end
   `failed` (or `skipped` at sign-in) in their `journey_outcome` sample, `console.error`, think names `methodology`
   lacks, requests the HAR has no answer for, loops (over 500 requests in one iteration), failing checks, and the
   actual step map against `requestMap` (an operation in an undeclared step, a request outside every `step()`, a step
   that sent none of its operations; an unreached step is listed as not covered). The smoke does not start until it
   passed at the branch head.
5. **Smoke** in CI on the branch at the pushed sha, always in the debug index, at most three attempts: complete, k6
   exit 0, no k6 exception, no `LOADTEST_ERROR` of class product or script, every changed operation called; the
   journeys' outcomes (`journey_outcome` per group and result, the «journey failed» lines) are shown next to the
   verdict as information, not part of it. Its sha is
   where the official run goes. An attempt at another sha is discarded, never reused; when every sign-in in CI failed
   with `invalid_grant` while the pool account signs in with the stored password, the attempt is `blocked-secret`,
   does not count, and the operator gets `gh secret set LOADTEST_ACCOUNT_PASSWORD -R <repo>` (the plugin never sees
   the value).
6. **One interactive report page**, `K6_Platform/load-tests/reports/<NN-NN>/script-update.html`, made right after the
   update for a reader who does not read code (D-086): every group's user path as blocks and arrows, read from the
   branch's `journeys/` and `pages/` code — the user's choices with their probabilities, the repeats, every request of
   each step with what the update added, removed or replaced in colour, what a step changes on the stand, a side panel
   per step and «Play a visit». Below it the details for the reviewer, built from the one journal
   `reports/<NN-NN>/decisions.json` (D-053) and the classes: the critical changes first (versions and «new history
   line», pages and journeys, thresholds, pauses, what the owner decides), the step map before and after, every
   operation with its evidence, the findings, dry-run and smoke with the journeys' outcomes, the full diff with
   critical files marked. One self-contained file: it loads nothing from outside.
7. **One pull request per sprint** from the sprint branch into the default branch — script, configuration and report
   together — opened, or its description updated, through the bridge's `gh`. Its description: the smoke and
   `passedSha`, the page, «Critical — owner approval needed», the rest. The plugin never merges it: the command hands
   the operator the page and the PR link and asks them in chat to merge it.

Script: `scripts/script-check.mjs` — `begin`, `walk-plan`, `mark`, `save-har`, `triage`, `schema`, `fix`, `dry-run`,
`smoke`, `report`, `pr`.

Running `/loadtest-script <NN-NN>` again — in a new session, after a plugin update — continues the sprint's open check
where it stopped: no new walks, the same smoke attempts (at most 3 per check). A new check (fresh walks, three new
attempts) is opened when asked (`begin --new`), or when the branch moved since the check, was cut anew, or the check's
HARs are gone while a step still reads them (triage to smoke; an ended check needs none — D-085).

## `/loadtest-run [sprint|smoke]` — the CI run

Dispatches the run workflow through the pinned bridge tool `loadtest-dispatch` (repository, workflow and default
branch are the trusted task's pins), waits (polls every 5 minutes, resumable), and downloads the artifact and the job
log into `test-results/<runId>/`. Where a run starts: the default branch or the sprint branch; an **official** run only
from the sprint branch, at the sha its smoke passed (a later commit that touches only `reports/<NN-NN>/` keeps it). The
tool itself refuses a sha that is not the head of the ref, a workflow without the input `sha` (the run executes exactly
the checked commit), and a sprint branch that breaks `harness-rules.md` or loosens a check. **Debug:** every run but the official one goes to the `debug__` index with no statistics (`--debug`, sent by
`start` on its own for a smoke, a diagnostic run or a branch without a passed smoke); `run.json` gets `debug` and
`official = !debug && profile !== "smoke" && factor === 1`, and a debug run whose index lacks `debug__` is refused. A
transient artifact download failure is retried four times before "register again". One run on the stand at a time. Aborted runs are recorded as such; exit 99 (thresholds breached) is a result.
A run takes the `resetId` of the `/loadtest-data` check before it (`"unknown"` when the stand was prepared by hand); the check goes into the run folder as `stand.json`. Script: `scripts/run.mjs` — `start [--debug]`, `wait`,
`register`, `resume`.

## `/loadtest <NN-NN>` — once per sprint

The script update, then the run, then the report, resumable from the first unfinished step (`scripts/chain.mjs`).

## `/loadtest-data [--unattended]` — prepare the stand (our stand only)

Before a run (D-039): `loadtest-stand check` (through the bridge, the pinned host only) gives GO / NO-GO with reasons —
the pool's edge accounts exist and a sample signs in (each sign-in once; a refusal is recorded and never retried
until `/loadtest-init --retry-sign-in`), no order of the pool after the zero point `stand.ordersBaselineAt` (D-092),
every stock-tracked product at least `stand.stockTarget` (9999, D-093), the search agrees with the stock. The fixes in
order: `cleanup` deletes the pool's orders after the zero point **only after the operator's yes in chat to the exact
count and order set** (D-091; unattended ⇒ NO-GO, nothing deleted) and waits for their stock; `clear-carts` empties
the pool's carts; `restock` sets every product below the target to it at the main warehouse; `reindex` only when the
search lags and no stock reason explains it (D-094); then the repeat check. Every stand-changing verb refuses unless
`stand-step.mjs record` found the stand free after the latest check. `record` also checks the stand is on the newest releases (D-097, D-098): every module's newest release in the module registries the stand's own `vc-package.json` names (vc-build's standard deploy manifest; its link is the one setting, `project-profile.json` `loadtest.stand.deployManifest`, asked by `/loadtest-init`) and the platform's newest release (`knowledge/virto-releases.json`) — behind ⇒ NO-GO `STAND_OUTDATED`. `scripts/stand-versions.mjs plan` writes the manifest moved to the newest releases — versions raised, and every module the new versions require added — and the table; while that plan stands (14 days, same link) the stand is checked against its target, so a release published meanwhile is a note, not a NO-GO (D-100). When the token can push to the manifest's GitHub repository the plugin offers the pull request and opens it after the operator's yes (`stand-versions.mjs pr`); it never merges and never deploys (D-099). The check goes into the next run's folder;
the report judges it. Scripts: `scripts/tools/stand-verbs.mjs` (verbs), `scripts/lib/stand-decision.mjs` (rules),
`scripts/lib/platform-api.mjs` (the platform REST client), `scripts/stand-step.mjs` (the busy check).

## `/loadtest-report [<runId>] [--dry-run]` — the verdict and its page

Judges a downloaded run — PASS / DEGRADED / FAIL / INCONCLUSIVE, on the plateau, by `model.json` `thresholds.<profile>`
and `verdict` (spec §7.4a) — and writes ONE page, `report.html` (D-090): the verdict, a headline sentence and state
chips at the top; key numbers with their history, breached thresholds, operations against the base and the threshold,
a heat table of every run, history charts (threshold, base, usual range) and the user actions that moved; folded at
the bottom, errors by signature and class (`knowledge/error-classes.json`, the one class table — the smoke uses it
too), all thresholds and the conditions. Built by a
script, deterministic, no script or outside asset in the page. The base is the first clean run of the run's
**history line** (environment, profile, profile version, load version — the hash of `methodology`, `data`,
`accounts` and the groups' shares; steps and requests are not in it, D-088); operations whose request the sprint
changed are marked. A judged, non-debug run of the sprint branch is recorded in `reports/<NN-NN>/` (run.json,
summary.json, signatures.json, verdict.json, report.html) and pushed, so the sprint's PR carries it; the earlier
folders are the history. No Jira comment, no pinning yet (D-087); a judged run without a `/loadtest-data` check before it is INCONCLUSIVE (D-096). Script:
`scripts/report.mjs`; design: `docs/superpowers/plans/vc-loadtest/stage-report.md` (ai-tools).

## Offline reference cases

`node scripts/reference-check.mjs` (from the plugin folder) runs the real modules on
`fixtures/reference/` — the zone rules of harness v2 (`classifyBranchDiff`, the code rules, the oracle, «harness is
not v2»), preflight and debug, run.json, the artifact
retry, the log lines, the script side from files, the comparison with a walk, the smoke judge and loop (another sha,
`blocked-secret`, the dry-run gate, the journeys' outcomes), the dry-run of TypeScript with its step map, the page,
the PR description, and the report (the error classes, the verdict, the history line and history, the run page), and the stand verbs against a mock stand. No bridge, no network.
