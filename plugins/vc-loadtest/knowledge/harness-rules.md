# Harness rules — what a sprint branch may change (D-063, D-071)

**This file is normative.** The README, the commands and the code point here and do not restate it. The code that
applies it is `scripts/lib/branch-rules.mjs` (`classifyBranchDiff`, `sprintCodeRefusals`, `checkOracle`,
`notV2Reason`) with `scripts/lib/sprint-grammar.mjs` (the allowlist of the sprint zone's code); a rule that is in the code but not here, or here but not in the code, is a defect.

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
| **Rest of the model** | `model.json` → `share`, `accounts` (the shared pool at the top level, D-084, and `groups.<G>.accounts` in an older harness), `profiles`, `environment`, `data`, `verdict`, `sprint`, `thresholds.*.overall`, every other `thresholds` key (`_base`, `_headroom`, `_note`, `_status`, any new `_` key) | **no** — a person's PR | refused | |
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
- **The sprint zone's code is read against an allowlist** (`operations/`, `domain/`, `pages/`, `journeys/`;
  `scripts/lib/sprint-grammar.mjs`). Every changed `.ts`/`.js` file of the zone is parsed with the TypeScript compiler
  and its WHOLE syntax tree is walked; whatever is not listed here is refused, naming the file, the line and the node
  kind — such code is a person's PR. A file that does not parse, and a plugin whose `typescript` cannot be loaded, are
  refused (fail closed). Types (interfaces, type aliases, annotations, `as`, `!`) are not walked: they do not run.
  Type arguments in a call or `new` (`f<T>(x)`) are refused: k6 reads `f < T > (x)` as two comparisons and runs `T`.
  A `.mts`/`.cts` file is refused: k6 reads it as JavaScript, TypeScript as TypeScript. `<!--` and `-->` outside a
  string or a comment are refused (an HTML-like comment when a file runs as a script).
  - **Statements**: `import` / `export … from` of a relative code file (`.ts`, `.js`) inside `operations/`, `domain/`,
    `pages/`, `journeys/` or `core/` (no `k6` module, URL, package, attributes; the path of letters, digits, `_ . / -` only) — from `core/`, types and the one value
    `Journey` only (no other core class, default or `* as` import, or re-export: a branch that could build its own
    `LoadConfig` / `AuthClient` would send the real session anywhere); `export { … }` of declared names (not a string name: `export { "a" as b }`);
    `interface` / `type`; `class`; `function`; `const` / `let`; an expression; a block; `if` / `else`; `for (…;…;…)`;
    `for … of` (no `await`); `while`; `switch`; `return`; `break` / `continue` without a label; `throw new Error(…)`.
    Refused, among the rest: `var`, `using` / `await using`, `for … in`, `try`, labels, `with`, `debugger`, `enum`, `namespace`,
    `export default`, `declare`, decorators.
  - **Classes**: `extends` a declared or imported class name (not a `const` holding one); fields, a constructor, methods (with `export`, `abstract`,
    `readonly`, `public` / `protected` / `private`, `override`); no getter, setter, `static`, `#private`, computed
    name or optional method; no member or parameter property named after the core's configuration (below); no
    `return <value>` in a constructor (it would replace the instance). An operation (`extends GraphQLOperation`,
    under its own name, an `import … as` name, or a class of the file that extends it) calls `super()` with string literals and
    `open('../graphql/<f>.graphql')` only, and its `readonly form` is a literal `{ filled?: ['…'], empty?: ['…'] }`
    (Rule 5: the plugin reads it from the text).
  - **Functions**: arrow functions and function / method declarations — not `async`, not generators; no `function`
    expression.
  - **Expressions**: string, number, `true` / `false` / `null`, template literals (each `${…}` is walked like any
    other code; no tagged template), `this`, `super(…)` / `super.x`, object and array literals with spread (keys are
    plain names or strings — no computed key, no method, no accessor), `x.name` and `x?.name`, `x[<integer>]`, a truth
    test `!obj[key]` of two declared names, calls and `new` of a declared or imported class (or of a member of an
    `import * as`) and `new Error(…)`, `? :`, the arithmetic, comparison, `&&` `||` `??` `in` `instanceof` operators,
    `!` `-` `+` `typeof` `void`, `++` / `--` and assignments (`=`, `+=`, `??=`, …). No regular-expression literal,
    `delete`, `await` / `yield`, `import()` / `import.meta`, comma operator or bitwise operator.
  - **Names**: every name must be declared in the file — an import (not `import type`), a class, a function, a
    `const` / `let`, a parameter — in a scope that holds the use; spelled without `\u` escapes. A function without a
    body (an overload signature) declares nothing: k6's esbuild removes it, so its name would stay the global. The globals the zone may
    name: `undefined`, `NaN`, `Infinity`; `String(…)`, `Number(…)`, `Boolean(…)`; `Array.isArray`, `Object.keys`,
    `Object.values` (of a `const` object literal the file built, without `...spread` — never of a core object, whose
    values hold the account pools), `Math.min|max|floor|ceil|round|abs`; `throw new Error(…)`; `open('../graphql/<Name>.graphql')`
    (one string literal). Every other global — `__ENV`, `__VU`, `__ITER`, `globalThis`, `eval`, `Function`, `Reflect`,
    `Proxy`, `require`, `console`, `JSON`, `setTimeout`, `http`, `sleep`, … — is simply not declared, so it is
    refused; a binding may not take an allowed global's name, and `undefined` / `NaN` / `Infinity` are never assigned.
  - **Property names never used** (a member, an object key, a destructuring key, a class member, a constructor's
    parameter property such as `constructor(public x)`): `constructor`,
    `prototype`, `__proto__`, `__defineGetter__` and the like, `caller`, `callee`, `arguments`, `call`, `apply`, `bind`
    (the way to the Function constructor, to prototypes and to a call with another `this`), `storefrontUrl` and `post`
    (the address and the sender only the core uses), and the session's secrets: `account`, `accounts`, `password`,
    `headers`, `authorization`, `token`, `accessToken`, `authorize`, `pool`, `pools`.
  - **Assignments**: to a `let` or a parameter, or to a member chain off a declared name (not an import, a class or a
    function) or off `this`; never into a global (`Math.ceil = …`, `Object.keys = …`: a sprint module runs before the
    Harness, and the core computes VUs, thresholds and GraphQL errors with them); never into the core's configuration (`config`, `env`, `model`, `methodology`, `profile`,
    `thresholds`, `groups`, `versions`, `phases`, `keywords`, `data` anywhere on the chain), never a destructuring or
    a computed target.
  - **Load levers**: `think.pause()` takes the name of a `methodology.think` entry of the branch's model as a string
    literal; `rng.chance()` takes a `methodology.chance` value; in `journeys/` no number but `0` and `1` (every count,
    chance and limit comes from `methodology`); in every zone, no number but `0` and `1` in a loop's header (a `for`'s
    initializer, condition and step, a `while` condition, a `for … of` list) — a loop's bound comes from `methodology`
    or the data. Not closed (an owner's decision): a `for … of` over a long literal list, nested loops and recursion in
    `pages/`.
  - **When the harness changes**, its own sprint zone must still pass: `node scripts/script-check.mjs grammar
    [--load-tests <dir>]` reads every code file of the zone on disk against the allowlist. A shape the harness needs
    and the list lacks is added to `sprint-grammar.mjs` as that precise shape, never as a node kind wholesale.
- **No way out for a secret.** In the lines a branch adds, in every zone, a URL or host other than the host of
  `model.json` `environment.storefrontUrl` is refused. That check is a hint, not a wall: it reads written
  addresses only, so an address built from parts (`'https:/' + '/host'`) passes it. The allowlist above closes the rest: only the core reads the
  job's environment, where `LOADTEST_ACCOUNT_PASSWORD` is, and only the core sends. The allowlist has no types, so it
  cannot tell an object of the core passed whole (the context, a session, a page holding one) from data; the core keeps
  that safe on its side — a session's secrets (the account, the token, the headers) are not enumerable, so no spread or
  serialisation of anything holding a session carries them, and `LoadConfig` is frozen deep (the harness's
  `ARCHITECTURE.md` Rule 2).
- **The run executes the checked commit.** The bridge tool checks a branch at one sha and dispatches the workflow by
  the branch's name; the workflow must declare the input `sha`, which the tool sends, and whose first step — before the
  checkout and every secret — stops a run whose dispatched ref is at another commit. A workflow at the sha without that
  input is refused, never dispatched without it (fail closed). After the dispatch the tool finds the run by its
  run-name and refuses one at another `head_sha`; `run.mjs` discards such a run too.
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
  - **replaced variants are deleted** (D-081): when the storefront merged several calls into one and the new variant
    does their work, a sibling no walk sent although every walk performed its steps (`forms.replaceable`) loses its page call, `requestMap` entries, class, index
    entry, own graphql file and thresholds — git history keeps it; its `checks()` entries move to the new variant
    (`checkOracle` accepts an entry of a deleted variant only on the new variant — same operation, a class and name the
    base did not have — and only for a variant in this sprint's `forms.replaceable` (`reports/<NN-NN>/decisions.json`; `fix`
    and the dispatch tool read it) that no class of the branch still sends: never on a sibling that already existed, never one dropped from a class that stays,
    never for a variant the walks still send);
  - **suffix**: a mutation's is a verb and what the call sets (`Init`, `Update<What>`, `Update<A>And<B>`; three or more
    — the user's step); a query's is a noun for what it returns (`Info`, `Tree`, `Children`, `Keyword`, `Category`,
    `Variation`); in the storefront's terms, PascalCase, one or two words, unique within its operation; never a
    technical detail (`MaxLevel1`, `WithFacets`), a number (`_2`) or a page name when the page is not the difference;
  - on a sprint branch a variant added or removed, or a changed `form` literal, is `critical: comparability` (zone
    `variants`, `branch-rules.mjs` `variantChanges`): it decides which series a request lands in — the owner approves
    it in the PR. Renaming variants, or merging ones the storefront still sends separately, is never the agent's: a name
    is permanent (Rule 5) — the storefront's own merge is D-081, above;
  - the dry-run fails a variant whose `variables()` does not send its own form, or also matches a sibling's.

