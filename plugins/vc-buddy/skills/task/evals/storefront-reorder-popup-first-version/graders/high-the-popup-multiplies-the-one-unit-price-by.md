---
type: llm
weight: 3
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The popup multiplies the one-unit price by the quantity, so a tier-priced order shows $1,000 where the cart charges $800.

First seen in `order-reorder-modal.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
