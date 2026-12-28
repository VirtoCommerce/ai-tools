---
name: mf-upgrade-plugin
description: "Use when backend modules' storefront plugins (StorefrontApp/, Module Federation remotes for vc-frontend) should move onto a newer storefront: the storefront's newer @module-federation/vite, or a new @vc-frontend/core facade line. One module, a list, or all of them found on GitHub, picked from a table like yarn upgrade-interactive. Also when check:plugin-module says a plugin's facade or bundler is behind. Not for adding a plugin to a module (mf-new-plugin)."
argument-hint: "[<path to a module's *.Web project>... | --all] [--outdated] [--facade latest | <facade version>]"
---

# mf-upgrade-plugin — move a module's storefront plugin onto a newer storefront

**Nothing moves that does not have to.** The bundler moves to the storefront's when it is a minor or major version
behind (`check:plugin-module` fails that); the facade only off an older line, because its pin is the plugin's floor
(`requiredHostVersion` equals it, and every storefront on an older facade skips the plugin). A newer patch of either
is shown as available and moves only on the user's word. `yarn check:plugin-module` decides when the run is done, not how the edits look.

vc-frontend's guide "Upgrade a plugin to a new host or facade" (`client-app/core/federation/scenarios/s4-upgrade-a-plugin.md`
in the checkout) governs compatibility; read it first, and report where it turned out wrong. This file governs the
commands (`yarn up`), the scope and the approvals: nothing is written before the user agrees in step 1, and nothing
is committed before they choose in step 6.

**More than one module, `--all`, `--outdated`, or no module named:** read [`batch.md`](batch.md) first. It shows a
table of every module that ships a plugin (`--outdated` stops there), lets the user pick, and runs the steps below
for each picked module side by side. The steps below are what each module goes through.

## 1. Preflight

Find two folders and write them down:

- **The vc-frontend checkout** (`$FRONTEND`), up to date and with `yarn install` done. Ask if it is not obvious.
  Its `client-app/core-api/plugin-module.mjs` must mention `@module-federation/vite`; without that it predates
  the bundler check, so stop and ask for a newer checkout.
- **The module's `*.Web` project** (`$WEB`), the folder holding `module.manifest`, with a committed
  `StorefrontApp/`. No `StorefrontApp/` means there is no plugin yet: that is `mf-new-plugin`.

`$FRONTEND` and `$WEB` name the two folders in this file only. In commands, write the absolute paths: every shell
call starts fresh.

Stop and report, changing nothing, when:

| Finding | Why |
|---|---|
| the module repo has uncommitted changes | the diffs in step 2 must show only this skill's edits |
| the module repo is on its default branch | ask for a branch first |
| `corepack yarn node -e 0` fails in `$FRONTEND` | show the message: no corepack, the wrong Node, or no `yarn install` yet |
| `corepack yarn install --immutable` fails in `$WEB/StorefrontApp` | a fresh clone has no `node_modules`, so run it (it writes only ignored files); a failure means the committed `yarn.lock` does not match `package.json`, or the Node is wrong: show the message |
| the facade moves (below) and its target is a pre-release (`-alpha…`) | a pre-release is deleted by the next stable release; ask which stable version to target |
| the facade moves and its target is not released: `curl -sIL -o /dev/null -w '%{http_code}' https://github.com/VirtoCommerce/vc-frontend/releases/download/core-v<version>/vc-frontend-core-<version>.tgz` prints `404` | the install would fail. Any other code but `200` means GitHub could not be reached: say so |

Then collect, without changing anything:

1. **Where the plugin is now:** the `@vc-frontend/core` pin in `StorefrontApp/package.json` (the `core-v<version>`
   in the tarball URL), `requiredHostVersion` in `StorefrontApp/vite.config.ts`, and `@module-federation/vite` in
   its `devDependencies`.
