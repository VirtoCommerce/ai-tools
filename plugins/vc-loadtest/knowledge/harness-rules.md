# Harness rules — what a sprint branch may change (D-063, D-071)

**This file is normative.** The README, the commands and the code point here and do not restate it. The code that
applies it is `scripts/lib/branch-rules.mjs` (`classifyBranchDiff`, `sprintCodeRefusals`, `checkOracle`,
`notV2Reason`); a rule that is in the code but not here, or here but not in the code, is a defect.

D-063 replaced D-051: **the script and the configuration it needs change in one PR per sprint**, and every change is
classified by meaning, so what breaks comparability is shown first and the checks run where they cannot be skipped
(before every push in `fix`, and again in the bridge tool before every dispatch). D-071 maps that onto **harness v2**
(D-066 … D-070): the TypeScript script in layers — `journeys/` (the user's path) → `pages/` (the requests of one user
action, inside `step()`) → `operations/` (one GraphQL operation: `variables()`, `parse()`, `checks()`) → `core/`. Every
load lever is in `model.json` → `methodology`, and `modelVersion` hashes it (`lib/model.js` `modelVersionInput`).

**Only harness v2.** A base without `main.ts`, `operations/GraphQLOperation.ts` or `model.json` `methodology` is not
v2: `fix` stops with «harness is not v2», and the bridge tool refuses a branch whose base `model.json` has no
`methodology`. The old script (`main.js`, `requests/`, `scenarios/`, `workflows/`, `k6.config.js`, `lib/utils.js`,
`lib/steps.js`) is not updated by 0.5.0.

## Zones

Paths are under `K6_Platform/load-tests/` unless they start with `.github/` or name a file pattern.

| Zone | Paths or keys | On a sprint branch | Class | What follows |
|---|---|---|---|---|
| **Script** | `graphql/`, `operations/` (except `GraphQLOperation.ts`), `domain/` | free, by the HAR; the code rules below | `script` | listed in the report |
| **Pages** | `pages/` (`Page.ts` included) | to follow the storefront: which requests one user action sends, in which step; the code rules below | `critical: comparability` | shown first in the report and the PR |
| **Journeys** | `journeys/` | only when the storefront changed the user's path, with the walks' HAR as evidence; the code rules below | `critical: comparability` | shown first |
| **Step map** | `model.json` → `groups.<G>.requestMap` | only to follow the storefront: a renamed, new or removed operation, an operation moved between steps | `critical: comparability` | `modelVersion` changes: a new history line |
| **Group steps** | `model.json` → `groups.<G>.steps` | only when the storefront removed or added an action the group performs, with the HAR as evidence | `critical: comparability` | new history line |
| **Pauses** | `model.json` → `methodology.think.<name>` | only ADDING a pause for a new user action (`[min, max]` whole seconds); an existing one is never changed or removed | `critical: load` | `modelVersion` changes: a new history line |
| **Other methodology** | `model.json` → `methodology` (`chance`, `search`, `order`, anything but a new `think` entry) | **no** — the owner's decision | refused | |
| **Thresholds per operation** | `model.json` → `thresholds.<profile>.operations` | only a rename (the same number under the new name, the old name gone, written in `_carriedOver`) and the removal of an operation the storefront dropped. **A number is never written**: a new operation has no threshold and is judged by the overall one | `critical: thresholds` | owner decides whether the carried numbers stay until they are re-derived |
| **Carried-over marker** | `model.json` → `thresholds.<profile>._carriedOver: { "<new>": "<old>" }` | one entry per rename of this branch | part of the rename | the hash and k6 do not read `_` keys |
| **Rest of the model** | `model.json` → `share`, `accounts`, `profiles`, `environment`, `data`, `verdict`, `sprint`, `thresholds.*.overall`, every other `thresholds` key (`_base`, `_headroom`, `_note`, `_status`, any new `_` key) | **no** — a person's PR | refused | |
| **Core** | `core/`, `lib/`, `main.ts`, `operations/GraphQLOperation.ts` | **no** — a person's PR (the ES output, the metrics and the tags are frozen, D-068) | refused | |
| **Tooling** | `package.json`, `package-lock.json`, `tsconfig*.json` | **no** — a person's PR | refused | |
| **The old script** | `main.js`, `requests/`, `scenarios/`, `workflows/`, `k6.config.js`, `lib/utils.js`, `lib/steps.js` | **never** — v2 has none of them | refused | |
| **Infrastructure** | `.github/`, `pipeline/`, `Dockerfile*`, `docker-compose*` | **never**: the branch reaches CI with the secrets before any review | refused | |
| **Sprint report** | `reports/<NN-NN>/` of this sprint | yes; no code files (`.js`, `.mjs`, `.cjs`, `.ts`) | — | another sprint's folder is refused |
| **Anything else** | | no | refused | |

