# vc-loadtest — план и ход работы

- Ход реализации (артефакт, приватный): https://claude.ai/artifact/C8YnnnQsj7Pvig8xYzxEBo
  (slug `5a225296-6ed4-432c-b259-9366f35d690e`). Источник страницы — `page/index.html` + `page/data.json`.
  После каждого законченного этапа правится только `page/data.json` и публикуется заново (`edit_version` с `path: data.json`).
- **Где мы сейчас и как продолжить: [stage1-resume.md](stage1-resume.md)**
- Этап 1 — goal-промт для новой сессии: [stage1-goal.md](stage1-goal.md) · приёмка: [stage1-acceptance.md](stage1-acceptance.md)
- ADR харнеса: [adr-harness.md](adr-harness.md) · этапы: [stages.md](stages.md) · инвентарь: [inventory.md](inventory.md)
- Журналы: [decisions.md](decisions.md) (D-xxx) · [progress.md](progress.md) · [followups.md](followups.md) (F-xx)
- Учебный прогон «устаревший скрипт» (проверка правок `/loadtest-script` без стенда): [drill/README.md](drill/README.md)
- Спека MVP (местами устарела, ADR важнее): `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md`
- Код MVP: ветка `save/vc-loadtest-mvp-2026-12-14`; бэкап `/home/danil/_VIRTO/backups/vc-loadtest-2026-12-14/`
