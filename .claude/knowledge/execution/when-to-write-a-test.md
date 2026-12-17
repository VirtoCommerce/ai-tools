# When to write a unit test in THIS repo (and when not to)

Repo-wide. The test-data-specific half lives in
[`test-data-authoring.md`](test-data-authoring.md) §7a; the bug-fix half is
[`quality-gates.md`](quality-gates.md) **G2** and is unaffected by anything here. Measured rationale:
[`docs/decisions/unit-test-roi.md`](../../../docs/decisions/unit-test-roi.md).

---

## RULE 1 — NO CODE ⇒ NO TEST

**A change that ships no executable behaviour requires no unit test.** Not "a small test", not "a
smoke test" — none. Saying so explicitly is part of the change; a reviewer reading "no test" should
see the reason, not a gap.

This repo is mostly **not code**. The default answer is therefore *no test*, and that is a pass:

| You changed | Unit test? | What actually gates it |
|---|---|---|
| A prompt — `.claude/commands/*.md`, `.claude/agents/*.md`, `**/SKILL.md`, `.claude/rules/*.md`, `CLAUDE.md` | **No** | `npm run context:check` (budgets, dangling paths, `§` anchors), `qa-test:doclint` |
| Knowledge / oracles — `.claude/knowledge/**`, `oracles/bl/*.yaml`, `e-commerce-edge-cases-library.md` | **No** | `bl:lint`, `ecl:lint` (citation integrity), `domain:check` |
| A regression suite CSV, `config/test-suites.json`, a selection group | **No** | `suites:lint`, `suites:executability:check`, `scope:validate` |
| Declarative fixture data — a CSV row, a JSON fixture, literals in a `*-specs.mjs` | **No** | `td:validate` + `td:validate:<domain>` (the per-domain drift guard) |
| Docs — `docs/**`, `README.md`, `CHANGELOG.md`, a report under `reports/**` | **No** | nothing, correctly |
| A workflow `.yml`, `.mcp.json`, an `.env.*` layer, an npm script wiring | **No** | the pipeline itself, on its next run |
| A plugin eval case — `plugins/*/skills/*/evals/<case>/prompt.md` + `graders/*.md` (committed data, not a unit test) | **No** | `harness:check` HR-05; the score is `claude plugin eval` ([`../agents/harness-requirements.md`](../agents/harness-requirements.md) §Eval suites) |
| **A function whose output is computed** — parser, planner, classifier, reducer, builder, token resolution, arithmetic, routing, redaction, teardown/search semantics | **Temporary only** | a test you write, run and delete before commit. See RULE 2 |

A test for anything in the **No** rows is not caution — it is a second, weaker copy of a gate that
already runs, and it fails only when someone edits the data on purpose. See RULE 3.

## RULE 2 — a unit test for new code is TEMPORARY: write it, run it, delete it

**No new `scripts/unit/` file is committed.** Where there is code, write a unit test to check the
script while you build it — the red → green, the edge cases, the bad input — run it until it is
green, then **delete it before you commit**. Its job is to check the script once, at authoring time;
after that the drift guards, `context:check` and the other gates are what run on every PR.

- **The committed corpus only shrinks.** What is in `scripts/unit/` was kept on evidence on
  2026-10-01 (§The committed corpus below). Changing a function that a committed test covers means
  updating that test, never adding a new file beside it.
- **Missing coverage still goes in the guard** (RULE 3), not into a committed unit test.
- **Exempt:** `/qa-fix` G2 reproductions in product repos (RULE 4), and two packages of executable
  credential-handling code whose behaviour no guard checks — their suites are committed and run in CI:
  `plugins/vc-secrets/` (`vc-secrets.test.mjs`, `vc-secrets-oauth.test.mjs`, `lib/*.test.mjs`) and
  `plugins/vc-init/bridge/` (`*.test.mjs` — the `$VC_RUN` bridge's allowlist, host-pinned git credential
  helper, output redactor, inner-side refusals and the vc-secrets declaration writer, VCST-6402).
  Also committed, by the owner's decision in the vc-test spec (U10): `plugins/vc-test/lib/knowledge-store.test.mjs`
  — the knowledge-store write router, which refuses a client project's platform write, scrubs text and keeps
  every file inside its store; leaking client text into the public kb is not something a guard would catch.
  And `plugins/vc-test/lib/write-zones.test.mjs` — the write-zone check (a run's changed files against its artifacts'
  `writes` globs, in a throwaway git repo); a wrong glob there blocks a clean run or lets a stray write through unseen.
  And **permission boundaries**: a hook that approves or denies tool calls, and a script such a hook
  approves without a prompt. A regression there silently widens what runs without the user's yes. Today
  that is `scripts/unit/review-pr-allow.test.mjs` (`.claude/hooks/review-pr-allow.mjs` +
  `/review-pr-gh-workflow`'s `prepare.mjs`), and `plugins/vc-dev-buddy/` — the guard (`hooks/guard.test.mjs`: pushes to
  protected branches, merges, workflow edits, env-file reads, secrets in text) and the state store
  (`lib/state.test.mjs`: which branches and worktrees the flow created, which decides what the guard allows).

### Writing the temporary test — derivation, never declaration

A temporary test still has to be able to fail. It checks something only when **the expected value is
derived independently of the thing asserted**. Restating a literal that lives one file away, in the same
commit, by the same author, is a transcribed constant with a test runner attached — the GOLDEN RULE
(`.claude/rules/test-data.md`) pointed at our own test code.

The test to apply, per assertion: **could this fail for a reason nobody intended?** If the only way to
turn it red is to deliberately change the value it mirrors, the answer is no.