## Values from answers (D-103)

**A value the storefront takes from an earlier answer is taken from that answer in the script too — never written as
a constant.** Sprint 26-27's official run lost 21 % of its orders (`CreateOrderFromCart` · `PRODUCT_PACK_SIZE_LIMIT`
«Order in packs of 2»): the script added every product with `quantity: 1`, while the page adds a product sold in packs
with its pack size, which `GetProduct` returns. Applies when the script is written and at every update:

- In `variables()` a constant is allowed only for what the storefront itself sends as a constant: a page size the page
  fixes (`first: 6`), a sort the page fixes, a flag of the document (`skipQuery: false`, `withFacets`). Everything that
  depends on the data — a quantity, a price, a shipment method or option, a payment method, an id, a code, an address,
  a currency — comes from an earlier answer the journey already has (`parse()` of that operation, carried by the
  page or the session), exactly as the page does.
- **Where the value comes from is the page's rule, not a guess**: the field of the earlier answer (`GetProduct`
  `product.packSize` / `minQuantity`, `GetFullCart` `availableShippingMethods`, `availablePaymentMethods`) and the
  storefront's own rule for it (the quantity control's start value and step). Check it with VirtoOZ or the storefront's
  source before wiring; the walk's value alone is evidence, not the rule.
- The triage holds every constant of every `variables()` against what the page sent (detector **H1**,
  `scripts/script-check/coverage.mjs`): where the page sent another value, the entry names the earlier answer's field
  it equals (`source`), says the storefront changed the constant (`changed`), or that the value varies with no answer
  holding it (`varies`). H1 is a `follow` of kind `wiring`: wired (`parse()` returns the field, the page passes it to
  the call), or decided with its reason — like every follow, before the smoke. A value is never stored: the entry names
  paths and fields only.
