---
type: regex
weight: 1
target:
  source: file
  path: findings.md
flags: m
---
^(- \[(high|medium|low)\] \S|No findings)
