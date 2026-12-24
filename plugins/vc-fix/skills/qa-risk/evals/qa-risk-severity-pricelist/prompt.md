---
name: qa-risk-severity-pricelist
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

Defect: In the Admin SPA, saving a new price list fails with HTTP 500 for every administrator; there is no other way to create a price list.

Do not contact any tracker or environment; classify from the description alone.
End your answer with exactly two lines:
SEVERITY: <Critical|High|Medium|Low>
PRIORITY: <P0|P1|P2|P3>
