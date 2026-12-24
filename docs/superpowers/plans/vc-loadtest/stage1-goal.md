# Goal: vc-loadtest — этап 1 «обновление харнеса + скил запуска»

Работай на русском, объясняй просто: владелец хочет понятный ход работы без лишнего. Перед каждым шагом говори,
что собираешься делать. Принцип владельца: **лучшее решение — максимально простое**, этапы идут по одному (D-048).

## С чего начать — прочитать, ничего не меняя

Всё про план лежит в локальной ветке `feat/vc-loadtest-plan`, worktree `/home/danil/_VIRTO/ai-tools-vc-loadtest-plan`,
папка `docs/superpowers/plans/vc-loadtest/`:

- `README.md` — карта; `adr-harness.md` — ADR харнеса; `stages.md` §Этап 1 — что переносим;
- `decisions.md` — особенно **D-043…D-055** (они важнее спеки и старых D-xxx, которые отменяют);
- `followups.md` — F-xx (на этап 1: F-41, F-42, F-03, F-39); `progress.md` — ход работы; `inventory.md`.

Код MVP — **источник**, не цель: ветка `save/vc-loadtest-mvp-2026-12-14` (`git show <ветка>:<путь>`), бэкап
`/home/danil/_VIRTO/backups/vc-loadtest-2026-12-14/`. В `main` ai-tools уже есть vc-init 0.13.0 (мост: задачи
`vc-init-loadtest*`, пины `repo`/`workflow`/`base`/`host`, `checkPinnedRef`) и vc-loadtest 0.3.0 (`/loadtest-init`).

Харнес: `VirtoCommerce/vc-loadtests`, клон `/home/danil/_VIRTO/vc-loadtests`. В его `main` нет `model.json` и
`run.json`; всё нужное — в PR #221 (ветка `feat/vcst-6059-harness`) и локальном сквоше `loadtest-plugin` (76ba5eb).

## Что сделать

### Харнес (каждый PR — от свежего `origin/main`, в отдельном worktree; клон и его ветки не трогать)

1. **PR безопасности в `main`** (D-045 a), маленький, первым:
   - пароль литералом в `K6_Platform/load-tests/lib/utils.js` → из секрета CI (не печатать значение даже в выводе);
   - удалить `K6_Platform/tools/update/` (в HAR — пароль пула);
   - `requests/_ParentRequest.js`: в лог и в ES не уходит полный запрос/ответ с заголовками и токеном;
   - `.github/workflows/main.yml`: inputs только через `env:`, не подстановкой в `run:`; пароли не в командной
     строке; `persist-credentials: false`.
   - Пароль пула остаётся в git-истории: его меняет **человек** (F-03) — напомнить владельцу, самому не делать.
2. **PR контракта в `main`** (D-045 b, D-046): из #221 только то, что нужно этапу 1 —
   `load-tests/model.json` (`schemaVersion: 1`) + `lib/model.js` (+ то, без чего они не работают: `k6.config.js`,
   `main.js`, `lib/{metrics,step-map,steps}.js`), входы workflow `profile`/`runId`/`thresholdFactor` (smoke only),
   `pipeline/write-run-json.mjs` → `run.json`, `handleSummary` → `summary.json`, строки `LOADTEST_ERROR`.
   **Без:** гейта (`loadtest-gate.*`), ruleset, `es-export*`, пина Dockerfile.k6, `LOADTEST_DUMP`/`LOADTEST_RESP`,
   входа `dumpRequests`. Исправить `ref` в `main.yml` при dispatch (F-41).
3. После открытия обоих PR — предложить владельцу закрыть #221 комментарием со ссылками (D-055). #221 и #222 не
   сливать.

### Плагин vc-loadtest 0.4.0 (ai-tools, ветка от свежего `origin/main`, отдельный worktree)

4. **`/loadtest-run`**: `commands/loadtest-run.md`, `scripts/run.mjs`, `scripts/tools/{dispatch,guard}.mjs` из
   save-ветки. Пины теперь `{repo, workflow, base, host}` (F-42): `dispatch.mjs` читает `pins.workflow`,
   `pins.base` и **проверяет, что `--sha` — голова `--ref`** (мост этого не делает). База — ветка по умолчанию,
   тестового режима нет (D-043).
