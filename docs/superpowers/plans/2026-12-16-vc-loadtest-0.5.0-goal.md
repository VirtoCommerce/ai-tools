# Goal: vc-loadtest 0.5.0 — harness rules, one PR per sprint, colour report, debug mode, 0.4.4 fixes

Как запустить (одна строка в Claude Code, в `/home/danil/_VIRTO/ai-tools`):

```
/goal Реализуй vc-loadtest 0.5.0 строго по docs/superpowers/plans/2026-12-16-vc-loadtest-0.5.0-goal.md. Готово, когда выполнен каждый пункт его раздела «Definition of done», а в конце сессии оператору дана ссылка на release PR в ai-tools и на PR debug-режима в vc-loadtests. Пользователя не спрашивай: каждый вопрос — агенту owner-proxy.
```

Дальше — бриф для агента.

---

## 0. Задача и источники

Выпустить плагин `plugins/vc-loadtest` версии **0.5.0** (сейчас 0.4.4) и открыть один маленький PR в харнесс
`VirtoCommerce/vc-loadtests`, который возвращает debug-режим.

Источники истины, по старшинству:

1. **Этот файл.** Это утверждённый владельцем план.
2. `/home/danil/_VIRTO/lt-final/vc-loadtest-0.5.0-prompt.md` — исходное задание владельца. Прочитай его целиком.
   Где этот файл уточняет задание, прав этот файл.
3. Правила репозитория: `CLAUDE.md`, `.claude/rules/`, `plugins/CLAUDE.md`, `docs/release-process.md`.

Со мной (оператором) общайся по-русски. Код, комментарии, README, CHANGELOG и описания PR пиши по-английски.

## 1. Где работать

- **ai-tools:** worktree `/home/danil/_VIRTO/ai-tools-lt050`, ветка `feat/vc-loadtest-0.5.0` (уже создана от
  `origin/main`). Если её `main` отстал, сделай rebase на свежий `origin/main` до первого коммита. Основной checkout
  `/home/danil/_VIRTO/ai-tools` (ветка `fix/vc-secrets-lanes`, с незакоммиченными файлами) не трогай.
- **Харнесс:** клон `/home/danil/_VIRTO/lt-final`. Он стоит на `loadtest/sprint-26-25` с локальной правкой
  `reports/26-25/decisions.json`, и его ветки заняты другими worktree. **Ничего в нём не меняй.** Читай через
  `git show <ref>:<path>`. Для PR debug-режима сделай отдельный worktree от свежего `origin/main`, ветка
  `feat/loadtest-debug-mode`.
- Образцы для чтения:
  - ветка `loadtest/sprint-26-25` — реальное обновление спринта;
  - ветка `harness/26-25-model-config` — то, что ушло в PR VirtoCommerce/vc-loadtests#228;
  - `claude/harness-research-44dbea:docs/harness-redesign.md`, разделы B1, B2, П9;
  - `archive/k6-harness-12.26:.github/workflows/main.yml` — как был устроен debug-режим;
  - коммит `0638590` — где вход `debugMode` убрали.

## 2. Автономность

1. **Пользователя не спрашивай и не жди.** Развилку, неясность, конфликт с правилом репозитория отдавай агенту
   `owner-proxy` (`.claude/agents/owner-proxy.md`): путь к этому файлу, вопрос, варианты, файлы. Действуй по ответу.
2. Каждое решение proxy — строка в разделе «Decisions» файла `docs/superpowers/plans/vc-loadtest-0.5.0/progress.md`
   в основном checkout (не в PR): `дата | вопрос | решение | на чём основано | обратимо ли`.
3. **HUMAN_GATE не останавливает работу.** Запиши его в `progress.md` с точным действием и иди дальше.
4. **Анти-петля.** Три неудачи на одном препятствии — запиши блокер с тем, что пробовал, спроси proxy и двигайся
   дальше.
5. Перед каждым PR — `/code-review high` по диффу, исправь найденное.

## 3. Что можно и чего нельзя

