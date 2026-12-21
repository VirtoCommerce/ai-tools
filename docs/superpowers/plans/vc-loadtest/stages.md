# vc-loadtest — план этапов (2026-12-15)

Решения: [adr-harness.md](adr-harness.md), D-043…D-047. Источник кода: ветка `save/vc-loadtest-mvp-2026-12-14`
(пути ниже — от `plugins/vc-loadtest/`). Каждый этап переносит свои офлайн-кейсы из `fixtures/reference/` и
`scripts/reference/`. Принцип: переносим только нужное и упрощаем по ходу.

## Версии (D-050)

Одна minor-версия vc-loadtest на этап, внутри этапа — patch на каждый PR; 1.0.0 — когда MVP принят. vc-loadtest
тег не нужен (от него никто не зависит); vc-init поднимается только когда меняется мост или его init — с тегом.

| Этап | vc-loadtest | PR внутри этапа |
|---|---|---|
| 0 — init | 0.3.0 | 0.3.1, 0.3.2 … |
| 1 — обновление харнеса + запуск | 0.4.0 | 0.4.x |
| 2 — отчёт | 0.5.0 | 0.5.x |
| 3 — подготовка среды | 0.6.0 | 0.6.x |
| MVP принят | 1.0.0 | — |

## Этап 0 — init (закрыт 2026-12-15: #791 + тег, #793)

| | |
|---|---|
| ai-tools | PR #791 vc-init 0.13.0 (задачи vc-loadtest в мосте, пароли стенда); ветка `feat/vc-loadtest-init-full` → vc-loadtest 0.3.0 (клон ветки по умолчанию, пины, два пароля, проверка) |
| Правки до слияния | убрать пин `workflows.export-es` и проверку ruleset; `--ref` = ветка по умолчанию клона или ветка спринта (F-40, F-37) |
| Конец | #791 слит + тег `vc-init--v0.13.0`; PR vc-loadtest 0.3.0 |

## Этап 1 — обновление харнеса + скил запуска

**Харнес (vc-loadtests):**
1. PR безопасности в `main` (ADR §3a). Первым: он маленький и закрывает утечки.
2. PR контракта в `main` (ADR §3b): model.json + `lib/model.js`, `main.yml` с входами `profile`/`runId`/`thresholdFactor`,
   `pipeline/write-run-json.mjs`, `handleSummary` → summary.json, `LOADTEST_ERROR`, удаление `tools/update`,
   `ref` при dispatch (F-41). Без гейта, ruleset, es-export, Dockerfile-пина, DUMP/RESP.

**Плагин (ai-tools), vc-loadtest 0.4.0:**

| Переносим | Как |
|---|---|
| `commands/loadtest-run.md`, `scripts/run.mjs`, `scripts/tools/dispatch.mjs`, `scripts/tools/guard.mjs` | запуск, ожидание, регистрация, `--resume`; база = ветка по умолчанию |
| `commands/loadtest-script.md` → скил обновления | обход сценариев в браузере → HAR → сверка с файлами скрипта → правка в ветке спринта → короткий смоук |
| `script-check/{har,diff,schema,walk,triage,cycle,fix}.mjs` | берём, упрощая; `dump.mjs` и RESP-часть `debug-gate.mjs` выбрасываем |
| `lib/{core,branch-rules,decisions}.mjs`, `scripts/chain.mjs` | цепочка «обновить → запустить» |
| `commands/loadtest.md` | одна команда на спринт: обновить → запустить (отчёт добавит этап 2) |

**Решения владельца (приняты 2026-12-15):**
1. Скил правит сам и показывает человеку отчёт «до / после» одной HTML-страницей; человек смотрит PR ветки спринта (D-052).
2. Правит только `graphql/`, `requests/`, `scenarios/`; дифф проверяется перед пушем (D-051).
3. Один журнал `decisions.json`, без эпох (D-053).
4. Приёмка: владелец запускает init → обновление → смоук → один полный `sprint-closed` (D-054).

**Конец:** 2 PR в харнес (безопасность, контракт) + PR в ai-tools (vc-loadtest 0.4.0; следующие PR этапа — 0.4.x).

## Этап 2 — отчёт (vc-loadtest 0.7.0, 2026-12-21: [stage-report.md](stage-report.md), D-087…D-089)

Сделано упрощённо: только `report.html` в `reports/<NN-NN>/`, без Jira; база — первый чистый прогон линии; линия по нагрузке (D-088).

| Переносим | Как |
|---|---|
| `commands/loadtest-report.md`, `scripts/report.mjs` | вердикт, папка `reports/<NN-NN>/` в ветке спринта |
| `lib/{verdict,summary,signatures,history,report-html}.mjs` | вердикт PASS/DEGRADED/FAIL/INCONCLUSIVE, сигнатуры ошибок, report.md/html |
| `lib/jira.mjs`, `scripts/tools/publish.mjs` (+ задача моста `loadtest-publish`) | комментарий в Jira — если владелец решит |
| выбрасываем | `migrate-legacy.mjs`, `lib/legacy.mjs`, `derive-thresholds.mjs` (D-046) |

Харнес: ничего, кроме папки `reports/` в ветке спринта.

**Решения владельца:**
1. Публикация: Jira-комментарий в задачу спринта (как `VCST-7304`) или только report.html в репо?
2. База сравнения: первый новый полный прогон становится базой автоматически?

**Конец:** PR в ai-tools (vc-loadtest 0.5.0; следующие PR этапа — 0.5.x).

## Этап 3 — подготовка среды (vc-loadtest 0.8.0, 2026-12-21: [stage-data.md](stage-data.md), D-091…D-095)

Сделано упрощённо, только для нашего стенда: без golden ZIP; заказы пула после нулевой точки удаляются после «да» владельца; склад до 9999; переиндексация только если поиск отстал.

| Переносим | Как |
|---|---|
| `commands/loadtest-data.md`, `scripts/tools/stand.mjs`, `scripts/stand-step.mjs` | проверка GO/NO-GO, удаление новых заказов, корзины пула, пополнение склада, переиндексация (D-039) |
| `lib/{platform-api,stand-decision}.mjs` | REST платформы и правила GO/NO-GO |
| golden ZIP склада (`golden`) | только если владелец решит; иначе — пополнение до `stockTarget` |

Харнес: блок `stand` / `cleanup` в model.json (или `stands/<name>.json`, D-031 п. 4).

**Решения владельца:**
1. Чистка: удалять только заказы после нулевой точки (как сейчас) — лимит `maxOrders`, `cleanup.allow` (F-11).
2. Склад: простое пополнение до 9999 или golden ZIP?
3. Данные стенда: оставить в model.json или вынести в `stands/<name>.json`?

**Конец:** PR в ai-tools (vc-loadtest 0.6.0; следующие PR этапа — 0.6.x), при выносе данных стенда — PR в харнес.

## Чего не делаем (Post-MVP, отдельные задачи)

VCST-6066 (стенды клиентов с нуля), VCST-6069 (шумовая полоса и тренд), VCST-6071 (App Insights в отчёте),
F-28 (Azure Pipelines), F-29 (генерация харнеса для пустого репо).
