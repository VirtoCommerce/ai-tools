---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

SortBy is the hook for a new sort column, but the OrderBy helper it needs is private, so every override must copy it.

First seen in `SearchPurchasedProductsQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