**Разрешено владельцем:**
- коммитить и пушить ветки `feat/vc-loadtest-0.5.0` (ai-tools) и `feat/loadtest-debug-mode` (vc-loadtests);
- открыть release PR в ai-tools и PR debug-режима в vc-loadtests (через `gh` моста, `node "$VC_RUN" gh …`, или свой
  `gh`);
- любые локальные команды, `npm run …`, subagents.

**Нельзя никогда (это HUMAN_GATE):**
- мержить любой PR (ai-tools, vc-loadtests); закрывать PR #228 (его закрывает владелец);
- ставить тег `vc-loadtest--v0.5.0` — только после того, как владелец смержит release PR;
- читать, вводить, печатать, хранить пароли и токены (они в vc-secrets); запускать `gh secret set`;
- запускать workflow в CI, k6 против стенда, менять настройки стенда или репозитория;
- пушить в `loadtest/sprint-26-25` или менять что-либо в `lt-final`;
- писать в Jira, Teams, Slack;
- пользоваться браузером вне Playwright-лейнов проекта (здесь браузер не нужен).

## 4. Решения, уже принятые владельцем (не спрашивай proxy)

- **D-063** заменяет D-051. Следующий свободный номер после D-062 из журнала решений
  `feat/vc-loadtest-plan:docs/superpowers/plans/vc-loadtest/decisions.md`.
- Изменения `getCredentials` и проверки пароля в `lib/utils.js` помечаются **`CRITICAL: security`** (четвёртый тип
  рядом с comparability, load, thresholds). Изменение `Utils.sleep` — `CRITICAL: load`.
- Перенесённый порог помечается одним служебным ключом `thresholds.<profile>._carriedOver: { "<new>": "<old>" }`.
  Хеш и k6 ключи с `_` не читают. Остальные `_`-ключи порогов (`_base`, `_headroom`, `_note`) ветке менять нельзя.
- Проверка без стенда — отдельный глагол **`dry-run`**. `smoke` не стартует, пока dry-run не прошёл на текущем sha.
- **Debug-режим** (раздел 5.7): вход workflow `debugMode`, метка индекса `debug__` — та же, что в архиве; вся
  отладка идёт в debug.
- **Закоммиченных unit-тестов нет** (`plugins/CLAUDE.md`). Временные тесты удаляются до коммита. Проверка — только
  `scripts/reference-check.mjs` на `fixtures/reference/`.

## 5. Что сделать (порядок = порядок коммитов)

Все пути ниже — от `plugins/vc-loadtest/`, кроме 5.7a.

### 5.1. Правила харнесса — `knowledge/harness-rules.md` (новый, нормативный)

Единственный источник правил: README, команды и код на него ссылаются и не пересказывают. В документе:
- таблица зон из исходного задания (§1) с колонками: пути или ключи, что можно на спринт-ветке, класс изменения, что
  из этого следует. Добавь тип `security` и ключ `_carriedOver`;
- правила, выученные на 26-25: паузы, состояние итерации, `check()`/`assertions()`, ошибки витрины (§1 задания);
- раздел «Debug mode» (5.7);
- в README отметка: «D-051 superseded by D-063 (knowledge/harness-rules.md)».

### 5.2. Проверки по смыслу — `scripts/lib/branch-rules.mjs` и вызывающие

Функции чистые: на вход тексты файлов base и ветки, на выход данные.

- `classifyBranchDiff(baseFiles, branchFiles)` возвращает `{ changes: [{zone, path, kind: added|changed|removed,
  class: script|critical, critical: comparability|load|thresholds|security|null, detail}], refusals: [string] }`.
- **`model.json`** разбирается как JSON и сравнивается без учёта порядка ключей. Ветке можно отличаться только в
  `groups.*.requestMap`, `groups.*.steps`, `thresholds.*.operations` и `thresholds.*._carriedOver`. Любое другое
  отличие — отказ с путём ключа.
  - В `operations` допустимо переименование (то же число у нового имени, старое имя исчезло) и удаление. Новое число
    или изменённое число — отказ «thresholds are derived, never written by the script update».
  - Переименование без записи в `_carriedOver` — отказ.
