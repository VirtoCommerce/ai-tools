# vc-frontend

**Keeps a Virto Commerce frontend fork up to date with upstream, without losing the fork's look. And adds a
storefront plugin to a backend module.**

> The fork owns how it looks. Upstream owns how it behaves.

> [!WARNING]
> **The skills can make mistakes.** They resolve conflicts, port code, write tests and edit a module's build
> files on their own judgement, and a passing build, test run or check does not prove the result is right.
> Every change they make — the merge, each port, the map, the log, the module edits — has to be reviewed by a
> person before it is merged. The person who merges the PR owns the result.

## Install

```
/plugin marketplace add VirtoCommerce/ai-tools
/plugin install vc-frontend@ai-tools
/reload-plugins
```

It installs disabled. Enable it in `/plugin`, or with `claude plugin enable vc-frontend@ai-tools`.

## Which skill, when

| You want to… | Run |
|---|---|
| Bring upstream into the fork (`upstream/dev`, a release tag, or `origin/<base>` into a redesign branch) | `/vc-frontend:merge-upstream <ref>` |
| Find upstream fixes the fork never got, because it renders its own component instead | `/vc-frontend:port-upstream-to-fork` |
| Make a backend module ship a storefront plugin (Module Federation) | `/vc-frontend:mf-new-plugin <name> <*.Web path>` |
| Review a branch or PR as deep as the change is risky | `/vc-frontend:code-review [PR number \| --base <ref>]` |
| Move modules' storefront plugins onto a newer storefront (facade, bundler): one, a list, or all, picked from a table | `/vc-frontend:mf-upgrade-plugin [<*.Web path>... \| --all] [--outdated] [--facade latest \| <version>]` |

`merge-upstream` runs `port-upstream-to-fork` itself. Run the second one alone only to audit a fork.

## What happens in a merge

1. **It maps every conflict.** Nothing is changed yet.
2. **[PAUSE] You answer a brief.** One block per conflict, with a recommendation. Only the real decisions are questions.
3. It resolves them, then runs types, lint, tests, locales and the build.
4. **It checks nothing upstream got lost**, line by line, and in components the fork replaced.
5. **[PAUSE] A second brief, if needed:** fixes to port into the fork's own components.
6. It writes tests for ported code nothing covered, and proves each one fails when the port is removed.
7. It smoke-tests the built app against a backend you name, then **compares the fork's look before and
   after the merge, pixel by pixel**: Storybook and pages. Anything that moved and that you did not accept
   is a regression to fix before the push.
8. **[PAUSE] You say when to push.** It opens the PR — or updates the branch's existing one — with a QA checklist.

## The rules that matter

- 🔀 **Merge the PR with "Create a merge commit".** Never squash, never rebase. Either one makes the
  next upstream merge replay every conflict again.
- 📓 **Every merge leaves a log** in the fork: `upstream-merges/<date>-<slug>.md`. The next merge reads
  it first, so decisions aren't asked twice.
- 🗺 **`fork-map.json`** (fork root) says which upstream files the fork's components replace. The skill
  proposes updates to it at every merge. Use `ignored` rarely: it hides a file from every future report.
- 🔁 **`git rerere`** is a safety net for a merge that has to be redone: it replays a resolution only
  for the identical conflict, never stages it, and every replay is still reviewed in the brief.
- 🧪 **`*.upstream.test.ts`** files guard upstream behavior inside the fork's markup. Keep them green.
- 🖼 **The fork owns how it looks.** A merge that moves a fork component, its theme or a ui-kit component the
  fork restyles is a regression unless the brief accepted it. The visual check finds those, including
  components the merge never touched directly.

## What it needs

- A clone of the fork, with its history shared with upstream (not a copy).
- Node and Yarn, as the fork uses them.
- A reachable backend for the smoke test (`APP_BACKEND_URL` in `.env.local`).
- `gh`, for the repo settings check and the PR.
- For the visual check, once per machine: `node <plugin>/visual/setup.mjs` installs Playwright, pixelmatch and
  pngjs into the fork's `node_modules/.cache/`, never its `package.json`. Add `--with-browser` if Chromium is
  not on the machine (a ~150 MB download, asked first).
- A customer theme against upstream's components: `node <plugin>/visual/design.mjs --spec <file> --out <dir>` compares
  each component on the fork's pages with its Storybook story — styles, geometry, pixels — and marks a colour, font
  or radius that the same theme token names on both sides as `theme`, not a defect.

## A storefront plugin in a backend module

`mf-new-plugin` follows scenario S1a of vc-frontend's Module Federation docs. vc-frontend's generator creates the
plugin in the module's `StorefrontApp/` and never edits the module's own files. The skill makes those edits
(`.csproj`, `module.manifest`, `.gitignore`), and `yarn check:plugin-module` decides when it is done.

