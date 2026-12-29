---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The rows moved to a wider container breakpoint and the pagination padding did not, so they are 4px out of line.

First seen in `orders-list.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
