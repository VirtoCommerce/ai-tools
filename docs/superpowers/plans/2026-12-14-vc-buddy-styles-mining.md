# Styling rules from the styles reviewer's reviews — input for the vc-frontend rules PR (plan Task 9)

Source: the styles reviewer's inline comments and review bodies on VirtoCommerce/vc-frontend PRs, 2026-08-01 …
2026-12-11 (rules drawn only from comments on other people's PRs). Compared against
`.claude/rules/styles.md`, `designs-and-presets.md`, `ui-kit.md`, `ui-kit-internals.md`, `markup.md`,
`client-app/assets/styles/README.md` and the `styles` / `ui-kit` lenses at ai-tools `66a2566b`.

## Not written down yet

| Rule | Evidence | Seen |
|---|---|---|
| A PR that touches a small utility-only file migrates the whole file to BEM; large files (dozens of utilities, several roots, breakpoint variants) get a task of their own | #2644, #2618 | 2× |
| A changed kit prop, slot or token updates its JSDoc, its story and `llms/ui-kit/llms-detailed.txt` in the same PR | #2568, #2679, #2618 | 3 PRs |
| No public token that no design or consumer sets yet (stricter than ui-kit-internals §6, which covers a token nothing reads) | #2618 | 1× |
| In the kit, every value of an enum modifier gets a class, so a fork never selects by negation (in app code an unstyled `--default` is dead) | #2679, #2602 | 1× |
| In the kit, read the preset key (`--color-body-bg`) with a palette fallback, not the app alias from `_colors.scss` (`--body-bg-color`) | #2674 (blocker) | 1× |
| Name elements by role; nodes with the same role share one element class | #2602 | 1× |
| When migrating a component, check what call sites pass through `class`: their unlayered utilities beat the layered `<style>`, so collision-prone properties (`leading-*`) go on an inner element | #2644 | 1× |
| A layout box duplicated across components becomes a shared SCSS mixin | #2721 | 1× (nit) |

Left out on purpose: "rename the new block instead of the file when the file rename would touch routes or the
facade" (#2602) — it contradicts styles.md §6 and was a one-off judgement.

## Written down, and the ones the styles reviewer repeats most

1. Kit restyled from app code by any route — ui-kit.md §9–11 (#2452, #2514, #2527, #2602, #2644; often a blocker).
2. Contrast in every preset, light and dark, hover and selected fills — styles.md §29 (#2476, #2514, #2548, #2568).
3. Element of an element, a foreign block's element, a second block in a file → extract a component — styles.md
   §6, §9, §10 (#2602, #2514).
4. Utilities in a BEM template; breakpoint variants in a template or `@apply` — styles.md §1.2, §16, §19 (#2602,
   #2618, #2644).
5. A removed or moved BEM class, emit or meaning not listed old → new under Breaking changes — styles.md intro
   (#2542, #2543, #2548, #2570, #2618).

Close behind: `text-[--link-color]` over `text-primary`, `rounded-[--vc-radius]`, skeleton line boxes matching the
real card.

## The styles reviewer's stance on new tokens and patterns

A new kit token is the right fix when the alternative is overriding the kit from app code (#2514), but it must
reach every state (#2452) and have a consumer that sets it (#2618); deferring is fine only as `TODO(VCST-xxxx)`
(#2514). For patterns the styles reviewer asks for what the kit already has over anything hand-built (`VcBadge`'s dot in #2644,
`VcTable` and `useHorizontalScrollSync` in #2452), and in a design file a written-out value rather than `var()` of
another component's token (#2654).