1. **[PAUSE] You confirm** the plugin name and options.
2. It scaffolds, then runs the check to list what the module still lacks.
3. **[PAUSE] You approve the diffs.** Raising the module's platform or dependency versions is called out: it
   changes who can install the module.
4. It builds the plugin and runs the full check. It never commits.
5. On request: the plugin in a local storefront, the module's package (`--artifact`), a local platform.

It needs:

- a vc-frontend checkout with `yarn install` done, whose facade is not newer than the storefronts the plugin is
  for (it becomes the plugin's floor);
- for the vc-frontend checkout, corepack and a Node version its `engines.node` accepts; the module build takes 22 or 24;
- the module repo on a branch, with no uncommitted changes;
- for the package: the .NET SDK the module targets, and `vc-build`.

## Reviewing a change by its risk

`code-review` sets the depth of a review from what the change can break, not from its size. A one-line
fix in `VcPopover` is R3: plugins import it through `core-api` and forks restyle it. A page column used
once is R1.

1. `classify.mjs` gives every changed file a tier from:
   - its zone: checkout, payment, add-to-cart, ui-kit, core-api, auth, catalog search, CI…;
   - the repository's own module graph (dependency-cruiser): consumers through barrel files, ui-kit
     tags in templates, exports to plugins, critical flows that render the file;
   - the diff itself: payment and cart-mutation calls, Apollo cache policy, error plumbing, browser
     storage, design tokens (who reads a changed or removed `--vc-*` / `--color-*` token), styling
     lines, and lines that rewrite a recent fix.

   The change's tier is the highest file's, one higher for a big diff.
2. The agent answers `risk-questions.md` for every file below R3 and may raise a tier, never lower
   it. The questions come from this codebase's review and fix history; each names the PRs where it
   broke before.
3. **[PAUSE] You pick the lenses**: correctness, consumers, architecture, design, conventions,
   security, commerce, styles, ui-kit, ui, tests, and a cheap `trivial` pass over R0 files; clean
   code and performance on request. A huge change is offered as a split into clusters first, then
   reviewed cluster by cluster at a depth you agree, with a coverage report.
4. One agent per lens reviews statically; every finding then has to survive an agent that tries to
   disprove it from the code.
5. **[PAUSE] A pixel check, when tokens, global styles or a styled kit component changed:** the
   plugin's `visual/` scripts shoot the affected Storybook stories before and after, per design,
   preset and dark mode.
6. The report: the tier and why, findings by blast radius, and what a person still has to check.

It needs a vc-frontend checkout (or a fork with the same layout) with `node_modules` installed. Without
dependency-cruiser it falls back to paths only and says so.

## Upgrading a module's storefront plugin

`mf-upgrade-plugin` follows vc-frontend's guide "Upgrade a plugin to a new host or facade". It moves the plugin in
`StorefrontApp/` onto a vc-frontend checkout, and moves only what has to move: the `@module-federation/vite` when it
is a minor or major version behind the storefront's, and the facade only off an older line (its pin is the plugin's
floor: older storefronts skip the plugin) or to a version you name. A newer patch of either is shown as available. `yarn check:plugin-module` decides when it is done.

1. **[PAUSE] You confirm** the versions, current → target, the facade changes that touch the plugin, and the diffs.
2. It edits `StorefrontApp/` (plus `module.manifest` floors the check asks for, on your yes), moves the dependencies
   with `yarn up`, builds, and fixes what a new facade broke in the plugin's code.
3. It runs the check, and makes sure none of the chunks the storefront loads fetches `remoteEntry.js` itself: such
   a plugin breaks when a browser or CDN still holds the previous deploy's copy.
4. It says in which order the storefront and the module must be released.
5. **[PAUSE] You choose:** a draft PR, a ready PR (it notifies the reviewers), or none. Nothing is committed
   before that answer.

**Several modules, like `yarn upgrade-interactive`:** with `--all`, a list, or nothing named, it finds every
VirtoCommerce module that ships a plugin, shows one table (current → target facade and bundler), and you pick.
It analyses the picked ones side by side, asks one question for all of them, upgrades them (two at a time, each
in its own clone), and asks once for all of them: draft PRs, ready PRs, or none. `--outdated` shows only the
table, like `yarn outdated`.

It needs a vc-frontend checkout whose `check:plugin-module` compares the bundler, and each module repo on a branch,
with no uncommitted changes; `gh` signed in for the table and the PRs.

Full details: [`skills/code-review/SKILL.md`](skills/code-review/SKILL.md),
[`skills/merge-upstream/SKILL.md`](skills/merge-upstream/SKILL.md),
[`skills/port-upstream-to-fork/SKILL.md`](skills/port-upstream-to-fork/SKILL.md),
[`skills/mf-new-plugin/SKILL.md`](skills/mf-new-plugin/SKILL.md) and
[`skills/mf-upgrade-plugin/SKILL.md`](skills/mf-upgrade-plugin/SKILL.md).
