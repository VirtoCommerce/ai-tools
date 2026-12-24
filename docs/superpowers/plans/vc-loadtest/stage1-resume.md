# vc-loadtest — где мы сейчас (2026-12-24) и как продолжить

Точка возобновления работы над плагином. Работай на русском, коротко; принцип владельца — максимально просто.
Полная история: [progress.md](progress.md), решения: [decisions.md](decisions.md) (последнее — D-105), отложенное:
[followups.md](followups.md), этапы: [stages.md](stages.md).

## Состояние

**Этапы 0–3 закрыты, плагин vc-loadtest 0.8.4 в main.**

| Версия | PR в ai-tools | Что | Тег |
|---|---|---|---|
| 0.8.2 | #827 | правки после первой живой проверки спринта 26-27 | — |
| 0.8.3 | #828 | значения из ответов (H1), обход покрытия (coverage walk) | `vc-loadtest--v0.8.3` |
| 0.8.4 | #831 | набор модулей стенда берётся из VirtoStart, MFA исключён (D-105) | `vc-loadtest--v0.8.4` |

**Живая проверка спринта 26-27** прошла всю цепочку. Скрипт лежит в PR vc-loadtests #242 (ветка
`loadtest/sprint-26-27`, **открыт, не слит**). Официальный прогон `lt-sprint-closed-20261222-144133Z-eecb` получил **FAIL**:
по p95 провалены GetProductRecommendations, GetFullCart, Token, ClearCart, GetOrders; 21 % CreateOrderFromCart упали.

**Почему FAIL (лаборатория 2026-12-23/24).** Скрипты, отчёт и слайды лежат в vc-loadtests, ветка `lab/ab`, папка `lab/`
(что где — в `lab/README.md`).
- Харнес ни при чём. Тормозит новая рекомендация витрины `bought-together` (x-recommend
  `GetBoughtTogetherProductIdsAsync`). На каждый вызов идут два некешированных запроса к `HistoricalEvents`: COUNT
  (p50 1,4–2,2 с) и JOIN по `SessionId` без индекса (p50 4,4–7 с). Они забирают около 60 % БД, и все прочие SQL
  замедляются с 1,5 до 44–69 мс.
- Без этого вызова новый харнес укладывается во все пороги p95 `sprint-closed`, медианы в 3–8 раз ниже. Подтверждено
  CI-прогоном 51521292460 (ветка `loadtest/new-no-bought-together`, не для мержа).
- Заведён баг **VCST-7437** (x-recommend, Draft). Слайды: https://claude.ai/artifact/2FHxX9bUsqGaBus3n22NUg.
- Остаток для этапа 2 исследования: GetFullCart делает около 80 SQL на вызов против 30 в архиве (48 запросов к ценам
  против 16), GetMe — 24,6 SQL против 11. Промпт: `lab/NEXT-SESSION.md`.
- 21 % упавших заказов — дефект скрипта, а не стенда: `operations/cart.ts` шлёт `quantity: 1`, и товары с `packSize` 2
  получают `PRODUCT_PACK_SIZE_LIMIT` (F-62).

