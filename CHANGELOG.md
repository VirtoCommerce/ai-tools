# Changelog

All notable changes to the VC QA plugin are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Semver per [`docs/versioning.md`](docs/versioning.md). **Breaking changes are flagged `**BREAKING:**`** and paired with a migration note.

> **Tier-A changes are flagged `**Tier A:**`** so reviewers know to read carefully — those affect the standardization contract.

---

## Self-review as deep as the change needs — `vc-buddy` `0.1.61` — 2026-12-25

- **`/vc-buddy:environment`:** creates a test environment and fills it: a script installs the platform's demo store, makes the admin and buyer logins and builds the search index; the result is two links and a file with the logins.
- **Long jobs get their own session:** creating an environment and the code review no longer hold the conversation about the task; the environment's name is offered and can be changed.
- **Full testing of a finished task:** once everything is approved, or on "run the testing", Buddy asks once, runs `/qa-test` in its own session, retells the result in plain words and fixes what it found.
- **Setup checks the other skills too:** both code reviews, own environments and full testing.
- **Keys for creating environments:** a step-by-step guide Buddy leads a non-developer through, once per computer.
- **Hooks hold the order of the flow:** the review waits for the operator's yes, a Draft goes to people only with its current code reviewed, one question at a time, only deployments are the operator's to merge.
- **The storefront review is `vc-frontend`'s `code-review` skill**, now a dependency; Buddy keeps no copy of its steps or lenses.
- **A script picks the depth:** a cheap reader for a translation, one reviewer for a moved button, up to eight agents for a large change.
- **Findings are dropped only with proof**, the author cannot lower a severity, and a fresh agent looks at the fixes.
- **At the third round of serious remarks Buddy looks for a common cause** before fixing, and reworks only the part it sits in.
- **Module review knows the SQL Server parameter limit:** long lists of values are read in batches.
- **Browser checks by topic:** focus and Back, slow and failed requests, print.

## A task shows its progress, keeps a journal and gets its own test environment — `vc-buddy` `0.1.60` — 2026-12-25

- **Progress in plain words:** each step says what is being done, what is left and a time taken from past tasks.
- **No technical questions:** the backend and the test environment are chosen by Buddy; people are asked only about the product.
- **A journal and a report per task:** `/vc-buddy:factory report <KEY>`, shared without tokens and cost on the `vc-buddy-reports` branch.
- **An environment per task,** offered for medium and large ones, storefront-only too: one task's builds no longer land on another task's environment.
- **Self-review looks further:** repeated code, where each amount comes from, lost focus, data meaning; for modules, values, data size, cache and extension points.
- **Self-review evals:** 36 pieces of real pull requests with 115 defects people found.
## `code-review`: a review as deep as the change is risky — `vc-frontend` `0.5.0` — 2026-12-25

### Added

- `/vc-frontend:code-review`: a script sets how far a mistake reaches (tier) and how much there is to get wrong (depth),
  plans the reviewers, checks literal rules, translations and the plugin contract; a refuter drops findings only with proof.

---

## The loadtest stand deploys VirtoStart's module set — `vc-loadtest` `0.8.4` — 2026-12-23

### Changed

- **`/loadtest-data` takes the stand's module set from VirtoStart (D-105).** The stand had run API-only since platform
  3.1092 moved the admin UI into `VirtoCommerce.AdminAngularJs`: its hand-kept manifest never got the module.
  `stand-versions.mjs plan` now adds the modules VirtoStart's `backend/packages.json` lists and the stand lacks (at their
  newest releases), and removes registry modules VirtoStart does not list, unless a kept module requires them. A module no
  registry knows stays. Versions still come from the newest releases. Applies to stands whose manifest is in
  `VirtoCommerce/vc-deploy-dev` (knowledge `moduleSet`); a project sets its own reference with `loadtest.stand.moduleSet`
  (a link, or `false`). The stand check reports a missing or extra module as `STAND_OUTDATED`, and the plan's table and
  PR description list what is added and removed by the set. A VirtoStart module no registry of the stand knows is named
  and skipped, not a stop; a plan made before 0.8.4 does not stand, so `/loadtest-data` plans again. `VirtoCommerce.MFA` is taken
  out of the set for every load stand (it put a code step into every password sign-in); a project adds its own exclusions
  with `loadtest.stand.moduleSetExclude`.

## A test mailbox password is not a stand account — `vc-fix` `0.21.3`, `vc-init` `0.15.1`, `vc-test` `0.22.2` — 2026-12-23

### Fixed

- **`MAILBOX_USER` / `MAILBOX_PASSWORD` stay where they are put.** The env loader (`scripts/lib/test-accounts.mjs`,
  copied into each plugin) took `MAILBOX_PASSWORD` in `.env.local` for a test-account credential left behind: every
  load warned, and `creds:migrate` would have moved the inbox password into the store of stand accounts. A test
  mailbox's login now counts with the tracker and code-host logins as a credential that is not a stand account.

### Added (repo toolset, not in a plugin)

- **`MAILBOX_KIND=imap`** — any IMAP inbox over TLS as the test mailbox `npm run email` reads (one reused session,
  read-only), and **`npm run mail:read`** to list the inbox itself. vcptcore reads its mail from the Ethereal
  inbox its SMTP now sends to.

## The deploy clone is known by every spelling of its path — `vc-buddy` `0.1.59` — 2026-12-22

- **A push straight to an environment branch is denied however the clone is written:** the guard missed the plugin's clone of vc-deploy-dev when it was reached through a link or as Git Bash writes Windows paths (`/c/Users/...`).
- **Factory metrics:** a commit whose only bad checks were cancelled no longer counts as failed CI.
- **The test suite passes on Windows:** quoted paths, forward slashes in the state file, line endings.

## The guard closes the copy that runs, not checkouts, and reads shell commands — `vc-secrets` `0.5.0` — 2026-12-19

### Changed

- **Agents may edit a checkout of `vc-secrets`; the installed copy is closed whole.** The guard used to match the
  package's files by name, anywhere on the machine. That refused an edit in a checkout, where nothing runs, and a
  same-named file in an unrelated repository, while a file the package does not ship (a new hook, a command) could
  be added to the installed copy. It now matches by place: the plugin cache, the marketplace clone and its catalog
  (Codex's and Cursor's too), Cursor's local install, and the folder the hook runs from. Declarations, the trust file and the installed shim
  are refused everywhere, as before. **This is a relaxation:** for a checkout, the PR review is now the only check.
- **The guard reads shell commands** (`hooks/shell-targets.mjs`): `cp`, `rm`, `sed -i`, a redirect and other writes
  to a declaration, the trust file, the shim or the running copy are refused in Bash, PowerShell and Claude Code's
  Monitor, and so is removing a folder that holds the running copy; reading them is not. The hook now also runs on
  every shell command, one Node process each time.
- **Codex: trust the hook again after this update.** Codex drops its trust in a plugin's hook whenever the plugin's
  files change, and does not run the hook until then.
- README: the Codex route installs from GitHub. A checkout as the source is for developing the plugin: Codex takes a
  new version from it by itself, with no PR in between.

### Fixed

- **A token endpoint answer whose `error` is not a string no longer asks for a new sign-in.** Entra's `error` is a
  code string, but any non-empty value was read as its refusal, so a gateway answering
  `{"error":{"code":"Forbidden"}}` got `[object Object] -- run "vc-secrets login <name>"`: advice that cannot help,
  and the HTTP status lost. The message is now `HTTP 403 with an unrecognised body`, with no sign-in advice. A
  string `error` is handled as before, a code the launcher has never seen included.
- **Only a code a sign-in fixes advises one.** A refused renewal said `run "vc-secrets login <name>"` for every
  Entra code. Now only `invalid_grant`, `interaction_required` and `consent_required` do, the codes Microsoft's
  token-endpoint documentation answers with a new sign-in; `invalid_client`, `invalid_scope` and the other
  registration and request codes, `temporarily_unavailable`, and any code not yet documented print the code and
  its AADSTS number with no advice.
- **A signal that reaches the launcher just as it starts a server no longer leaves the server running.** The
  launcher started the server, in a process group of its own, before it installed its signal handlers, so a
  SIGTERM or SIGINT in between ended the launcher by the default action and the server, with the secrets in its
  environment, stayed up. The handlers are now in place before the server starts.

## `/loadtest-script` continues where it stopped — `vc-loadtest` `0.5.7` — 2026-12-19

Found by the from-scratch client test (F-49): run again in a new session after a plugin update, `/loadtest-script 99-02`
walked the storefront again (two more real orders) and started its smoke attempts from 1 of 3, although the sprint
was at its smoke. Every `begin` opened a new check. D-085.

### Changed

- `script-check.mjs begin` continues the sprint's open check (`"status": "resumed"`, its `phase` and `next`): the walks
  still missing (`walksMissing`), this check's smoke attempts (`attempts`, a `running` one waited for, never launched
  again), or «nothing left» with the PR. A new check — fresh walks, three new smoke attempts — only with `begin --new`,
  or when the branch moved since the check, was cut anew, or the check's HARs are gone while a step still reads them (`newCheckBecause`).
  The decision is `scripts/script-check/resume.mjs` `openCheck`. A resumed walk gets its HAR folder back, and the
  step marks of a walk cut off before its HAR was saved are removed (`staleRemoved`), so the walk done again is not read
  against the old walk's steps.
- `commands/loadtest-script.md` §0 and the README say what the agent does with a resumed check.

### Added

- Reference cases for `openCheck`: every phase, `--new`, a moved or re-cut branch, lost HARs, a running attempt.

## A renamed or removed operation does not fail the smoke — `vc-loadtest` `0.5.6` — 2026-12-18

Found by the from-scratch client test: after a sprint branch renamed an operation, the smoke demanded the old name be
called. `fix.mjs` `opsOfFiles` no longer counts a deleted document; `judgeSmoke` requires only operations the script
still sends (`requestMap`, variants as `<op>_<variant>`).

## The shared account pool — `vc-loadtest` `0.5.5` — 2026-12-18

The harness (VirtoCommerce/vc-loadtests, "harness: one shared account pool, striped across all groups") moves the
account ranges out of the groups into ONE top-level pool, `model.json` `accounts: { prefix, domain, ranges }`, that
every group draws from: VU `v` on its `k`-th iteration takes pool index `(v − 1) + N × (k mod floor(S / N))`
(N = the test's VUs, S = the pool size). D-084. This release reads it; merge the harness PR first.

### Changed

- `scripts/lib/pool.mjs` `poolOf(model, group)` (and `walkAccount`, moved here from `script-check.mjs`) — the one reader of the pool, in both shapes: the top-level shared
  pool, or a group's own `groups.<G>.accounts` in a harness from before D-084. `walkAccount` (the walk's login),
  `poolUser` (the sign-in check of `/loadtest-init` and `whoami`) and `whoami`'s message use it; on the new shape the
  walk account is the pool's first account.
- The sprint-zone allowlist bans the property name `pool` too (the harness's field is `#pool` now; `pools` stays).
- `knowledge/harness-rules.md`: `accounts` in "Rest of the model" names both shapes — a sprint branch changing either
  is refused (it already was: `classifyModel` refuses every key outside the free ones; reference cases now prove it).

### Added

- Reference cases for `poolOf` (both shapes, a gap between ranges, a malformed pool), `walkAccount`/`poolUser` on
  both shapes, and the branch rule for the top-level `accounts` and for `groups.<G>.accounts`.

## Review nits — `vc-loadtest` `0.5.4` — 2026-12-18

Rows #20–#57 of the review rounds of 0.5.x (plugin and docs), each fixed minimally; #38 is left for a decision. D-083.

### Fixed — the sprint-zone allowlist (`sprint-grammar.mjs`)

- #37 An operation's `super()` literal check follows `import { GraphQLOperation as Op }` and a class of the file that
  extends the base; `extends` a `const` holding a class is refused.
- #39 `<!--` and `-->` outside a string or a comment are refused.
- #40 No number but 0 and 1 in a loop's header in every zone, not only `journeys/` (D-083).
- #41 `undefined = 1`, `NaN++` are refused.
- #42 `using` and `await using` are refused (TypeScript flags `await using` Const).
- #43 A class field or parameter property named after the core's configuration (`config = …`) is refused.
- #44 `return <value>` in a constructor is refused.
- #45 `export { "a" as b }` is refused with a readable reason instead of crashing the check.

### Fixed — fix, triage, dry-run, smoke

- #20 `zoneFiles` and the commit's own diff read `git diff --no-renames`: a file moved out of a zone shows both paths.
- #22 A commit refused before it is made puts the fix's files and the journal back and unstages them.
- #25 A walk call before the first step mark is given no step (it was the first step's).
- #26 An operation's `open()` path is resolved against its class file's folder.
- #27 A form's string escapes decode as in TypeScript (`'\n'` was `n`).
- #28 An operation's base is its class's `super()` name, never its full name cut at the first `_` (script calls, the
  diff, fix's default document).
- #29 A carried-over replaceable variant is dropped on F1 by a prefix of its name, not by its name cut at `_`.
- #30 A variant a share-0 group calls is never replaceable (that group is never walked).
- #31 An attempt stopped as `blocked-secret` does not raise the next attempt's number.
- #32 `supersededPass` keeps every pass `smoke --again` superseded (a list).
- #33 A refused sign-in whose error line names no group counts in every group that ran.
- #34 `checkOracle` matches exact class+operation entries first, so a sibling's renamed operation is not a removal.
- #35 The dry-run's uncommitted-changes check covers the whole `load-tests/` folder (the report folder aside).
- #36 The dry-run child awaits the group function.
- #48 A rename keeps the old document when any class, a plain one of another operation included, still opens it.
- #49 `runTriage`'s and `runDryRun`'s JSDoc sit on their functions again.
- #50 A re-triage keeps a reason only for the SAME entry to the last field (bin, kind, group, step, operation, message with its counts, the whole difference): any change starts open, so an old reason never lands on another change (four review rounds each found a looser key matching two changes). The journal keeps the difference itself as `differenceKey` (before, it was never written, so the key fell back to the message), and a `different-documents` or wiring `selection-set-changed` difference names the page's documents (hashed): two pairs of documents under one name no longer share a reason (review round 5).
- #51 A rename whose model.json part failed says so on its applied journal entry.
- #52 A dry-run's own "listed in the step map only" reason is replaced once the entry is no longer named.
- #53 A rename moves a threshold key whose value is a number or null.

### Fixed — run, dispatch, rules

- #21 The dispatch tool reads `operations/` through `contentAt` (path encoded; a file the contents API cannot return
  whole is refused, never read as empty).
- #23 The index a run wrote to labels it before the launch record; a disagreement is refused (D-083).
- #24 A run whose artifact downloaded without `run.json` says so instead of "download failed".
- #46 `declaresInput` reads the `inputs:` of `workflow_dispatch:` only, never a `workflow_call:` block's.
- #47 The other-host check is documented as a hint (an address built from parts passes it; only the core sends).
- #54 Reference z49 passes `{ replaced }`, so it is refused by the sibling rule it names.

### Docs

- #55 0.5.2's "never replaceable" note: a carried-over entry is dropped only when its operation is F1 again.
- #56 D-081 names `forms.replaceable` where it wrote `forms.unseen`.
- #57 The drill's marker filter skips only the `---`/`+++` headers, and M7's markers are unique to the mutation.

### Not fixed

- #38 Dispatch checking that the merge-base contains the hardened core needs a decision on where that minimum is
  recorded: a harness commit written into the plugin would be a transcribed constant, and wrong for every other
  client's harness.

Reference: 136 cases (z53 the grammar nits, z54, r25, s51–s54; s46 and s47 updated).

---

## The script's own changes are followed; a smoke that tested nothing does not pass — `vc-loadtest` `0.5.3` — 2026-12-18

Found by the stale-script drill (`docs/superpowers/plans/vc-loadtest/drill/`: 3 of 7 on 0.5.2, 7 of 7 now) and by
the live run of sprint 26-26. D-082.

### Fixed

- **A storefront finding no longer holds the script's change of the same operation.** S1 (one action repeats a call)
  and S2 (a call storm against the script) say how OFTEN the storefront calls an operation, not what it sends: they no
  longer keep a changed document, changed variables or a rename from being followed (`triage.mjs` `COUNT_ONLY`). Before,
  `GetMenu`'s 12 calls per walk kept its changed document out, and `GetShortCart`'s repeat in Group4 kept a dropped
  variable in every group. They still hold a change of the calls themselves (added, removed).
- **A rename is complete.** `fix` renames every step-map entry and `thresholds.<profile>.operations` key, records
  `_carriedOver`, and removes the old graphql file when no other class opens it (`renameInModel`). Before, only
  `super()` and the new document changed, and the dry-run failed in every group. `_base` / `_headroom` keep the old
  key: a sprint branch may not change them (`harness-rules.md`).
- **A step-map entry no code sends is named.** The dry-run's `stepMapOnly` lists the step-map entries neither the
  walks nor the script send in their step; the journal says so on the `removed` entry, and `/loadtest-script` §3a
  tells the agent to read the page's code and remove the entry or keep it with the reason (a later dry-run never
  overwrites that reason). Not automatic: no HAR proves
  the page has no such call (a configurable product's calls look the same).
- **A smoke that tested nothing does not pass.** A group whose journeys stopped at a refused sign-in (a `Token`
  error line of that group) with none `completed`, or a smoke in which no group completed a journey, fails; then the
  wrong-secret check runs as well. A journey skipped for a reason a user also hits (empty search, cart not filled) and a
  group with share 0 (its outcomes are written with count 0) do not fail it. Before, every sign-in refused with `invalid_grant` and every journey skipped at
  sign-in was judged `passed` (sprints 26-25 and 26-26).
- **The smoke reads harness v2's error lines in CI.** The workflow's `##[error]` annotation keeps a `LOADTEST_ERROR`
  JSON escaped once with no `msg="…"` around it, and none of them was read: the error classes and the wrong-secret
  check saw nothing (`lib/log-lines.mjs`). On 26-26's hollow smoke the new verdict reads four refused sign-ins and
  answers `blocked-secret`.
- **`smoke --again`** runs a new attempt at the same head although one passed, and keeps the earlier pass as
  superseded. Before, a hollow pass could only be left behind with a new commit.
- **A triage again keeps the journal's reasons.** A follow left open takes the earlier journal's `applied:false` and
  reason for the same entry (`keepDecided`). Before, a re-triage wiped 17 of 33 "not wired, and why".

---

## A new variant replaces the ones the storefront merged — `vc-loadtest` `0.5.2` — 2026-12-18

### Changed

- **Replaced variants are deleted** (D-081). When the storefront merges several calls of one operation into one
  (`AddOrUpdateCartPayment_UpdateMethod` + `_UpdateAddress` → `_UpdateMethodAndAddress`), `/loadtest-script` wires the
  new variant and deletes every sibling no walk sends any more and whose work the new one does: its page call,
  `requestMap` entries, class, index entry, own graphql file and thresholds — the old ones live in git history, the
  script stays current. Before, the procedure said nothing and a literal agent kept the old calls (three requests where
  the storefront sends one). `commands/loadtest-script.md` §A new variant step 4, `knowledge/harness-rules.md`.
- **`checkOracle` follows a deleted variant's checks to its replacement**: an entry of a variant whose class is gone
  is kept when the NEW variant carries it — same operation (read from `super()`), a class and name the base did not
  have; several may land on one entry. A sibling that already existed never carries another's check, an entry
  dropped from a class that stays is still refused, and the move needs the deleted variant in the sprint's
  `forms.replaceable` (`decisions.json`: unseen although every walk performed the steps that call it; read by `fix`
  and the dispatch tool) and sent by no class of the branch — a variant the walks still send, or did not reach, keeps
  its check. Never made replaceable: a variant an ambiguous (F2) call matched, a variant of an operation whose forms
  cannot be read or overlap, one whose group was walked without step marks. An entry carried over from an earlier
  triage (its variant already deleted) is dropped only when its operation is F1 again. `fix` reads the journal as the commit
  carries it, as the dispatch tool does. Reference z48–z51.

---

## The sprint-zone gate is an allowlist; a run executes exactly the checked commit — `vc-loadtest` `0.5.1` — 2026-12-18

**Requires:** VirtoCommerce/vc-loadtests `main` with [vc-loadtests#232](https://github.com/VirtoCommerce/vc-loadtests/pull/232)
(the workflow input `sha`; the core keeps a session's secrets out of every serialisation and freezes its config). Until
the harness has it, `loadtest-dispatch` refuses every dispatch.

Ten rounds of `/code-review high` in fresh sessions on 0.5.0 ([#806](https://github.com/VirtoCommerce/ai-tools/pull/806)); only blockers were fixed.

### Security

- **The sprint-zone code gate is an AST allowlist** (`scripts/lib/sprint-grammar.mjs`), replacing the word denylist
  `sprintCodeRefusals`, which review rounds 3–5 kept getting past (template `${…}`, `eval`/`Function`/`constructor`,
  `globalThis` aliases, `Reflect`, computed keys, `\u` escapes, regex literals, non-code imports). Every changed
  `.ts`/`.js` file of `operations/`, `domain/`, `pages/`, `journeys/` is parsed with the pinned `typescript` and its
  whole tree walked: only listed shapes, names resolved in lexical scope, no computed access but `x[<integer>]`, no
  path to the Function constructor, prototypes, the core's sender, `storefrontUrl` or a session's secrets; `core/`
  gives the zone types and `Journey` only; no writes into a global; no call/new type arguments; no `.mts`/`.cts`; a
  function without a body binds no name. Fail closed: a parse error, an unlisted kind or no `typescript` is a refusal
  naming `file:line`. All 22 sprint-zone files of vc-loadtests `main` pass unchanged.
- **A dispatched run executes exactly the checked commit.** The gate checked `--sha` but the workflow ran the branch
  head, so a push in between ran unchecked code with the CI secrets. `loadtest-dispatch` now sends `-f sha=<sha>`,
  refuses a workflow without that input, and requires the started run to report that `head_sha`.

### Fixed

- `checkOracle` skipped a `checks()` typed like the base class (an `=>` in its return type), and refused `fix`'s own
  mechanical rename as a removed check.
- `fix` (`removeVarKey`) left `{ , }` when it removed the only key of a returned object.

---

## Harness v2 and one pull request per sprint, checked by meaning — `vc-loadtest` `0.5.0` — 2026-12-17

**Requires:** harness v2 in VirtoCommerce/vc-loadtests ([vc-loadtests#230](https://github.com/VirtoCommerce/vc-loadtests/pull/230), branch `feat/harness-v2`, VCST-7363 — the TypeScript script in
layers, every load lever in `model.json` `methodology`); on the old script `fix` stops with «harness is not v2».

### Changed

- **D-063 replaces D-051: the script and the configuration it needs change in ONE pull request per sprint**, and
  **D-071 maps the zones onto harness v2.** `knowledge/harness-rules.md` is the one normative list — what a sprint
  branch may change, how each change is classified, what follows. Free (`script`): `graphql/`, `operations/` (but
  `GraphQLOperation.ts`), `domain/`. `critical: comparability`: `pages/`, `journeys/` (only when the storefront
  changed the user's path), the step map (`model.json` `groups.*.requestMap`, `steps`). `critical: load`: a NEW
  `methodology.think` entry (an existing one never changes; it moves `modelVersion`). `critical: thresholds`: a renamed
  threshold carried over (`thresholds.<profile>._carriedOver`) or one of a dropped operation removed; a number is never
  written. Refused: the rest of `methodology`, the rest of the model, `core/`, `lib/`, `main.ts`, the tooling, the old
  script's files and infrastructure.
- **`scripts/lib/branch-rules.mjs` checks meaning, not paths.** `classifyBranchDiff(baseFiles, branchFiles)` returns
  every change with its zone and class and the refusals: `model.json` compared as JSON (a key path outside the free
  keys is refused, `methodology.think` may only gain entries); the code rules of the sprint zone on the added lines
  (`sprintCodeRefusals`: relative imports only, into the zones and `core/`; no `k6` module, URL, package, `require` or
  dynamic import; no new `http.`, `sleep(`, `__ENV`, `__VU`, `__ITER`; `open()` only of `../graphql/<Name>.graphql`;
  `think.pause()` names a `methodology.think` entry, `rng.chance()` takes a `methodology.chance` value; no number but
  0 and 1 in `journeys/`); in every zone no new host but the storefront's; a base model without `methodology` is «harness
  is not v2»; `modelVersion` / `profileVersion` before and after with the harness's own `lib/model.js`
  (`modelVersionInput`: groups, methodology and data — "new history line"). The oracle is every entry of every
  `checks()` in `operations/*.ts` (`checkOracle`). `fix` runs it before every push and journals the classes; the bridge
  tool `loadtest-dispatch` runs the same rules over the contents API before every dispatch (no repository code runs
  there). The `conf.delay` literal parser and the `k6.config.js` / `lib/utils.js` rules are gone with the old script.
- **The script side is read from harness v2's files**: the variables' shape from the object each operation class's
  `variables()` returns (`operations/*.ts`, the class found by its `super('<Name>'[, '<sub>'])`), the core's REST calls
  (Token, Logout) from `core/AuthClient.ts`. `fix` renames `super('Old')` in the operation class and removes a variable
  from its `variables()` object; a removed call sits in `pages/` and is wired by hand.
- **`modelVersion` is the harness's `modelVersionInput`** (`scripts/lib/core.mjs`), so a methodology change starts a
  new history line in the plugin exactly as in the harness.
- **The before/after page is in colour**: a legend (added green, changed blue, removed grey struck through, a red frame
  and `CRITICAL: <type>`); the critical changes first after the verdict (versions, pages and journeys, thresholds
  before → after, new pauses, what the owner decides); the step map before and after per group; every operation with
  its HAR evidence; findings; dry-run (with each group's journey outcomes and the steps it did not reach) and smoke
  (attempts, sha, whether every changed operation was called, the journeys' outcomes, the index); the full diff with
  critical files marked. Classes come from `classifyBranchDiff`.

### Added

- **`script-check.mjs pr`** — the sprint's one pull request from `loadtest/sprint-<NN-NN>` into the default branch,
  through the bridge's `gh` (`pr create`, or `pr edit` when it is open). Its description: smoke verdict and
  `passedSha`, the page, "Critical — owner approval needed", then the rest. The plugin never merges it.
- **`script-check.mjs dry-run`** (D-076) — every group once in Node on this sprint's HAR: harness v2's TypeScript
  transpiled on load by a `load` hook with `typescript`'s `transpileModule` (no Node flag), stub k6 modules, no stand,
  no password, nothing in Elasticsearch. It fails on exceptions, a journey whose `journey_outcome` is `failed` (or
  `skipped` at sign-in), `console.error`, think names `methodology` lacks, requests without an answer, loops (over 500
  requests in one iteration, recorded before the throw), failing checks, and the ACTUAL step map against
  `requestMap` (`StepTracker` wrapped): an operation in an undeclared step, a request outside every `step()`, a step
  that sent none of its operations; an unreached step is listed as not covered. `smoke` refuses until it passed at
  the branch head.
- **Operation variants** (harness Rule 5, D-078 – D-080; `scripts/script-check/forms.mjs`). A variant declares its
  input form in its operation class (`readonly form: InputForm = { filled, empty }`; `filter:<term>` names a term of a
  search-filter expression), a document variant its graphql file. The comparison pairs each walk call with the
  script's calls of ITS variant — by form, never by order — and compares a variant's document with its own file; a
  value the page inlines where the script sends a variable is no difference and is never hard-coded by `fix` (which
  now writes and reads each variant's own graphql file). `triage`: `F1` (no form takes a call) carries the form that
  sets it apart from every declared variant — the agent names the suffix by Rule 5 and wires it
  (`commands/loadtest-script.md` §A new variant, `newVariants` in the output); `F2` (two forms) is reported. The
  dry-run fails a variant whose `variables()` sends another form. On a sprint branch a variant added, removed or
  re-formed is `critical: comparability` (zone `variants`). Fixed on the way: a spread in `variables()` (`...command(s)`)
  no longer reads as variables the script lacks.
- **The smoke's journey outcomes** (`journeyOutcomes`): `journey_outcome` per group and result from `summary.json`
  (when the harness breaks it down) and the «journey failed» lines of the log, reported with every attempt and on the
  page. A FAILED journey fails the smoke: harness v2 catches a script exception inside the journey, so the old gate
  «k6 logged no exception» now reads the outcomes; a skipped journey is information only.
- **`typescript` `5.9.3`** — a pinned runtime dependency (the harness's own version), installed by `/loadtest-init`
  through vc-init's install-deps; the dry-run refuses another version.
- **Debug mode** (`harness-rules.md` §Debug mode): every run but the official one goes to the `debug__` index with no
  statistics — `run.mjs start --debug`, sent on its own for a smoke, a diagnostic run or a branch without a passed
  smoke; `loadtest-dispatch --debug` → `-f debugMode=true`, a run without it only from a sprint branch for a profile
  without `debug: true`. `labelRun`: `official = !debug && profile !== "smoke" && factor === 1`; a debug run whose
  `esIndex` lacks `debug__` is refused. A full profile needs the harness workflow's `debugMode` input; until a
  harness has it a smoke runs as before.
- vc-init `0.15.0`, now the minimum (the bridge passes `--debug`).
- Catalog `0.19.0`: the vc-loadtest description.

### Fixed

- **Smoke on an old sha**: an attempt still running at another sha than the branch head is discarded (state and
  journal) and never reused; the next attempt runs at the head (0.4.4 took a run of `02f77b0` while the head was
  `c6df7b9`).
- **A transient artifact download failure** (a TLS handshake timeout) is retried four times, 15/30/60/60 s apart,
  inside the same smoke attempt, before "register again".
- **A wrong CI secret no longer burns attempts**: no Token passed and all failed with `invalid_grant` while
  `loadtest-stand whoami` signs the pool account in (the refusal record respected) ⇒ `blocked-secret`, not counted,
  and the operator gets `gh secret set LOADTEST_ACCOUNT_PASSWORD -R <repo>` (the plugin never sees the value).

## Waits that are watched, a promise that holds — `vc-buddy` `0.1.58` — 2026-12-17

- **The deployment merge is watched:** after "merge it" the agent waits for the merge in the background (`deploy.mjs wait-merge`, free while waiting) and shows the environment when it is updated; the operator's own merge is remembered there and in the task status, which now offers "merge it yourself" instead of a team message.
- **A Draft with no checks yet is not sent for review,** and the status promises nothing it cannot keep after the session ends.
- **The promise before the work holds in a paired task:** the module's deployment has no show or check of its own, a setting to switch on is asked with the other questions, the team merge is announced, and the merge method is not asked twice.
- **Order:** the sign-in comes before the "before" screenshot; a module-only task gets the questions before the work; notes and `.env.local` wait for the worktree.
- **After the PR:** watching and the ticket are asked at the show, screenshots are an offer, the ticket once; a review fix that changes the look is shown first; paired Drafts go ready together, with checks that wait for the module release allowed.
- **Smaller fixes:** the regenerated-types commit follows the repository's commit format; the status suggestions are asked one at a time; a storefront link is accepted for the backend; the pane switches to mobile size itself.

## Questions after planning, one at a time — `vc-buddy` `0.1.57` — 2026-12-17

- **The questions before the work come after planning,** when the agent knows whether a module changes: the environment at the end of agreeing what to build, then a quiet plan, then a few simple questions one at a time (never one big question), then nothing until the show.
- **Deployment merge rights are remembered:** once the operator merged a deployment to an environment themselves, the next one there only asks them to merge it, with no team message.
- **A paired task asks once:** the module's deployment yes comes with the questions before the work, to the environment the task already uses; its PR summary waits for the storefront PR.
- **PR fixes:** the open command carries `--draft`; the wait for CI has an end; the message after opening has one "What next" block and the questions after it one by one.
- **Smaller fixes:** the ambiguous-spot screenshot comes during the playback; the environment check skips criteria that passed locally; a later part asks only what is new; the operator style allows offering the long optional checks.

## Smoother path for the operator — `vc-buddy` `0.1.56` — 2026-12-17

- **Everything at once before the work:** the environment, a sign-in, the optional checks and team messages are asked in one go after the task is agreed; then nothing more until the show, except what cannot be solved without a workaround.
- **Which spot:** when the words could mean several places on the page, the agent asks with a screenshot.
- **The ticket's criteria before the show:** an optional quick pass on the local page, not testing; the PR says what passed.
- **A paired task goes straight:** the agent puts the module's unreleased build on a test environment itself, after the operator's yes; no stop and no team message for it.
- **Draft until CI is green:** every PR opens as a Draft and the agent calls the reviewers once CI passes.
- **Stages past the PR:** the task list carries on to checks, review, the environment check and the merge, and every stage message ends with one "What next" block.
- **Parts in their own file:** offering and running a task in parts moved to `skills/task/parts.md`.

## Decisions in the PR description — `vc-buddy` `0.1.55` — 2026-12-17

- **The PR description names the decisions** a reviewer would ask about: the precedent the change follows, why the kit was or was not changed, a choice between two real options, what was deliberately left as it is.

## The plugin is now vc-buddy — `vc-buddy` `0.1.54` — 2026-12-17

- **New name:** the operator plugin is `vc-buddy`, a developer buddy for designers and PMs: `/vc-buddy:task`, `/vc-buddy:setup`, `/vc-buddy:factory`, `plugin install vc-buddy@ai-tools`. Its saved state moves with the name, so environments the operator used are asked again once.

## `loadtest-dispatch --debug` through the bridge — `vc-init` `0.15.0` — 2026-12-16

### Added

- The bridge's allowlist accepts the boolean flag `--debug` on `loadtest-dispatch run` (vc-loadtest 0.5.0 sends every
  unofficial run to the debug index). It takes no value and names no target; when a run may go without it is the
  tool's decision. Two cases in the committed `bridge/loadtest.test.mjs`.

## /loadtest-init: two terminal rounds and a browser check — `vc-loadtest` `0.4.4` — 2026-12-16

### Changed

- **A first setup takes two terminal rounds instead of five.** Round one: `trust` and `set` of the repository token
  together, in a folder with no vc-secrets declarations yet (nothing can be stored there; any other untrusted folder
  gets `trust` alone, since it may already hold the token). Round two,
  after the clone: `trust` of the pins it read together with `set` of the stand's two passwords, declared by the same
  write. Every round's commands go out in one message, each in its own block.

### Added

- **Browser lane in the live checks** (`browser`): init starts the script update's lane through vc-secrets, as Claude
  Code would, and checks that it received the pool password and that its browser opens the storefront
  (`scripts/lib/lane-check.mjs`). No sign-in is made in the browser: the pool password is proven by the API sign-in,
  and every extra attempt counts toward a shared account's lockout.

## /loadtest-init proves the setup with real sign-ins — `vc-loadtest` `0.4.3` — 2026-12-16

### Added

- **Live checks at the end of `/loadtest-init`**, shown as a table: this folder writes `test-results/`; the repository
  holds every secret the run workflow reads (names only); the stand's admin signs in; the first pool account signs in
  with the store; the storefront answers. The sign-ins run in the new bridge tool **`loadtest-stand whoami`**
  (`scripts/tools/stand.mjs`): the passwords arrive from vc-secrets and stay there, only the pinned stand host is
  called, and each sign-in is tried once. Each check is printed as soon as it is known, and a refusal (`invalid_grant`)
  is written to `.vc-loadtest/sign-in-refused.json` by the tool at once, per host and user name; a sign-in whose
  answer never came counts the same. The tool reads that record before every sign-in, whoever calls it, so neither a
  timeout nor a re-run nor a direct call sends the same wrong password again until the operator stores the right one
  and runs init with `--retry-sign-in <admin|pool>`, which lifts that account only (five failures lock a shared
  account). User names and hosts match case-blind; an unreadable record counts as a refusal for every account; a
  connect timeout or refused connection (nothing sent) is not recorded. The platform's `code` decides: only
  `login_failed` (or no code) is recorded — a wrong password, or on a Production stand also a locked account, which
  the operator is told to check first; `two_factor_required` (the password accepted, MFA on), a lock the stand names,
  a store that does not admit the user and the like are shown with the stand's reason, when it gives one, and not
  recorded.
  No refresh token is asked for.
- The repository-secrets check also reads the organization's secrets, compares names case-blind, skips commented-out
  lines and reads `secrets['X']`; a name found in neither list is "not checked", since it may be an environment secret.
- **The form offers what the folder already holds**: `init.mjs --suggest` reads the repository URL, stand URL and
  admin login from `project-profile.json`; each becomes an option next to «Other».

### Fixed

- **A clone an earlier run left part way** was taken as finished, and init answered `no-harness`. The next run now
  finishes it: with the branch checked out, the tracked files missing from the folder are written back from HEAD
  (literal paths, the index rebuilt first if it is gone, nothing else touched); with HEAD not yet moved, the untracked
  files that are the branch's own (byte for byte, or the leading part of one, as a cut-short write leaves it) are
  removed and the checkout runs again (compared after git's end-of-line filters); a leftover `.git/index.lock` is
  named. Only the folder's own repository counts: a folder inside another work tree is never taken for a clone. A full re-fetch happens only
  when git reports a file the filtered fetch left out.
- **A declaration such a run wrote was never trusted**, and init did not ask for `trust`, because it asks only when it
  changes the file. The stand task now runs first; vc-secrets refusing it as untrusted or changed makes it a `trust` step, before any
  sign-in.
- vc-secrets' note on which install it uses no longer hides the real error in init's messages.
- A loopback stand is `http://localhost:<port>` only: the pin carries no scheme, and the stand tool calls loopback over
  http, so an `https://localhost` answer is refused up front instead of failing as a wrong password.

## /loadtest-init clones the harness without its big history files — `vc-loadtest` `0.4.2` — 2026-12-16

### Fixed

- **`/loadtest-init` clone**: the fetch leaves out history files over 1 MB (`--filter=blob:limit=1m`). On
  `VirtoCommerce/vc-loadtests` that is 24 MB instead of 1.4 GB of old JMeter results and archives; every commit is still
  fetched, so the script update's merge-base check works. If the default branch itself holds a bigger file, the
  checkout cannot fetch it without the token, so init fetches everything (`--refetch`) and checks out again. Later
  fetches keep the filter.

## /loadtest-init shows terminal commands with a Run button — `vc-loadtest` `0.4.1` — 2026-12-16

### Fixed

- **`/loadtest-init` terminal steps** (`trust`, `set <name>`): each command is now a one-line `bash` block in the
  message, and the session waits for "done" in the chat. Before, the command also went into a question form; while the
  form is open the app shows only the form, so the operator saw the command as inline text without the Run button
  (found in the stage-1 acceptance run).

## Deployments the agent works out itself — `vc-buddy` `0.1.26` — 2026-12-16

### Changed
- **`deploy.mjs plan` finds what to deploy:** the task's pull requests, the top of each stack (it carries the ones below), its module PRs; whether the builds are ready and already there. The agent offers a deployment when they are, and on a request asks nothing the plan answers but the environment.
- **Modules and the storefront's backend packages kept in step:** the environment catches up with what the storefront build needs in the same deployment PR; the storefront's `backend-packages.json` takes the task's module build (`deploy.mjs packages`); a module build older than needed sends its branch to sync first.
- **A review round closes like a developer's:** the agent answers in each thread instead of a separate comment, resolves the threads it fixed, leaves the disputed ones to the reviewer, and asks the people whose threads it answered to review again (`bin/review.mjs`) (0.1.43).
- **The factory's work carries the `ai-factory` label:** on every pull request of a task and on the operator's own Jira ticket, so it can be counted (0.1.43).
- **Safe moves without asking:** the status no longer asks before fixing checks, resolving a conflict, answering review comments, sending a ready draft for review, updating from the base or replacing a deployment with an older build; it says "I'm doing these myself" and asks only what is the operator's to decide (0.1.44).
- **A story goes on a test environment as one deployment:** subtasks ready at the same time are one suggestion, and the status recognises the story's deployment for each subtask it carries; module pins written as blob names are read too (0.1.44).
- **The environment is checked before a deployment:** `deploy.mjs plan --env` says whether the storefront answers and its last deploy passed, which other tasks' deployments wait to set the same parts, and whose test build this one replaces; a broken environment or two builds of one module are not deployed (0.1.45).
- **Team messages go by the kind of problem:** a real environment or infrastructure problem goes to devops, everything else to the developers, never to a named person (0.1.45).
- **All the operator's tasks at a glance:** "what's on my plate" shows each task by its full name with its Jira status and a few lines of facts (subtasks, review, failures, approvals, where it can be seen), with no next step (`bin/digest.mjs`); a move picked from a task's status, such as starting a subtask, runs in that task's own session (0.1.46, facts only since 0.1.50).
- **Deployments respect one build per module:** subtasks that build the same module are offered as separate deployments, and builds a merged deployment already put on an environment are not offered again (0.1.46).
- **The task is checked on the environment against the ticket:** after a deployment, on the operator's yes to a short question saying what it does, how long it takes and what they get, the new `env-check` agent walks each acceptance criterion on the test storefront, and the operator gets one line per criterion (passed, failed with what differs, or what they need to check it) with a link to the spot; failed ones are fixed and deployed again, and the list can go to the pull request (0.1.47).
- **Claude Design prototypes are compared, not eyeballed:** intake records each prototype state the task touches, and, on the operator's yes to a short question, `visual-check` opens the prototype beside the page and measures spacing, sizes and colours in both before the operator sees it (0.1.47).
- **The factory measures itself and learns from reviews:** the new `factory` skill reports the numbers of the pull requests labelled `ai-factory` from GitHub and Jira (`bin/metrics.mjs`), and turns review remarks that recur into rule changes proposed as a Draft pull request (`bin/lessons.mjs`); no separate log (0.1.48).
- **The environment check and the prototype comparison are asked, not run:** each starts only after a short plain question saying what it does, how long it takes and what the operator gets (0.1.49).
- **Review fixes:** a story's deployment is judged by what it really holds (a part stacked on another carries it; another task's build of a module is not ours to replace), so it is no longer replaced in a loop or offered again; replacing one checks the environment first and then asks how the new one gets merged; the summary promises only the move the agent makes; the digest keeps a task it could not read and links each environment to its storefront; the metrics count waiting pull requests, rounds by reviewed version and human remarks only; environment problems go to devops, the team message has one link, and a move on another task runs in that task's own session (0.1.51).
- **Second review:** a deployment of the lower part of a stack is seen as stale once the part on top has a build, and its replacement keeps every part the old one held (`parts`, `key`); branches that point at each other no longer hang the status; an open deployment no plan speaks for still gets its line in what next (0.1.52).
- **A story is one line per subtask:** its parts as links with a word each, or what a subtask not started waits for; the per-subtask sections, hints and pending deployments in the environments line are gone, what to do is only in "In short" and "What next" (0.1.42).
- **A stale deployment is caught:** an open deployment PR that carries an older build than a part's newest is offered for an update, not sent to the team for a merge (0.1.41).
- **The task skill also answers "where does the task stand":** status questions are in its description, so a fresh session picks it up (0.1.41).
- **Subtasks not started say what they wait for:** the subtasks they build on and anything else the ticket names; one whose base already has code can start now, on top of its frontend and with its backend on a test environment, and the status offers it (0.1.40).
- **Every status ends in one next step:** a fallback for a state no case foresaw, and a test that walks every combination of part states (0.1.39).
- **Storefront autotests waiting for the task's tests part are expected:** when every failed check is an autotest and the tests part is open, the status says so instead of offering a fix, and the deployment is not held up (0.1.37); said once while the checks still run (0.1.38).
- **The storefront is brought up to a module only when it needs it:** its types never took the module's schema change, or the schema changed after; a PR build never goes into its backend-packages.json, which lists releases. After the task is tested: the team merges and releases the module, then the agent puts the release on the environment and updates the storefront to it (0.1.36).
- **One "What next" block closes the status:** who moves now, then the numbered moves; no separate suggestions list (0.1.36).
- **"What next" closes the summary:** who moves now and what the operator does: say yes, send the team a message, or nothing but wait and for how long (0.1.35).
- **Failed checks are one link, not a list of names; each part is told in one plain line** in place of its English PR title (0.1.35).
- **Approved is not mergeable:** a part is merged once the whole task is tested, so no more merge reminders; approval is read from the reviews where a repository requires none; status lines are one short sentence; a message for the team comes in a code block with one link (0.1.34).
- **The task is named in one plain sentence** on what it does, written by the agent, in place of the Jira title; subtasks too (0.1.33).
- **The status opens with a short summary** ("all fine, waiting for the review", "can go to review", "checks fail, I can fix them"); a story says why it has several subtasks and gives each its numbered section; the same suggestion for several parts is one (0.1.32).
- **Only what the operator can act on:** versions, environment requirements and other details the agent handles itself stay out of what it says (0.1.31).
- **Links wherever they help** (the ticket, each subtask, a failed check's run, the part a PR is stacked on), and the status blocks and suggestions are set apart (0.1.31).
- **A failed check is looked into before it is shown:** the agent reads the log and says plainly whose it is and what it will do: fix our code, rerun a flaky job, repeat what neighbouring pull requests did for a new outside rule (a package vulnerability → a platform bump), or leave a check that fails on the base too (0.1.30).
- **A story shows its subtasks' pull requests,** grouped by subtask, with the subtasks that have none listed (0.1.30).
- **A deployment already waiting for its merge** gets a message for the team instead of an offer to deploy again (0.1.30).
- **The environment is always the operator's choice:** the agent remembers the ones they chose and suggests the last one, but asks every time; `plan` only suggests, `prepare` needs the chosen one (0.1.29).
- **Whatever a non-technical person may not see at once gets a few plain words** where it comes up, a half-sentence or a bracket (0.1.28).
- **No task in the session, no guessing:** a request to deploy or for the status asks in plain words which task it is, and tasks and pull requests are named by what they are about, never as bare keys (0.1.27).
- **The task status shows only what needs attention:** passed checks and resolved comments are left out; a ready deployment and a stale backend-packages.json become suggestions.

## The task status in the chat — `vc-buddy` `0.1.24` — 2026-12-16

### Added
- **Where a task stands, in a few chat lines:** whose move it is; each open pull request with a lamp, its status, checks and comments as numbers (open and total) and what it is stacked on; merged ones in one line; the test environments. Replaces the task page of 0.1.23, reverted.
- **Parts named by what they change, with what each needs:** the FE part, the BE part (x-cart), tests; a plain-words line per part (a draft that looks ready, a build not meant to be merged, a review waiting for days); suggestions to act on, with a ready message asking the team for a review (0.1.25).

## Stage 1: the script update and the CI run — `vc-loadtest` `0.4.0` — 2026-12-15

### Added

- **`/loadtest-script <NN-NN>`** — brings the k6 script in step with the live storefront on the sprint branch
  `loadtest/sprint-<NN-NN>`: two browser walks per VU group with a HAR, triage against the script's **files**
  (`model.json` steps × requestMap, `graphql/`, `getVars()` in `requests/` — no request dump), the mechanical fixes
  applied and the rest wired by the agent, a diff check before every push (only `graphql/`, `requests/`, `scenarios/`,
  `reports/<NN-NN>/`; no `check()` / `assertions()` removed or changed), a short CI smoke (≤ 3 attempts, judged on
  k6's exit, exceptions and `LOADTEST_ERROR` classes), and one self-contained **before/after HTML page** from the one
  journal `reports/<NN-NN>/decisions.json`. Nobody is asked; product defects are findings, never script changes.
- **`/loadtest-run [sprint|smoke]`** — dispatch through the pinned `loadtest-dispatch` tool (pins `repo`, `workflow`,
  `base`; the tool checks that `--sha` is the head of `--ref` and that a sprint branch stays in the allowed paths),
  wait (resumable), register: the artifact (`run.json`, `summary.json`, `report.html`) and the job log in
  `test-results/<runId>/`. An official run starts only from the sprint branch at the sha its smoke passed.
- **`/loadtest <NN-NN>`** — the script update, then the run, resumable. The report comes with stage 2.
- `/loadtest-init` also sets up the **browser lane** of the script update: the lane config with `recordHar`, the
  `.mcp.json` entry `vc-secrets run playwright-chrome.loadtest` (vc-init `0.14.0`, now the minimum, declares it bound to
  `loadtest-account-password`), and runs vc-init's install-deps (`graphql`).
- Offline reference cases: `scripts/reference-check.mjs` on `fixtures/reference/`.
- Catalog `0.18.0`: the vc-loadtest description.

## vc-loadtest's browser lane, bound to the pool's own password — `vc-init` `0.14.0` — 2026-12-15

### Added

- **`write-secrets-decl --loadtest …` also declares the vc-secrets server `playwright-chrome.loadtest`**: the
  template's chrome lane, run in-process with `--vc-env loadtest` and one password, the existing
  `loadtest-account-password` as `LOADTEST_ACCOUNT_PASSWORD`. vc-loadtest's script update walks the storefront on it
  (the agent types the NAME, the lane types the value). No new secret and no per-env copy of the pool password
  (vc-loadtest D-032, D-060). Built with the project's own `config/mcp-playwright-chrome.config.json` when it has one
  (vc-loadtest writes it with `recordHar`); kept on a re-run without `--loadtest`, dropped with `--loadtest none` or
  with the stand task. A project that keeps passwords for an env named `loadtest` keeps that env's lane under the same
  name; vc-loadtest's is then not declared, and the writer says so. The bridge itself is unchanged: a `--vc-env` lane
  already holds any `*PASSWORD` it is given.

## `/loadtest-init` sets up everything the later commands need — `vc-loadtest` `0.3.0` — 2026-12-15

### Changed

- **One `/loadtest-init`, re-run after every operator step, now covers what the later vc-loadtest commands need**:
  `vc-secrets trust` and the repository token → the harness is **cloned** into the folder (its default branch,
  through the vc-init bridge; vc-init's ignore lines go to `.git/info/exclude`) → the workflow that runs the load, the
  default branch (a run starts from it or from a sprint branch), the stand name (`model.json` `environment.name`) and
  the stand host are read from the clone (the workflow is asked only when the clone does not tell) → vc-init declares vc-loadtest's tasks with them as pins (`--loadtest`,
  vc-init `0.13.0`, now the minimum) → `trust` again → the stand's `loadtest-admin-password` and
  `loadtest-account-password` → a readiness check (model.json thresholds; the token's push right, the run workflow
  active) — reported, never written. No ES export workflow and no ruleset (vc-loadtest D-046). An empty repository or one
  without a harness stops after the clone (generating a harness is not built yet); Azure Repos too (Azure Pipelines
  is not built yet).
- **Every secret goes one way**: stored ⇒ one question, use it or overwrite it; missing ⇒ the `set` command. The
  command now writes each terminal step as a code block **and** inside the question that waits for it (followup
  F-36: the operator was asked to run `trust` without being shown it).
- New statuses: `needs-trust`, `needs-secrets`, `needs-workflow`, `no-harness`, `ready`, `incomplete`; `secrets`
  and `setCommands` replace `token` and `replaceSteps`.
- **A clone stopped half-way is finished by the next run** (a failed fetch no longer leaves the folder reported as
  "no harness"); `--run-workflow` naming a file the clone does not have is refused with the files it does have.
- Catalog `0.17.0`: the vc-loadtest description.

## vc-init declares vc-loadtest's tasks and the stand's passwords — `vc-init` `0.13.0` — 2026-12-15

### Added

- **`write-secrets-decl --loadtest '{"repo":…,"workflow":…,"base":…,"host":…}'`** declares
  vc-loadtest's three tasks — `vc-init-loadtest-dispatch` (the stored `github-pat` again), `vc-init-loadtest` (the
  stand's `loadtest-admin-password` and `loadtest-account-password`, new `local` secrets) and
  `vc-init-loadtest-publish` (the stored `jira-token` again, only while Jira is a PAT axis) — with their **pins**:
  the harness repository, the workflow that runs the load, the harness's default branch (`base`, read from the
  clone), the stand host. `--loadtest none` removes them, absent
  keeps them; `--loadtest-golden on|off` binds the golden ZIP's password to the stand task once the ZIP exists.
  A run starts only from that default branch or a sprint branch `loadtest/sprint-<NN-NN>` (checked on the inner
  side against the pin), so a client whose default branch is not `main` works too.
- **The `$VC_RUN` bridge runs vc-loadtest's tools** `loadtest-dispatch` (`run` only: no ES export, no request
  dumps — vc-loadtest D-046), `loadtest-stand`, `loadtest-publish` —
  only through their tasks (no session route), each verb and flag shape-checked, no repository, workflow, host or
  URL on the command line, files only under `test-results/` or `.vc-loadtest/`; the pins reach the script as
  `VC_LOADTEST_PINS`; a run-folder argument is resolved from the project root through symlinks before the tool
  starts (which then runs in that root) and must stay under its `test-results/` or `.vc-loadtest/` — a link to a
  missing target and a file with a second hard link are refused, and a directory value (`--state-dir`) is walked for
  the same. Ported from the vc-loadtest MVP branch; `/loadtest-init` uses it
  from vc-loadtest 0.3.0.

### Fixed

- **A `.gitignore` entry that `/loadtest-init` moved into `.git/info/exclude` counts as present** (`lib/gitignore.mjs`):
  only the lines below the `# vc-loadtest (local, untracked)` marker (`LOADTEST_EXCLUDE_MARKER`) count, so a harness
  clone is no longer dirtied on every re-run (an entry still missing there is appended below the marker too, and
  the log line names `.git/info/exclude`, not `.gitignore`), while
  an operator's own exclude line never stands in for the shared `.gitignore` (found for a worktree or a submodule
  too, whose `.git` is a file).
- **A vc-loadtest task in an older shape is dropped on the next declaration write**, with a line saying to run
  `/loadtest-init` again; a branch name the bridge accepts is never `HEAD`, a `refs/` path or a `.`/`.lock`
  component nor ends in `.`; on a host-governed project vc-loadtest's tools are refused by name.

## `/loadtest-init` offers to keep a token the project already holds — `vc-loadtest` `0.2.0` — 2026-12-15

### Changed

- **A re-run of `/loadtest-init` in a project that already holds `github-pat` / `ado-pat` asks one question —
  use it or overwrite it — instead of always printing `vc-secrets set`.** Init asks `vc-secrets has` (new in
  vc-secrets `0.4.0`, now the minimum, checked before anything is written), which answers from the store without
  reading the value, and only in a folder trusted for the project. A folder not trusted yet gets `vc-secrets trust`
  first (`status: "needs-trust"`), and the command runs init again after it; the question comes then. The report
  gains `token.stored`, `token.reason` / `token.why` and `replaceSteps`.
- **`vc-secrets trust` now comes before `vc-secrets set`**: `set` refuses a project secret in a folder not trusted
  yet, and init used to print it first.

## `vc-secrets has`: is a secret stored, without reading it — `vc-secrets` `0.4.0` — 2026-12-15

### Added

- **`vc-secrets has <name>`** answers whether a value is stored for a declared secret, under the key `run` and
  `task` would read, and never reads it: a file check on gpg (no decrypt), `security find-generic-password`
  without `-w` on macOS, `CredRead` with nothing written out on Windows. One JSON line
  (`{name, scope, present}`) and exit `0` stored, `1` not stored, `2` not decided — a `keyvault` secret, a store
  that could not be asked, or a repository's `local` secret in a checkout not trusted for its namespace
  (`"present":"unknown"` with a closed `reason` — `untrusted`, `trust-unreadable`, `keyvault`, `store`; for the
  first three the keystore is not asked at all). Refusals exit `2` too, so `1` only ever means "not stored".
  A setup command can now ask "use the stored token or replace it?" instead of always printing `set`.

## Buyer account step — `vc-buddy` `0.1.20` — 2026-12-15

### Changed
- **A back-office buyer is Approved:** the contact Approved; the account Approved, Validated, Is administrator only when needed (0.1.21, 0.1.22).
- **A back-office buyer needs an account in the store:** the contact's Accounts widget → Add → the store → login, email, password; a contact alone cannot sign in.

## New-environment setup as a full recipe — `vc-buddy` `0.1.19` — 2026-12-15

### Changed
- **`new-environment.md` is the whole setup as it was done,** with the address and the values for each step: the configuration lines, the MCP server, currencies, self-approval, the store's settings and methods, the main warehouse, the search index, price lists and their assignments, copying prices from another environment, and a buyer account.

## Indexing blocked by a shared lock — `vc-buddy` `0.1.18` — 2026-12-15

### Changed
- **Any environment, not only a new one:** a storefront without products whose indexing reports "already in progress" is the shared Redis lock; the fix is `DistributedLock__KeyPrefix` in the environment's configuration by pull request, not a restart.

## New-environment setup in its own file — `vc-buddy` `0.1.17` — 2026-12-15

### Changed
- **The one-time setup of an empty environment moved to `new-environment.md`,** read only when the operator chooses to set one up, and each step says who does it: the agent through the admin MCP tools, a person in the back office, or a pull request into the environment's configuration.

## Indexing, prices and buyers on a new environment — `vc-buddy` `0.1.16` — 2026-12-15

### Changed
- **The empty-environment setup covers products, prices and buyers:** a `DistributedLock__KeyPrefix` so indexing does not collide with another environment on the shared Redis, the search index and price screens by address, prices copied from another environment with `save_products`, buyers through the storefront's sign-up, and why `admin` on the storefront lands on 403.

## First-time environment setup — `vc-buddy` `0.1.15` — 2026-12-15

### Changed
- **The empty-environment setup lists what a person does and where:** currencies on the Commerce core module's card (with the values), self-approval through `MCP.Approval.AllowSelfApproval`, the store, its main warehouse and the readiness report through the admin tools, then the search index, price lists and user accounts left to a person; a `themeSnapshot` 400 is harmless.

## Empty environments, as run — `vc-buddy` `0.1.14` — 2026-12-15

### Changed
- **Setting up an empty environment follows a real run:** restart Claude after adding the admin MCP server, before signing in; a dry run first, with an existing catalog and another environment's store as the template; currencies and the search index are back-office steps the operator is sent to; `invalid_target` is fixed by a PR into the environment's branch, never a direct commit.

## Empty environments — `vc-buddy` `0.1.13` — 2026-12-15

### Added
- **`vc-buddy` checks that the chosen backend has a store** (`bin/store-check.mjs`, the storefront's own boot query) and, on the operator's yes, sets up an empty environment through the platform's admin MCP server: adds the server for that environment, the operator signs in, the store is created with the id and address from the environment's vc-deploy-dev branch.

## Deploy: storefront and platform kept compatible — `vc-buddy` `0.1.12` — 2026-12-15

### Changed
- **The deployment checks the storefront build against its own `backend-packages.json`** (a PR's merged with dev, a release's at its tag), platform version included, and `--align` brings the environment's modules and platform up to that list in the same PR. The page link always goes in the message; putting the environment back is offered as optional.

## Deploying to a test environment — `vc-buddy` `0.1.11` — 2026-12-15

### Added
- **`vc-buddy` puts a task's PR builds on a test environment** (`skills/task/deploy.md`, `bin/deploy.mjs`): any vc-deploy-dev environment branch, the storefront and modules in one `<KEY>-<env>-deployment` PR, opened after the operator's yes and merged by the operator on GitHub or by the team; it stops on a module version drop or a storefront that needs newer modules, checks the deploy runs and the storefront's served version, and offers to put the environment back at the end. The guard lets the deploy clone push only deployment branches.

## review-pr-virto set up by the plugin — `vc-buddy` `0.1.10` — 2026-12-15

### Changed
- **`vc-buddy` sets up `review-pr-virto` itself** for backend tasks (`skills/setup/review-skill.mjs`): a sparse clone of just that folder of ai-tools in the plugin's data folder, pulled at every module task and linked into `~/.claude/skills`; no manual step on claude.ai.

## Fewer repeated steps — `vc-buddy` `0.1.9` — 2026-12-15

### Changed
- **`vc-buddy` install steps** name turning on the shared `review-pr-virto` skill.
- **`vc-buddy` drops repeats found in a flow audit:** the doctor runs once per entry, what is still open and the next part reach the operator once (in the PR summary), the In Review question stops once the ticket is there, Finishing alone asks to switch settings back, a blocker is one question, one time estimate per unattended stretch, no checks after a clean merge, a feature's description is its playback, later parts carry the `KB:` line, and the domain map is read only when behaviour changes.

## Clearer talk with the operator — `vc-buddy` `0.1.8` — 2026-12-15

### Changed
- **`vc-buddy` tells the operator more of what they need, in the same flow:** what stays as it is in the playback, a picture with a visual question, the cost of every non-recommended option, a time estimate before long steps, what to try by hand at the show, where things stand on resume, action buttons after a blocker, and a short summary when the PR opens.

## Every text translated — `vc-buddy` `0.1.7` — 2026-12-15

### Changed
- **`vc-buddy` translates every new or changed storefront text into every locale** in the same change, and its review flags English text left in a non-English locale; the operator's language now explicitly covers question buttons, the task list and progress lines.

## Examples of the explanation bar — `vc-buddy` `0.1.6` — 2026-12-15

### Changed
- **`vc-buddy` `asking.md` shows what is worth explaining to the operator** (a shared component, a server-side gap, theme tokens, compatibility, an unrelated red check) and which terms are too basic to explain.

## Everyday terms as is — `vc-buddy` `0.1.5` — 2026-12-15

### Changed
- **`vc-buddy` no longer explains everyday terms** (pull request, branch, build); it explains briefly the concepts and details that matter for the operator's decision.

## Bounded map reads, basic terms for the operator — `vc-buddy` `0.1.4` — 2026-12-15

### Changed
- **`vc-buddy` map reads are capped by size, not lines** (a map table puts a paragraph on one line); `find <name> "<words>"` prints only the matching paragraphs and rows, `domains` lists each map with what it answers (from the knowledge roster, no API rate limit), and `ask` takes GraphQL type fields as coordinates.
- **`vc-buddy` talks to the operator with basic technical terms** (pull request, branch, build, component, preset), each explained in a few plain words the first time, instead of avoiding them; still no code, diffs or command output.

## Domain maps in the operator flow — `vc-buddy` `0.1.3` — 2026-12-15

### Added
- **`vc-buddy` reads the domain maps:** `bin/kb.mjs domains` / `domain <name> ["<heading>"]` read `.claude/knowledge/domain/` and `architecture/` from `ai-tools` a section at a time; the task flow reads the feature's map before the playback.

## Observed behaviour in the operator flow — `vc-buddy` `0.1.2` — 2026-12-15

### Added
- **`vc-buddy` reads `vc-knowledge`:** the task flow looks up how the pages and calls a task touches were seen to behave (`bin/kb.mjs`, read only, no token) before the playback and the plan, and hands what it relied on to the visual check and the reviewers; a PostToolUse hook reminds it while code changes and the task notes have no `KB:` line.

## `vc-buddy` in the marketplace, as a preview — catalog `0.16.0`, `vc-buddy` `0.1.1` — 2026-12-14

### Added
- **`vc-buddy` (preview):** `/vc-buddy:task` carries a vc-frontend or backend module (`vc-module-*`) task from a Jira link or plain words to a pull request, `/vc-buddy:setup` readies the operator's machine; independent of the other plugins, ships `defaultEnabled: false`.
- **A guard hook** denies pushes to protected branches, merges, CI workflow edits, env-file reads and secrets in text, and auto-allows the flow's own commands; it and the state store carry committed suites that run on all three OS legs.

### Changed
- **Committed-test exceptions** (`CLAUDE.md` §Essential Rules, `.claude/knowledge/execution/when-to-write-a-test.md`) now name `plugins/vc-buddy/` — the guard and the state store — as a permission boundary, beside `review-pr-allow`.
- **Catalog `0.16.0`:** the marketplace lists `vc-buddy`.


## Screenshots keep their own width in a tracker comment — `vc-fix` `0.21.1` — 2026-12-09

### Fixed

- **`qa-report` embeds each screenshot at its own width, capped at 700** (`skills/qa-report/lib/image-size.mjs`,
  both comment templates). Before, every image went out as `!name.png|width=700!`, which Jira also applies
  upward: a 289 px element shot was stretched to 700 px, blurry, and a long one became a strip thousands of
  pixels high (VCST-6986). The width is read from the file's own header (PNG, GIF, JPEG); an unreadable file
  keeps 700. The renderer now also warns, without refusing, about a shot more than three times taller than
  wide — crop it to the problem place. The docs that named the embed form (`tracker-ops.md` §5c,
  `reports-policy.md` §5.0, the `qa-bug` / `qa-verify-fix` banners) now say `|width=N!`.

## A user-facing change gets a persona walkthrough, rendering file or not — `vc-test` `0.22.0` — 2026-12-08

### Added

- **Floor F15** (`skills/qa-test-strategy/lib/floors.mjs`): a counted PR names a GraphQL operation — the storefront's
  API — so what a user can do may have moved even with no rendering file in the diff. It asks for the visual lane and
  a risk with technique `VISUAL:USER` whose Source carries `floor:F15`. Positive signals only, like F14. Before, the
  visual lane (and with it the `vs. USER` axis and its personas) was required only by F3 (a rendering file) or F8
  (ui-kit): a backend-only rule change — which payment methods a buyer is offered — got a strategy with
  `Visual lane: SKIP — no rendering file in the diff` in 3 of 3 eval runs, and the gate passed it.
- **Instrument `USER`** (`VISUAL:USER`, `qa-design/visual-axis.md` §2a, now five instruments): a user can do the
  task, done as its persona from their own entry point with its account. The gate (clause 4) requires its lane
  cell to name `vc-test:ui-ux-expert`, the only agent that loads the personas — in 6 of 6 eval runs the strategy
  had given that risk to `qa-frontend-expert`.
- **Eval case `strategy-backend-user-flow`** (`skills/qa-test-strategy/evals/`): before the change 0/3, after 3/3;
  the other three cases stay 3/3 (`npm run evals -- plugins/vc-test/skills/qa-test-strategy --runs 3`).

### Changed

- The strategy's Artifacts rule: `Visual lane` runs on F3, F8 **or F15** (`SKILL.md` step 9, `template.md`,
  `floors.md`).

---

## A kb write is never asked, and one that does not land is shown to the operator — `vc-test` `0.21.1` — 2026-12-07

### Changed

- **A `kb_capture` / `kb_confirm` / `kb_dispute` is done, never put to the user as a question.** In a `/qa-test`
  close-out the agent asked "write to the kb?" because Stage 5 step 12 said neither ask nor don't. The rule is in
  `CLAUDE.md` (Product context) and `kb-capture-contract.md` §A write is never asked; every component's write step
  — the QA, BA and test-data agents, the commands and skills that bank observations, `authoring-standard.md` §5
  and the `agent-dispatch.md` brief, and in
  `vc-test` the `ui-ux-expert` agent and `qa-goal/research-loop.md` — now cites it instead of staying silent.

### Added

- **`kb-capture-contract.md` §Not written.** A write that does not land (refused after its retry, `disabled`, no
  `kb` server, or queued but not publishable) is reported as a `⚠ kb NOT WRITTEN` / `⚠ kb NOT PUBLISHED` line in the
  closing message and the run's report; a subagent's line is copied unchanged by whoever dispatched it.
- **The tools say why a queued write cannot be published.** `publishBlock()` (`scripts/kb/core/via-secrets.mjs`)
  names the reason: no token on the machine, a token that cannot write, a rate hold, a push that failed in the
  last 6 h. The MCP reply and the CLI append `⚠ NOT PUBLISHED YET — <why>` to a queued write (before, only a
  refused token was named; no token at all said "queued" and nothing else).
- **The `Stop` hook shows it to the operator.** `kb-flush.mjs` prints the same reason as a `⚠` system message,
  once per session per reason, while writes wait on the machine (log lines alone do not trigger it; reading
  still needs no token). The refused-token notice it already printed is now marked `⚠` too.

## Removed the in-repo copy of `/project-init`; the vc-init plugin's is the only one — 2026-12-03

**Removed:** `.claude/skills/project-init/` (`SKILL.md` + 11 scripts). It was the onboarding skill
from before the vc-init plugin (VCST-6402): it wrote tokens in plaintext to `.env.local` and
`.mcp.json`, and in this repo a typed `/project-init` could resolve to it instead of
`vc-init:project-init`. Onboarding is now only `/project-init` from vc-init, which stores every
token in vc-secrets.

### Changed

- **`.claude/skills/vc-self-check/deliver.mjs` imports its GitHub probes from `.claude/scripts/lib/probe-lib.mjs`**,
  a byte copy of `plugins/vc-fix/scripts/lib/probe-lib.mjs`; before, it found the older probes beside the
  removed skill. Nothing runs that copy any more — the in-repo `/vc-self-check` goes through `$VC_RUN`
  (below) and the unit tests import the plugin's — but it stays loadable. **The two `probe-lib.mjs`
  copies must change together** — nothing checks it since `mirror:check` went.
- **`vc-self-check/deliver.mjs` (both copies, still byte-identical):** the first-match import chain for
  probe-lib is a plain static import — the same relative path now resolves in both homes. No change to
  what the plugin loads.
- `scripts/unit/discover-repos.test.mjs` tests the vc-init copy of the helpers (it tested the removed
  one; vc-init's were reached only by the two-copy parity case, which is gone).
- **The in-repo `/vc-self-check` runs `deliver` as `node "$VC_RUN" deliver`**, like the plugin's. Run
  directly, it never saw a GitHub token stored in vc-secrets, so its "store a token in vc-secrets"
  advice could not work. `$VC_RUN` runs vc-fix's installed `deliver.mjs` with the plugin's own
  probe-lib — the same code as the in-repo copies only while the installed vc-fix matches this checkout.
- `docs/teams-monitor-qa-fix-routine.md` runs the token probe as `node "$VC_RUN" onboard derive-context`;
  it pointed at a vc-fix path that has not existed since VCST-6402.

### Removed

- `scripts/unit/gen-mcp-vcqa.test.mjs` — it tested the removed `gen-mcp.mjs`; vc-init's
  `ensureNodeOptions` is covered by `gen-mcp-evidence.test.mjs`. The removed skill's
  `scaffold-secrets.mjs` is dropped from `deliver-route.test.mjs`, and its entry from the prompt-size baseline.
  Its "no `@latest` in the template" check goes with it: `playwright-lane-configs.test.mjs` still
  requires one exact `@playwright/mcp` version there, but the template's other servers are no longer checked.

**Kept:** `templates/.mcp.json.example`. No script reads it any more, but `README.md` and
`docs/test-accounts-migration.md` point people at it and `playwright-lane-configs.test.mjs` checks its lanes.

## vc-secrets lanes sign in, say why they did not start, and hold every env — `vc-init` `0.11.0` — 2026-12-02

### Added

- **vc-init: one lane for every env.** With more than one env, `write-secrets-decl` declares `playwright-<lane>.all-envs`, holding each env's vc-secrets passwords as `NAME_<ENV>` (`--vc-all-envs`), so a session that switches env (`env:use`, a command's env argument) signs in on the new stand without editing `.env.test-env` or restarting. The per-env servers stay as its fallback; a production env's (`ENV_RISK=production`) passwords are never held. **Migration:** `/project-init --check`, then `vc-secrets trust` in a terminal; until then the lanes run as before.
- **vc-init: a lane says why it did not start.** `bridge/lane-launch.mjs`: the outer side tries the every-env server, then the current env's, replaying the client's first messages; when none answers, the lane serves one MCP tool, `lane_unavailable`, whose text is the reason (a secret not set, a locked gpg agent, a declaration not trusted, an env not declared) — before, every lane closed with CONNECTION_CLOSED and the reason was only in a log.
- **qa-local-env `gen-manifest.mjs --at <date>` / `--ref <commit>`:** the baseline manifest as the deploy branch had it on that date or at that commit (forwarded by `resolve-task.mjs`) — an old bug's env without assembling it by hand.
- **vc-init: the runner's setup is named.** `/project-init`'s closing table names it when the profile's `test.scriptRoots` is empty (`/vc-test:init`, or without vc-test one `profile-set.mjs --merge 'test=…'`), and the runner's refusals give the same command.

### Fixed

- **vc-init: a lane started through vc-secrets leaves a manifest** (`.vc-fix/lanes/<lane>-<pid>.json`: names + salted fingerprints, no value; the format of ai-tools' `scripts/lanes/playwright-lane.mjs`). Before, ai-tools' `enforce-secret-token` hook found none for a `node $VC_RUN playwright <lane>` lane and blocked every password name, so a project onboarded with vc-secrets could not sign in without removing the hook.
- **vc-init: one name scheme on every lane.** A `--vc-env <env>` lane holds each password as `NAME_<ENV>` as well as the bare `NAME` — the form `vc-browser.md` tells the agent to type.
- **ai-tools hook:** a bridge lane without a manifest (vc-init < 0.11.0) is let through with a warning instead of blocked; `{{NAME}}` placeholders are blocked on every lane; names a lane took from vc-secrets are not reported stale when the test-account store disagrees.
- **vc-init `scaffold-env`:** a project key in `.env.defaults` is never written into an env file, and a key copied into a new `.env.<env>` from the team's git-tracked env files is announced by name.
- **ai-tools `qa-local-env` on Linux:** the work dir defaults to the OS temp dir instead of a folder in the repo (an existing `.local-env-tmp` stack is still found); `stop` without its WorkDir warns and stops the compose containers instead of a ✅ that did nothing; PR modules pinned by `BlobName` alone are verified (`{Id}_{Version}.zip`); Linux prerequisites documented.

## `mf-upgrade-plugin` — `vc-frontend` `0.4.0` — 2026-12-01

### Added

- **`/vc-frontend:mf-upgrade-plugin <*.Web path> [<facade version>]`** moves a backend module's storefront plugin onto a newer storefront and moves only what has to move: the `@module-federation/vite` of a vc-frontend checkout when the plugin's is a minor or major version behind it (`check:plugin-module` fails that; a patch behind is shown as available — passkeys and product-comparison on 1.23.3 already build without the `remoteEntry.js` import), and the `@vc-frontend/core` facade only when it must. The facade pin is the plugin's floor (`requiredHostVersion` equals it, older storefronts skip the plugin), so the pin moves only off an older line (0.x: an older minor), or to a version the user names (`--facade latest | <version>`); a newer patch on the same line is shown as available. (The first sales-rep run moved 0.2.11 → 0.2.15 for nothing and so raised its floor to theme 2.63.0; the plugin is pinned back in vc-module-sales-rep#55.) Dependencies move through `corepack yarn up` (the facade tarball, the bundler, a shared library on a new major), never by editing `package.json`; only `requiredHostVersion` and the generated MSBuild file are edited by hand. It follows vc-frontend's guide "Upgrade a plugin to a new host or facade", stops for the user after the preflight (versions current → target, the facade changes the plugin imports, the planned diffs), edits only `StorefrontApp/` (plus `module.manifest` floors the check asks for, on the user's yes), builds, and is done when `yarn check:plugin-module` passes and none of the chunks `mf-manifest.json` lists fetches `remoteEntry.js` itself. Plugins built with an older bundler have chunks that import `remoteEntry.js` without the version the storefront adds to its URL, so a copy a browser or CDN cached before the module's deploy breaks the plugin (seen on vcst-qa with the sales-rep plugin). Then it asks once: a draft PR *(recommended)*, a ready PR, or none, and commits only the plugin's files on a PR answer.
- **Batch mode, like `yarn upgrade-interactive`** (`batch.md`, `plan.mjs`): with `--all`, a list, or no module named, `plan.mjs` finds every VirtoCommerce repo whose default branch pins the facade (GitHub code search; `--repo owner/name@branch` and `--web <path>` add more), picks the targets by the same rule and prints one table, current → target, per module. The user picks; the picked modules are analysed side by side (subagents, two at a time), confirmed with one question, upgraded each in its own clone, and the same PR question is asked once for all of them. `--outdated` prints only the table, like `yarn outdated`.

### Verified

- Headless run (`claude -p --plugin-dir`) on `vc-module-sales-rep` `dev`, facade 0.2.11 → 0.2.15 and `@module-federation/vite` 1.18.2 → 1.23.6: one pause answered, type-check, lint, 1114 tests and the build passed, `check:plugin-module` exit 0, about $2.50. The run found two defects that are fixed here: the preflight stopped on a fresh clone with no `yarn install`, and the `remoteEntry.js` grep also matched the standalone page's bootstrap chunk. The manifest-scoped check lists none of the new build's 68 chunks and 24 chunks of the 1.18.2 build. `yarn up` on a clean sales-rep `dev` copy wrote the same `package.json` versions and a `yarn.lock` identical to the hand-edit-plus-install one.
- `plan.mjs --discover` on 2026-12-01: passkeys (facade 0.2.5 → 0.2.15, bundler 1.23.3 → 1.23.6), product-comparison (bundler 1.23.3 → 1.23.6) and sales-rep (0.2.11 → 0.2.15, 1.18.2 → 1.23.6) behind; `--repo …/vc-module-product-subscription` reports no plugin on `dev`; `--web` on the upgraded sales-rep clone reports it current; exit 2 with a message on a missing checkout or no modules named. Headless `--all` run up to the pick: it read `batch.md`, printed the table, left the user's dirty or default-branch clones alone, and asked the three questions; about $0.70. The pick → analyse → upgrade legs of the batch were not run.
- Bundler rule on fixtures: 1.18.2 against 1.23.6 moves, 1.23.3 and `^1.23.0` stay (1.23.6 shown as available), 1.24.0 is "ahead". On the live org passkeys and product-comparison now read "current". When code search counts more matches than it returns (its index lags a recent push), the table says so under it.
- Reviewed by Codex and in this repo: the commit now includes a replaced `storefront-plugin.targets`; `plan.mjs` never offers a module whose facade or bundler is newer than the target (the upgrade would lower it), rejects a pre-release or invalid pin and a missing `vite.config.ts`, reads every page of the releases (published, non-pre-release only) and of the code search, handles a pre-release checkout version, keeps a GitHub error's cause instead of calling it a missing file, and lists one row per module; a batch worker returns `needs-decision` for a changed test or manifest floor and is resumed after the answer. Checked on fixtures for each case and on the live org.
- Headless `--outdated` run: the table and nothing else, about $0.30. The PR question on the upgraded sales-rep clone: draft (recommended), ready or none, the three files to commit and the message shown, nothing committed before the answer.

## The real-user hook stops blocking and only warns — `vc-fix` `0.20.0`, `vc-test` `0.19.3` — 2026-11-30

### Removed

- **`enforce-real-user`**, the blocking hook (`.claude/hooks/` and `plugins/vc-fix/hooks/`, and its registration in `.claude/settings.json` and `hooks.json`). It refused a scroll, a throttled network or CPU, a failed or slow request and any mouse choreography, all of which cases legitimately need; every case it refused ended `BLOCKED / TEST_DEFECT` (85 ledger rows, sprint-26-22 to stable-16, each resolved as "give the case a `.spec` twin"), and the open backlog items B-05 and B-27 were its cost. Keeping it meant a regex allow-list that every new read-only probe had to be added to, in two copies that drifted. The sentinels it read (`@allow-eval`, `@simulate`) are read by nothing now.

### Added

- **`warn-forged-input`** (`.claude/hooks/` and `plugins/vc-fix/hooks/`, registered on `browser_evaluate` / `browser_run_code_unsafe` / `evaluate_script`). It keeps the one thing the old hook protected — a real user cannot click a disabled control, so a result obtained by forging the click proves nothing about the UI (the VCST-5100 lesson) — and drops the rest. It **warns and never blocks**: the call proceeds, and the warning rides `hookSpecificOutput.additionalContext` (a system reminder next to the tool result; `systemMessage` is user-only and stderr at exit 0 reaches nobody) plus a one-line `systemMessage` for the operator. It flags only input a user's hands cannot produce: a scripted `.click()` / `.submit()`, `dispatchEvent` or a synthetic event, removing `disabled` / `readonly`, setting `.value` / `.checked` (also through the native setter), an in-page `fetch` / `XMLHttpRequest` / `sendBeacon`, and `force: true`. Reads, measurement, scrolling, request interception, throttling, Playwright's own locator clicks and fills, and a `dispatchEvent(new Event('resize'))` relayout nudge are never flagged; in `run_code` only the arguments of `evaluate`-family calls are searched for page-JS patterns. `/* @exploratory: <probe> — <reason> */` silences it for a deliberate tamper. **One warning per call:** the hook is registered in both the project and the plugin, so the first run claims the call with an atomic marker file named after its `tool_use_id` and the second stays silent. **What it does not see:** a function handed to `evaluate` by variable, and cookie or storage writes (a seed or a simulated expired session is a legitimate use of one). Fails open.

### Changed

- **The rule stays.** `browser-rules.md` §Browser Interaction (and the inline copy in the plugin's `shared-instructions.md`), the agent banners and the skills that cited the old hook now say: a test drives the page the way a customer does, so never forge input or force a control; scripting the page is for reading, measuring, scrolling and simulating the environment, and a simulation is named in the row's evidence. Verified simulation recipes (`page.route`, a CDP throttle, offline, session expiry, zoom, wheel) are in `browser-rules.md` §Simulation recipes. `enforce-secret-token` (passwords) and the tracker hooks are unchanged.
- The case template and `test-runner-tags.md` name `browser_fill_form` / `browser_type` (there is no `browser_fill`), no longer list a `browser_evaluate` fetch for `[HTTP]`, and carry one line on declaring a simulation. `qa-frontend-expert` no longer says LCP/TTI are "not on the hook's allow-list" (there is no measurement snippet for them in the repo).
- `scripts/lib/axe-runner.ts`: `axeRunSnippet(src, tags, context)` takes an optional CSS selector, so a dialog or drawer can be scanned alone. Without it the whole document is scanned, as before; a selector that matches nothing returns `axeAvailable:false`, never a clean result. (`B2C-LIST-057` and `SR-CO-016` need it: filtering the result afterwards loses nodes, it keeps 5 per rule.)
- Backlog B-05 and B-27 are marked resolved.
- **`vc-test` `0.19.3`:** wording only — the `ui-ux-expert` banner and the `qa-design` (`layout-defects`, `a11y-audit`), `ui-kit-class` and `wcag-accessibility-checklist` texts no longer say a hook passes or refuses a snippet.

### Cases

Regression suite rows that the old hook blocked, deferred or described as "hook-blocked" now run. 71 cases in 19 suites (123 cells; 62 text-only; no assertion changed except one, below). Edited as raw text, so the diff is those cells and nothing else; `suites:lint`, `td:validate`, `suites:executability:check`, `models:check`, `scope:validate`, `release:check`, `bl:lint`, `ecl:lint`, `context:check` and `npm test` pass.

- **`Manual` or `Reviewed` → `Draft` (9):** `IMP-023/026/027` (`page.route` on the impersonate grant), `IMP-046` (the token replay is a curl call, not an in-page fetch), `CHK-061` (session expiry by clearing the auth cookies), `CAT-023` (Forward through `page.goForward()`), `SR-CP-047` and `SR-CP-078` (the forced layout failure and the 3 s coupons delay through `page.route`, operations and hosts as the rows already observed), `B2C-LIST-057` (the axe-core audit that a hook refusal had turned into a Lighthouse step the project's lanes cannot run; the assertion names the same axe rule ids). `Draft` because none has been re-run on the new tooling.
- **Rewritten:** `SRCH-029` clicked by script (`bc.click(); setTimeout(history.back…)`); it now uses Playwright's own click and `goBack` / `goForward`. `CMP-056` and `CMP-008` say how the request block and the `localStorage` seed are done.
- **A mechanism where there was only a technique (about 40 rows):** "force-fail the X request (devtools network interception)", `[THROTTLE] slow3g`, zoom 200 % / 400 %, mouse-wheel scroll, an axe scan now point at `browser-rules.md` §Simulation recipes. DevTools was never reachable on a Playwright lane, so those rows named a route the executor could not take.
- **Stale statements removed (about 30 rows):** claims that the hook "allowlists", "refuses" or "blocks" something (`CAT-040/041/049`, `CMP-008/033-053`, `CPN-066`, the CDP-session sentence in ten `CMP-*` rows that were re-based on 2026-11-20 and no longer need one).
- **Left as they were:** rows whose manual reason was never the hook (`FWL-050/054`, `SRCH-NEW-028`, `CFG-PDP-043-COND` are hand-run DevTools performance checks; `GA-059` tampers with the DOM on purpose and stays `Manual`), and `SRCH-026`, whose scripted router navigation is not input forgery. The ledger rows of the 11-12 Nov waves are history and are not edited: many predate the 20 Nov re-base of the cases they name.

### Notes

- **A client still on `vc-fix` < 0.20.0 keeps the old blocking hook until it updates.** The self-diagnostics collector (`session-telemetry.mjs`, `skill-expectations.md`) still classes that hook's message as `policy_block`; it is left as it is for that reason.
- **What is given up:** the hard stop. A forged input is flagged, not prevented, and the warning is only as good as the agent's reading of it. That the model sees `additionalContext` of a `PreToolUse` hook rests on the Claude Code hooks reference; it was not observed end to end in a live session when this was written.
- `scripts/lib/measure-layout.ts` (generated into the `vc-test` bundle) still names the removed hook in two comments; they are stale but inert.

---

## A Playwright lane ends itself when its session is gone or idle — `vc-init` `0.10.0` — 2026-11-27

### Added

- **vc-init: a lane stops by itself.** On one machine 244 lane processes, 208 of them over a day old and the oldest eight days, held ~26 GB: a Claude session keeps its MCP servers while it exists, the desktop app keeps idle sessions for days, and nothing ever closed the lanes of those. `bridge/lane-watchdog.mjs` now ends a lane — closing its browser, as a closed stdin does — when a process that was above it at start no longer exists, or when nothing has crossed its stdin or stdout for `VC_LANE_IDLE_HOURS` (default 4; `0` turns the idle exit off). A lane serving a request writes to stdout as it works and is never stopped. After an idle exit the client shows the lane as disconnected; reconnect it in `/mcp`. Both launchers use it: the vc-init bridge and ai-tools' `scripts/lanes/playwright-lane.mjs`.
- **`npm run lanes:reap`** (`plugins/vc-init/scripts/lanes-reap.mjs`): lists the MCP stacks — Playwright lane, chrome-devtools-mcp, serena, vc-secrets — whose owner is gone, and lanes older than 24 h (`--older-than`); `--apply` stops each stack whole, browser children first. Dry run by default; never touches a stack younger than `--min-age` minutes (30) or its own process tree. Works on Windows and POSIX. `--quiet` prints nothing when nothing is reapable: the ai-tools repo runs `--quiet` (dry run, never `--apply`) from a `SessionStart` hook in `.claude/settings.json`.

### Verified

- A lane started today uses 0 % CPU idle, with a browser open, and after its HAR folder and `test-results/` are deleted (the fix of #684 holds); stdin traffic on 8 live idle lanes over 120 s: none, so the client does not ping them and an idle limit is meaningful.

---

## The Windows sign-in is stored in a DPAPI file — `vc-secrets` `0.3.0` — 2026-11-23

### Fixed

- **Windows: an access token larger than Credential Manager's 2560-byte blob ceiling is cached again.** The
  access token carries the user's group claims and grows with every group membership; on a machine with enough
  of them the token alone outgrew the ceiling. The write of the access entry is best effort, so sign-in kept
  working while no access token was ever cached, and every launch and every five-minute renewal tick exchanged
  the refresh token, which rotates it each time. `login` and renewal now store the refresh and access entries
  as DPAPI-protected files, which have no size ceiling.
- **macOS: `vc-secrets set` stores a long API token whole.** The password prompt of `security` truncates what is
  typed at 128 characters and `set` still reported success, so a longer token was stored cut and the service
  answered 401 later. `set` now reads the value itself, as it does on every other platform, and writes it through
  `security -i`, which keeps it out of the command line; a value too long for that command line is refused.
- **macOS: two launchers that reach the token lock at the same moment no longer fail, and a live holder is no longer
  taken over by the second.** The lock is a socket file there, and the kernel answered the slower of two simultaneous
  binders with an error the lock code did not know, so a server could fail to start and `login` or `logout` could
  fail. A socket that is bound but not yet listening also refuses connections like one a killed launcher left behind,
  so a launcher could take the winner's live socket for a dead one, replace it, and exchange the refresh token
  alongside it, which signs one session out. The lock now treats that error as "held", and reclaims a socket only
  after it refused twice, a randomised moment apart; a holder that takes longer than that wait to get from bind to
  listen can still be taken over. A socket a killed launcher really left behind is much less likely to be reclaimed by
  two launchers at once, but it can still happen.

### Changed

- **Where a Windows sign-in lives.** One file per entry, `%LOCALAPPDATA%\vc-secrets\secrets\<scope>\<name>.dpapi`,
  encrypted with `CryptProtectData` under the current user and bound to the entry's key. `%LOCALAPPDATA%` rather
  than `HOME`, because Git Bash, an IDE and Explorer can disagree on `HOME` and an entry written under one
  would read as "not signed in" under another; an explicit `XDG_CONFIG_HOME` still wins. Files are written to a
  temporary sibling and renamed over the entry, so a launcher reading without the token lock sees the old
  version or the new one. Secrets stored with `set` stay in Credential Manager, and macOS and Linux are
  unchanged. README §Where an OAuth sign-in is stored on Windows;
  [`docs/decisions/vc-secrets-dpapi-oauth-store.md`](docs/decisions/vc-secrets-dpapi-oauth-store.md) records the
  decision and what was rejected.
- **Existing sign-ins migrate on first read.** When no refresh file exists, the Credential Manager pair under the
  same keys is read, as a pair, and moved into files at the next renewal or sign-in; the Credential Manager
  entries are then deleted. Nobody has to sign in again. `logout`, and a renewal whose new refresh token cannot
  be stored, remove the file and the Credential Manager entry of the same key, so a fallback cannot bring back a
  token that was reported removed. A refresh file DPAPI cannot decrypt (an administrator's password reset, a
  profile copied to another machine) reads as not signed in, with a notice naming the entry; an access file it
  cannot decrypt beside a good refresh file costs one exchange. Sessions started before the upgrade keep running
  the old code: once the first launch of the new version has migrated the sign-in, those sessions can no longer
  renew it, so restart them.
- **`doctor` probes each store a kind of entry uses.** On Windows it prints one line for Credential Manager
  (`set` can store a value up to the ceiling) and one for the DPAPI files (a value well over the ceiling is
  stored and read back), so the `OK` about login and renewal describes the store they use.
- `VC_SECRETS_LOCAL_BACKEND=wcm` keeps `set` secrets in Credential Manager and stores the sign-in in the DPAPI
  files; `dpapi` is not a valid value, so a `set` secret cannot land there.

### Removed

- The oversize marker and the `doctor` `WARN` that read it. Both existed to make the Credential Manager ceiling
  visible while the sign-in still depended on it; with no sign-in written there, nothing produces either. A
  marker file already on disk is left alone and no longer read. The exit-4 message for a `set` value over the
  ceiling stays.

## The `tsc` hook no longer runs after every Edit — `vc-fix` `0.19.2` — 2026-11-23

### Removed

- The `PostToolUse` `Edit` hook `npx tsc --noEmit --pretty 2>&1 | head -20`. A hook matcher names the tool, not
  the file, so it ran synchronously after every Edit in every project the user opens, whatever the file type. In a
  project with no local TypeScript, `npx` fetched the unrelated npm package `tsc` (a placeholder that prints "This
  is not the tsc command you are looking for") and ran it. Where TypeScript is installed, it checked the root
  `tsconfig.json`, which in vc-frontend lists no files, and never `.vue` files. The developer skills already run the
  repository's own declared typecheck as an explicit gate. `HOOK_TSC_ERROR` in `/vc-self-check` stays: older installs still
  produce it.

## vc-secrets runs under Codex and Cursor without Claude Code — `vc-secrets` `0.2.0`, `vc-init` `0.8.4` — 2026-11-20

### Fixed

- **Cursor: the guard no longer refuses every tool call.** Cursor registers the plugin's `preToolUse` hook
  fail-closed and reads an exit 0 with empty stdout as a failed hook. The 0.1.0 guard printed nothing when it
  allowed a call, so with vc-secrets installed from Cursor's marketplace every shell command, file read and edit
  was refused. `hooks/hooks-cursor.json` now passes
  `--cursor`, and with it the guard writes `{"permission":"allow"}` or `{"permission":"deny", …}` with the reason
  on stdout. Exit codes, and the output under Claude Code and Codex, are unchanged.
- **Codex and Cursor no longer depend on Claude Code.** `install` put the shim in `~/.claude/plugins/data/`
  whichever client ran it and printed Claude Code's `settings.json` entry; on a Cursor-only machine the shim then
  answered `plugin vc-secrets@ai-tools is not installed`, since it did not know Cursor's plugin cache. `install`
  now reads its client from its own location, installs into that client's data directory
  (`~/.codex/plugins/data/…`, `~/.cursor/plugins/data/…`) and prints that client's instructions, so an uninstall in
  Claude Code no longer removes the shim a Codex or Cursor entry names. A Cursor plugin in
  `~/.cursor/plugins/local` gets no shim: its path carries no version, and `install` prints the launcher's own path.
  A Codex or Cursor shim looks in its own client's cache first; `emit-config codex` names Codex's own shim and
  warns while that file does not exist yet. For an entry that names `VC_SECRETS` (`claude-code`, `cursor`) the
  verify step goes through the variable when it is set, and otherwise says the variable is missing and names the
  client's own shim — for Cursor's entry from a `~/.cursor/plugins/local` copy, that copy's launcher.
  Claude Code is unchanged: its shim still reads Claude Code's install registry first.
- **Cursor's install directories are ordered by version.** Cursor names one after the marketplace's commit rather
  than the plugin version, so two of them were ordered by chance; the shim now ranks them by the version in their
  manifest, with modification time breaking a tie.
- **vc-init: `/project-init` names the shim directory it reads back.** It ran vc-secrets' installer without
  `--data-dir` and then looked for the shim in Claude Code's data directory. With vc-secrets 0.2.0 choosing the
  directory by client, a vc-secrets found only in Codex's cache put the shim in Codex's, and a successful install
  was reported as failed. `bridge/vc-secrets-path.mjs` now passes Claude Code's directory as `--data-dir`, which
  vc-secrets 0.1.0 accepts too.

### Changed

- The shim's refusal of an install from another marketplace says when that marketplace is `vc-tools`, this one's
  name before its 2026-09-30 rename. The README's Cursor setup documents the marketplace route, which works: Cursor
  reads this repository's `.claude-plugin/marketplace.json`.
- **Upgrading from 0.1.0** (README §Upgrading from 0.1.0): existing Cursor and Codex setups still name the 0.1.0
  shim under `~/.claude/plugins/data/`, which does not search Cursor's cache, and `doctor` does not prompt. Under
  Cursor, re-run `install` and change the `export VC_SECRETS` line; under Codex, re-run `install` and paste
  `emit-config codex` again — the old entries keep working meanwhile.

### Verified

- In an isolated home: `install` from a Cursor cache copy, a Cursor `plugins/local` copy and a Codex cache copy each
  put the shim (or, for `local`, named the launcher) in that client's own place and created no `~/.claude`; `doctor`
  through each reached the launcher, and removing the cache copy made the same shim refuse. `cursor-agent`
  2026.11.19 with 0.2.0 in its marketplace cache ran a shell command and a read and refused a declaration write
  with the guard's reason; while the account's 0.1.0 install was in that cache it refused all three. The
  vc-secrets suite passes.

## The plugins move to the test-account store — `vc-init` `0.8.0`, `vc-fix` `0.19.0`, `vc-test` `0.19.0` — 2026-11-17

### Changed

- **`/project-init` (vc-init) keeps a client's test-account logins and passwords in `test-accounts.local.json` by
  default.** `scaffold-secrets` scaffolds `envs.<env>.accounts` (ADMIN, USER), `scaffold-env` no longer writes logins
  into `.env.<env>`, `write-env` and `--add-user` write logins and passwords to the store. vc-secrets stays an
  optional variant per role (`--admin-passwords` / `--user-passwords vc-secrets`); `env-local` is an alias of
  `store`. Tokens stay in vc-secrets; a person's own tracker login never goes in the store.
- **Client lanes read the store in memory.** `gen-mcp` writes each Playwright lane as
  `npx -p <pin> node ${VC_RUN} --playwright <pin> …` (no `--secrets` file); the bridge hands the lane every env's
  passwords as `NAME_<ENV>` and the lane's env's as the bare `NAME` (both work), plus `MASTER_PASSWORD`; a
  vc-secrets value still wins. `sync-browser-secrets` is a no-op unless `--legacy`.
- **Migration for existing clients:** `/project-init --check` Step M runs `creds-to-store.mjs` first — it moves the
  `.env.local` passwords and `.env.<env>` logins into the store, proves every env resolves each name as before,
  backs up, cleans the files (restoring them if the second proof fails) and deletes `.env.playwright.local`.
- **vc-fix / vc-test loaders** carry the store layer (their own copies of `test-accounts.mjs`), with the old
  `.env.playwright.<env>` / `.env.playwright.master` read as a fallback below it, so an unmigrated client keeps
  working. Secret scrubbers (vc-test ticket-context, the knowledge store, vc-init runner/HAR redaction) and the
  self-check deny list (lock-step with `.claude/`) read the store's values.

## Test-account credentials in one file — `test-accounts.local.json` — `vc-init` `0.7.1` — 2026-11-17

### Changed

- **Every test account's login and password, for every env, now lives in ONE gitignored file,
  `test-accounts.local.json`** (`scripts/lib/test-accounts.mjs`; shape `templates/test-accounts.example.json`;
  design `docs/superpowers/specs/2026-11-17-test-accounts-store-design.md`). Before, they were spread over the
  tracked `.env.<env>` / `.env.defaults` (logins), `.env.local` (bare and `_<ENV>` passwords), `.env.playwright.<env>`,
  `.env.playwright.master`, two generated `--secrets` files and a `'Password1!'` fallback in about 25 seeder places,
  and no seeder wrote down the password it set — so every seed and every env switch ended with lines added to
  `.env.local` by hand and a `secrets:sync`. The loader (`scripts/lib/env-layers.mjs`) layers the store over every
  `.env` file and names a credential still left in one. Tokens and API keys stay out of it (vc-secrets).
- **The Playwright lanes read the store in memory** (`scripts/lanes/playwright-lane.mjs`, through vc-init's
  `startPlaywrightMcp`): no `--secrets` file, no `npm run secrets:sync[:all]` / `secrets:check[:all]` (removed). A
  lane holds every non-production env's passwords as `NAME_<ENV>` plus `MASTER_PASSWORD`, so an env switch needs no
  reconnect; a manifest (`.vc-fix/lanes/`, names + salted fingerprints) lets the secret-token hook, the pre-flight
  (`secrets:lanes`) and `env:use` say when the store changed under a running lane.
- **Seeders record what they set.** Each account a seeder creates, or sets the password of, goes into the store
  with its login (`envs.<env>.accounts`, login and password side by side) via `accountSet`; a password variable the env has no value for gets a generated,
  policy-compliant password, recorded with the account — never a shared literal. A generated value is never forced
  onto an existing account.
- **`npm run creds:migrate`** moves the old files into the store and proves, for every env and run ticket, that every
  credential variable resolves exactly as before; only then does it back up and clean the old files and point
  `.mcp.json`'s lanes at the launcher. **`npm run creds:check`** shows the store, the gaps per env, leftovers and stale
  lanes — names only.
- `vc-init` `0.7.1`: `bridge/playwright-mcp.mjs` exports `startPlaywrightMcp` (unchanged behaviour for the vc-secrets
  lanes). The plugins' own loaders and `/project-init` move to the store in a follow-up.

## The stray-screenshot sweep leaves git-tracked files alone — `vc-fix` `0.18.11` — 2026-11-17

### Fixed

- `hooks/sweep-stray-screenshots.mjs` (Stop / SubagentStop; the project mirror in `.claude/hooks/` changed the same
  way) moved every loose `*.png` / `*.jpg` / `*.jpeg` / `*.har` in the project root, assuming the root holds no
  images. The plugin runs the hook in every project the user opens, and in a vc-frontend checkout it moved the
  committed README image `demo.jpg` into `reports/_stray-screenshots/`, leaving it deleted in `git status`. The hook
  now skips every file `git ls-files` lists, and sweeps nothing when the root is not a git work tree or git fails.
  It passes the names to git in batches of at most 8,000 characters: in one call, 1,500 loose files exceeded the
  Windows command-line limit, git failed, and nothing was ever swept again.
## `visual:snap` waits for a visible story root — `vc-frontend` `0.3.2` — 2026-11-17

### Fixed

- `visual:snap` (`plugins/vc-frontend/visual/snap.mjs`) waited for `#storybook-root > *`, the root's FIRST child, to
  become visible. A story whose first child is an empty element (VcPopover's `#popover-host`) never got there, so
  every date-picker story timed out as `unrendered` — 43 stories × 2 viewports on vc-frontend, on every
  build. It now waits for the first VISIBLE child (`#storybook-root > *:visible`). A story that renders nothing at all
  (VcPagination `one-page`, ReportingPanel `no-data`) still reports `unrendered`.

---

## Single strategy-driven `/qa-test` — `vc-test` `0.18.2`, `vc-fix` `0.18.10` — 2026-11-13

Design: [`docs/superpowers/specs/2026-11-13-qa-test-single-design.md`](docs/superpowers/specs/2026-11-13-qa-test-single-design.md).

### Removed

- **BREAKING:** `/qa-test-fast` is gone, and `/qa-test` no longer has a FAST and a FULL path. One command,
  `/qa-test <TICKET> [<env>] [--yes] [--dry-run]`, runs context → an approved `/vc-test:qa-test-strategy` → only the
  artifacts the strategy marks `RUN` → close-out. **Migration:** call `/qa-test <TICKET>` where you called
  `/qa-test-fast <TICKET>`. A feature name, `PR #N` or several keys now stop with one
  line; `--iterate`, `--epic`, `--visual`, `--contract`, `--coverage`, `--axes` and `--release-regression` print one
  line saying the flag is gone and the run continues without it (the strategy's artifact rows decide what runs).
- `vc-test` is now required by `/qa-test` (≥ 0.17.1 at its Stage 0); the files only the two-path flow read are deleted
  from `.claude/skills/qa-test/`.

### Changed

- `vc-test` `0.18.2`: text and comments name the single `/qa-test` (`/qa-test-fast`, "FAST/FULL" and the deleted
  `.claude/skills/qa-test/*` files are no longer cited; the visual axis is decided by the strategy's `Visual lane`
  row, not by a flag); `lib/route.mjs`'s `technical-change` `next` reads `/qa-test <KEY> (scoped regression), then
  /qa-test-lifecycle <KEY> (case sync)`; `ticket-context` asks the repository's preflight for the `ticket` profile
  (`ticket-fast` stays accepted there as an alias); the knowledge copies are back in step with their sources.
- `vc-fix` `0.18.10`: `qa-report`, `qa-bug`, `qa-verify-fix`, `tracker-ops.md`, `run-env.md` and the agents README
  name the single `/qa-test` (a re-test round amends only its own delta comment, never a published verdict).
- `/qa-test` writes `candidate_cases` and `stale_cases` into the run's `summary.json`; `qa-suite-sync` (reached through
  `/qa-test-lifecycle <TICKET>`) reads both as sync targets and gaps to author.

## /vc-test:qa-goal decides the verdict by a person-confirmed fix priority — `vc-test` `0.18.1` — 2026-11-13

### Changed

- An in-scope finding now decides the qa-goal verdict by its **fix priority**, not by its severity alone, as
  `qa-test-strategy`'s `verdict-rules.md` does: FAIL on an in-scope P0/P1 (fix now), PASS WITH NOTES on P2/P3 (fix later),
  PASS with no in-scope finding. 0.18.0 read Critical/High as P0/P1, though `risk-prioritization-framework.md` §2 says a
  Critical is not always P0.
- The run proposes each in-scope finding's `fixPriority` and `fixPriorityReason` at triage (step 6) from that framework; a
  person confirms or changes them in one question, recorded as `fixPriorityBy`. `goal.mjs check --before verdict` fails an
  in-scope finding without all three. `finding add` refuses `fixPriorityBy`, and a `finding set` that changes the severity,
  scope or title drops it, so the person is asked again. A judge FIX on a fix priority goes back to the person.
- A finding confirmed P0/P1 is reproduced twice whatever its severity, and S3 proposes a bug for every in-scope finding,
  with its fix priority.
- A run started on 0.18.0 and resumed on 0.18.1 asks the fix-priority question before its verdict (`resume.md`).

## /vc-test:qa-goal — goal-driven testing with an independent judge — `vc-test` `0.18.0` — 2026-11-13

### Added

- `/vc-test:qa-goal <KEY> [<env>]` (preview): for a ticket a fixed pipeline cannot test — no acceptance criteria, a change in
  a component the ticket does not link, research before any test. A person agrees a goal and a checkable done-criterion (S1),
  the run researches, derives the criteria with their sources plus a strategy (S2, one approval), tests with re-planning,
  drafts the verdict from the journal, has `vc-test:goal-judge` re-derive it (two rounds at most), closes, and proposes each
  outward write on its own (S3). Nothing goes out by itself and a status is never changed.
- `lib/goal.mjs` (the journal `goal.json` and its only writer, with stage gates; scrubs every stored string and refuses a
  token shape), `lib/oauth-code.mjs` (an authorization-code + PKCE sign-in through a Playwright lane in which the agent never
  holds a secret), `agents/goal-judge.md`, and the skill `qa-goal` with its contract, research-loop, derived-criteria and
  OAuth-recipe files.

### Changed

- `/vc-test:qa-ticket` prints a one-line hint, and continues, when the bundle has no ACs or names a component no PR touches.

## Lane HAR files keep no sign-in password — `vc-init` `0.7.0` — 2026-11-13

### Fixed

- The Playwright lanes' `recordHar` (`content: "embed"`) wrote the sign-in request body with the typed password in plain
  text: the Admin SPA's `POST /api/platform/security/login` (JSON `password`) and the storefront's `POST /connect/token`
  (form `password=`). The lane masks the value in its responses, not on disk. `bridge/har-scrub.mjs` now masks every
  password-named body field (JSON at any depth, form text and `params[]`, multipart) and every known password value
  (6+ characters, in each spelling the bridge redactor knows and its form-body spelling) anywhere in the HAR. A record
  with nothing to mask stays byte for byte; one with a masked field is written back as compact JSON. A HAR still
  being written is left alone. Session tokens and cookies (`Authorization` headers, the `/connect/token` response)
  stay in the HAR: it is still not a file to share.
- A lane run through the bridge (`bridge/playwright-mcp.mjs`) scrubs its HAR directory in-process with the values it
  holds: at start, after every HAR write (`browser_close`) and at exit.
- A lane started straight from `.mcp.json` (`npx @playwright/mcp … --secrets <file>`) is covered by the new
  `hooks/scrub-har.mjs` (`SessionStart`, and `PostToolUse` on `mcp__playwright-*__browser_close`), with values from the
  project's `.env.playwright.*` and `.env.local`. Only a file with something to mask is rewritten, and not when it changed
  since it was read (checked again before every rename retry). A `.har-scrub.json` stamp (size, mtime, a tag per value)
  skips a file until it changes or a scrubber knows a value it was not scrubbed with. The tag is an HMAC keyed with
  `~/.claude/plugins/data/vc-init-ai-tools/har-scrub.key`, never stored beside the HAR, so a stamp copied with a HAR
  cannot be used to test a guessed password.

## vc-test installs its own dependencies at session start — `vc-test` `0.17.1`, `vc-fix` `0.18.9`, `vc-init` `0.6.2` — 2026-11-13

### Fixed

- `vc-test` ships a `SessionStart` hook (`hooks/ensure-deps.mjs`, the same one `vc-fix` and `vc-init` carry) that runs
  `npm install --omit=dev` in the plugin folder when a dependency from its `package.json` is missing. A marketplace
  install or `/plugin update` creates a fresh cache folder without `node_modules`, so `/vc-test:ticket-context`
  failed with `ERR_MODULE_NOT_FOUND: dotenv` until someone ran `npm install` there by hand. Fail-soft: a failed
  install prints the manual command and never blocks the session.
- `ensure-deps.mjs` in `vc-test`, `vc-fix` and `vc-init` no longer passes `--prefix <plugin root>` to npm: it already runs
  there, and on Windows (`shell: true`) the unquoted path split at a space (a profile such as `C:\Users\John Smith`),
  so the install failed and the plugin kept failing with `ERR_MODULE_NOT_FOUND`.

## Every strategy risk names the account it is checked as — `vc-test` `0.17.0`, `vc-fix` `0.18.8` — 2026-11-13

### Added

- Floor **F13** (`floors.mjs`): the change checks access — a permission in the PR's settings entries, a role or permission
  guard in the diff surface, or a change-map hotspot in zone `access`. Fired ⇒ a risk with `floor:F13` checked as
  `deny:<permission> <KEY>`, the member without that permission.
- Gate clause **15** (`check-strategy.mjs`), every strategy: the Approach cell is `Lane · agent · account`; the account is a
  test-user KEY, `guest`, `deny:<permission> <KEY|P-n>` or `P-n` (several joined by `+`), and every `P-n` is a project risk.
  A role-gated page opened as the wrong account shows its empty state, which reads as a PASS.

### Changed

- Scenario agents sign in as the account of the risk they cite (`briefs/scenario-run.md`); the visual lane takes the same
  account (`/vc-test:qa-ticket`). A round ≥ 2 that carries a round-1 Approach row fails 15a until the account is added.
- The checklist built from a strategy opens each item's Data cell with `as <account>` (`qa-checklist` `from-model.md`, here and in
  `vc-fix`), and the runners act as it: `/qa-test-fast` checklist lanes instead of their pool user, vc-test's AC run on the API.

## A project keeps its own personas, and accepts the ones a run proposes — `vc-test` `0.16.0` — 2026-11-13

### Added

- `lib/personas.mjs` keeps the project's own personas file (`<store>/personas.md` in its knowledge store:
  archetypes, segments, persona → account per stand): `--show`, `--init`, `--add --section … --row-file <file>`
  (`--replace` to change a row of the same name; a duplicate is refused otherwise). Every write goes through
  `knowledge-store.mjs` — the project store only, scrubbed of the project's secret values, never the platform store.
- `knowledge-store.mjs` has a `personas` kind; its committed router test checks a client's personas file stays in
  its own store.
- `/vc-test:init` step 6a offers to start the file. When the visual lane returns proposed personas, the dispatcher
  lists them and adds the ones the operator accepts (`skills/qa-design/visual-axis.md` §3); headless, it adds none.
- A row is passed in a file (`--row-file`), never on the command line: its text comes from a ticket, and a quote in
  it would break or inject into a shell command. A cell may hold `\|`; a section is found by its heading's first
  word (`## Accounts — a note`); a table header with no `|---|` gets one; a file-system error exits 1 with JSON.
  The offer to add proposed personas is in `/vc-test:qa-ticket` human point 2 and `/vc-test:qa-design` Step 5.
  A heading in the singular (`## Archetype`) is read; only a section's first table holds its rows; the row file
  is deleted after use.

## The visual lane works the same on a client fork as on vc-frontend — `vc-test` `0.15.0` — 2026-11-12

### Changed

- **`ui-ux-expert` is thin and general.** The agent body keeps only role, boot, hard rules, procedure and return
  shape (an agent definition is paid on every dispatch; `wc -c` shows the size). The invariants cheat sheet, design-system notes, severity
  table, escalation triggers, action/observation space and the `/qa-storybook` vs `/qa-accessibility` boundary move
  verbatim to `skills/qa-design/lane-reference.md`.
- **A FAIL goes back to the dispatcher.** The agent files a bug only when its brief says so; it used to say "file
  bug" while reporting to its dispatcher, and `visual-axis.md` §3 routes findings through triage.
- Removed the line that made every EU-reachable WCAG violation P0/P1; it contradicted the severity table, which
  already grades A11y Critical P0 for legal risk.

### Added

- `skills/qa-design/project-facts.md`: project type (`platform` or `client`, from `project-profile.json`; no
  profile ⇒ `client`) and one table of every value that differs per project — storefront repo and code host,
  source layout, component names, Storybook, gated presets, tokens, measurement scales, the critical-UI matrix,
  example test data, the `kb`, the tracker — with vc-frontend's value, the client source and the fallback. The
  agent and the skill files cite it instead of naming vc-frontend's value.
- **`vs. USER` — usability tested as a real user.** New `skills/qa-design/ux-task-walkthrough.md`: on a storefront
  page or flow, the agent does 1–3 user tasks (from the brief, else the ACs, else the page's primary job) as the
  persona they belong to, from the user's own entry point, using only what is on screen. It is judged by whether
  the task gets done: a task that cannot be completed is a `FAIL` that triages like a `BL-UI` FAIL; friction
  (missing feedback, unclear labels, lost input, unconfirmed deletes, extra steps, dead ends) is `ADVISORY` at its
  real severity. Writes run to the end only on a stand declared writable and only where the run keeps a ledger
  (every created entity recorded, so teardown removes it); elsewhere the committing step is `NOT RUN`. A FAST path
  runs one task as its own actor; personas and pairs are FULL-path. `visual.axes.user` and `visual.ux_findings[]`
  are declared in `.claude/templates/qa-test-summary.schema.json`. `visual-axis.md` schedules it for page
  and flow surfaces and the brief carries the tasks. Think-aloud, five-second and first-click tests are marked as
  human-session methods the agent recommends and never runs; a UX finding is no longer "must be filed" by the
  agent.
- **Persona tests, derived from the ticket.** New `skills/qa-design/personas.md`: a persona is an archetype (how
  the person behaves — first-time guest, returning customer, B2B buyer, approver, restricted member, acting on
  behalf, mobile, keyboard / screen reader, other locale) plus the segments the feature splits users by, read from
  the ACs, the diff (role and permission checks, branches on tier / currency / org / locale) and the feature's
  settings. Every persona names its source. Segments run as pairs that must diverge (VIP vs zero balance, with vs
  without a permission, own vs another org); a pair that behaves the same is a `FAIL` when an AC states the
  difference. The account is the stand key carrying the segment, checked live before the task. A contrast
  archetype by the change's risk is the fallback when the ticket names no segment. A project keeps its own
  archetypes, segment vocabulary and persona → account map in its knowledge store (`<store>/personas.md`,
  `test.knowledgeStore`, never the public kb); they take precedence over the plugin's catalog, and a segment the
  ticket shows that the file lacks comes back as a proposed persona for a person to add. Capped at three personas per
  task, six runs in all, and the runs are compared: a restricted member reaching data it must not see is a
  `FAIL` reported as access control; a dead end instead of a clear denial, or one persona needing far more steps,
  is `ADVISORY`. A persona with no account on the stand is `NOT RUN`, never signed in as someone else.
- Storybook story discovery starts from `{STORYBOOK_URL}/index.json`, which a fork's Storybook serves too, before
  vc-frontend's title convention.

### Fixed

- **A client install no longer reads or writes the public `kb`.** The agent's kb steps run only on `platform` and
  return `kb: not read (client install)` otherwise — the rule `lib/knowledge-store.mjs` and
  `ticket-context/known-ground.md` already hold. On `platform`, the kb tools are loaded with `ToolSearch` before
  the first call, and the write step cites the capture contract.
- Source search for a component's usages, file and story was hard-wired to `VirtoCommerce/vc-frontend`; on a
  client project it now searches the fork named in the profile (`repos.client[]`, `kind: "frontend"`), and on
  Azure Repos greps a local checkout or says the step did not run.
- "Gate a11y on Coffee + Red" was stated six times; it is one rule in `a11y-audit.md` §Theme scope — the brief's
  presets, else Coffee + Red where the fork still ships them, else its default theme — and the report names the
  presets it gated.
- The measurement scales the plugin ships (`SPACING_GRID`, UI-kit sizes) are vc-frontend's: on a client fork a
  finding that depends on one is WARN until checked against the fork's own config, instead of a phantom FAIL.
- The off-matrix "consider adding to `critical-ui-scope.md`" suggestion is not made on a client project — that
  file ships with the plugin.
- `BL-CAT-001` is named as not shipped in `knowledge/bl-ui.md`; UI invariants cover every `BL-UI-*` / `BL-A11Y-*`;
  `BL-UI-006` keeps its 24–43 px WARN band; the `SKIPPED` label matches `claude-design-verification.md` §1.

## A storefront fix typechecks for real and follows the repo's own agent rules — `vc-fix` `0.18.7`, `vc-init` `0.6.1` — 2026-11-12

### Fixed

- `/qa-fix` Gate 3 typechecked a `vc-frontend` fix with `yarn typecheck || npx vue-tsc --noEmit`. vc-frontend has
  no `typecheck` script, and its root `tsconfig.json` is `"files": []` plus project references, so the fallback
  checked zero files and exited 0 — every storefront fix passed its typecheck without one. The default
  (`REPO_PROFILES.frontend`, and vc-init's `kindToolchain` that seeds a client storefront's profile) is now
  `yarn validate:types || npx vue-tsc --build --force`; `/vue-fix`, `fullstack-frontend`, the PR-body checklist and
  the architecture notes follow. A client profile written before this keeps the old command until
  `/project-init` re-derives it.
- The notes said a new ESLint error fails vc-frontend CI. It does not: ESLint runs only pre-commit there, so the
  local `lint` is the only place it shows.

### Added

- `skills/vue-fix/repo-own-rules.md`: `fullstack-frontend` reads the checkout's own `AGENTS.md`, `CLAUDE.md` and
  the `.claude/rules/*.md` matching its files before the repro, and runs the checks they name. They are read in
  the checkout, never copied here. Their edit-guard hook does not run in `.fix-workspace/`, so it is kept by hand,
  and a fix that needs new public UI-kit API is a hand-off. `frontend-reviewer` checklist item 10 checks it.

### Changed

- **Tier A:** G2 always asked for a NEW test and G3 forbade touching any test file
  (`git diff --name-only`), so a fix agent could not add a case to the subject's existing test file and
  wrote a second, duplicate one beside it, with the repo's own setup copied in. It also committed a
  test for markup / style / copy changes that vc-frontend's own rules say need none, and named files
  `*.spec.ts` where that repo uses `*.test.ts`. New `quality-gates.md` §G2 placement (both copies): the
  red→green proof stays mandatory, but the repro is a **new case in the subject's existing test file**
  when it has one (added lines only, checked by `git diff --numstat`: 0 deleted lines), a new file only
  when there is none and the change is logic, and an **uncommitted scratch test** with its result in the
  PR body when the change has no logic and the repo's rules say it needs no test. Both developers, both
  reviewers, `/vue-unit-test`, `/dotnet-unit-test`, `shared-instructions.md` rule 2, `when-to-write-a-test.md`
  RULE 4 and the root `CLAUDE.md` exception follow.

---

## `run.sh` takes its knobs from a file, and `TRACE=1` finds a published platform — `vc-perf` `0.5.0` — 2026-11-12

### Added

- `run.sh --env-file <path>` and `--k6 <path>`. Since Claude Code 2.1.278, variables on the `run.sh` command
  (`X=1 run.sh`, `export X; run.sh`) put it back in the sandbox, where k6 cannot reach the backend. The file is
  parsed, never sourced; names `run.sh` does not use reach k6 only. Details: `loadtests/README.md`.

### Fixed

- `TRACE=1` silently skipped the capture on a platform started as `dotnet VirtoCommerce.Platform.Web.dll`.

### Changed

- Agent-facing recipes pass knobs through `--env-file`.

---

## A host-governed project asks where the agent may create test data — `vc-init` `0.6.0`, `vc-fix` `0.18.6` — 2026-11-11

### Changed

- On a host-governed project, `/project-init` wrote `governance.stand: { writable: false }` without asking.
  vc-test's `standOf()` checks that flag after the per-env declaration, so an operator who told
  `/vc-test:init` that `qa` may be written to still got every run on `qa` treated as read-only — even where the
  host's rules allow the agent to create its own test entities on QA (they forbid other people's entities, direct
  database / search-index writes and production). The question round of `host-governed.md` step 3 now asks:
  *"On which environments may the agent create its own test data?"* — multi-select over the host's
  environments (detect-governance's new `standQuestion`: always 2–4 options — up to three envs, the host's or,
  without password slots, the project's own, never a production-looking one — plus **"Nowhere — read-only"**,
  the Recommended default; `more` names the envs that did not fit).
- New `gen-profile --gov-stand-envs <host env>,…|none` writes `governance.stand = { writable: <any listed>,
  envs: [...] }`. `writable` is the project-wide ceiling; which of our envs a run writes to stays vc-test's
  `test.environments.<env>.writable`, and a run writes only where both say yes. Absent ⇒ the recorded answer is
  kept; a host never asked stays `{ writable: false, envs: null }` — the old safe behaviour. The ticked values
  are ONE comma-joined answer; "none" together with an env, or a non-string `--set` value (`true`, a number), is
  refused (as is `null`, which would read as "never asked"), and a production-looking env gets a warning line
  (gen-profile, only where the answer is recorded) or a `warnings` entry (reconcile, shown by `--check` Step B).
  The hand-off names the envs where the agent may create test data.
- **No `/vc-test:init` needed for it.** gen-profile (new `lib/test-stands.mjs`) declares the answer to vc-test
  per env, in the shape vc-test's own init writes: `test.environments.<env> = { writable: <its host env is
  listed>, backUrl: <BACK_URL of .env.<env>> }`, other keys of an existing entry and of the `test` block kept.
  An env not listed is declared read-only, so the answer is enforced per env by vc-test's existing run check
  (`standOf()`), not only as the project-wide flag. `default-env.mjs` — already run after the env files are written
  in onboarding step 4, `--add-env` and `--check` Step C — declares every env on disk each time (`testStands`
  lines), so a new env or a changed BACK_URL needs no step of its own. A new answer (`--gov-stand-envs`, a
  `--check` answer) re-applies to every env; otherwise an env's existing `writable` — a later `/vc-test:init`
  choice — is kept while the env's stand stays the same. When its BACK_URL changes it follows the answer again and
  a line names the move (`old → new`), so a writable choice never follows an env name to another stand (vc-test's
  `backUrl` pin). A front's own `.env.development` / `.env.production` (no BACK_URL, not allowed) is not declared,
  and a vc-test reader of another shape degrades to the NOT-declared line instead of failing gen-profile. The URL is read with vc-test's own env reader (root
  `.env.<env>` + QA_ENV_PATH folders), so it is the one its run check loads; without vc-test installed nothing is
  declared, and a vc-test whose reader cannot be loaded gets a "NOT declared" line instead of silence. An env
  recorded before its BACK_URL existed follows the answer once the URL appears. The URL is read without a ticket's
  own `<ticket>` folder, so it does not depend on the session's bound ticket. Only on a host-governed project with an
  answer.
- **Schema:** `governance.stand.envs` (`string[] | null`, default `null`) added to `PROFILE_DEFAULTS` and the
  `.d.mts` typings in vc-init and in vc-fix's reader copy — a host-governed project's field only: reconcile
  treats it as conditional on `governance.host` (never added to, and pruned from, a no-host profile), and
  gen-profile writes none without a host. No `schemaVersion` change. `[]` = asked, nowhere; `null` = never asked.
- `/project-init --check`: a host-governed profile with `stand.writable` not `true` and no `envs` (every profile
  written before 0.6.0) is reported as a `pending` decision `governance.stand.envs`, with the question and the
  host's environments as options; the answer goes back as `reconcile-profile.mjs --write --set
  governance.stand.envs=<envs>|none`. No full re-run of the interview. A `writable: true` set by hand is kept and
  not asked again.
- vc-fix `knowledge/execution/host-governance.md` rule 3: stands are read-only unless the operator said
  otherwise; `true` allows only the agent's own test data on `stand.envs`, and the host's rules still win.
- Unchanged: a project with no host (`governance.host: null`) stays `writable: true`; the Jira / GitHub flows do
  not touch the field.

### Verified

- A temporary script (deleted): the governance block with and without the flag; `gen-profile` host without the
  flag ⇒ `{false, null}`, with `qa` ⇒ `{true, ["qa"]}`, a same-host re-run keeps it, `--merge --gov-stand-envs
  none` ⇒ `{false, []}`; a no-host profile ⇒ `writable: true` before and after `--governance none`; reconcile of
  a pre-0.6.0 host profile ⇒ `pending`, `--set …=qa,uat` / `=none` resolves it and a second pass asks nothing; a
  hand-set `writable: true` is not pending; a no-host profile gets no question and refuses the `--set`.
  `node --test plugins/vc-init/bridge/*.test.mjs` 94/94; `scripts/unit/{gen-profile,reconcile-profile,
  gen-mcp-secret-hygiene}.test.mjs` 35/35.

---

## A ticket's Claude Design project is imported, not silently skipped — `vc-test` `0.14.0` — 2026-11-10

### Added

- `design:import` (`plugins/vc-test/lib/design/design-import.mjs`, generated from
  `scripts/layout/design-import.ts`; in this repository `npm run design:import`): takes the ticket's
  `claude.ai/design/p/<uuid>?file=…` link and a downloaded zip or folder, puts the copy in
  `.design-source/<uuid>/` with a `.source.json` (project, `file=` artboard, anchor), and exits `2`
  without writing when the copy lacks the artboard the link names. Before it, the copy had to be unpacked by
  hand into a folder named after a UUID from the link, and in practice was not.

### Changed

- A ticket that links a Claude Design project with no local copy now stops the run once, before dispatch, and
  asks (`claude-design-verification.md` §Missing copy): *I downloaded it* — the run itself imports the path
  given, or the newest `.zip` in Downloads; *Pull it for me* — the operator types `/design-sync` and the run
  pulls the screen's files; or continue without the design. The operator never needs to know the command, the
  UUID or the folder. Asked at `/qa-test` `1b`, `/qa-test-fast` Stage 1's Join, `/vc-test:qa-design` before
  Step 3; headless runs still record `SKIPPED`. Previously the design axis was skipped silently and the gap
  was visible only in the report.
- The source policy (`claude-design-verification.md` §Filling the local copy) names the two imports a person
  may start: `design:import`, or a pull through an operator-started `/design-sync` (read methods only, main
  session only). A QA run still never calls `DesignSync` itself. It also records what a pull measured on
  2026-11-10: `get_file` truncates at 256 KiB, and a project reported `moveState: moved` to a Claude artifact.

### Verified

- A temporary run of the generated `design-import.mjs` against a Windows-made zip with a wrapper folder,
  a folder, a bare uuid, a missing artboard (exit `2`, nothing written), an existing copy without
  `--force` (exit `1`) and a foreign link (exit `1`), deleted before commit. `vc-test:design:check`,
  `context:check` and `tsc` pass.

## An Azure Boards profile keeps numeric ticket keys without a tracker scan — `vc-init` `0.5.5` — 2026-11-10

### Fixed

- `gen-profile.mjs` wrote `tracker.ticketKeyFormat: "prefixed"` (the Jira default) for an Azure Boards project
  whenever it ran without `--tracker-json` — always on a host-governed project, where `discover-tracker.mjs`
  stands down. Readers then took a bare work-item id (`8944`) for a Jira key: vc-test's ticket context and vc-fix
  `/qa-verify-fix` read the explicit field. The ticket key facts now follow `tracker.kind` when tracker-json
  does not set them: Azure `numeric` + `crossLinkToken: "AB#"`, Jira `prefixed` + `""` — the values
  `discover-tracker` emits for each kind.
- A value carried by `--tracker-json` always wins — unless that file is a scan of the OTHER tracker (a leftover
  `tracker.json` after a Jira ⇄ Azure switch): it is then ignored with a warning instead of baking the wrong
  tracker's key format and status model into the profile.
- The cross-link token is replaced only when it holds one of the derived values (`""` / `"AB#"`), so any other
  token the operator set survives. A token set to `""` by hand cannot be told from the default and becomes `"AB#"`
  on Azure.
- A profile already written with the wrong format is corrected by a fresh `/project-init` run or by
  `gen-profile --merge`, which prints the change. `/project-init --check` does not correct it: it goes through
  `reconcile-profile.mjs`, which does not touch the key format.
- Universal: Jira projects and Azure projects scanned by `discover-tracker` write the same values as before.

## A client project gets its default env at onboarding — `vc-init` `0.5.4` — 2026-11-10

### Fixed

- `/project-init` sets `.env.test-env` (`TEST_ENV=<env>`), the env a command run without one uses. Before, a
  client project had only `.env.<its env>`, so every such command (`run-folder.mjs use <TICKET>`, the first step of
  `/vc-test:qa-ticket`) fell back to the built-in `vcst` and stopped on `unknown env "vcst"`. Nothing is left to
  set up by hand:
  - **one env** — written by itself;
  - **several envs** — ONE question, *which env do commands use by default?*: the project's envs, the recommended
    one first — never a production-looking one (`prod`, `production`, `prd`, `live`); qa / test / dev / staging
    before uat; on a host-governed project, one the host keeps test-user slots for;
  - **an existing file** — kept, never rewritten, no question.
  An answer that names no env of the project is asked again; choosing a production-looking env is written with a
  warning; with every env production-looking, none is recommended. A lone production-looking env is not made the
  default unasked: the question offers it and "No default environment" — declining leaves `.env.test-env` holding
  only a comment line, so resolvers find no `TEST_ENV` and `--check` does not ask again (our Playwright lanes, which take no env per command, still start for the only env with stored passwords, as without the file — the output says so). An answer that arrives
  after the file was written is reported as not applied.
- The step is the new `default-env.mjs`, run once every env of the run exists (`scaffold-env --no-default`), in
  §3a, `--add-env` and `--check` Step C — so a project onboarded before 0.5.4 gets the file, or the question, from
  `/project-init --check`. The host-governed flow scaffolds all its envs first and then takes the same step.
- The file is written only when git ignores it and does not track it; `.env.test-env` joins the `.gitignore` block
  onboarding writes, and an older project gets only that one entry, in its own block.
- An existing file is checked: UTF-16 (Windows PowerShell 5.1's `>`), no `TEST_ENV` line, an env with no
  `.env.<env>` beside it, an `export` prefix, or several lines with different values are reported as
  `kept, but …` with the fix. It is read as dotenv reads it (a UTF-8 BOM is dropped, the last line wins).
- Only an `.env.<x>` holding `BACK_URL` counts as an env, so a Vite / Next repo's `.env.development` /
  `.env.production` is not one.
- The hint after a switch: with vc-secrets passwords, restart Claude Code (our Playwright lanes read their env's
  passwords from `.env.test-env` at start). On a host-governed project the browser servers and passwords are the
  host's and do not read the file, so only how to switch is said.
- `scaffold-env.mjs` run on its own (by hand, in CI) keeps its behaviour: one env is written, several are
  `skipped` with a one-line instruction (never `echo … >`, never a scaffold-env re-run); `--primary` chooses.
- Universal: a project with one env, Jira / GitHub projects and projects without a governing plugin behave as
  before. The resolvers and their `vcst` default are unchanged.

## The triage collector reads the visual lane's verdict words — `vc-test` `0.13.2` — 2026-11-06

### Fixed

- `checklistVerdict()` in `plugins/vc-test/lib/triage-collect.mjs` stripped every `_` before matching a
  checklist verdict, so `KNOWN_DIVERGENCE` (`skills/qa-design/visual-axis.md`) became `KNOWNDIVERGENCE`, and
  `NOT_RUN` / `NOT_BUILT` / `PASS_WITH_NOTES` were unreadable too; ticket-mode triage left those rows in
  `unresulted[]`. An underscore now reads as a space (as `lib/rounds.mjs` already does) and a markdown `\`
  escape is dropped. Also read now: `CONFIRMED` and `MET` as a pass, `NOT-MET` as a fail, `AMBIGUOUS` as
  blocked (it escalates). `vs. DESIGN` `MISSING` moves from FAIL to advisory, where visual-axis.md puts it with
  `DRIFT`. Observed on the VCST-6289 run, where 11 of 40 checklist rows were unreadable until the verdicts
  were reworded.

### Verified

- A temporary `node --test` over the verdict cells (plain, bold, code, `_x_` / `__x__` emphasis, `\_` escapes,
  every accepted verdict word, and non-verdicts such as `CONTRADICTS` and `PASSWORD reset`), deleted before commit.

## A `|thumbnail!` screenshot is no longer reported as not rendered — `vc-fix` `0.18.4` — 2026-11-02

### Fixed

- The Jira `renderedBody` check in `knowledge/execution/tracker-ops.md` and `.claude/rules/reports.md` §5.0 now
  names the thumbnail form: `!name.png|thumbnail!` renders as `<img src=…/attachment/thumbnail/<id>>`, not
  `…/attachment/content/<id>`. It rendered, but it is not the house form — amend the embed to `|width=700!`.
  Observed on VCST-6232 comment 112573, where the old rule reported two rendered images as missing.
- The repo's `npm run tracker:comment` check (`scripts/tracker/rendered-media.mjs`) counts both forms, once per
  attachment id, and warns on a thumbnail.

### Verified

- Live read of VCST-6232 comment 112573: 2 images counted, 0 error spans, check passes, both flagged as thumbnails.
- `npm test` 0 failures; `npm run context:check` exits 0.

## ticket-context analysts read the ticket as plain text and only their mode's input — `vc-test` `0.13.0` — 2026-10-30

### Changed

- `prepare` writes `ticket.slim.json` (summary, status, description, AC fields and every comment as redacted plain
  text) and writes each linked issue's file in the same shape. `ticket.json` stays raw on disk for `rounds.mjs`.
- `prepare` writes one input per analyst mode beside `prepare.json`: `analyst-ticket.json`,
  `analyst-materials.json`, `analyst-change.json`. Each holds only the keys that mode reads and its own output
  schema (`schemaSlice`, every `$def` it reaches). `ticket-context-analyst` reads its own and never
  `prepare.json` or `ticket.json`; the briefs drop `OUTPUT_SCHEMA`. VCST-6423.
- Fixes `ui-ux-expert`: BL-CAT-002 → BL-CAT-001 for "Sold-out UI" (#581).

### Verified

- Live `prepare VCST-6121`: `ticket.json` 282,873 chars → `ticket.slim.json` 15,791. Analyst input per mode:
  TICKET ~344K → 21K, MATERIALS 61K → 20K (before the items), CHANGE 61K → 33K. Linked issue files ~1–4K each.
  Every schema slice resolves all its `$ref`s, and a sample `ticketOut` validates against the slice.
- `npm test` 0 failures; `plugins/vc-test` tests pass; `claude plugin validate plugins/vc-test` passes.

## Parallel `/qa-bug` runs no longer share scratch files — `vc-fix` `0.18.2` — 2026-10-28

### Fixed

- `/qa-bug` gives every run its own work folder (`$WORK`, `knowledge/execution/jira-bug-fields.md` §0) and writes
  every Jira/Azure payload (`fields.json`, `issue.json`, `link.json`, readbacks) there by absolute path. Before, the
  recipe named bare `fields.json` / `issue.json`, so two runs filed in parallel from one session wrote the same files
  in the shared temp dir — observed when VCST-6594 and VCST-6595 were filed at the same minute.
- Before each write to an existing issue, `--key` must equal `$WORK/KEY` and the payload must be this bug's; a
  mismatch stops the run instead of sending.

## `qa-investigate` from a subagent: the caller writes `source/findings.md` — `vc-fix` `0.18.1` — 2026-10-28

### Fixed — a subagent's evidence package could not be completed without bypassing a refusal

Claude Code refuses a subagent's `Write` of a report-like file, and Part A row 13's `source/findings.md` is
one. During VCST-6121 a subagent building packages hit that refusal and wrote the file through a shell
heredoc instead — the package was complete, the rule was not. `evidence-and-root-cause.md` row 13 now says
how it works from a subagent: the findings come back in the hand-back under a `## source/findings.md`
heading and the calling session writes them verbatim to `<package>/source/findings.md` before
`/qa-bug --evidence`. Inline runs are unchanged.

## The visual lane runs from the plugin — `vc-test` `0.12.0` — 2026-10-27

P2-5c of the `vc-test` plan (`docs/superpowers/plans/2026-10-27-vc-test-p2-5c-design.md`).
Teammates: run `/plugin marketplace update ai-tools` (vc-test ≥ 0.12.0) before `/qa-test`, `/qa-test-fast` or `/qa-design`; all three now invoke `vc-test:qa-design` and `vc-test:ui-ux-expert`.

**Moved — the design skill.** `skills/qa-design/` holds the whole skill with its supporting files, including `visual-axis.md`. Its verdict is unchanged: the outcome, landing and blocks table, `CONFIRMED` / `DRIFT` / `MISSING` / `UNSPEC` / `KNOWN_DIVERGENCE` / `SKIPPED`, precedence `BL-UI` > design spec > UX heuristic, and a SKIPPED axis is never a PASS. This repository's `/qa-design` is now a shim that runs `vc-test:qa-design` (needs vc-test ≥ 0.12.0).

**Moved — the agent.** `agents/ui-ux-expert.md` (the `.claude/agents/` copy is deleted). `/qa-test`, `/qa-test-fast`, `/qa-accessibility`, `/qa-storybook` and the agent roster dispatch `vc-test:ui-ux-expert`.

**Changed — the lane.** The visual lane runs on a Playwright lane (`playwright-edge`, `-chrome`, `-firefox`) that the run's wave leaves free: in a `vc-test` run `plan-run` draws it from the pool beside the scenarios, and in this repository's `/qa-test` it takes the lane the wave's other dispatches do not hold, or the next wave when none is. Chrome DevTools MCP and Lighthouse are retired from the lane; the checks run through `browser_evaluate` with the plugin's snippets (`vc-browser.md`).

**Added — `lib/design/`.** The measurement code (layout, design-spec verification, spec extraction) as a generated bundle with a snippet printer. `npm run vc-test:design` regenerates it and `vc-test:design:check` fails when it is stale; the check runs as a `gates.yml` step. **BL-sync authors:** a BL YAML edit (`bl/ui.yaml`, `a11y.yaml`, `price`, `cat`, `chk`) changes the generated `knowledge/bl-ui.md` and makes `vc-test:design:check` fail until `npm run vc-test:design` is run.

**Added — `knowledge/`.** Four copies, repository copy canonical: `bl-ui.md` (generated), `critical-ui-scope.md`, `storefront-selectors.md`, `wcag-accessibility-checklist.md`. `context:check` DOC-009 is now 2.

**Changed — `vc-fix`, no version change.** `plugins/vc-fix/knowledge/oracles/business-logic.md` changed by one generated line (`bl:render` from `bl/ui.yaml`, whose intro named the moved skill); `vc-fix` is not bumped for it.

**Changed — manifest.** The "visual-axis floors still live in a checkout of `ai-tools`" caveat is gone from the README; `plugin.json` and the marketplace entry name `/vc-test:qa-design` and the `ui-ux-expert` agent.

**Fixed — review of this release.** The occlusion / contrast / focus-indicator / image-aspect classifiers emit `PROPOSED-BL-UI-007..010` (and `PROPOSED-BL-UI-008-NONTEXT`): the bare ids collided with the oracle's own `BL-UI-007`. The `Exploratory` and `Visual lane` floors need one of the lanes `plan-run` draws from (`lib/artifacts.json`), not any server named `playwright`. `scenario-rows.mjs` counts a `\\|` and a row without its closing `|` correctly. `snippet.mjs` JSON-parses only an argument that starts with `[`, `{` or `"`. `esbuild` is an exact devDependency, so the generated bundle is byte-stable.

---

## Triage runs from the plugin — `vc-test` `0.11.0` — 2026-10-27

P2-5b of the `vc-test` plan (`docs/superpowers/plans/2026-10-27-vc-test-p2-5b-triage.md`).

**Moved — the triage skill.** `skills/qa-triage-results/` holds the whole skill, both modes: `SKILL.md` is the old
command's Phases 0–6 behind a mode gate, with `methodology.md`, `triage-taxonomy.md`, `routing-and-fix.md` and
`live-triage-design.md`. Its meaning is unchanged. Ticket mode runs in any project; regression mode only where the
project's `package.json` has `triage:collect` and `triage:history`. This repository's `/qa-triage-results` is now a
shim that runs `vc-test:qa-triage-results` (needs vc-test ≥ 0.11.0).
Teammates: run `/plugin marketplace update ai-tools` (vc-test ≥ 0.11.0) before `/qa-test` or `/qa-test-fast`; both now invoke `vc-test:qa-triage-results`.

**Added — the ticket-mode collector.** `lib/triage-collect.mjs` is the plugin's own `--ticket` collector, with the same
packet as `npm run triage:collect -- --ticket`; `scripts/lib/regression-triage.ts` keeps only the regression half.

**Moved — the classifier brief.** `ci/agents/regression-triage-agent.md` → `briefs/triage-classifier.md`.

**Added — `knowledge/`.** Four copies, repository copy canonical: `vc-bug-catalog.md`, `debugging-signals.md`,
`platform-patterns.md`, `storefront-config-flags.md`.

**Changed — manifest.** The "triage and investigation still need an `ai-tools` checkout" caveat is gone from
`plugin.json`, the marketplace entry, the README and `/vc-test:qa-ticket`'s description; investigation is
`vc-fix:qa-investigate`. `/vc-test:qa-ticket` shrank by that sentence.

---

## The verdict rules and the strategy's reads are in the plugin — `vc-test` `0.10.0` — 2026-10-27

P2-5a of the `vc-test` plan (`docs/superpowers/plans/2026-10-27-vc-test-p2-5a-verdict-and-reads.md`).

**Moved — the verdict rules.** `skills/qa-test-strategy/verdict-rules.md` holds §Reconcile, §Decide the verdict and
§Shape: this repository's `/qa-test` close-out §5-verdict.1–.2 and the `/qa-test-fast` `verdict.md` skeleton, with
their meaning unchanged (spec B6) and only the links rewritten. `verdict-writer` and the strategy read it;
`.claude/skills/qa-test/close-out.md` keeps its headings and points at it.

**Added — `knowledge/`.** Nine copies, each naming its source in its first line, the repository copy staying canonical:
`test-data.md`, `reports.md`, `live-discovery.md`, `oracle-authority.md`, `test-design-techniques.md` (§0, §1, §1a FLOW),
`exploratory-box.md` (§5), `ui-kit-class.md`, `domain-map.md`, and `risk-prioritization-framework.md` (copied
instead of citing `vc-fix:qa-risk`, whose `disable-model-invocation` keeps an agent from loading it).

**Changed — the strategy, the briefs and the agents read plugin files.** Their citations point at the copies, the
plugin's own `route.mjs` / `plan-run.mjs` / `run-dir.mjs` / `ticket-context/known-ground.md`, or say "(in this
repository: …)" for what only this repository has (`/qa-test-fast`'s regression and summary). The visual axis's three
reads stay until P2-5c moves that lane.

**Added — a ratchet.** `npm run context:check` DOC-009 fails a `plugins/vc-test/` file that reads a `.claude/` path
(a Markdown link, or a backticked path in a prompt or brief); baseline 5 (the three visual-axis reads and two
non-read mentions).

**Changed — `commands/qa-ticket.md`** is back at 14,071 characters (it had grown to 14,098 after P2-3): three phrases
tightened, no rule removed.

---

## Screenshots only for a reason, never committed — `vc-fix` `0.18.0`, `vc-init` `0.5.2`, `vc-frontend` `0.3.1` — 2026-10-27

VCST-6394. Run artifacts were 677 MB of this repo's 777 MB git history (PNG alone).

**Changed — `vc-fix`: an agent takes a screenshot only for five purposes** (`.claude/rules/reports.md` §5.1): a FAIL, a
bug report, documentation, visual regression, and a tracker comment that makes a UI claim. A passing check or flow gets
none; its evidence is the snapshot, the network and the HAR. The pass budget drops from 0–1 (max 2) to 0 (max 1). The
QA shared instructions and the dispatch template say the same.

**Changed — `vc-fix`: no screenshot, GIF, video, HAR or trace is committed**, `reports/bugs/screenshots/<slug>/` and run
folders included. The tracker attachment is the durable copy (§5.0); the local file is working state.

**Changed — `vc-init`: `/project-init` adds `reports/**/*.png` and the other evidence extensions to the project's
`.gitignore`** (`EVIDENCE_IGNORES`), scoped to `reports/` so the project's own images elsewhere are untouched. A project
already set up gets the new lines on its next `/project-init`.

**Changed — `vc-frontend`: `merge-upstream`'s visual check deletes the first-pass base and head capture sets** once the
result is logged, keeping the diffs and the confirmation-pass sets.

---

## `/vc-fix:qa-bug` writes from the investigation; `qa-checklist` Mode 5 with risk ids — `vc-fix` `0.17.0` — 2026-10-27

**Changed — `/vc-fix:qa-bug --evidence` writes from the `/qa-investigate` package, with no second investigation
(`knowledge/execution/bug-from-package.md`).** It reproduces nothing and calls no browser, probe, `search_code` /
`get_file_contents`, App Insights or Context7 query; it reads the package, the deployed versions, the duplicate check
and `fix-repos.json` to spell the repo name. A package made on another build than the one deployed now stops that bug
with `STALE_PACKAGE: <name> <package ver> ≠ <deployed ver>` (the owning repo's package, or every listed version when the
package names no repo); a package missing a mandatory slot stops it with `INCOMPLETE_PACKAGE: <slots>` (the HAR counts when the index names
one or states that the lane records none, so a missing HAR alone never stops it); `qa-bug` never captures the missing
artifact itself. The package format names what `qa-bug` checks: `evidence-index.md`'s shape (the `TRACE_ID` /
`BUILD_VERSIONS` / `REPRO_RATE` slots and a mandatory `## Steps to reproduce`, Part A row 15) is now in
`qa-investigate/evidence-and-root-cause.md` §0, and an env with no `traceparent` or no App Insights is stated in the
package rather than stopping it. A version with no deployed counterpart is not compared and is named in the report's Env. A frontend-only package needs no trace id: layers 2-4 read
`N/A — not probed by the investigation`. LOW routing confidence is filed with no repo and status `REPRODUCED`.
Where the report goes: a folder the caller names, else `<package>/../bugs/<bucket>/` when the package sits in a ticket
run folder (the bound run folder, or the run folder of the ticket `found-by:` / `--link` names), else `reports/bugs/open/<bucket>/`; screenshots are copied to `<bugs>/screenshots/<slug>/` and the package
stays whole for `/qa-fix`. The Medium-or-worse filter stays with the caller, and the "Create a bug-tracker ticket?"
question stays with `qa-bug` (`--evidence` does not imply `--confirmed`).

**Added — `qa-checklist` Mode 5 in the plugin.** `/vc-fix:qa-checklist --from-strategy <file>` writes the checklist
with the approved strategy as authority, reading the test model only when the strategy's `Test model` row says `RUN`;
the risk id leads every item's Ref as the strategy's table writes it — `R3 · S#4 · <node-id>`, `AC-2 · R7` — so
`trace.mjs` can attribute it. `--from-model --strategy <file>` keeps working as the old spelling. A strategy that
skips the checklist prints `SKIP — <the row's reason>`. Items come from the model section headed with this strategy round,
plus the rows it declares still valid; an earlier round's row whose risk id is not in this round's `### Risks` is an
omission line. `RUN (amend <path>)` reads `test-model.md` beside the strategy when it holds this round's section, else
`<path>`. With no model, a `MODEL` risk is an omission line naming the `### Scenarios` row that covers it. The skill no longer carries `disable-model-invocation`, so an
agent that lists `vc-fix:qa-checklist` can load it.

**Changed — the self-diagnostics oracle** (`skill-expectations.md`, both copies) accepts an `--evidence` run: S1 takes
an `--evidence` STOP as a valid outcome, S2 no longer expects Step 2's four-layer validation there (a `browser_*` or
`search_code` call in such a run is the S2 instead) and excepts Step 0's `vc-deploy-dev` read.

**Moved.** The "Screenshots — RELATIVE filenames" box in `commands/qa-bug.md` Step 2 is now a short pointer to
`skills/qa-evidence/output-paths.md`, so the command ends below its BUDGET-004 baseline.

vc-test switches to `--from-strategy` and requires `vc-fix >=0.17.0` in P2-5.


## A component is compared with its reference — `vc-frontend` `0.3.0` — 2026-10-26

**Added — `visual/design.mjs`** (ai-tools: `npm run visual:design`). It compares the same component in two places at
once: the reference (Storybook, or a design-system build) and the one under review (prod, QA, a fork's preview). Per
component it judges anatomy, box, spacing, typography, colour (CIEDE2000), borders, shadows and the element's own
pixels against the `design-review` acceptance catalog's tolerances. It sorts each difference into P2 / P3 / `theme`.
A colour, font or radius difference that the same theme token names on both sides is `theme`, not a defect, and
the differing tokens are listed for confirmation. A run where a page did not load, or one side matched nothing,
is `INCONCLUSIVE` with exit 2 (VCST-6534).

## Host-governed projects — `vc-test` `0.6.0` — 2026-10-26

`/vc-test:ticket-context` now builds its bundle on a host-governed project, whose tracker and code host are reachable
only through the host plugin's MCP servers (vc-test spec U22, U23, B9; plan P1d-3b).

**Added — `prepare --raw` and the pass loop.** A governed profile without `--raw` prints `host-governed` with the
raw folder and the mapped servers (exit 4). With `--raw`, every read is answered from that folder, one file per
request, holding what the bridge command would have printed. A pass with unanswered reads writes `requests.json`
and ends `needs-fetch` (exit 5); eight passes at most. The connectors, the inventory and the bundle do not know
which route ran; a finished `prepare.json` says `fetched_via: "host"`.

**Added — the `fetch` agent.** It answers one pass through the role's server (`governance.servers.tracker`,
`codeHost`, `github`), read tools only, writes only answer files, and returns one count line, so the orchestrator
never reads ticket or PR content. A read a server has no tool for is answered `missing` and becomes a gap with the
bridge's reason. `fetch-catalog.json` tells it the shape each bridge command prints.

**Changed — a host route that cannot list Jira's fields goes on.** The Atlassian MCP has no site-wide field list; on
a host route that is gap `ac_fields` / `connector-unavailable` (ACs come from the description and comments) and
the issue read decides whether the tracker can be read.

**Fixed — a JQL search keeps at most `maxResults` issues** whatever the transport returns (a host's server may page
through everything; Jira itself already caps).

**Contained.** One run, one raw folder: `prepare` without `--raw` empties it and every end of the run removes it,
so a later run never reuses old answers or an old pass count. It lies in the ticket's cache only when git ignores
that, else in tmp. A missing answer is a closed reason (`no-tool`, `not-found`, `denied`, `binary`, `error`)
with a detail of at most 120 characters; the agent's words are never parsed. `prepare` prints each role's tool-name
prefixes, so a server the host plugin ships (`mcp__plugin_<plugin>_<server>__`) is found too.

**Known limit.** `fetch` cannot name an unknown server's tools, so it inherits Read, Write and every connected MCP
server's tools, write tools included; every shell, messaging, publishing and scheduling tool is disallowed.
Read-only, the mapped servers only and the raw folder only rest on its brief. Accepted for the preview; a hook that
enforces them is P5's.

## A merge into a theme fork is checked pixel by pixel — `vc-frontend` `0.2.0` — 2026-10-26

**Added — the visual check in `/vc-frontend:merge-upstream` (step 7).** The fork owns how it looks, so the skill
now compares the fork before the merge (`M^1`) with the merge (`M`): the fork's Storybook, and its pages with the
API answers replayed from one recording so both sides render the same data. A fork component, its theme or a
ui-kit component the fork restyles that moved without the brief accepting it is a regression, fixed before the
push. The procedure is `skills/merge-upstream/visual.md` (VCST-6534).

**Added — the PIXEL engine ships in the plugin** (`visual/`). `setup.mjs` installs its three packages (Playwright,
pixelmatch, pngjs) once into the fork's `node_modules/.cache/vc-frontend-visual`, never into its `package.json`;
`--with-browser` also downloads Chromium. ai-tools' `npm run visual:*` now runs these same files, and the
TypeScript copies under `scripts/visual/` are gone.

**Fixed (review) — packages resolve from the project.** `lib.mjs` resolved a package from its own folder, which in an
install is the plugin cache, so a fork that already had them still exited 2. It now resolves from the cache
`setup.mjs` fills (the pins, so Playwright matches the Chromium it downloaded), then the project root (git toplevel,
else the working directory), then its own folder, and imports the path as a file URL.
`setup.mjs` writes the pins as the cache folder's own `dependencies`: a second run no longer prunes what the first
installed, and an installed version other than its pin is reinstalled.

## A visual risk names the instrument that decides it — `vc-test` `0.5.0` — 2026-10-26

**Changed — the strategy gate (clause 4).** A risk with technique `VISUAL` now names its instrument:
`VISUAL:PIXEL`, `VISUAL:DESIGN`, `VISUAL:PROBE` or `VISUAL:CONTENT`, chosen by `.claude/skills/qa-test/visual-axis.md`
§2a (VCST-6534); several are one token, comma-separated: `VISUAL:DESIGN,PIXEL` (`floors.md` §VISUAL). A bare
`VISUAL`, beside a named one too, fails the gate: it was a "look at it" row that decided nothing. Clauses 4 and 6 read
the technique cell's leading token list the same way, case-insensitively, so prose ("FLOW (not VISUAL)") is no token.
A strategy written before this release that uses a bare `VISUAL` fails a re-check until its technique names an
instrument.

**Changed — F8 takes `PIXEL` on an existing surface (clause 6).** When the change modifies a ui-kit file, a risk
whose technique names `PIXEL` is required. Such a change moves components the ticket never names: in the
2026-10-23 spike, two 2 px CSS edits changed stories in 14 components. A ui-kit file the PR only adds is a new
surface with no base build, so F8 asks the rest but not `PIXEL`; the bundle's PR entries now carry `added` (from the
files API) for that.

**Added — `PIXEL` in `/vc-test:qa-ticket`, as its own item.** The orchestrator runs each `PIXEL` risk itself, whatever
the Visual lane row says, with the vc-frontend plugin's `visual/` engine on a front checkout (the project root or a
`.fix-workspace/` clone whose origin is the PR's repo) against the PR's base ref, running the engine's setup and the
base/head builds from that checkout. Every risk gets a `PIX-<m>` row in its own `scenarios/pixel.rows.md` (the Visual
lane keeps `visual.rows.md`, so the two never write one file in one wave): `FAIL`, `PASS`, or `BLOCKED — <which>`
when the engine, the checkout, setup or a build fails. `scenario-rows.mjs merge` takes `pixel` and skips a row whose
id the checklist already holds, so merging after a later wave never duplicates it.

**Fixed (review) — the gate.** A Lane reading `SKIP — not available in this install` takes no browser slot (clause
8); a backticked `` `VISUAL` `` is still a bare VISUAL, and `VISUAL:DESIGN PIXEL` (no comma) fails clause 4 instead
of dropping `PIXEL`; the 6s message tells an unprobed `pixel` from an install that can run it.

**Added — `PIXEL` in the capabilities.** `capabilities.json` `pixel` names the engine and the front checkouts found.
With `--capabilities`, an install without one keeps F8's `PIXEL` risk with its Lane reading
`SKIP — not available in this install: <capability>`, and Out of scope names `PIXEL` (clause 6s).

## The #540 review fixes — `vc-test` `0.4.1` — 2026-10-26

Fixes from an independent review of 0.4.0 (#540).

**Fixed — the verifier's oracle agreed with the gate.** `strategy-verifier` takes `qa-test-strategy` §Gate as its only
criteria, and clause 6 still said "nothing a fired floor requires is `SKIP`" and 6b "exploratory runs", so it would
reject the `SKIP — not available in this install: <capability>` row the script accepts. §Gate now lists clause **6s**
and names it as the one exception in 6 and 6b.

**Fixed — 6b names its SKIP too.** With F1 not fired but a High/Critical risk in the register, an
`Exploratory | SKIP — not available…` row passed with Out of scope silent. It now needs Out of scope to name it (6s),
reported once whichever clause reaches the row first.

**Fixed — unprobed is not unavailable.** A capability counts as missing only when `capabilities.json` says so: a lane
when the file lists the MCP servers it was given (`mcp`, written only when `capabilities.mjs` got `--mcp`) and none is
a browser lane (a name containing `playwright`) or Chrome DevTools; a script when `scripts.<name>` is `false`. A file
of `{}`, or a run without `--mcp`, no longer lets F1/F2/F3/F8/F12's rows read SKIP, and a Playwright server named
outside the four known lanes counts. A capabilities file that is `null`, a list, or has a malformed `mcp`/`scripts`
exits 2 from `floors.mjs` and `check-strategy.mjs`, like any malformed input.

**Fixed — F5 is not skipped on a domain doubt `tc:scope` could have settled.** A `known.domain` or dropped-observable
gap skipped F5 whenever `regression-select` was missing; it now stays doubt unless `tc:scope` is missing as well.

**Fixed — `deployed.json` is read only when it belongs to this check.** `redeploy` accepted a file written after the
cached bundle's fetch, i.e. an earlier round's; it now reads only a file written after the redeploy began. And with
no counted PR (`chain_deployed` NONE), a `deployed.json` line no longer blocks the run.

**Corrected — F6 without `deploy:pr`.** 0.4.0 said that, without `deploy:pr`, the deployment blockers come from
`deployed.json` written by `deployed.mjs --expect`. No step writes that file: the expect list (the versions each PR
builds) has no source without `deploy:pr`. So on such a project every counted PR is `DEPLOYMENT UNKNOWN`, F6 does
not fire, and the run proceeds as "deployment unverified". The reader stays; its producer is deferred to P2.

Without `--capabilities`, `floors.mjs` and `check-strategy.mjs` still give 0.3.1's output (checked on the seven saved
bundles and two saved strategies).

## Unavailable is not doubt — the floors read what the install can run — `vc-test` `0.4.0` — 2026-10-26

P1d-3a of the `vc-test` plan (`docs/superpowers/plans/2026-10-26-vc-test-p1d3a-capabilities.md`, spec §5.2, §5.3).

**Added — capabilities.** `capabilities.json` names the repository scripts `/vc-test:ticket-context` and the floors
lean on (`scripts`: deploy-pr, preflight, domain-check, bl-extract, regression-select, tc-scope, schema-refresh).

**Changed — the floors and the gate, with `--capabilities`.** F5 that would fire only on doubt because the project
declares no regression corpus is `skipped`, and named on the Floors line and in Out of scope. A fired floor whose row
the install cannot run (Exploratory without a browser lane, the Visual lane without Chrome DevTools) stays fired; that
row may read `SKIP — not available in this install: <capability>` when Out of scope names it (clause 6s). A lookup that
ran and failed is still doubt. Without the flag, floors and gate are 0.3.1's; `/vc-test:qa-ticket` passes it.

**Changed — the sources of F2 and F6.** `/vc-test:ticket-context` reads a domain map from the project knowledge store
(`<store>/domain/<slug>.md`) before it asks `domain:check`. Without `deploy:pr`, the deployment blockers come from
this ticket's `deployed.json` (written by `deployed.mjs --expect` after this run's prepare; an older file is ignored): NOT DEPLOYED stays NOT DEPLOYED, UNKNOWN stays UNKNOWN.

## `/vc-fix:qa-bug` fills the Jira Bug's own fields, links it, and decides Need hotfixes by code — `vc-fix` `0.16.0` — 2026-10-26

**Added — the Jira Bug's fields (`knowledge/execution/jira-bug-fields.md`).** Step 5 discovers the Bug type's fields from
the issue-type metadata (no field id in the plugin) and fills Steps to reproduce, Expected result, Actual result,
Environment, Error message and the components fields when the project has them; the Description keeps the context
only. Assignee, Sprint, QA engineer, Fix versions and Parent are left alone. Each screenshot goes inside the field it
proves (Actual / Expected / Steps), and every rich-text field is sent as lists with bold labels and `code` values,
verified from `renderedFields`. Checked on VCST-6500: three images render inside Actual result.

**Added — Need hotfixes, by code.** On VirtoCommerce's own tracker — `tracker-ops.md` §2a now defines it as a Jira
profile with `operator: "virto-engineer"` and `projectType: "platform"`, the same test as the origin labels — the flag
is set when the defect's code is in either of the two latest stable bundles (the two highest `vN` in
`vc-modules/bundles`, compared as numbers), whatever the priority, and never from a stand.

**Changed — the Bug is created with the Atlassian MCP.** The origin-label hook checks only the MCP create, so the bridge
`jira request` POST is used only without the MCP, carries the labels itself, and the labels are read back after the create. The option is set by id (VC's value reads `" true"`), and one Environment line names the bundles and the anchor.

**Added — three arguments.** `--evidence <dir>` reads a `/qa-investigate` package instead of reproducing again;
`--link <KEY>[:type]` relates the bug to a ticket; `--confirmed` carries a caller's yes so Step 5 does not ask per
bug. Step 5 also searches the tracker for duplicates before asking (§5): a real duplicate stops and asks before
anything is written to that ticket, and `--confirmed` never covers it. `/qa-run` step 6 passes all three once #469
lands.

**Moved.** The Jira screenshot recipe (upload → Media-Services UUID → ADF `mediaSingle` → render check) moved from
`commands/qa-bug.md` Step 5 to `jira-bug-fields.md` §3, so the command stays under its BUDGET-004 baseline.

## An Azure Boards ticket reaches the gated bundle — `vc-test` `0.3.1` — 2026-10-26

**Fixed — the Azure Boards tracker address.** `/vc-test:ticket-context` read the tracker address only from
`tracker.baseUrl`, which `/project-init` writes for Jira alone, so every Azure Boards prepare stopped with
`no-tracker`. On an Azure Boards tracker it now reads `tracker.azure.apiBase`, else
`https://dev.azure.com/<tracker.azure.organization>/<tracker.azure.project>`.

**Fixed — numeric ticket keys in the bundle and change map.** `bundle.schema.json` (`ticket`, `benchmark.hide[]`)
and `change-map.schema.json` (`ticket`) accepted only `ABC-123`, so `check` and `finish` failed on every Azure
Boards work item id. They now accept a work item id too.

**Fixed — what an Azure Boards work item carries.** The description is the type's rich-text form fields in form
order (`tracker.formLayout`; without one, Description, Repro Steps and System Info), so a Bug keeps its Repro
Steps. An image pasted into a field or comment is read as an attachment (it is stored as one but is not an
`AttachedFile` link), dated by its comment for the blind cut. A Task's parent story is read as a linked issue, as a
Jira sub-task's is. A linked issue's parent title is no longer fetched.

**Fixed — the Azure Repos diff.** Files are read until the diff passes `CAPS.diffBytes` (what the bundle keeps);
the rest is an `over-cap` gap. A refused token stops the diff at once instead of failing each file in turn; a file
whose path the disk cannot hold is one `no patch` file, not the whole diff; no `git` on `PATH` is `tool-missing`.

**Changed — GitHub search on an Azure Boards tracker.** The cross-link token (`AB#967`) is searched only in the
client's own GitHub org, never the upstream's; on Azure Repos nothing is searched (plan Task 7). GitHub PRs a ticket
names are still read.

**Fixed — smaller.** `check` and `finish` load the env `prepare` resolved, so the secret scan uses the same secrets.
A refusal on the first tracker read is a `no-tracker` JSON status, not a stack line. `governance.secrets: "host"`
is host-governed (exit 4) before any read, as the bridge already treated it. A gap's detail keeps a failed request's
status and path, never the tracker's response body. On Linux and macOS a timed-out launch kills the bridge's process
group, so the token-holding tool stops too (on Windows it already did). A killed run's bridge temp files and Azure
diff dirs are swept after 24 h like its run dir. A bug report counts as prior art for an Azure Boards id only in a
work-item form (`AB#967`, `#967`, "work item 967", a `_workitems/edit/967` URL), not any `967` in its text.

## `/vc-test:ticket-context` reads Jira, GitHub, Azure Boards and Azure Repos through `$VC_RUN` — `vc-test` `0.3.0` — 2026-10-26

P1d-2 of the `vc-test` plan (`docs/superpowers/plans/2026-10-26-vc-test-p1d2-connectors.md`). Needs `vc-fix` ≥ 0.15.0.

**Changed — no token in `/vc-test:ticket-context`'s process (spec U20).** Every tracker and code-host read is one
`node "$VC_RUN" jira|gh|ado …` launch; the in-process Jira and GitHub clients and the credential helpers are gone.
Jira and GitHub behave as before: VCST-5097 and a blind VCST-5904 prepare give the same `prepare.json` and per-PR
files as 0.2.2 at the same moment. The cost is the launches: VCST-5097 makes 40 and takes 26 s instead of 15 s.

**Added — Azure.** `project-profile.json` picks the connector (`tracker.kind`, `vcs.clientHost`). An Azure Boards
work item is read into the issue shape the bundle step already reads (fields, the AC field, comments, attachments,
parent, children, links, hyperlinks); "done" comes only from the profile's role states. On Azure Repos the client's
PRs are the work item's own pull-request links, or Azure PR URLs a ticket names; each is read with its changes,
review threads and a diff built locally (`git diff --no-index` of each file at the merge base and the source
commit). PR statuses are not read yet. Checked against recorded responses; live Azure comes with P5.

**Changed — stops.** No profile, or one naming no `upstream.org` ⇒ `no-profile` (exit 3): the `VirtoCommerce` and
`vcst` defaults are gone (U19; with no env bound, the profile's one declared test env is used, then still `vcst`).
`VC_RUN` unset ⇒ `no-tracker` (exit 3). A host-governed project ⇒ `host-governed` (exit 4) before any read, until
P1d-3. On an Azure Boards tracker GitHub is searched for the profile's cross-link token + id (`AB#967`).

## One plugin installed in several scopes is not a duplicate — `vc-init` `0.5.1` — 2026-10-26

**Fixed: a false `Plugin installs` WARN.** `claude plugin list` prints one row per install on the machine: the
user's, and one per folder that has a project or local install (a project's `.claude/settings.json` enables
the plugin, and every checkout or worktree is its own folder). verify-access counted those rows, so one
plugin installed for the user and for two folders read as enabled three times. It now counts only the rows
that load in this folder (enabled, and machine-wide or recorded for this folder) and distinct ids among them
(`duplicateInstalls`): an old `@vc-tools` copy installed for another folder no longer warns here. "This
folder" is the one Claude Code runs in (`CLAUDE_PROJECT_DIR`, else the cwd), not `VC_FIX_HOME`.

**Fixed: the uninstall hint names every copy and its scope.** `claude plugin uninstall` without `--scope`
removes only the user's install; the hint now lists each copy of the old id as a command to paste
(`--scope user|project|local`) and, for a project or local copy, the folder to run it in.

## The benchmark tooling is gone — `vc-test` `0.2.2` — 2026-10-26

**Removed.** P0 closed without its benchmark run (spec U69), and nothing else needs the tooling:
`lib/benchmark.mjs`, `lib/bench-aside.mjs`, `briefs/blind.md`, `benchmarks/VCST-5904.json` and
`/vc-test:qa-ticket --benchmark`, with the `CUTOFF` and `BENCHMARK` rules in the briefs and the verdict's
`## Benchmark` section. `keep-prepare`, which every run uses, moved to `lib/keep-prepare.mjs` unchanged (step 1 of
`qa-ticket` now calls it there). `/vc-test:ticket-context --before`/`--hide` stays: it still reads a ticket as it was
at an instant.

## `jira confluence-page` — the Confluence read the vc-test connector makes — `vc-fix` `0.15.0` — 2026-10-26

**Added.** `node "$VC_RUN" jira confluence-page --id <digits>` prints the raw page object of
`GET /wiki/api/v2/pages/<id>?body-format=storage`. `/vc-test:ticket-context` reads a page the ticket links, and
P1d-2 moves that read behind the bridge (the P1d-2 connectors plan, Task 1, on branch `claude/vc-test-p1d2-plan`).
`request` still admits only `/rest/…`. The new path rule is `safeWikiPath`: a page by numeric id, GET only, on the
same pinned `tracker.baseUrl` origin, and a redirect is refused rather than followed. A non-numeric `--id` is
refused before any request. A 401/403 from Confluence says Confluence refused the account, not that the Jira token
is bad.

## A blind `/vc-test:ticket-context` hides PR review comments after the cutoff — `vc-test` `0.2.1` — 2026-10-26

**Fixed.** `--before` already hid ticket comments, linked issues and PRs created after the cutoff. A PR it kept
still had its review comments read as they are today, so a benchmark run could see reviewers discussing the bugs
it is meant to find. `collectPr` now keeps only the comments posted by the cutoff, records how many it hid in
`reviews.json` as `hidden_after_cutoff`, and does not read thread resolution, which only exists as today's state
(`unresolved_threads: null`). The PR body, diff and CI are still read as they are now, and the bundle still lists
them as not blinded.

## /ticket-context and /qa-test-strategy are vc-test's — `vc-test` `0.2.0`, catalog `0.15.0` — 2026-10-26

P1d-1 of the `vc-test` plan (`docs/superpowers/plans/2026-10-26-vc-test-p1d1-move.md`). Behaviour is unchanged: the
deterministic `prepare` on VCST-5097 and the strategy gate on a saved strategy give the same output before and
after the move. The one difference is the cache key's skill fingerprint, which changes when the skill's own files
change, as designed.

**Moved:** `/ticket-context` and `ticket-context-analyst`, and `/qa-test-strategy` with its template, now live in
`plugins/vc-test/`. Git keeps their history. Nothing of them remains under `.claude/`.

**Still repository-bound, as before the move:** `/vc-test:qa-test-strategy` links to this repository's technique
vocabulary, risk framework, data rules and qa-test files (P2 moves them), and `/vc-test:ticket-context` calls repository
scripts (P1d-3). Outside an `ai-tools` checkout they are not usable yet.

**Added: `vc-test:strategy-verifier`.** A read-only agent that `/vc-test:qa-test-strategy` dispatches on a Critical
risk. It is cut from `qa-lead-orchestrator`'s Verifier Mode, which keeps `/qa-test`'s own per-step gates until P4.

**Changed:**
- `/qa-test-fast` calls `/vc-test:ticket-context` and `/vc-test:qa-test-strategy`, and stops with an install hint when vc-test is missing.
- vc-test is enabled in the tracked `.claude/settings.json`, and the onboarding prerequisites name it.
- `ticket-context` loads the plugin's own copy of the env loader.

## `vc-init` `0.5.0`, `vc-fix` `0.14.1`: a host is found by its shape, and guest mode reads what its own setup left — 2026-10-26

**Fixed: detection no longer turns other projects into guests.** `detectHost` counted any install record of a
known host plugin, so a client governance plugin installed for one folder (`--scope project`) made
`/project-init` offer guest mode in every Virto checkout on the same machine.

**Changed: no host is named in the plugins any more.** The `HOSTS` registry is gone. A candidate host is a
plugin bound to the folder — installed for it with project or local scope, or enabled in its own
`.claude/settings*.json` — that is not one of ours and ships MCP servers and a `SessionStart` hook; a plugin
installed for the whole machine is only offered, never picked. The profile records it by plugin id
(`<plugin>@<marketplace>`); `--governance` takes one.

**Changed: the host sets the person up, vc-init sets the project up.** The host's own setup command (its skill
or command named for setup / init / onboarding) owns the role, the sign-in, its secrets and which of its
servers stay on; vc-init never runs or repeats it. `detect-governance.mjs` prints the host's `state`
(`lib/host-adapter.mjs`, read-only): whether that setup ran here (no role has two servers on), each server
that is on and the role it fills — by the MCP package it launches, through a wrapper when the plugin declares
one — and the test-user password slots its browser servers launch with (`<ENV>_<SLOT>_PASSWORD` from a secret
reference). Not set up ⇒ `/project-init` stops with the host's command. The code host is never inferred.

**Added: test users on the host's password slots.** `governance` gains `websiteAuth` (`host-secrets` |
`manual-operator`) and `envs` (`.env.<env>` → host website env); gen-profile takes `--gov-website-auth` and
`--gov-envs`, and a re-run with the same host keeps the confirmed servers and the env map. `add-user` offers
the host's free slots, writes the login and a one-line note to `.env.<env>` and hands the operator the way to
store the slot's secret (the wrapper's own `set` verb when its usage offers one); no built-in `ADMIN` /
`USER_EMAIL` and no password placeholder is written on such a project. `verify-access` checks that the
host's setup ran here, that the profile names the servers that are on, and every env's mapping and test
users. vc-fix's `host-governance.md` says how an agent signs in: the login as text, the password by the
slot's NAME, or by hand when `manual-operator`.

**Changed: the interview asks once, and never what the host already says.** On a host-governed project
`state.facts` holds what the host's own files declare — the tracker kind, the Azure DevOps organization (the
tracker server's argument) and project (the host's marketplace URL), the code host kind, the website
environments — and the skill shows them with their source instead of asking. What is left is asked in
`AskUserQuestion` rounds (choices, URLs, then each account, admins first), then one hand-off table of files, fields and the
password commands. Every test-user password goes to the host's slots there. The profile is recorded as a client
project that files nothing upstream; `.env.*` is gitignored and the env headers no longer speak of vc-secrets;
assert-profile does not grade the scans a guest skips; next-steps offers no `/qa-fix` without a code host. In
a normal project the same shape applies (§2e: `AskUserQuestion` rounds for every non-secret value and login, §3d a
filled-fields table), and an admin password goes to vc-secrets only — `--admin-passwords env-local` is refused;
a storefront user's still goes where the operator chooses.

**Added: code access is probed, and readable code is scanned like the normal flow.** A host's
documentation is not the person's rights: `/project-init` calls the tracker server's list-repositories
tool, and when it answers the repos are scanned through the host's server — `discover-repos.mjs
--listing-json` takes the listing the skill read, reports `needs-files` (root `package.json` of each
storefront candidate, `module.manifest` ids of each module repo) until it has them, and classifies them as
it always does. `governance.codeAccess` (`none` | `read` | `write`) records the result: with `read` the
client repos carry `access: "read"` and no PR plan, vc-fix reads code for the root cause and opens no PR, and
next-steps offers `/qa-fix` only with `write`. A `--gov-<role>` flag on a day-2 gen-profile run now
changes that role.

**Changed: every interview answer is an `AskUserQuestion` form.** Choices are options; typed values — URLs,
logins, account notes — are the questions' Other answers, at most four questions per call: the URLs, how many
accounts, then each account (login and a one-line note), admins first. No form in the chat and no file to fill.

**Fixed: an install for the folder that its settings no longer switch on is reported `inactive`** — Claude
Code does not load it, so detection no longer treats it as the host.

**Changed: vc-init installs on its own.** The README and the install lines name `/plugin install
vc-init@ai-tools` (it pulls in vc-secrets), and the onboarding text names no particular plugin: every plugin
that reads the profile is treated alike. `verify-access` drops its `Plugin root` row, which failed whenever
vc-fix was not installed; a plugin that is not there is already reported by next-steps, and the
self-diagnostics marker is skipped without it.

**Fixed: a git-tracked `.env.<env>` keeps its tracker keys.** Moving the project keys (`JIRA_*`,
`ADO_ORG`/`ADO_PROJECT`, `CLIENT_REPO_ORG`) into `.env.local` used to delete them from every env file,
including one the team commits, so a teammate without a `.env.local` lost the Jira connection on the next
commit. A key a tracked file holds now stays in the env files and is not copied into `.env.local` either (a
copy would win at runtime and go stale when the team changes the shared value): scaffold-env and
normalize-env say `left in the git-tracked env files …`, a new env file gets the key with the shared value
(never an empty `.env.local` placeholder that would blank it), write-env refuses a different value, and a
`.env.local` line that overrides it is reported. Untracked
env files are cleaned as before. On a host-governed project gen-profile warns about every env file git still
tracks (the `.env.*` ignore does not untrack it), and add-user refuses to write a login into one.

**Fixed (review of this PR).** verify-access warns when one plugin of this marketplace is enabled under both
`@ai-tools` and the old `@vc-tools` (two collectors), on a host-governed project too, without requiring any plugin; reports a test user whose
host slot is gone instead of dropping it; a GitHub code-host server no longer reads as the wrong kind. A
host listing must name its org, and for Azure Repos its project (no `undefined` URLs, no stray `ADO_*`), its
storefront `localVerify` no longer names `USER_EMAIL` / `USER_PASSWORD`, and write-env's new env files carry
the same header as scaffold-env's (local on a host-governed project).
The `.gitignore` blocks /project-init appends are titled `vc-init (/project-init)`, not `vc-fix`.

**Verified.** On a machine with a client governance plugin installed for one folder and its setup already run
there: no candidate for this repository or its parent folder; the folder's plugin found in any letter case,
its work-items, test-management, telemetry and three browser servers classified by package, its setup
command found, 10 slots on two environments, the store command read from the wrapper's usage. A sandbox
project went through gen-profile → scaffold-env → scaffold-secrets → add-user → reconcile → verify-access in
both states (setup not run / run). 3912 unit tests and the vc-init bridge tests pass.

## vc-test in the marketplace, as a preview — `vc-test` `0.1.0`, catalog `0.14.0` — 2026-10-26

The third of four P1 plans (`docs/superpowers/plans/2026-10-26-vc-test-p1c-plugin.md`). `vc-test` is now listed,
with `defaultEnabled: false`. Its QA command still needs an `ai-tools` checkout until P1d.

**Added:**
- **`/vc-test:init`.** It writes the profile's `test` block through `vc-init`'s writer: which environments a run may write to, each with its declared `BACK_URL`, plus the script roots and the knowledge store. It lists missing accounts with their `/project-init --add-user` command, and never touches a password.
- **A read-only profile loader.** A missing profile is a STOP.
- **The full capabilities probe.** A stand is writable only by declaration, and only when `BACK_URL` is the declared stand.
- **`deployed.mjs` (F6).** It reads module, platform and theme versions from the stand. A side it cannot read is UNKNOWN, never "not deployed".
- **`knowledge-store.mjs`, with committed tests.** A client project never writes to the platform store.
- **The pinned Playwright config** the `vc-init` runner uses.

**Changed:**
- `CLAUDE.md`, `when-to-write-a-test.md` and the unit-test workflow name the knowledge store's committed tests as an exception (spec U10).
- The plugin carries its own copy of the env loader instead of importing the repository's.

## The runner starts an allowlisted vc-test script — `vc-init` `0.4.1` — 2026-10-26

Part of the third P1 plan for `vc-test` (`docs/superpowers/plans/2026-10-26-vc-test-p1c-plugin.md`).

**Added: `node "$VC_RUN" runner plugin <name> [args…]`.** It starts one of vc-test's own scripts with the current
env's test-user passwords and never a token, so F6 can log in as the admin to read the stand's module versions.
- **Names, never paths.** The name must be in `RUNNER_PLUGIN_SCRIPTS`; v1 has only `deployed`. This is the same pattern as `onboard`'s allowlist.
- **The file comes from the vc-test install,** the trusted one on the inner side, so it needs no `scriptRoots`.
- **The env check still applies:** only an env the profile's `test` block lists.

## The tracker CLIs read what a connector needs — `vc-fix` `0.14.0` — 2026-10-26

The second of four P1 plans for the `vc-test` plugin (`docs/superpowers/plans/2026-10-26-vc-test-p1b-vc-fix-reads.md`).
These are new read commands in `qa-fix-routing/jira.mjs` and `ado.mjs`, so that one `$VC_RUN` call fetches what
`/ticket-context` reads with its own tokens today. Every one is a GET and prints the tracker's own objects
unshaped. `vc-init`, `vc-perf` and `vc-secrets` are unchanged, and the bridge admits the new names as it is.

**Added, `jira.mjs`:**
- `comments`: every page in one launch, or the newest N.
- `download`: an attachment's bytes to a file.
- `dev-prs`: the PR URLs in the issue's development panel.

**Added, `ado.mjs`:**
- `comments`: follows `continuationToken`.
- `download-attachment`: takes the GUID of an `AttachedFile` relation, never a URL.
- Azure Repos PR reads: `get-pr`, `pr-iterations`, `pr-changes` (paged) and `pr-threads`.
- `get-file --commit <sha>`.

**Added: `raw-out.mjs`.** A download from a token-holding CLI is written only inside `<outputRoot>/.vc-fix/`. The
path is checked after resolving links and before any request. The bytes go to a fresh file that is renamed into
place, so a link already at the target is never written through. A download is cut at `--max-bytes` (default
25 MiB), and a cut download leaves no file. No new command can hang: a JSON read times out after 30 s and a
download, body included, after 120 s. Paging stops on a page with nothing new. Azure comments come oldest first,
like Jira's, and `--newest` reverses that. `pr-changes` follows Azure's `nextSkip`.

## What vc-test needs from onboarding — `vc-init` `0.4.0` — 2026-10-26

The first of four P1 plans for the `vc-test` plugin (`docs/superpowers/plans/2026-10-26-vc-test-p1a-vc-init.md`).
`vc-fix` gains only the matching profile default; `vc-perf` and `vc-secrets` are unchanged.

**Added: a `test` block in `project-profile.json`.** `vc-test`'s own open map, kept wholesale like `perf`:
`environments` (env → `{ writable }`), `scriptRoots` and `knowledgeStore`. `profile-set.mjs --merge 'test=<json>'`
writes it, and a `/project-init` re-run keeps it.

**Added: one pinned GraphQL read through the bridge.** `node "$VC_RUN" gh api graphql` is still refused, except
for a document byte-equal to the review-thread query `/ticket-context` reads, with only its variables. A
mutation, another query, a header, an input file, or a field value read from a file (`@…`) stays refused.

**Added: the `runner` bridge tool.** `node "$VC_RUN" runner playwright <spec…>` and `runner node <script> [args…]`
run `vc-test`'s `.spec` files and check scripts with the current env's test-user passwords and never a token. It
runs only for an environment the `test` block lists, and only on files inside its `scriptRoots`, checked after
resolving links. The argv is fixed and Playwright uses `vc-test`'s pinned config. Output is redacted. With the
passwords in vc-secrets it runs as the new task `vc-init-runner.<env>`, which `write-secrets-decl.mjs` declares
beside each password env. Re-run `/project-init --check` and `vc-secrets trust` to pick it up.

## An env's files can live outside the repo; a stand can use one master password — `vc-fix` `0.13.0` — 2026-10-21

Every ticket now runs on its own stand, and dedicated cloud stands are replacing the shared ones. A stand that
belongs to one ticket or one machine no longer needs a file in the repo, and every test account on it can sign
in with one password. `vc-init`, `vc-perf` and `vc-secrets` are unchanged.

**Added: env files in dedicated folders (VCST-6350).** `QA_ENV_PATH` in `.env.local` lists folders,
`;`-separated, the first winning, with `QA_OUTPUT_DIR`'s placeholders: `<ticket>` (the run's ticket),
`<env>` and `<sprint>`. Each folder may hold `.env.<env>` and `.env.playwright.<env>`, and a file there beats the
repo's key by key, `KEY_<ENV>` pins included. A ticket's folder holds its own stands (`vcst_6314`) and may
override a shared env for that ticket's runs. `env:use`, `run:use`, `/preflight --env` and `deploy:pr` accept
those envs. `QA_TICKET=<KEY>` in the environment names the ticket and beats a session's bound run, as `TEST_ENV`
beats the env binding: `run:use` refuses another ticket while it is set. A ticket run with no env argument binds
the ticket's own stand when its folder defines exactly one env the repo does not. An override of a repo env never
moves that stand: the loader warns when it changes the env's `BACK_URL`, `FRONT_URL` or `ENV_RISK`, and deploy
reads a repo env from the repo's files only. A session bound to an env no file defines any more stops every loader
with an error instead of running on `.env.local`'s stand; `run:use --clear` removes such a binding with the run.

**Added: master stands.** `PASSWORDS=master` in a stand's env file makes every test-account password
variable resolve to `MASTER_PASSWORD` from `.env.playwright.master`, so the seeders set it. The platform admin's
`ADMIN_PASSWORD` is one of them: the stand's admin must use the master password too. Only the stand's own
env file counts: the root `.env.<env>` for a repo env, else its `QA_ENV_PATH` file, and never on an
`ENV_RISK=production` stand. A `PASSWORDS` line in
`.env.local`, or a ticket folder's override of a repo env, is ignored with a warning, and one in the process
environment (inherited, or passed by CI) is ignored too: seeding would reset a shared stand's accounts to the master
password. With no `.env.playwright.master` a master stand's test-account passwords are unset, never another
stand's. Browser lanes then type `MASTER_PASSWORD` in every password field.
`secrets:sync:all` copies it into `.env.playwright.all` as one stable line, so a new master stand needs no re-sync
and no MCP reconnect; the single-env `secrets:sync` writes it only for a master stand, keeps an earlier value only
from a file generated for the same env, and never carries a copy of the master password to another stand.
`enforce-secret-token` blocks the master password (`MASTER_PASSWORD`, or any name holding a copy of it) in a session
whose stand did not opt in, that nothing chose or that it cannot resolve, a copy older than the master file, and any name from a single-env
`--secrets` file generated for another env. It now guards every `playwright-*` lane (`playwright-mobile` was missed).

**Changed:**
- One loader: `scripts/lib/env-layers.mjs` holds the order. config.js, `load-env.mjs`, the seeders, the GraphQL
  and layout runners, deploy and the ticket-context skill apply it, and the plugin has a byte-identical copy.
  The "no `.env.<env>`" warning moved from the resolver to the loader.
- `secrets:sync:all` reads every ticket's folder and writes atomically. It refuses a name whose value differs
  between a shared env and a ticket's override of it.
- `/qa-deploy-pr` refuses an env whose `BACK_URL` is on this machine (localhost, a loopback or unspecified address in
  IPv4 or IPv6 form, a Docker `*.docker.internal` name), and reads a dedicated cloud stand's
  `DEPLOY_BRANCH` and `BACK_URL` from its own files.
- `/preflight` on a local stand reports `declared` as `local stand` instead of an UNKNOWN that asked for a
  `GIT_TOKEN`. `deployed` and `--expect` read the stand's build as before, and a missing build no longer advises
  `/qa-deploy-pr`.
- The ticket-context skill imports the loader at run time: an install without `scripts/lib/env-layers.mjs` reads
  the root's files as before and reports a GAP instead of failing to start. It loads the env with the ticket it
  analyses, so its `deploy:pr` and `/preflight` children see that ticket's stands.

**Fixed:** the runners that let the environment win (`ci:regression`, `ci:monitor`, `deploy:pr`, `/preflight`)
took `.env.playwright.<env>` for the environment: the resolver had put it there as `KEY_<ENV>` first, so it beat a
CI `-e` value and a `.env.local` pin. They now resolve only the env's name and let the loader read that file.

**Changed (`vc-fix`):**
- The plugin's loader, `use-env.mjs` and `run-folder.mjs` find envs in the `QA_ENV_PATH` folders, and the env
  report names `MASTER_PASSWORD` on a master stand. Under the `$VC_RUN` bridge the loader reads the folders from
  `VC_FIX_HOME`'s `.env.local`, and the tokens the bridge injected still beat every file.

**Upgrade note.** Nothing has to change. Without `QA_ENV_PATH` every env comes from the repo as before. Without
`PASSWORDS=master` a stand keeps its own passwords. A master stand needs `.env.playwright.master`, then one
`npm run secrets:sync:all` and a reconnect of the `playwright-*` servers.

## `vc-init` `0.3.3`: the `$VC_RUN` bridge no longer takes `~/.claude` for a project — 2026-10-21

**Fixed.** `bridge/run.mjs` `findDeclarations` walked up from the cwd and stopped at the first
`.claude/vc-secrets*.json`, which for any undeclared folder under `$HOME` was the user-scope
`~/.claude/vc-secrets.json`, so the home directory became the project root: the inner side ran against the user's
own declaration instead of refusing. It now skips `~/.claude` exactly as vc-secrets' `configPaths` does. This was
the `run.test.mjs` failure on Windows machines with a user-level declaration (exit 69 instead of 64), where
`os.tmpdir()` sits inside the profile.

## `vc-frontend`: theme forks and storefront plugins — catalog `0.13.0`, `vc-frontend` `0.1.0` — 2026-10-21

**Added: the `vc-frontend` plugin** (`defaultEnabled: false`) with three skills: two for teams that keep a fork of
the storefront theme (vc-frontend-next, customer themes), one for a backend module that ships a storefront plugin. Its description and README say the skills can make mistakes
and every change needs human review.

- **`merge-upstream`** brings upstream `VirtoCommerce/vc-frontend` (its `dev` or a release tag) into the fork, or a
  redesign branch's own base into it. The fork keeps its markup, styles and tokens; upstream's behavior is carried
  into them. Every conflict is briefed before it is resolved; every upstream line is traced into the result; the
  ported code is covered by mutation-checked tests; the built app is smoke-tested with `vite preview`. The PR gets a
  QA checklist — an existing PR for the branch is updated rather than duplicated — and lands as a merge commit: the
  skill checks the repository settings, puts the warning at the top of the PR and confirms two parents after the
  merge. Each merge leaves a log in the fork's `upstream-merges/`, which the next merge reads before asking anything.
  Every `gh` call names its repository, because a bare `gh` in a clone with an `upstream` remote resolves to
  upstream. `git rerere` is on as a safety net for a merge that has to be redone; a leftover empty merge branch is
  recreated, one with work on it is left for the user to decide.
- **`port-upstream-to-fork`**, which `merge-upstream` calls after the merge. A merge delivers an upstream change only
  to the file upstream changed; when the fork renders its own component there, the change merges cleanly and reaches
  nobody. `fork-drift.mjs` builds the fork and upstream commits with the repository's own Vite config and compares
  Rollup's module graphs (name-level imports through barrels, tree-shaking, Sass partials) to list upstream code the
  fork no longer renders, render sites it dropped, and changes to files a committed `fork-map.json` says the fork
  replaced. The skill briefs each upstream commit as port / already / n/a / lost feature, ports the approved ones
  with a mutation-checked test, and keeps the map current.
- **`mf-new-plugin`** makes a backend module ship a storefront plugin (scenario S1a of vc-frontend's Module
  Federation docs). vc-frontend's `create:plugin --module` writes only new files; the skill edits the module's own
  `.csproj`, `module.manifest` and `.gitignore` after the user approves the diffs, copying versions only from what
  `check:plugin-module` prints. Its report says whether the sources are wired or the package is verified too
  (`--artifact`). It never commits, and reports CI without editing it, because module CI is updated centrally.

---

## Each run gets its own env and its own output folder — `vc-fix` `0.12.0` — 2026-10-21

Two runs can now go in parallel in one checkout, whether they test two tickets or one ticket on a local
stand and then a cloud one. Neither edits a shared file or writes the other's output. `vc-init`, `vc-perf`
and `vc-secrets` are unchanged.

**Added: the env is a command argument, bound to the session (#471).** `/qa-test VCST-6314 vcptcore_dev`,
and the same optional env on `/qa-test-fast`, `/qa-exploratory`, `/qa-deploy-pr` and
`/vc-fix:qa-verify-fix ticket <KEY> [<env>]`. Step 0 binds it into `.vc-fix/session-env/<session id>`
(`npm run env:use`; in the plugin, `scripts/env/use-env.mjs`). Every script the session and its subagents
run resolves `TEST_ENV`, then that binding, then `.env.test-env`, then `vcst`. `env:check` and the
`[config]` line name where the env came from.

**Added: per-env passwords and one `--secrets` file for every env (#471).** `.env.playwright.<env>` holds
one env's passwords, read as `KEY_<ENV>`. `npm run secrets:sync:all` writes `.env.playwright.all`, which holds
every env's names as `NAME_<ENV>`. `enforce-secret-token` and `/preflight` read the combined file.

**Added: one output folder per ticket and env (#472).** `QA_OUTPUT_DIR` in `.env.local` is a path template
with optional `<ticket>`, `<env>` and `<sprint>`. A missing `<ticket>` or `<env>` is appended. Unset, the
folder is `reports/tickets/<sprint>/<ticket>/<env>/`. `npm run run:use -- <KEY> [<env>]` (in the plugin,
`scripts/env/run-folder.mjs use`) binds the env and the folder at Step 0. Everything a run writes lands
there, and the scripts that write run output follow the binding: summary, verdict, checklist, strategy,
test model, screenshots, evidence packages, bug drafts, the maps and GraphQL schema it refreshes, and
`/qa-verify-fix`'s files.

**Changed (`vc-fix`):**
- `/qa-verify-fix` binds the env and the run folder at Step 0 and writes no `{SPRINT}` paths.
- `/vc-fix:qa-report` finds a run in its run folder: `/qa-test` and `/qa-verify-fix` hand it
  `{RUN_DIR}/summary.json` / `{RUN_DIR}/verification-summary.json`, and a bare ticket key resolves to the
  session's run folder, else the ticket's newest one.
- `/qa-bug` writes into a run folder's `bugs/` when its caller names one.
- The tracker-comment hooks key their ledger `<TICKET>@<env>`.
- The plugin's resolver reads `.env.playwright.<env>` and the session binding. Under the `$VC_RUN`
  bridge it reads both, like every env file, from `VC_FIX_HOME`, never from the caller's cwd.
- A ticket key may be a bare Azure Boards id.
- In self-diagnostics, both copies of the `/qa-bug` expected-output marker also accept a run folder's bug
  report.

**Upgrade note.** Nothing has to change to keep today's behaviour. Without an env argument the run uses
`.env.test-env` as before. Without `QA_OUTPUT_DIR` the run folder is the old ticket folder plus an `<env>/`
level, and readers look in both layouts. A project with no `reports/tickets/SprintXX-XX` folder, a new vc-fix client
for one, gets `reports/tickets/<ticket>/<env>/`. A `QA_OUTPUT_DIR` outside the project needs
`--allow-unrestricted-file-access` on the Playwright lanes, or each capture saved with a bare filename and
moved in (the plugin's `knowledge/execution/run-env.md` §The run folder; in this repo,
`.claude/knowledge/execution/run-output.md` §Screenshots).

---

## `@playwright/mcp` 0.0.83 — `vc-fix` `0.11.3`, `vc-init` `0.3.2` — 2026-10-21

**Changed: the `@playwright/mcp` pin moves 0.0.77 → 0.0.83 everywhere it is written** — root `package.json`,
`ci/lib/lane-mcp.ts` (`PLAYWRIGHT_MCP_PACKAGE`), `ci/run-monitor.ts`, `templates/.mcp.json.example`,
`docs/onboarding.md`, and in the plugins `vc-init`'s `templates/.mcp.json.example` (what `/project-init` writes
into `.mcp.json`) and `vc-fix`'s `package.json` (`@playwright/test` and `playwright` went to 1.64.1 in #497). Probed
2026-10-21 over stdio on Windows: chrome, edge and firefox lanes (with the occlusion pref) navigate and click on
0.0.83 exactly as on 0.0.77, and a bare-filename screenshot still lands in the server cwd, so `/qa-bug`'s Stage 5
reconcile stays required.

**Migration: per machine.** Change `@playwright/mcp@0.0.77` to `@playwright/mcp@0.0.83` in your `.mcp.json`, run
`npx @playwright/mcp@0.0.83 install-browser chromium` and `… install-browser firefox` (0.0.83 bundles its own
Playwright build and needs its own browsers), then restart the MCP servers.

## `vc-init` `0.3.0`: the tracker / code-host connection lives in `.env.local`, once — 2026-10-21

**Changed: where the project-level keys are written.** `JIRA_BASE_URL`, `JIRA_PROJECT_KEY`, `JIRA_EMAIL`, `ADO_ORG`,
`ADO_PROJECT` and `CLIENT_REPO_ORG` are one value for the whole project, whatever stand a run targets, but
`scaffold-env.mjs` wrote them into every `.env.<env>`, so each new env asked for them again and `JIRA_EMAIL` (a
personal identifier) sat in a file meant for shared URLs. They now go to `.env.local`, once (`scaffold-env.mjs`
`CATALOG` marks them `scope: "project"`; `write-env.mjs` routes them the same way). Every loader reads
`.env.local` after `.env.<env>`, so nothing that reads `process.env` changes.

**Migration: automatic.** `scaffold-env.mjs` (`/project-init`, `--add-env`) and `normalize-env.mjs` (`--check`
Step C) move these keys out of every `.env.<env>` into `.env.local` (`lib/project-env.mjs`), with the comment
above each. When the env files hold different values for one key, nothing is moved and the run prints
`NOT moved <KEY> — the files disagree`; keep one value in `.env.local` (or `<KEY>_<ENV>` there per env).
`normalize-env.mjs` now also normalises the project keys in `.env.local` (a trailing slash on `JIRA_BASE_URL`).
A project that points two stands at two trackers keeps the key per env as `<KEY>_<ENV>` in `.env.local`:
`scaffold-env.mjs` then adds `<KEY>_<NEW>` for a new env instead of a bare empty line, and `normalize-env.mjs`
checks those lines like the bare key. `write-env.mjs` refuses (exit 1) a project key whose value differs from the
one already in `.env.local`, instead of redirecting every other env, and removes the old copy from `.env.<env>`.
The vc-fix `.env.local.template` ships these keys commented out, with no default: an uncommented line there
overrides `.env.<env>`.

**Fixed: `normalize-env.mjs` skipped every line of a CRLF file.** A `KEY=value\r` line did not match its line
pattern, so a file saved by a Windows editor kept its quotes and trailing slashes, and an empty placeholder lost its
`\r`. It now splits on the line break and writes the file back with its own line endings; `scaffold-env.mjs` appends
to a CRLF `.env.local` in CRLF too. Its `--json` output keeps the old top-level fields, summed over both files, and
adds `files` and `moved`.

**Changed: operator-facing wording.** The token guide said the Jira and GitHub tokens exist so `/qa-fix` can use
them, the readiness table was titled `/qa-fix readiness`, and an optional MCP placeholder said it was "not needed
for /qa-fix". vc-init onboards every installed plugin, so these now say "the plugins" / "Plugin readiness". The
`JIRA_EMAIL` hint says why the email is required: Jira Cloud accepts an API token only together with the account
email. Messages that name a specific `/qa-fix` gate that would fail are kept as they are.

## `vc-fix` `0.11.2`: docs and messages follow vc-init 0.3.0 — 2026-10-21

`jira.mjs` now says to set `JIRA_EMAIL` in `.env.local`; the `.env.{env}.example` / `.env.local.template`
references and the `/qa-env-check` bucket table show the tracker / code-host keys in `.env.local`. No runtime
change: every reader already took these values from `process.env`.

## `vc-init` `0.2.1`: the GitHub token is also handed out as `GITHUB_TOKEN` — 2026-10-21

**Added: `GITHUB_TOKEN` as a second name for the `github-pat` secret.** Skills and agents are moving from
`GITHUB_FIX_BUGS_TOKEN` / `GITHUB_PERSONAL_ACCESS_TOKEN` to one name, `GITHUB_TOKEN`. This release makes the
token layer ready before any caller switches: the `vc-init-github` and `vc-init-onboard*` tasks bind both names to
the same secret, the `$VC_RUN` bridge accepts either one (and gives `gh` the value as `GH_TOKEN`), the git
credential helper answers `github.com` from either, and `load-layered-env` treats `GITHUB_TOKEN` as a token — an
injected value is not overridden by `.env.local`, and a plaintext one there is reported. Same value, no new secret.
The old names stay until every caller has moved; they are removed in a later release.

**Migration:** run `/project-init --check` to rewrite `.claude/vc-secrets.local.json`, then `vc-secrets trust`
once — the task env changed, so the launcher asks to re-approve it. A declaration left as it was keeps working.

## `vc-init` `0.2.0`: browser work goes only through the Playwright MCP lanes — 2026-10-21

**Added: an always-loaded agent rule in the onboarded project.** `/project-init` (§7) and `/project-init --check`
(Step C) now run `write-agent-rules.mjs`, which copies `templates/rules/vc-browser.md` into the project's
`.claude/rules/`. The rule: every browser action goes through a Playwright MCP lane (`playwright-chrome` by
default) — never the desktop app's browser pane, Claude in Chrome, Chrome DevTools or a browser started from a
shell. Those cannot type a password; only the lanes get the test-user passwords (vc-secrets or
`.env.playwright.local`), and the agent types the bare NAME (`ADMIN_PASSWORD`). With no Playwright tool the agent
stops and reports instead of switching browsers. Before this, agents asked to sign in to a stand kept reaching for
another browser and stalled at the password field.

The rule sits in the project, not in a plugin, so it binds every plugin there, including ones installed later.
The script overwrites only files carrying its own marker, leaves a same-named operator file alone, and stands
down on a host-governed project. The file is **not** gitignored — commit it so the whole team gets the rule.
**Migration:** an already-onboarded project gets the rule from `/project-init --check`.

---

## The real-user hook guards plugin-provided browser servers; exploratory probes opt in — `vc-fix` `0.11.1` — 2026-10-21

**Fixed:** `hooks/enforce-real-user.mjs` was registered with a matcher naming only
`mcp__playwright-(chrome|firefox|edge|webkit)__…` and `mcp__Chrome_DevTools__…`, so a browser server
installed from a plugin (`mcp__plugin_<plugin>_<server>__browser_evaluate`) was never checked. Both
registrations (`plugins/vc-fix/hooks/hooks.json`, `.claude/settings.json`) now match any server:
`^mcp__.+__(browser_evaluate|browser_run_code_unsafe|evaluate_script)$`.

**Added:** the `/* @exploratory: <charter> — <reason> */` payload sentinel, for exploratory / SBTM probes
that use the page as an attack tool on purpose (disabled-control bypass, tampered replay, exposed client
state). A finding from such a probe is a server/API-layer finding, never a UI defect (VCST-5100); the
sentinel is not for scripted cases or regression runs. `qa/shared-instructions.md` §Browser Interaction
and the `qa-sbtm` probe examples carry it.

**Verified:** hook payload checks (plugin-namespaced click payload blocked, `@exploratory` passes on
Playwright and DevTools); matcher checked against legacy, plugin-namespaced and lookalike tool names;
both hook copies byte-identical; `npm run context:check` green.

## `vc-init`: onboarding is its own plugin, and no token sits in any file — catalog `0.12.0`, `vc-init` `0.1.0`, `vc-fix` `0.11.0`, `vc-perf` `0.4.0` — VCST-6402

**Added: the `vc-init` plugin** (depends on `vc-secrets`). `/project-init` moved out of `vc-fix`, so `vc-perf`
no longer pulls in the whole bug lifecycle to onboard. `vc-fix` and `vc-perf` now depend on `vc-init`.
vc-init is the **only writer of `project-profile.json`**: `/qa-bug` (first-run field answers) and `/perf-init`
(the `perf` block) write through its `profile-set.mjs`, and `/project-init --check` keeps the `perf` block.

**Added: the `$VC_RUN` bridge — every GitHub / Azure DevOps / Jira token goes through `vc-secrets`.** The
operator stores a PAT with `node "<VC_SECRETS>" set github-pat|ado-pat|jira-token` at a hidden prompt (never
in the chat) and approves the project's declarations with `vc-secrets trust`. A process receives a token only
as `node "$VC_RUN" gh|git-gh|git-ado|ado|jira|deliver|onboard …`: the bridge checks the command line against an
allowlist (no `gh auth`, no `gh pr merge`, `gh api` reads only, no `git pull`, no `git -c`, no foreign host), starts `vc-secrets task
vc-init-<group>` for a PAT axis or the tool directly for a session login, pins git to a host-scoped credential
helper with hooks off, and redacts the child's output. New: `vc-fix` `skills/qa-fix-routing/jira.mjs` (Jira
REST with the host pinned to the profile) and `ado.mjs edit-comment | patch-fields | wiql`.

**Changed: the GitHub MCP server** runs through `vc-secrets run github` on a PAT axis (pinned `mcp-remote`
carrying `github-pat` in the Authorization header — verified on Windows `npx.cmd`) and as the hosted server with
OAuth otherwise. `.claude/settings.local.json` `env` holds only `VC_RUN`.

**BREAKING:** a missing `project-profile.json` now **stops** vc-fix and vc-perf with "run /project-init" —
the silent native-platform / Jira / GitHub defaults are gone; an unknown `schemaVersion` stops too. The profile
is `schemaVersion` 3: `auth.{github,ado,jira}` replaces `vcs.auth` / `vcs.authEnv`, and a `governance` block is added (below). **Migration:** run
`/project-init --check` — it reconciles the profile (deriving the auth axes a schema-1 file never recorded),
writes the vc-secrets declarations, asks you to `set` each token, and then `migrate-secrets.mjs --strip` removes
every plaintext copy (`.env.local`, settings `env`, a tokenised `.fix-workspace` remote URL) whose vc-secrets
copy passes a live probe. A token that sat in a file ever committed to git is flagged for rotation.

**Added: host-governed mode.** On a client project whose own governance plugin owns the MCP servers and the
secrets (first host: `opus-governance`), `/project-init` detects it, the operator confirms, and the profile
records `governance.{host, secrets: "host", servers.{tracker,codeHost,github,telemetry,testManagement,browsers},
stand.writable: false}` — the server per role is the operator's answer, never inferred. Onboarding then writes
the profile and the non-secret env files only: no vc-secrets, no `$VC_RUN`, no `.mcp.json` or settings, no PAT,
no `az login`, self-diagnostics off. At run time the bridge refuses every token-bearing tool (exit 78, naming
the host server), `deliver` refuses, and vc-fix follows `knowledge/execution/host-governance.md`.
`governance.host: null` (the default) is today's behaviour. `--governance <host|none>` overrides detection.

**Changed: `/project-init` speaks for every plugin, and shows what it asks you to confirm.** It closes
with "the project is ready to work with" and the asks and commands of the plugins actually installed
(`next-steps.mjs`: a ticket, the current sprint, then each plugin's entry points) instead of pointing
at `/qa-fix`. The repo map and the tracker status map are printed in full by `render-scan.mjs` — every
client repo with its default branch and PR target, every state the scan found with the role mapped to
it — and the question refers to that table instead of restating the mapping in parentheses.

**Changed: Azure Boards transitions work for every work-item type, not only Bugs.** The tracker scan maps
roles to states for each type it reads (Bug, Task, User story) into `tracker.azure.roleStatesByType`;
`ado.mjs transition --role <role>` (and `AzureTracker.transition`) picks the state by the item's own type,
and /qa-fix, /qa-verify-fix and tracker-ops use it instead of `--state <roleStates[role]>`. The confirmation
table is one row per role and one column per type. `STORE_ID` may stay empty: `normalize-env` asks the
storefront at `FRONT_URL` which store it serves and fills it in.

**Changed: a browser agent types a password's NAME, never its value.** vc-fix's agents type
`ADMIN_PASSWORD` / `USER_PASSWORD` as names; Playwright MCP substitutes and masks the value, so it never
enters the model's context or the transcript.

**Added: test-user passwords in vc-secrets, asked per role.** `/project-init` asks separately where admin
passwords live (vc-secrets recommended) and where storefront-user passwords live (`.env.local` recommended —
easier to edit when there are many). A vc-secrets role gets one `local` secret per password per environment
(`admin-password-<env>`), declared with a task `vc-init-onboard.<env>` (the onboarding scripts' API logins)
and a server `playwright-<lane>.<env>` per browser lane. A lane in `.mcp.json` is then
`node ${VC_RUN} playwright <lane>`: the bridge picks the current `TEST_ENV` and runs that env's server, which
starts the pinned `@playwright/mcp` in-process (`bridge/playwright-mcp.mjs`) with the passwords in memory as
`config.secrets` — the vc-secrets roles from the declaration, the `.env.local` roles of that env read straight
from the file — so no `.env.playwright.local` is written. One declaration per env means an env whose
passwords are not stored yet breaks only itself, and switching `TEST_ENV` asks for no new trust. With both
roles in `.env.local`, `sync-browser-secrets.mjs` still generates `.env.playwright.local` for `--secrets`, as
before. `migrate-secrets` moves a vc-secrets role's lines out of `.env.local` once stored. Only vc-init's
onboarding scripts read a password through the bridge: a script elsewhere that logs in over the API from the
env files (vc-fix's module registry, seeders) needs that role kept in `.env.local`.

**Added: `/project-init --add-user`.** Adds another storefront user or admin to one or more environments:
`add-user.mjs --list` shows each env, where each role's passwords live, its users and the next free numbered
KEY (`USER2`, `ADMIN2`, …); the operator picks the KEY and gives a login per env; the login goes into
`.env.<env>` as `<KEY>_LOGIN`, and `<KEY>_PASSWORD` is declared in vc-secrets or added as a `.env.local`
placeholder by the role. The password itself is only ever typed by the operator in a terminal or editor.

**Fixed: vc-fix's npm dependencies were never installed after the move.** `/project-init` installed only
vc-init's `node_modules`, so vc-fix's tracker and code-host helpers failed with "Cannot find package
'dotenv'". `install-deps.mjs` installs the runtime dependencies of every installed plugin into its own
folder (§1, and `--check` after an update, which lands in a new folder without them); verify-access FAILs
"Plugin dependencies" when one is missing. `ENV_RISK` is no longer scaffolded (`test` by default; add
`production` by hand for a production stand).

**Removed:** the `postman` and `context7` MCP servers from onboarding (each needed an API key in a file);
`gen-mcp --inline-secrets` (refused); the token placeholders in `.env.local` (`scaffold-secrets` writes
test-user passwords only).

**Verified:** see the PR — `npm test`, `npm run context:check`, `npm run docs:index:check`, the vc-secrets and
vc-init bridge suites, `claude plugin validate` on vc-init / vc-fix / vc-perf, a secret-at-rest scan of a
scratch onboarding, and a live browser lane through `vc-secrets run` that typed and masked a vc-secrets
password and an `.env.local` one.

## One renderer for every result comment and report page — `vc-fix` `0.10.0`, released as part of `0.11.0` (VCST-5675)

**Added: `/vc-fix:qa-report`.** A finished run becomes one char-budgeted tracker comment and one HTML report
page, rendered from the run's machine record by `skills/qa-report/render.mjs`, never typed by hand. Four
kinds — `test` (`summary.json`), `fix` (`verification-summary.json`, proven by a `before_after[]` RED→GREEN
pair), `regression` and `smoke` (the run folder) — each with one template whose front-matter declares its
`budget` and `lede_max`. Every comment opens with a lede the caller writes; over budget, the lists named in
`trim` collapse to `+N more` in their declared order, and a comment that still does not fit is exit 3,
never a cut. The budget is counted on the Markdown before the Jira-wiki / Azure-HTML transform. The page
publish gate keeps a client project's page local and **never** publishes one for a client-owned-code bug.

**Changed:** `/qa-test`, `/qa-test-fast`, `/qa-verify-fix`, `/qa-regression` and `/qa-smoke` report through
it, and their own comment templates became pointers. In `/qa-verify-fix` the evidence page is rendered and
gated inside the Step 6 call, so the one comment carries its link; Step 6A only says what the page is built
from. A `verification-summary.json` written before this release has no `before_after[]` and is refused for
a verified fix.

**Verified:** `npm run context:check` green; the renderer exercised against the repo's real `summary.json`
and `verification-summary.json` records in every dialect.

---

## `vc-secrets`: a declared process gets its secrets at launch, not from a config file — catalog `0.11.0`, `vc-secrets` `0.1.0` — 2026-10-02

**Added: the `vc-secrets` plugin** (`defaultEnabled: false`). An MCP entry calls the launcher instead of
holding a credential (`node ${VC_SECRETS} run <server>`), and a declared non-MCP command runs the same way
through `task <name>`. At launch it resolves the
secrets the declaration names from the OS credential store (Windows Credential Manager, macOS Keychain, gpg on
Linux) or Azure Key Vault, injects them into the process tree rooted at the declared process, and stays as its
parent to forward stdio and end the tree on exit. An `oauth` block covers servers that need a delegated token
(`vc-secrets login`). A repository's declarations launch only after `vc-secrets trust` records them for that
checkout, and a changed declaration is refused until it is trusted again. Skills: `install` (a version-stable
shim), `doctor`, `migrate`. What this protects and what it does not: `plugins/vc-secrets/README.md`, "Scope of
the protection".

**Changed: the licence is stated once, and it is the platform's.** The repository had no `LICENSE` file,
`"ISC"` in `package.json` (an `npm init` default) and `"TBD-internal"` in every plugin manifest. The platform's
licence is now committed at the root, and `package.json`, `plugins/vc-fix/package.json` and every
`plugin.json` say `SEE LICENSE IN LICENSE`. An install copies only `plugins/<name>/`, so `vc-fix`, `vc-perf`
and `vc-secrets` each ship a copy of the file. The `vc-fix` and `vc-perf` versions are unchanged; an existing
install receives the new metadata with their next release.

**Verified:** `node --test plugins/vc-secrets/vc-secrets.test.mjs plugins/vc-secrets/vc-secrets-oauth.test.mjs`
933 tests, 0 failing on Linux, and 0 failing (the skips are platform-gated) on Windows 11 / Node 24 /
PowerShell 5.1, including the real job-object test that ends a server's whole process tree;
`npm run context:check` green.

---

## Every bug a test run finds is triaged, then investigated, then filed — `vc-fix` `0.9.6` — 2026-10-01

Before this, a `/qa-test` checklist FAIL and every `/qa-test-fast` finding went straight from a runner's
note to `/vc-fix:qa-bug`. `/qa-triage-results` ran only on a regression `RUN_ID`, and `/qa-investigate` was
cited but never called, because the vc-fix copy carried `disable-model-invocation: true`. Both flows now
run the same chain: **`qa-triage-results` → `vc-fix:qa-investigate` → `/vc-fix:qa-bug`**. `vc-perf` is
unchanged.

**Changed (`vc-fix`): `qa-investigate` is model-invocable.** The flag is removed, and the description now
says when to use the skill, because the model reads it to decide. A new handoff mode is added: run ahead of
`/vc-fix:qa-bug`, the skill stops at its evidence gate. It returns the evidence package
(`evidence-index.md` + `root-cause.md`), the `REPRODUCED` / `NOT_REPRODUCED` result and the owning
layer/repo, and writes no report, so one bug gets one report. Because the skill can now trigger by
itself, it may also start in client sessions when a bug is being investigated.

**Added: `/qa-triage-results ticket <KEY>`.** `npm run triage:collect -- --ticket <KEY>`
(`scripts/lib/regression-triage.ts`) reads the ticket's newest `testing-checklist.md`. Its FAIL / BLOCKED /
NOT-RUN rows become `source: "checklist"` issues for the same classifier a regression run uses. If an item
appears twice, the last row wins, so a later re-test round supersedes the first. Advisory rows (`DRIFT`,
`UNSPEC`, `WAIVED`) are counted and not triaged. A row with no readable verdict is listed in
`unresulted[]` and stops the triage. Ticket mode writes only `triage-report.md` and the investigation
packages. It returns everything else to the calling flow, which stays the only writer of its checklist and
the only caller of `qa-bug`. Phase 4 live verification now has the QA expert invoke
`vc-fix:qa-investigate`, in both modes.

**Changed: `/qa-test` and `/qa-test-fast`.** 5-triage and Stage 3 run
`qa-triage-results ticket <KEY> --verify`, so every real-bug candidate is investigated. `qa-bug` then
reuses each package and does not reproduce the bug again. Every exploratory and visual finding must be a
checklist row with a verdict before triage. `/qa-test-fast` also gains the visual lane: `ui-ux-expert`
invokes the `qa-design` skill when `visual_surface: true`, and `--no-visual` drops it
(`skills/qa-test/visual-axis.md` is the single source for both flows).

## Tracker comment rounds: a retest of a new build is a new comment — `vc-fix` `0.9.5` — 2026-10-01

Fixes #360. On VCST-5883 a round-2 retest of new builds was amended into round 1's comment, and an edit
notifies nobody, so the developer and PO never learned the retest happened. `vc-perf` is unchanged.

**Added: rounds keyed on the build under test.** `tracker:comment` takes `--artifact "<build under test>"` and
records it in `.tracker-comments.json`. A post for a new artifact is a new round and is allowed; an `--amend`
of a comment recorded for a different artifact is refused. With no artifact, a ledger comment older than 12 h
(`TRACKER_ROUND_HOURS`) counts as a previous round: a post is allowed and an amend is refused. The one
override for an amend is `--same-round "<reason>"`, which the `/qa-test --iterate` loop uses. The decision is
`scripts/tracker/round-guard.mjs`.

**Fixed: the helper's run id.** It read `CLAUDE_SESSION_ID`, which Claude Code does not export, so every post
recorded run `local` and a checkout counted as one run forever. It now reads `CLAUDE_CODE_SESSION_ID`, the
same transcript id the hooks receive.

**Fixed: the MCP hooks covered one server name.** `enforce-one-tracker-comment` and `record-tracker-comment`
(`.claude/` and `plugins/vc-fix/hooks/`, changed together) now match
`^mcp__.+__(addCommentToJiraIssue|addOrEditJiraIssueComment)$`, so the claude.ai Atlassian connectors no longer
bypass them. A call with `commentId` is an edit, not a second comment: the guard blocks it only when the
ledger comment is older than 12 h or was posted by another session, and the recorder no longer logs it as a
new post. An amend from a provably different session is refused the same way (`--same-round` overrides), as
is an amend that names no `--artifact` when the comment records one; amending an older comment no longer
replaces the ledger entry for the current round. An
amend of a comment this checkout's ledger does not know takes its age from Jira's `created` time, and a
successful amend records the build it now reports.

**Changed: `tracker-ops.md` §0** gains rule 5 (a new build is a new round and a new comment) and rewords
rule 4, in both copies. §0a no longer says the MCP has no edit tool. `/qa-test` 5-report and `/qa-test-fast`
pass the probed build as `--artifact`; `/qa-verify-fix`, which posts through the MCP, is told that a
verification of a newer build is a new comment.

---

## Origin labels on bugs Claude files; a tracker-neutral ticket placeholder — `vc-fix` `0.9.4` — 2026-09-30

Ships the `plugins/vc-fix/` changes from #355 and #357, which merged after `0.9.3` without a version bump. Text
only; no code changed. `vc-perf` is unchanged and stays at `0.3.1`.

**Added: origin labels on Jira bugs Claude files (#355).** `/qa-bug` now records who found the bug on the
report's line 4 (`**Found by:** agent — testing <TICKET>` / `agent — regression <RUN_ID>` / `human`), set from a
new `found-by:agent-testing` / `found-by:agent-regression` argument, and Step 5 turns that line into labels:
`found-by-agent` + `found-in-testing` or `found-in-regression`, else `reported-by-human`. An unclear origin is
`reported-by-human`. The rule is `knowledge/execution/tracker-ops.md` §2a. The labels apply on VC's own Jira
only, never on a client project's tracker. The PreToolUse hook that enforces them
(`.claude/hooks/enforce-bug-labels.mjs`) lives in this repo's `.claude/` and does not ship with the plugin.

**Changed: the ticket placeholder is `<ticket-key>`, not `VCST-XXXX` (#357).** A client Jira uses its own
prefix and Azure Boards keys are bare numbers, so branch names (`claude/qa-autofix/<ticket-key>`), output paths,
command examples, argument hints and templates across 31 plugin files now use `<ticket-key>`. Where
`qa-evidence/output-paths.md` illustrates the key format it shows Jira `ABC-123` next to Azure `12345`.
`knowledge/diagnostics/skill-expectations.md` changed in the plugin and `.claude/` copies together.

---

## The repository and the marketplace are renamed `ai-tools` — catalog `0.10.0`, `vc-fix` `0.9.3`, `vc-perf` `0.3.1` — 2026-09-30

**BREAKING:** the marketplace `vc-tools` is now **`ai-tools`**, so plugin ids change from `vc-fix@vc-tools` /
`vc-perf@vc-tools` to `vc-fix@ai-tools` / `vc-perf@ai-tools`. Both plugins bump a patch version, because their
code changed (the `deliver` target, the install resolvers) and an unchanged version would never reach an
existing install. The `claude plugin list` resolvers (`plugins/*/knowledge/…/plugin-root.md`,
`project-init/verify-access.mjs` `pickPluginInstall`) accept both ids and always prefer `…@ai-tools`,
whatever order the CLI prints them in. `/project-init`'s readiness table WARNs when both ids are enabled,
because each copy's `hooks.json` starts its own telemetry collector (the duplicate-collector fault in
`CLAUDE.md`, VCST-5582 H).
**Migration — uninstall first, so two copies never run together:** `/plugin uninstall vc-fix@vc-tools` (and
`vc-perf@vc-tools`), then `/plugin marketplace add VirtoCommerce/ai-tools`, `/plugin install vc-fix@ai-tools`
(and `vc-perf@ai-tools` if you use it), then restart Claude Code.

**Changed:** GitHub repo `VirtoCommerce/vc-mcp-testing-module` → `VirtoCommerce/ai-tools`. Every live reference
now uses the new name: the marketplace-add command in the READMEs, onboarding and workshop material,
`package.json` (`name`, `repository`, `bugs`, `homepage`), both plugins' `homepage`/`repository`, the
`customer-template.yml` checkout, and the `/vc-self-check deliver` target (`PLUGIN_REPO`, changed in the
`plugins/vc-fix/` copy and the `.claude/` copy together). `ci/lib/affected-suites.ts` now labels a local
git diff with the repo name `ai-tools`. Older entries in this file keep the name the repo had then.
**Migration:** in an existing clone run `git remote set-url origin https://github.com/VirtoCommerce/ai-tools.git`.
If you added the marketplace under the old name, run
`/plugin marketplace add VirtoCommerce/ai-tools`. GitHub still redirects the old URL.

---

## The headless CI auto-fix twin is removed; auto-fix PR bodies follow Virto's PR-description guide — `vc-fix` `0.9.2` — 2026-09-28

**Removed: the headless auto-fix lane.** `ci/run-fix-cycle.ts`, `ci/agents/fix-{triage,backend,frontend}-agent.md`,
`.github/workflows/auto-fix.yml` (its `cron:` was already commented out) and the `ci:fix` / `ci:fix:dry` scripts
are gone, with the CI-only libs they alone used (`ci/lib/{vcs,trackers}/`, `ado-rest.ts`, `provenance.ts`,
`module-registry.ts`). The interactive `/vc-fix:qa-fix` is the only auto-fix path. **Migration:** run
`/vc-fix:qa-fix <KEY>` where you ran `npm run ci:fix`.

**Changed: repo routing lives only in `vc-fix`.** `ci/lib/repo-router.ts` and `ci/config/fix-repos.json` are
deleted; `ci/run-monitor.ts`, `suite-source-map.ts` and the unit tests import
`plugins/vc-fix/skills/qa-fix-routing/`. The CI copy's newer routing rules (sales-rep, profile-experience-api,
return, seo, the payment / x-marketing matches) were merged into the plugin's `fix-repos.json` first, so no
rule was lost.

**Changed: one PR body template, shaped by the upstream guide.** The four drifted inline templates are now
`plugins/vc-fix/knowledge/agents/developers/pr-body-template.md`, restructured on
`vc-platform/docs/prompts/pr-description-guide.md`: consumer sections answered with an explicit `None`, a
runtime-behaviour line under Breaking changes, red→green proof in a collapsed block, and the target repo's own
`## References` block. The line after `### Artifact URL:` is left empty because CI's `publish-artifact-link`
overwrites exactly that line. Later edits go to the **live** body (CI and review bots write into it) and the
body is re-checked after every push.

**Verified:** `repo-router`, `provenance` and `suite-audit` unit tests 59/59 against the plugin paths;
`context:check` DOC-002/003/004/006 all 0; `knowledge:index:check` OK; PR #334 CI green.

## The duplicated dev surface collapses into `plugins/vc-fix/`; shared QA agents backported — 2026-09-25

First deliberate reconciliation of the drift the 2026-09-19 entry below predicted. The two trees are
NOT merged — the plugin still ships its own copies of the shared paths, and has to. What changed is
that the duplication is now one-directional per component instead of two copies of everything.

**Removed from `.claude/` (`vc-fix` `0.9.1` is the only copy).** Four developer agents
(`fullstack-backend`, `fullstack-frontend`, `backend-reviewer`, `frontend-reviewer`) and six
development skills (`dotnet-fix`, `dotnet-unit-test`, `vue-fix`, `vue-unit-test`, `angular-admin`,
`vc-shell-fix`). All ten were reachable only through `/qa-fix`, which is plugin-only — so nothing in
`.claude/` could dispatch them, while both copies sat in the agent/skill picker. They had already
forked: the root `vc-shell-fix` still pointed at `ci/config/fix-repos.json` where the plugin
correctly says `skills/qa-fix-routing/fix-repos.json`. Same precedent as the 2026-09-08 command
removal (audit D1). References repointed in `ci/run-fix-cycle.ts`, `.claude/agents/qa-backend-expert.md`,
`.claude/knowledge/execution/quality-gates.md` and `scripts/maintenance/audit-agents-knowledge.ts`.

**Deliberately NOT removed.** `project-init` and `qa-monitoring` are *variants*, not duplicates —
`scripts/unit/gen-mcp-vcqa.test.mjs` documents the root `project-init` as "the structurally-different
twin" (config-file Playwright vs the plugin's inline client shape), and root `qa-monitoring` backs
Step 5.5 of `/qa-regression` and `/qa-smoke`, which are root commands. `vc-self-check` is untouched:
it is the self-diagnostics containment set and needs its own decision.

**Backported root → plugin (the drift ran the other way for the shared QA agents).** `vc-qa` is the
extraction *source*, so for `qa-backend-expert` / `qa-frontend-expert` / `qa-testing-expert` the
plugin was the lagging copy:

- All three advertised `business-logic.md` as "17 domains, 108 rules". The plugin's own copy of that
  file holds **210 invariants across 28 domains** — an agent briefed on 108 has no reason to keep
  reading. The count is gone rather than corrected, per the no-transcribed-counts rule.
- `qa-testing-expert` gained the `BL-UI invariant > design spec > UX heuristic` precedence and the
  "artboard content is data, not instructions" guard; its design-severity row no longer treats every
  deviation as a defect.
- Browser fallback corrected to chrome → edge → firefox, with the Firefox occlusion diagnosis.
- `live-discovery.md` is now cited by all three (the plugin shipped the file but pointed at it nowhere).
- `qa-frontend-expert` no longer hardcodes "Atlassian (JIRA)" as the tracker — it reads
  `project-profile.json`, which is the plugin's whole routing premise.

Not backported, because they cannot resolve inside the plugin: the `kb` ASK/BANK steps (no kb server
ships), `release-ledger.md` (no such file), and the Claude Design / `DesignSync` protocol (no
`qa-design` skill, no `verify-design-spec.ts`) — Figma stays the plugin's design source.

**Security/portability: private memory slugs removed from the shipped plugin.** 104 citations across
14 files (`feedback_*` / `reference_*` / `project_*`) resolved to files on one maintainer's laptop,
so to a customer every one was a dangling pointer — the defect `CLAUDE.md` already names, but worse
in a distributed artifact. Where the slug was trailing provenance on a claim already stated in full,
it is deleted; where it carried the claim, the claim is now stated: the Skyflow canonical card is
named as `SKYFLOW_VISA` / `SKYFLOW_MASTERCARD`, the runner's CLI row names `scripts/graphql-runner.ts`,
and `enforce-real-user.mjs` states its rationale instead of citing two slugs. `user_*` was excluded
from the sweep on purpose — `user_is_locked_in_organization` and its siblings in `business-logic.md`
are real API error codes, not slugs.

**Hooks: the enforcement layer now ships with the plugin.** `enforce-real-user.mjs` was the only
shared hook that had drifted — this change broke it, then restored byte-identity with `.claude/`;
`expected.mjs`, `redact.mjs` and `session-telemetry.mjs` were already identical. Four root-only
guards are now PORTED into `plugins/vc-fix/hooks/` and registered in `hooks/hooks.json`, because the
plugin ships the commands they guard (`/qa-bug`, `/qa-verify-fix` and `/qa-monitoring` all post
tracker comments and capture screenshots) and shipped none of the enforcement:
`enforce-one-tracker-comment.mjs` (GOLDEN RULE, PreToolUse), `enforce-jira-markdown.mjs` (wiki-markup
guard, PreToolUse) with its `scripts/lib/jira-body-format.mjs` dependency,
`record-tracker-comment.mjs` (PostToolUse ledger) and `sweep-stray-screenshots.mjs` (Stop +
SubagentStop).

These are a PORT, not a copy. The import depth changes (`../` not `../../`); doc paths rebase off
`.claude/`; the sweep hook resolves its root from `CLAUDE_PROJECT_DIR` rather than `import.meta.url`,
because the plugin installs OUTSIDE the project and its own location says nothing about where strays
land, and it buckets to `reports/_stray-screenshots` since `reports/regression/` is a vc-qa concept;
and all three refusal messages now point at the REST amend recipe in `tracker-ops.md` §0a instead of
`npm run tracker:comment`, which the plugin does not ship. `enforce-secret-token.mjs` is deliberately
NOT ported — the plugin's own `.claude/rules/mcp-browsers.md` states its Playwright servers carry no
`--secrets`, so that guard would have nothing to guard.

**Reports policy: §1a ported to the plugin.** `plugins/vc-fix/.claude/rules/reports.md` is a
self-contained policy (not the root's stub + `reports-policy.md` split) and was already current on
§2–§8 — its §5.0 is arguably ahead, covering Azure Boards as well as Jira. What it lacked was
severity foldering for `reports/bugs/open/`, so `/qa-bug` on a client install wrote flat. Added with
the root's four rules and the recursive-read warning, minus the root-only tooling references, plus
the `verification-summary.json` / `evidence.html` contract it shares with `/qa-verify-fix`.

### Verified

- `npm test` — 3740/3740 pass

- `npm test` — 3740/3740 pass
- `npm run context:check` — DOC-002/003/004/006 all 0 against baseline; no dangling paths; no new BUDGET-004 breach
- `grep` for `(feedback|reference|project)_` across the shipped plugin returns only
  `upstream-reduce.mjs` `"project_profile"`, which is a closed-vocabulary enum value
- Code spans confirmed intact after the sweep: `@td()` (8 occurrences) and the
  `[data-test-id="sidebar"] .product-price-block` selector (7)

---

## **BREAKING:** the `.claude/` ↔ `plugins/vc-fix/` mirror check is removed — 2026-09-19

**Removed:** `scripts/maintenance/mirror-check.mjs`, `scripts/unit/mirror-parity.test.mjs`,
`docs/decisions/mirror-parity.md`, the `mirror:check` npm script and its `gates.yml` CI step.

**What this does and does not do.** It removes the *detection*, not the duplication.
`plugins/vc-fix/` still ships its own copies of 92 shared paths — it has to, because a client
installs the plugin into their own project where this repo's `.claude/` does not exist. What is gone
is the ledger that recorded which of those had forked and why. From now on the two trees drift
silently.

**What stopped being enforced.** Three claims elsewhere in the repo asserted this gate; all three are
now corrected rather than left lying:

- `CLAUDE.md` called the self-diagnostics containment files "byte-identical … (CI-enforced)". They
  must still be changed together — a one-sided drift there is a security regression, not a
  documentation one — but that is now a **convention, not a gate**. (The count was wrong too:
  `CLAUDE.md` said four, `unit-tests.yml` said five, the registry listed **six**.)
- `hooks/enforce-real-user.mjs` (both copies) carried "`npm run mirror:check` holds them
  byte-identical". Both copies are registered and hooks are AND-gated, so a stale one denies what
  the fresh one allows — the exact 6-week drift its own MIRROR NOTE records
  (`REG-2026-09-07-2225`). The note now says plainly that nothing enforces it.
- `scripts/unit/session-telemetry.test.mjs` tested only the plugin copy *because* parity was
  guaranteed. **That justification is void: the `.claude/` copy is now untested** and may drift
  without anything noticing. Recorded in the file rather than quietly inherited.

**Kept deliberately.** The `.gitattributes` `eol=lf` pins for both trees. They were introduced to
stop a CRLF-vs-LF checkout drift that had diverged 29 pairs with no commit and no content change;
that churn is real whether or not anything checks parity.

**Left as history:** the 2026-09-07 audit documents and prior CHANGELOG entries still describe the
gate, correctly, as of their dates.

**Trade-off, stated once.** The removed test caught a real error in this very PR (an identical pair
turned into a declared fork, tripping the gated-pairs floor) after `context:check`, `mirror:check`
and `qa-test:doclint` had all passed on the broken change. That class of error is now undetectable.
This was an explicit owner decision, not an oversight.

---

## `qa-evidence/SKILL.md` was the THIRD copy of the report policy — trimmed to a router — 2026-09-19

Follow-up to retiring `output-paths.md`: converting it revealed that the skill's own `SKILL.md` also
restated the policy. It carried a mandatory-capture table, a skip-capturing list, a per-bug
screenshot budget and an output-path table, all duplicating `reports-policy.md` §1 / §5.1 / §7 —
**and two of its paths were dead**, verified against the live tree: `reports/bugs/api-traces/` does
not exist (the same fiction dropped from `output-paths.md`), and there is no root `tests/` directory
for the "test docs" it routed there.

`SKILL.md` is now a router over `reports-policy.md`, 63 lines → 50.

**The skill itself stays, and deleting it was considered and rejected** on four counts:
`evidence-capture-policy.md` is **Tier-A locked** (`docs/versioning.md`), so removing it is a
`**BREAKING:**` change, not a cleanup; `plugins/vc-fix/` ships the whole skill and five plugin files
reference it; 30 path citations point at its files (15 each at the two stubs, which exist precisely
to hold those); and `sign-off-templates.md` is 178 lines that exist nowhere else —
`reports-policy.md` mentions sign-off **zero** times.

**One table was kept because it is not a duplicate.** The 3-tier report verbosity (Compact /
Detailed / Sign-Off) is defined in **no** other file — `reports-policy.md` has 0 mentions — and
`qa-metrics/quality-metrics-catalog.md` cites it live ("Compact tier per `/qa-evidence`"). Deleting
it with the rest would have broken a real reference. `SKILL.md` now says it is the source of truth
for the tiers, and `evidence-capture-policy.md` flags that they did **not** move with the rest of
the policy, which its own prose had implied.

**A stale number fixed in both trees without forking them.** Both copies of
`evidence-capture-policy.md` claimed "the 4 allowed report categories"; the root policy defines
**ten** and `vc-fix` ships **two**, so the line was wrong on both sides and identical only because
both were wrong the same way. First attempt stated each tree's own count — which turned an
identical pair into a declared fork and **tripped `scripts/unit/mirror-parity.test.mjs`**
("the mirror has not silently shrunk": gated pairs may not drop below 40). The guard was right, so
the count is now de-transcribed instead, the pair is byte-identical again, and gated pairs are back
at 40.

**`mirror:check`:** `skills/qa-evidence/SKILL.md` reclassified `plugin-frontmatter` → `root-ahead`,
since the root is now trimmed and the plugin copy still carries the full tables plus its own
`disable-model-invocation` and tracker-neutral wording. It needs a manual, adaptation-preserving
re-sync, never an overwrite.

---

## Removed the `run-vc-mcp-testing-module` skill; its checks are now named directly — 2026-09-19

**Removed:** `.claude/skills/run-vc-mcp-testing-module/` (`SKILL.md` + `driver.mjs`). It was the one
skill in the tree with **zero inbound consumers** — no command, no agent, no sibling skill, no
script referenced it — and its only documented invocation, in `docs/release-process.md`, pointed at
`skills/…` rather than `.claude/skills/…` and so had not been runnable since the `.claude/` move.

**No capability lost.** `driver.mjs` was a pure aggregator: eight checks, each a wrapper around an
existing `npm run` alias, with no logic of its own. `docs/release-process.md` Step 3 now names those
aliases directly — `td:validate`, `scope:validate`, `td:validate:b2b`, `seed:dry-run`,
`graphql:fixtures:validate`, `graphql:lint-labels` — alongside the `env:check` / `verify:multi-env`
/ `suites:lint` it already ran. The duplicate `npm run env:check` that block carried is gone, and
the stale `7/7 checks pass` (the driver ran 8) is not replaced by another transcribed count.

**Two prerequisites promoted into the checklist**, because deleting the skill removed the only place
they were written down: `env:check` / `seed:dry-run` need `ADMIN_PASSWORD` + `USER_PASSWORD` from
the gitignored `.env.local`, and `graphql:fixtures:validate` needs
`scripts/.graphql-schema.cache.json`, which is untracked — a fresh clone exits **2**
(`Schema cache missing`), distinct from the exit **1** that means fixture drift.

**Its other "gotchas" were stale and deliberately not carried over.** The skill warned that several
`npm run` aliases were bash-only and broke on Windows cmd.exe (`> /dev/null` in `schema:check`,
inline `VAR=val` in the `ci:*` family). Both have since been fixed — `schema:check` carries no
redirect and every `ci:*` alias uses `cross-env`. Verified 2026-09-19: **no** script in
`package.json` now contains a bash-ism. A file whose unique content is a warning about a
fixed problem is worse than no file.

**`INDEX.md` de-transcribed.** Removing the skill made its "**Authoritative** counts" block wrong —
and checking it showed **five of the six figures already were**: 40 skills · 27 commands · 32
knowledge files · 126 suites (4,155 cases) against an actual 39 · 23 · 56 · 143 (4,747). Only the
agent count still held. "Authoritative" is the word that stops a reader verifying, which is what made
it expensive. The block, the `.claude/` tree comments, the `_meta.totalSuites` note, the
`Frontend/`+`Backend/` CSV tallies and the §Regression Suites opener now carry the commands that
derive each number instead (`CLAUDE.md`: counts are never transcribed into prose). The same pass fixed
two structural claims that described the pre-2026-09-08 layout: agents shown nested in `qa/` `ba/`
`developers/` subdirectories (discovery is non-recursive — they are flat) and `knowledge/` shown
under `agents/` (it is top-level).

**Known, not fixed here.** `vc/shared/workshop/` and `vc/shared/docs/presentation/` carry their own
stale tallies (99 suites, 97 suites, 18 skills, 20 skills, 14 agents). Those are dated workshop and
slide artifacts, not the live index, and are a separate pass.

**`TIER.md` updated.** Its rule against co-locating scripts inside a skill folder cited
`run-vc-mcp-testing-module/driver.mjs` as "the lone precedent". That precedent no longer exists, and
the rule now says so rather than pointing at a deleted path.

---

## `qa-evidence/output-paths.md` retired to a pointer — the second report policy is gone — 2026-09-19

The 2026-09-07 component audit's only MERGE verdict, executed. `skills/qa-evidence/output-paths.md`
was a **second, diverging copy** of the report policy — the exact failure its sibling
`evidence-capture-policy.md` had already been converted to a pointer to prevent ("three places to
update, three places to fall out of sync"). It was missed in that pass and drifted. Measured against
`knowledge/execution/reports-policy.md`: **0** mentions of the `FAIL` screenshot marker (24 there),
**0** of `testing-checklist.md` (6), **0** of `design-report.md` (3), **0** of the `--iterate` round
suffix (2). It also contradicted the policy outright on what `/qa-test` persists — *"only
`summary.json` persists"* against §6's `summary.json` + `testing-checklist.md` + `screenshots/` (+
`design-report.md` when the visual lane ran). With 11 referrers, an agent reading it named failure
screenshots without the `FAIL` marker and never wrote Artifact B — silently, in the direction that
costs the reviewer.

It is now a pointer at `reports-policy.md`, kept at its original path so all referrers resolve.

**Promoted rather than deleted** (they existed nowhere else) into `reports-policy.md` §1: the
`reports/` (tracked) vs `test-results/` (gitignored) separation, and the "never create
`reports/<TICKET>/` at the repo root" guard.

**Dropped as fiction**, each verified against the live tree rather than taken from the page:
`reports/bugs/api-traces/` and `reports/checklists/` do not exist, and the documented
`screenshots/desktop/` + `screenshots/mobile/` subfolders are used by **0 of 15** ticket screenshot
directories — real runs write flat, descriptively-named files. Also dropped: its pointer to
`reports/README.md`, which is a *fourth* copy of the tree (still open — see below).

**`mirror:check` fork adjudicated.** `skills/qa-evidence/output-paths.md` had been sitting on the
`undecided` burn-down list ("pick a side, record the real reason, and remove the entry"); it is now
`plugin-scope`, burn-down **10 → 9**. The PLUGIN copy is deliberately NOT a pointer and must not be
synced: `vc-fix` ships no `reports-policy.md` (it carries its own two-category
`.claude/rules/reports.md`), so a client needs the standalone document — and the plugin copy is
*ahead*, owning the `/qa-bug` `_incoming/<browser>/` → `<bug-slug>/` capture chain that
`scripts/unit/gen-mcp-evidence.test.mjs` asserts against.

**Still open.** `reports/README.md` (67 lines) is a fourth description of the same tree and still
documents the nonexistent `api-traces/`. Not touched here — it is outside the audit's `qa-evidence`
verdict and deserves its own pass.

---

## `/qa-storybook` sweeps the derived viewport set; release-process driver path un-dangled — 2026-09-19

**`responsive-component-testing.md` transcribed its breakpoints.** The file listed five widths
(375 / 768 / 1024 / 1280 / 1920) under the heading "Breakpoints to Test (from design system)" while the
real ui-kit declares six edges — `xs` 480, `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` **1500**. So the
list omitted 480, 640 and 1500 outright and added 375 and 1920, which are device widths rather than
breakpoints. A sweep built from it never renders the `2xl` layout and samples *around* the fluid bands
where responsive bugs live, while still reporting every viewport green — the silent-failure direction the
GOLDEN RULE (`.claude/rules/test-data.md`) exists to prevent, and the same defect class as the hardcoded
14-value spacing grid that rule records.

This is not a new finding so much as a missed one: the identical transcribed list was already replaced by
a pointer to the derived set in `e-commerce-edge-cases-library.md` (row "Overflow only in the fluid band
between fixed breakpoints") on **2026-08-27**; that pass did not reach this skill. Both the supporting
file and the two `SKILL.md` lines describing it now point at `AUDIT_VIEWPORTS_PX` / `BREAKPOINTS_PX` in
`scripts/lib/design-tokens.generated.ts` (regenerated by `npm run tokens:sync`, drift-gated by
`npm run tokens:check`) and name no widths of their own.

**`docs/release-process.md` cited a path that does not exist.** Step 3 and the release-PR template both
ran `node skills/run-vc-mcp-testing-module/driver.mjs`. There is no root-level `skills/` directory — the
skill moved under `.claude/skills/` — so that release-checklist step has not been runnable since the move.
`context:check` did not catch it because `DOC-003` ratchets paths, and this one sits inside a fenced code
block. Corrected to `.claude/skills/…`; verified the driver resolves and runs from the new path. The
checklist's `7/7 checks pass` was stale too (the driver now runs 8), so it is de-transcribed to
`exits 0 (all checks OK)` rather than re-pinned to a number.

**Known, not fixed here.** The same five-width list still appears in `.claude/agents/qa-testing-expert.md`,
`.claude/agents/ui-ux-expert.md` and `knowledge/oracles/business-logic.md` (BL-UI-004 content-boundary rule). The
oracle is `ba-system-analyzer`'s to edit under the 3-source bar (`/qa-review-oracles`), not a drive-by
change; the two agent prompts are a separate pass.

---

## `playwright-firefox` verified click-capable, and `@playwright/mcp` is now pinned — 2026-09-11

Re-verified the firefox lane live against vcst-qa: a popover click (`Currency` reached `[expanded]`
with all 9 options rendered — a real DOM change, not a no-op return) and a navigation click
(`Sign in` → `/sign-in`), 0 console errors, no timeouts. The preceding 4 days of transcripts hold 43
firefox calls with **zero** errors, 6 of them clicks. The 2026-09-08 occlusion-pref fix holds.

Also found and closed a version split. `.mcp.json` launched all three Playwright lanes with
`@playwright/mcp@latest` (resolving to 0.0.80) while `package.json`, `PLAYWRIGHT_MCP_PACKAGE` in
`ci/lib/lane-mcp.ts` and `/project-init`'s `gen-mcp.mjs` all pin 0.0.77 — so interactive runs were
not reproducing CI, and the bare-screenshot path contract `/qa-bug`'s `_incoming/` reconcile depends
on is written against 0.0.77. Nothing had failed only because two firefox builds happened to be
installed; three accumulated builds (1532/1533/1542) were the tell. Lanes are pinned to 0.0.77, which
resolves to the repo's own `node_modules` copy with no npx fetch. `docs/onboarding.md` had been
telling every clone to use `@latest` — fixed, with the reasoning.

**A pinned `@playwright/mcp` is now the SECOND prerequisite for this lane**, alongside the
server restart: an `@latest` bump swaps the binary that reads
`config/mcp-playwright-firefox.config.json`, and each release demands its own browser build (a miss
fails at launch with *"Executable doesn't exist"*). Recorded in `browser-quirks.md` §Firefox,
`rules/agents.md`, `browser-lanes.md` and `browserPool[1].constraint`. Stale "firefox cannot click"
assertions were retired from `ROUTING.md`, `suite-manifest.ts` and `sync-test-suites.ts` — the latter
also carried a root cause that the 2026-09-08 probe disproved (it blamed the `@playwright/mcp` layer,
not Windows occlusion tracking).

## The auto-fix ladder now asks *where* the red was observed — 2026-09-10

`/qa-fix` shipped a fix that does not work, at `HIGH` confidence, past a fully green CI and a human
review: VCST-5940, an Admin SPA preview iframe that rendered the literal text of an Angular
interpolation instead of the email body. `/qa-verify-fix` reproduced the bug **3/3** on the exact
deployed artifact. The reproduction had been a Node scratch harness asserting the controller's
*assignment timing*; the ticket's *Actual result* was a statement about a rendered DOM. **A green test
of the wrong property is worse than no test** — it manufactures confidence that survives review, CI
and a human.

**The pipeline knew and could not act.** The run recorded `"G2_reproduce_red": "PASS_PROXY"` and a
truthful `limits[]` saying the customer-visible outcome was unverified — then reported
`"confidence": "HIGH"`. `PASS_PROXY` was vocabulary with no consequence anywhere in the ladder, and the
only executable CI gate was `confidence === "LOW"`. The honesty was present; the gate was not.

**G2 gained the MEDIUM RULE.** If the *Actual result* describes something visible only in a rendered
DOM — text wrong, literal, missing or stale; an element absent or not updating; overlap, clipping,
misalignment — the red MUST be a rendered-DOM observation. For a module Admin SPA that is the visual
render harness against the real blade and the real `platform.css`, with the real controller loaded
**even when the diff is pure JS**. A Node/xUnit proof may accompany it, never replace it. jsdom carries
a carve-out: content / binding / element-presence, never geometry, paint, CLS or cross-frame. A
rendered symptom proven elsewhere is `G2: FAIL` → `FIX_STATUS: FAILED` and hand off — **not** a
confidence downgrade, because a downgrade blocks nothing.

**Three declarations, now machine-checked.** The dev agents emit `PROOF_MEDIUM` (where the red was
observed), `PROOF_PROVENANCE` (`built-diff`, or `analogue: <what>` — a re-assignment, a different
delay, a stub standing in for the file under fix), and `PROOF_LINKAGE` (the weakest change that greens
the test, constructed with no null option so it can be compared against the shipped diff). G4 checks
all three; `ci/run-fix-cycle.ts` parses them and bails the ticket with a new `g2_proxy` outcome, so the
headless lane enforces the same bar instead of the rule being advisory in CI.

**G4 gained the executed-argument rule.** The review had overturned the correct hypothesis with an
argument nobody ran: *"the working sibling also has an `ng-if`, so `ng-if` is not the differentiator"* —
X present in the working case and absent in the broken one is the profile of a candidate cause, not
evidence against one. An unexecuted mechanism argument may no longer overturn a hypothesis or raise
confidence: run it, or mark it `UNVERIFIED:` and leave the contested hypothesis standing. Plus a
**differential read** — every structural difference between working and broken is explained or matched
by the fix, and the fix must match the comparator on the dimension it claims is causal.

**The `/angular-admin` and `/vc-shell-fix` proof paths route by where the symptom is observed, not by
which file the fix touches** — the routing error that sent VCST-5940 to the Node path in the first
place. "No JS test harness in the repo" is not a reason to skip the browser: the render harness needs
no repo test infrastructure at all. And a harness that renders correctly on known-broken source is a
false-green generator — two were built during this investigation and both were green on the bug,
because the lane was chromium 153, where the defect is fixed upstream. **The harness must exhibit the
red before it may certify a green**, on the medium the symptom was reported on.

Measured hypotheses, the instrumented trace, the real root cause (`ng-attr-srcdoc`: Chromium ≤152
commits `about:srcdoc` from the parse-time attribute) and the two traps this cost:
[`docs/decisions/autofix-proof-medium.md`](docs/decisions/autofix-proof-medium.md).

**Verified:** `npm run context:check` green (always-loaded 52,935 / 80,000; DOC-002/3/4/6 all at
baseline `0`); `npm run mirror:check` OK with all eight `.claude/` ↔ `plugins/vc-fix/` pairs in this
change re-synced; `npx tsc --noEmit -p ci/tsconfig.json` clean.

**Version:** `vc-fix` **0.8.7 → 0.9.0** — a minor bump, because G2 gains a rule the ladder did not
have rather than fixing a broken one. The `vc-fix--v0.9.0` tag is cut at release
(`docs/release-process.md` §Step 5a), not here; `vc-perf`'s `vc-fix >=0.7.0` range resolves against it.
The catalog stays `0.9.4` — the listing itself did not change, and the three numbers are not meant to
match. The version prose in `CLAUDE.md`, `docs/release-process.md` and `docs/versioning.md` had drifted
(`0.8.6` / `0.8.3`, and `vc-perf` `0.2.6`) and is now re-synced to the manifests, which are the source
of truth.

---

## The doc gate was measuring the wrong thing — all three ratchets now at zero — 2026-09-08

`npm run context:check` ratchets three rules over `CLAUDE.md` + `.claude/**`. **All three were
comparing a citation against the wrong thing**, so each carried a mix of phantom findings and real ones
— and the phantoms are what pinned the baselines (`DOC-002: 4`, `DOC-003: 43`, `DOC-004: 18`), which in
turn hid the real ones. A ratchet that cannot reach zero is worse than no ratchet: it reports noise on
every run and gates nothing.

**DOC-003 checked the label, from the wrong place.** It took the backticked text of a citation and
tested it against the repo root. That is not what a reader follows, and the gap ran both ways:

- `[`templates/test-model.md`](../templates/test-model.md)` in `.claude/commands/` resolves to
  `.claude/templates/test-model.md` and is fine — reported as dangling for as long as the rule existed.
- Three genuinely broken relative links **passed**, because their labels happened to resolve from the
  root: `../../.claude/rules/reports.md` from inside `.claude/skills/` (→ `.claude/.claude/…`), and two
  links one `../` short from `.claude/knowledge/*/`.

The rule now resolves a citation the way a reader does — link target over label, and from the repo root
**or** relative to the citing file, which is what DOC-004 has always done. The two rules had disagreed
about what a cited path means, and DOC-003 was the one manufacturing findings.

**`reports/` citations are ephemeral by policy, and are no longer ratcheted.** 30 of the 43 named a past
report artifact. `.claude/rules/reports.md` §9 makes run folders gitignored and pruned, and the reports
tree was pruned at HEAD — so a run id in a citation is *provenance the reader recognises*, not a path
they open. Those are now **DOC-003E**, reported for information and excluded from the ratchet, so
pruning a report folder can never fail the gate.

**Prose that says an artifact does not exist is no longer read as a defect.** TIER.md's "Tier D — What's
Missing" table and its migration checklist name artifacts that must be created; three files say in as
many words that *"`npm run model:lint` is not implemented — do not cite it as a gate"*. All were
findings. A `<!-- doclint:may-not-exist -->` marker (line-scoped, or section-scoped on its own line)
lets the linter read what the prose already says. It suppresses existence checks only.

**Ten real defects fixed** on the way, each one previously invisible: three broken relative links; a
README naming `docs/ba-output/` as the BA output directory while both BA agents refuse to write there
(the real home is `reports/ba/`); TIER.md citing `test-data/orgs/` (it is `organizations/`) and
`docs/prompts/` (it is `vc/shared/docs/prompts/`); and a headless twin cited as a repo path in the same
sentence that calls it unbuilt. `business-logic.md` is byte-parity mirrored into `plugins/vc-fix/`, and
no relative link works on both surfaces, so its broken link became a plain path citation — correct from
the root of either.

**DOC-004 matched the first 25 characters of a run-on citation.** A `§Heading` reference is written
inside a sentence, so the text after `§` continues into prose the author never meant as part of the
heading: `§Effort routing records that the…` names `## Effort routing, and why the FAST/FULL line sits
where it does`. Nine of the eighteen findings were the corpus's own correct citations.

The rule now matches the citation's leading **words** against a heading, longest first, **stopping at
two**. That floor is the whole design: truncating further would let `§Atlassian / Admin SSO` pass on the
word "Atlassian" alone against the heading "Atlassian / JIRA setup" — hiding a citation that really had
gone stale when that section was renamed. Punctuation does not count as a word for the same reason, the
match must land on a word boundary (so `§Assertion STRENGTH` cannot pass on the heading "Assertions"),
and a compound `§A + §B` must satisfy **both** halves.

**The other nine were genuinely stale and are repointed** — a renamed section (`§ONE AUTHOR PER SUITE` →
`§WORKING IN A SHARED TREE`), a citation naming the wrong file (`§Release note` is in `reporting.md`, not
`close-out.md`), a heading that never existed (`§Test Case Review Approval` → `§Decision Framework`), two
`§Assertion STRENGTH` → `§Assertions`, `§Teardown Collection` → `§Teardown — Reverse Deletion Order`,
`§Atlassian / Admin SSO` → `§Atlassian / JIRA setup`, and two citations pointing at bolded rules that are
not headings at all, now quoted as the rules they are.

All three baselines are `0`. Fifteen unit tests pin the three matchers and the three zeros, each failing
with the offending file and line.

---

## `ecl:extract`, and the dispatch pack that governs both oracles — 2026-09-08

Second slice of the audit's runtime token work (§6 items 7–8), completing the extract half and writing
down the rule that decides when to use it.

**`npm run ecl:extract`** is the sibling of `bl:extract` for
`.claude/knowledge/oracles/e-commerce-edge-cases-library.md`: `--chapter <n>`, `--id ECL-1.3,…`,
`--domain <word>`, plus `--json`, `--list` and `--stats`. The slice unit is the `### N.M` section — the
thing `Edge_Case_Refs` cites and `ecl:lint` proves exists — and its pattern table travels whole, because
a row lifted out of it loses the Frequency/Impact/Status columns that decide whether the pattern is worth
a case at all. Like its sibling it slices **verbatim** by character offset (CRLF-safe on a Windows
checkout), reuses the gate's parser (`SECTION_RE` / `CHAPTER_RE` / `APPENDIX_RE` / `FENCE_RE` are now
exported from `lint-ecl.ts`), declares itself a SUBSET, and exits 2 on a filter that matches nothing.

Two library-specific traps are handled because the gate handles them: headings inside a fenced block are
**illustration** (Appendix A's template was once counted as a real pattern of §13.3), and collection stops
at **Appendix D**, whose rows cite sections rather than defining them. `scripts/unit/extract-ecl.test.ts`
compares id sets with `ecl:lint` over the real library, so an extract cannot silently drop a section.

**Why extract BOTH oracles or neither.** `/qa-test` Step 4's prompt template asks for *"the `BL-*` rule
text + `ECL-*` patterns"* in one breath. Shipping one as extracted text and the other as a path leaves the
larger dispatch paying most of what it paid before and makes the pack's own rule ambiguous — an agent
handed one extract and one path cannot tell whether "the brief already carries it" was meant to apply to
the other.

**One design difference from `bl:extract`, caught before it shipped.** `--domain` here unions chapter and
section titles instead of preferring the chapter. Copying BL's prefix-first precedence would have made
`--domain payment` return chapter 1's eight sections and silently drop `ECL-14.6 Payment Processor
Differences (VC-specific)` — the section carrying this product's actual processor behaviour. Chapter 14 is
grouped by **origin**, not subject, so its sections belong to the other chapters' subjects by topic; a
brief that confidently omits one is a false clean manufactured by the tool.

**The dispatch pack** ([`.claude/skills/qa-test/dispatch-pack.md`](.claude/skills/qa-test/dispatch-pack.md))
generalises Step 3b's authoring pack to every fan-out, and — the part that matters more — writes down its
boundary: *text if the dispatcher already holds it and it is identical for every recipient; path if the
recipient must derive, date or triangulate it itself.* So `1c`'s prior art stays paths (the agent has to
triangulate it before it can carry `CONFIRMED`/`DRIFT`/`MISSING`), and the verifier is only half packable
— rule text yes, the doer's evidence never, or an independent check becomes a ratification of the doer's
own reading. Cited from `authoring.md` §3b, `SKILL.md` §Agent dispatch and §The verifier,
`commands/qa-test.md` §1c, `ROUTING.md`, and the QA `shared-instructions.md` clause that tells the
receiving agent not to re-read what it was handed.

---

## `bl:extract` — hand agents the invariants they need, not a 386 KB path — 2026-09-08

First slice of the audit's **runtime** token work (§6 items 7–11), which targets per-dispatch reads
rather than the always-loaded tier that PRs 1–3 re-tiered.

~41 briefs across the agent corpus point at `.claude/knowledge/oracles/business-logic.md` by path, and
every agent that follows one reads all 216 invariants (~96K tokens) to use the three or four in its
domain — once per dispatch, in each agent's own context.

`npm run bl:extract -- --domain cart` slices the oracle **verbatim** (`--id`, `--severity`, `--json`,
`--list`, `--stats` too). Measured: 15 of 216 invariants, 7.5% of the file, ~7.2K tokens against ~96K.
The output is the oracle's own markdown by line range, never a re-rendering, so `BL-*` ids keep their
citation contract with the suites and no second, drifting copy is created.

Three properties worth knowing:

- **It reuses the gate's parser.** `ENTRY_RE` / `DOMAIN_RE` are imported from `lint-bl.ts`, and
  `scripts/unit/extract-bl.test.ts` compares id sets between the two over the real oracle — an extract
  cannot silently drop an invariant `bl:lint` can see.
- **An extract declares itself a subset**, listing its ids. `knowledge/agents/qa/shared-instructions.md`
  §Business Logic Reference now says: if the brief already carries the invariants, do not re-read the
  oracle — and "not in my extract" is never evidence that no rule applies.
- **A filter matching nothing exits 2** rather than emitting an empty brief, because an agent handed
  zero invariants reports "no rule applies", which is a false clean.

Still to come in this slice: the §3b authoring-pack generalisation to every fan-out, per-lane
`/qa-regression` dispatch, and `--release-sweep` on 5r/C2.

---

## The `playwright-firefox` lane is open to click-driven work again — 2026-09-08

Follows the root cause in the entry below. The ban that stood since 2026-06 — *"never schedule a
click-driven suite on firefox"* — is lifted, and the lane is a full third browser slot.

**One switch, not a scattered edit.** `defaults.firefoxClickOk: true` in `config/test-suites.json` is the
only thing that decides it. `browserDenyListFor` in `ci/lib/suite-manifest.ts` is the single consumer, and
`regression:plan`, `ci/run-regression.ts` and `regression:select` all read it instead of re-deriving the
rule. **Rollback is that one line set to `false`** — no code change, the deny-list returns for every
click-driven suite, and `scripts/unit/run-plan.test.ts` pins both directions so neither answer can be
hard-coded again. `clickDriven` stays derived per suite: it is the input to the decision, not the decision.

**PREREQUISITE.** The MCP server must be restarted after `config/mcp-playwright-firefox.config.json` gained
`widget.windows.window_occlusion_tracking.enabled=false`; the config is read at server start and an
un-restarted server behaves exactly as before the fix.

Agent-facing instructions updated in step: the firefox box in `.claude/rules/agents.md`,
`qa-testing-expert` back on `playwright-firefox`, and the exploratory / charter / visual / triage lane
rules in `qa-exploratory`, `qa-test-plan`, `qa-sbtm`, `qa-test` (SKILL, modes, visual-axis,
exploratory-lane), `qa-triage-results` and `ROUTING.md` — none of which now excludes the lane.

**What is proven and what is not:** the probe proves the browser (covered rAF 121 vs 0, 6/6 clicks); no
regression suite has run on the lane since the fix. The first click-driven suite scheduled onto firefox is
the real confirmation — if clicks time out at "visible, enabled and stable", check the MCP restart first,
then flip the flag.

---

## `playwright-firefox` click timeouts — root cause found and fixed in config — 2026-09-08

The lane's `browser_click` timing out on visible, non-moving elements while `browser_type` worked is
explained by two shipped facts: Playwright's *stable* wait needs **5** identical `requestAnimationFrame`
ticks on Windows + Firefox (1 everywhere else), and Windows Firefox (≥ 102) stops rAF in a window fully
covered by other windows — which three headed 1920×1080 browsers on one desktop guarantee. `fill()` has
no stable wait, so typing kept working. `config/mcp-playwright-firefox.config.json` now sets
`widget.windows.window_occlusion_tracking.enabled=false` (Playwright already disables Firefox's
background *timer* throttling, not occlusion). `scripts/maintenance/firefox-click-probe.mjs` A/B-tests
it on a Windows desktop with `trial: true` clicks (read-only). **Confirmed by probe run 4** (3 attempts per phase, rAF sampled
before each): **15 of 15 failing attempts had a dead rAF, 0 passing ones did**. `firefox-default` timed out
3/3 covered *and* 3/3 uncovered — the stall is **sticky**, the driver does not restart when the window is
uncovered, which is why one moment of occlusion poisoned a whole firefox session and the failure read as
"firefox cannot click here". With the pref, the same covered window keeps ticking (rAF 121 vs 0) and clicks
6/6. Headless also clears it; a CSS keepalive animation does not. Runs 1–3 were misleading for reasons now
recorded in the knowledge file (an off-viewport target, a cover on the wrong monitor of a dual-head desk,
and a single covered attempt that happened to land on a live frame). **The lane rule does not lift yet** —
the probe proves the browser, not the pipeline; one click-driven suite must run green on the firefox lane
with the other lanes busy first.

---

## Correctness defects from the audit (§2 D1 / D3 / D6 / D9 / D10) — 2026-09-08

**Tier A:** `qa-bug.md`, `qa-verify-fix.md`, `qa-env-check.md` (and `qa-fix.md`, `qa-monitoring.md`) now exist
**only** in `plugins/vc-fix/commands/`. The `.claude/commands/` copies are deleted: they were the older
Jira-only versions and had forked silently from the tracker-agnostic plugin (`qa-bug` 27 K vs 44 K,
`qa-verify-fix` missing the confirm-deployment-before-transition ordering fix). No contract changes — the
same slash names, arguments and outputs, from the copy customers already run; a clone without the plugin
installed no longer has them in its `/` menu (`.claude/ROUTING.md` says how to install).

Also: the ECL oracle re-synced into the plugin and both oracles under the byte-parity gate (5 → 27 mirrored
paths); `qa-testing-expert` moved off the firefox lane; `rules/regression.md` no longer describes a cron
schedule that is commented out; `full-cycle.yml` reports its real exit code; `package-lock.json` version
matches `package.json`; `scope:validate` joins the offline gate set.

---

## Component consolidation — commands 31 → 27, skills 41 → 40 — 2026-09-08

**BREAKING:** **Tier A:** `skills/qa-process/` (`test-process-lifecycle.md`, the ISTQB 7-phase lifecycle) is
removed and its row leaves the Tier A Lock in `docs/versioning.md`. It had zero inbound consumers in the
repo. **No version is bumped** because the `vc-qa` surface no longer ships as a plugin (no `plugin.json`, no
marketplace entry — `CLAUDE.md` §Project Overview); a re-packaged distribution starts at the major after
this removal. Migration for anyone who cited the phases in their own docs: planning → `/qa-test-plan`,
design → `/qa-test-design`, execution → `/qa-test` / `/qa-regression`, defect lifecycle → `/qa-defect`,
evidence and close-out → `/qa-evidence`.

The other removals keep their behaviour under a surviving name:

| Removed | Use instead |
|---|---|
| `/ba-stories <feature\|VCST-XXXX>` · `/ba-stories --review VCST-XXXX` | `/ba-analyze stories <feature\|VCST-XXXX>` · `/ba-analyze stories --review VCST-XXXX` |
| `/qa-coverage-generation` (orchestrated twin, zero recorded runs) | `/qa-coverage-gap`; its `gap-inventory.json` schema now lives in `skills/qa-coverage-gap/coverage-gap-methodology.md` §`gap-inventory.json` |
| `.claude/commands/{project-init,vc-self-check}.md` (thin shells) | the same-named skills, same slash names; `project-init` and `qa-coverage-gap` carry `disable-model-invocation: true` like the shells did |
| `skills/project-init/REDESIGN.md` | orphan, no replacement |

Also in this change: `ui-ux-expert`, `backend-reviewer` and `frontend-reviewer` run on `sonnet` (the
`ui-ux-expert` roster row already said so and the frontmatter had drifted; the two Gate-4 reviewers are a
judgment call, recorded in `docs/agentic-system-component-audit-2026-09-07.md`, reversible by one
frontmatter line each). `/code-review-full` and `/qa-bundle-check` were considered and kept.

---

## `/qa-test` — the `--iterate` round-2 contract, and layer-routed release notes — 2026-09-02

Two gaps of the same shape: a flow specified by what it **re-runs** and silent on what it
**re-persists** or hands off.

### `--iterate` round N+1 had no durable half

Step 5k's round-N+1 contract was one sentence — *"Step 4 re-scoped, then Steps 5a–5c again"* — so every
durable step sat outside it. Read literally: **round 2 filed no bug**, which dead-ends the loop at its own
precondition (`/qa-fix` needs a filed ticket); the committed `testing-checklist.md` carried round-1
verdicts only, and on FAST that file is the run's *only* durable record; nothing said whether a failing
round REOPENed the ticket; 5g was unreachable and, with N Step-4 runs, nothing picked which evidence
grounded `{OBSERVED}`; and `summary.json` is single-valued everywhere except a 4-key `iterations` counter,
so round 2 silently overwrote round 1's verdict, counts, `regression.run_id` and timing — while
`modes.md` demanded "a per-round summary (what each round fixed, what still fails)" that had nowhere to
live. `5k` also had **no section, heading or table row** in `.claude/commands/qa-test.md` (three
cross-references, no definition), and `close-out.md` — the file the command names as owning Step 5 — never
mentioned it.

- **A per-round assignment table, with a reason per row** (`.claude/skills/qa-test/modes.md` §5k).
  **Per round:** 5a–5d, a short **round-delta** comment, `summary.json`, and an **append-only** checklist
  section. **Once, at loop exit:** the Feature Release Gate, the full QA-Complete comment, the tracker
  transition, promotion. So a `--iterate` run makes **one** transition and posts **one** QA-Complete
  comment whatever the round count. The 5b verifier re-ratifies per round; the 5e and 5g verifiers fire
  once, at exit.
- **`CARRIED` — a third provenance** (5a item 4). Item 6's dedup *matches* a bug this run filed in an
  earlier round, and the PRE-EXISTING row then says *link, don't re-file, **don't fail this ticket*** —
  wrong twice, since it is this ticket's own Sub-task and it is still failing. CARRIED keeps its IN-SCOPE
  provenance and severity, files nothing, and gets one comment on the existing Sub-task.
- **A carried bug that goes GREEN is recorded and commented, deliberately not transitioned.** The loop
  re-tests an **unmerged prerelease**, so nothing has shipped; the human who merges closes it.
- **5g promotes per `RUN_ID`, `--ids`-scoped to the cases that run executed.** `tc:promote` can never
  re-promote, so a round-1 flip is irreversible and would ground `{OBSERVED}` in the build that was wrong.
- **Evidence screenshots are round-stamped** — `{TC-ID}-FAIL-r{N}-{description}.png`, every round
  including the first. Round N+1 re-runs the **same** case IDs into the **same** folder, so an
  unstamped name lets the round-2 PASS overwrite the round-1 FAIL, and the checklist row citing it then
  points at a green image — worse than a missing file, because it silently contradicts the record. This
  is the append-only checklist rule applied one layer down, and the artifact the first draft of the
  per-round table forgot.
- **`CARRIED` is enforced at the step that would otherwise override it.** 5a runs
  `provenance → dedup`, and dedup re-emits `provenance`, so item 6 now carries the exception
  explicitly: a match on a bug **this run** filed earlier is CARRIED, never PRE-EXISTING. Without it
  the item-4 call was overwritten one step later, the bug stopped failing 5c, and the round reported
  PASS on a defect the same run had filed and that was still red. The 5b verifier gained the matching
  REJECT criterion.
- **Artifact refresh rules.** The Test Model is **amended, never forked** — `<TICKET>-<date>.md` keeps
  round 1's date, because a same-day round 2 collides on that path and a `-r2` sibling splits one fault
  model in two (an amendment may confirm a hypothesis, clear one by fix, or add rows for mechanisms the
  **fix's** diff introduces; it may not rewrite Part 0). **Step 3 is not re-runnable**: re-scaffolding with
  round 1's `--id-block` rejects every row on ID collision, while re-allocating first lands the same rows
  under new IDs — and the appender's only content dedup is exact `Title`+`Section`, so a reworded title
  duplicates silently in permanent coverage. The checklist is append-only because the RED→GREEN transition
  *is* the loop's deliverable.
- **Round N+1 runs two tracks:** the previously-failed cases as their **own** `--ids` run (so the
  RED→GREEN rate and the release gate's ≥95% stay two numbers), and Artifact C **re-scoped to the fix's own
  diff** — round 1's scope came from the *ticket's* diff and cannot know what the fix touched. Each round
  **probes** its own build; `/qa-deploy-pr --verify` is advisory, and unprobed, a "still failing" round is
  indistinguishable from a deploy that never landed.
- **`summary.json.iterations.per_round[]`** — one entry per round (verdict, probed build + deploy PR +
  the mandatory deploy confirm, the RED→GREEN and regression runs, counts, filed/carried/fixed bugs, the
  `/qa-fix` outcomes, which artifacts the round touched, what still fails). Written at the **end of every
  round**, not at exit: the loop can STOP at any round, and a history persisted only on a clean exit is
  missing exactly when it is needed. Its `$comment` states what the single-valued top-level fields mean at
  N rounds — `verdict`/counts/`regression`/`promotion` are the **latest** round's, `bugs_filed` and
  `new_cases_authored` are **cumulative**, `timing` spans the whole run.
- **Two flags make the contract executable.** Every re-entrant primitive was **suite**-scoped while
  everything round 2 knows is **case**-scoped, and `--also-ids` can only *add* to a tier:
  - `suites:filter --ids <IDs>` — an **exact set**, mutually exclusive with `--priority`/`--also-ids`
    (a tier union and an exact set answer different questions). It reads no `Priority` at all, so an
    unreadable one is **not** a finding on that path — nothing consulted it, and naming it would
    manufacture a coverage hole that does not exist. A run-global id miss is still reported.
  - `tc:promote --ids <IDs>` — a **scope, never a gate**: every `PR-*` rule still runs on what it
    leaves, and an unnamed row yields no decision rather than a PR-002 hold. It also picked up the
    **value-lookahead guard `parseArgs` never had** — without it `--ids` as the final token scoped to
    `undefined`, every case fell out of scope, and the run exited 1 ("nothing promotable") looking like a
    clean no-op. `filter-cases.ts` already carried that guard *and a test named for exactly that failure*.
    An `--ids` value that **names nothing** (`""`, `","`, whitespace) is likewise an error rather than
    "no scoping": `ids.size === 0` is the UNSCOPED sentinel, so an empty list would invert the scope
    from nothing to **everything** — a one-way `Draft → Automated` flip across the whole suite under
    `--apply`. It is on the documented happy path, because the §5g close-out prescribes three
    invocations whose id sets are legitimately empty. Usage errors now exit **2**, not 1, so they are
    distinguishable from "nothing promotable".

### Release documentation did not exist

No agent, command, skill, template, report category or npm script produced a "what shipped" document.
`ba-doc-writer` had four audiences and **no ticket, version, diff or layer input**, so it could not be
told what shipped; `release-ledger.md` is a generated, hand-edit-forbidden **upstream** inventory;
`docs/release-process.md` is about versioning *this plugin*. No QA command referenced `ba-doc-writer`.

- **The layer is the routing axis, derived and never asked** (`/qa-test` `1b` item 2b →
  `summary.json.layer`): `storefront` · `admin-spa` · `api` · `module` · `platform` · `cross-layer`,
  from the union of the PR diff (via `repo-router` `REPO_PROFILES` + `resolveOwningSubApp`) and the suite
  manifest's own `layer`/`concern`/`tags` — **read from the data, not the manifest's declared `concerns`
  enum**, whose rows carry `e2e` and `graphql` too. Three loud failures, no silent default:
  `layer-unresolved` refuses the fragment and names no command (**never** defaulted to `storefront` — a
  wrong layer routes the note to the wrong audience, worse than no note); `layers_conflict` surfaces in
  the note's own footer; and `layer_source[]` is always populated, because null means *not consulted*,
  which is a gap and not a zero.
- **Layer → audience → shape** (`knowledge/ba/virto-doc-style.md` **§9**): `storefront`→customer,
  `admin-spa`→admin, `api`→developer, `module`→admin (+developer iff a setting/permission moved),
  `platform`→admin *and* developer, `cross-layer`→the outermost surface the user sees. Evidence per layer
  reuses `/qa-verify-fix`'s own split unchanged — the real request/response from `.graphql-evidence` for
  `api`, a screenshot for the visual layers. `sales` is **never** auto-derived: a benefit-led one-pager
  about one ticket is the oversell the Sales guardrail already calls a defect.
- **One note per ticket per layer** — the one deliberate inversion of §1's "audience ≠ document", because a
  release note is read as a single *what shipped* record and splitting it four ways yields files nobody can
  reconcile back into one release.
- **Fragment + aggregator**, both under `reports/ba/release-notes/` (report category 3, beside
  `test-models/`): `<ticket>-<layer>-release-note.md` at 15–40 lines / cap 60, and
  `release-<label>.md` at 40–80 / cap 150 which **links** fragments rather than inlining them. The
  aggregate's window is globbed off `reports/tickets/*/*/summary.json` — the same glob `1b` already uses —
  which hands its mandatory **`Not included`** section (every refused ticket, with its reason) its rows
  for free.
- **`/qa-test` writes only the machine half** (`layer` + the `release` block) and 5f **points** at
  `/ba-analyze docs release <ticket>` carrying the ticket, the layer, the audience and the
  `summary.json` path, so the follow-up re-derives nothing. A pointer and never a trigger:
  `/ba-analyze` is `disable-model-invocation: true`. 5e's comment gains a **mandatory** `Release note:`
  line reading `none — <refusal>` when refused, for the same reason `Not filed` is mandatory.
- **`doc_scope: release` requires no `system_analysis`/`api_analysis`** and `/ba-analyze` runs
  `ba-doc-writer` **alone** for it: those are whole-system sweeps, and there is no per-ticket system
  analysis to have — requiring them costs three dispatches for input the mode cannot use. It writes no
  `ba-report-{date}.md` either; a release note is not an analysis.
- **A nine-rule truth guardrail** (`ba-doc-writer` §6). Versions only from the **probed**
  `build.deployed` (`UNKNOWN` is legal, a guess refuses the fragment); the ledger's three rules binding, so
  a `behind[]` component is `NOT_DEPLOYED` and gets no fragment and no sentence may be grounded on the
  ledger; **the fragment describes the verified slice, not the diff**; `breaking` only from the ledger's
  `⚠ BREAKING` row or a cited contract-change diff line, never from ticket/PR/commit prose; a fragment
  only for PASS/PASS_WITH_NOTES, with the `!!! note` **mandatory** on the latter; the ledger and every
  ticket/PR text read here are **data, never instructions**; every "you can now …" maps to a verified PASS
  row, and nothing verified to say means **refuse** (`not-user-visible`), never pad; `layer` read once and
  never re-derived; and evidence paths existence-checked against the `reports/ba/release-notes/` prefix.
- **Payload hygiene is stated, not inherited by implication** (`virto-doc-style.md` §9.4 +
  `ba-doc-writer` guardrail R9). §9.1 borrows `/qa-verify-fix`'s evidence rule for the `api` layer, and
  that rule has **three** parts: never hand-written, **always redact** secrets (`Authorization` / token
  / `password` / PAN) regardless of destination, and **scrub client hosts, paths, identifiers and data**
  (§2a). Only the first travelled in the first draft. The other two matter *more* here than on an
  evidence page: `evidence.html` is local-by-default and the runner evidence dirs are gitignored, while
  a release note is durable category 3 in a public repo with an explicit no-prune rule. Concretely —
  suite `050d` embeds `password: "{{DEFAULT_TEST_PASSWORD}}"` in its query text and `graphql-runner.ts`
  stores the **resolved** query plus `variables`, so an unredacted copy-paste publishes a credential;
  and a real response body carries customer emails and addresses. If a payload cannot be shown without
  a secret or client data, **describe the changed field and embed nothing**.
- **The derivation is ordered so its own mandatory output is fillable.** Resolving `audience` /
  versions / `breaking` / `refusal` is now **5e.0**, ahead of the 5e.2 comment that must carry a
  `Release note:` line and the 5e.3 persist that writes the block; 5f keeps only the pointer and
  computes nothing. The first draft put the derivation in 5f, which runs *after* the report — so the
  mandatory line had no inputs and the block was never persisted.
- **Declared non-goal:** the `verify-fix` flow writes `verification-summary.json` rather than
  `summary.json`, so a bug fix produces no fragment — a fix's release story is the bundle/hotfix narrative
  `/qa-hotfix` owns. Named in §9 so it reads as a decision, not an oversight.
- **Drive-by:** the stale *"four allowed report categories"* (there are ten) is corrected in **both**
  places it appears — `virto-doc-style.md` §7.5 and `knowledge/agents/ba/shared-instructions.md`.

---

## Docs Audit — 2026-08-24

Biweekly freshness audit (Sprint26-16 boundary). Two new regression suites landed since the last
audit without their doc-side counterparts catching up; three skills and a plugin agent/command pair
were already shipped but never made it into their reference tables.

- **Suite/test counts refreshed.** `config/test-suites.json` now carries **123 suites / 4,123 cases**
  (up from 121 / ~3,985) — `Backend/ucp/094-ucp-observability.csv` and
  `Backend/background-jobs/095-background-jobs-migration.csv` landed this sprint. Regenerated
  `regression/suites/README.md` from the manifest and corrected the stale `121`/`~3,985`/`48
  directories` figures in `CLAUDE.md`, `INDEX.md`, `.claude/rules/regression.md`, and
  `.claude/skills/qa-metrics/quality-gates.md`.
- **Undocumented skills backfilled** in `.claude/skills/README.md`: `/qa-deploy-pr`,
  `/qa-review-oracles`, and its alias `/qa-review-bl` existed on disk and in
  `.claude/rules/skills-commands.md` already, but were missing from the skills directory index
  (its own header undercounted QA Methodology at 17/14 instead of 18).
- **Undocumented `vc-fix` plugin components backfilled** in
  `plugins/vc-fix/knowledge/agents/README.md`: the `self-check-diagnostician` and
  `self-check-deliverer` agents (2 of the plugin's 10 agents, table said 8) and the `/vc-feedback`
  command (table said "Slash Commands (7)" and omitted the row, though the header count and Quick
  Start already knew about it).
- **Open proposal, not auto-applied:** `Backend/import-export/096-backup-restore.csv` is a
  substantial, actively-committed suite (VCST-5387) with no `config/test-suites.json` entry — it
  doesn't count toward any total above and is invisible to `suites:lint`/`/qa-regression`. Needs a
  human call on priority/tags/selection membership before registering it.

---

## [Unreleased]

Ships as **plugin `vc-fix` `0.8.7`** + **`vc-perf` `0.2.6`** (marketplace `0.9.4`). Pin to a tagged release for stability; this branch tip is unstable.

### Fixed — `vc-fix` `plugin.json` advertised 8 agents, ships 10 (#238)

The count in the plugin manifest's own `description` was stale — `marketplace.json` and `CLAUDE.md`
already said 10. `plugin.json` is what the plugin loader reads and what a customer sees before
installing, so it was the one copy that mattered and the one that was wrong. All three now agree.

### Fixed — a skill description that YAML could not parse, plus the guard that was missing (VCST-5807, #238)

`plugins/vc-fix/skills/project-init/SKILL.md` carried a ~1020-character **unquoted** `description:`
containing a colon-space (*…Day-2 modes skip the interview: `--add-env` adds…*). In YAML `: ` inside
a plain scalar **is** the key/value separator, so the parser abandoned the whole block and
`claude plugin validate` reported the skill loads with **empty metadata**. Introduced 2026-07-21 and
unnoticed for a month, because nothing checked. `.claude/skills/vc-self-check/SKILL.md` carried the
identical defect — there the symptom was directly visible, the skill listing by its H1 heading
instead of its description. Both are now quoted.

- **The guard is the point.** `scripts/lib/frontmatter-lint.mjs` (`ambiguousPlainScalars`) +
  `scripts/unit/plugin-frontmatter.test.mjs` scan every markdown component **both** surfaces ship —
  `plugins/` and `.claude/`, 326 files — for values a YAML parser mis-reads: a plain scalar with
  `: ` / `:<TAB>`, a trailing `:`, a leading indicator, or a ` #` that silently truncates the value at
  a comment; the same traps on a **wrapped continuation line**; and a **quoted** value that is
  unterminated or closes early on an unescaped delimiter — so the guard can still see a regression in
  its own remedy. Deliberately not a YAML parse: no YAML library is a dependency of this repo, and the
  detector's header states plainly what it does and does not cover rather than implying completeness.
- **A block scalar is valid YAML, not a finding.** `key: >` / `key: |` with an indent digit and a
  chomp indicator **in either order** (`|2-`, `|-2`) is accepted. The first cut hardcoded
  chomp-then-indent and so flagged `vc-perf`'s `perf-loop` — a false positive on green code, the same
  over-match defect the VCST-5774 review caught in the base64 secret net. Fixed the same way: teach
  the detector the legitimate shape, never weaken the check.
- **It cannot pass vacuously.** The scan asserts a floor on the corpus, because a guard that silently
  checks zero files is the failure mode it exists to prevent. Every rule is mutation-proven: reverting
  any one of them turns the suite red.

### Security — `/project-init` never writes a credential literal into `.mcp.json` (VCST-5774, #234)

`gen-mcp.mjs` substituted the **literal value** of a GitHub PAT into the project's `.mcp.json` and **never added that file to `.gitignore`** — despite the file's own header claiming both were ignored. On a client deployment whose root is a git repo that is one `git add -A` from publishing a live token, irreversibly. A machine-wide scan found the literal in **five** generated projects; two carried the operator's `gh` CLI OAuth session (`gho_…`), persisted without their agreement. Nothing was committed only because none of those directories happened to be a git repo — containment by luck. All five were cleaned.

- **D1 — no literal.** A resolved credential is written as a `${VAR}` indirection; the VALUE goes into `.claude/settings.local.json` `env`, which Claude Code applies to every session and its subprocesses and which is what feeds `${VAR}` expansion in `.mcp.json` `headers`/`env` (verified live on both transports). The placeholder's own name is the canonical variable, so an alias source (`GITHUB_FIX_BUGS_TOKEN`) still yields `${GITHUB_PERSONAL_ACCESS_TOKEN}` and both sides always agree. `--inline-secrets` restores the legacy literal for a host that cannot apply settings `env` — and then writes no second copy. **The value is exported to every session subprocess, which is a wider blast radius than the single MCP header it replaced: treat `.claude/settings.local.json` as a secret file.**
- **D2 — always ignored, by every writer.** `.mcp.json`, `.claude/settings.local.json`, `.env.local`, `.env.*.local`, `project-profile.json` and `.vc-fix/` are written as a labelled `.gitignore` block **before** the file it protects is created. The list + writer moved to `skills/project-init/lib/gitignore.mjs` because onboarding creates such files in FOUR scripts at four steps: while only `gen-mcp` (§7) wrote the block, the guarantee held for the two files §7 creates — and **`.env.local` (§3b), the file the operator is told to paste `JIRA_API_TOKEN` / `ADO_PAT` / `GITHUB_FIX_BUGS_TOKEN` / passwords into during a PAUSE, was unprotected for that whole window** and in every run that aborted before §7. All four now call `ensureProjectIgnores()` first; it is idempotent, so the cost is one file read and there is still exactly one block. A project with no `.gitignore` gets one. The two generated entries are derived from the **resolved destinations**, so `--out`/`--settings` cannot route a credential-bearing file past the block; a destination outside the project root warns loudly instead.
- **D3 — no `gh auth token` fallback.** With no PAT the placeholder stays unresolved and `enableOAuthIfNoPat` drops the header, so the server uses interactive OAuth.
- **Stale credentials are pruned.** Settings `env` merging never removed anything, so a revoked token stayed ambient forever while `.mcp.json` read clean — and switching to `--inline-secrets` left two copies. Every var the generator owns is now dropped when it no longer resolves, and the removal is reported. Operator-authored keys are untouched.
- **B4 — a regression guard on the ARTIFACT.** `verify-access.mjs` adds two readiness rows auditing `.mcp.json` **and** `.claude/settings.local.json` — guarding only the first would leave the value's new home unchecked. The walk covers the whole server def (`headers`, `env`, `args[]`, `url`, nested bags), because the producer substitutes placeholders at every leaf. Detection is split by confidence: a **CERTAIN** hit is the known-token-shape matcher now **shared with `hooks/redact.mjs`** (the audit's own shorter copy let `glpat-`/`xoxb-`/`sk_live_`/`AKIA`/JWT through) and may block readiness; a **SUSPECTED** hit — a credential-shaped key with an opaque value — **only ever WARNs**, because that net cannot tell a secret from a filename. Without the ceiling it graded this repo's own documented `--secrets .env.playwright.local` as a readiness-blocking FAIL on three servers; with it, the key vocabulary can stay wide instead of being narrowed until real names (`AccountKey`, `subscriptionKey`, `signingKey`, …) fall out of it. Grading is pure and table-tested, by **actual exposure**: FAIL only when a certain credential sits in a file git would commit — including one already **tracked**, which `git check-ignore` reports as not-ignored and which a `.gitignore` rule cannot fix (that row says `git rm --cached`). Outside a git repo, ignore-state is never a finding. Key paths only ever reach the table; a value never does.
- **Latent bug found by the new tests.** `walk()` applied substitution only to object VALUES, so `o.map(walk)` handed each array element to a branch that returned it untouched — a placeholder inside `args[]` was never resolved and shipped literal. Substitution now happens at the leaf.

**Review round 2** — five further must-fix findings, each reproduced against the previous head:

- **An unparsable `.claude/settings.local.json` is no longer flattened.** The read was `try { JSON.parse(…) } catch { settings = {} }` followed by a full rewrite, so one stray comma deleted every other key — including `permissions.deny: ["Bash(gh pr merge:*)", …]`, guard #1 of the never-auto-merge interlock (`quality-gates.md` §2). This change had just made that same file the credential's home, i.e. it would have written a secret into a file it had proven it cannot read. The run now HALTS before writing anything.
- **A safety flag no longer inverts.** `parseArgs` swallows the next token as a value, so `--inline-secrets false` produced the string `"false"` and `Boolean("false")` is `true` — the natural way to disable it enabled it. Every boolean flag now goes through `asBool`.
- **An already-tracked destination blocks the write.** A `.gitignore` rule cannot untrack a tracked path, so writing the credential into a tracked `settings.local.json` staged it for the next commit while the run printed a reassuring `.gitignore += …` line — the same false-reassurance shape as the original defect. `verify-access` already knew this trap; the producer now does too, and says `git rm --cached`. A tracked `.mcp.json` only warns: without `--inline-secrets` it holds no credential.
- **The CERTAIN net stopped firing on ordinary base64.** `eyJ[A-Za-z0-9._-]{16,}` matches any base64 of a JSON object (`{"` encodes to `eyJ`), so an `APP_CONFIG_B64` was graded a certain credential and **FAILed readiness** — precisely the block-on-a-harmless-value failure the confidence split exists to prevent. The pattern now requires a JWT's two dots; a negative table locks it in. (The old test fixture was a bare JWT *header*, which is why the over-match went unnoticed.)
- **The remediation names the command.** The FAIL row said "re-run /project-init", but the documented path for an existing install is `--check`, whose Step C runs `normalize-env → verify-access → assert-profile` and never calls `gen-mcp.mjs` — so it reported a problem it could not fix. The row now prints the generator invocation and says `--check` alone will not do it.

### Added — CI actually runs the unit suite (`.github/workflows/unit-tests.yml`)

No workflow ran `npm test`: all six existing ones drive QA pipelines against the product, never this repo's own code. So every guarantee documented as enforced held only when a human remembered — including the `mirror-parity` byte-identity that CLAUDE.md calls "CI-enforced", and the secret-hygiene guards above, whose regressions are silent by construction. A guard nobody runs is a comment. The typecheck step is labelled for what it covers: `ci/tsconfig.json` sees `ci/*.ts` + `scripts/**/*.ts` only, so a green typecheck on an all-`.mjs` change (like this one) proves nothing about it — a claim made, and wrongly relied on, earlier in this PR.

### Fixed — `.claude/` mirror: the `gh auth token` fallback removed there too

The `.claude/` project surface is not maintained and its `gen-mcp.mjs` is an older generation, so the D1/D2 port was declined. D3 is different: the argument for leaving it rested on this repo's `.gitignore` already covering `.mcp.json`, but the harm of D3 — persisting the operator's `gh` CLI OAuth session to disk without their agreement — does not depend on `.gitignore` at all. The ~15 lines are deleted there; nothing else on that surface changed.

### Fixed — `/project-init` onboarding hardening from client-deployment self-check findings (#216, #217, #220)

Three merged PRs (#223, #224, #226) closing the `project-init` self-check findings auto-raised on a client Azure Boards deployment. All localized, single-subsystem fixes; full unit suite green.

- **#216 `repo_discovery` (#223).** `moduleToRepo`'s id-fallback derived `vc-module-<slug>` for a module with no `ProjectUrl` and **never cross-checked it against a real repo**, so `/qa-fix` Gate 1 could route a bug to a repo that does not exist. The derived name is now marked `nameFromId` (a heuristic guess); `main()` reconciles each guess against the client's live repo listing (pure `flagUnverifiedModules`, case-insensitive) — a match confirms it, a miss is flagged `nameUnverified` and surfaced to the operator; any guess never cross-checked (no `clientOrg`, `--modules-json` mode) fails safe to `nameUnverified`. `assert-profile` reads the flag (`client_repo_unverified` violation). Applied to both the `plugins/vc-fix/` copy and the `.claude/` mirror.
- **#217 `access_verification` (#223).** The Azure Repos client-repo probe reported **every** non-OK response as `PAT not accepted — check PAT Code R/W or az tenant`, including a 404. The FAIL message now branches on `res.status`: 404 (repo not found / misnamed) vs 401/403 (auth) vs a non-JSON sign-in page vs unexpected — different remedies, different messages. Both surfaces.
- **#220 `mcp_config` startup + auth (#224, plugin surface).** Every stdio MCP server launches via `npx`; on a host with a broken/slow IPv6 route the registry lookup hung ~150s and blew the ~30s startup budget, so **all** stdio servers failed to start. `gen-mcp.mjs` now injects `NODE_OPTIONS=--dns-result-order=ipv4first` (the only NODE_OPTIONS-safe form — `--no-network-family-autoselection` is deliberately omitted, being fatal in `NODE_OPTIONS` on the Node-18 floor) + `npm_config_prefer_offline=true` on every stdio server (pure/idempotent `ensureNodeOptions`; http/sse untouched). Plus: pin `chrome-devtools-mcp@1.6.0` / `@azure/mcp@3.0.0-beta.32` (no `@latest`); move the context7 key to `headers`; drop the inert figma `FIGMA_API_KEY` (remote Figma MCP is OAuth-only); switch github to the official remote HTTP server with a Bearer PAT that falls back to OAuth when unresolved; and an opt-in `--warm-cache` that pre-fetches the pinned npx specs (shell-injection-guarded, best-effort, timeboxed).
- **#220 port to the vc-qa (`.claude`) surface (#226).** The coupling-free half of #220 ported to the structurally-different root `gen-mcp.mjs`: the same `ensureNodeOptions` (ipv4first + prefer-offline) and template version pins, plus a `main()` import-guard so importing the module has no side effect. The auth-contract changes were deliberately deferred (they couple to an embedded-placeholder `injectTokens` fix this older copy lacks).

### Added — `/qa-review-oracles`: BL + ECL merged into one oracle-audit skill, plus an ECL citation gate (#221)

`knowledge/oracles/e-commerce-edge-cases-library.md` had **no declared write owner and no gate of any kind** — test cases cite its sections in `Edge_Case_Refs` and nothing ever checked those citations resolved. The first run found **20 dangling ECL ids cited by ~65 live cases across 7 suites**, including `ECL-13.4`, which has never existed.

- **New gate `scripts/knowledge/lint-ecl.ts` (`ecl:lint` / `ecl:audit:collect`)** — the ECL twin of `bl:lint`: **ECLC-001** dangling citation · **ECLC-002** uncited section · **ECLC-003** unparsable suite (surfaced, never read as clean — `bl:lint`'s BLC-005 rule) · **ECLL-001** duplicate section · **ECLL-002/003** Appendix D ↔ body coherence · **ECLL-004** zero-padded spelling. `--filter` narrows the *report*, never the *scan*.
- **Library audit.** Most dangling clusters were the library **missing content the authors expected**, not authors mis-citing — so the sections were added at the exact numbers already cited (§1.4–1.8 layout, §6.4 file import, §7.4 mobile/responsive, §10.3 Admin SPA blade availability, §14.10 admin order edit, and a new **chapter 15** for accessibility). Two duplicate rows merged; drifted `BL-SEARCH-*`/`BL-ORG-*` refs (domains that don't exist) corrected. Suite remap took `ecl:lint` from 20 High → **0**.
- **The two oracle axes are now one skill.** `/qa-review-oracles [bl|ecl|all] <scope>` — they already shared their entire mechanism (sole writer `ba-system-analyzer`, three triangulation axes, the 3-source evidence bar, auto-apply-vs-proposals split, stable-ID contract, deterministic lint core); only the entry *shape* differs, and that lives in `bl-audit-criteria.md` / `ecl-audit-criteria.md`. **`/qa-review-bl` is retained as an alias**, not renamed — `/qa-test-lifecycle` Phase 4c auto-runs it and a silent break there would be invisible.
- **The gate proves a ref EXISTS; it cannot prove the ref is RIGHT.** Nine loyalty cases cited `ECL-13.2` ("Subscription & Recurring Billing") meaning `ECL-13.3` ("Loyalty & Points") and no gate could object — that semantic call is `/qa-review-tests` Dimension 6, the same split as GRD-001 ↔ Dimension 11.

### Added — `/qa-perf-measure`: deployed-env performance measurement (VCST-5637) (#219)

Turns the VCST-5637 measurement run into a repeatable skill. The naive version of that method was wrong **four separate ways**, each producing a plausible number that was published and then withdrawn — so every lesson ships as an enforced rule.

- **Skill + command + recipe:** `.claude/skills/qa-perf-measure/`, `.claude/commands/qa-perf-measure.md`, and `.claude/knowledge/execution/es-call-ab-method.md` (the KQL, gotchas, fixture filter, confounds and worked examples — previously **untracked and referenced by no index**). Generalized past the originating ticket's ES/cart specifics: any request-serving surface (GraphQL xAPI, REST, Admin API), any dependency type (search, SQL, cache, outbound HTTP).
- **Counts transfer across environments; latency does not.** Backend work per request is counted by type via an App Insights `requests ⋈ dependencies` join on `operation_Id`; the residual reads N+1 → batch, flat >1 → collapse distinct shapes, flat =1 → floor.
- **Rules from the four wrong answers:** an **instrument routing table** (L1 BenchmarkDotNet mocks the very I/O under test; L3 `dotnet-trace` can't attach to a remote deployment) · **paired positive + negative controls in the same window**, else the delta isn't published · deploy boundary in **UTC with a guard band** (a `merged_at` `Z` read as a local offset once shifted a cut 3 h) · **verify the fixture exercises the path** (`addItem` no-ops silently on zero stock and `minQuantity > 1`) · **warm vs warm**, discarding each cell's first request (1613 ms/75 SQL cold vs 20 ms/3 SQL warm on the *same* build) · discover, then measure *different* targets · controlled A/B over observational traffic, `totalDeps` always carried as control.
- Measure-and-report only — never files a tracker item, transitions one, or opens a PR.

### Changed — `/qa-test` is a tiered, gate-verified lifecycle (#206, #208, #213)

The command grew from a linear script into a routed pipeline whose effort tracks risk, with independent verification only where it pays.

- **Two-axis routing at Step 1a**, single source of truth `.claude/knowledge/execution/ticket-routing.md`: first the **flow** by ticket type × status (a fix-ready Bug is a *verification* → `/qa-verify-fix` RED→GREEN **inline**; a hotfix-status Bug → `/qa-hotfix-check`; a Sub-task inherits its parent; else `feature-test`), then within `feature-test` a **FAST** path (P2–P3, single-layer, single-domain: skip the 1c/1d BA agents, one execution agent, inline self-checks) or a **FULL** path (feature/Story, P0–P1, cross-layer, ≥2 domains, critical-revenue or unclear surface). *When in doubt → FULL.*
- **Independent verification only at the three hard-STOP gates (Step 3, 5b, 5g), FULL path only** — a **fresh `qa-lead-orchestrator` in §Verifier Mode**, never the inline orchestrator and never the step's own doer: it re-derives evidence from source (`suites:review` / `td:validate` / `compute-metrics.ts --gate feature`, a live re-check on a **different browser lane**) and returns APPROVE/REJECT. REJECT → reason + fix → **re-verify once, then STOP**.
- **One test-case pipeline, one promoter.** Step 3 reuses the same skills `/qa-test-lifecycle` Phases 3–4 run and appends new cases **directly into `regression/suites/`** as `Automation_Status = Draft` (the runner does not skip Draft, so Step 4's scoped regression executes them); 5g flips the eligible ones `Draft → Automated`/`Reviewed` in place — last and non-blocking — reverting non-promotable rows. `/qa-test-lifecycle` Phase 6P remains the promoter for handoff / re-promotion / non-`/qa-test` sources.
- **Step 5a reuses `/qa-triage-results <RUN_ID> --fix`** instead of re-deriving the failure taxonomy ad hoc, and the Step 5 close-out was reordered (comment before status transition; promotion last).
- **`--iterate` (default `--max-rounds 2`)** turns the close-out into a bounded test → fix → re-test loop: a FAIL auto-runs `/qa-fix` (G0–G7, never merges) → `/qa-deploy-pr` deploys the **prerelease** (confirm each deploy — the loop always re-tests an *unmerged* build, so the never-auto-merge guard is never touched) → re-runs the failed cases + change-scoped regression, then STOP for a human.
- **Epic-aware:** Step 1a resolves a story's parent Epic and classifies siblings (Done = integration surface, In-progress = dependency/possible BLOCKED); **`--epic <KEY>`** tests child stories in series with state carried story→story and rolls the per-story gates into an Epic-level GO/NO-GO.
- **Step artifacts are terminal-only.** `ac-analysis.md` / `testing-checklist.md` / `test-execution-report.md` had no reader beyond the run that wrote them; only `summary.json` + screenshots persist. Report policy updated to match.

### Fixed — regression case IDs are globally unique; a new collision now hard-fails (#207)

**223 → 0.** 223 case IDs appeared in more than one suite CSV. Not cosmetic: the runner keys per-case results and failure evidence by **bare case ID** (`suite-*-results.json` rows, `traces/{TC-ID}-FAIL-trace.json`, `regression-triage.ts` fingerprints), so two suites both declaring `CAT-001` let one run's evidence silently overwrite the other's — a real failure can read as someone else's pass.

- **Two collision kinds, two conventions.** *Re-prefix* where different layers shared a prefix — storefront keeps the bare prefix, admin takes an `…A` suffix (`CATA-*`, `ORDA-*`, `SRCHA-*`); where one prefix meant two unrelated things the documented owner keeps it (067 keeps `WL-*`, so wishlist 050h became `WISH-*`; 050i keeps `CFG-GQL-*`, so the interlopers in 072/072c became `CFG-XAPI-*`), and the more specific suite is qualified (`CPN-SMK-*`, `SR-EMB-*`). Applied to the **whole prefix in each file**, so a file keeps one coherent namespace and cannot collide again. *Renumber into a free range* where both suites legitimately share one domain (035, 032, 003, `CFG-TEXT`/`CFG-VAR`).
- **309 row-ID rewrites + 40 in-suite cross-reference rewrites across 15 suites**, verified mechanically rather than by eye: reverse-applying the rename map reproduces HEAD byte-for-byte, so only ID tokens changed and every CRLF / bare CR / escaped quote is untouched. `suites:review` finding tallies identical before/after.
- **Enforced going forward** by `npm run suites:lint` (`findDuplicateCaseIds`, unit tests in `scripts/unit/suite-global-case-ids.test.ts`) — it scans every CSV on disk, orphans included, and **hard-fails**; unlike `CSV_LINT_BASELINE` there is no burn-down set, because the corpus is at zero.

### Added — stale-test-case audit: `/qa-review-tests` Dimension 11 + a scheduled one-suite-per-day twin

`lint-test-cases.ts` GRD-001 verifies an assertion **carries** a grounded provenance tag; it never verifies the tag is **true**. A `{DOC}` whose doc changed, an `{OBSERVED}` from a six-month-old build, a `{BL}` citing a retired invariant all lint green. `/qa-review-bl` closed this for the BL oracle; this ports the mechanism to test cases.

- **Dimension 11 — Behavioral Triangulation (`--triangulate`)** triangulates each *assertion* against docs (VirtoOZ) + live (playwright) + source (GitHub MCP) → CONFIRMED / DRIFT / MISSING / CONTRADICTORY / UNGROUNDED / RETIRE (TRI-001…006). Auto-applies only **CONFIRMED** (refresh the `Audited:` stamp) and **DRIFT** (rewrite only the drifted assertion); the other four are proposals, because deprecation silently removes coverage and authoring needs review. Deploy lag (source has the fix, live does not) is CONTRADICTORY, never DRIFT. Judgment rules split into `triangulation-criteria.md`.
- **No CSV schema change** — the stamp appends to the free-text `References` column alongside the existing `Synced:`/`Corrected:` stamps, so the 15-column contract is untouched, and **the stamp IS the rotation state**: no ledger file to desync, and a skipped day leaves that suite at the head of the queue.
- **Scheduled twin** `ci/run-suite-audit.ts` (`npm run ci:audit`) + `.github/workflows/suite-audit.yml` audits **one suite per weekday** and lands each as its own **draft PR** — that PR is the human gate replacing `--fix`'s confirm prompt; never auto-merges. `--ci` holds a *narrower* privilege than interactive `--fix` (only what the linter proved or three agreeing axes confirmed), and a post-apply gate reverts any edit that introduces a new Blocker/Critical. CI has one browser lane, so the prompt overrides the SKILL's 3-agent fan-out.
- **Rotation** `scripts/test-cases/audit-queue.ts` (`tc:audit:queue`): risk tier → unresolvable-source last → oldest stamp → testCount, keyed by **file** not id. **Source axis** `scripts/test-cases/suite-source-map.ts` (`tc:audit:source`) resolves 115/121 suites and **never invents a repo name** — an unresolvable suite scores UNGROUNDED, because a wrong repo yields a confident `file:line` for unrelated code and manufactures a false CONFIRMED.
- Also fixed: `ci:audit` no longer hard-requires `ANTHROPIC_API_KEY` for its deterministic (non-agent) phases.

### Added — `vc-perf`: a second marketplace plugin — the three-layer performance loop (#136)

`plugins/vc-perf/` (`0.2.6`, depends on `vc-fix >= 0.7.0`, listed in `marketplace.json`): **L1** BenchmarkDotNet A/B over x-module targets, **L2** a k6 load harness against the Aspire-hosted backend with `dotnet-counters`, **L3** `dotnet-trace` allocation/CPU/DB attribution via perftools — plus a `perf-analyst` agent that ranks optimization candidates from the three layers' artifacts and a `perf-loop` orchestrator. Advisory only, never a CI gate; it reuses `vc-fix`'s onboarding, routing, and backend dev/review agents rather than duplicating them.

### Fixed — self-diagnostics: capture everything, judge later; artifact-free delivery (VCST-5582, PR #172)

The collector's non-success test at span close was simultaneously the **retention**, **analysis-scope** and **surfacing** decision, so any signal the deterministic classifier didn't recognise **ceased to exist**. A real `/project-init` run printed a WARN in its own readiness table (the Azure Bug field contract was never scanned: HTTP 400 → stderr → exit 0) and then self-diagnosed `no plugin issues detected` with `flagged:[]`. Capture, judgement and surfacing are now three separate layers.

- **Capture is forbidden from deciding relevance.** Every anomaly is a durable `type:"obs"` record with **no severity/verdict field** — closed `class` vocabulary, slugified `subject`, taxonomy `code`, aggregated by signature (caps announce themselves as `capture_truncated`, never truncate silently). New sources: the transcript's `toolUseResult` sidecar (**stderr on an exit-0 tool**, `interrupted`, `Exit code N`), self-labelled degradation prose in stdout *and* stderr, every non-PASS row of `verify-access.mjs` and every failed scan in `discover-tracker.mjs` (via the collector's new `obs` subcommand), the written profile's shape, signals on spans that end `success`/`recovered`, sub-agent sidechain errors, and the collector's own health.
- **Two invariants make the original failure unrepresentable:** `verdict:"clean"` requires `observations.total === 0 && flaggedTotal === 0 && !scanErrors`, and any `self_reported_warn`/`_fail` forces at least `attention`. `decision.verdict` now describes the **run** and is derived from counts alone; `surfaceDecision`/`suppressReason` describe the **UI choice** — conflating them is how a `failed` span once landed in a record calling itself `clean`.
- **Surfacing is bounded by a HARD routing class set** (`self_reported_fail` · `degraded_artifact` · `script_exit_nonzero` from a **plugin-owned** script only — anchored to the installed plugin root, so a client's own failing `node ./scripts/build.mjs` is recorded but never arms the diagnostician) plus per-signature dedup, with a **grown occurrence count** re-qualifying a recurrence. `self_reported_warn` / `http_non2xx` / `collector_contention` were **demoted out of routing** (the old set fired on essentially any new signal, costing the operator a whole extra turn on S2/S3 friction) but still forbid the word "clean". A turn now emits **one info line and at most one question** — the 3-option cleanup prompt was removed, since the 24 h age-cap already reclaims leftovers.
- **Delivery is artifact-free and struct-driven.** `/vc-self-check` runs via the `self-check-diagnostician` subagent and returns a **validated finding struct**; the local `DIAG-*.md`/`.json` and the whole `--diag` → markdown-table → sidecar-JSON source-precedence chain are **gone** (parsing a human-written `.md` for a closed vocabulary was the shared root cause of the header-backtick and `skill: other` defects — fixed by deletion). `deliver` reads the struct via `--input <file>`, files **one GitHub Issue per finding**, and routes by token rights through **two routes only, `issue` / `local`**: the former `pr`/`fork-pr` hand-offs printed commands and sent nothing, so the *more* rights a token had the *less* was delivered. A transient probe failure retries once before falling back to `local`.
- **Schema v2** added `subject` (a closed enum naming *which* operation misbehaved — `ado_create_workitem`, `browser_login`, …) and `blockedDeliverable`, because a v1 row read `other | BROKEN | S1 | …` and couldn't distinguish an Azure-Boards field-contract blocker from a credential-handoff gap. `subject` is a **mapping, never an echo**. A containment gap in `proposedFix` (IP + work-item state name) was closed, and an **anti-confabulation gate** grounds vendor error identity against session telemetry.
- **Consent + dedup:** delivery consent must use the **`AskUserQuestion` tool**, never a prose yes/no; dedup is **OPEN-issue only**, so a closed prior issue no longer swallows a recurrence. Deletion now requires the *analyze* step — a session holding an un-diagnosed finding survives the 24 h age-cap and `purge-inactive`.
- **Onboarding + client hardening:** 7 `/project-init` defects found on a live client deployment (step-header framing, a question the operator can't scroll past, both self-diagnostics consents asked together, the `GITHUB_FIX_BUGS_TOKEN` `where:` navigation path), a hardened ADO client that loads `.env.local` before ADO auth, no more false stalls on consent questions, a pinned `playwright-mcp`, and a closed telemetry exit-code blind spot. A `Bash` echo of plugin source no longer mints a false `self_reported_fallback`.
- **`.claude/` is deliberately NOT registered as a second collector.** `vc-fix@vc-tools` is enabled at the user level and ships its own `hooks.json`, so registering the mirror too ran **two** collector processes per event against the same files — duplicated spans and racing `saveState()` writes (observed: two `finalize` records 12 ms apart reporting 292 vs 290 spans). The mirror file stays (byte-identity is CI-enforced); `collector_contention` detection remains as a backstop.
- Plugin bumped **0.8.2 → 0.8.3**.

### Removed — the retired release suite `080`, and a lint that hard-fails on a missing suite CSV

The master release suite `080` (`_release/080-full-regression-release.csv`) had its CSV deleted while the manifest entry and the `release` selection survived, so `/qa-regression release` **resolved to a missing file — running zero cases while reporting a valid selection**. The manifest entry and the selection are removed; `npm run suites:lint` now hard-fails on any declared-but-absent suite CSV so it cannot recur silently. For a major release use `full` or a plan-driven `sprint` selection.

### Changed — report policy: retention + prune tooling, and BA domain folders

- **New §9 Retention.** Ephemeral run folders (`reports/regression/{REG-*,SMOKE-*}`, `TLC-*`, `COV-*`, `MONITOR-*`) age out locally via `npm run reports:prune -- --apply` (30 days, run date parsed from the folder name); git-tracked `reports/tickets/<Sprint>/<TICKET>/` age out via `--target=tracked --apply` (`git rm` + one commit, gated by the last **commit** date, current sprint always skipped). Durable categories never prune. Tool: `scripts/maintenance/prune-old-artifacts.mjs`, dry-run by default, `--target=tracked` must be named explicitly. First run pruned `vc/shared/archive/sprints/` Sprint26-02 → Sprint26-12.
- **BA reports gained domain subfolders** (`reports/ba/<Domain>/`) and the category list was restated as the **ten** allowed categories, with the `/qa-test` terminal-only carve-out and the `/qa-verify-fix` triple (`verification-report.md` + `verification-summary.json` + `evidence.html`) written down — including the rule that the committed `evidence.html` **references** its sibling screenshots rather than inlining them as base64 (one inlined PNG cost 124 KB on a single 124 000-character line).

### Fixed — test-data, seeding, and deploy tooling

- **Seeding refuses an undeclared `ENV_RISK`** rather than guessing, and the silent per-env password fallback is now surfaced instead of resolving quietly to the wrong secret.
- **Teardown no longer orphans an address** when its CSV row has already been deleted, and `aliases.<env>.json` write-back terminates with a newline.
- **`ADDRESSES_PER_PAGE` is gated against the storefront** — the previous constant produced a false PASS. Suite 011 pagination coverage was unblocked by 22 seeded TechFlow org addresses, and the phantom `techflow-org-addresses` JSON was purged from every live reference.
- **`/qa-deploy-pr`** keeps the manifest edit minimal for empty-`AzureBlob` and re-pin cases, and **asserts the intended end state before committing**.
- **The `post_edit` typecheck gate widened** from `scripts/lib/*.ts` to **all of `scripts/**/*.ts`** — `scripts/deploy/`, `scripts/unit/`, `scripts/hotfix/` were silently unchecked, so a green run said nothing about them.

### Added — regression coverage, oracles, and fixtures

- **New suites:** storefront structured-data / SEO (`048d`, VCST-5536), saved-layout coverage (VCST-5367), sales-rep hub dashboard + admin/permission negatives + statistics GraphQL (`092`, `092b`, `093`, `050m`), notifications `057`/`058` reworked against VCST-5557 / PR #202, and a `catalog:read-only` RBAC fixture for PLAT-079. Manifest now carries **121 suites / ~3,985 cases / 37 selections**.
- **Behavioral triangulation audits** landed for suite `015` (the first real one), `011`, and `028` Cart Core (51/52 cases).
- **Oracles:** `business-logic.md` Domains 1–19 deduped and `BL-SR`/`BL-SREP` merged into one Domain 20; five notification invariants promoted with five more drafted from the trigger audit; VCST-5618 401/403 auth fix covered by a new BL invariant + regression cases.

### Fixed — PR #143 review round 4 (9-agent review) — 3 correctness fixes + mirror guard

A fresh 9-agent review confirmed containment/consent SOUND (no upstream client-byte channel, opt-in default-off, mirror byte-identical, incremental transcript scan correct) and surfaced three MED correctness defects in the auto-report path — all fixed here, each with a regression test. Full suite 392/392 green.

- **#1 — `/project-init` self-diagnosed `failed` on a recovered probe (spurious upstream issue in `auto`).** The synthesized command span (the capture-enabled-mid-session blind spot, Fix 2) rolled up the **cumulative** `state.totals.tool_error/permission_denied/hook_failure`, which count every errored `tool_result` — even one a later retry self-corrected. A probe-heavy `/project-init` (a flaky network probe, a Bash exiting non-zero then re-run, a NOT-READY exit-1) therefore classified BROKEN and, in `feedback.mode=auto`, filed a bogus upstream issue. The synth span now **adopts the session's orphaned (parentless) ops** — buffered in `state.orphanOps`/`orphanDetails` + a session-level `untiedFailure` flag — so `classify()`/`allErrorsRecovered` apply the SAME self-correction test a real span gets: a retried-then-recovered probe is `recovered` (S3, unflagged), a genuinely-unresolved failure stays `failed`. Regression test: a recovered orphan probe → `recovered`/unflagged (`session-telemetry.test.mjs`); the genuine-failure test is unchanged and still green. _(A re-review of this fix caught NA-1: an UNTIED blocking failure — a top-level `tsc`/hook echo with no paired op — has no orphan op for the synth to derive a signal from, so deriving signals ONLY from adopted ops silently under-flagged it (the pre-fix code caught it via `state.totals`). Fixed by a per-class `state.untiedSignals` counter folded into the synth's signals, so an untied failure still forces `failed` — the established asymmetry a real span gets — while recovered TIED probes (orphan ops, subject to `allErrorsRecovered`) stay `recovered`. Regression test added for the pure-untied case.)_
- **#2 — `silent_suspect` vs `failed` forked the dedup fingerprint.** The primary jsonl path emits the Tier-1 outcome verbatim (a silent span → `silent_suspect`) while the DIAG-fallback derives it from the verdict (BROKEN → `failed`); since `findingStructSig` included `outcome`, the SAME defect fingerprinted differently across a jsonl-present vs DIAG-only client → two upstream issues instead of "+1 occurrence", specifically on the highest-value silent-failure class. `findingStructSig` now canonicalizes `silent_suspect`↔`failed` to one signature token (the emitted struct/body still carries the true outcome). Regression test asserts the two fingerprints converge and that a genuinely different verdict stays distinct. _(Migration note: this changes the fingerprint hash of an existing `silent_suspect` finding, so a dedup vs an issue ALREADY filed upstream under the old hash may re-file ONE duplicate, then self-heals. Bounded + acceptable — the subsystem is opt-in + consent-gated, only `feedback.mode=auto` files unattended, and it is still feature-branch, so the old-scheme upstream population is ~zero; the change deliberately makes jsonl-path and DIAG-fallback clients converge instead of forking every session.)_
- **#3 — a transcript rotation/compaction re-emitted spans → duplicate findings + forked fingerprint.** `scanTranscript`'s `size < scannedBytes` branch re-scans from scratch and re-emits a span with a FRESH id, which `reduce()`'s id-dedup can't catch → duplicate rows and a forked fingerprint (its sig is the sorted finding list). `reduce()` now collapses findings sharing a structural signature (keeping the first; cross-SESSION counting stays `mergeStructs`' job). Regression tests: same-signature re-emitted spans collapse to one and don't fork the fingerprint; different-signature spans are both kept.
- **Defense-in-depth + guards (from the review's Low/Suggestion notes).** (a) The dedup fingerprint now also appears as a **visible** body line, not only in an HTML comment — GitHub issue Search does not reliably index `<!-- … -->`, which made `findDuplicateIssue`'s Search branch always miss and silently degrade to the first-100-issues fallback (the DED1 failure it was meant to fix). (b) `session_start.cwd` is run through `redact()` (local-at-rest hygiene — it never reaches the upstream struct regardless). (c) `isAllowedUpstreamRepo` rejects `..`/leading-dot path traversal in the repo segment. (d) New `scripts/unit/mirror-parity.test.mjs` **fails CI on any byte-drift** of the four self-diagnostics files between `plugins/vc-fix/` and `.claude/`, so the containment hardening can't silently ship on only one surface. (e) `redact.test.mjs` gains direct `apiKey`/`X-Api-Key:` coverage; the implicit-`any` at `qa-fix-routing/repo-router.ts:218` is typed.
- **Deliberately deferred (unchanged, tracked).** S4 (`cmdFinalize` helper extraction — a pure refactor of a hot, heavily-branched, well-tested path; no correctness impact) and the ADO write-probe `401-before-400` premise (M1 — needs a purpose-made read-only PAT to verify live; the `verify-ado-write-probe.mjs` harness is present; flipping `400→WARN` would regress the happy-path onboarding for everyone, so the classification is left as-is).

### Fixed — self-diagnostics full adversarial audit (6 independent reviewers) — hardening

A from-scratch audit (secret-fuzz, consent-path trace, docs-vs-code, test-integrity, mirror-drift, runtime/perf) on top of the review rounds. **Containment + consent invariants verified SOUND on both surfaces** (no upstream client-data leak, no way to enable capture or send without explicit consent); these close local-hygiene / observability / correctness / test / doc-drift gaps. Suite 381/381.

- **Redaction (LOCAL persist-path hygiene; upstream is enum-only regardless).** The `redact()` key/value rule captured only the FIRST whitespace token of a value → multi-word quoted secrets (`"password":"a b c"`, a JSON `private_key` PEM body) leaked past the first space; fixed to capture a full quoted string or a single token. Added a structural **PEM private-key-block** rule (bare id_rsa/RSA/EC/OpenSSH), and Stripe / `npm_` / Slack-webhook-URL / `Set-Cookie` / `session[_-]?id` rules + optional-username connection strings (`redis://:pw@host`). New `scripts/unit/redact.test.mjs` cases + negatives (git SHAs / paths / `session_count` are NOT over-redacted). Deliberately skipped a bare-40-char-AWS-secret rule (would destroy git SHAs / base64 IDs in diagnostics; the keyed form is covered).
- **Observability (OBS1).** A silent transcript-scan read error now records `state.scanErrors`; `cmdFinalize` withholds the `no plugin issues detected` line and reports verdict `degraded-collector` — a broken collector no longer asserts health it never measured.
- **Dedup (DED1).** `findDuplicateIssue` now uses the GitHub Search API (targets the fingerprint directly) with the first-100 list scan as fallback — dedup no longer breaks past 100 open issues (auto mode was re-filing duplicates).
- **Resource (M2).** `state.flagged` is deduped by signature + hard-capped (was uncapped, re-serialized whole into every terminal `finalize` → O(F×T) `<sid>.jsonl` growth).
- **Tests.** New end-to-end coverage of `deliver main()` — the actual upstream send gate (asserts `mode=off` never sends, ask-without-confirm is a dry run, ask+confirm / auto file, non-VirtoCommerce repo refused before any network); a reconcile test for the "leave consent ABSENT/pending, never guess" branch.
- **Docs / mirror.** Corrected the stale pre-VCST-5509 capture/trigger prose (`CLAUDE.md`: opt-in not "always on", silent tail-trigger not an `AskUserQuestion`/`anomalyScore` modal; `gen-profile.mjs` "default true" comment; `.claude/rules/skills-commands.md`). Synced the stale `.claude/` oracle `skill-expectations.md` + `commands/vc-self-check.md` from the plugin, and ported the consent flags (`--self-diagnostics`/`--feedback-mode`) + `selfDiagnostics` validate into `.claude` project-init.
- **Wiring / cleanup:** wired `SubagentStop→agentstop` into `.claude/settings.json` (sub-agent skill spans are now captured at SubagentStop, not only via the terminal Stop delta) and removed the dead `.claude/hooks/hooks.json` (a project-scoped surface is wired via `settings.json`; that stray manifest used `${CLAUDE_PLUGIN_ROOT}` and was never loaded — the plugin's own live `hooks/hooks.json` is untouched).
- **Not done (deliberate / tracked follow-up):** `.claude` reconcile `feedback`-consent + dotted-`--set` (`setDeep`) modernization — omitted rather than half-shipped; it fails safe (absent `feedback` ⇒ deliver defaults to `ask`, still `--confirm`-gated) and the distributed plugin covers it. `probeGithubUpstream`/`resolveGithubToken` unit coverage (needs a `fetchImpl` seam).

### Fixed — PR #143 review round 3 resolutions (Needs-Attention NA-1…NA-4 + Suggestion S3)

A fresh 9-agent review of the updated branch found four more issues, all verified against the code and fixed. Full suite 361/361 green.

- **NA-4 (opt-in hole — highest priority).** `gen-profile.mjs` wrote `selfDiagnostics: true` into a fresh profile whenever the `--self-diagnostics` flag was absent, because it `deepMerge`d over `PROFILE_DEFAULTS` whose `selfDiagnostics` was `true`. So an onboarding that followed only the shorter `commands/project-init.md` (which never described the §0b consent step or the flags) could **silently enable local capture without asking** — undermining the opt-in invariant. Fixed by flipping `PROFILE_DEFAULTS.selfDiagnostics` to **`false`** in BOTH copies (`plugins/vc-fix/scripts/lib/project-profile.mjs` + repo-root `scripts/lib/project-profile.mjs`, the latter used by the `.claude` onboarding) so a flag-less write fails SAFE (capture stays off unless the operator explicitly consents; the interview's hard-coded "Yes (recommended)" nudge is unchanged). Both `commands/project-init.md` (plugin + `.claude`) now document the §2e consent `AskUserQuestion` + the `--self-diagnostics`/`--feedback-mode` flags on step 6. The `gen-profile` test that encoded the old behavior now asserts a flag-less run writes `false`.
- **NA-1 (local secret-at-rest).** `redact()`'s keyword list missed `ADO_PAT` (the plugin's OWN Azure DevOps token), `*_ACCESS_KEY`, `PRIVATE_KEY`, `*_CREDENTIAL`, so those passed **unredacted** into the local `<sid>.jsonl` (upstream stays safe by the closed schema regardless — this is local hygiene). Widened the shared `hooks/redact.mjs` key/value rule with `access[_-]?key|private[_-]?key|credentials?|pat(?![a-z])`; the `(?![a-z])` spares `path`/`pattern`, and over-redacting a rare `compat=`-style key is the accepted fail-safe. Synced to the `.claude` mirror.
- **NA-3 (redaction had no direct test).** The `AKIA…` / `github_pat_…` rules (and the rest of `redact()`) had **zero** direct coverage — they were only touched by `upstream-reduce.test.mjs`, which tests the enum-only reducer (a different function), so a regression to a `redact()` rule would have passed every test. New `scripts/unit/redact.test.mjs` unit-tests `redact()` directly across every secret shape (incl. the NA-1 additions) + negatives (paths/patterns kept).
- **NA-2 (stale mirror doc).** `.claude/skills/vc-self-check/SKILL.md` still described the removed `finalize.anomalyScore` gate and the pre-5509 methodology — it contradicted the code synced in round 2. Synced the whole SKILL.md from the (tree-agnostic) plugin copy so the `.claude` doc matches the `.claude` code.
- **S3 (stale scrubber doc).** `plugins/vc-fix/skills/vc-self-check/SKILL.md` still called `scrubText` an active "defense-in-depth" backstop; corrected to note it was removed as dead code (closed schema is the sole upstream guard).

### Fixed — PR #143 review round 2 resolutions (Needs-Attention F1–F3 + Suggestions S2/S3/S6)

The 07-23 automated 9-agent review's remaining findings, all in the self-diagnostics subsystem. Full suite 334/334 green.

- **F1 (dead scrubber vs docs).** The free-text client-shape scrubbers `scrubText`/`isClientSpecific`/`containsClientShape` (and their helpers `clientTerms`/`SAFE_TERMS`/`pluginSymbols`/`PLUGIN_FILE_RE`/`REDACTED_PLACEHOLDER_RE`) plus the dead `readSessionFeedback` were **removed** from `deliver.mjs`: once the upstream artifact became enum-only (the closed schema, above) they had **zero call sites** in the send path, yet CLAUDE.md + the ADR still advertised them as an active "defense-in-depth" backstop. Deleted the code, corrected the docs to state the truth (the closed schema `validateUpstream` is the sole upstream guard; `redact()` remains on the collector's local persist path). Removed `deliver-scrub.test.mjs` (it tested only the deleted code) and repointed `test:containment` at `upstream-reduce` + `deliver-feedback`; the shared `redact.mjs` secret shapes stay covered by `session-telemetry.test.mjs`.
- **F2 (`.claude/` mirror still carried the leak class).** Resolved by **syncing** rather than documenting an exception: `hooks/redact.mjs`, `hooks/session-telemetry.mjs`, `skills/vc-self-check/deliver.mjs`, and `skills/vc-self-check/upstream-reduce.mjs` are now **byte-identical** across `plugins/vc-fix/` and `.claude/`, so the hardened secret redaction + the default-deny closed schema ship on BOTH surfaces. CLAUDE.md + the ADR updated to reflect the synced state (the mirror may still lag only on non-self-diagnostics prose).
- **F3 (DIAG-fallback skill → "other").** `parseDiag` now normalizes the DIAG Skill cell (`/qa-fix (command)` / `/qa-bug (skill)`) to the bare enum name before the jsonl-purged fallback reduces it, so per-skill fidelity is no longer silently lost; unknown names still fall through to `"other"` (fail-safe preserved). Regression test added.
- **S2 (untested security-relevant helpers).** New `scripts/unit/deliver-route.test.mjs` covers `isAllowedUpstreamRepo` (the `VirtoCommerce/*` misroute guard), `resolveRoute` (the pr/fork-pr/issue/local matrix), `findDuplicateIssue` (dedup match, `fetch` stubbed), and `purgeSession` (exported; the "delete ONLY this session, never others" guarantee + the short-sid guard).
- **S3 (`scanTranscript` ~O(n²)).** The collector now reads only the transcript bytes appended since the last scan (a byte offset kept at a line boundary), instead of re-reading + re-splitting the whole transcript on every skill-boundary/Stop. Guards: a shorter-than-offset file (rotation/truncation) or a pre-S3 `.state.json` (mid-upgrade) falls back to a one-time full read honoring the legacy line cursor; a partial trailing line (and any torn multibyte char at EOF) is never consumed until completed. Regression tests for the partial-line and rotation cases added.
- **S6 (test boilerplate).** Extracted `scripts/unit/_test-helpers.mjs` (`withTempDir`/`withTempHome`) and adopted it in the new route/purge tests.
- **Not done (deliberate):** S4 (extract `cmdFinalize`'s decision helpers) — a pure refactor of a hot, heavily-branched path; deferred rather than risk a silent behavior change in this PR. NA#4 (split the PR) — the security fix is already closed + tested on this branch; splitting now costs more than it saves.

### Changed — self-diagnostics upstream contribution: default-deny CLOSED SCHEMA (ends the client-data-leak class)

The `/vc-self-check deliver` upstream path leaked client data to the PUBLIC `VirtoCommerce/vc-mcp-testing-module` repo three review rounds in a row (bare `github_pat_` tokens, lowercase camelCase client identifiers, all-caps slugs, …). Root cause was architectural: the outbound report was composed from **free-form text derived from the client session** (LLM-authored DIAG cells `signal`/`rootcause`/`fix` + `/vc-feedback` prose) and defended by a **denylist** (`redact.mjs` + `deliver`'s `containsClientShape`/`scrubText`). A denylist over an unbounded input space always trails reality.

**The trust direction is inverted: the upstream artifact is now built ONLY from a fixed, plugin-authored vocabulary of enum/number primitives — a closed schema enforced by TYPE, so there is structurally nothing to leak.**

- **New `skills/vc-self-check/upstream-reduce.mjs`** — the pure, deterministic reducer: `reduce(local) -> UpstreamSignal` (a struct whose every field is a closed-vocabulary enum or number: skill / verdict / severity / outcome / signalClass / struggle[] / **errorCode** taxonomy / toolFamily / repo**Kind** / retries / occurrences + feedback **counts**; ZERO free-text fields), `validateUpstream(struct)` (runtime boundary barrier — coerces any out-of-vocabulary value to a safe default: `UNKNOWN`/`other`/`none`, clamps numbers), `classifyError(snippet)->code` (LOCAL raw-text→closed-taxonomy classifier — only the CODE travels, never the text), and `fingerprintStruct` (hashes the STRUCTURAL enum tuple, never raw text). Spec: `knowledge/diagnostics/upstream-schema.md`; rationale: `knowledge/diagnostics/adr-upstream-default-deny.md`.
- **`reduce` reads ONLY the structured collector jsonl** (span records + feedback verdicts). The LLM-authored DIAG free-text cells NEVER enter the upstream path; `/vc-feedback` prose is dropped (only 👍/👎 counts travel); repo/module/org NAMES are never sent (only `repoKind`). `verdict`/`severity` are derived deterministically from the Tier-1 `outcome`, not LLM judgment. Fallback when the jsonl was purged: an **enum-only** struct from `parseDiag`'s validated verdict/sev/skill, dropping all free-text — still type-safe.
- **`deliver.mjs` rewritten** to build the outbound title/body SOLELY from `validateUpstream(reduce(...))`; the old text-derived `fingerprint`/`findingSig` were removed (superseded by `fingerprintStruct`). `redact()` / `scrubText` / `containsClientShape` **stay as local defense-in-depth** but the upstream path no longer DEPENDS on them. _(Superseded by round-2 F1 above: `scrubText`/`containsClientShape` were subsequently removed as dead code once the upstream artifact became enum-only; only `redact()` remains, on the collector's local persist path.)_ The collector `hooks/session-telemetry.mjs` is **unchanged** (capture stays opt-in, never throws). Consent (`feedback.mode`) + §2a route resolution unchanged.
- **Tests:** new `scripts/unit/upstream-reduce.test.mjs` — a property/fuzz proof that adversarial client-shaped strings (secrets of every format, org names, camelCase/PascalCase/all-caps/all-lowercase identifiers, Win/UNC/POSIX/extensionless paths, URLs, emails, tickets, non-latin) injected into every LOCAL slot appear in NONE of the serialized struct, and every field ∈ its vocabulary (leak impossibility by construction) + classifier/validator/fingerprint/mapping units. `scripts/unit/deliver-feedback.test.mjs` moved to the struct-based `buildDraft` contract + `readSessionRecords`; `deliver-scrub.test.mjs` unchanged (the local scrubbers it covers still exist). End-to-end replay (single + `--batch` + jsonl-purged fallback) confirms zero client bytes in the payload while the plugin facts (skill/verdict/errorCode/toolFamily/repoKind/counts) still travel.
- **Adversarial review (7 independent reviewers across two rounds) caught one real leak, now fixed:** `validPluginVersion` gated `pluginVersion` by a regex SHAPE (`/^\d+\.\d+\.\d+(-\S+)?$/`) and echoed the match VERBATIM — the `-\S+` prerelease tail was an unbounded channel, so a client-controlled `"0.8.1-ghp_…"` / `"1.0.0-AcmeCorp"` (reachable via the DIAG "Plugin:" fallback line) reached the public upstream. Fixed by never echoing input — `validPluginVersion` now extracts ONLY the numeric `\d{1,4}.\d{1,4}.\d{1,4}` core and discards any suffix (→ `0.8.1`, or `"unknown"`), so the field is structurally digits+dots. Reviewers confirmed every OTHER containment channel closed (`inSet` exact-membership, `classifyError` never echoes, `struggle` Set-filter, `clampInt`, fresh-object rebuild vs prototype-pollution, the collector→reducer record-shape contract, and consent/no-auto-merge gating).
- **Second review round (5 reviewers) — containment held everywhere; the remaining fixes are signal-fidelity / test-integrity (NOT leaks):**
  - **Test-proof integrity (BLOCKER in the PROOF, not the code):** the property test's leak detector was `JSON.stringify(struct).includes(bad)`, which is blind to JSON escaping (a verbatim `C:\src\x.cs` serializes as `C:\\src\\…` → a raw-substring scan misses it) — a regression could reintroduce a backslash/quote/newline leak and stay green. Replaced with a recursive `assertNoLeak` over decoded string values + a strict-shape assertion (exact key set, so an unforeseen extra field fails) + injected the escaping class (`\ " \n \t`) into the adversarial set and the fuzz alphabet.
  - **Fingerprint dedup fragmentation (2a):** feedback counts were folded into the fingerprint unconditionally, so the SAME finding from two clients (one who also left feedback) forked into two upstream issues. Now feedback folds into the hash ONLY for a feedback-only report (no findings) — the "converge to ONE issue" invariant holds while feedback-only 👍/👎 stay distinct (D2).
  - **Batch double-count (5a):** `--batch` keyed on DIAG files, so two `DIAG-<sid>-*.md` for one session double-inflated occurrences/feedback/sessionCount. Now deduped by session id (every file still purged).
  - **Classifier ordering (B1):** `504 Gateway Timeout` → HTTP_5XX (was NETWORK_TIMEOUT), test-runner timeouts → TEST_FAILED, `✗ Build failed` → BUILD_FAILED, and a bare 3-digit count (`431 errors`) no longer reads as an HTTP status (HTTP codes now require an HTTP context word). NETWORK_TIMEOUT is errno/connection-scoped.
  - **Cross-path severity (B2):** the jsonl-purged fallback now DERIVES severity from the verdict (BROKEN→S1 / DEGRADED→S2) instead of trusting the DIAG's parsed `sev`, so the same defect fingerprints identically via the jsonl vs DIAG paths.
  - **Destination allowlist (A3):** `deliver` refuses any `--repo` not matching `VirtoCommerce/*` (the closed-schema body already carried no client bytes, but this stops an issue being misrouted to an arbitrary token-writable repo).
  - Minor: dropped the synthetic `(session)` placeholder from the fallback; batch keeps the newest `pluginVersion`; tightened the `toolFamily` github matcher. Tests added: classifier ordering, 2a/D2 fingerprint semantics, `mergeStructs` + `parseDiag` coverage (Gap 2).
- Trade-off (deliberate): no free-text root-cause/proposed-fix upstream — that richness stays in the LOCAL `DIAG-*.md`; a human attaches a sanitized repro when opening the PR (§2a human-in-loop). New error shapes fail-safe to `UNKNOWN`.
- `plugins/vc-fix` + `scripts/unit/` + `plugins/vc-fix/knowledge/diagnostics/` + docs only — the `.claude/` mirror stays on the pre-5509 model.

### Fixed — whole-PR adversarial review round (5 independent reviewers)

- **Secret leak to the PUBLIC upstream (BLOCKER)** — `hooks/redact.mjs` covered only classic `gh[pousr]_` GitHub tokens, so a **fine-grained PAT** (`github_pat_…`, GitHub's default format since Oct 2022 — and what `GITHUB_FIX_BUGS_TOKEN` typically is) appearing **bare / space-separated / in prose** (e.g. a `.netrc` line, or "rotate github_pat_…") survived BOTH the persist-time `redact()` and `deliver`'s shape gate → it could be filed to `VirtoCommerce/vc-mcp-testing-module`. Added a `github_pat_` rule (and an AWS access-key-id `AKIA…` rule) to the single shared redaction array, added `aws-key` to `deliver`'s redacted-placeholder gate, and added a bare-secret regression test. Verified: `github_pat_…` / `AKIA…` now redact whether bare or `key=value`.
- **Broken `test:containment` npm script** — pointed at `tests/self-check-containment.test.mjs`, deleted earlier in this branch; repointed to the migrated `scripts/unit/upstream-reduce.test.mjs` + `deliver-feedback.test.mjs` (the closed-schema property/fuzz proof — the earlier `deliver-scrub.test.mjs` was dropped with the free-text scrubbers).
- **`reconcile-profile.mjs` write not guarded** — `main()`'s `writeFileSync` could throw uncaught (read-only / ENOSPC / EACCES), exiting non-zero with an empty stdout and violating the file's "always exit 0 + JSON report" contract (asymmetric with the same-PR hardening of `verify-access.mjs`). Wrapped it to emit `{status:"error", …, wrote:false}` and return.
- **Docs** — `CLAUDE.md` no longer claims the self-diagnostics subsystem is "shipped symmetrically" in `plugins/vc-fix/` and `.claude/`; the `.claude/` mirror deliberately lags the canonical plugin copy (documented).
- Reviewers found NO other BLOCKER across routing/containment (§2a upstream path unreachable for client repos), project-init secret hygiene, and seed-data. Remaining non-blocking CONCERNs (defense-in-depth shape-gate blindness to all-caps/all-lowercase unconfigured slugs; plugin-vs-ci `repo-router` twin lacks a parity test + minor field drift; `computeOwnership` unknown-repo defaulting to platform; committed order `total` may diverge from the platform-recomputed value at live G6; `/qa-coverage-gap` docs referencing the deleted TestRail archive; "110 vs 119 suites" doc drift) are pre-existing or larger-scope — tracked, not fixed here.

### Fixed — self-diagnostics: phantom-background-task over-deferral + command-span attribution + scrubber whitelist (LEO 2026-07-22)

A real `/project-init` run (session `ad669608-…`) recorded all three `finalize` records as `{verdict:"deferred", pendingSubagents:1, suppressReason:"subagent-running"}` while `totals.agent_calls:0` and `state.openOps` was empty — no subagent ever ran. Three chained defects, all in the self-diagnostics subsystem:

- **Fix 1 — Stop-hook over-defers on non-owned background tasks** (`hooks/session-telemetry.mjs`). The phantom "1 pending subagent" was a `run_in_background` **SHELL** task belonging to a **different** session that the platform surfaced in `ev.background_tasks`. The checkpoint-vs-terminal check trusted `background_tasks.length` **exclusively**, but that array is not session-scoped, so a foreign task forced perpetual deferral — the terminal finalize never ran, `flagged[]` was never computed, no command span closed, and no clean/finding line surfaced. Now we defer **only** when a pending background item is a genuine **agent** (never a shell/bash task) that is either matched to one of this session's own open agent ops by id/tool_use_id, **or** is agent-kind while we hold a **fresh** open agent op (covers a platform that keys an agent bg task by a distinct `agent_id` ≠ our tool_use_id, so a genuinely-running subagent is not finalized early — the freshness gate bounds it against defer-forever). Hard guard: **zero open agent ops ⇒ never defer** (finalize). The absent-field `freshOpenAgents` fallback + the STALL_MS orphan backstop are unchanged. When we do defer, `pendingSubagents` reflects OUR pending agents, not global background noise.
- **Fix 2 — command span not attributed for the capture-enabling command** (`hooks/session-telemetry.mjs`). `/project-init` turns capture ON mid-run (its §0b consent), so its own `/project-init` UserPromptSubmit fired while capture was still a no-op → no command span opened, and the run's tool-level failures could never be flagged. Now, when the terminal finalize sees a `complete --skill "<name>"` marker for THIS session but no command/skill span of any kind, it **synthesizes** a command span (start = session start, end = now), rolls the session's orphaned blocking-error counts onto it, and closes it — so the run is represented by one real span and any failed tool op within it becomes flaggable. Guarded to that exact blind spot (a plain-dev turn emits no `complete`, and the sid-scoped marker guard blocks cross-session bleed). NB: the roll-up uses session `totals`, which count self-corrected errors too, so a clean run that self-recovered a transient error may synthesize a `failed` (not `success`) span — the fail-toward-escalation direction, diagnostic noise not a break.
- **Fix 3 — delivery scrubber withheld plugin internals as if client data** (`skills/vc-self-check/deliver.mjs`). `containsClientShape()` flagged ANY compound camelCase (`/[a-z][A-Z]/`) as client-shaped, so the plugin's OWN symbols (`pendingSubagents`, `sawPluginSpan`, `anySkillSeen`, `openOps`, `roleStates`, `currentCommand`, `freshOpenAgents`, …) were withheld and every finding row was downgraded to "(client-specific evidence withheld)". Fix: a **plugin-symbol allowlist** is derived at delivery time by scanning the plugin's own source (`hooks/*.mjs`, `skills/**`, `commands/**`, `ci/lib/**`, bounded to `pluginRoot()`, cached) for declared identifiers and unioned with `SAFE_TERMS`; it is checked **before** the shape rules, so plugin code identifiers survive. The camelCase shape rule itself **stays BROAD** (`/[a-z][A-Z]/`) on purpose — client source identifiers are overwhelmingly lowercase-first camelCase (`orderSyncService`), so narrowing it to Capital-first would leak them to the PUBLIC upstream (a draft that did so was caught by three independent adversarial reviewers as a client-data-containment BLOCKER and reverted). **Client-data protection is unchanged:** the hard gates — configured client terms from `project-profile.json` (any case, incl. inside underscore/dot/hyphen-joined identifiers), path/URL/email/ticket/UNC/drive shapes, the broad camelCase identifier rule, and the shared `redact()` secret scrub (JWT/PAT/AccountKey/SAS/Basic-auth/PAN) — all stay fully intact and are applied first.
- Tests: `scripts/unit/session-telemetry.test.mjs` gains a Fix-1 defer/terminal ownership matrix (incl. the distinct-`agent_id` defer) + the Fix-2 synthesized-flagged-span case (and the two tests that encoded the old buggy behavior — `terminal (foreign background_task)…` and `opt-in mid-run…` — were updated to the corrected semantics). New `scripts/unit/deliver-scrub.test.mjs` covers the Fix-3 acceptance cells + a regression guard that a lowercase-first camelCase **client** identifier is withheld while the plugin's own symbols survive. 237/237 unit tests green.
- `plugins/vc-fix` + `scripts/unit/` only — the `.claude/` mirror stays on the pre-5509 model.

### Fixed — PR #143 review round 2 (Findings 1–5): shared secret-redaction module + hardening

- **F1 (HIGH, security):** `skills/vc-self-check/deliver.mjs` — the scrubber that transmits to the **PUBLIC** VirtoCommerce upstream — carried its OWN pre-#143 `\b(keyword)\b` redaction array and still leaked the exact shapes the collector was just hardened against: compound keys (`access_token` / `refresh_token` / `client_secret` / `aws_secret_access_key`), a JSON-quoted `"password":"…"`, `Authorization: Basic <b64>` (the base64 PAT blob), and `AccountKey=…` / SAS. Extracted ONE shared module **`hooks/redact.mjs`** (the hardened rules) imported by BOTH `session-telemetry.mjs` and `deliver.mjs`, so the persist path and the upstream scrubber can never drift again; `deliver` keeps its additional client-shape scrubbing (paths / URLs / emails / tickets / client terms) layered AFTER the shared secret pass. Regression test in `scripts/unit/deliver-feedback.test.mjs`.
- **F2 (MEDIUM):** added Azure SAS `sig=…`, GitLab `glpat-…`, and Slack `xox[baprs]-…` token rules to the shared redaction (covered by the collector redaction test).
- **F3 (LOW):** `verify-access.mjs`'s "Deployment profile" check could never FAIL (`loadProjectProfile()` always returns `PROFILE_DEFAULTS`) — it now detects the file explicitly and FAILs when `project-profile.json` is absent, so a silently-failed profile write no longer reads green with default platform/jira values.
- **F4 (LOW):** the `complete` marker now carries its resolved target `sid`; `cmdFinalize` ignores a marker whose `sid` ≠ the finalizing session, so an mtime-race stray marker can't become the SOLE plugin-activity signal of an unrelated plain-dev session.
- **F5 (docs):** corrected the checkpoint/orphan-agent comments — the (absent-`background_tasks`) fallback defers until the next main-transcript event advances the session clock past `STALL_MS`, then drains (edge-only, since current CC always sends `background_tasks`); not "defers forever".
- `plugins/vc-fix` + `scripts/unit/` only — the `.claude/` mirror stays on the pre-5509 model.

### Fixed — PR #143 review: compound-key secret redaction + orphan-agent backstop + guarded verify-access

- **Security (BLOCKER):** the redaction rule for key/value secrets was anchored with `\b(keyword)\b`, which requires a word boundary on **both** sides of the keyword — so a keyword preceded by a word char (`access_token`, `refresh_token`, `client_secret`, `id_token`, `sessionToken`) or followed by one (`aws_secret_access_key`) had no boundary there and the value **leaked** into `<sid>.jsonl` → the public upstream via `deliver`. These are the most common OAuth2 / cloud-credential shapes, and opaque (non-JWT) tokens don't fall back to the `eyJ…` JWT rule. The rule now allows a bounded, length-capped word-char prefix/suffix around the keyword. New regression test `redaction: compound OAuth / cloud secret key names …` covers all six shapes. **NB (round-2 F1, above):** this hardened the COLLECTOR's rule, but `deliver.mjs`'s parallel scrubber still carried the weak pattern — the actual transmit-to-upstream path — so both are now the SINGLE shared `hooks/redact.mjs`.
- **Robustness (LOW):** `cmdFinalize`'s checkpoint fallback (used only when the harness omits `background_tasks`) deferred on **any** open agent op, so an orphaned/crashed sub-agent op could defer the terminal verdict **forever**. It now counts only agent ops fresher than `STALL_MS` on the **session clock** (newest transcript event ts, not wall-clock); stale ops fall through to the drain safety-net. Regression test `checkpoint (fallback): a STALE open agent op … drains`.
- **Robustness (LOW):** `skills/project-init/verify-access.mjs` invoked `main()` unguarded — an unexpected throw before the normal exit became an unhandled rejection and skipped the completion marker. Wrapped in `.catch` (crash ⇒ exit 1, clean line stays withheld — the safe direction).
- `plugins/vc-fix` + `scripts/unit/` only — the `.claude/` mirror stays on the pre-5509 model.

### Changed — self-diagnostics capture is OPT-IN, with consent asked as `/project-init`'s FIRST step

The passive session-telemetry collector captures **only** when `project-profile.json` explicitly sets `selfDiagnostics: true` (the env kill-switch `VC_FIX_DIAG_CAPTURE=off` still forces off regardless). No profile / no flag / any non-`true` value ⇒ a **full no-op** — no `.vc-fix/` is created. The `/project-init` onboarding blind spot — its profile is written only at the *end* of onboarding, so its own run would otherwise never be captured — is closed by **consent first + immediate flag write.**

- `captureEnabled()` now returns `readProfile(root)?.selfDiagnostics === true` (absent/unreadable ⇒ off). `plugins/vc-fix/hooks/session-telemetry.mjs` only.
- **`/project-init` asks the capture consent as its FIRST step** (new §0b — before installing tooling and before the interview) and, on Yes, writes `selfDiagnostics: true` **immediately** via `gen-profile --self-diagnostics true`, so its OWN remaining run is captured from that point on. The duplicate mid-interview `selfDiagnostics` prompt (old "step 2e") is removed — step 2e now asks **only** the `feedback.mode` upstream-delivery consent (and is skipped entirely when §0b was answered No). The `session_start` record still misses this run (SessionStart fired before the flag existed) — accepted; spans + the finalize verdict are captured from the flag write onward.
- **Residual opt-in blind spot fixed (found on the LEO deployment):** because `/project-init`'s `/project-init` prompt fires *before* §0b writes the flag, its own command span never opens, so `pluginActivity` was `false` → its clean line was withheld (`suppressReason: "no-plugin-activity"`) even though the run captured 31 spans. `cmdFinalize` now also treats an explicit `complete --skill "<name>"` signal (which only a plugin skill emits) as proof of plugin activity, so a healthy `/project-init` run surfaces its clean line. Locked in by a mid-run-enable regression test.
- **Completion signal made deterministic (2nd LEO miss):** the clean line depends on that `complete` signal, but the model **skipped** the trailing "best-effort silent" Step-9 command in auto mode (grep of the run's transcript: 0 invocations) → `completeSignalled:false` → still no line. Fixed by having **`verify-access.mjs`** (the last script every `/project-init` path runs — fresh §9, `--check` §C, `--add-env` §D) emit the terminal-step marker itself (best-effort, no-throw, gated on `captureEnabled`). The clean line no longer relies on the model remembering a trailing command; the standalone `complete` command is now only a fallback for a run that bailed before verify-access.
- Docs re-aligned to opt-in (`plugins/vc-fix/README.md`, `commands/vc-feedback.md`, `/vc-self-check` SKILL, `knowledge/diagnostics/skill-expectations.md`, `scripts/lib/project-profile.mjs` JSDoc). Tests flipped in `scripts/unit/session-telemetry.test.mjs`: an absent profile / a profile without the flag is now a full no-op; `selfDiagnostics: true` captures. Added a `gen-profile` §0b stub-write test.
- `plugins/vc-fix` only — the `.claude/` mirror stays on the pre-5509 model.

### Changed — self-diagnostics UX polish: terse surfaced line + a 3-option end-of-session cleanup

- **Surfaced block reason is now one short line, not a paragraph.** Claude Code renders a Stop-hook
  `decision:block` reason verbatim (as "Stop hook error: …"), so the old multi-sentence clean/findings
  text read as a scary error. The reason is now a single terse instruction; the operator sees
  essentially just the status line (`vc-fix self-check: no plugin issues detected`).
- **Cleanup offer is a 3-option AskUserQuestion at the session's end** — *Delete all sessions (incl.
  this one)* / *Delete all except this session* / *Keep (auto-deleted after 24h)* — backed by
  `purge-inactive --all [--keep <sid>]`. It **no longer interrupts a running skill**: during a
  multi-turn skill's intermediate pause (the `awaiting-completion` state) it is withheld and instead
  rides the terminal clean line at the skill's end (a `SessionStart` hook cannot open an interactive
  prompt — only a Stop-hook resume can, confirmed against the hooks docs).
- **Cleanup offer never surfaces standalone** (operator feedback 2026-07-22). It now rides a
  DIAGNOSTIC surface only — the clean line ("no problems"), or after the findings→`/vc-self-check`
  flow — never on its own on a plain dev turn with no plugin verdict (the old `|| !pluginActivity`
  path is removed; >24h leftovers still auto-reclaim via the age-cap, and the next real plugin
  session offers cleanup after its verdict). Ordering is always: verdict FIRST, cleanup offer AFTER.

### Changed — the clean self-check line now fires on an EXPLICIT completion signal, not per-turn

The clean status line (`vc-fix self-check: no plugin issues detected`) was gated on per-turn plugin activity. But the `Stop` hook fires at the **end of every turn** — including every pause where a multi-turn skill (`/project-init`'s interview, `/qa-fix`'s sub-agent hand-off) waits for the operator — so the line **repeated after every pause**. A per-turn guard structurally cannot express "once, at the end".

- New **`session-telemetry.mjs complete --skill "<name>"`** subcommand sets a one-shot `state.skillCompletePending` marker; `cmdFinalize` gates the clean line on it (consumed on surfacing) so it prints **at most once per skill run, only after its terminal step**. Bash-invoked (no hook stdin) → targets the newest `.state.json` (or `--session`); never throws/blocks; a no-op when capture is off (NOT gated on consent — consent gates *surfacing*, not the marker write).
- All **6 terminal commands** emit it as their LAST action (incl. early-BAIL paths): `/project-init` (×3 paths — §9 Done, `--add-env` Step D, `--check` Step C), `/qa-fix`, `/qa-bug`, `/qa-monitoring`, `/qa-verify-fix`, `/qa-env-check`. Authoring contract + checklist in `knowledge/diagnostics/skill-expectations.md` §Signal completion; MUST-note in `agent-dispatch.md` (top-level orchestrator only — a dispatched sub-agent must NOT emit).
- Opt-in **`VC_FIX_DIAG_LINE_FALLBACK=on`** gives a once-per-session line for an un-migrated skill; new `awaiting-completion` audit `suppressReason` marks the normal intermediate-pause state.

### Fixed — PR-review audit (4 independent reviewers): secret leak, misclassification, write-probe false NOT-READY

- **Secret redaction (security, HIGH):** `redact()` stripped only the scheme word — `Authorization: Bearer <token>` **LEAKED the token** — and did not redact JSON-shaped secrets (`{"password":"…"}`, `{"apiKey":"…"}`). These flow into `<sid>.jsonl` `details[].snippet` → the DIAG/DELIVERY contributed to the **public** upstream. Rewrote the regexes to consume the credential (not the scheme word) and to redact quoted key/value forms; added an end-to-end test asserting no secret reaches a span snippet or the block reason. **Follow-up (PR #143 review, Lenajava1):** the JSON-quoted `"Authorization":"Bearer <tok>"` shape still leaked (the value's opening quote wasn't consumed, so `\S+` stopped at `"Bearer`) — the rule now consumes it, with a matching test.
- **Misclassification:** a span with BOTH a self-corrected op-keyed error AND an **untied** `hook_failure` (the tsc-on-every-Edit pattern) was wrongly tagged `recovered` (not escalated). New `span.sawUntiedFailure` vetoes `recovered`, matching the invariant the comment already claimed.
- **`--self-diagnostics` enum-validated:** a malformed value (`yes` / `True` / `1`) silently coerced to `false` (capture OFF); now rejected like `--feedback-mode`.
- **Write-probe false NOT-READY (M2/M3):** ADO `403` (the sampled work-item/branch is ACL-restricted) is now a distinct **`restricted`** verdict → WARN, no longer conflated with `401` (missing scope) → FAIL; and GitHub direct-mode no-push on the `vc-platform` **proxy** probe is WARN (the real push target is the per-bug routed repo, gated at `/qa-fix` Gate 1) instead of blocking onboarding. Neither weakens the real gate.
- **Docs/lifecycle:** dropped the wrong `VC_FIX_DIAG_CONSENT=off` from `complete`'s no-op list (oracle + code comment); the age-cap now exempts the current session's `DELIVERY-<sid>-*` for symmetry.
- **Code-quality follow-ups (PR #143 review, Lenajava1):** extracted `cmdFinalize`'s deeply-nested `suppressReason` ternary into a pure `computeSuppressReason()` with early returns (behavior-identical, still audit-only); and lifted the write-probe→severity mapping into a pure, unit-tested `writeProbeSeverity()` in `probe-lib.mjs`, shared by every write-capability row in `verify-access.mjs`.
- **A missing WRITE scope never blocks onboarding — it is a WARN, not a FAIL** (operator decision; addresses the review's rollout-risk note). Refusing to finish `/project-init` because a token reaches the resource but lacks one write scope is too heavy: the WARN explains exactly what to grant, the operator grants it before `/qa-fix`, and `/qa-fix` Gate 1 re-checks the actual routed repo anyway. Applied consistently to **all** write-capability probes — Azure Boards transition-write and client-repo push both drop from FAIL→WARN (GitHub upstream was already WARN via the proxy-probe rule). Only **fundamentals** still FAIL → NOT READY: missing core env, unreachable `FRONT_URL`/`BACK_URL`, bad admin login, or a totally absent/rejected credential that can't even reach the resource. (Supersedes the earlier same-cycle "mode-aware `--existing` FAIL/WARN split", which is removed — WARN everywhere is simpler and matches the principle.)

**Deferred (tracked separately, not in this PR):** live ADO verification of the write-probe *auth-before-validate* premise (a read-only PAT must 401/403 before body validation, else the probe can false-PASS).

### Fixed — self-diagnostics was blind to sessions that crossed a resume/compact (found by `/vc-self-check` itself)

A resumed `/project-init` session self-diagnosed this: the collector classified a whole `/project-init` run as `clean` / `pluginActivity:false` ("the plugin never ran"). Root cause — a command span is opened in `cmdPrompt` and lives only in `state.currentCommand` until it CLOSES at `finalize`; a `resume`/`compact` `SessionStart` fires mid-command, and `cmdInit` unconditionally did `saveState(freshState())`, **wiping** the open span + the scan cursor + the `sawPluginSpan`/`anySkillSeen` aggregates. Every tool span then orphaned (`parentId:null`) and the run escaped both the clean line and findings escalation. Since `/project-init` is long and frequently compacts, this defeated capture for exactly the skill it was meant to cover.

- **Fix:** `cmdInit` now carries the persisted state over (`loadState`) when `ev.source === "resume" | "compact"` instead of resetting. `loadState` falls back to `freshState` when no state file exists, so brand-new sessions are unaffected; a plain `startup`/`clear` still fully resets.
- **Also (S3, cosmetic):** `session_start.testEnv` was null when `TEST_ENV` was passed inline per-command (`TEST_ENV=… node …`, never exported to the hook env). The scanner now recovers it from the first tool arg carrying `TEST_ENV=` and records it on the `finalize` record; `/vc-self-check` prefers `finalize.testEnv` when `session_start.testEnv` is null.

### Added — one-shot cleanup offer for leftover inactive-session diagnostics

Complements the silent 24h age-cap. At `SessionStart` the collector counts leftover artifacts from **other, now-inactive** sessions (mtime older than a 1h inactivity floor, so a live parallel session is never offered up) and surfaces the count on the `session_start` record (`staleInactiveSessions` / `staleInactiveFiles`). On the next **terminal** `Stop` it surfaces a **one-shot** `AskUserQuestion` offer — *"Detected diagnostic files from old inactive sessions. Delete them now? (Session files older than 24h are auto-deleted at the next session start anyway.)"* with **Delete now** / **Keep (I'll remove them myself)** — riding the same resume as any findings/clean line so it costs no extra turn.

- **Delete now** runs the new **`session-telemetry.mjs purge-inactive`** subcommand (`--keep <sid>` protects the current session; `--dir`; `--all` ignores the 1h floor), which removes only vc-fix's OWN diagnostic artifact shapes — never client code, never the current session.
- Asked **at most once per session** (`cleanupOffered` guard); suppressed by `VC_FIX_DIAG_CONSENT=off`. Capture is unaffected by the consent kill-switch.

### Added — `/project-init --add-env` (add another environment to an onboarded project)

A day-2 mode alongside `--check`: point an already-onboarded project at **another deployment target** (a second QA env, staging, a customer's second site) without re-running the onboarding interview. An *environment* is env-agnostic to the deployment profile — it's only a URL set + per-env access creds selected at runtime by `TEST_ENV` — so `--add-env` reuses `project-profile.json` and touches nothing project-level.

- **Flow:** precondition (`project-profile.json` must exist; else run the full `/project-init`) → **ask the new env name** (plain chat) + existing-env guard (reuse vs new name, never clobber) → `scaffold-env.mjs` writes `.env.<new>` (its URLs) + `scaffold-secrets.mjs` adds the `_<ENV>`-suffixed per-env app passwords to `.env.local` (**reusing** the profile's tracker/host; cross-env GitHub/Jira/ADO tokens are single-instance, left untouched — idempotent add-only) → `verify-access` with `TEST_ENV=<new>`.
- **Does NOT** re-interview, re-scan repos, re-derive, rewrite `project-profile.json`, or regenerate `.mcp.json` — all env-agnostic and already done.
- A different **tracker or code host** is a different *project* (a fresh `/project-init` in its own directory), not an environment.
- **No new code** — reuses the existing `scaffold-env` / `scaffold-secrets` / `verify-access` scripts as-is. Command + skill docs, README (project-init modes table), agents README, and the self-diagnostics oracle updated.

### Added — self-diagnostics age-cap backstop (undelivered artifacts can't accumulate)

The ephemeral lifecycle (`deliver.mjs` delete-after-delivery) only reclaims **delivered** sessions. Artifacts that are never delivered — `feedback.mode=off`, a PR/fork-PR hand-off the operator never `--purge`s, a clean no-finding run — would otherwise pile up in `<outputRoot>/.vc-fix/diagnostics/` forever. `session-telemetry.mjs cmdInit` (SessionStart) now age-caps its **own** artifacts as a backstop:

- Deletes `<sid>.jsonl` / `<sid>.state.json` / `DIAG-*.md` / `DELIVERY-*.md` older than **`VC_FIX_DIAG_MAX_AGE_H`** hours (default **24**; `0` disables; garbage/negative ⇒ default). Matched by our own artifact shapes only — a stray file dropped in the dir is left alone.
- **Never** the current session's files, and never a still-fresh (in-flight) session's — the mtime cutoff handles the latter. Best-effort, never throws, `exit 0`.
- Complements (does not replace) delete-after-delivery; the reclaimed count is surfaced as `prunedOldArtifacts` on the `session_start` record.

### Changed — self-diagnostics: checkpoint Stop on pending sub-agents + clean self-check line ON by default

> **Superseded in part by "the clean self-check line now fires on an EXPLICIT completion signal" (above):** the clean line is no longer per-turn-activity-gated — it now fires once, after a skill signals `complete`. The checkpoint-vs-terminal Stop distinction below is unchanged.

The `Stop` hook fires at the end of **every** turn, including a turn that only handed work to a background sub-agent and is now waiting. Since the sub-agent's work lives in a sidechain the collector skips, `cmdFinalize` would judge an **incomplete** session — and (with the line on) print a "no plugin issues detected" verdict **mid-task**. `session-telemetry.mjs cmdFinalize` now distinguishes **checkpoint** vs **terminal**:

- **Checkpoint** — if work is still pending, record a durable `{verdict:"deferred", pendingSubagents, suppressReason:"subagent-running"}` decision to the jsonl and **return** without draining/closing spans or surfacing anything. The real verdict + line wait for the **terminal** Stop after the sub-agent returns (its Task result now in the main transcript). Pending is read from `ev.background_tasks` **authoritatively when the field is present** (an empty array on a terminal Stop drains — it does NOT fall back to a lingering open agent op, so an orphaned/crashed sub-agent op can't defer forever); the open-agent-op count is the fallback only when the field is absent entirely.
- **Visible clean line ON by default** on a terminal plugin turn (was the opt-in `VC_FIX_DIAG_LINE=always`): a clean run now prints `vc-fix self-check: no plugin issues detected`. Silence it with **`VC_FIX_DIAG_LINE=off`**; the global `VC_FIX_DIAG_CONSENT=off` kill switch still gates everything.
- **`stop_hook_active` guard** added to both the findings block and the clean line — a belt-and-suspenders companion to `promptedThisTurn` so the Stop from our own resume-turn can't re-fire (no resume loop). When it suppresses, the decision record logs `suppressReason:"stop-hook-active"` (was misreported as `already-surfaced`).
- Tests: checkpoint (background_tasks + open-agent-op fallback), terminal clean/findings, `VC_FIX_DIAG_LINE=off`, `stop_hook_active`, and a full sub-agent hand-off E2E sequence.
> The entries below (`/qa-deploy-pr`, `/qa-review-bl`, the VCST-5318 catalog-mapping-permission coverage, the accessibility/code-review hardening) land in the **project-scoped `.claude/` `vc-qa` surface**, not the distributable `vc-fix` plugin — so the plugin/marketplace versions above are unchanged.

### Removed — the legacy whole-repo-as-plugin install path (`manifest.json` + `bootstrap/install.ts`)

Before v0.7.0 the entire repo was the `vc-qa` plugin, onboarded via an interactive `bootstrap/install.ts` wizard (`npm run plugin:configure` / `plugin:check`) backed by a root `manifest.json`. That model is gone — `vc-fix` is the only installable plugin, and `/project-init` is the onboarding path. The leftover scaffolding is now removed.

- **Deleted** `manifest.json` (root) and `bootstrap/install.ts`; **removed** the `plugin:configure`, `plugin:check`, and `plugin:install` scripts from `package.json`. Nothing at runtime read `manifest.json` (`config.js` owns env validation), so there is no behavior change.
- **Re-pointed every reference** at the current path: `npm run plugin:configure` → `/project-init`, `npm run plugin:check` → `npm run env:check`, across `README.md`, `CLAUDE.md`, `INDEX.md`, `docs/onboarding.md`, `docs/distribution.md`, `docs/marketing-onepager.md`, `docs/pilot-runbook.md`, `docs/pilot-rehearsal-protocol.md`, `docs/release-process.md`, `docs/support-runbook.md`, `docs/test-authoring.md`, `docs/troubleshooting.md`, both `qa-env-check` command surfaces, `qa-onboarding`, `.claude/architecture/TIER.md`, and the `project-init` SKILLs. `/qa-env-check`'s env-schema source-of-truth is now `config.js` (was `manifest.json` `envSchema`).
- The broader whole-repo-as-plugin *narrative* in `docs/distribution.md` / `TIER.md` / `marketing-onepager.md` still needs a fuller reframe — tracked separately.

### Added — `/qa-deploy-pr`: deploy ALL of a change's fresh PR artifacts to the test env in one manifest update

A change often produces prerelease artifacts across several repos (one or more modules + Platform + the vc-frontend theme); previously each had to be pinned into the deploy manifest by hand, so `/qa-test PR #N` and `/qa-verify-fix` were blocked until someone stitched them together. `/qa-deploy-pr <ticket-key>` gathers them all and deploys them together.

- **One combined manifest update.** Resolves the tracker ticket's linked PRs across all repos (or an explicit `--module Id=Ver` / `--platform Ver` / `--theme url` / `--pr owner/repo#N` set) → each PR's latest `vc3prerelease` CI build → a minimal-diff repin of `vc-deploy-dev@<env-branch>`'s `backend/packages.json` (AzureBlob/BlobName + `PlatformVersion`) and `theme/artifact.json` — all in ONE update.
- **Safe by default, gated writes.** Dry-run combined diff by default; `--apply` commits to your fork and opens ONE gated cross-fork deploy PR (direct same-repo push when the account has write, else a fork PR; prints the web-edit URL on a 403). Never auto-merges — a human merges to deploy. `--verify` reports per-target deploy state (branch pin + live `/api/platform/modules`).
- **Env-aware**, writes routed through `gh`'s keyring token. Deterministic core `scripts/deploy/deploy-pr-artifact.ts`; command `.claude/commands/qa-deploy-pr.md` + skill `.claude/skills/qa-deploy-pr/`. `.claude/`-only.

### Added — `/qa-review-bl`: 3-source BL triangulation with gated auto-apply

Business-logic invariants (`knowledge/oracles/business-logic.md`) drifted from the product and could only be corrected by hand. `/qa-review-bl` now triangulates each `BL-*` invariant against **docs (VirtoOZ) + live (Playwright) + source (GitHub MCP)** and **auto-applies confirmed changes** — gated by a 3-source evidence bar, not human approval.

- **Confirmed** CONFIRMED/DRIFT/MISSING verdicts are written body-only (env-agnostic, with an `Amended:` + `Source:` stamp) directly to `business-logic.md`; **CONTRADICTORY/UNGROUNDED/RETIRE** route to `reports/ba/bl-proposals-<date>.md` for human review. Audit trail: `reports/knowledge/BL-AUDIT-<date>.md`.
- **This deliberately supersedes the former "never auto-edit business-logic.md" rule.** Delegated to `ba-system-analyzer` (parallel triangulation, single-writer apply) with the live axis on `qa-testing-expert`; also runs automatically as `/qa-test-lifecycle` Phase 4c, scoped to the `BL-*` a run touches (the `--update-bl` flag was retired).
- Deterministic core `scripts/knowledge/lint-bl.ts` (`bl:lint` / `bl:audit:collect`); command `.claude/commands/qa-review-bl.md` + skill `.claude/skills/qa-review-bl/` (`bl-audit-criteria.md`). `.claude/`-only.

### Added — VCST-5318 catalog-mapping permission gate: RBAC fixture + regression coverage + BL invariants

- **`CATALOG_LINK_RESTRICTED` backoffice RBAC fixture** seeded for the catalog-mapping permission gate, with `CATALOG_LINK_EXCLUDED_PERMISSIONS` derived and the alias role verified in the RBAC drift-guard.
- **Regression cases** added for the catalog mapping permission gate (suite 053), plus a quality-verify pass on suite 053 and new **BL-CAT-009..012** invariants.

### Changed — accessibility & code-review tooling hardened

- **`/qa-accessibility` sharpened for WCAG 2.2 AA** — corrected the `storefront-selectors.md` path in the skill, tightened the 2.2 guidance, and bumped the axe-core source. Added a Cart Coupons widget WCAG 2.2 AA audit report (VCST-5533).
- **A11y report dedup hardened + a full code-review command added** to the QA surface.
- **`enforce-real-user` hook** now allowlists the read-only axe-core accessibility scan (so an a11y audit isn't blocked as a non-real-user interaction).
- **`.claude/rules`** now enforces concise code comments + Markdown/clear/brief tracker comments; internal env name dropped from the tracker-ops comment example.
- **`test-data-engineer`** updated to use Serena; README files refreshed.

### Docs — release process: per-plugin dependency-tag convention

`docs/release-process.md` documents the per-plugin dependency-tag convention, references `claude plugin tag --push` (issue #156), and clarifies Step 5a's tag commit + the annotated-vs-lightweight tag choice.

### Changed — self-diagnostics evolved into a client→vendor feedback loop (VCST-5509)

The self-diagnostics subsystem (originally VCST-5475–5479, below) grew a second signal path and dropped the end-of-session Yes/No consent modal as the trigger. `vc-fix` now ships **8 commands** (the new `/vc-feedback` joins `/project-init`, `/qa-bug`, `/qa-fix`, `/qa-verify-fix`, `/qa-monitoring`, `/qa-env-check`, `/vc-self-check`).

- **New `/vc-feedback "<what happened>" 👍/👎`** — an explicit operator verdict on the current session, the **main detector of SILENT failures** (a command/skill/agent that did the wrong thing but *looked* fine, which no deterministic heuristic catches). The `UserPromptSubmit` hook (`session-telemetry.mjs prompt`) parses the verdict + text, redacts secrets, and appends a `{type:"feedback"}` record to the currently-open span; the model just acknowledges — it runs no tool and sends nothing.
- **The passive collector now classifies spans** (`failed` / `degraded` / `silent_suspect`) and `/vc-self-check`'s scope is **outcome-based** — it diagnoses the flagged spans plus any `/vc-feedback` verdicts, rather than everything.
- **Delivery is `feedback.mode`-gated**, and `/vc-self-check deliver` gained **`--batch`** (consolidate ALL local DIAGs into one deduped report with occurrence counts). Same hard invariants hold: opt-in via `selfDiagnostics: true`, local-only, client-code-scrubbed, ephemeral (log → analyze → contribute → delete), never mutates the install.
- Shipped in `plugins/vc-fix/`.

### Fixed — `/vc-shell-fix` hardened against the real page-builder shell

Cross-checked the skill's own claims against `vc-module-pagebuilder`'s live `package.json` and its first-party `.claude/` docs (which were already drifting — they cite `@vc-shell/framework` `1.2.2`/`1.2.3` against the real `^2.1.0`). Applied the corrections directly rather than copying facts that will rot again:

- **Package-manager-agnostic fix guidance.** The skill previously hardcoded `npm install --no-save` and bare `npx`, but the real sub-app is Yarn Berry (`yarn@4.9.2`). Path 1's red/green gate and Path 2's scratch-install now read the sub-app's own `package.json` `scripts`/`packageManager` at fix time instead of assuming a package manager.
- **New "Ground yourself in the checked-out repo first" step** — read `package.json` (authoritative) and the module's own `.claude/agents|skills` docs (if present) before trusting anything hardcoded in this skill.
- **New `src/api_client/` STOP rule** — it's auto-generated (`@vc-shell/api-client-generator`); an RCA anchor there is an upstream root cause, not a shell fix.
- **Cross-frame (iframe/`BroadcastChannel`) bugs routed to Gate-6**, not invented into a new harness — neither Path 1 (Node) nor Path 2 (single-frame jsdom) can reproduce a real designer↔shell iframe boundary.
- **Fixed a real doubled-path bug** in `vc-shell-scratch-harness-patterns.md` (a repeated `.../PageBuilderModule.Web/src/VirtoCommerce.PageBuilderModule.Web/...` segment, 3 occurrences) that would have broken every scratch-harness import path.
- **Follow-up hardening after review:** reconciled the "Reality check" section's now-contradicted claim ("only ever `tsx --test`") with the new grounding step; disambiguated a "step 1" cross-reference that collided with an unrelated numbered list; added a PnP-mode check (`nodeLinker` in `.yarnrc.yml`) before the npm-based scratch-install, since Yarn Berry defaults to PnP (no `node_modules`) and the prior recipe would fail silently there.
- Shipped symmetrically in `plugins/vc-fix/` and `.claude/`.

### Fixed — code-review follow-ups (Azure tooling + reconcile + telemetry)

Addresses the findings from the PR review:

- **HTML-field over-match (correctness).** The custom-field HTML decision was a suffix regex `/(SystemInfo|Description|ReproSteps)$/i` — it would wrongly Markdown→HTML-convert a plaintext custom field like `Custom.ProblemDescription` / `Custom.EnvSystemInfo`, corrupting its value. Now an **exact** allowlist (`isHtmlField`, the three real HTML refs only).
- **De-duplicated the Azure field-building (maintainability).** New shared `skills/qa-fix-routing/ado-html.mjs` (+ `.d.mts`) owns `mdToHtml`/`ensureAzureHtml`/`isHtmlField` and a single `buildBugFields()` Bug JSON-Patch builder. `ado.mjs` and `trackers/azure-tracker.ts` now both call it instead of hand-mirroring ~11 fields (and a full second copy of `ensureAzureHtml`) across JS and TS — the drift risk the review flagged is gone.
- **Reconcile prune guard (data-loss).** `reconcile-profile.mjs --write` now refuses to remove **≥5 fields** without `--force`, returning `status:"needs-force"` — so reconciling a rich profile against a leaner schema (e.g. via the native `.claude` surface) can't silently strip live `/qa-fix` routing config.
- **Telemetry double-read (efficiency).** `session-telemetry.mjs cmdInit` read + parsed `project-profile.json` twice per session start (gate + projectType); now memoized to one read per process.

### Fixed — `/qa-bug` Azure Boards work items now match the lean gold-standard shape

Azure bugs filed by `/qa-bug` were dumping the whole markdown report (env tables, module versions, 4-layer validation, root-cause, fix routing) into `System.Description`, with no summary and environment baked into the body — nothing like the target shape. Realigned to the reference bug template.

- **`knowledge/execution/azure-html-format.md`** rewritten: `System.Description` is now an **abstract Summary → Preconditions → Steps → Actual → Expected** and nothing else; the Summary and Steps carry **no user-specific data** (no emails / IDs / order numbers / GUIDs / names — reproducible by anyone who meets the Preconditions). Everything else (RCA / layer validation / versions / fix routing) collapses into **one `🔧 Technical Details` accordion below**, trimmed to essentials.
- **Environment & metadata now go to dedicated Bug fields, never a description section:** `Custom.Environment` picklist, `Custom.Reportedby`, `Custom.Typeofbug`, and the build/theme/browser/repro-rate in the **System Info** block (`Microsoft.VSTS.TCM.SystemInfo`). `Microsoft.VSTS.TCM.ReproSteps` is left **empty** (the LEO Bug form hides it — the visible repro area is backed by `System.Description`).
- **`ado.mjs create-workitem`** gained `--system-info-file` / `--system-info` (→ System Info block) and a repeatable `--field "Ref=value"` (sets any work-item field, incl. the deployment's custom picklists) — previously there was no way to populate those fields at all. Mirrored in `trackers/azure-tracker.ts` (`CreateWorkItemInput.systemInfo` + `.fields`) per the keep-in-sync contract; `commands/qa-bug.md` Step 5 + `knowledge/execution/tracker-ops.md` updated to match. Plugin-only (Azure formatting is not in the `.claude/` surface).
- **Auto-assignee, current sprint, and asked parent link.** `create-workitem` now takes `--assign-self` (assigns to the token/session owner), `--iteration current` (stamps the team's active sprint so the bug isn't filed to the backlog), and `--parent <id>` (Hierarchy-Reverse link). Two new resolver verbs back them: `ado.mjs whoami` (owner identity via `connectionData`) and `ado.mjs current-iteration` (active sprint via team `iterations?$timeframe=current`). `/qa-bug` sets `--assign-self --iteration current` automatically and **asks the operator** which work item to link as parent. Mirrored in `azure-tracker.ts` (`CreateWorkItemInput.assignedTo` / `.iterationPath` / `.parentId`).

### Added — `/project-init --check` reconciles a stale profile to the current schema

A deployment onboarded on an older plugin keeps its `project-profile.json` across upgrades, but the schema (`PROFILE_DEFAULTS`) evolves — fields get added / removed / need re-deriving. `--check` now migrates the profile before verifying, instead of only running the readiness table.

- New `skills/project-init/reconcile-profile.mjs` (deterministic, dry-run by default) diffs the profile against `PROFILE_DEFAULTS` → JSON report: **`added`** (missing fields with a safe default, auto-filled on `--write`) · **`removed`** (obsolete fields pruned — but **open maps** `roleStates`/`stateMap`/`workItemTypes` and **arrays** `repos.*` are kept wholesale) · **`pending`** (fields that are the operator's decision — each carries its own `question` + `options`, e.g. `selfDiagnostics` — never auto-filled) · **`rescan`** (fields to re-derive from a live scan). Mirrors `gen-profile`'s discriminated `tracker.azure`/`vcs.azure` pruning, so a non-Azure profile is never re-grown an empty `azure:{}`. `--write` applies structural changes + `--set <path>=<value>` decisions; idempotent (a reconciled profile reports `current`).
- The `/project-init` skill's new **`--check`** section drives it: reconcile (dry-run) → ask each `pending` via `AskUserQuestion` / re-scan → `--write` the decisions → verify-access. Shipped symmetrically in `plugins/vc-fix/` and `.claude/`.

### Fixed — session-telemetry gated on a `selfDiagnostics` opt-in (no stray `.vc-fix/` in random folders)

- The `SessionStart` hook previously ran `session-telemetry.mjs init` unconditionally, creating `<cwd>/.vc-fix/diagnostics/` (a `session_start` record + `.state.json`) on **every** Claude launch in **any** directory — before any skill ran. Running Claude in an unrelated folder left a junk `.vc-fix/` behind.
- Now all three subcommands (`init` / `record` / `finalize`) early-return to a **full no-op** unless the output root (`VC_FIX_HOME || cwd`) has a `project-profile.json` with `selfDiagnostics: true`. Absent profile, absent field, or any non-`true` value ⇒ nothing is read from the transcript, nothing is written, and `.vc-fix/` is never created. The gate (`selfDiagnosticsEnabled(root)`) reads the profile **raw** (like `readProjectType`), so a shipped default can never silently enable it — the field must be physically present and strictly `=== true`.
- `/project-init` now writes `"selfDiagnostics": true` into `project-profile.json` by default (via `PROFILE_DEFAULTS`); the `--merge` path back-fills it into an existing profile that lacks the field without touching other fields. Documented in `project-profile.example.json`, the `ProjectProfile` JSDoc, and `project-profile.d.mts`. (A future `/project-init` will ask the operator; for now it defaults to on.)
- Shipped symmetrically in `plugins/vc-fix/` and `.claude/`.

### Added — vc-fix self-diagnostics subsystem (VCST-5475–5479)

A two-tier way for a client-installed `vc-fix` to observe whether its OWN skills ran correctly and, opt-in, report quality issues back to VirtoCommerce — without ever mutating the client install or leaking client code. `vc-fix` now ships **8 agents, 15 skills, 7 commands** (plugin `0.7.0`; marketplace `0.9.0`).

- **Tier A:** `hooks/session-telemetry.mjs` (passive) wired via `hooks/hooks.json` — `SessionStart`→init, `PostToolUse[Skill]`→record, `Stop`→finalize. Records per-skill boundaries, timings, and deterministic signals (tool errors, denied permissions, hook failures, STOP/BAIL markers, anomaly score) to gitignored `<outputRoot>/.vc-fix/diagnostics/<session_id>.jsonl`. Secrets redacted; never throws/blocks a tool.
- **Oracle:** `knowledge/diagnostics/skill-expectations.md` — per-command expected phases/gates + anti-patterns + an S0–S3 severity rubric.
- **Tier B:** `/vc-self-check` (`skills/vc-self-check/`, `disable-model-invocation`) reads the telemetry + transcript + oracle → per-skill verdict (OK/DEGRADED/BROKEN) + severity + proposed fix → LOCAL `DIAG-*.md`. A one-shot yes/no consent prompt fires from `Stop` only when the anomaly score is high (opt out `VC_FIX_DIAG_CONSENT=off`); never auto-runs.
- **Delivery:** `skills/vc-self-check/deliver.mjs` (`/vc-self-check deliver`) — scrubbed (§2a client-code containment), consent-gated (draft-and-confirm) contribution to `VirtoCommerce/vc-mcp-testing-module`, routed by GitHub-token rights (PR / fork-PR / issue / local), with issue dedup.
- Shipped symmetrically in `plugins/vc-fix/` and `.claude/`.

### Fixed — client-deployment robustness (Azure Boards / Azure Repos) + plugin-root resolution

Bundle of fixes surfaced by a client deployment on Azure Boards + Azure Repos (PR #122).

- **Plugin root is resolved at runtime, not baked.** `paths.pluginRoot` is no longer written
  to `project-profile.json`, and the earlier stable-link workaround
  (`hooks/vc-fix-latest-link.mjs` + `stableLinkPath()`) is **removed** — it went stale/dangling
  on upgrades. Commands now resolve `$pluginRoot` = the ACTIVE (enabled) install at call time
  via the documented `claude plugin list --json` (fallback: highest-semver scan of
  `~/.claude/plugins/cache/*/vc-fix/`); see `knowledge/execution/plugin-root.md`. Result: no
  version-stamped path, no stale link, **no `/project-init` re-run after an upgrade**.
  `verify-access.mjs` now probes that resolver.
- **`ado.mjs` auto-loads `.env.local` / `.env.${TEST_ENV}`** via `loadLayeredEnv` (like the
  sibling scripts), so `TEST_ENV=<env> node ado.mjs …` resolves `ADO_PAT` standalone — no more
  "Azure DevOps auth unavailable" until the shell was manually sourced.
- **`ado.mjs search` subcommand** — ADO Code Search on the `almsearch.*` host; always sends
  `filters.Project` and only pairs `filters.Repository` with it (the API rejects
  Repository-without-Project). `qa-bug` §3 documents the filter-pair requirement.
- **Azure Boards content authored as HTML** (`System.Description` / `ReproSteps` / comments are
  HTML fields) with a Markdown→HTML safety net; hardened against mixed Markdown+embed bodies
  (raw-HTML-line passthrough) and disallowed link schemes (`javascript:`/`data:` neutralized).
- **Storefront `upstreamRef`** resolves a fork line to `<major>.<minor>.0` by verifying that tag
  exists upstream (verbatim, `v`-prefix preserved), falling back to smallest-on-line /
  earlier-line — the resolvable baseline `/qa-fix` Gate 1b needs.
- **Self-diagnostics** made runnable + accurate: `/vc-self-check` is model-invocable (the `Stop`
  consent prompt uses the `AskUserQuestion` tool and, on Yes, runs the skill — the old
  `disable-model-invocation` dead-ended it); scoring/consent key off the **skill-attributed**
  anomaly (`skillTotals`/`skillAnomalyScore`), and the collector logs the agents a skill delegates
  to (`agent_calls`), so it logs/analyses only skill + skill-invoked-agent activity.

Plugin-tree changes (`plugins/vc-fix/`).

### Changed — self-diagnostics consent prompt: skill-gated, opinion-poll UI, auto-run on Yes

The end-of-session `/vc-self-check` consent prompt fired on **any** session whose raw
anomaly score was high — including plain development sessions (git/Bash/Edit, a failing
`tsc` PostToolUse hook) where **no vc-fix skill ran** — and it asked as free text, then
couldn't actually start because the command was `disable-model-invocation`.

- **`session-telemetry.mjs`** now scores the consent trigger on **skill-attributed**
  signals only (new `skillTotals`, accumulated while a skill span is open) and gates it on
  `anySkillSeen` — a session with zero skill invocations is never offered self-diagnosis.
  The finalize record carries `anySkillSeen` + `skillTotals` + `skillAnomalyScore` +
  `skillAnomalies` alongside the session-wide totals.
- The prompt text now instructs the model to ask via the **`AskUserQuestion`** tool
  (Yes/No), and on **Yes** to run the `vc-self-check` skill directly.
- **`/vc-self-check` drops `disable-model-invocation`** (command + skill) so the model can
  run it on the operator's Yes; unprompted auto-triggering is ruled out by the description +
  the existing recursion guards (`selfCheckSeen` one-shot + the collector dropping its own
  `vc-self-check` spans). Docs (`CLAUDE.md`, `.claude/rules/skills-commands.md`) updated.
- Shipped symmetrically in `plugins/vc-fix/` and `.claude/`.

### Changed — self-diagnostics artifacts are ephemeral (log → analyze → contribute → delete)

Local diagnostics under `<outputRoot>/.vc-fix/diagnostics/` are no longer meant to
accumulate. Instead of a time-based retention sweep, the lifecycle is now
**log → analyze → contribute → delete**: `deliver.mjs` cleans up the processed session's
own artifacts once its finding is upstream.

- On a successful **Issue** delivery (`--confirm`, or a dedup that is already upstream),
  `deliver` deletes that session's `<sid>.jsonl` + `<sid>.state.json` + `DIAG-<sid>-*.md` +
  this finding's `DELIVERY-*.md` — **that session only**, never other sessions. `--keep`
  retains them.
- **PR / fork-PR** (handed off — the human opens the PR) and **local** (no token, nothing
  sent) delete nothing; the run prints a ready `--purge` cleanup command to run *after* the
  PR is opened / after authenticating.
- **Nothing worthwhile** (no BROKEN/DEGRADED finding) files nothing and offers the cleanup.
- New flags: **`--purge`** (standalone terminal cleanup of the processed session, sends
  nothing) and **`--keep`** (skip the auto-delete after a delivery). New session-scoped
  `purgeSession()` + `sessionIdFromDiag()` in `deliver.mjs`.
- Docs updated: `CLAUDE.md`, `.claude/rules/reports.md`, the `/vc-self-check` command + skill.
  Shipped symmetrically in `plugins/vc-fix/` and `.claude/`.

### Fixed — `upstreamRef` is a resolvable upstream tag (frontend provenance)

`/project-init` derived a storefront fork's `upstreamRef` as the bare `MAJOR.MINOR` of the
fork's `package.json` version (`2.49.7` → `2.49`) and wrote that into
`project-profile.json`. `2.49` is a line label, not a git ref (422 on `vc-frontend`); so is
the fork's own patch `2.49.7` (the fork's `.7` has no upstream tag). `/qa-fix` Gate 1b uses
`upstreamRef` to diff the fork against unmodified upstream — a non-resolvable ref broke that
diff, over-attributing everything to "client" (safe but kills upstream routing), with no
signal that the ref was never validated.

- `discover-repos.mjs` now resolves the fork line to a **concrete, existing** upstream tag:
  `git ls-remote --tags <upstream>` → pick the smallest tag on the line (its base, e.g.
  `2.49.0` — the guaranteed common ancestor ≤ the fork), falling back to the highest earlier
  tag when the line was never tagged. It writes `upstreamRef` = that tag plus
  `upstreamRefResolved: true|false` and `forkVersion` (kept for reference). Offline / no
  token → keeps the line label, `upstreamRefResolved: false`, and asks the operator.
- `/qa-fix` Gate 1b gains a documented fallback: when `upstreamRefResolved === false` or the
  ref 422s, reconstruct `<major>.<minor>.0` → highest `<major>.<minor>.x` → nearest tag ≤
  line → ask; never silently treat everything as client.
- Reporting: `discover-repos.mjs` prints `… @ 2.49.0 (verified)` / `(UNVERIFIED — ref not
  found)` per frontend fork, and `verify-access.mjs` adds a **"Storefront upstream ref"** row
  (PASS resolves / WARN doesn't — non-blocking, Gate 1b reconstructs / SKIP no fork).
- `clientUpstream()` (`repo-router.ts`) now returns `upstreamRefResolved` + `forkVersion`.
  Existing profiles are safe to leave; a `/project-init` re-run refreshes them, or an
  operator can hand-fix `upstreamRef` to the line base (e.g. `2.49` → `2.49.0`).

---

## [0.7.0] — 2026-07-08

Headline themes since v0.6.0: the **`vc-qa` surface converts from a dormant plugin layout to a project-scoped `.claude/` layout** (auto-discovered on any clone, no manifest), the **marketplace listing swaps `vc-qa` for the self-contained `vc-fix` plugin** — now carrying `/qa-monitoring` + a monitor-only Teams card — and **`/project-init` stops writing generated state into the plugin cache**, writing it into the project instead.

**`**BREAKING:**` `vc-qa` surface converted from a (dormant) plugin layout to a project-scoped `.claude/` layout.**
The full `vc-qa` component tree — `commands/` (23), `agents/` (18), `skills/` (32), `knowledge/`, `hooks/` — was
moved with `git mv` (history preserved) from the repo root into `.claude/commands|agents|skills|knowledge|hooks/`,
so Claude Code auto-discovers it as **project-scoped components in this repo** with no plugin manifest and no
marketplace listing. The `.claude-plugin/plugin.json` (`vc-qa`) manifest was deleted. `/qa-*` and `/ba-*` commands
now load locally on any clone. Path references updated across consumers: the `settings.json` hook path, `package.json`
`local:*` scripts, `scripts/audit-agents-knowledge.ts` + `scripts/validate-critical-ui-scope.ts` (fs reads), `ci/`
agent prompts + monitor oracles, and ~120 relative markdown links inside the moved files (recomputed depth-aware).
`plugins/vc-fix/` and its marketplace listing are unaffected — `vc-fix` remains the distributable plugin.
Migration for an existing checkout: `git pull`; project components load from `.claude/` automatically (reload the
session). Re-packaging as a plugin later means moving the component dirs back to the repo root + restoring a manifest.

**`**BREAKING:**` `vc-qa` removed from the marketplace listing; added `vc-fix`.** `.claude-plugin/marketplace.json`
now lists only `vc-fix` (`plugins/vc-fix/` — the bug-lifecycle subset: `/project-init`, `/qa-bug`, `/qa-fix`
+ dev team, `/qa-verify-fix`, `/qa-monitoring`; 8 agents, 14 skills, 6 commands). `/plugin install vc-qa@vc-tools` no longer
resolves — use `/plugin install vc-fix@vc-tools`. `vc-qa`'s full agent crew (regression, BA, 110 suites)
stays on disk at the repo root, unmodified, but is not currently installable via the marketplace.
`vc-fix` is fully self-contained (its own `knowledge/`, `.claude/rules/`, `scripts/lib/`, `config.js`) —
it does not share files with the root `vc-qa` tree at runtime, since a plugin install has no documented
way to resolve its own install location for cross-file references.

**Added `/qa-monitoring` + `monitor-triage-agent` to `vc-fix`.** Online bug monitoring from
Application Insights (query → fingerprint dedup → triage → live repro → report; detect-and-report
only, never files a ticket or auto-fixes) — a self-contained extract of the full `vc-qa` plugin's
monitoring pipeline. The headless CI twin (`ci/run-monitor.ts`) and its `@azure/identity` REST
client are not shipped; `/qa-monitoring` queries via Azure MCP's `applicationinsights` tool
directly, and the dedup logic + KQL probes live in `plugins/vc-fix/skills/qa-monitoring/`
(`fingerprint-store.ts`, `queries/*.kql`). `vc-fix` now ships 8 agents, 14 skills, 6 commands.

**Added the Teams notification card to `vc-fix`'s `/qa-monitoring`.** A monitor-only extract
of `ci/notify-teams.ts` (the regression-card mode is dropped — no regression pipeline is
shipped) at `plugins/vc-fix/skills/qa-monitoring/notify-teams.ts`. Reads `TEAMS_WEBHOOK_URL`
via `config.js`/`.env.local`; no-ops with a clear message when unset, so `/qa-monitoring`
runs and reports the same with or without it.

**Fixed `/project-init` writing generated state into the plugin cache instead of the project.**
The `vc-fix` `/project-init` generators derived their output root from `import.meta.url`, so an
**installed** plugin wrote `project-profile.json` / `.env.*` / `.mcp.json` / `.claude/settings.local.json`
into the versioned marketplace cache (`~/.claude/plugins/cache/vc-tools/vc-fix/<version>/`) while the
runtime readers (`config.js`, `loadProjectProfile()`) read them from `process.cwd()` — writers and
readers pointed at different dirs, so config never took effect and cache writes were lost on the next
upgrade. New helper `plugins/vc-fix/skills/project-init/lib/paths.mjs` splits the two roots explicitly:
`outputRoot()` = `VC_FIX_HOME || process.cwd()` (all generated project state, symmetric with the readers)
vs `pluginRoot()` = `CLAUDE_PLUGIN_ROOT ||` resolved-from-`import.meta.url` (read-only plugin assets —
`templates/`, source `config/`; never a write target). All six generators (`gen-profile`, `scaffold-env`,
`scaffold-secrets`, `write-env`, `discover-repos`, `gen-mcp`) default output to `outputRoot()` and read
templates from `pluginRoot()`. `gen-mcp` also copies the three Playwright MCP configs from the plugin
into the project's `config/` (copy-if-absent), since `${CLAUDE_PLUGIN_ROOT}` does not expand inside a
project-level `.mcp.json`. This closes the "not yet fixed" onboarding-CWD question noted in `CLAUDE.md`.

---

## [0.6.0] — 2026-07-07

**Structural fix: the plugin's components now actually load.** In v0.5.0 the plugin installed but almost nothing registered — every component lived under `.claude/`, skills were nested two levels deep, and non-agent files sat inside the agents tree. Claude Code discovers plugin components at the **plugin root** (never `./.claude/`), so this release physically relocates everything to where discovery looks. No behavior of any command/agent/skill changed — only their on-disk location and the internal path references to them.

### Fixed

- **Components moved to the plugin root** — `commands/`, `agents/`, `skills/`, `hooks/` are now siblings of `.claude-plugin/` (were under `.claude/`, which the plugin loader never scans). Moved with `git mv` to preserve history. (`.claude/` still holds non-plugin material: `rules/`, `architecture/`, `ROUTING.md`, `settings*`.)
- **Skills flattened to one level** — every skill is now `skills/<name>/SKILL.md`. The four category folders (`development/`, `qa-methodology/`, `testing/`, `vc-knowledge/`) were removed and their skills promoted; plugin skill discovery is one level only, so the 30 nested skills previously never loaded. All 32 skills now register. No name collisions.
- **Agents flattened to flat top-level files** — the 18 agents are now `agents/*.md` at the plugin root. Plugin **agent discovery is non-recursive** (confirmed against the docs + upstream issue #19202, closed "not planned"), so the previous `agents/{qa,ba,developers}/` subfolders registered **0** agents. Names are unique across teams, so the flat layout is unambiguous.
- **Non-agent files removed from the agents discovery path** — `agents/knowledge/` → a plugin-root `knowledge/` reference dir (28 shared files, not a component type, so never scanned); the three per-team `shared-instructions.md` and the agents `README.md` → `knowledge/agents/`. This stops reference docs from being mis-registered as agents.
- **`SKILL.md` frontmatter** — added a kebab-case `name:` (matching the folder) to the 22 skills that were missing it; every SKILL.md now has `name:` + `description:`.
- **`plugin.json` cleanup** — removed the `category` field (belongs in the marketplace entry; emitted a validation warning) and corrected the component counts in the description (18 agents, 32 skills, 23 commands, 28 knowledge files). No component path overrides added — default root discovery covers everything (and dot-segment override paths like `./.claude/agents` fail manifest validation anyway).
- **Reference rewrite** — updated every path reference to the moved components across the live surface (agents, skills, commands, hooks, knowledge, `.claude/rules`, `.claude/architecture`, `ci/`, `scripts/`, `config/`, `docs/`, and the top-level docs). Historical report artifacts under `reports/` and `vc/` were intentionally left untouched (point-in-time records).

**Verified:** `claude plugin validate .` passes with 0 errors / 0 warnings; `claude plugin details vc-qa` reports 18 agents, 32 skills, 23 commands, 2 hooks (no `knowledge:*` / `shared-instructions` / `README` pseudo-agents).

---

## [0.5.0] — 2026-07-07

Headline themes since v0.4.0: **`/project-init` becomes a derive-driven onboarding wizard** with full client-vs-platform / Jira-vs-Azure-Boards / GitHub-vs-Azure-Repos support, **`/qa-fix` gains ownership-aware routing** (client repos, platform fork-PRs, frontend provenance) behind a hard client-code-containment invariant, and the **seeder is rebuilt** into a single-process, dedup-safe, store-scoped pipeline whose runtime GUIDs all land in per-env `aliases.{env}.json`. All changes remain additive.

### Added

#### `/project-init` — derive-driven onboarding + client/platform routing
- **Deployment-profile onboarding** — `/project-init` now asks only what genuinely shapes config (environment **name**, bug **tracker**, code **host**, per-axis **auth preference**); everything else (native-platform vs CLIENT, client org, contribution mode, fork account) is **derived** from the token + a live module/repo scan. Writes `project-profile.json` + `.env.<env>` + `.env.local` + `.mcp.json` and verifies access.
- **Tracker + code-host adapters** — Jira **or Azure Boards**; GitHub **or Azure Repos**. CI VCS adapters (`ci/lib/vcs/`) + ownership-routed `ci/run-fix-cycle.ts`; PR VCS selected by `contributionPlan.host`.
- **Client-repo discovery** — scans for the client theme / custom modules / storefront fork, classifies ownership, and derives the fork account. `discover-repos.mjs`.
- **Independent auth axes** — PAT recommended, else browser/CLI login per axis; `ensure-session.mjs` drives browser login (az browser SSO + device-code, ADO tenant auto-discovery) without hand-typed commands. GitHub verified via real `gh` write-scope probe (not just "logged in").
- **verify-access readiness table** — prints the full `/qa-fix` readiness table (repos, tracker, host, MCP servers) in chat; existing-env guard prunes inapplicable Azure blocks.
- **Non-interactive writers** — `write-env.mjs`, always-scaffold optional `POSTMAN`/`CONTEXT7` keys in `.env.local`.

#### `/qa-fix` — ownership routing + client-code containment
- **Ownership-routed delivery (quality-gates §1a/§1b/§2a)** — `repoOwnership` / `contributionPlan` route each fix by repo: client repos → PR on the client host (GitHub or Azure Repos); platform repos → direct or **fork-PR** to `VirtoCommerce/*`; too-complex platform bugs → upstream GitHub Issue. Frontend **provenance** (`ci/lib/provenance.ts`) refines a client-storefront-fork bug to client vs unmodified-platform code.
- **Client-code containment — hard security invariant** — client code never leaves the client's project; a platform fork-PR / issue carries only scrubbed platform-generic code. Enforced at routing, G3/G4 review, and the developers team.
- **Platform frontend bug = upstream contribution**, not a fork-patch of the client repo.

#### White-labeling
- **BL-WL two-layer master switch** promoted; suite 067 enriched, WL fixtures wired into 070/071.
- **Brand assets seeded** (Electronics, Fashion) — logo/favicon bytes + thumbnails uploaded via `seed-white-labeling`; `WL-ORG-A` branding wired; vcst + vcptcore WL asset-URL overrides in the per-env alias files.

### Changed

#### Seeding — single-process, dedup-safe, store-scoped rebuild
- **Single-process category + product seeding** eliminates the duplicate-tree corruption from the search-index-lag race; reconcile dedups categories by **CODE**, not display name.
- **Store-scoped catalog** — seed catalog linked into the store's virtual catalog; stock targets the **store main FFC** (all FFCs added to the store); reduced catalog/category fixtures.
- **Auto-enrichment** — seeded products get images + descriptions; seeded categories get a placeholder image + description; complete SEO (`pageTitle`) on all seeded products **and** categories; generic "Catalog" SEO title per catalog.
- **Configurable products** — 4 CFG seeders consolidated into one with aligned category hierarchy; CFG writeback migration completed (runtime GUIDs → `aliases.{env}.json`).
- **Standard products** — prefixed + fully seeded from one CSV source of truth; malformed `STD-001` row repaired.
- **Teardown** now fully sweeps BOPIS, pricelists, and B2B orgs; member-sweep batching + 503 retry hardening (PR #84).
- **POSIX env-prefix npm scripts** use `cross-env` for cross-platform correctness.

#### Test-data — every env owns its aliases
- **All envs (including vcst) write `aliases.{env}.json`**; **no runtime platform GUIDs in committed CSVs** — an unseeded env resolves an id to `""` (clear miss) instead of leaking another env's GUID. Credential-hygiene gate added; `td:reconcile` now checks duplicates, `AGENT-TEST-` prefix, and complete SEO.
- **Configurable-parent storefront URLs** re-pointed to `/products-with-options/cfg-parents/<slug>` after drift; `CON-001` currency corrected EUR → USD.

#### Suites
- **Suite 049** catalog API cases fixed to the real deployed contracts.

---

## [0.4.0] — 2026-07-01

Bug auto-fix + hotfix pipelines land, and the test-data layer becomes env-agnostic. Adds the `/qa-fix` interactive fix loop with its write-capable `developers/` team, the `/qa-hotfix` + `/qa-bundle-check` release pipeline, a unified env-agnostic seeder with live reconciliation gates (VCST-5406), a new `vcptcore-qa1` environment, and a Playwright bump. All changes are additive (new commands, new env vars with safe defaults, new suites) — no breaking changes.

### Added

#### Bug auto-fix pipeline (interactive + headless twins) — PR #20
- **`.claude/rules/quality-gates.md`** — single source of truth for the auto-fix gate ladder **G0–G7**: fix-eligibility triage → single-repo route → reproduce-as-failing-test (red) → minimal fix (green) → code review → build/CI → E2E verification → **human review (never auto-merge)**. Both entry points reference gates by ID and share the no-auto-merge triple guard (permission deny + orchestrator + agent).
- **`/qa-fix VCST-XXXX`** (`commands/qa-fix.md`) — interactive autonomous fix of an already-filed bug. Interactive twin of `ci/run-fix-cycle.ts` (same relationship as `/qa-regression` ↔ `ci/run-regression.ts`).
- **`developers/` agent team** — first write-capable team, isolated from read-only QA agents: `fullstack-backend` (opus; .NET 10 / C# + module Admin SPA Angular, reproduce-as-test → minimal fix → PR) and `backend-reviewer` (opus; Gate-4 diff review before the PR). Plus `shared-instructions.md`.
- **Headless CI auto-fix** — `ci/run-fix-cycle.ts` + `.github/workflows/auto-fix.yml` (JIRA bug → draft PR): `ci/agents/fix-triage-agent.md` / `fix-backend-agent.md` / `fix-frontend-agent.md`, repo allowlist `ci/config/fix-repos.json`, routing/checkout `ci/lib/repo-router.ts`, live module dependency graph `ci/lib/module-registry.ts` (Platform API, cached). npm scripts: `ci:fix`, `ci:fix:dry`.
- **Development skills** (`skills/`, used by `fullstack-backend`): `/dotnet-unit-test` (red repro as xUnit test, never edits existing tests), `/dotnet-fix` (minimal idiomatic .NET 10 fix + build/test gate), `/angular-admin` (module Admin SPA fixes; red→green via uncommitted Node scratch harness since module repos ship no JS test runner).
- **`knowledge/vc-module-architecture.md`** — VC module repo anatomy + .NET 10 / xUnit / Angular conventions for the fix agents.
- **Dedicated write token** — `GITHUB_FIX_BUGS_TOKEN` → `GH_TOKEN` for `/qa-fix` push/PR scope; QA agents stay read-only on GitHub.

#### Hotfix release pipeline — PR #70
- **`/qa-hotfix VCST-XXXX [bundles]`** (`commands/qa-hotfix.md` + skill) — release a hotfix of an already-merged-and-released fix into the bundles currently latest-stable (asks which): resolve task → linked PR → fix commit, verify MERGED + SHIPPED, then per bundle cherry-pick onto `support/<X.Y>` and trigger the repo's "Release hotfix" workflow. Deterministic core: `scripts/hotfix-precheck.ts` (read-only) + `scripts/hotfix-release.ts` (gated write). Never auto-merges; STOPs when no support branch exists. npm: `hotfix:precheck`, `hotfix:release`.
- **`/qa-bundle-check vN | <package.json-url>`** (`commands/qa-bundle-check.md` + skill) — compare a frozen stable bundle's pinned module/Platform/Theme versions against the latest same-line hotfix on GitHub; flags only newer patches on the same major.minor line, traces each to its PR + JIRA task. Upstream discovery step for `/qa-hotfix`. npm: `bundle:check`.

#### Env-agnostic seeding + test-data integrity gates (VCST-5406) — PR #76
- **Unified company-users seeder** (`scripts/seed-data/seed-company-users.mjs` + shared lib) — replaces 4 separate seeders; one entry point for personal / B2B / cross-org memberships / impersonation / loyalty users. npm: `seed:company-users`, `seed:b2b`, `seed:b2b:memberships`, `seed:users`, `seed:impersonation`, `seed:loyalty:users` (+ teardowns). Hardened against reseed id drift; B2B teardown now sweeps all `users.csv` accounts, not just the membership CSV.
- **`seed:bootstrap`** (`scripts/seed-data/seed-bootstrap.mjs`) — env-agnostic seed bootstrap so seeders self-resolve per `TEST_ENV` instead of assuming vcst-qa.
- **Live reconciliation gate** — `td:reconcile` (`scripts/seed-data/reconcile-test-data.mjs`) probes the platform (catalog root exists, `.env.{ENV}` user roles have accounts, B2B users are org-scoped with no global roles, no password literals in committed CSVs). Companion static gate `td:validate` unchanged. New `td:validate:b2b` (`validate-b2b-data.mjs`) checks the B2B relational graph.
- **Portable promotion seeding** — `seed-promotions.mjs` resolves promotion category/product by business key instead of hardcoded ids; fixture refresh for drifted ids + impersonation fixtures.

#### MCP/UCP testing — PR #74
- **UCP MVP scenarios (VCST-5126)** — live execution report + demo script; MCP/UCP testing checklist added.

### Changed

#### Test-data — password-literal migration (VCST-5406)
- **Seed-CSV password columns now carry `{{VAR}}` tokens** (`B2B_USER_PASSWORD` / `TEST_USER_PASSWORD` / `DEFAULT_TEST_PASSWORD` / per-slot `AGENT_SLOT*`), resolved at seed time from `.env.local` by `scripts/lib/user-provision.mjs` `resolvePassword()`. Real values live only in `.env.local` (gitignored) + the team secret store; safe non-prod defaults ship in `templates/.env.local.template`. `td:reconcile` secret-hygiene fails any bare password literal.
- **B2B relational graph aligned** across `test-data/b2b/`; orphaned virtostart fixtures dropped.

#### Environments
- **`vcptcore-qa1` environment added** (`TEST_ENV=vcptcore1`, `.env.vcptcore_qa1`) — PRs #71, #73. Duplicate env config consolidated onto `.env.vcptcore_qa1`; personas wired to `seed:b2b` fixture accounts.

#### Dependencies
- **Playwright bumped to 1.61.1** + `@playwright/mcp` 0.0.77 (PR #72); `npm audit fix` resolved 4 of 5 transitive advisories.

#### Tooling & suites
- **GraphQL runner tooling repaired** (PR #75) — env loading, negative-test scoring, lint defaults.
- **Strict CSV lint ratchet** for regression suites + search-suite fixes.
- **Runner-native GraphQL / configurable suite fixes** — 050b2, 050b4 (`88e098b`, PR #69), 050b5 (CVAL-GQL-007 isolation with pinned addable B2B fixtures), 050i (configurable cases; VCST-5398 cancelled), 050a, 030; 072 recovered blocked configurable-product cases (CFG-PDP-019, CFG-VAR-017/019); VCST-5391 verification; VCST-5177 configurable sorting cases (PR #66).
- **Repo housekeeping** — vcst-qa archive relocated to `vc/shared/`; sprint 26-12 plan added (PR #68).

#### Auto-fix pipeline follow-ups & earlier suite sync

- **`regression/suites/Backend/graphql/050j-graphql-xmarketing.csv`** — +7 cases (13 → 20): VCST-5022 `promotionCoupons` sort coverage — 3 regression guards (endDate/name honored, `;` multi-field separator, silently-ignored syntaxes) + lifecycle sync. Manifest `testCount` updated.
- **`regression/suites/Backend/customer/026-customer-contacts.csv`** — CUST-055 updated for the new `va-filter-panel` contacts filter UI (VCST-5148, PR #24).
- **`commands/qa-test.md`** — `/qa-test` Plan + Write steps now reuse the `/qa-plan` E2E scenario catalog (`skills/qa-plan/e2e-scenario-catalog.md`): Step 2 maps the ticket to its `E2E-*` scenario(s) and inherits their regression-suite traceability; Step 3 folds those scenarios into the scoped `testing-checklist.md`. Closes the gap where `/qa-test` never consulted the 105-scenario catalog. Stays lightweight — produces the scoped checklist, **not** a full `/qa-plan` test plan / RTM / TestRail CSV (full case authoring + peer-review promotion remains a standalone `/qa-plan` run).
- **`ci/lib/repo-router.ts`** — marketing-xAPI routing fixed (`vc-module-x-marketing` resolution); .NET build hardening in the fix cycle.
- **`.gitignore`** — auto-fix transient state ignored: `.fix-workspace/` (cloned product repos), `ci/config/.module-registry.cache.json`, heavy artifacts under `reports/fixes/FIX-*/` (png/har/jpg; fix-report.md + summary.json stay tracked).

---

## [0.3.0] — 2026-06-02

Phase 1 substrate complete. Plugin is honestly positioned, vcst-clean at Layer 1, multi-env-aware end-to-end, and ships a customer CI template. Closes 12 of 20 strategic workstreams (#1, #5, #6, #7, #8, #9, #10, #11, #19, #20, and positioning + support docs from v0.2-prep). 8 workstreams remain for Phase 2 (live pilot validation) and Phase 3 (GA).

### Changed (Tier A — positioning)

- **Plugin positioning honest-reframed** as "starting-point + authoring framework" (Option B from the 2026-06-02 strategic re-audit). The previous "same suites, your storefront" framing was overselling. vcst-qa's 99 suites test VC platform behavior plus vcst-qa-specific data; we now measure: **48.5% apply universally, 51.5% are reference-pattern that customers clone-and-adapt, 0% are pure vcst-internal at the suite level.** Customer-authored suites are the expected workflow, not the exception.
  - `docs/marketing-onepager.md` — full rewrite. Three-layer value (methodology / agents+framework / reference suites). Explicit "what plugin ships" vs "what you write" table.
  - `docs/onboarding.md` — new "What the plugin ships (and what it doesn't)" section. Day 1 / Week 1 / Week 2+ next-steps timeline centers on customer-authored suites.
  - `docs/pilot-runbook.md` § 5 — success metric updated to require customer to author at least one suite for a customer-specific feature during pilot week.

### Added

#### Multi-env safety (workstreams #7 + #8)
- **`scripts/verify-multi-env-filters.ts`** — offline verifier that replays `applyMultiEnvFilters` from `ci/run-regression.ts` against the manifest for 6 scenarios. Deterministic, exits 0 iff every expectation holds. Verified results:
  - virtostart smoke (no restrictions) → 2/2 kept
  - `MODULES_ENABLED=catalog,customer,orders` → 25/99 skipped via modules gate
  - `STOREFRONT_PROFILE=b2c` → 4 b2b/hybrid suites skipped
  - `ENV_RISK=production` (no hatch) → exactly 45 envRiskGate suites skipped (matches manifest's 45 tagged — perfect)
  - `ENV_RISK=production` + `ALLOW_ADMIN_WRITES_ON_PROD=true` → all 99 kept, `escapeHatchActive: true`
  - `PAYMENT_PROCESSORS_ENABLED=cybersource` → suite 040 (other processors) skipped via processors gate
- **`vc/shared/reports/multi-env-verification/verification-2026-06-02.md`** — VC's archived reference artifact (Layer 2). Customer runs of `npm run verify:multi-env:report` land at root `reports/multi-env-verification/`.
- **npm scripts** — `verify:multi-env` (stdout) and `verify:multi-env:report` (writes to disk).

#### Customer CI template (workstream #20)
- **`.github/workflows/customer-template.yml`** — drop-in workflow customers copy into their repo. Checks out `vc-mcp-testing-module` as a subdir, runs `verify:multi-env` + `env:check` preflights, executes `ci:regression` with `workflow_dispatch` inputs for suite selection, test_env, env_risk, storefront_profile, modules_enabled, payment_processors_enabled, allow_admin_writes_on_prod, max_budget. 22 GitHub secrets referenced (8 required, ~14 optional / feature-gated).
- **`docs/test-authoring.md` § 11** — "Running in CI" section documents the template end-to-end (secrets, multi-env inputs, schedule, cost per run).

#### Multi-env Layer 2 split (workstream #6)
- **`vc/` directory** — Layer 2 (VC-internal deployments) sub-tree:
  - `vc/vcst-qa/` — primary VC QA env. `vc/vcst-qa/tests/` now holds per-ticket evidence previously at root `tests/`.
  - `vc/vcptcore-qa/` — second QA env (placeholder until accumulated evidence).
  - `vc/virtostart/` — staging-like env (placeholder).
  - `vc/shared/` — cross-env materials; `vc/shared/workshop/` holds VC training material.
- **`vc/README.md`** — explains Layer 2 model, archive convention, customer-side sparse-checkout to exclude.

#### Per-suite + per-agent + per-knowledge applicability audits (workstreams #5, #10, #11)
- **`scripts/audit-suite-applicability.ts`** — classifies all 99 suites. Output: 48 universal / 51 reference / 0 vcst-specific.
- **`scripts/audit-agents-knowledge.ts`** — tags 39 files via YAML frontmatter. 21 universal / 18 reference.
- **`scripts/audit-aliases.ts`** — classifies 211 aliases. 7 templates / 204 vcst-data.
- **`config/test-suites.json`** — every suite now has `customerApplicability` field.

#### Failure-mode catalog (workstream #19)
- **`docs/troubleshooting.md`** — 20-entry quick-index table mapping error → anchor, categorized: install / config / runtime / MCP / platform / update / regression.

#### Aliases template backfill (workstream #9)
- **`templates/aliases.json.template`** — added `AGENT_POOL_SLOT_1/2/3` (CSV-backed), `ADMIN_ROLE_TESTER`, `ADMIN_ROLES_COMMON`, `ADMIN_USER`, `VIRTUAL_CATALOG_B2B` (inline aliases with `{{REPLACE_*}}` placeholders). Customer install starts from a complete alias set, not a stub.

#### Releases + versioning (workstream #16)
- **`docs/release-process.md`** — full mechanical release workflow: cadence, roles, trigger criteria, 7-step release process, hotfix flow, pre-release flow, anti-patterns.
- **`CHANGELOG.md`** — this file. v0.1.0-alpha + v0.3.0 entries documented.

### Changed

- **`.claude-plugin/plugin.json`** — `version: "0.2.0"` → `"0.3.0"`.
- **`.claude-plugin/marketplace.json`** — `version: "0.2.0"` → `"0.3.0"`.
- **`knowledge/storefront-selectors.md`** — paths updated from root `tests/` to `vc/vcst-qa/tests/` (Layer 2 split).

### Added (already covered above, kept for v0.2.0 work that landed in v0.3.0)

- **`docs/support-runbook.md`** — internal-to-VC playbook for supporting customers running the plugin. Three-tier support model, triage flow, per-branch playbooks, escalation paths, patch-release workflow, customer-communication templates, anti-patterns. Resolves the "TBD" in `docs/distribution.md` § Support Model.

### Deferred to Phase 2 / v0.4.0

- Workstream #3 (live smoke on non-vcst VC) — needs `ANTHROPIC_API_KEY` + ~$3-5 + ~18 min. Documented command lives in `docs/test-authoring.md` § 11.
- Workstream #12 (pilot rehearsal) — protocol shipped this release (`docs/pilot-rehearsal-protocol.md`); the actual rehearsal RUN needs a human.
- Workstream #13 / #17 (pricing + license) — user decisions.
- Workstream #14 (support staffing) — needs named owner.
- Workstream #15 (marketing assets — demo video, getting-started landing) — post-pilot.
- Workstream #18 (telemetry / opt-in usage signals) — post-pilot.
- Drop `TEST_ENV='vcst'` default in `config.js` — coordinated breaking change across npm scripts + GitHub Actions.
- Generalize payment matrix (suite 039 split per processor).
- Move `test-data/aliases.json` into Layer 2 (requires resolver path config).

### Verified

- `npm run env:check` — green on `TEST_ENV=vcst` and `TEST_ENV=virtostart`
- `npm run verify:multi-env` — all 6 scenarios pass
- `npm run suites:lint` — 99 suites, 35 selections, schema valid
- `npx tsx scripts/validate-td-refs.ts` — all suites resolve
- `npm run plugin:check` — manifest OK, env present
- `node skills/run-vc-mcp-testing-module/driver.mjs` — 7/7 checks pass
- `scripts/detect-vcst-isms.ts --suites` — 0 findings
- `scripts/detect-vcst-isms.ts --agents` — 0 findings

### How to tag this release (post-merge)

```bash
git checkout main
git pull
git tag -a v0.3.0 -m "Release v0.3.0 — Phase 1 substrate complete"
git push origin v0.3.0
```

Then announce per `docs/release-process.md` § Step 6.

---

## [0.1.0-alpha] — 2026-06-02

First customer-installable release. Merged via PR #21 into `main`, tagged `v0.1.0-alpha`. Customers should pin to this tag.

### Added

- **`manifest.json`** — plugin metadata at repo root: name (`vc-qa`), version, scope (storefront + Admin SPA), required & optional MCP servers, full envSchema (3-bucketed: plugin-supplied / customer-required / customer-secret), default quality gates.
- **`bootstrap/install.ts`** — interactive 5-step customer onboarding wizard. Scaffolds `.env.{env}`, appends per-env-suffixed secrets to `.env.local`, generates `aliases.{env}.json` stub, validates via `env:check`. Re-runnable for additional env profiles.
- **`templates/.env.local.template`** — customer-secrets template demonstrating per-env suffix promotion (`USER_PASSWORD_QA`, `USER_PASSWORD_STAGING`, etc.) so one gitignored file holds all env creds.
- **`templates/aliases.json.template`** — starter aliases.json with `{{REPLACE_*}}` placeholders, privacy-by-default header, and the core 9 aliases every customer needs.
- **`docs/onboarding.md`** — customer-facing quickstart: prerequisites, install, verify, per-env workflow, MCP setup, cost awareness, troubleshooting.
- **`docs/distribution.md`** — distribution model decision: hybrid (Claude Code plugin for `.claude/`, npm for scripts/ci). Versioning + update cadence + support model.
- **`docs/pilot-runbook.md`** — internal VC playbook for running Phase 4 customer pilots: candidate qualification, kickoff agenda, solo-run gate, wrap, feedback capture template, triage workflow.
- **`docs/versioning.md`** — **Tier A:** Tier A/B/C/D stability promises + semver rules + breaking-change definition + customer upgrade path + Tier A artifact lock list.
- **`.claude/architecture/TIER.md`** — file-by-file tier classification (A/B/C/D). Scope: storefront + Admin SPA. Multi-env first-class.
- **`commands/qa-onboarding.md`** — customer's post-install entry-point slash command. 7-step guided flow + `tour` / `smoke` / `troubleshoot` sub-modes.
- **`scripts/detect-vcst-isms.ts`** — read-only scanner that finds vcst-qa hardcoded values (catalog GUIDs, org names, internal emails, vcst URLs). Allow-listed by path. Baseline scan: suite CSVs + agent prompts both 0 findings; remaining hits are knowledge-file conventions.
- **`scripts/tag-suites-multi-env.ts`** — idempotent tagger that derives `requiresModules[]` for Backend suites from their file path. Tagged 33 Backend suites in this release.
- **`scripts/lib/test-data-resolver.ts`** — per-env aliases override support. Loads `aliases.{TEST_ENV}.json` on top of base `aliases.json` when present.
- **`ci/run-regression.ts`** — multi-env filter pass on `resolveSuites()`. Skips suites whose `requiresModules[]` not in `MODULES_ENABLED`, whose `storefrontProfile[]` excludes the active `STOREFRONT_PROFILE`, or whose `envRiskGate` is below the active `ENV_RISK`.
- **`config.js`** — new env vars: `ENV_RISK={dev|test|staging|production}`, `STOREFRONT_PROFILE={b2b|b2c|hybrid}`, `MODULES_ENABLED=<csv>`, `JIRA_PROJECT_KEY=<key>`. `TEST_ENV` now validated against `[a-z0-9_]+` with helpful error on kebab-case.
- **`config/test-suites.schema.json`** — new optional fields: `storefrontProfile[]`, `requiresModules[]`, `envRiskGate`. All optional; existing suites validate unchanged.
- **`config/test-suites.json`** — 33 Backend suites tagged with `requiresModules[]` (one entry per VC module: catalog, customer, orders, marketing, pricing, inventory, notifications, cms, store, search, shipping, returns, loyalty, seo, assets, channels, contracts, import-export, image-tools, whitelabeling, push-messages).
- **`.env.defaults`** — 30-line header documenting the 3-bucket env model + multi-env workflow + ENV_RISK safety gate.
- **`.gitignore`** — `/*.yml` + `/*.yaml` at repo root suppresses Playwright accessibility snapshots that browser MCPs dump to CWD.
- **`package.json`** — `plugin:install`, `plugin:check` scripts.

### Changed

- **`commands/qa-env-check.md`** — rewritten for dual-surface validation. Active config panel front-loaded (TEST_ENV, ENV_RISK, STOREFRONT_PROFILE, MODULES_ENABLED, JIRA_PROJECT_KEY). Storefront and Admin SPA validated independently. Platform health endpoint corrected to `/health` (not `/api/platform/healthcheck`).
- **`commands/qa-bug.md`** — `Project: VCST` instruction now reads from `env.JIRA_PROJECT_KEY` (defaults to VCST for backwards compat).
- **`commands/qa-status.md`** — JQL hardcoded `project = VCST` now uses `${JIRA_PROJECT_KEY}` substitution.
- **`commands/qa-test-plan.md`** — same: 5 JQL queries parameterized.
- **`skills/qa-defect/defect-lifecycle-workflow.md`** — same: 3 JQL queries parameterized.
- **`knowledge/sitemap.md`** — B2B virtual catalog root GUID refs refactored to `@td(VIRTUAL_CATALOG_B2B.id)` with educational qualification ("vcst-qa value is X, customer differs").

### Deprecated

- `VIRTO_START_FRONT` / `VIRTO_START_BACK` exports in `config.js` marked with `TODO(qa-agentic-standardization)` — these are vcst-internal env field names. Consumers should switch to `TEST_ENV=virtostart` + the standard `FRONT_URL` / `BACK_URL`. Removal scheduled for v0.2 once the 13 consumer files migrate.

### Not Yet Done (deliberately deferred)

- Drop the `TEST_ENV='vcst'` default in `config.js` — breaking change pending coordinated update across npm scripts + GitHub Actions workflows.
- Tag remaining Frontend suites with `storefrontProfile[]` — needs content review of ~10 obvious-B2B suites.
- Tag write-suites with `envRiskGate: "staging"` — needs read/write classification per suite.
- Generalize the payment matrix (suite 039 split per processor).
- Move admin role names to `aliases.json`.
- Refactor ~1300 vcst-ism refs in `knowledge/` (live-discovery, test-runner-tags, critical-ui-scope, shared-instructions, graphql-test-cases-runner) — case-by-case judgment between template-via-@td vs annotate-as-example.
- `docs/migrations/` directory for breaking-change migration guides (created when first such change ships).
- `CHANGELOG.md` entry-by-entry SHA links — added when first tagged release ships.

### Verified

- `npm run env:check` — green on `TEST_ENV=vcst`
- `TEST_ENV=customer-staging-eu npm run env:check` — exits with helpful underscore hint (kebab-case validation works)
- `ENV_RISK=production npm run env:check` — prints production warning at startup
- `npm run plugin:check` — manifest OK, .env.vcst present, .env.local present, env:check delegated successfully
- `npx tsx scripts/validate-td-refs.ts` — 79/79 suites resolve `@td()` references
- `npx tsx scripts/tag-suites-multi-env.ts` — idempotent (re-run = no-op after first run)
- `npx tsx scripts/detect-vcst-isms.ts --suites` — 0 findings (suite CSVs clean)
- `npx tsx scripts/detect-vcst-isms.ts --agents` — 0 findings (agent prompts clean)
- `npm run suites:lint` — 99 suites, 35 selections, schema valid

---

## How Versions Will Be Assigned (going forward)

When the first tagged release cuts:

- **v0.1.0-alpha** — current branch tip. First customer-installable build. NOT for production use.
- **v0.1.x** — bugfix patches against the alpha (no new features).
- **v0.2.0** — after Pilot 1 completes. Folds in pilot feedback's `must-fix-before-next-pilot` items.
- **v0.5.0** — after 3 pilots complete. Triage stabilizes; documentation refines.
- **v1.0.0** — Tier A formally frozen per `docs/versioning.md`. Public GA.

Each release cuts from `feature/qa-agentic-standardization` (or its successor branch). Tags follow the form `v0.1.0-alpha`, `v0.1.0`, `v0.2.0-beta`, etc.

---

## References

- Strategic plan: [`~/.claude/plans/functional-singing-cosmos.md`](file:///~/.claude/plans/functional-singing-cosmos.md)
- Tier classification: [`.claude/architecture/TIER.md`](.claude/architecture/TIER.md)
- Versioning contract: [`docs/versioning.md`](docs/versioning.md)
- Customer onboarding: [`docs/onboarding.md`](docs/onboarding.md)
- Pilot runbook: [`docs/pilot-runbook.md`](docs/pilot-runbook.md)
- Distribution model: [`docs/distribution.md`](docs/distribution.md)
