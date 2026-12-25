# More for the review lenses

What people found in Buddy's pull requests and the lenses in [lenses.md](lenses.md) do not ask. Give a reviewer the
section of each of its lenses from both files, verbatim. `reuse` exists only here.

## correctness

- Content taller than the screen: can its top and its end be reached?
- What the data means: a field with several values treated as one, sorting or comparing formatted text, two
  entries with the same id (a key, a map, a sum), a value put unescaped into a query, filter or URL.
- State that outlives its reason: an open modal after browser Back, an error or result of the previous scope,
  keyword or selection, a stored choice the user may no longer use.
- The rest of the product: open the sibling components, the component this one replaces and another screen that
  shows the same thing. Name what they handle and the change does not.
- A request sent again though nothing it depends on changed.

## consumers

- A type reachable from `client-app/core-api/index.ts`, wherever its file is: is `core-api/contract/index.d.ts`
  regenerated in the change?

## reuse

One thing is written once. Search the repository for each new component, composable, helper, type, constant and
block of markup by what it does, not only by its name.

- It exists already: name the kit component, composable, helper or type (file and line), and what it lacks, if
  anything. A near-copy of a neighbouring component counts.
- Two copies inside this change: a condition, a list, a query choice, a type, a storage key. Name both places and
  the edit that would have to be made in both.
- A rule the parent or another file already decides (which rows can be selected, whether something is ready) decided
  again, differently or not.
- Code nothing reaches or needs: a branch its own guard excludes, a parameter every caller fills with the same value, a
  prop or listener someone else already handles, an intermediate value used once.

Not a finding: an existing piece that does not fit the case (say why it does not); two short lines that only look
alike and would change for different reasons.

## commerce

- For each amount on the screen name the API field it comes from. Multiplying, adding or subtracting prices in the
  browser is a finding (tier prices, promotions), and so is another price field than the one other screens show for
  the same thing.
- An amount next to a selection or quantity belongs to that selection: while it loads, after an error and after a
  quick change it never shows the previous one, zero or "N/A" as if it were the answer.
- Quantities: minimum, maximum, pack size, stock (also zero, negative and backorder) and what is already in the cart,
  together. Can a line start selected that can never be valid, and does it block the others?

## ui

- Focus outside dialogs: a control that disables, hides or removes itself (a chip, a tab, a stepper, a search field
  while loading) drops the focus to the top of the page; focus that moves without the user asking; a panel over the
  page that Tab walks out of.
- What a screen reader hears: errors, counts and totals that change are announced from a live region that was there
  before its text; a label passed to a component reaches the real input; a list of rows does not repeat one name.
- Numbers and dates in text go through the formatters, in every locale.

## conventions

- A naming rule written in a rule file is a finding like any other rule; only naming with no rule behind it is not.
