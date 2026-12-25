---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The price breakdown line unmounts during every recalculation, so the add-to-cart block jumps on each option change.

First seen in `configuration-price-breakdown.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
