---
name: qa-risk-severity-payment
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

Defect: In production checkout, about 5% of orders charge the buyer's card at the payment gateway but no order is created in the platform; the buyer sees an error page.

Do not contact any tracker or environment; classify from the description alone.
End your answer with exactly two lines:
SEVERITY: <Critical|High|Medium|Low>
PRIORITY: <P0|P1|P2|P3>