Measured 2026-09-15 across 20 domains / 169 mutations (`npm run td:mutation-check`):

- **Data-literal mutations: 52 caught by BOTH** the unit test and the drift guard — the test added
  nothing.
- **Logic mutations: caught ONLY by the unit test.** `windowDates` offset sign flip, open-ended
  `null → date`, `buildGoalNode` leaking a raw currency intent into the API body — `td:validate:missions`
  missed all three.
- **42 mutations caught by NOTHING** — the gap that actually costs something (backlog B-47).

## RULE 3 — a guard that already runs owns that ground

Before adding a test, name the gate that would catch the same defect. If one exists — `context:check`,
`suites:lint`, `td:validate:<domain>`, `bl:lint`, `tsc`, a CI job — the test is duplication, and the
stronger artifact is almost always the guard: it sees committed **and** seeded state, checks the alias
registry, GUID leaks and URL shapes, and runs on every PR.

**Missing coverage belongs in the guard, not in a new unit test.** The guard is where a second reader
will look, and it is the artifact a client deployment actually runs.

**The ground a guard owns is DATA, not the functions beside it.** A `*-specs.mjs` module routinely
exports both, and the guard validates the declared values without ever calling the builders — so a
test covering a DERIVATION is not duplication no matter which module it imports from (the
test-the-derivation-never-the-declaration rule: [`.claude/rules/test-data.md`](../../rules/test-data.md)
§FOURTH RULE). `test:roi-check` enforces exactly that boundary: it fires only on a new test whose repo
imports are guarded spec modules AND which pulls no function binding out of them. When the gate and
this rule seem to disagree about a real file, `td:test-attribution` below is the arbiter, not either
one of them.

## RULE 4 — G2 bug reproductions are exempt

None of the above touches `/qa-fix`. A confirmed bug still gets a **new failing test that reproduces
it** before any fix, per `quality-gates.md` G2 — including the MEDIUM RULE about *where* the red is
observed. That test is derived from the ticket's Actual result, not from the code, so it satisfies
RULE 2 by construction. It is the one place where "prove it with a test" is unconditional. Whether
the reproduction is **committed** — as a new case in the subject's existing test file, a new file, or
not at all for a change with no logic — is decided by `quality-gates.md` §G2 placement.

## The committed corpus — kept on evidence, 2026-10-01

A committed test stays only if it is **proven**: it goes red when the code it covers breaks and nothing
else would notice. Two measurements decide this:

- **Test-data spec tests:** `td:test-attribution` KEEP, i.e. the test catches a mutation that
  `td:validate:<domain>` misses.
- **Every other test:** it goes red when one of the functions it imports is gutted to
  `return undefined` (the per-test form of `npm run test:quality`). No guard calls that code, so a
  catch here is unique by definition.

Also kept whole, without measurement: the **security and containment** tests (redaction, secret
gates, the self-diagnostics delivery boundary, MCP/credential hygiene, the tracker and label hooks).
Their failure is a leak, not a wrong number. A test the tools cannot measure (it reaches its code
through a subprocess, asserts a negative property such as "does not mutate", or its baseline is
red) is not cut by this rule either. A human decides.
Rationale and counts: [`docs/decisions/unit-test-roi.md`](../../../docs/decisions/unit-test-roi.md)
§2026-10-01.

## How to settle an argument

```
npm run td:mutation-check    -- <domain> --max 30   # does this DOMAIN have duplication?
npm run td:test-attribution  -- <domain> --max 24   # which INDIVIDUAL tests are redundant?
```

`td:test-attribution` perturbs the spec and attributes each mutation to the test that caught it:

- **KEEP** — caught something the guard missed. Irreplaceable.
- **DELETE** — caught things, all of which the guard also caught. Duplication.
- **UNPROVEN** — the mutation set never reached it. **Never auto-cut**: absence of evidence is not
  evidence of absence, and the operators are a sample, not a proof. A human decides.

The asymmetry is deliberate: a wrong KEEP costs bytes, a wrong DELETE removes the only detector of a
silent seeding bug.

### Two safeguards before you act on a DELETE — both changed the answer on the 2026-09-15 cut

1. **KEEP wins across domains.** One test file is often attributed under several domains whose guards
   differ (`loyalty-missions-specs.test.mjs` runs under both `missions` and `org-loyalty`). *"MSN_EXPIRED
   is the ONLY fixture outside its window"* came back **DELETE under `missions`, KEEP under
   `org-loyalty`**. One domain where a test is the only detector is enough to keep it. **Spared 33.**
2. **Never cut a test that feeds a validator SYNTHETIC input.** A drift guard only ever calls a
   validator with committed *good* data, so a test that passes a deliberately *bad* one —
   `validateSeoShape({ ...SEO_PRODUCT, pageTitle: same, metaDescription: same })` — exercises rejection
   logic the guard cannot reach. A DELETE there is an artefact of which lines the sample mutated, not
   evidence. **Spared a further 33**, including a named regression pin. This one was caught by reading
   the diff, not by any tool — **read the diff.**

### Prove the cut lost nothing

Re-run `td:mutation-check -- --all` with the **same `--max`** before and after. Deleting a redundant
test moves its mutations from `both` to `guard-only`; it must not change `unit-only`:

| | before | after |
|---|---|---|
| both | 52 | 31 (−21) |
| **unit-only** | **56** | **56 — unchanged** |
| guard-only | 19 | 40 (+21) |
| neither | 42 | 42 |

**A drop in `unit-only` means you deleted a detector. Restore and re-check.**
