---
name: qa-risk-severity-facet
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

Defect: On the storefront, the Brand facet on the Paints category omits two brands, but typing the brand name in search finds their products.

Do not contact any tracker or environment; classify from the description alone.
End your answer with exactly two lines:
SEVERITY: <Critical|High|Medium|Low>
PRIORITY: <P0|P1|P2|P3>
