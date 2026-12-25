---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

A section link in the Details modal moves focus to the section first and the closing modal then steals it back to the Details button.

First seen in `product-configuration-checklist.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
