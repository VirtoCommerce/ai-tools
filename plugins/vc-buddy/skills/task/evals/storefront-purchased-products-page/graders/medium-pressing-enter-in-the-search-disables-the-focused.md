---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Pressing Enter in the search disables the focused input while loading, so the keyboard user loses focus.

First seen in `purchased-products.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
