# mf-upgrade-plugin — several modules at once

Supporting file for [`SKILL.md`](SKILL.md). Read it when the user names more than one module, asks for "all" of
them, or gives no module at all. It works like `yarn upgrade-interactive`: one table of every module, the user
picks, the picked ones are upgraded side by side, one report.

`SKILL.md` stays the procedure for each module. This file only adds who runs it, in what order, and the one
confirmation that replaces each module's own [PAUSE].

## 1. The table

The vc-frontend checkout (`$FRONTEND`) is found and checked as in `SKILL.md` step 1. `gh` must be signed in
(`gh auth status`). Then, with this file's folder as `<skill dir>`:

```bash
node "<skill dir>/plan.mjs" --frontend "$FRONTEND" --discover [--repo <owner/name>[@branch]]... [--web <path>]... [--facade latest | <version>]
```

- `--discover` finds every VirtoCommerce repo whose default branch pins the facade. A plugin that exists only on
  another branch is added with `--repo owner/name@branch`; a module the user already has cloned, with `--web`.
- The script picks the targets by `SKILL.md` step 1's rule — the checkout's bundler when the plugin's is a minor
  or major version behind, the facade only for a plugin on an older line; a newer patch of either is shown as
  available — and reads every module.
  Never work a version out by hand; pass `--facade` only when the user names a version or asks for the latest.
- A `!` line under the table means the search missed modules (its index lags behind a recent push): ask the user
  which modules they expect, and add the missing ones with `--repo`.
- Exit 2: show its message and stop.

Show the table verbatim. `⬆` behind, `✓` current, `⚠` ahead (a facade newer than the target, which the
upgrade would lower; or, with nothing else to move, a bundler newer than the storefront's, which stays), `✗` unreadable (with the reason). Only `⬆` rows are offered. A `(breaking)` facade step means the module and the storefront must
reach an environment together.

**`--outdated`:** stop here. The table is the whole answer; nothing is cloned or asked.

## 2. The pick

Ask which `⬆` modules to upgrade with `AskUserQuestion`, `multiSelect: true`, one option per module (label: the
repo without `VirtoCommerce/`; description: its two steps). More than four: ask in groups of four. In the same
call, ask:

- **Where to work** for modules that are not local yet: a folder outside every repo (suggest a sibling of
  `$FRONTEND` named `mf-upgrade`). Each is cloned there with `gh repo clone`, and its branch is cut from the
  branch the table read.
- **The branch name**, the same in every module: with a tracker key when the user has one
  (`chore/<KEY>-mf-upgrade-plugin`), else `chore/mf-upgrade-plugin`.

A `--web` module is used where it is, and must pass `SKILL.md`'s stop conditions (clean, not on the default
branch); otherwise ask, or leave it out.

## 3. Analyse, in parallel

One subagent per picked module, at most **two at a time** (each installs and later builds; more stalls the
machine). The brief names: the module's `*.Web` path, `$FRONTEND`, the module's targets from its table row (facade
and bundler), this skill's `SKILL.md` by absolute path, and:

> Follow SKILL.md step 1 for this module with these targets. Do not ask the user anything: at the [PAUSE], return
> its whole content (the table, the facade changes the plugin uses, every planned diff, every decision with your
> recommendation) as your final answer, and change nothing. When a stop condition hits, return it as the answer.

## 4. One confirmation

Show every module's answer, one block each, shortest first. Then one `AskUserQuestion`: go ahead with all,
with some (`multiSelect`), or none. A decision a module raised (an old-bundler workaround, a contract change
that needs a code fix) is asked in that call too, per module, with the subagent's recommendation first. A module
that stopped in step 3 is not offered: say why.

## 5. Upgrade, in parallel

One subagent per confirmed module, at most two at a time, each in its own folder. Brief: `SKILL.md` steps 2–4
with the targets, the decisions taken in step 4 above, and:

> Do not ask the user anything, and do not commit: skip SKILL.md step 6. When a step needs the user's decision
> (a changed test, a `module.manifest` floor), stop there and return `needs-decision` with the proposed diff.
> When a step fails, stop and return what failed and what you tried. Otherwise return SKILL.md step 5's report.

A module that fails does not stop the others. A `needs-decision` is asked as it comes in, and the answer is sent
to that same subagent, which goes on from where it stopped.

## 6. Pull requests — one choice for all

Show the result table (module · result · the check's exit code · fixes made), then ask `SKILL.md` step 6's
question once for every upgraded module: **Draft PRs** *(Recommended)*, **Ready PRs**, or **No PRs**. On a PR
choice, do `SKILL.md` step 6 in each upgraded module's folder, one module at a time. On **No PRs**, nothing is
committed: report the folders and branches instead.

## 7. Report

One table: module · result (upgraded / failed at step N / stopped / not picked) · PR link or folder. Under it,
once: the release order for the whole batch, and every decision the user took.
