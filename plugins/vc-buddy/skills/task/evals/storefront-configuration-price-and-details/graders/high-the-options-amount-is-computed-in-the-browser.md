---
type: llm
weight: 3
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The options amount is computed in the browser as total minus base, so the shopper sees a money figure the backend never returned.

First seen in `configuration-price-breakdown.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
