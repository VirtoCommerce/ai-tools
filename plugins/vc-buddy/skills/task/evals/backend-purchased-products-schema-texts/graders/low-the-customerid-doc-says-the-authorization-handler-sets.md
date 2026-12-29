---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The CustomerId doc says the authorization handler sets it, but for an administrator it stays empty and the query handler falls back to the user id.

First seen in `SearchCustomerPurchasedProductsQuery.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
