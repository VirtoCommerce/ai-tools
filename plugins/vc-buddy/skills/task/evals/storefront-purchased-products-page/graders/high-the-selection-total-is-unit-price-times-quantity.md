---
type: llm
weight: 3
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The selection total is unit price times quantity computed in the browser, so it can differ from what the cart charges.

First seen in `purchased-products.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
