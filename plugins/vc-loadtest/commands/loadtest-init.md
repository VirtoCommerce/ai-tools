---
description: "Set up vc-loadtest in this project folder (an empty one is fine) so every later vc-loadtest command finds what it needs — three answers: the harness repository URL, the stand URL, the stand's admin login. The code host is read from the link; the harness is cloned into the folder; the run workflow, the default branch, the stand name and host come from the clone; the repository token and the stand's two passwords are stored by the operator in vc-secrets with the commands it prints; ends with a readiness check."
disable-model-invocation: true
---

# /loadtest-init

Write to the operator in the language they write in. Present results as [`knowledge/presenting.md`](../knowledge/presenting.md) says. Never ask for, accept or type a password or token: each is
stored by the operator in a terminal with a command this flow prints.

## 1. Resolve `$pluginRoot`

`$pluginRoot/knowledge/plugin-root.md`. The scripts run from the working folder — the project folder; it may be empty.

## 2. Four answers — one AskUserQuestion form

First ask the folder what it already holds:

```bash
node "$pluginRoot/scripts/init.mjs" --suggest
```

It prints `repoUrl`, `standUrl`, `adminLogin` and `deployManifest` from this folder's `project-profile.json` (null for
each one it lacks). Then one AskUserQuestion call with four questions:

| Header | Question | Options |
|---|---|---|
| Repository | The URL of the repository that holds the load-test harness. | `repoUrl` |
| Stand | The URL of the stand under load. | `standUrl` |
| Admin | The stand's admin login (not the password). | `adminLogin` |
| Manifest | Optional: the link to the stand's deploy manifest, vc-build's `vc-package.json`, in its repository — the stand check compares the stand with the newest releases from its module registries and prepares the updated file (D-098). | `deployManifest` |

- **A value the folder holds** is the question's first option, labelled with the value itself and described as «from
  project-profile.json»; picking it is an answer. The question text adds «or type another in «Other»».
- **A value it lacks:** the two options only show the accepted shapes (the tool needs at least two), and the question
  text says «type it in «Other»»: Repository `https://github.com/<owner>/<repo>` · `https://dev.azure.com/<org>/<project>/_git/<repo>`;
  Stand `https://<host>` (no port, no path) · `http://localhost:<port>` (a local copy); Admin a user name · an e-mail;
  Manifest `https://github.com/<owner>/<repo>/blob/<branch>/<path>` · `https://dev.azure.com/<org>/<project>/_git/<repo>?path=<path>&version=GB<branch>` · «none».
  A shape picked instead of a typed value is not an answer: ask that one question again, in the same way.

Do not guess, complete or "fix" a value; the script checks them.

## 3. Run init — again after every operator step

```bash
node "$pluginRoot/scripts/init.mjs" --repo-url '<repository>' --stand-url '<stand>' --admin-login '<login>' [--deploy-manifest '<link>|none']
```

Run it with a 10-minute Bash timeout (600000 ms): the first run installs dependencies and clones, and the last one
signs in on the stand. `--retry-sign-in <id>` is added only as the live checks below say.

Each run goes as far as it can and stops at the first step that needs the operator; run it again, with the same
three values (and `--run-workflow` once given), after each one. The first time, show in one short table the code
host it read from the link, the repository and the stand.

**Terminal steps — the rule for every status that has `operatorSteps`.** No question form for them: while a form is
open the app shows only the form, so the message behind it — and the Run button of its commands — is hidden. Write one
line saying what the commands do (`trust` shows the declarations and pins it approves and asks y/N; `set <name>` asks
for that secret in a hidden prompt — its `purpose` says which), then each command **exactly, in its own fenced block
tagged `bash`, on one line**: the app gives a single-line `bash` block a Run button, and each can be copied alone. End
the message with one line — «Run it in a terminal, then write "done" here (or "not now" to stop)», or, with several
commands, «Run them in a terminal in this order, then write "done" here» — and end the turn. All of a status's
`operatorSteps` go out in one message: never one per round.
"done" ⇒ run init again; "not now" ⇒ stop, saying /loadtest-init picks up from here. Never put a command only in
prose or only inside a form, never two commands in one block, and never skip a block.

