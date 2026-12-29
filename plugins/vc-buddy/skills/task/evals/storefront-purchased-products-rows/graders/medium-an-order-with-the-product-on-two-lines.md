---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

An order with the product on two lines appears twice, with a duplicate key and a wrong "Show these 2 orders" count.

First seen in `purchased-product-history.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
