# Observed behaviour — the team's knowledge base

The QA team records what the platform was **seen to do** on real deployments, one fact per entry, in the public
`VirtoCommerce/vc-knowledge` repository: storefront pages, xAPI and REST calls, the back office. It tells you how a
page behaves today, what is deliberate, and which defects were already reproduced, before you read a line of code.
You only read it; nothing in this flow writes to it.

## How to look

```
node "<plugin folder>/bin/kb.mjs" ask "<coordinate> <words>"
node "<plugin folder>/bin/kb.mjs" show KB-XXXXXXXX
```

- **Put the coordinate in the question**: the route (`/cart`, `/account/orders/{id}`), the GraphQL operation
  (`Query.products`, `Mutation.changeCartItemsQuantity`) or the REST call (`/api/files/{id}`), plus two or three
  words of what you want to know. One ask per route or operation the task touches, at most five, all in one turn.
- `ask` lists up to eight headlines with their trust (how many independent observations back them) and where they
  were seen. `show` the ones whose headline could state what you need: a headline is not the fact, the body is.
- Exit 1 is "nothing recorded"; exit 3 is "the base could not be read". They are not the same: never write the
  second as the first.

## When

- **Phase 2, before playing the task back:** the pages and operations the ticket names. A fact can answer a product
  question you would otherwise ask ("what does the page do today when …"), show that a "bug" is deliberate (a
  question for the operator, in product terms, before anything is built), or give a defect's known conditions.
- **Phase 3, with the plan:** what the change touches that the ticket does not name (a shared component, the
  operation behind the page): behaviour next to the change that must stay as it is.
- **Phases 5 and 6:** the facts you relied on go to `vc-operator:visual-check` (what to check stays as it was) and
  to the reviewers (review.md, section 1).

## How to weigh an entry

- An entry is what someone saw, not what the product should do. The ticket and the operator decide what is right; an
  entry marked `defect: suspected` in its evidence describes a bug, not a design.
- Trust 1 is one observation. Facts with trust 3 or more are solid. A `disputed` entry has a contradicting
  observation: treat it as open.
- Read the evidence's versions and stand: an entry about a pull request build (`pr-…` in the versions) may describe
  something that never shipped or has changed since. When an entry and the code disagree, the code on `origin/dev`
  wins and the entry is only a hint.
- The operator never hears entry ids, stands or "the knowledge base"; say what is known in product terms ("Today
  the order opens in a new tab on purpose").

## Task notes

Write one line into the task notes after the phase 2 look: `KB: <ids you relied on, each with a few words>`, or
`KB: nothing recorded`, or `KB: not read (<reason>)`. The plugin reminds you while code is being changed and the
line is missing.
