---
name: setup
description: "Use on the operator's first run, when they ask to set up or ready their machine, or when the task skill's doctor reports a failed check. Installs and verifies git, Node 22, Yarn, the GitHub CLI and its sign-in, repo write access, mkcert, the vc-frontend clone and its dependencies; for a backend task also the module clone, its .NET SDK and the review-pr-virto skill."
argument-hint: "[--module]"
---

# setup — ready the operator's machine

The operator is not a developer. Every message below is plain and short, in the operator's own language; everyday
technical terms as is, a concept explained in a few plain words when it matters. Say what is happening in one sentence before each step. Never type, ask for or show a password, token or
code: the operator does those parts themselves.

Fix problems one at a time, in the order below, and run the doctor again only after a fix.

## 1. Run the doctor

```
node "${CLAUDE_PLUGIN_ROOT}/skills/setup/doctor.mjs"
```

Spell `${CLAUDE_PLUGIN_ROOT}` out as its expanded path in the command you run. Pass `--repo <path>` when the
operator already keeps vc-frontend somewhere else. When the task skill sent you here it has just run the doctor (for a backend task with
`--repo <module clone> --module`, its backend.md): work from that output instead of running it again.

It prints `{ ok, checks: [{ id, ok, detail }], extras: [the same] }`; `extras` is section 6 and never makes `ok` false. If `ok` is true, do section 3, section 4 when it applies,
section 5 for a backend task, then sections 6 and 7. Otherwise handle each failed check below, top to bottom.

## 2. Fix the failed checks

**`git`, `node22`, `gh`, `mkcert`, and `dotnet` (only with `--module`; section 5 says which version) missing.**
Install with the OS package manager: `brew install` on macOS, `winget install` on Windows, the distribution's own
(`apt`, `dnf`, `pacman`) on Linux. Node 22 is `node@22` on brew (it is keg-only: follow it with `brew link --overwrite --force node@22`, or
`node` stays off the PATH) and `OpenJS.NodeJS.22` on winget. Before running an installer, say: "I'm installing
<tool>. Your computer will ask you to approve it: please click Allow." An installer gets a normal permission prompt
(it is not on the auto-allow list), and the operator approves it. If no package manager exists (no `brew` on a Mac),
say so plainly and ask the operator to install it, with the link from its official site.

- **Installer needs a password** (Linux `sudo`, some `brew` installs): you cannot and must not type it. Say: "This
  step needs your computer password, which only you should type. Open the terminal in this app and run this one
  line, then tell me when it finishes." Give the exact command (for example `sudo apt install -y git`). Then rerun
  the doctor.
- **Stale PATH after an installer.** The running app may not see a tool installed a moment ago. Rerun the doctor.
  If the tool is still missing, look for it at its usual install location (for example `/opt/homebrew/bin`,
  `/usr/local/bin`, `C:\Program Files\Git\cmd`, `C:\Program Files\GitHub CLI`). If it is there, say: "The
  tool is installed, but this app does not see it yet. Please close and reopen the app, then tell me, and I will
  carry on." Ask for the restart once; after the restart continue from the doctor, and do not repeat the install
  or the request. If it is not at its usual location, treat the install as failed and say so.

**`corepack` or `yarn`.** Run `corepack enable`, then `yarn --version` inside the clone. If corepack itself is
missing, Node 22 is not installed properly: go back to `node22`. If `corepack enable` fails with a permission error
(EACCES), do not retry or work around it: say "This step needs your computer's permission. Open the terminal in
this app and run this one line, then tell me when it finishes." and give them `sudo corepack enable` (macOS, Linux)
or, on Windows, ask them to run `corepack enable` in a terminal opened as administrator.

**`gh-auth`.** Say: "I need you to sign in to GitHub once. Open the terminal in this app, type `gh auth login`, and
choose GitHub.com, then HTTPS, then Login with a web browser. Tell me when you are done." Never type tokens or
codes for them. Then rerun the doctor.

**`gh-access` false.** Look at `gh-auth` in the same output: a failed sign-in, an expired sign-in or no network
also make this check false, and none of those is a missing right. Fix `gh-auth` or the connection first.
Only when `gh-auth` is ok and `gh-access` is still false, stop here: do not work around it (no fork, no other repository). Tell the operator in one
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

**`mkcert`, once after it is installed.** On Linux, `mkcert -install` needs `libnss3-tools` (`certutil`): install it
first with the distribution's package manager (the password rule above applies). Run `mkcert -install`. Warn first: "Your computer will ask whether to
trust a local certificate. This is safe and only for your own machine: please confirm." Do this once; do not repeat
it when the doctor is green.

## 3. Local preview certificate, once

