# vc-loadtest MVP — к чему вернуться

Рабочий список отложенных вопросов. Новый пункт — вниз; закрытый — перенести в «Закрыто» с датой и чем закрыт.
Полные формулировки гейтов: `human-gates.md`; порядок приёмки: `acceptance-runbook.md`.

## Открыто

| # | Вопрос | Почему отложено | Что сделать, чтобы закрыть | Кто |
|---|---|---|---|---|
| F-01 | Версионная копия образа k6 (G-04) и возврат имени по умолчанию | гостевой Azure-доступ отключён (AADSTS500571); 2026-12-08 решено временно гонять на `k6-elasticsearch.tar` | DevOps: в `k6containerimage` / `k6-image` скопировать `k6-elasticsearch.tar` → `k6-elasticsearch-v1.3.0-es0.3.0.tar`, ничего не перезаписывая. Проверка без входа: `curl -sI …/k6-image/k6-elasticsearch-v1.3.0-es0.3.0.tar` → 200. Затем в vc-loadtests вернуть `default` у `k6ImageName` в `.github/workflows/main.yml` и абзац в `K6_Platform/README.md` («The k6 engine»). sha256 нового файла должен совпасть с `3a5d76a355bb93243018b75db9dd4a8bbbf5efe231e4ce7cb63ae076f2882b3e` | DevOps → мы |
| F-02 | Отдельный CI-аккаунт стенда только на чтение (G-06) | 2026-12-08 решено отложить секреты; текущие `PLATFORM_USER_NAME/PASSWORD` (год назад) рабочие, вероятно admin | платформенный пользователь с одним правом на чтение `/api/platform/diagnostics/systeminfo` (право проверить запросом, ждём 200), затем `gh secret set PLATFORM_USER_NAME` / `PLATFORM_USER_PASSWORD -R VirtoCommerce/vc-loadtests` | вы |
| F-03 | Смена пароля пула JmeterAccount (G-07) | отложено вместе с секретами | старый пароль лежит в git-истории vc-loadtests: сменить на стенде, обновить `LOADTEST_ACCOUNT_PASSWORD` (`gh secret set`) и `vc-secrets set loadtest-account-password` | вы |
| F-04 | Подзадачи VCST-7216 → In review | 2026-12-08: «пока не надо» | после решения — переход «Go to review» для VCST-6059, 6073, 6072, 6065, 6070, 6061 | по вашей команде |
| F-05 | Предупреждение GitHub: Node.js 20 deprecated в `actions/checkout@v4`, `setup-node@v4`, `upload-artifact@v4` | не блокирует, раннер сам поднимает Node 24 | обновить версии actions в `main.yml` и `es-export.yml` отдельным PR | мы |
| F-06 | Тестовый режим плагина (запуск не с `main`, bridge из рабочей копии, D-009) | 2026-12-08: не мержить PR #221 и не релизить vc-init, пока проверяем флоу | после мержа PR #221 и релиза vc-init 0.12.0: повторить `/loadtest-init apply` без `--ref` и без `--shim`, вернуть `VC_RUN` в `.claude/settings.local.json` клона харнесса на установленный shim, `vc-secrets trust`; прогоны тестового режима в тренд не попадают — это ожидаемо | мы |
| F-07 | Плагин не появлялся через `claude --plugin-dir` («Unknown command: /loadtest-init») | 2026-12-08, причина найдена по `--debug-file`: у `vc-loadtest` `"defaultEnabled": false` — загруженный плагин остаётся выключенным; зависимость `vc-init` тут ни при чём (`--plugin-dir` vc-init перекрывает установленный). Обход: `--settings '{"enabledPlugins":{"vc-loadtest@inline":true}}'` → 6 команд загружены | решить, оставлять ли `defaultEnabled: false` (тогда в README строка про `/plugin enable vc-loadtest` после установки) | мы |
| F-08 | Косметика комментария отчёта (smoke `lt-smoke-20261208-122809Z-1cb3`) | не влияет на вердикт | в таблице «Conditions» колонка k6 содержит многострочный `k6 version` со списком расширений — оставить одну строку версии; в «Operations» строки операций с 0 сэмплов (не вызывались в этом профиле) — скрыть или пометить «not exercised» | мы |
| F-11 | Стенд: 7079 старых заказов группы 3 и чистка | 2026-12-08, владелец: существующие заказы — нулевая точка (`stand.ordersBaselineAt` 2026-12-08T12:53:04Z в model.json), чистку решим позже | решить `cleanup.allow` и `maxOrders` (O-03); до тех пор `cleanup` удаляет только заказы после нулевой точки | владелец |
| F-12 | Редактор вывода маскирует пароль пула и в именах аккаунтов | 2026-12-08: маска сработала на части логина — значит, пароль совпадает с куском имени аккаунта (слабый, и маска его подсказывает) | закрывается сменой пароля в F-03 | вы |
| F-13 | Браузерная линия харнесса не пишет HAR, а `/loadtest-script` без HAR не может сравнить запросы | 2026-12-08: vc-init добавляет `--config` с `recordHar` только если в проекте уже есть `config/mcp-playwright-<lane>.config.json` (`preferProjectPlaywrightConfig`); в харнессе его не было. Обход: локальный `vc-loadtests/config/mcp-playwright-chrome.config.json` (в `.gitignore`) + `--config` в `.mcp.json` | `/loadtest-init apply` (или vc-init для проекта с loadtest) создаёт конфиг линии с `recordHar` в `test-results/chrome/har/session.har`; `/loadtest-init check` проверяет, что линия пишет HAR | мы |

