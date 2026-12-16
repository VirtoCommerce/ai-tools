# Этап 1 — памятка приёмки для владельца (D-054)

Всё ниже делает **владелец** (слияния, тег, пароли, нагрузка на стенд). Сессия ничего из этого не делает.
Этап закрыт, когда полный `sprint-closed` прошёл и в его папке лежат `run.json` и `summary.json`.

## 1. Слить PR (по порядку)

| # | PR | Что | Заметка |
|---|---|---|---|
| 1 | [vc-loadtests#223](https://github.com/VirtoCommerce/vc-loadtests/pull/223) | безопасность | первым |
| 2 | [vc-loadtests#224](https://github.com/VirtoCommerce/vc-loadtests/pull/224) | контракт (model.json, run.json, summary.json) | после #223 GitHub сам перенацелит его на `main` |
| 2a | [vc-loadtests#225](https://github.com/VirtoCommerce/vc-loadtests/pull/225) | пароли из старых JMeter-файлов | независим, в любой момент |
| 3 | [ai-tools#794](https://github.com/VirtoCommerce/ai-tools/pull/794) | vc-init 0.14.0 (линия обхода) | ✅ слит, тег `vc-init--v0.14.0` поставлен 2026-12-16 |
| 4 | [ai-tools#795](https://github.com/VirtoCommerce/ai-tools/pull/795) | vc-loadtest 0.4.0 | ✅ слит |

## 2. Тег vc-init (после слияния #794) — ✅ сделано 2026-12-16

```bash
git -C <ai-tools> fetch origin && git -C <ai-tools> tag vc-init--v0.14.0 origin/main && git -C <ai-tools> push origin vc-init--v0.14.0
```

Тег ставится на коммит слияния #794 (если после него в `main` уже есть другие коммиты — на коммит #794).

## 3. Пароль пула (F-03) — до первого прогона

Старый пароль лежит в git-истории харнеса. Сменить его на стенде для аккаунтов пула, потом новое значение — в два
места (D-032):

```bash
gh secret set LOADTEST_ACCOUNT_PASSWORD -R VirtoCommerce/vc-loadtests
```

```bash
node ~/.claude/plugins/data/vc-secrets-ai-tools/vc-secrets-shim.mjs set loadtest-account-password
```

(второе — в папке проекта харнеса, после шага 5; если папка уже есть — сейчас.)

## 4. Обновить плагины

```bash
claude plugin marketplace update ai-tools
```

```bash
claude plugin update vc-init@ai-tools && claude plugin update vc-loadtest@ai-tools
```

## 5. `/loadtest-init` на нашем харнесе

В пустой папке (или в прежней папке харнеса) запустить Claude Code и `/loadtest-init`: URL
`https://github.com/VirtoCommerce/vc-loadtests`, URL стенда, логин админа. Команда сама скажет, что сделать в
терминале (`trust`, `set` паролей). Ожидается статус `ready`; в таблице готовности — строки про линию обхода
(`playwright-chrome.loadtest`, HAR, `.mcp.json`). Если gpg-агент заблокирован:

```bash
node ~/.claude/plugins/data/vc-secrets-ai-tools/vc-secrets-shim.mjs unlock
```

**Перезапустить Claude Code** — линия `playwright-chrome` поднимается при старте сессии.

## 6. Обновление скрипта

`/loadtest-script <NN-NN>` (номер спринта, например `26-25`). Скил сам: два обхода каждой группы в браузере →
сравнение с файлами скрипта → правки в ветке `loadtest/sprint-<NN-NN>` → короткий смоук в CI → HTML-страница
`K6_Platform/load-tests/reports/<NN-NN>/script-update.html`. Посмотреть страницу: что делает сайт, что делал скрипт,
что изменено, что оставлено находкой, результат смоука. Итог `passed` — можно запускать; `blocked-*` — прогон не делаем,
страница говорит почему.

## 7. Подготовить стенд руками и запустить полный прогон

Стенд готовится руками, как раньше (заказы после нулевой точки, корзины пула, склад, переиндексация) — автоматизация
будет на этапе 3. Затем:

`/loadtest-run sprint` (или `/loadtest <NN-NN>`, если шаг 6 делался через него). Прогон ~2,5 часа; если сессия
оборвётся — `/loadtest-run --resume`.

## 8. Готово, когда

В `test-results/<runId>/` есть `run.json` (`status: complete`) и `summary.json`. Перешлите сессии run id — она
обновит план, страницу хода работы и (по вашему «да») Jira. Ветку `loadtest/sprint-<NN-NN>` сливает в `main` человек
обычным PR.

**Если что-то пошло не так**: смоук не проходит трижды — `blocked-smoke`, страница и `test-results/<runId>/log.txt`
говорят почему; полный прогон оборвался — `aborted`, повтор только после новой подготовки стенда.