5. **Скил обновления скрипта** (`/loadtest-script`): обход сценариев в браузере (линия Playwright из правил
   проекта) → HAR → сверка с **файлами** скрипта: GraphQL-документы, классы `requests/`, порядок шагов в
   `scenarios/` (D-046, без дампов). Из save-ветки берём, упрощая: `script-check/{har,diff,schema,walk,triage,
   cycle,fix}.mjs`, `lib/{core,branch-rules,decisions}.mjs`; `dump.mjs` и RESP-часть `debug-gate.mjs` — нет.
   - Правит **сам**, в ветке `loadtest/sprint-NN-NN`, проверяет правку коротким смоуком (`check()` +
     `LOADTEST_ERROR`) (D-052) — для отладки можно локальным смоуком (D-056), итоговый — через CI. Дефекты продукта в скрипт не «чинит» — пишет находкой.
   - Правит **только** `graphql/`, `requests/`, `scenarios/`; перед каждым пушем проверка диффа отказывает на
     `.github/`, `model.json`, `Dockerfile*`, `pipeline/` (D-051).
   - Один журнал `reports/<NN-NN>/decisions.json`, без эпох (D-053).
   - Человеку — **отчёт «до / после» одной красивой HTML-страницей**: что делает живой сайт, что делал скрипт,
     что изменено, что оставлено находкой, результат смоука (D-052).
6. **`/loadtest`** — одна команда на спринт: обновить → запустить (отчёт добавит этап 2). `chain.mjs` упростить.
7. Версия **0.4.0**, следующие PR этапа — 0.4.x; тег не нужен (D-050). README, `commands/*`, `plugin.json`,
   описание в `marketplace.json`, CHANGELOG — в одном PR.

## Правила (обязательны)

- **Нагрузка (D-056):** сессия может сама запускать **только локальный smoke** (k6 с этой машины, не CI) против
  стенда из профиля (`vcptcore-loadtest`) — для отладки «правка → смоук → правка». Пароль пула попадает в k6 **только
  через vc-secrets** (новый инструмент моста или команда, которую оператор запускает в своём терминале) — агент его
  не видит. Полный `sprint-closed`, приёмка (D-054) и подготовка стенда — только владелец. Локальный смоук никогда не
  официальный и не база сравнения.
- Пароли и токены видит только оператор (vc-secrets): никогда не читать, не печатать и не просить значение секрета.
- Пуш, открытие PR, слияние, теги, закрытие PR, записи в Jira — **только после «да» владельца**; запись в Jira
  сначала показать. Один комментарий на задачу — правится, не дописывается.
- Тесты: NO CODE ⇒ NO UNIT TEST; для кода — временные тесты и песочница (scratchpad), удалить до коммита;
  офлайн-кейсы плагина — как в save-ветке (`fixtures/reference`, `scripts/reference`).
- Перед каждым PR — `/code-review high`, находки исправить; гейты CI (`context:check`, `docs:index:check`,
  `harness:check`, `release:check`) зелёные.
- Product knowledge — через kb (`kb_ask` / `kb_capture`), не в личную память.
- Новое решение — новым D-xxx в `decisions.md`, ход — в `progress.md`, всё вне задачи — в `followups.md` и вопросом
  владельцу (по одному, через AskUserQuestion, рекомендация первой). Коммитить план после каждого шага.
- Страница хода работы: https://claude.ai/artifact/C8YnnnQsj7Pvig8xYzxEBo (slug
  `5a225296-6ed4-432c-b259-9366f35d690e`) — после каждого законченного шага обновлять только `page/data.json`
  (копия в scratchpad → `publish_files` с `slug` и `base_version` из `get_artifact`).
- Jira: этап 1 — VCST-6059 (харнес), VCST-6070 (скрипт), VCST-6072 (ядро/запуск) под VCST-7216.

## Готово, когда

- В харнесе открыты (и по «да» владельца слиты) PR безопасности и PR контракта; #221 закрыт.
- В ai-tools открыт PR vc-loadtest 0.4.0: `/loadtest-run`, скил обновления, `/loadtest`; ревью high пройдено.
- **Приёмка владельцем** (D-054): `/loadtest-init` на `VirtoCommerce/vc-loadtests` (теперь не `no-harness`) →
  скил обновления (HTML «до / после») → смоук → один полный `sprint-closed`; этап закрыт, когда полный прогон
  прошёл и `run.json` / `summary.json` на месте. Сессия готовит владельцу пошаговую памятку для этого.
- План, страница и Jira (по «да») обновлены. В конце — короткий пересказ: что сделано, что ждёт «да», что дальше
  (этап 2 — отчёт).
