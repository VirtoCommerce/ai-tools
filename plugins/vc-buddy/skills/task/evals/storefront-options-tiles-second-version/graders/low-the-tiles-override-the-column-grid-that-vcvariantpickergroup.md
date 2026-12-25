---
type: llm
weight: 1
focus:
  source: file
  path: findings.md
---
The text is a list of code review findings. PASS if at least one of them reports this defect:

The tiles override the column grid that VcVariantPickerGroup sets itself, so the layout rests on cascade order and not on a kit token.

First seen in `options-tiles.vue`. The finding must name the same cause; wording, severity and line may differ, and
a finding about another problem in the same place does not count. FAIL otherwise.