How each check is made:

- `model.json` is parsed as JSON and compared without regard to key order. Any difference outside the free keys is
  refused with its key path; `methodology.think` may only gain entries. `model.json` is changed in place, never added
  or removed.
- In `thresholds.<profile>.operations` a changed number, a new name with a new number, a rename without its
  `_carriedOver` entry and a `_carriedOver` entry that names no rename of this branch are each refused.
- **The code rules of the sprint zone** (`operations/`, `domain/`, `pages/`, `journeys/`), on the lines a branch adds:
  imports are relative and only into `operations/`, `domain/`, `pages/`, `journeys/` and `core/` — no `k6` or `k6/*`
  module, no URL, no package, no `require`, no dynamic `import()`; no new `http.`, `sleep(`, `__ENV`, `__VU`,
  `__ITER` (the core sends, measures, sleeps and tags); none of the ways round those words — `eval`, `Function`, the
  global object (`globalThis`, `global`, `self`, `window`), `Reflect`, `Proxy`, a `constructor` reached as a value
  (`.constructor` or a destructuring key; a declaration `constructor(` is free), the prototype and property-descriptor
  helpers and `Object.assign`, a `\u` escape outside a string, a computed member access `x[…]` whose key is not a
  number, a computed key `{ [k]: … }`, a regular-expression literal (it can hide the code after it from this reading),
  an import of a file that is not code (`.ts`, `.js`) — and no `storefrontUrl` (only the core addresses the storefront); `open()` only of `'../graphql/<Name>.graphql'`;
  `think.pause()` takes the name of a `methodology.think` entry of the branch's model as a string literal;
  `rng.chance()` takes a `methodology.chance` value; in `journeys/` no number but `0` and `1` (every count, chance and
  limit comes from `methodology`).
- **No way out for a secret.** In the lines a branch adds, in every zone, a URL or host other than the host of
  `model.json` `environment.storefrontUrl` is refused. The code rules above close the rest: only the core reads the
  job's environment, where `LOADTEST_ACCOUNT_PASSWORD` is, and only the core sends.
- **The oracle.** Every entry of every `checks()` of the base's `operations/*.ts` (`<Operation>: '<name>': <predicate>` — keyed by the operation the class sends, so a class rename alone keeps its checks)
  must still be on the branch, unchanged (a multiset over all files, so a class may move between files). New checks
  are welcome. The core's own checks (`200`, `noGraphQlErrors`) are in `core/`, which a branch never changes.
- **Versions.** `modelVersion` and `profileVersion` (each profile) are computed before and after with the harness's
  own `lib/model.js` (`sha256(canonical(modelVersionInput(model)))[0:8]`: the groups, the methodology and the data).
  A changed `modelVersion` is `critical: comparability`, and the report and the PR say «new history line: no
  comparison with the previous baseline until a new baseline is pinned». The bridge tool checks the same rules but
  runs no code of the repository, so it does not compute versions.
- **The step map in the dry-run** (D-070, D-076). `requestMap` is the declaration; the dry-run records the step each
  request is actually sent in. An operation sent in a step that does not declare it, a request outside every
  `step()`, and a step entered that sent none of its declared operations fail the dry-run; a step never reached and a
  declared operation never sent are listed as not covered.
