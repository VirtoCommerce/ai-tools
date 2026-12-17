---
name: remote-platform-from-source
tags:
  - remote
  - prompt-composition
  - offline
runs: 3
max_turns: 10
allowed_tools:
  - Read
  - Glob
  - Grep
  - Skill
---

Use the `remote` skill (Skill tool) to compose the routine prompt for this routine. Do not call /schedule or any other tool that schedules, and do not run anything.

- Module repository: VirtoCommerce/vc-module-catalog, its default branch
- Module id: VirtoCommerce.Catalog
- Web project path: src/VirtoCommerce.CatalogModule.Web
- Module set: the manifest https://raw.githubusercontent.com/example/deploy/main/backend/packages.json (its PlatformVersion is 3.1001.0)
- Configuration: the platform from source, with the module from source
- Services: the task needs no storefront, no Elasticsearch and no Kibana
- Task: check that the platform's /health answers 200 and the module is loaded

Answer with the complete routine prompt in one ```text block, every slot filled.
