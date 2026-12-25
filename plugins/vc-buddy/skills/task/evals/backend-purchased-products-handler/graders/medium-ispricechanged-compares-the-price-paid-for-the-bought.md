---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

isPriceChanged compares the price paid for the bought quantity with the price for the lowest quantity, so a product bought at a volume price shows 'price changed' forever.

First seen in `SearchPurchasedProductsQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