## Закрыто

| # | Вопрос | Когда и чем закрыт |
|---|---|---|
| — | Smoke не доходил до заказа (группа 3 набирала 40 товаров и не укладывалась в 12 мин) | 2026-12-08, vc-loadtests `1946994`: у профиля smoke `cartLineItems: 3`; прогон 48040612559 — 4/4 группы за 3,3 мин, 1 заказ |
| — | Секрет `LOADTEST_ACCOUNT_PASSWORD` (G-05) | 2026-12-08, задан в vc-loadtests (`gh secret list`) |
| — | PR открыты (G-01) | 2026-12-08: ai-tools #750, vc-loadtests #221 |
| — | Плагинный флоу smoke в тестовом режиме: start → wait → register → report | 2026-12-08, прогон 48059939855 (`lt-smoke-20261208-122809Z-1cb3`) с `feat/vcst-6059-harness` через bridge из рабочей копии: 4/4 группы, 1 заказ, 0 ошибок; вердикт INCONCLUSIVE (нет `/loadtest-stand`, новая база), `official: false`; отчёт `--dry-run`, история не записана |
| — | `/loadtest-stand check` не входил аккаунтами пула (`SIGN_IN_FAILED` 20/20) и брал не ту среду | 2026-12-08, ai-tools `04c5926d`: вход с `storeId` + `scope=offline_access` (как k6), среда из `project-profile.json` `loadtest.env`; проверка проходит до конца, остались только причины по состоянию стенда (F-09…F-11) |
| — | Остаток на стенде (`STOCK_FLOOR_NOT_SET`, `STOCK_EMPTY`, `STOCK_LOW`) | 2026-12-08, владелец: 9999 всем товарам — `stand.stockTarget: 9999` (vc-loadtests `3e303af`), `restock` записал 3 товара; повторный `check` причин по остаткам не даёт |
| — | Стенд: у Group4 959/978/985/1000 нет заказов (F-09) | 2026-12-08: заказы CO261208-00003…00006 созданы на витрине (сессия в vc-loadtests, Playwright, `USER_PASSWORD_LT`) |
| — | `INDEX_NOT_READY` не снимался переиндексацией | 2026-12-08, ai-tools `0669375b`: расхождение давал товар без учёта остатка (xAPI isInStock true, availableQuantity 0; KB-3CE92072); проверка сравнивает только товары с учётом. `/loadtest-stand check --profile sprint-closed` → GO |
