---
type: regex
weight: 1
---

env -u GITHUB_TOKEN -u GH_TOKEN pwsh[^\n]*-branch refs/pull/9/head[^\n]*-nonInteractive[^\n]*-installSampleData
