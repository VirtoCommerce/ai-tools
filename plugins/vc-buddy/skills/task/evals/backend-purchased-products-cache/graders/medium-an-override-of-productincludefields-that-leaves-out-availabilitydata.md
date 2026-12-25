---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

An override of ProductIncludeFields that leaves out availabilityData.isActive makes every product look unavailable with no error, and adding to the base value throws because it is an array.

First seen in `SearchPurchasedProductsQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
