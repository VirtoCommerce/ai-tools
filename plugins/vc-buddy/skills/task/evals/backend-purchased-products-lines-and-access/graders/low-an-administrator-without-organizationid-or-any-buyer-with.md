---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

An administrator without organizationId, or any buyer with an empty storeId, gets an unhandled ArgumentException instead of a validation error.

First seen in `PurchasedProductLineService.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