**Стенд vcptcore-loadtest.**
- Набор модулей VirtoStart без MFA (vc-deploy-dev #7362, #7363).
- App Insights снова пишет (vc-deploy-dev #7368): модуль ApplicationInsights ≥ 3.1007 (SDK 3.x) читает только
  `APPLICATIONINSIGHTS_CONNECTION_STRING` (секрет Key Vault `vcptcore` `appinsights-connectionstring-vcptcore-loadtest`).
  С 2026-12-22 09:47 до 2026-12-23 16:21 телеметрии не было.
- Старые PR стенда vc-deploy-dev #7348 и #7349 открыты и устарели: их можно закрыть (по «да» владельца).

## Что дальше по плагину (по порядку)

1. **F-62, quantity в скрипте.** Следующий `/loadtest-script` должен брать количество из `packSize` / `minQuantity`
   ответа GetProduct (H1 указывает место). Затем довести PR #242: слить его может только владелец.
2. **F-66, решение владельца по bought-together, пока открыт VCST-7437.** Витрина этот вызов делает, поэтому скрипт его
   оставляет, и официальные прогоны будут FAIL. Варианты: (а) оставить как есть, отчёт называет причину; (б)
   временно убрать вызов из скрипта с пометкой в отчёте. Порогов не трогаем.
3. **F-63, App Insights в проверке стенда.** `/loadtest-data` даёт NO-GO, если App Insights стенда молчит. Иначе
   причину не доказать по БД, как это и случилось 22–23 декабря.
4. **F-64, разрез отчёта.** GetProductRecommendations по `model` (тег запроса), SQL на вызов по операциям из App
   Insights (вместе с VCST-6071, Post-MVP). Именно p95 по операции без этих разрезов и скрыл причину.
5. **F-65, рост HistoricalEvents.** Каждый прогон добавляет строки, и bought-together дорожает от прогона к прогону.
   `/loadtest-data` хотя бы показывает число строк; чистить ли события пула после нулевой точки — решает владелец.
6. **F-47 (дополнено), локальный прогон.** Рецепт проверен в лаборатории (`lab/lab-run.sh`): образ
   `k6-elasticsearch:local`, сеть `vc-loadtests-local_default`, имя индекса только строчными, профиль не короче
   15 мин разгона + 40 мин плато (корзина в 40 строк набирается около 20 мин, на коротком профиле заказов нет).
7. После 1–2: `/loadtest-data` → новый официальный прогон 26-27 (запускает владелец) → `/loadtest-report`.

## Правила, которые действуют

- Нагрузку в CI запускает владелец сам. Локальная нагрузка только из docker на vcptcore-loadtest, строго по одной.
- Слияние PR, теги, закрытие PR, Jira — только по «да» владельца. Плагин PR не сливает никогда.
- Секреты только через vc-secrets; значения не читать и не печатать. Если gpg-агент заблокирован —
  `vc-secrets unlock`.
- Каждый PR плагина — `/code-review high` в цикле до чистого прохода.
- App Insights: `az login` (при истёкшем MFA — `az login --use-device-code --tenant bc03e660-5e3a-45c4-bf5c-b75489f78923`),
  app id `558ca102-6b96-4509-823d-d3f0dd25081f`. В KQL `last` и `kind` — зарезервированные слова. COUNT отличать
  от JOIN по `startswith 'SELECT COUNT(*)'`: у JOIN тоже есть `ORDER BY COUNT(*)`.
- Локальная Grafana (:3000) монтирует provisioning из папки, откуда её подняли. Если нет datasource — пересоздать её
  из `~/_VIRTO/vc-loadtests/K6_Platform/local`: `docker compose -p vc-loadtests-local up -d --no-deps --force-recreate grafana`.

## Где что лежит

| Что | Где |
|---|---|
| Плагин | ai-tools `main`, `plugins/vc-loadtest/` |
| Состояние проекта нагрузки (без секретов), отчёты 26-27, память Claude, общий RESUME | vc-loadtests, ветка `backup/2026-12-23-loadtest-workspace` |
| Лаборатория: скрипты, отчёт этапа 1, промпт этапа 2, исходник слайдов, сводки прогонов | vc-loadtests, ветка `lab/ab`, папка `lab/` |
| Харнесы лаборатории | vc-loadtests: `lab/old-12.26` (архив), `lab/ab` (архив с новыми запросами), `lab/new` (новый, профиль `lab`), `loadtest/new-no-bought-together` |
| A/B-прогон 23.12 | vc-loadtests, ветка `loadtest/legacy-ab-26-27` |
| Governance (VCST-7135) | ai-tools: `feat/VCST-7135-agent-governance`, `governance/pr1…pr3`; `docs/superpowers/plans/vc-governance-p0/RESUME.md` в `governance/pr3-vc-governance` |
