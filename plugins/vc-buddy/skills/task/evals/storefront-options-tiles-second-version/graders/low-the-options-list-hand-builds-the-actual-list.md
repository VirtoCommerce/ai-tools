---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The options list hand-builds the actual/list price pair that VcProductPrice draws, so the same option price looks different in the list and in the tiles.

First seen in `options-list-price.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
