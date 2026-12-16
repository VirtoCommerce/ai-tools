---
description: "Set up vc-loadtest in this project folder (an empty one is fine) so every later vc-loadtest command finds what it needs — three answers: the harness repository URL, the stand URL, the stand's admin login. The code host is read from the link; the harness is cloned into the folder; the run workflow, the default branch, the stand name and host come from the clone; the repository token and the stand's two passwords are stored by the operator in vc-secrets with the commands it prints; ends with a readiness check."
disable-model-invocation: true
---

# /loadtest-init

Write to the operator in the language they write in. Never ask for, accept or type a password or token: each is
stored by the operator in a terminal with a command this flow prints.

## 1. Resolve `$pluginRoot`

`$pluginRoot/knowledge/plugin-root.md`. The scripts run from the working folder — the project folder; it may be empty.

## 2. Three answers — one AskUserQuestion form

One AskUserQuestion call with three questions. Each value is **typed by the operator** in the form's free-text
field («Other»); the two options of each question only show the accepted shapes (the tool needs at least two), and
the question text says so:

| Header | Question | The two options (shapes, not values) |
|---|---|---|
| Repository | The URL of the repository that holds the load-test harness — type it in «Other». | `https://github.com/<owner>/<repo>` · `https://dev.azure.com/<org>/<project>/_git/<repo>` |
| Stand | The URL of the stand under load — type it in «Other». | `https://<host>` (no port, no path) · `http://localhost:<port>` (a local copy) |
| Admin | The stand's admin login (not the password) — type it in «Other». | a user name · an e-mail |

An answer that is one of the options rather than a typed value is not an answer: ask that one question again, in
the same way. Do not guess, complete or "fix" a value; the script checks them.

## 3. Run init — again after every operator step

```bash
node "$pluginRoot/scripts/init.mjs" --repo-url '<repository>' --stand-url '<stand>' --admin-login '<login>'
```

Each run goes as far as it can and stops at the first step that needs the operator; run it again, with the same
three values (and `--run-workflow` once given), after each one. The first time, show in one short table the code
host it read from the link, the repository and the stand.

**Terminal steps — the rule for every status that has `operatorSteps`.** No question form for them: while a form is
open the app shows only the form, so the message behind it — and the Run button of its commands — is hidden. Write one
line saying what the commands do (`trust` shows the declarations and pins it approves and asks y/N; `set <name>` asks
for that secret in a hidden prompt — its `purpose` says which), then each command **exactly, in its own fenced block
tagged `bash`, on one line**: the app gives a single-line `bash` block a Run button, and each can be copied alone. End
the message with one line — «Run it in a terminal, then write "done" here (or "not now" to stop)» — and end the turn.
"done" ⇒ run init again; "not now" ⇒ stop, saying /loadtest-init picks up from here. Never put a command only in
prose or only inside a form, never two commands in one block, and never skip a block.

**Stored secrets — asked once.** `secrets` lists each secret init needs, its `purpose` and `stored`. For every one
with `stored: true` that the operator has not yet set or answered during this /loadtest-init, ask before anything
else — one AskUserQuestion, one question per such secret (at most three): «I see `<name>` (<purpose>) in this
project's secrets. Use it or overwrite it?», options **Use** and **Overwrite**. Overwrite ⇒ its `setCommands[<name>]`
as a terminal step (the rule above), then init again. A secret already answered is never asked again in this run.

| `status` | What to do |
|---|---|
| `needs-trust` | the terminal step `vc-secrets trust` (a new folder, or new tasks and pins after the clone — show `pins` when present: the repository, the run workflow, the default branch, the stand host) |
| `needs-secrets` | the terminal steps in `operatorSteps` (`set` for each missing secret; `trust` first when it is listed) |
| `needs-workflow` | the clone does not tell which workflow runs the load: one AskUserQuestion, options from `candidates`; then init again with `--run-workflow <file>` |
| `no-harness` (exit 1) | relay `message`: the repository holds no harness yet; generating one is not built yet. Stop |
| `ready` | the readiness table: `ok`, the secrets (stored, never their values), `pins`, `standName`; then `restart` |
| `incomplete` | the same table, then `problems` — what a run still misses; init writes none of it (a person changes the harness or the repository settings) — then `restart` |
| `stopped` | exit 3: `error` names the refused answer — ask only that question again and re-run. Exit 1 or 2: relay `error` and stop (Azure Repos is cloned but not runnable yet; a plugin too old — vc-init < 0.13.0, vc-secrets < 0.4.0; an unreadable profile or trust file; access recorded as a session login; a failed write) |

When a secret's `stored` is `"unknown"` with a `why`, show `why` in one line — vc-secrets' own reason.

Re-running is safe: an existing profile is kept (only its `loadtest` block changes), the clone happens once, an
unchanged declaration needs no new `trust`, and stored secrets are offered to keep.
