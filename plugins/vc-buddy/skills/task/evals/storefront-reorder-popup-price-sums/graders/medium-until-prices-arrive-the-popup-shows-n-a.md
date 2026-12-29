---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Until prices arrive the popup shows N/A and a $0.00 subtotal, and a failed price request shows nothing.

First seen in `order-reorder-modal.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