- **Variants** (harness Rule 5, D-078, D-079). One `operationName` the storefront sends in several forms is one
  series per kind of server work, each a variant `<operationName>_<Suffix>`. A variant of a shared document declares
  its input form in its class — `readonly form: InputForm = { filled: [...], empty: [...] }`, a plain literal of
  variable paths (`command.payment.paymentGatewayCode`, `productIds[]`, `filter:productfamilyid` for a term of a
  search-filter expression); a document variant declares none, its graphql file is its form. The forms of one
  operation exclude each other — checked from the declarations alone (`formOverlaps`: an overlap, or a variant with no
  form beside a sibling on its document, is an F2 before any HAR). A value never makes a variant, nor does what the user picks on any list (a sort, a
  page, a phrase). Mechanics (`scripts/script-check/forms.mjs`):
  - the comparison pairs each walk call with the script's calls of ITS variant (by form, never by order), compares a
    variant's document with its own graphql file, and sets aside values the page inlines where the script sends a
    variable (a document fix never hard-codes them; a document that differs AND inlines is wiring);
  - a variant the script sends and the walk did not, while the walk sent other forms of its operation, is a note
    (`variant-not-sent`: the walk may not have reached it), never a removed call;
  - `F1` — a call no form takes — carries `proposal`: the form that sets it apart from every declared variant (a
    path a rival needs filled and the call leaves empty, or one a rival needs empty and the call fills) or `kind:
    document` (only when the call's root fields are no variant's: a field the page added to a variant's document keeps
    the call on that variant, and the diff reports it against that variant's file); the agent names the suffix and wires it (`commands/loadtest-script.md` §A new variant). `F2` — a call
    two forms take — is reported, never fixed by changing a form;
  - **suffix**: a mutation's is a verb and what the call sets (`Init`, `Update<What>`, `Update<A>And<B>`; three or more
    — the user's step); a query's is a noun for what it returns (`Info`, `Tree`, `Children`, `Keyword`, `Category`,
    `Variation`); in the storefront's terms, PascalCase, one or two words, unique within its operation; never a
    technical detail (`MaxLevel1`, `WithFacets`), a number (`_2`) or a page name when the page is not the difference;
  - on a sprint branch a variant added or removed, or a changed `form` literal, is `critical: comparability` (zone
    `variants`, `branch-rules.mjs` `variantChanges`): it decides which series a request lands in — the owner approves
    it in the PR. Renaming or merging existing variants is never the agent's: a name is permanent (Rule 5);
  - the dry-run fails a variant whose `variables()` does not send its own form, or also matches a sibling's.

## Rules learned in sprint 26-25

- **Pauses.** A pause goes only between user actions. The requests of one page go out in one burst: in the HAR they
  are 0–1 s apart. The gaps between steps in the agent's walks show the agent's speed, not people's, and are no data
  about pauses. A new pause is an estimate, added to `methodology.think` and named in `think.pause('<name>')`; the PR
  says which user action it stands for. A pause constant in code is refused.
- **The state of an iteration.** Every iteration has its own `Session` (D-066): the `authorization` header, the user,
  the cart and the navigation never leak into the next one. Nothing is reset by hand.
- **`checks()`** are never removed or loosened (the oracle above).
- **Storefront errors.** The script is never adapted to a storefront error. A `GetPage` with `id: "?"` is a finding,
  not a follow.

## Debug mode

The harness's run workflow takes the input `debugMode` (boolean, default `false`); debug = `inputs.debugMode` or the
profile's `debug: true`. A debug run's Elasticsearch index starts with `debug__` (set by
`pipeline/get-installed-version.ps1`), no statistics index is made for it, and `run.json` says `debug: true`.

- **Every unofficial run is a debug run**: a smoke, a diagnostic run, a run of a branch whose smoke has not passed, a
  run started with `--debug`. Only the official run is not.
- The official run: from the sprint branch, at the sha its smoke passed, a profile without `debug: true`, threshold
  factor 1. `labelRun`: `official = !debug && profile !== "smoke" && factor === 1`.
- The bridge tool allows a run without debug only from a sprint branch and only for a profile without `debug: true`.
  A workflow that does not declare `debugMode` on that sha (the harness change not merged yet): a smoke goes as before
  (its profile is `debug: true`), a debug run of a full profile is refused with that reason.
- A debug run whose `esIndex` does not start with `debug__` is an error (`checkRunJson`).
- `dry-run` runs in Node and writes nothing to Elasticsearch.
