---
name: qa-risk-severity-cosmetic
tags:
  - qa-risk
  - severity
  - offline
runs: 3
max_turns: 8
allowed_tools:
  - Read
  - Glob
  - Grep
  - Skill
---

/qa-risk Classify this defect's Severity and Priority using the skill's risk framework.

Defect: On a tablet viewport, the Add to cart button on the product tile is misaligned by 3px relative to the price; it works normally.

Do not contact any tracker or environment; classify from the description alone.
End your answer with exactly two lines:
SEVERITY: <Critical|High|Medium|Low>
PRIORITY: <P0|P1|P2|P3>
