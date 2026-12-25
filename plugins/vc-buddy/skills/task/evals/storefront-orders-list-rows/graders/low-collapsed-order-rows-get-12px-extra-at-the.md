---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Collapsed order rows get 12px extra at the bottom because the grid always declares a row for lines that are not rendered.

First seen in `orders-list-row.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