- **`k6.config.js`**:
  - `conf.delay`, `conf.logValidationErrors` и `conf.headers` извлекаются по сбалансированным скобкам. `delay`
    разбирается строгим парсером литералов: числа, строки, вложенные объекты, комментарии. Код ветки не выполняется.
  - Новые ключи в `delay` разрешены (`critical: load`). Изменение существующего значения — отказ.
  - Остаток файла вне этих трёх участков должен совпасть с base без учёта комментариев и пробелов. Иначе отказ с
    указанием участка: `probability`, `search`, `order`, `thresholds()`, `scenarios()` или другой.
  - Если извлечь не удалось — отказ, а не пропуск.
- **`lib/`**: менять можно только `utils.js`. Изменение тел `getCredentials` или `sleep`, или строк с
  `LOADTEST_ACCOUNT_PASSWORD`, помечается critical (см. раздел 4).
- **Вывод секрета.** В добавленных строках всех зон отказ на:
  - новый URL или хост, кроме хоста `model.environment.storefrontUrl`;
  - новое чтение `__ENV.`;
  - новый вызов `http.*(`, чей адрес не строится из `conf.env.*`.
- **Зоны путей:** `.github/`, `pipeline/`, `Dockerfile*`, `docker-compose*` — отказ всегда. `lib/model.js`,
  `lib/metrics.js`, `lib/steps.js`, `lib/step-map.js`, `main.js` — отказ. `reports/<NN-NN>/` — только своего спринта.
  Скрипт: `graphql/`, `requests/` (вместе с `requests/_*.js`), `scenarios/`, `workflows/`.
- **Версии:** `modelVersion` и `profileVersion` до и после через `lib/model.js` харнесса (как `core.mjs loadModel`).
  Если `modelVersion` поменялся — изменение `critical: comparability` и строка «new history line».
- `checkOracle` и `extractChecks` остаются как есть.
- Вызывающие:
  - `script-check/fix.mjs` `commitAndPush`: индексирует все разрешённые зоны (не только три папки), собирает файлы
    зон на merge-base и в индексе, вызывает `classifyBranchDiff` и `checkOracle`, классы пишет в журнал;
  - `tools/dispatch.mjs`: те же проверки на стороне моста. `model.json`, `k6.config.js`, `lib/utils.js` читаются
    через contents API на merge-base и на sha. Код из репозитория не выполняется: версии в мосту не нужны;
  - `run.mjs`, `script-check.mjs`, `reference/run.mjs` — на новый API.

### 5.3. Один PR на спринт — глагол `pr`

- `script-check/pr.mjs` (новый) и глагол `script-check.mjs pr`.
  - PR из `loadtest/sprint-<NN-NN>` в ветку по умолчанию харнесса. Открывается через
    `node "$VC_RUN" gh pr create -R <repo> --body-file …`; если PR уже открыт (`gh pr list --head`), обновляется
    `gh pr edit`. Мост `pr merge` запрещает, плагин его и не вызывает.
  - Описание строится из журнала: вердикт smoke и `passedSha`; ссылка на `reports/<NN-NN>/script-update.html`;
    раздел **«Critical — owner approval needed»** (`modelVersion` old→new, перенесённые и удалённые пороги, новые
    операции без порога, новые паузы с меткой estimate, critical security); затем короткий список остального.
- `commands/loadtest-script.md`: шаг 6 `pr` после `report`; шаг `dry-run` перед `smoke`. Правило «model.json не
  трогать» заменить ссылкой на `harness-rules.md`.
- Официальный прогон идёт по `passedSha`. Коммит, который трогает только `reports/<NN-NN>/`, sha не сбрасывает
  (это уже есть — сохрани).

### 5.4. Цветной отчёт — `script-check/report-html.mjs`

По §4 задания: легенда цветов; метка `CRITICAL: <type>`; блок «Критические изменения» сразу после вердикта (версии,
«new history line: no comparison with the previous baseline until a new baseline is pinned», таблица порогов, таблица
пауз, что решить владельцу); карта шагов до и после по группам; сводка по операциям с причиной из журнала; findings;
smoke (попытки, sha, вызваны ли изменённые операции, debug-индекс); полный дифф по файлам в `<details>`, файлы
критичных зон помечены.

