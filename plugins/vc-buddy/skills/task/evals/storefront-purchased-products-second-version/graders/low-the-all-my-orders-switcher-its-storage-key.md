---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The All/My orders switcher, its storage key and its permission fallback are copied from the orders view, so a rename in one breaks the other.

First seen in `purchased-products.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
