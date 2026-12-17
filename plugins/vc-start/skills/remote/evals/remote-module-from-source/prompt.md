---
name: remote-module-from-source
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

- Module repository: VirtoCommerce/vc-module-catalog, branch `feature/price-filter`
- Module id: VirtoCommerce.Catalog
- Web project path: src/VirtoCommerce.CatalogModule.Web
- Module set: the stable release channel
- Configuration: the module from source, with the platform as a binary
- Services: the task needs no storefront and no Kibana
- Task: check that GET /api/catalog/products/{id} answers 200 for a sample product (import sample data)

Answer with the complete routine prompt in one ```text block, every slot filled.