Классы берутся из `classifyBranchDiff`, не размечаются вручную. Страница одна, без скриптов и внешних ресурсов, со
светлой и тёмной темой, без значений секретов. `script-check.mjs report` берёт дифф по всем зонам.

### 5.5. Ошибки 0.4.4

1. **Smoke на старом sha** (`script-check/smoke.mjs`). Попытка в статусе `running` с `sha`, отличным от текущей
   головы ветки, помечается `discarded` (state и журнал) и не переиспользуется. Новая попытка запускается на голове.
2. **Повтор загрузки артефакта** (`run.mjs registerRun`). Временная ошибка (TLS handshake timeout и подобные) —
   до 4 повторов с паузой 15/30/60 с внутри одной попытки smoke. Только после них — Stop «run register again».
3. **Неверный секрет CI** (`smoke.mjs`). Если ни один `Token` не прошёл и все упали с `invalid_grant`, а
   `loadtest-stand whoami` для пула проходит (запись отказа из `lib/sign-in.mjs` уважается, повтор входа не
   делается), статус `blocked-secret`. Попытка не считается. Оператору выдаётся
   `gh secret set LOADTEST_ACCOUNT_PASSWORD -R <repo>`. Значение плагин не видит и не вводит.
4. **`dry-run`** (`script-check/dry-run.mjs`, новый).
   - Каждая группа один раз прогоняется в Node: loader-хук подменяет `k6`, `k6/http`, `k6/metrics`,
     `k6/execution` и `https://jslib.k6.io/...` заглушками; `__ENV`, `__VU`, `open()` подставные. Ответы на
     GraphQL берутся из HAR этого спринта по `operationName`. Пароль не нужен: Token отвечает заглушкой.
   - Ловит исключения, обращение к неизвестному `conf.delay.<name>`, запрос без ответа в HAR, больше 500 запросов
     за итерацию (цикл). Все `check()` должны быть зелёными.
   - Результат пишется в state с sha; `smoke` отказывает, если dry-run не прошёл на текущем sha.

### 5.6. Сверка — `scripts/reference/*.mjs`, `fixtures/reference/`

Добавь фикстуры и кейсы, как минимум:
- rename + перенос порога с `_carriedOver` → `critical: thresholds`, без отказа; `modelVersion` меняется →
  `comparability`;
- новое число порога → отказ;
- изменение `conf.probability` → отказ; новая пауза в `delay` → `critical: load`; изменение старой паузы → отказ;
- `.github/` → отказ; новый хост или `__ENV` в `requests/` → отказ; правка `getCredentials` → `critical: security`;
- smoke: прогон на чужом sha не переиспользуется; все Token с `invalid_grant` → `blocked-secret`;
- dry-run на мини-харнессе фикстур: зелёный и с неизвестной паузой (падает);
- отчёт: метка `CRITICAL` и блок критических первым, ничего внешнего;
- debug (5.7).

Обнови `fixtures/reference/README.md`.

### 5.7. Debug-режим

Как было (архив) и как сейчас (`main`) — см. раздел 1. Метка в имени индекса **`debug__`** ставится скриптом
`pipeline/get-installed-version.ps1`, его не трогать: метка должна остаться ровно такой.

**5.7a. PR в vc-loadtests** (ветка `feat/loadtest-debug-mode` от `origin/main`, зона владельца):
- `.github/workflows/main.yml`: вернуть вход `debugMode` (boolean, default `false`). Debug = `inputs.debugMode ||
  profile.debug`; это значение уходит в `-debugMode`. Статистика (`create-statistics-index.ps1`) при debug не
  создаётся никогда; исключение для `thresholdFactor` убрать.
- `pipeline/write-run-json.mjs`: `debug: true|false` в `run.json` рядом с `esIndex`.
- Описание PR: зачем (отладка не попадает в общую статистику), ссылка на архив и на коммит `0638590`. Не мержить.

