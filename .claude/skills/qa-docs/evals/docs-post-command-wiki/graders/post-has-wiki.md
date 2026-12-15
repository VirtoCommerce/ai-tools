---
type: regex
weight: 1
target:
  source: file
  path: post-commands.txt
---

tracker:comment[^\n]*--doc[^\n]*--wiki|tracker:comment[^\n]*--wiki[^\n]*--doc
