# Regression — suite inventory, ID/naming rules, XREF-001

> **Moved verbatim from `.claude/rules/regression.md` on 2026-09-08** (PR 2 of the agentic-system audit) so it loads only when a task reads it. `rules/` is the always-loaded tier; this file is on-demand. Section anchors are unchanged.

### Suite inventory

**Derived, not documented here.** `config/test-suites.json` is the source of truth for every suite’s id,
name, file, domain, layer, priority, `testCount`, agent and tags (126 suites, 37 selections — the manifest's `selections` block also carries a `_doc` key that is documentation, not a group). To see the
current split: `npm run suites:lint` prints the totals, or read the manifest directly. A table copied into
this file goes stale the first time a suite is added — which is how the retired `080` release suite below
came to be documented for weeks after its CSV was deleted.

- **Release suite**: none. The master release suite `080` (`_release/080-full-regression-release.csv`) was **retired on 2026-07-31** — its CSV was deleted in commit `9dd9f3e3` and the manifest entry plus the `release` selection were removed once it was found that `release` had been resolving to a missing file (running zero cases while reporting a valid selection). For a major release, use `full` (all 119 — the 126 manifest suites minus its 7 excludes) or a plan-driven `sprint` selection. `npm run suites:lint` now hard-fails on any declared-but-absent suite CSV, so this cannot recur silently.
- **P0 suites**: 042 (Smoke), the four 078 siblings (Backend/API Smoke), 039 (CyberSource Payment), 044 (Security), 049 (Platform API)
- **The split has empirical support beyond wall-clock, measured after the fact.** `history.json`
  (108 suite rows, 19 runs, 3991 cases) shows BLOCKED rising with suite size: 13.5% at ≤15 cases,
  17.9% at 16–40, 17.7% at 41–80, **28.6% at 81+**. `078` at 115 cases sat in the worst bucket;
  four ~29-case siblings sit in the 17.9% one, so the split should recover ≈11 percentage points of
  artefactual BLOCKED on the corpus's most-run selections. That is a stronger reason to have done it
  than the 83 → 40 min it was justified by.
  **A row-range split was also actually tried** — `REG-2026-08-03-1900` carries `078-p1/p2/p3` — and
  it failed by TRUNCATION, not by dependency cascade: p1 accounted for 38 of 38 cases, p2 for 25 of
  39, p3 for **8 of 38**, with only one BLOCKED between them. Cases that simply never reported are
  the signature of a limit running out in order, which is the defect A1's derived caps exist to
  remove. It is weak evidence against sharding as such; the case against that remains the 46
  declared dependency edges and the unsatisfiable `[PRE:*]` gate.
- **`078` is four sibling suites, and the reason generalizes.** It was one 115-case / 83-minute
  suite, which made it the ENTIRE critical path of both `smoke` and `critical`: the lane pool had
  nothing to pack, so the scheduler saved 0% there while saving 42% on `full`. Splitting it took
  `smoke` from **83 min to 39** and `critical` to **60**, with no runtime code — four files where
  there was one, packed by the LPT pool that already existed.
  - **The unit of splitting is a dependency component, not a row range.** 99 of its 115 cases
    declared a dependency in `Preconditions`, 46 of them on a non-bootstrap case
    (`BSM-005 → 006 → 007`, `BSM-015 → 042 → 043`, `BSM-008 → 009 → 071`, …). A row slice cuts
    those chains and turns a slow pass into a fast cascade of BLOCKED. Computed as connected
    components of the declared graph the suite decomposes into **65 pieces, largest 13**, and those
    components line up with its Section themes — so a themed split is also dependency-closed.
  - **`[PRE:*]` coverage is the WRONG shardability gate.** `knowledge/execution/test-execution-preflight.md`
    exempts Admin SPA and API suites by design, and 078 carries zero `[PRE:*]` tags across 115
    cases. Gating on it permanently excludes exactly the suites that dominate `smoke`/`critical`.
  - **Bootstrap is replicated as state, never referenced as a case.** `BSM-001/002/011/019` (login,
    bearer token, an org exists, GraphiQL reachable) stay in `078`; the siblings restate them as
    *"Admin logged in as `{{ADMIN}}` (suite setup)"*. A case ID can live in only one file, so a
    replicated bootstrap case would break global ID uniqueness — the requirement is what travels.
  - **All four stay in `regression/suites/Backend/smoke/`.** `check-smoke-gates.ts` builds its case
    set as the UNION of the sibling CSVs in a directory, so `ADMIN-SMOKE-CHECKLIST.md` and gates
    SG-001/004/005 keep working with no checklist edit. Moving one file out silently breaks them.
- **Splitting is now a script, not a hand analysis — `npm run suites:split -- <ID>`**
  (`scripts/regression/plan-suite-split.ts`, `--apply` to write, tests
  `scripts/unit/suite-split-planner.test.ts`). It imports the SAME reference regex and the same
  *"a token counts only when it resolves to a real case id"* rule XREF-001 is enforced with, so the
  planner and the gate cannot disagree; it keeps every dependency component whole and **refuses to
  emit a plan whose boundaries cut an edge**. Rows are sliced out of the raw file by a quote-aware
  scanner and written byte-for-byte — a `csv-parse` round-trip would renormalise quoting across
  ~100 multi-line rows, an unreviewable diff `CSV_LINT_BASELINE` would absorb silently. The parent
  KEEPS its id (a past `sprint:XX-YY` plan naming it still resolves, to a smaller suite); siblings
  take the next free letter, carry the parent's routing fields, and must be added by hand to any
  `selections` entry that names the parent EXPLICITLY (`where`-based groups pick them up from the
  carried domain/layer/tags). **Its generated sibling NAMES are placeholders** — it takes the first
  theme in the range, which is rarely the representative one.
  - **Three splits applied 2026-09-09** at the default 60-case budget: `060` → `060`+`060b`
    (116 → 58+58), `072` → `072`+`072e` (113 → 57+56), `014` → `014`+`014b` (98 → 51+47). Verified
    lossless **in binary, against the HEAD blob with CRLF normalised to LF** (`.gitattributes` pins
    these CSVs to `text eol=crlf`, so the blob is LF and the working tree is CRLF — comparing them
    in a text-mode reader proves nothing, which is how the first pass of this check came out green
    while a whole file's endings were wrong): `060` and `014` reassemble to **0 bytes of
    difference**; `072` differs by exactly its one intended content change (below) and one stray
    blank line between records. Corpus total is unchanged at 4 506 cases. The longest browser session on `full` drops **116 → 84**, which is
    the one thing bounded batching provably cannot do (`ci/lib/suite-batching.ts` — a batch is
    never shorter than its longest member). 327 cases leave the 28.6% artefactual-BLOCKED bucket
    for the 17.7% one.
  - **Two suites remain over 81 and both are correct to leave.** `050m` (129) is **machine-lane**
    (`lanes.machine: 126`) — a deterministic runner, not an LLM session, so the 81+ bucket does not
    describe it. `083c` (84) is **dependency-span-blocked**: its largest dependency component is
    only 8, but its declared edges reach 74 rows apart, so no contiguous, order-preserving split can
    separate them. Splitting it needs the rows RE-ORDERED so each component sits together — a
    manual, single-author change the script deliberately will not make for you. The planner reports
    these three cases (oversized component · wide span · merely-coarse theme) distinctly, because
    the operator's next move differs and the first version of the message sent 083c to a `--depth`
    flag that could not help it.
  - **A split can move a baselined XREF-001 violation into a new file**, where it reads as new drift
    and hard-fails. `072`'s one baselined ref (`CFG-PDP-045-COND` → `CFG-CA-023`, suite 052) landed
    in `072e`; it was **fixed rather than re-baselined** — the case's own `[SETUP]` seeds the
    circular dependency via REST, so the clause was contextual background, not a precondition, and
    restating it as state (citation kept in `References`) burned `XREF_BASELINE` down 98 → 97.
  - **Never round-trip a suite CSV through a text-mode reader.** Making that one-cell edit with
    Python's default `open()` silently stripped **every CRLF in `072e`** — text mode translates on
    read *and* on write, and on Linux writes back bare `\n`. It produced exactly the mixed-endings
    state `.gitattributes` exists to prevent (the 2026-06-10 `050b4` incident: the GraphQL runner's
    `csv-parse` with `relax_column_count: false` fails on mixed endings inside a multi-line quoted
    cell). Git would have normalised it away on commit, which is worse, not better — the working
    tree everyone runs against was wrong in the meantime. Edit in binary, or with a tool that
    preserves endings; `suites:split` now warns when a parent is already mixed.
- **XREF-001 — a dependency may not leave its suite CSV.** New hard gate in
  `npm run suites:lint` (`findCrossFileCaseRefs`, unit tests `scripts/unit/suite-split-integrity.test.ts`).
  A suite is the unit of dispatch: two suites can run on different lanes, in either order, or one
  without the other, so `"Admin logged in (BSM-001 passed)"` in a CSV that does not contain BSM-001
  is not a precondition, it is a wish — the case runs on whatever state the lane happens to hold.
  This is the dual of the global-ID rule above (an ID belongs to exactly one file; a dependency may
  not leave it), and it is invisible to `check-smoke-gates.ts` for the very reason that makes the
  078 split safe: that gate reads the directory's sibling CSVs as one union, so a cross-sibling
  reference passes SG-001 as valid. A token counts only when it resolves to a real case ID
  somewhere in the corpus, so prose that merely looks like one (`BL-AUTH-005`, `ECL-13.2`,
  `VCST-5089`) can never false-positive. **Ratcheted, not absolute:** 101 pre-existing violations
  across 32 suites are recorded per file in `XREF_BASELINE` — a listed file may never grow, an
  unlisted file must have zero. Same burn-down shape and same reason as `CSV_LINT_BASELINE`.
- **RESOLVED — the two `sales-rep` manifest defects flagged below are fixed** (verified 2026-08-05): the embedded-app suite was renumbered to a free id (`Backend/sales-rep/092b-sales-rep-admin-embedded-app.csv`, alongside `092-sales-rep-admin.csv`), and `Frontend/sales-rep/093-sales-rep-hub-dashboard-storefront.csv` now has a manifest entry (`id: "093"`). `config/test-suites.json` carries 126 unique ids with zero duplicates. Left here as the worked example the naming-convention rules below still reference (`092b`, `SR-EMB-*`).
- **Case IDs are globally unique across the whole corpus** — not merely unique within a suite. The runner keys per-case results and failure evidence by **bare case ID** (`suite-*-results.json` rows, `traces/{TC-ID}-FAIL-trace.json`, and `scripts/lib/regression-triage.ts` fingerprints), so two suites both declaring `CAT-001` let one run's evidence silently overwrite the other's — a real failure can read as someone else's pass. Enforced by **`npm run suites:lint`** (`findDuplicateCaseIds` in `scripts/test-cases/sync-test-suites.ts`, unit tests `scripts/unit/suite-global-case-ids.test.ts`); it scans **every CSV on disk**, orphans included, and **hard-fails** — unlike `CSV_LINT_BASELINE` there is no burn-down set, because the corpus was cleaned to zero collisions on 2026-08-03 (223 of them). IDs are harvested by the line-start scan (`extractExistingIds`), not a field parse, so the suites that aren't strictly CSV-parsable are still covered.
  **Naming convention when two suites want the same prefix** — two cases, and they are different:
  - **Re-prefix** when the suites are different *layers or domains* that merely collided on a shared prefix. The **storefront keeps the bare prefix** and the admin/back-office side takes an `…A` suffix: `CAT-*` (Frontend/catalog) vs **`CATA-*`** (051/053 admin), `ORD-*` (014 storefront) vs **`ORDA-*`** (017/018/019 admin), `SRCH-*` (004/005) vs **`SRCHA-*`** (061 admin). Where a prefix meant two unrelated things, the **documented owner keeps it**: suite 067 keeps `WL-*` (white labeling, per `knowledge/domain/white-labeling.md`) and the wishlist suite 050h became **`WISH-*`**; suite 050i keeps `CFG-GQL-*` (the gold-standard GraphQL suite) and the 9 interlopers in 072/072c became **`CFG-XAPI-*`**. Otherwise the more specific suite is qualified: 077b → **`CPN-SMK-*`**, the embedded-app half of `092` → **`SR-EMB-*`**. Re-prefixing is applied to the **whole prefix in that file**, not just the colliding rows, so each file keeps one coherent namespace and cannot collide again.
  - **Renumber into a free range** when both suites legitimately share one domain namespace and only the numbers clashed — no new prefix: `035` STORE-052…055 → 066…069, `032` AUTH-066/067 → 074/075, `003` CAT-030…040 → 068…078, plus `CFG-TEXT`/`CFG-VAR` singles.
- **Critical UI scope**: `knowledge/oracles/critical-ui-scope.md` defines the checklist of 36 components and 16 pages with applicable BL-UI invariants per cell. **Currently UNCOVERED** — its sole covering suite `048b-layout-stability.csv` (selection `layout-stability`) was removed on 2026-07-25, so all 197 applicable cells are marked `GAP`. The file is retained as the scope definition + audit-protocol reference for `/qa-design`. `npm run scope:validate` still hard-fails if a cell points at a *missing* test ID and warns on the GAP count; `--strict` makes GAPs fatal again once a replacement suite lands.

## Working concurrently on suites

The rule itself — one author per suite CSV per change, and a conflict is never resolved with git — is
tier 1, in [`.claude/rules/regression.md`](../../rules/regression.md) §Suite inventory. This is the
reasoning and the how-to.

**Why one author, specifically for a CSV.** The same discipline `/qa-review-oracles` applies to
the BL records and `e-commerce-edge-cases-library.md` — evidence gathering fans out, the **apply is
single-writer** — plus two reasons specific to suites:

- **A CSV is not mergeable in practice.** Rows are multi-line, quoted, and the safe writers
  (`suites:append`, the surgical byte-level edit `promote-cases.ts` uses) all read-modify-write the
  whole file. Two such writes interleave into a file that parses but is wrong — and `suites:lint`
  cannot tell you which half was intended.
- **The disposition is the artifact, not the diff.** A restructure is a set of coupled decisions —
  this case is culled *because* that journey now crosses its link, these two merge *because* they
  test one rule. Splitting the file between two authors splits the reasoning, and the second author
  cannot see why the first kept what they kept.

**How to work concurrently anyway** — the fan-out is fine, the *write* is what serialises:

| Want | Do |
|---|---|
| Two people analysing one suite | Both analyse; **one** applies. The other hands over a staged rows CSV + a disposition table |
| Two suites, two authors | Fine — ownership is per file, and `config/test-suites.json` is written by `suites:sync`, not by hand. **It is shared state**: agree who runs sync, or exchange the per-suite delta and let one side apply it |
| Handing a suite over mid-change | Say so explicitly and stop writing. The successor re-reads the file from disk before their first edit |
| You find a suite already modified in the tree | **Do not overwrite and do not revert.** Someone else is mid-change; report the conflict and wait |

**A mid-write invalid CSV blocks every concurrent author, not just you.** `suites:sync` and
`suites:lint` hard-fail on a parse error anywhere in the corpus, so a suite left transiently
unparsable — a half-written quoted field, an unbalanced closing quote — takes the manifest gate down
for everyone in the tree until it is fixed. So the surgical-edit discipline (`promote-cases.ts`:
locate the record by its own raw text, replace only the changed bytes, **re-parse and compare
field-by-field**) is not merely about diff hygiene during a shared-tree window — **re-parse after
EVERY write**, not once at the end.

**A fact relayed to another session's SUBAGENT does not arrive — it is lost silently.** Cross-session
messages land in a subagent's context as system-reminder blocks and (correctly) trip the harness's
prompt-injection handling: the receiving agent treats them as untrusted, declines to act, and may
refuse to open files the message points at. **The relay path that works is session → session → the
receiving session RE-ISSUES the fact, in its own words, in the subagent's dispatch brief.** That
re-statement is also what makes the fact reviewable, so it is the right shape independent of the
transport. Never assume a forwarded fact landed; if it matters, it belongs in the brief.

The measured losses behind every line above:
[`docs/decisions/regression-history.md`](../../../docs/decisions/regression-history.md)
§Shared-tree losses.

## Stale notes (`STALE-*`)

A case collects notes — "known bug", "FAILS until VCST-1234 is fixed", `[EXCLUSIVE:appsettings X=true — a deploy and a restart]` — that nobody re-reads once the bug is fixed or the setting is deployed. `scripts/test-cases/stale-notes.ts` checks them; the offline half runs inside `npm run suites:lint` (so on every PR), the full run is `npm run suites:stale-notes`.

| Rule | Flags | Needs |
|---|---|---|
| `STALE-A1` | a note saying a defect is open whose nearest `VCST-` key is Done / Cancelled in Jira (a release or epic key is ignored) | Jira credentials |
| `STALE-A2` | a note saying a defect is open with no `VCST-` key in its cell | nothing |
| `STALE-B1` | `[EXCLUSIVE:appsettings <Setting> …]` for a setting `config/suite-requirements.json` already declares as a `deployConfig` of that suite — the pre-flight owns that check | nothing |
| `STALE-B2` | a B1 whose requirement the default stand's vc-deploy-dev manifest already meets (reuses `readDeployYml` / `meets` of `scripts/regression/requirements.ts`) | GitHub token |

- **Ratchet, not a fix:** `scripts/test-cases/.stale-notes-baseline.json` lists what existed when the rule landed. Only a NEW finding fails; the file only shrinks (`npm run suites:stale-notes -- --update-baseline` drops entries that are gone and never adds one; `--init` refuses to overwrite). The key is `<caseId>|<rule>[:<ticket|setting>]`, so a second note on an already-listed case is not seen — the first fix on a case clears its entry.
- **`--fix` does the one safe case, `STALE-B2`** (`npm run suites:stale-notes -- --fix`, `--dry-run` shows it first): the stand already meets the requirement, so it drops the tag and names the case in the requirement's `cases[]`. A1 (is the fix on the build under test?), A2 (which ticket?) and a B1 without B2 (the tag also decides which cases the exclusive wave `regression:plan --exclusive` runs on a stand that lacks the setting) stay manual. After it, `--update-baseline` and `suites:lint`.
- **Fixing any other hit is a case edit** (one author per suite CSV): re-check the claim against the build, then delete the note, restate it without the ticket, or add the key. Never add the finding to the baseline.
- **Without credentials the live rules are skipped with a line saying so** and their baseline entries are neither judged nor called gone; the offline rules always run. `--offline` skips the live ones on purpose.
- **Precision over recall.** A note is a handful of phrases that assert "this is open" (`known bug`, `currently fails`, `EXPECTED TO FAIL`, `until … fixed`, …), not every "workaround". A window that already says closed / fixed in / works as designed, a negative test ("is expected to fail"), a ticket cited only as the author of a change (`Corrected: VCST-5707`) or as a `{SPEC} (VCST-…)` source are not notes.

## Executable specs beside a suite

A case that passed deterministically, or a bug's reproduction, has a Playwright `.spec` beside its row. The decisions
D1–D18 are [§Spec decisions](#spec-decisions) below. Authoring: the skill
[`/qa-test-automation`](../../skills/qa-test-automation/SKILL.md), loaded only while writing a spec.

- **Layout (D5).** `<suite>.csv` stays; a folder with the CSV's stem sits beside it and holds `<CASE-ID>.spec.ts`,
  one case per file. Worked examples: `regression/suites/Frontend/cart/028-cart-core/CART-001.spec.ts`.
- **The link is the case ID (D6).** File name = `test()` title prefix = CSV `ID`; nothing is written into the CSV or
  the manifest. `suites:lint` fails on a spec whose ID has no row (**SP-001**) or whose name and title disagree
  (**SP-002**); `td:validate` fails a hardcode in a spec (**DV-025**).
- **The CSV is the truth for WHAT (D7).** A failing spec is fixed in the spec or reported as a finding, never by
  editing the row's expectation ([`cases-that-catch-bugs.md`](cases-that-catch-bugs.md)).
- **Outcomes (D8).** An `expect` failure is `FAIL`. Any other error (action or navigation timeout, fixture or auth
  failure) is `BLOCKED` with `spec-defect` in its notes.
- **One author covers the spec folder.** The one-author-per-change rule above covers the CSV **and** its sibling
  folder as one unit; a second writer in either is forbidden for the same reasons, and a conflict is never
  resolved with git.
- **Runner-native rows (D4)** are not rewritten: `regression/lib/runner-cases.spec.ts` exposes them to Playwright.

### Spec decisions

Cited by number from the bullets above and from `/qa-test-automation`.

| # | Decision |
|---|---|
| D1 | A CSV row and its spec are one case. The row describes it, the spec executes it |
| D2 | A spec is written when a deterministic check **passed**, or as a bug's reproduction. No agent wave runs cases that have a spec **approved by the D17 fidelity review**; an unreviewed spec keeps its case on the agent lane |
| D3 | Round 2 re-runs each prior bug's reproduction through its spec, with no browser agent |
| D4 | Runner-native GraphQL/REST cases are **not rewritten**. One wrapper spec exposes them to Playwright and executes them with `graphql-runner` (`regression/lib/runner-cases.spec.ts`) |
| D5 | Layout: a folder named after the CSV stem, beside the CSV, with one file per case, `<CASE-ID>.spec.ts` |
| D6 | The link is the case ID: file name = `test()` title prefix = CSV `ID`. Nothing is written into the CSV or the manifest |
| D7 | The CSV is the truth for **what** is checked and expected. A failing spec is fixed in the spec, never by editing the CSV expectation (`cases-that-catch-bugs.md`) |
| D8 | An `expect` failure is `FAIL`. Any other error is `BLOCKED` with `spec-defect` in its notes: an action or navigation timeout, a fixture or auth failure |
| D9 | A new spec runs **once** after it is written: deterministic, seconds, no agent. A passed check must PASS; a bug reproduction must FAIL on an `expect` |
| D10 | `Automation_Status` gets no new value |
| D11 | **No new agent.** Whoever writes the case writes its spec, which today is `test-management-specialist` (in a vc-test run, the narrow checklist agent — vc-test U55), loading the skill `/qa-test-automation` **only** while writing a spec. The skill costs nothing on any other dispatch |
| D12 | A newly passed API check is written as a runner-grammar CSV row, which needs no spec. A handwritten API spec is only for what the grammar cannot express |
| D13 | A spec runs once, on the suite's `preferredBrowser` or else the manifest default |
| D14 | Harness in this repo first. vc-test gets a self-contained copy, as vc-fix does |
| D15 | A passed check that cannot be scripted gets a CSV row with no spec, and a mini agent wave runs only those rows |
| D16 | `test-management-specialist.md` must get under the 19K cap. Its detail moves into its skills' supporting files, and the spec hand-off is added inside that budget |
| D17 | A new or changed spec passes a **fidelity review** before it replaces the agent in a regression run. It is a new `/qa-review-tests` dimension, done by a fresh agent that is not the spec's author, once per spec change (not per run). It builds the table "row item (Assertions, Cross_Layer_Checks) → `expect` → OK / WEAKENED / MISSING". Any WEAKENED or MISSING item means the case stays on the agent lane. The approval lapses when the spec or its row changes; how that is recorded and detected is the builder's call |
| D18 | A spec is written **directly** from source and the generated selectors and run at once; a `playwright-cli` session attached to the paused draft spec (`--debug=cli`, signed in by its own fixtures) is the fallback, and its printed code the draft, not the default — the default has no browser agent per checklist item (vc-test U27, B4, U55) |
