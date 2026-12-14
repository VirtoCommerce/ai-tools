---
name: setup
description: "Use on the operator's first run, when they ask to set up or ready their machine, or when the task skill's doctor reports a failed check. Installs and verifies git, Node 22, Yarn, the GitHub CLI and its sign-in, repo write access, mkcert, the vc-frontend clone and its dependencies."
argument-hint: "[--module]"
---

# setup — ready the operator's machine

The operator is not a developer. Every message below is plain and short, with no jargon, in the operator's own
language. Say what is happening in one sentence before each step. Never type, ask for or show a password, token or
code: the operator does those parts themselves.

Fix problems one at a time, in the order below, and run the doctor again after each fix.

## 1. Run the doctor

```
node "${CLAUDE_PLUGIN_ROOT}/skills/setup/doctor.mjs"
```

Spell `${CLAUDE_PLUGIN_ROOT}` out as its expanded path in the command you run. Pass `--repo <path>` when the
operator already keeps vc-frontend somewhere else, and `--module` when the task touches a backend module.

It prints `{ ok, checks: [{ id, ok, detail }] }`. If `ok` is true, say "Everything is ready." and stop. Otherwise
handle each failed check below, top to bottom.

## 2. Fix the failed checks

**`git`, `node22`, `gh`, `mkcert`, and `dotnet` (only with `--module`) missing.** Install with the OS package
manager: `brew install` on macOS, `winget install` on Windows, the distribution's own (`apt`, `dnf`, `pacman`) on
Linux. Node 22 is `node@22` on brew, `OpenJS.NodeJS.22` on winget. Before running an installer, say: "I'm
installing <tool>. Your computer will ask you to approve it: please click Allow." An installer gets a normal
permission prompt (it is not on the auto-allow list), and the operator approves it. If no package manager exists
(no `brew` on a Mac), say so plainly and ask the operator to install it, with the link from its official site.

**`corepack` or `yarn`.** Run `corepack enable`, then `yarn --version` inside the clone. If corepack itself is
missing, Node 22 is not installed properly: go back to `node22`.

**`gh-auth`.** Say: "I need you to sign in to GitHub once. Open the terminal in this app, type `gh auth login`, and
choose GitHub.com, then HTTPS, then Login with a web browser. Tell me when you are done." Never type tokens or
codes for them. Then rerun the doctor.

**`gh-access` false.** Stop here: do not work around it (no fork, no other repository). Tell the operator in one
plain line with a metaphor, for example: "You need a key to the team's shared folder, and only the team can hand
it to you." Get their GitHub login with `gh api user --jq .login`, and give them this message to send to the team,
in English, with the login filled in:

> Please give <GitHub login> write access to VirtoCommerce/vc-frontend so I can open pull requests.

Say you will carry on as soon as they have it, and continue with the checks that do not need it (clone,
dependencies, mkcert) meanwhile.

**`clone`.** Look for an existing vc-frontend clone first (`~/vc/vc-frontend`, then the folder the operator names).
If there is exactly one, use it with `--repo`. Ask only when there are two candidates, and only which to use.
If there is none, run:

```
git clone https://github.com/VirtoCommerce/vc-frontend.git ~/vc/vc-frontend
```

(spell out the operator's home directory instead of `~`). Say: "I'm downloading the project. It can take a minute."

**`deps`.** Run `yarn install --immutable` inside the clone. Say: "I'm installing the project's parts. This takes a
few minutes."

**`mkcert`, once after it is installed.** Run `mkcert -install`. Warn first: "Your computer will ask whether to
trust a local certificate. This is safe and only for your own machine: please confirm." Do this once; do not repeat
it when the doctor is green.

## 3. Permission mode, once

When everything else is fine, ask the operator to switch the app's permission mode to **Auto**, one click. Say: "Please
choose Auto in the permission mode selector. It lets me work without asking you about every step." You cannot change
this setting yourself and never edit settings files to do it.

## 4. Finish

Rerun the doctor. When `ok` is true, say "Everything is ready." and hand control back to the skill that called you
(usually `task`). If a check still fails, say which in one plain sentence and what you need from them.
