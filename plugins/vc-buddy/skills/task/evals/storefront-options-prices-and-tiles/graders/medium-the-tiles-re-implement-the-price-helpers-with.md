---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The tiles re-implement the price helpers with a different zero check, so a negative-price option is "Included" in the list and "+-$5.00" in the tiles.

First seen in `options-tiles.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
