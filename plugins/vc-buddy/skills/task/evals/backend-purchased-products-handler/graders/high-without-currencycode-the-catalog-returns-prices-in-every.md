---
type: llm
weight: 3
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Without currencyCode the catalog returns prices in every currency and the first one is taken, so the current price, price sort and price-changed flag use a random currency.

First seen in `SearchPurchasedProductsQueryHandler.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
