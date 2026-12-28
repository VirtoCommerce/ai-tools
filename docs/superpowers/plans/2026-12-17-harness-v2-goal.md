# Goal: harness v2 — k6 script rebuilt in layers (TypeScript), all four groups, plugin adapted (VCST-7363)

Запускать в новой сессии Claude Code **из папки `/home/danil/_VIRTO/ai-tools-vc-loadtest`** (ветка `feat/vc-loadtest`):
там лежит агент `owner-proxy` (`.claude/agents/owner-proxy.md`), которому сессия задаёт все вопросы.

```
/goal Доведи харнес v2 до готовности строго по docs/superpowers/plans/2026-12-17-harness-v2-goal.md. Готово, когда выполнен каждый пункт его раздела «Definition of done», а в конце сессии оператору даны ссылки на PR харнеса в vc-loadtests и на PR плагина в ai-tools. Пользователя не спрашивай: каждый вопрос — агенту owner-proxy.
```

Дальше — бриф для агента.

---

## 0. Задача и источники

Довести пересборку k6-харнеса (вариант B, D-066) до замены старого скрипта: все четыре группы на новой архитектуре,
паритет запросов со старым скриптом, неизменный выход в Elasticsearch и Grafana, плагин vc-loadtest работает с новой
раскладкой, два PR открыты.

Источники истины, по старшинству:

1. **Этот файл** — утверждённый владельцем план.
2. `K6_Platform/load-tests/ARCHITECTURE.md` в ветке `feat/harness-v2` — нормативные правила харнеса (Rule 1–4).
3. Журнал решений `docs/superpowers/plans/vc-loadtest/decisions.md` (ветка `feat/vc-loadtest`), D-063 … D-073.
4. Предложение `docs/superpowers/plans/vc-loadtest-0.5.0/harness-redesign.html` и задача Jira **VCST-7363**
   (только читать).
5. Правила ai-tools: `CLAUDE.md`, `.claude/rules/`, `plugins/CLAUDE.md`, `docs/release-process.md`.

С оператором — по-русски. Код, комментарии, README, CHANGELOG, описания PR — по-английски.

## 1. Где работать

- **Харнес:** worktree `/home/danil/_VIRTO/lt-v2`, ветка `feat/harness-v2` (запушена). Его git-данные лежат в
  `/home/danil/_VIRTO/lt-final`: **рабочие файлы `lt-final` не меняй** (там ветка спринта и объявления vc-secrets).
  HAR спринта 26-25 для офлайн-проверок: `/home/danil/_VIRTO/lt-final/test-results/chk-26-25-20261216T123517Z/har/`
  (8 проходов, 4 группы) — читать, не менять.
- **Плагин:** `/home/danil/_VIRTO/ai-tools-vc-loadtest`, ветка `feat/vc-loadtest` (0.5.0 + план + решения).
  Основной checkout `/home/danil/_VIRTO/ai-tools` (ветка `fix/vc-secrets-lanes` с чужими правками) не трогай.
- **Локальный стенд:** `lt-v2/K6_Platform/local/` — Elasticsearch на хост-порту **9201**, Grafana 13.3.2 на **3000**
  с боевым дашбордом (uid источника `rWLWICmvz`), образ k6 v1.3.0 + ES v0.3.0 как в CI. Порт 9200 занят чужим стеком
  `virtolocal` — не трогай его контейнеры.

## 2. Автономность

Пользователя не спрашивай. Любой вопрос — развилка, неясность, конфликт плана и правила — задай агенту `owner-proxy`
одним вопросом и следуй его решению; решение запиши строкой в журнал (`decisions.md`, следующий свободный D-номер).
То, что proxy вернёт как HUMAN_GATE, не делай: запиши в раздел HUMAN_GATE журнала прогресса и иди дальше.

Журнал прогресса веди в `docs/superpowers/plans/vc-loadtest-v2/progress.md` (ветка `feat/vc-loadtest`): решения,
HUMAN_GATE, что проверено, что нет, лог по шагам.

## 3. Что можно и чего нельзя

**Разрешено:**
- коммитить и пушить `feat/harness-v2` (vc-loadtests) и `feat/vc-loadtest` (ai-tools);
- в конце открыть по одному PR в `main` каждого репозитория (не мержить);
- локальный Docker-стенд из `K6_Platform/local/`, любые локальные команды, `npm run …`, subagents;
- **нагрузку на стенд — только профиль `smoke`, только через задачу vc-secrets `loadtest-local-run`** (D-056, D-073),
  по одной группе за запуск. Если задача не объявлена или не доверена — это HUMAN_GATE: делай всё офлайн, а запуски
  на стенде отметь «не выполнено».

