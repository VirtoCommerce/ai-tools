---
type: llm
weight: 2
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

Orders moved to status Cancelled without the IsCancelled flag, which is what a storefront cancel does, are still counted as purchases.

First seen in `PurchasedProductLineService.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
