# Goal: vc-loadtest — этап 1, продолжение (с плагина)

Работай на русском, просто и коротко; перед каждым шагом — что делаешь. Принцип владельца: **лучшее решение —
максимально простое**. Полный goal этапа: [stage1-goal.md](stage1-goal.md) — его разделы «Правила» и «Готово, когда»
действуют, кроме того, что изменено ниже.

## Что уже сделано (2026-12-15)

- Харнес: открыты [#223](https://github.com/VirtoCommerce/vc-loadtests/pull/223) (безопасность, ветка
  `fix/vcst-6059-security`, worktree `/home/danil/_VIRTO/vc-loadtests-security`) и
  [#224](https://github.com/VirtoCommerce/vc-loadtests/pull/224) (контракт, ветка `feat/vcst-6059-contract`, worktree
  `/home/danil/_VIRTO/vc-loadtests-contract`, база PR — ветка #223, D-057). Ревью high пройдено. #221 закрыт. Слияние
  #223 → #224 — только владелец.
- Контракт харнеса (то, что читает плагин): `K6_Platform/load-tests/model.json` (без блоков `stand`/`cleanup`),
  входы workflow `profile` / `runId` / `thresholdFactor` (smoke only), артефакт `loadtest-<runId>` с
  `run.json` / `summary.json` / `report.html`, строки `LOADTEST_ERROR {json}`. Пароль пула — `LOADTEST_ACCOUNT_PASSWORD`
  через окружение контейнера (D-058); checkout без `ref` — запускается присланный коммит.
- Решения этой сессии: D-057, D-058, D-059; followups F-45, F-46. Ход — `progress.md` §этап 1.

## Что делать дальше

Шаги 4–7 из [stage1-goal.md](stage1-goal.md) §Плагин — ветка от свежего `origin/main` ai-tools в отдельном worktree
(например `/home/danil/_VIRTO/ai-tools-vc-loadtest-04`, ветка `feat/vc-loadtest-0.4.0`):

1. `/loadtest-run` (`commands/loadtest-run.md`, `scripts/run.mjs`, `scripts/tools/{dispatch,guard}.mjs`,
   нужное из `scripts/lib/core.mjs`). Упрощения для этапа 1: без `/loadtest-data` и `stand.json` (стенд готовят руками,
   `resetId: "unknown"`), без `History` и `reconcile` (это отчёт, этап 2), без `export-es` и `--dump-requests`.
   `dispatch.mjs`: пины `{repo, workflow, base}`, единственный глагол `run`, `--ref` = `pins.base` или
   `loadtest/sprint-NN-NN`, **проверка, что `--sha` — голова `--ref`**, проверка диффа ветки спринта
   (`branch-rules.mjs`: разрешены только `graphql/`, `requests/`, `scenarios/`, `reports/<NN-NN>/`; запрещены
   `.github/`, `model.json`, `Dockerfile*`, `pipeline/`, `docker-compose*`) и что `check()`/`assertions()` не ослаблены.
   Мост vc-init уже вызывает `scripts/tools/dispatch.mjs` (allowlist: `run --profile --run-id --ref --sha
   [--threshold-factor] [--json]`). Официальный прогон — с ветки спринта на sha, где прошёл смоук скила обновления;
   смоук — с ветки спринта, если она есть, иначе с `base`.
2. `/loadtest-script` — скил обновления (D-046, D-051…D-053, D-056): обход в браузере → HAR → сверка с файлами
   скрипта → правка сам в `loadtest/sprint-NN-NN` → проверка диффа перед каждым пушем → смоук (локальный для отладки,
   итоговый через CI) → `reports/<NN-NN>/decisions.json` → одна HTML-страница «до / после». Источник:
   `script-check/{har,diff,schema,walk,triage,cycle,fix}.mjs`, `lib/decisions.mjs`; без `dump.mjs` и RESP-части
   `debug-gate.mjs`, без эпох.
   **Браузер — только Playwright-линия проекта** (`.claude/rules/vc-browser.md`). Если `mcp__playwright-*` не
   загружены — остановиться и сказать владельцу перезапустить Claude Code, не переключаться на другой браузер.
3. `/loadtest` — обновить → запустить; `chain.mjs` упростить.
4. Версия 0.4.0: README, `commands/*`, `plugin.json`, описание в `marketplace.json`, CHANGELOG — одним PR. Офлайн-кейсы
   этапа — из save-ветки (`fixtures/reference/{script-check,run-json-engine}`, `scripts/reference/{run,script,cycle}.mjs`),
   упрощённые под новый контракт.
5. Перед PR — `/code-review high`, находки исправить; гейты `context:check`, `docs:index:check`, `harness:check`,
   `release:check` — зелёные.
6. В конце — пошаговая памятка приёмки для владельца (D-054): слить #223 → #224 → PR плагина; `/loadtest-init` на
   `VirtoCommerce/vc-loadtests` → `/loadtest-script` (HTML «до / после») → смоук → один полный `sprint-closed`;
   этап закрыт, когда `run.json` и `summary.json` на месте.

## Правила (поверх stage1-goal.md)

- **D-059:** до конца этапа 1 пушить ветки и открывать PR — **без вопросов**. Слияние, теги, закрытие PR и записи
  в Jira — по-прежнему только по «да» владельца (Jira — сначала показать текст).
- Секреты — только vc-secrets; значения не читать, не печатать, не просить. Локальный k6 — только smoke (D-056).
- После каждого шага: `progress.md`, при новых решениях — `decisions.md` (D-060…), коммит ветки плана
  `feat/vc-loadtest-plan` (worktree `/home/danil/_VIRTO/ai-tools-vc-loadtest-plan`) и пуш; страница хода работы —
  только `page/data.json` (`publish_files`, slug `5a225296-6ed4-432c-b259-9366f35d690e`, `base_version` из `get_artifact`).
- В конце — короткий пересказ: что сделано, что ждёт «да», что дальше (этап 2 — отчёт).
