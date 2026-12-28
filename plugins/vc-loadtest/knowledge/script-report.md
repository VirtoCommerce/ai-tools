# The script-update page — what `script-check.mjs report` draws

`K6_Platform/load-tests/reports/<NN-NN>/script-update.html`, written by `/loadtest-script` §5 for a reader who does not
read code. Nothing is loaded from outside: the file opens offline in any browser. Its map needs the page's script, so
an app's file preview (which runs none) shows the page without the map: open it in a browser.

**On top, an interactive map of every group's user path** (D-086): one tab per group («Group1 · Search products», its
share of the users), drawn as a flowchart (ISO 5807 symbols):

- start and end terminators, the steps as blocks with arrows;
- the user's choices as diamonds whose ways out are labelled with their probabilities (`methodology.chance`);
- the script's own checks (did the search find products, did the product open) as pale diamonds asked in plain words
  (the code's own words when it has none);
- each repeat as a loop-limit pair («Repeat A · Repeats 10 times» … «End of repeat A», the condition where the code
  checks it, faint dashed sides between the two);
- a branch that ends the pass, leaves the repeat or skips to sign-out, drawn to where it goes;
- every request of each step, with what this update added, removed or replaced in colour;
- what a step changes on the stand («Changes: the cart», «Creates an order on the stand»);
- a side panel per step (what the user does, the pause, the walks' evidence, findings, every request) and «Play a
  visit».

The path is read from the branch's `journeys/` and `pages/` code; when the reader cannot follow a group's code or its
steps differ from `model.json`, that group is drawn in `model.json`'s step order and `report`'s `note` says why.

**Below the map, the details for the reviewer**: the critical changes (the versions and «new history line»,
thresholds, pauses, credential or load code, what the owner decides); the step map before and after; every followed
operation with its HAR evidence and, for one not applied, the reason it was journaled with (`decide`); the findings
(the detectors' and the ones journaled by hand, M1); dry-run and smoke; the full diff, critical files marked. Its
classes come from `classifyBranchDiff`, never by hand.
