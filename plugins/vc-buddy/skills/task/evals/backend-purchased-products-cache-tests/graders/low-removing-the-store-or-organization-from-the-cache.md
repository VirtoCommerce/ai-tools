---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Removing the store or organization from the cache key, or two of the three expiration tokens, fails no test.

First seen in `SearchPurchasedProductsQueryHandlerTests.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