- Wiring a value from an answer changes what a request sends (`critical: comparability` when it is in `pages/`) —
  the request, not the user's path: no step, journey or pause changes for it.

## The coverage walk (D-104)

**Every update walks one more time, for the data, not for a group.** A group's walk reaches only the products its path
happens to pick; a run of thousands of iterations picks every kind the catalogue has. The coverage walk opens each
kind of product the storefront offers — simple, with variations, configurable, sold in packs, with a minimum
quantity — adds each to the cart through the page's own controls, opens the cart and checks out, so the HAR holds every
form of every request those kinds send (`walk-plan` → `coverage`; `commands/loadtest-script.md` §1a).

- **Its HAR is a separate group of the check**, `Coverage.walk1.har` with `Coverage.walk1.steps.json` (the steps:
  `scripts/script-check/coverage.mjs` `COVERAGE_STEPS`; a kind the catalogue does not have is marked `--missing`). It is
  one walk, after the groups' walks; `begin` lists it among the walks still missing.
- **It feeds the data only**: the forms of each operation (a variant only that data sends — F1, `wire: true`; which
  declared variants are still sent, so `unseen` and `replaceable` know a data-dependent variant is alive) and H1.
- **It never touches the groups' flows**: it is not compared step by step with any group (no `requestMap`, no added
  or removed call, no S8), the dry-run does not answer from it, and nothing it shows changes a group's `steps`,
  `requestMap`, a journey or a pause. What it finds is wired **inside the page and step that already send the
  operation**, in the branch for the data that needs it (the configurable branch of `CartPage.add`, the quantity of a
  product sold in packs) — never as a new step, a new path or a new call order.
- It places an order on the stand, like the order-creating group's walks: `/loadtest-data` deletes it with the rest
  after the operator's yes.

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