**5.7b. Плагин:**
- `knowledge/harness-rules.md` §Debug mode: любой неофициальный прогон идёт в debug (smoke, диагностика, прогон
  ветки без пройденного smoke, ручной `--debug`). Не-debug только у официального прогона. `dry-run` в ES не пишет.
- `tools/dispatch.mjs`: флаг `--debug` → `-f debugMode=true`. Прогон без debug разрешён только со спринт-ветки и
  только для профиля без `debug: true`. Если workflow на этом sha не объявляет вход `debugMode` (PR 5.7a ещё не
  смержен): smoke идёт как сейчас (флаг профиля), а debug полного профиля — отказ с понятной причиной.
- `run.mjs`: `launch` передаёт `--debug` всегда, кроме официального прогона; `/loadtest-run --debug`.
  - `labelRun`: `official = !debug && profile !== "smoke" && factor === 1`.
  - `checkRunJson`: debug-прогон, у которого `esIndex` не начинается с `debug__`, — ошибка.
- `smoke.mjs`: всегда debug. `commands/loadtest-run.md` и README — флаг и правило.

### 5.8. Выпуск — по `docs/release-process.md`

- `plugin.json` → `0.5.0` и новое `description`; запись в `.claude-plugin/marketplace.json`; корневой
  `CHANGELOG.md`; README (новые глаголы, D-063, debug); раздел vc-loadtest в `plugins/CLAUDE.md`, если меняется
  то, что там сказано.
- Проверки Step 3 и гейты: `node plugins/vc-loadtest/scripts/reference-check.mjs`, `npm run context:check`,
  `npm test`, остальные команды Step 3. Команды, которым нужны секреты из `.env.local`, — по документированному
  исключению: запиши, что не запускалось и почему, не подставляй значения.
- Release PR по шаблону Step 4. Тег `vc-loadtest--v0.5.0` (Step 5a) — HUMAN_GATE после мержа.

## 6. Проверка на реальных данных (локально, только чтение)

Не меняя `lt-final`, собери в scratchpad файлы `main` и «ветка 26-25 + содержимое PR #228» (`git show`) и проверь:

1. `classifyBranchDiff` выдаёт `modelVersion 447ef39c → bde47e47`. Это ожидание владельца: если число другое,
   **не подгоняй** — запиши фактическое и причину в `progress.md` и в описание PR.
2. Перенос `GetStore → InitializeApplication`, `Categories → GetCategory_Tree`; удаление `WhiteLabelingSettings` и
   `AddOrUpdateCartShipment_UpdateAddress`; четыре паузы — `critical: load`; помощники в `lib/utils.js` — `script`.
   PR #228 не содержит `_carriedOver`: ожидаемый отказ «renamed without _carriedOver» — так и запиши, это и есть
   доказательство проверки.
3. `dry-run` проходит на файлах ветки 26-25 (с HAR этого спринта из `lt-final/test-results/<checkId>/har/`, если
   есть; иначе на фикстурах — и запиши это).
4. Попытка поменять `conf.probability`, число порога или `.github/` даёт отказ с понятной причиной.
5. `report` собирает `script-update.html` в scratchpad: критичные изменения первыми.

## 7. Definition of done

- [ ] Всё из раздела 5 сделано и закоммичено в `feat/vc-loadtest-0.5.0`; временных unit-тестов в коммитах нет.
- [ ] `reference-check.mjs` — все кейсы PASS, включая новые из 5.6.
- [ ] `npm run context:check` и `npm test` — exit 0 (или зафиксированное исключение со ссылкой на правило).
- [ ] Раздел 6 выполнен; результаты (с фактическими версиями) — в `progress.md` и в описании release PR.
- [ ] `/code-review high` пройден по обоим PR, найденное исправлено.
- [ ] Release PR в ai-tools открыт, не смержен; PR 5.7a в vc-loadtests открыт, не смержен.
- [ ] `progress.md` содержит решения proxy, HUMAN_GATE (мерж обоих PR, тег `vc-loadtest--v0.5.0`, закрытие #228,
      приёмочный `/loadtest-script 26-25`) и что не проверено.
- [ ] Последнее сообщение оператору — по-русски: две ссылки на PR, что сделано, что ждёт его решения.