**Stored secrets — asked once.** `secrets` lists each secret init needs, its `purpose` and `stored`. For every one
with `stored: true` that the operator has not yet set or answered during this /loadtest-init, ask before anything
else — one AskUserQuestion, one question per such secret (at most three): «I see `<name>` (<purpose>) in this
project's secrets. Use it or overwrite it?», options **Use** and **Overwrite**. Overwrite ⇒ its `setCommands[<name>]`
as a terminal step (the rule above), then init again. A secret already answered is never asked again in this run.

| `status` | What to do |
|---|---|
| `needs-trust` | the terminal step `vc-secrets trust` (a new folder, or new tasks and pins after the clone — show `pins` when present: the repository, the run workflow, the default branch, the stand host). With `newFolder: true` say it plainly: this is a new project folder, and each folder keeps its own secrets in vc-secrets, so nothing is stored here yet — after `trust`, init checks and asks only for what is missing. Never say init "could not check" |
| `needs-secrets` | the terminal steps in `operatorSteps`, all in one message, in their order (`trust` first when it is listed, then `set` for each secret `has` found not stored; show `pins` when present). A first setup takes rounds in this order: trust → the repository token → (after the clone) trust of the pins → the stand's passwords |
| `needs-workflow` | the clone does not tell which workflow runs the load: one AskUserQuestion, options from `candidates`; then init again with `--run-workflow <file>` |
| `no-harness` (exit 1) | relay `message`: the repository holds no harness yet; generating one is not built yet. Stop |
| `ready` | the readiness table: `ok`, the secrets (stored, never their values), `pins`, `standName`; then the **live checks** table (below); then `restart` and the next step in one line: after the restart, `/loadtest <NN-NN>` for a sprint (it prepares the stand itself), or `/loadtest-data` to check the stand alone |
| `incomplete` | the same tables, then `problems` — what a run still misses; init writes none of it (a person changes the harness, the repository settings or a stored password) — then `restart` |
| `stopped` | exit 3: `error` names the refused answer — ask only that question again and re-run. Exit 1 or 2: relay `error` and stop (Azure Repos is cloned but not runnable yet; a plugin too old — vc-init < 0.13.0, vc-secrets < 0.4.0; an unreadable profile or trust file; access recorded as a session login; a failed write) |

When a secret's `stored` is `"unknown"` with a `why`, show `why` in one line — vc-secrets' own reason.

**Live checks** — `live`, one row each, in its order: a column «Check» (`folder` — this folder writes its run folders;
`repo-secrets` — the repository holds the secrets the run workflow reads; `admin` — the admin signs in on the stand;
`pool` — a pool account signs in, as the storefront and k6 do; `storefront` — the storefront answers; `browser` — the
script update's browser lane starts with the pool password and opens the storefront), a column
«Result» (✅ for `ok: true`, ❌ for `false`, ⚠ not checked for `null`) and `detail`.

**A failed sign-in** — the row's flags and `code` (the platform's own) decide; never re-run init to try again:
- `broken: true` — the refusal record cannot be read: relay the detail (fix or delete the file); no `set` step.
- `unknown: true` — the request went out and no answer came; the password may be right. Ask the operator to check that
  the stand answers, then run init again with `--retry-sign-in <id>`.
- `refused: true` (code `login_failed`, or none) — the password is wrong **or** the account is locked: a stand in
  Production mode does not say which. Ask the operator to check the lock first (the stand's user page, or wait out a
  temporary lock); if the account is not locked, give `setCommands[<secret>]` as a terminal step; after "done", run init
  again with `--retry-sign-in <id>` (`admin` or `pool`; `admin,pool` for both).
- any other `code` (not recorded: the stored password is not the problem) — relay the stand's reason in `detail`:
  `two_factor_required` = the password was accepted, but multi-factor sign-in is on for this account or store, and
  k6 cannot sign in with it; `user_is_locked_out` / `user_is_temporary_locked_out` = locked; `user_cannot_login_in_store`
  = the store does not admit this user; `password_expired`, `sign_in_not_allowed`, … — a person changes it on the stand,
  then init runs again; no `set` step.

Add `--retry-sign-in` only right after such a step, and only for the account it was about; every other re-run goes
without it. A refusal is kept per host and user name, so a corrected stand URL or login is tried anew.

Re-running is safe: an existing profile is kept (only its `loadtest` block changes), the clone happens once, an
unchanged declaration needs no new `trust`, and stored secrets are offered to keep.