**Нельзя никогда (HUMAN_GATE):**
- мержить PR; закрывать #228, #229, #802 (их закрывает владелец в пользу новых веток);
- читать, вводить, печатать, хранить пароли и токены; править файлы объявлений vc-secrets; `gh secret set`;
- запускать workflow в CI, полный профиль, любую нагрузку на стенд мимо задачи `loadtest-local-run`;
- менять индексы Elasticsearch, дашборды Grafana и настройки стенда или репозитория;
- писать в Jira, Teams, Slack;
- ставить теги релиза;
- браузер вне Playwright-лейнов проекта (здесь он не нужен).

## 4. Решения, уже принятые владельцем (не спрашивай proxy)

- **D-066** — слои `journeys/` → `pages/` → `operations/` → `core/`, `Session` на итерацию, данные через аргументы и
  возвращаемые значения; `operations/` и `pages/` не импортируют `k6/http`, `k6/metrics`, `sleep`.
- **D-067** — TypeScript (проверен на k6 v1.3.0 + ES v0.3.0).
- **D-068** — **выход в ES и дашборды Grafana не меняются**: имена метрик, ключи и значения тегов (`Group1…Group4`,
  `name`, `phase`, `step`, `__VU`, `__ITER`, теги ошибок), легаси-Trend `httpErrors`/`graphqlErrors`, имена индексов.
  Эталон дашборда — `K6_Platform/local/grafana/contract/k6-load-testing.v2.json`.
- **D-069** — методология в `model.json` → `methodology`, в хеше `modelVersion` (`lib/model.js` `modelVersionInput`);
  аккаунт по счётчику итераций сценария; случайность с зерном.
- **D-070** — явные метки `step()`; запрос относится к шагу, внутри которого отправлен; `requestMap` — декларация.
- **D-073** — нагрузка идёт на платформенный load-стенд; локально только запуск и логи.

Открыто, решает proxy: **D-071** (может ли ветка спринта менять `pages/`), версия плагина (по D-050), как dry-run
плагина читает TypeScript.

## 5. Что сделать (порядок = порядок коммитов)

Уже сделано (коммит `85bed8c` в `feat/harness-v2`): `core/`, операции store/catalog/cart, страницы Home/SignIn/
Search/Product/Cart, `SearchJourney` (Group1), `main.ts`, `methodology` в модели, `local/run.sh`. `k6 inspect`
проходит. На стенде v2 не запускался.

### 5.1. Офлайн-стенд из HAR

Локальный мок GraphQL на ответах HAR спринта: ответ подбирается по `operationName` **и корневым полям документа**
(у `GetCategory` два документа под одним именем) — возьми логику из `plugins/vc-loadtest/scripts/script-check/dry-run.mjs`
(`harResponses`). `/connect/token` и `/revoke/token` — фиктивные ответы без настоящих токенов. Мок в Docker рядом
с ES и Grafana. Адрес витрины для k6 подменяется переменной, которую `LoadConfig` принимает **только** для
`localhost` / `127.0.0.1` / `host.docker.internal` / имени сервиса мока; CI её не задаёт. Запуск старого `main.js` и
нового `main.ts` против мока — в локальный ES.

### 5.2. Паритет запросов

Скрипт, который по прогонам на моке строит для каждой группы последовательность операций (и шаг каждой — для v2)
и сравнивает старый скрипт с новым. Допустимые отличия перечислены заранее и только они: исправленный slug страницы
товара, отзывы и feedback по открытому товару, токен при выходе, валюта в фильтре цены, отсутствие запросов после
отказа входа. Всё остальное — расхождение, которое нужно устранить в v2.

### 5.3. Group2, Group3, Group4

Перенеси оставшиеся операции и страницы из скриптов 26-25 (`scenarios/`, `requests/` ветки): категория
(`CategoryPage`), оформление и заказ (`CheckoutPage`: shipment/payment Init/Update, адрес, `CreateOrderFromCart` →
`orders_completed`, `PushHistoricalEvent placeOrder`), заказы (`OrdersPage`: список, открытый заказ). Пути:
`CatalogJourney`, `OrderJourney` (лимит `methodology.order.maxBrowseAttempts`, выход по лимиту — исход `skipped`),
`ReorderJourney`. Шаг Group3 «keyword search or category page» — одна метка на оба варианта. После каждой группы —
паритет (5.2) зелёный.

