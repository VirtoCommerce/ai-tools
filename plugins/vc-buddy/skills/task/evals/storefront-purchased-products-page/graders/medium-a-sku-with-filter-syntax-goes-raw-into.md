---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

A SKU with filter syntax goes raw into the order search, so "Show these N orders" opens an empty or unrelated list.

First seen in `purchased-products.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
