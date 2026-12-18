# Drill: a stale script, with known changes to make

A real `/loadtest-script` cycle on an up-to-date harness has nothing to change (sprint 26-26: "nothing to fix"), so
it never exercises the part that edits the script. This drill makes the script **old on purpose**: it applies a
catalogue of known mutations to the harness, runs the plugin's own pipeline against real walks of the storefront,
and checks, per mutation, that the plugin detected it as expected and left the script as expected.

**The oracle.** The walks are of the storefront the current harness matches. So the current harness is PRISTINE, the
mutated one is STALE, and after the cycle the branch must be PRISTINE again in every zone a sprint may change — except
what is a decision (F1), what an agent wires by hand, and a carried-over threshold after a rename. Anything else left
different is a defect.

Offline: no stand, no GitHub, no CI. The harness is read with `git archive`, the walks are copied, the sprint branch
is pushed to a local bare repo, `git-gh` is plain `git`.

## Run it

```bash
D=docs/superpowers/plans/vc-loadtest/drill
# 1. a drill folder: the harness at a ref (PRISTINE) + the mutations (STALE) + a copy of a sprint's walks
node $D/build.mjs --harness <vc-loadtests clone> --ref origin/main \
  --hars <harness folder>/test-results/<checkId>/har --out /tmp/drill [--only M1,M4]
# 2. the pipeline: begin → triage → fix (mechanical) → dry-run → compare with pristine → judge
node $D/run.mjs --drill /tmp/drill --plugin plugins/vc-loadtest [--sprint 99-90]
# 3. optional: wire the "wiring" entries by hand as the agent would (commands/loadtest-script.md), then
#    `fix --commit-only` with the drill's deps, and re-judge
node $D/run.mjs --drill /tmp/drill --plugin plugins/vc-loadtest --phase judge
```

Use walks with step marks (`GroupN.walkM.steps.json`); a walk without them reaches no step (D-081). The walks of a
recent sprint are in the harness folder `/loadtest-init` made, `test-results/chk-<NN-NN>-<time>/har/` — copy, never
edit them. `--plugin` is a plugin folder with its `node_modules` (`npm install` in it). `result.json` is the verdict.

## The mutations

Each one turns the current harness into what an older script held, and says what the cycle must do about it.
Add one by adding an entry to `MUTATIONS` in `build.mjs`: `apply` edits the harness (asserting the text it replaces
is there exactly once), `expect.detect` is what the triage must report, `expect.after` is what the branch must hold
afterwards (`pristine`, `unchanged`, `agent-wires`).

| Id | Stale script | Expected |
|---|---|---|
| M1 | `GetMenu.graphql` without the `childItems` selection | `selection-set-changed`, mechanical; the document back to pristine |
| M2 | `GetPushMessages.graphql` declares an extra variable | `variables-changed` (document), mechanical; back to pristine |
| M3 | `GetShortCart.variables()` sends an extra key | `variables-changed` (request), mechanical `remove-variables`; back to pristine |
| M4 | `GetSlugInfo` under an old name everywhere | `renamed`, mechanical; class, document, step map and thresholds back (one carried-over threshold allowed) |
| M5 | Group1's `home` lists `GetOrders`, which the page does not send there | `removed`, and since 0.5.3 named by the dry-run's `stepMapOnly`; the agent removes the entry (no HAR proves it is not data-dependent) |
| M6 | the page header does not send `GetSearchHistory` | `added`, wiring; left for the agent, who wires it back |
| M7 | `SearchProducts_Block`'s form requires a `sort` the storefront does not send | `F1` with a proposed form; a decision, never an automatic change, and nothing half-fixed |

## Results

### 2026-12-18 — vc-loadtest 0.5.2, harness `c18c97f`, walks of sprint 26-26

3 of 7 pass (M2, M6, M7); the dry-run fails after `fix`. Four defects of the plugin:

1. **A storefront finding blocks a mechanical fix of the script (M1, M3).** `GetMenu` is called 12× per walk against
   3× in the script (S2), `GetShortCart` 3× with identical variables in Group4 (S1). Both are findings about the
   storefront's behaviour, yet they keep the operation's real script differences from being followed: M1's changed
   document is "not followed", and M3's extra key is not removed in any group ("another group's walk of GetShortCart
   was not followed — the shared class keeps its form"). A duplicate-call finding has nothing to do with the
   document or the variables; it should not hold them.
2. **A rename leaves the harness broken (M4).** `fix` renames `super()` and writes `GetSlugInfo.graphql`, but leaves
   `GetSlugInformation.graphql`, every step-map entry and the threshold keys under the old name. The dry-run then
   fails in all four groups ("sent GetSlugInfo, which requestMap does not declare"). Not silent — but a "mechanical"
   change that needs a hand repair every time.
3. **A step-map entry the page does not send is never removed (M5).** `removed` → `remove-call` is refused with "the
   call to GetOrders sits in pages/" because another page (OrdersPage, Group4) sends it; the extra entry is only in
   Group1's `home` list. And the dry-run does not notice a step that lists an operation it never sends.
4. **The dry-run passes a step map that declares calls the script does not make (M5).** Same root as 3, its own gap:
   "a step that sent none of its operations" is checked, "an operation a step lists and never sends" is not.

From the live run of sprint 26-26 (not reproducible offline):

5. **A smoke whose every sign-in failed is "passed".** `blocked-secret` is detected only on a failed attempt; with
   `journey_outcome` skipped at sign-in in all groups and four `invalid_grant`, the verdict was `passed` (26-25's too).
6. **After a false `passed` the smoke refuses a new attempt** until something new is committed; the agent re-ran
   triage → fix → dry-run only to get a new sha.
7. **A re-triage wipes the journal's reasons.** `notApplied` 33 → 16, `change: null` on the rest: the agent's
   "not wired, and why" is lost before the PR.

### 2026-12-18 — vc-loadtest 0.5.3 (D-082), same harness and walks

7 of 7 pass; `fix` applies four changes and pushes; the dry-run passes. 0.5.2 on the same drill: 3 of 7, dry-run
failing. Defects 1–7 above are fixed (3 and 4 together: a step-map entry no code sends is named, not removed — see
M5). The drill's judge learned two things on the way: a code file counts for a mutation only when a changed line
carries its marker (`expect.markers`: M4 and M7 share `operations/catalog.ts`), and a rename may leave `_base` /
`_headroom` under the old key.

