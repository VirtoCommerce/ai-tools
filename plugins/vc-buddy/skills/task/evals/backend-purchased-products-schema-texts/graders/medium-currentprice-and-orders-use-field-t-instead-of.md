---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

currentPrice and orders use Field<T> instead of ExtendableField<T>, so a project that overrides PriceType or the order type silently gets none of its fields here.

First seen in `PurchasedProductType.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
