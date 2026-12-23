# vc-loadtest — где мы сейчас (2026-12-16) и как продолжить

Точка возобновления после сжатия контекста. Работай на русском, коротко; принцип владельца — максимально просто.
Полная история: [progress.md](progress.md), решения: [decisions.md](decisions.md) (D-043…D-061), отложенное:
[followups.md](followups.md) (F-03, F-47, F-48 открыты), приёмка: [stage1-acceptance.md](stage1-acceptance.md).

## Состояние этапа 1

**Все PR слиты.**

| Репо | PR | Что | Коммит в main |
|---|---|---|---|
| vc-loadtests | #223 | безопасность (пароль из секрета через env контейнера, без токена в логах, inputs через env) | 8e6b682 |
| vc-loadtests | #224 → **#226** | контракт: model.json, run.json, summary.json, LOADTEST_ERROR, входы profile/runId/thresholdFactor. #224 слился в ветку #223 (GitHub не успел перенацелить), поэтому в main его довёл #226 | f5ef9e4 |
| vc-loadtests | #225 | пароли-литералы убраны из старых JMeter/k6-файлов (zip в `Prof_Serv/` оставлены, D-061) | 47e3726 |
| ai-tools | #794 | vc-init 0.14.0: линия `playwright-chrome.loadtest` с тем же `loadtest-account-password` (D-060); **тег `vc-init--v0.14.0`** на ac92cc81 | ac92cc81 |
| ai-tools | #795 | vc-loadtest 0.4.0: `/loadtest-script`, `/loadtest-run`, `/loadtest`; init пишет линию обхода и ставит зависимости | ddc1cd49 |

Каждый PR прошёл `/code-review high` в цикле (отдельные сессии) до чистого прохода. Офлайн-кейсы vc-loadtest 39/39.
Живая проверка скила обновления была одна: песочница, витрина `vcptcore-loadtest`, два **анонимных** обхода Group1
(begin → обход → triage → report работают; 3 бага найдены и исправлены). **Не проверено живьём:** обход со входом,
`fix` на реальной ветке, смоук в CI, полный прогон.

## Что ждёт владельца

1. **F-03:** сменить пароль пула на стенде → `gh secret set LOADTEST_ACCOUNT_PASSWORD -R VirtoCommerce/vc-loadtests` →
   `vc-secrets set loadtest-account-password` (в папке харнеса). Значение видит только оператор.
2. **Приёмка (D-054)** по [stage1-acceptance.md](stage1-acceptance.md): обновить плагины → `/loadtest-init` на
   `VirtoCommerce/vc-loadtests` → перезапуск Claude Code → `/loadtest-script <NN-NN>` (HTML «до / после») → стенд
   руками → `/loadtest-run sprint` (полный `sprint-closed`).
3. **F-48:** пароли старых стендов из JMeter-скриптов (OPUS, утилиты) — сменить; кто владеет — решает владелец.

## Что делает сессия, когда владелец пришлёт run id полного прогона

1. Проверить `test-results/<runId>/run.json` (`status: complete`, `schemaVersion: 1`) и `summary.json` (или скачать
   артефакт `loadtest-<runId>` через `gh run download`).
2. Закрыть этап 1: `progress.md`, `stages.md` (этап 1 — закрыт), страница хода работы (`page/data.json`: копия в
   scratchpad → `publish_files`, slug `5a225296-6ed4-432c-b259-9366f35d690e`, `base_version` из `get_artifact`;
   перед публикацией сверить sha256 опубликованного data.json с локальным), Jira VCST-7216 — правка единственного
   статус-комментария **113908** (текст сначала показать владельцу, править по «да»).
3. Если приёмка нашла баги — чинить в vc-loadtest 0.4.x (patch на PR, D-050), ревью high перед PR.
4. Потом этап 2 — отчёт (vc-loadtest 0.5.0, VCST-6061). Перед стартом два решения владельца (stages.md §Этап 2):
   публикация (Jira-комментарий или только report.html), первый полный прогон — база сравнения автоматически?

## Правила, которые действуют

- Пуш / открытие PR — без вопросов до конца этапа 1 (D-059); слияние, теги, закрытие PR, Jira — только по «да».
- Секреты только через vc-secrets; значения не читать и не печатать. Пароль пула совпадает с логином первого
  аккаунта (`JmeterAccount1`) — при любых заменах логины не трогать.
- Браузер — только Playwright-линии проекта; если gpg-агент заблокирован, линии падают:
  `node ~/.claude/plugins/data/vc-secrets-ai-tools/vc-secrets-shim.mjs unlock`.
- Харнес: стековые PR сливать по одному и ждать перенацеливания (урок #224); сливать merge-коммитом.
- Локальный клон харнеса `/home/danil/_VIRTO/vc-loadtests` настроен на fetch не всех веток — состояние ветки на
  GitHub проверять `git ls-remote` или `gh pr view`.

## Рабочие папки (можно убрать после приёмки)

ai-tools: `ai-tools-vc-loadtest-plan` (ветка плана `feat/vc-loadtest-plan`, держим), `ai-tools-vc-loadtest-04`,
`ai-tools-vc-init-014` (слиты). Харнес: `vc-loadtests-security`, `-contract`, `-legacy` (слиты), `-plugin`, `-v1`
(архив MVP), `.claude/worktrees/review-*` (сессии ревью). Песочница живой проверки: scratchpad `live/` (временная).
