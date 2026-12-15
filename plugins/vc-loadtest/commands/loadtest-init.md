---
description: "Set up vc-loadtest in this project folder (an empty one is fine) — three answers: the harness repository URL, the stand URL, the stand's admin login. The code host (GitHub or Azure Repos) is read from the link; vc-init writes a short project profile, so the full /project-init is not needed; ends with the command that stores the repository token in vc-secrets."
disable-model-invocation: true
---

# /loadtest-init

Write to the operator in the language they write in. Never ask for, accept or type a password or token: a token
is stored by the operator in a terminal with the command step 3 prints.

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

## 3. Write the settings

```bash
node "$pluginRoot/scripts/init.mjs" --repo-url '<repository>' --stand-url '<stand>' --admin-login '<login>'
```

- `status: "ready-for-token"` — show in one short table the code host it read from the link (GitHub or Azure
  Repos), the repository and the stand, then the `token` it needs (`secret`, `scope`) and `operatorSteps` **exactly,
  as a code block**, to run in a terminal, in that order: `trust` (when present) approves the declaration and shows
  what it approves — `set` refuses in a folder not trusted yet — and `set` stores the token (a hidden prompt). Say
  that the token never goes into this chat. When `token.stored` is `"unknown"` and `token.why` is present, show
  `token.why` in one line — it is vc-secrets' own reason (a store that did not answer, a trust file it cannot read).
- `status: "needs-trust"` — this folder is not trusted yet, so vc-secrets can neither say whether the token is
  stored nor store it. Show the same table, then `operatorSteps` (one `vc-secrets trust`) **exactly, as a code
  block**, to run in a terminal: it shows the declaration it approves and asks y/N. Then ONE AskUserQuestion: «Run it
  in a terminal, then answer here», options **Done** and **Not now**. Done ⇒ run the step-3 command again with the
  same three values and follow the status it returns (a second `needs-trust`: show the step again and stop). Not now
  ⇒ stop, saying /loadtest-init picks up from here once `trust` is done.
- `status: "token-present"` — this project already holds the token (`vc-secrets has` answered yes; it never reads
  the value). Show the same table, then ask ONE AskUserQuestion, nothing else in it: «I see `<token.secret>` in this
  project's secrets. Use it or overwrite it?», options **Use** (the stored token stays) and **Overwrite** (store a
  new one). Use ⇒ show `operatorSteps` exactly, as a code block, when there are any (`trust`, for a changed
  declaration), or say the project is ready. Overwrite ⇒ show `replaceSteps` exactly, as a code block, as for
  `ready-for-token`. Never ask for the token itself.
- `status: "stopped"` — exit 3: the `error` names the answer that was refused; ask only that question again (step 2,
  one question) and re-run. Exit 2: init cannot go on (a plugin missing or too old — vc-init < 0.12.0, vc-secrets <
  0.4.0 —, an unreadable profile or trust file, access recorded as a session login, a vc-init write that failed); relay the error
  and stop.

Re-running is safe: an existing profile is kept (only its `loadtest` block changes), an unchanged declaration needs no
new `trust`, and a token already stored for this project is offered to keep (`token-present`). A folder not trusted
yet is asked for `vc-secrets trust` first (`needs-trust`); the token question comes after it.