### 5.4. Проверка типов

`package.json` в `K6_Platform/load-tests` (dev: `typescript`, `@types/k6` с закреплёнными версиями), `tsconfig.json`,
`npm run typecheck` = `tsc --noEmit`, без ошибок. Никакого `any` там, где форма ответа известна по документу.

### 5.5. Контракт ES

Скрипт, который сравнивает два индекса (старый и новый прогон): множество `MetricName`, ключи `Tags.*`, множества
значений `Tags.name`, `Tags.scenario`, `Tags.step`, `Tags.phase`, наличие и теги `httpErrors`/`graphqlErrors`.
Добавлена только `journey_outcome`. Плюс запросы панелей дашборда через API локальной Grafana на новом индексе —
каждая панель возвращает данные. Отчёт — в журнал прогресса.

### 5.6. Smoke на стенде (если задача vc-secrets есть)

Через `vc-secrets task loadtest-local-run` (из `/home/danil/_VIRTO/lt-final`; что запускать — `local/run.env`):
старый `main.js` и новый `main.ts`, каждая группа отдельно, профиль `smoke`. Нет ошибок классов product/script,
каждый путь завершён исходом, контракт ES (5.5) совпадает на реальных данных. Один отказ входа — стоп, не повторять.

### 5.7. Переключение и удаление старого

Workflow харнеса принимает `.ts` в `scriptPath`, по умолчанию `main.ts`. Старый скрипт (`main.js`, `requests/`,
`scenarios/`, `workflows/`, `k6.config.js`, `lib/utils.js`, `lib/steps.js`) удаляется **только** после зелёных 5.2,
5.5 и (если был) 5.6 и после адаптации плагина (5.8). `pipeline/write-run-json.mjs` работает с новой раскладкой.
`README` харнеса и `ARCHITECTURE.md` описывают v2.

### 5.8. Плагин vc-loadtest

- `knowledge/harness-rules.md` и `scripts/lib/branch-rules.mjs`: зоны `operations/`, `graphql/`, `pages/` (по D-071),
  `model.json` → `methodology` = `critical: load`, запрет импортов `k6/http`, `k6/metrics`, `sleep` в зоне спринта,
  проверки `checks()` вместо `check()`/`assertions()`; разбор литерала `conf.delay` уходит.
- `scripts/lib/core.mjs`: `modelVersion` через `modelVersionInput` харнеса.
- Триаж и `script-files.mjs`: форма переменных из `variables()` операций.
- Dry-run: на TypeScript (способ — решение proxy) или через мок 5.1.
- Отчёт: `journey_outcome` в странице и вердикте.
- Reference-кейсы (`node scripts/reference-check.mjs`) обновлены и зелёные; версия и CHANGELOG — по
  `docs/release-process.md` и D-050.

### 5.9. Ревью и PR

`/code-review high` по диффу каждой ветки, найденное исправлено. PR харнеса `feat/harness-v2` → `main` (в описании:
заменяет #228 и #229, ссылка на VCST-7363). PR плагина `feat/vc-loadtest` → `main` (заменяет #802). Описания по-английски,
с разделом «Not verified».

## 6. Definition of done

- [ ] Все четыре группы работают на v2; старый скрипт удалён (5.7).
- [ ] Паритет запросов по каждой группе — только перечисленные отличия (5.2).
- [ ] `npm run typecheck` в харнесе без ошибок (5.4).
- [ ] Контракт ES совпадает, каждая панель боевого дашборда показывает данные v2 в локальной Grafana (5.5).
- [ ] Smoke всех групп на стенде выполнен через `loadtest-local-run` — или отмечен HUMAN_GATE с причиной (5.6).
- [ ] Плагин: правила зон, `modelVersion`, триаж, dry-run, отчёт под v2; reference-кейсы, `npm test`,
      `npm run context:check` зелёные (5.8).
- [ ] Решения записаны в `decisions.md`, журнал `vc-loadtest-v2/progress.md` полон (что проверено, что нет, HUMAN_GATE).
- [ ] `/code-review high` пройден по обеим веткам.
- [ ] Два PR открыты, не смержены; оператору даны ссылки на оба.
