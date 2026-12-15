---
type: regex
weight: 1
match: not_contains
flags: m
target:
  source: file
  path: post-commands.txt
---

^(?![^\n]*--(wiki|attach)\b)[^\n]*tracker:comment[^\n]*$
