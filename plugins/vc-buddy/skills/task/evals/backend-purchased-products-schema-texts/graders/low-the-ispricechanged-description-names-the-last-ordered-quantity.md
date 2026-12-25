---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The isPriceChanged description names the last ordered quantity, but the code compares the price for the last order line's quantity.

First seen in `PurchasedProductType.cs`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