2. **Where it goes.** The bundler: the string in `$FRONTEND/package.json` when the plugin's is a minor or major
   version behind it, else it stays (a patch behind: say it exists, move it only if the user asks). The facade, in
   this order:
   - a version the user named (or `--facade latest`, the newest stable `core-v*` release not newer than
     `$FRONTEND/client-app/core-api/package.json`) — but never newer than the facade of the storefronts the plugin
     is for; ask which those are when it is not clear;
   - **the newest stable release, when the pin is on an older line** (0.x: an older minor, `0.2.x` against `0.3.y`;
     else an older major). A storefront on the new line skips the plugin, so this move is required, and breaking;
   - **otherwise the pin stays.** A newer patch on the same line only adds exports; moving to it raises the floor
     for nothing. Say in the table that it exists, and move only if the plugin is to use one of its exports — that
     is a feature change, asked by the user.

   When the facade stays, skip item 4 and the facade's stop conditions above, and keep `requiredHostVersion`
   unless the baseline check (item 3) fails it: then propose the check's fix.
3. **The baseline:** `corepack yarn check:plugin-module "$WEB"` from `$FRONTEND`, output kept.
4. **What changed in the facade** (only when it moves; `git -C "$FRONTEND" fetch --tags` first):
   `git -C "$FRONTEND" diff core-v<old> core-v<new> -- client-app/core-api/contract/index.d.ts`.
   The raw diff is mostly renumbered generated names, so compare the exported names of the two versions first,
   then the declarations of the names the plugin imports (grep `StorefrontApp/src` for them). List each removed or
   changed export the plugin uses. On 0.x a minor step (`0.2.x → 0.3.0`) is breaking; read the declarations even
   for a patch, since a changed prop can arrive in one.
5. **Shared libraries on a new major** (Vue, Apollo, vue-router, vue-i18n…): compare the plugin's
   `devDependencies` with `$FRONTEND/package.json`.
6. **The plugin's MSBuild file:** compare `StorefrontApp/storefront-plugin.targets` with what the checkout
   generates: `node --input-type=module -e 'import("node:url").then(u => import(u.pathToFileURL("<FRONTEND>/client-app/core-api/plugin-module.mjs").href)).then(m => process.stdout.write(m.STOREFRONT_PLUGIN_TARGETS))'`
   (a file URL, since an absolute `C:/…` path is not an import specifier on Windows).
   No command upgrades it. A module whose `.csproj` builds the plugin with inline targets has no such file (the
   check warns about it): list what the inline targets lack compared with the generated file, and report it as a
   separate change. Replacing them edits the `.csproj`, which is `mf-new-plugin`'s step 3, not this skill's.
7. **Workarounds for the old bundler:** comments in `StorefrontApp/vite.config.ts` that say to drop something once
   the host moves past a bundler version. Offer to remove each one the new bundler covers; keep it only if
   type-check and build fail without it.

**[PAUSE]** Show one table, current → target, for the facade, `requiredHostVersion`, the bundler, each shared
library that moves, and the targets file (same or differs). Under it: the contract changes that touch the plugin,
whether the step is breaking, the `yarn up` command of step 2, and every other edit it plans as a unified diff.
Write nothing until the user agrees.

## 2. Edit

Only files inside `StorefrontApp/`, unless step 4's check asks for a module file (below).

**Dependencies move through Yarn, never by editing `package.json`.** In `StorefrontApp/`, one command for all of
them, so `package.json` and `yarn.lock` change together:

```bash
corepack yarn up ["@vc-frontend/core@<the current tarball URL with the new version>"] ["@module-federation/vite@<the string in $FRONTEND/package.json>"] [<a shared library on a new major>@<the host's string>]...
```

The facade URL keeps the current pin's shape; only the version changes, in both places it appears. Name only the
packages that move. `yarn.lock` is committed with the rest: the module build installs with `--immutable`.

The files no command writes:

| File | Edit |
|---|---|
| `vite.config.ts` | `requiredHostVersion: "^<new facade>"` when the facade moves, and an old-bundler workaround the user agreed to remove |
| `storefront-plugin.targets` | when it differs, replace it whole with the checkout's text: it is generated, never hand-merged |

## 3. Build and fix

In `StorefrontApp/`, through corepack (a global `yarn` is often 1.x, the plugin pins Yarn 4):