Skip this when `<clone>/.certificates/rootCA.pem` already exists (check with Glob). The project's preview makes its
own local certificate and has to install it with the computer's password, which only the operator may type, so the
operator runs the preview once in the app's terminal. Say: "One step for you, once, so the local preview opens in
the browser: open the terminal in this app, type the line below and press Enter. Your computer may ask you to trust a
certificate or for your computer password: please confirm. When you see the word ready, press Ctrl+C and tell me."
Give them the line with the clone's path spelled out:

```
cd <clone> && yarn dev
```

(If a Windows terminal refuses `&&`, give it as two lines: `cd <clone>`, then `yarn dev`.) When they are done, check
that `<clone>/.certificates/rootCA.pem` now exists; if not, ask once more and say what you saw.

## 4. Permission mode, once

Only when permission prompts have been appearing in this session (the app asked the operator to allow commands),
ask them to switch the app's permission mode to **Auto**, one click; when the session already runs without them,
skip this. Say: "Please choose Auto in the permission mode selector. It lets me work without asking you about every
step." You cannot change this setting yourself and never edit settings files to do it.

## 5. A backend task (only when the task changes a `vc-module-*` repository)

The module clone itself is made by the task skill (backend.md); this section covers the rest.

- **The .NET SDK the module targets.** Read the module's `global.json` (its `sdk.version`) or, without one, the
  `<TargetFramework>` of its projects (`net8.0` needs SDK 8 or newer). The doctor's `dotnet` check runs in the
  module clone, so a `global.json` pin counts: its detail is the SDK in use, or the pinned one that is missing.
  Install a missing or older SDK with the OS package manager under the rules of section 2: `<major>` is the
  pinned version's, otherwise the target's or newer. `winget install Microsoft.DotNet.SDK.<major>` on Windows, the
  distribution's `dotnet-sdk-<major>.0` on Linux, `brew install --cask dotnet-sdk` (the newest) on macOS, or the
  versioned formula brew offers when `global.json` pins an older major.
- **The `review-pr-virto` skill.** The backend self-review uses it (task skill, review.md). Run
  `node "${CLAUDE_PLUGIN_ROOT}/skills/setup/review-skill.mjs"`: it keeps the skill's folder from the public
  VirtoCommerce/ai-tools repository in the plugin's data folder (only that folder, updated on every run) and links it
  into the personal skills folder, `~/.claude/skills/review-pr-virto`; a review-pr-virto the operator already has
  there is left as it is. `ok: false` is a missing download (no network, GitHub unreachable): say so in one sentence
  and run it again later. When the session's skill list still lacks `review-pr-virto` (possibly with a prefix such
  as `review-pr-virto:review-pr-virto`), ask the operator to open a new session in the same folder: a skills folder
  created during a session may only load in the next one. Never copy the skill or review without it. The skill needs the GitHub CLI 2.48 or newer (the doctor's `gh`
  detail). Its code-navigation tool, Serena, is not installed; the task skill's review.md says how the agent reads
  code instead.
- **A local platform, only offered.** Ask once per backend task whether to set up the platform on this computer to
  see the change running, with "Not now" recommended: "Not now: the tests prove it, and you'll see it once it is on a
  test environment." On a yes, follow the platform's official developer guide for running it locally (its
  prerequisites, such as a database server, go through the rules of section 2), and write the platform's folder and
  address into the task notes. It is never required: a failure here does not stop the task.

## 6. The other skills Buddy uses (the doctor's `extras`)

On the operator's first setup, and whenever a skill sends you here for one of them. None of them stops a task from starting.

| `extras` | What for | Missing |
|---|---|---|
| `storefront-review` | the code review of a storefront change | fix now: it comes with this plugin, so ask the operator to type `/plugin update vc-buddy@ai-tools`, or `/plugin install vc-frontend@ai-tools`, and to open a new session |
| `module-review` | the code review of a backend change | fix now, quietly: `review-skill.mjs` (section 5) |
| `own-environment` | a test environment for a task | offer: [environment-keys.md](environment-keys.md), about fifteen minutes; without it tasks use a shared one |
| `full-testing` | testing the finished task | offer: [testing-setup.md](testing-setup.md), about twenty minutes; without it Buddy writes a message for the QA team |

The two offers are one question, once, after everything else is ready: "Всё готово, можно начинать. Ещё могу настроить две вещи: отдельные тестовые
среды для задач (минут 15) и полное тестирование готовой задачи (минут 20). Сделать сейчас или когда понадобится?" Recommended: when needed. Only
what is missing is named. When a task was waiting for this setup, do not ask: go back to the task, each is offered when its moment comes.

## 7. Finish

When you fixed something, rerun the doctor. When `ok` is true, say "Everything is ready." When this run cloned
vc-frontend, add one plain line with the folder spelled out: from now on, start each new task's session in that
folder, so the app can watch its pull request. Then hand control back to the skill that called you (usually
`task`). If a check still fails, say which in one plain sentence and what you need from them.
