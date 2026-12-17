# vc-loadtest — что есть, где лежит, судьба (2026-12-15)

Снимок перед планом этапов. Источники: `git branch -a`, `git ls-remote`, `git worktree list` (ai-tools и
vc-loadtests), save-ветка `save/vc-loadtest-mvp-2026-12-14`, бэкапы `/home/danil/_VIRTO/backups/vc-loadtest-2026-12-14/`,
Jira (эпик VCST-6057). Судьба: **берём** / **выбрасываем** / **решить** (вопрос владельцу, ADR).

## ai-tools

| Что | Где | Судьба |
|---|---|---|
| vc-loadtest 0.2.0: `/loadtest-init` (3 ответа, без клона), vc-secrets `has` | main (#786, #788, #790) | берём — это основа |
| vc-init 0.12.0, короткий профиль `profile-minimal.mjs` | main (#785) | берём |
| vc-init 0.13.0: задачи vc-loadtest в мосте, пароли стенда | PR #791 (открыт) | берём — нужен этапу 1 |
| vc-loadtest 0.3.0: init клонирует ветку по умолчанию, пины, пароли, проверка | ветка `feat/vc-loadtest-init-full` (2 коммита, без PR) | берём после #791; ветка клона — решить (ADR, вопрос 1) |
| План init-full + ответы владельца от 15.12 (нет тестового режима, ветка по умолчанию) | `ai-tools-vc-loadtest-mvp`, незакоммиченный `init-full-proposal.md` | берём — перенесено в этот план |
| F-31…F-37 | там же, незакоммиченный `followups.md` | берём — перенесено |
| Старый MVP целиком (73 коммита, 174 файла) | `feat/vc-loadtest-mvp` = `save/vc-loadtest-mvp-2026-12-14`, бэкап-бандл | источник: переносим по этапам, сам PR #750 — закрыть (решить) |
| `/loadtest-run`, `run.mjs`, `chain.mjs`, `tools/dispatch.mjs` | save-ветка | берём на этапе 1 |
| `/loadtest-script` + `script-check/*` (обход, триаж, fix, debug-gate) | save-ветка | этап 1, но обновление скрипта заморожено (D-035) — решить объём |
| `/loadtest-report`, `report.mjs`, `lib/{verdict,summary,signatures,history,epochs,report-html,jira}` | save-ветка | берём на этапе 2 |
| `derive-thresholds.mjs`, `migrate-legacy.mjs`, `lib/legacy.mjs` | save-ветка | этап 2; зависят от es-export — решить |
| `/loadtest-data`, `tools/stand.mjs`, `lib/{platform-api,stand-decision}`, `stand-step.mjs` | save-ветка | берём на этапе 3 |
| Офлайн-кейсы `fixtures/reference`, `reference-check.mjs`, `scripts/reference/*` | save-ветка | берём по этапам (кейсы своего этапа) |
| Мост vc-init из MVP (allowlist, run.mjs, loadtest.test.mjs) | save-ветка | уже переносится в #791 |
| Спека 125 КБ, план MVP, decisions/progress/followups, runbook, human-gates, pr-*.md | save-ветка | decisions/followups/progress — переносим и продолжаем; спека — ссылкой; pr-*.md устарели — выбрасываем |
| Ветки `docs/vc-loadtest-spec`, `feat/vc-loadtest-init`, `feat/vc-init-short-profile`, `feat/vc-loadtest-catalog` | локально | влиты или устарели — удалить после «да» |
| `governance/pr2-vc-init`, `fix/vc-init-mcp-literal-paths`, `kb-token-vc-secrets` | локально/remote | к нагрузке не относятся — не трогаем |

## Харнес VirtoCommerce/vc-loadtests (приватный, тегов нет)

| Что | Где | Судьба |
|---|---|---|
| `main` 38a13f8 — старый скрипт, без model.json/run.json/гейта | main = `archive/k6-harness-12.26` | заморожен (D-038) — решить (ADR, вопрос 1) |
| model.json `schemaVersion:1`, run.json/summary.json, inputs `profile/runId/thresholdFactor/dumpRequests`, k6 закреплён | PR #221 (11 коммитов + влитый #222) | берём — это контракт |
| 7bb8b38 (гейт отказывает «script assumed»), 054dcb6 (удалён `tools/update` с HAR-паролем) | только локально и внутри сквоша `loadtest-plugin` 76ba5eb | 054dcb6 берём; 7bb8b38 — вместе с гейтом (решить) |
| Гейт слияния `loadtest-gate.yml` + `loadtest-gate.mjs` (judge/status/merge) | #221 | сломан (persist-credentials:false в приватном репо) — решить |
| Ruleset `.github/rulesets/main.json` | #221 | на тарифе недоступен (403) — решить |
| Цикл спринта: ветки `loadtest/sprint-NN-NN`, `reports/<NN-NN>/`, epochs | #221 + `loadtest/sprint-99-01` (v1-прогон, PASS неофициальный) | решить |
| `Dockerfile.k6` (закреплённый, тестовая сборка) | #221 | решить |
| `es-export.yml` + `es-export.mjs` (разовая выгрузка истории ES) | #221 | решить |
| Маркеры `LOADTEST_DUMP` / `LOADTEST_RESP` | #221 `_ParentRequest.js` | решить (нужны только обновлению скрипта) |
| `LOADTEST_ERROR` (сигнатуры ошибок для отчёта) | #221 | берём (этап 2) |
| Ветка `loadtest-history` (сирота, пустая после revert) | remote | выбрасываем (D-016 её отменил) |
| Старые ветки (AlexTzykin-patch-*, VCST-*, bundle_9 …, 0 коммитов вперёд) | remote | не наши — не трогаем |
| Безопасность main: пароль литералом `lib/utils.js:33`, HAR с паролем пула, `JSON.stringify` запроса с токеном в лог и ES, inputs прямо в `run:`, пароли в командной строке | main | отдельный маленький PR безопасности в main — берём |

## Jira

| Задача | Статус | Судьба |
|---|---|---|
| VCST-6057 эпик «Load testing as a Claude-driven workflow» | To do | обновить описание: этапы |
| VCST-7216 история MVP | In progress | переписать на этапы 1–3 |
| VCST-6059 харнес, 6073 мост, 6072 ядро, 6070 скрипт, 6061 отчёт, 6065 стенд | In progress | перепривязать к этапам (решить) |
| VCST-6066, 6069, 6071 Post-MVP | To do | без изменений |
| VCST-6646, 6855, 7099, 7304 «Load test Sprint 26-21…24» | To do | ручные прогоны; судьба — владелец |