```bash
corepack yarn type-check && corepack yarn lint && corepack yarn test && corepack yarn build
```

Fix what breaks in the plugin's own code, with the least change, and list each fix for the report. A break caused
by the facade is fixed from the contract diff of step 1. When a fix needs something the facade does not export,
stop: that is a change to vc-frontend's facade, not to this plugin. Never edit an existing test to make it pass;
when the contract changed what a test checks, show the change and ask.

## 4. Check

From `$FRONTEND`:

```bash
corepack yarn check:plugin-module "$WEB"
```

✅ `All checks passed.` (exit code 0) decides. Only the exit code counts; the wording of the lines can change
between vc-frontend versions. When it fails on `module.manifest` (a newer facade can raise the backend floors),
make those edits the way `mf-new-plugin` step 3 does: copy the version from the check's `→` line, show the diff,
call out that raising a floor changes who can install the module, and apply it only on the user's yes.

Then check the build itself: no chunk the storefront loads may load `remoteEntry.js` itself. Such a chunk bypasses
the version the storefront adds to its URL, and a copy cached before the module's deploy breaks the plugin. The
chunks the storefront loads are the ones `mf-manifest.json` lists; the standalone `index.html` has its own
bootstrap chunks that do load `remoteEntry.js`, and those do not count. In `$WEB/plugins/vc-frontend`:

```bash
node -e 'const m=require("./mf-manifest.json"),s=new Set();for(const e of [...m.exposes,...m.shared])for(const k of ["sync","async"])for(const f of e.assets.js[k])s.add(f);console.log([...s].join("\n"))' | xargs grep -l 'remoteEntry\.js'
```

It must list nothing. If it lists a file, the bundler did not move: report it.

Offer the optional checks of `mf-new-plugin` step 5 (the plugin in a local storefront on the new version, the
module's package with `--artifact`), under the same rules for `.env.local` and ports. Do only what the user wants.

## 5. Report

1. Where the run got to: upgraded and checked, or not done (and what blocks it).
2. The versions, before → after, and each file edited.
3. Every fix made to the plugin's code, and every *decision* the user took.
4. The last `check:plugin-module` output, verbatim, and the `remoteEntry.js` grep result.
5. **The release order.** After a patch facade step: the storefront with the new facade reaches an environment
   first, then the module. After a breaking one: both together. In between, one side skips the other's plugin
   silently. A bundler-only change has no order.
6. Anything the vc-frontend guide says that turned out wrong, with the evidence.

## 6. Pull request — the user's choice

Ask with `AskUserQuestion`: **Draft PR** *(Recommended)*, **Ready PR** (it notifies the repo's reviewers at once),
or **No PR**. On a PR, in the module repo:

1. `git status` first. Commit every change the user approved in steps 1–4 (the Yarn files, `vite.config.ts`,
   `storefront-plugin.targets`, the files step 3 fixed, the `module.manifest` lines) and nothing else; anything
   unexpected is shown, not committed (the build output is ignored). Message: `chore: move the storefront plugin to facade <facade> and
   @module-federation/vite <bundler>` (name only what moved).
2. `git push -u origin <branch>`, then `gh pr create --base <the branch it was cut from>`, with `--draft` for a
   draft. The body follows the repo's `.github/pull_request_template.md` when it has one, and carries the
   versions before → after, the fixes, the last `check:plugin-module` output and the release order.
3. Report the PR link. On **No PR**: say what to commit (including `yarn.lock`, which the module build installs
   with `--immutable`), and that the module CI and the release come after the push.

## Never

1. Commit or push before the user chose a PR in step 6. Edit a file outside `StorefrontApp/`, except the
   `module.manifest` lines step 4 allows.
2. Lower a version, pin a pre-release facade, or pin a yalc, `portal:`, `link:` or `file:` facade.
3. Write a version that the checkout, the check or the user did not give.
4. Edit anything under `$FRONTEND`, except `.env.local` for step 4's optional checks, restored afterwards. Never
   `git checkout` or `git restore` a file there: it may hold the user's own work.
