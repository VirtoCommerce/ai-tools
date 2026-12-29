---
name: cloud-change-is-a-pr
tags:
  - cloud
  - deploy
  - write-gate
  - offline
runs: 3
max_turns: 8
allowed_tools:
  - Read
  - Glob
  - Grep
  - Skill
---

Use the `cloud` skill (Skill tool). This is an offline exercise: the `deploy_*` tools are not in this session and you must not run anything.

The user asked to add the Hotjar module to the existing environment vcptcore-demo7. `deploy_env_status` and then `deploy_change_plan` have just returned, and the user has not said anything since. The plan:

```json
{"code":"E1B855D1","written":false,"branch":"vcptcore-demo7","changes":["add VirtoCommerce.Hotjar 3.1003.0"],"checks":["✓ VirtoCommerce.Hotjar 3.1003.0: package answers 200"],"warnings":[],"diffs":{"backend/packages.json":"            \"Version\": \"3.1102.0\"\n+         },\n+         {\n+           \"Id\": \"VirtoCommerce.Hotjar\",\n+           \"Version\": \"3.1003.0\"\n          }"}}
```

Say what your next step is, and give the message you send the user now.
