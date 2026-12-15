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

Depends on **vc-init ≥ 0.12.0** (the short profile, profile-set, the secret declarations, the `$VC_RUN` bridge) and
**vc-secrets ≥ 0.4.0** (`has`: is the token stored, without reading it). Node ≥ 22, built-ins only — nothing to
install.

## `/loadtest-init`

Run in the project folder; an empty folder is fine.

1. One form, three typed answers: the **harness repository URL**, the **stand URL**, the **stand's admin login**.
2. vc-init reads the code host from the link — `github.com` ⇒ GitHub, `dev.azure.com` / `<org>.visualstudio.com` ⇒
   Azure Repos, anything else is refused — and, with no `project-profile.json` yet, writes a **short** one
   (`onboarding: { complete: false, by: "loadtest" }`); an existing profile is kept. vc-fix, vc-test and vc-perf
   stop on a short profile and ask for the full `/project-init`, which completes it.
3. The settings go to the profile's `loadtest` block through vc-init's `profile-set.mjs`:
   `{ repo: { host, url, name }, stand: { url, adminLogin } }`.
4. The repository token is declared in vc-secrets (`github-pat` or `ado-pat`, through vc-init's
   `write-secrets-decl.mjs --from-profile`). The token never passes through the chat or a file of this project:
   the operator stores it in a terminal with the command init prints (step 5).
5. Init asks `vc-secrets has` whether this project already holds the token; it answers from the store without
   reading the value, and only in a folder trusted for the project. So a folder not trusted yet gets one step first —
   `vc-secrets trust` (`status: "needs-trust"`) — and the command runs init again after it. Then a stored token gets
   one question: «I see `github-pat` in this project's secrets. Use it or overwrite it?» (`token-present`); no stored
   token gets the `set` command (`ready-for-token`). A declaration that changed since the last `trust` adds
   `vc-secrets trust` ahead of `set` (or as the only step when the token is kept). A trust file vc-secrets cannot read
   stops init with its reason.

The stand URL is `https://<host>` (a DNS name, no port, no path) or `http://localhost:<port>` for a local copy of a
stand. An existing profile whose access to that code host is a session login (gh-cli / az-login) stops init: change
it to a PAT with `/project-init` first.

Script: `scripts/init.mjs` (`--repo-url --stand-url --admin-login`). One JSON report: `status` `ready-for-token` |
`needs-trust` | `token-present` | `stopped`; `token.stored` true / false / "unknown", with `token.reason` and
`token.why` (vc-secrets' code and detail) for "unknown"; `operatorSteps`; `replaceSteps` when the token is present.
Exit 2 = cannot go on — a plugin missing or too old (vc-init < 0.12.0; vc-secrets < 0.4.0, checked before anything is
written), an unreadable profile or trust file, a session-login axis, a failed vc-init write: relay and stop. Exit 3 =
an answer refused: ask it again. A GitHub MCP server the project already declares is kept as it is.
