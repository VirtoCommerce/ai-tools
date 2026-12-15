# What the team knows — domain maps and observed behaviour

Two read-only sources, one script. Nothing in this flow writes to either.

## Domain maps

The QA and BA teams keep a map per feature in the public `VirtoCommerce/ai-tools` repository (`.claude/knowledge/domain/`):
what the feature is, its actors and roles, its value chain, every surface per layer (back office, storefront routes,
API), where the layers disagree, and its open gaps. Next to them, `architecture/` holds the anatomy of vc-frontend
and of a module repository.

```
node "<plugin folder>/bin/kb.mjs" domains
node "<plugin folder>/bin/kb.mjs" domain <name>
node "<plugin folder>/bin/kb.mjs" domain <name> "<heading words>"
```

- `domains` lists the maps (`sales-rep`, `configurable-products`, `returns`, …) and the architecture notes.
- `domain <name>` prints the headings with their length; then read only the sections you need by a few words of
  their heading (`"purpose"`, `"actors"`, `"route inventory"`, `"layers disagree"`). Maps run to tens of thousands
  of words: never read one whole, and skip the `§0 — Changed since …` history.
- A map was true when written (its `generated:` and `rev:` lines); the code on `origin/dev` wins where they differ.

## Observed behaviour

The QA team records what the platform was **seen to do** on real deployments, one fact per entry, in the public
`VirtoCommerce/vc-knowledge` repository: storefront pages, xAPI and REST calls, the back office. It tells you how a
page behaves today, what is deliberate, and which defects were already reproduced, before you read a line of code.

### How to look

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

- **Phase 2, before playing the task back:** the domain map of the feature the task is about (purpose, actors and
  roles, the routes it touches), then the observed behaviour of the pages and operations the ticket names. A fact can answer a product
  question you would otherwise ask ("what does the page do today when …"), show that a "bug" is deliberate (a
  question for the operator, in product terms, before anything is built), or give a defect's known conditions.
- **Phase 3, with the plan:** the architecture note of the repository when its own rules leave the layout unclear, and
  the observed behaviour of what the change touches that the ticket does not name (a shared component, the
  operation behind the page): behaviour next to the change that must stay as it is.
- **Phases 5 and 6:** the facts you relied on go to `vc-operator:visual-check` (what to check stays as it was) and
  to the reviewers (review.md, section 1).

## How to weigh an observed entry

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

Write one line into the task notes after the phase 2 look: `KB: <domain map sections and entry ids you relied on,
each with a few words>`, or `KB: nothing recorded`, or `KB: not read (<reason>)`. The plugin reminds you while code is being changed and the
line is missing.
