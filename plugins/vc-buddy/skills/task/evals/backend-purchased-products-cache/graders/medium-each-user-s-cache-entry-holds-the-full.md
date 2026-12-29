---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Each user's cache entry holds the full catalog product of every purchased product, about 1.3 MB per member of a large organization, although only price, stock and brand are read.

First seen in `SearchPurchasedProductsQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
