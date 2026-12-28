# vc-loadtest — ход работы

## 2026-12-15 — план после MVP (ветка `feat/vc-loadtest-plan`)

- Анализ всех веток, worktree, PR и задач: [inventory.md](inventory.md).
- ADR харнеса принят владельцем: [adr-harness.md](adr-harness.md) (D-043…D-047). Харнес = `main` (разморожен),
  без версионирования, #221 режем, выбрасываем гейт/ruleset/es-export/Dockerfile-пин/DUMP-RESP.
- План этапов: [stages.md](stages.md). Этап 0 (init) в работе: #791, `feat/vc-loadtest-init-full`.
- Jira (по «да» владельца): правлен статус-комментарий 113908 и описание VCST-7216 (этапы, ссылка на артефакт);
  VCST-6065 переименована в `/loadtest-data`. Перевод 6061/6065 в «To do» невозможен (workflow: только On hold /
  In review / Done / Cancelled); по «да» владельца обе переведены в «On hold» (категория To Do).
- VCST-6061: заголовок и описание переписаны под D-046 (история в `reports/<NN-NN>/` ветки спринта, без ES-миграции и
  `loadtest-history`; публикация решается на старте этапа 2; оценка 44 ч — пересмотреть).
- Ниже — журнал MVP (2026-12-06…14) без изменений; пути `vc-loadtest-mvp/` в нём указывают на save-ветку
  `save/vc-loadtest-mvp-2026-12-14`.

## 2026-12-15 — этап 1 (харнес + запуск)

- Харнес, PR безопасности (D-045 a): worktree `/home/danil/_VIRTO/vc-loadtests-security`, ветка
  `fix/vcst-6059-security` от `origin/main` (38a13f8). Пароль пула — из секрета `LOADTEST_ACCOUNT_PASSWORD` через
  окружение контейнера (D-058), проверка один раз при старте; удалён `tools/update` (HAR с паролем); при ошибке в лог и ES
  — статус, ошибка и начало тела, без объекта ответа k6 (заголовок с токеном) и без тела входа; `main.yml` — входы и секреты
  только через `env:`, `persist-credentials: false`, `permissions: contents: read`, проверка формы входов. Ревью high:
  5 находок, 3 исправлены, 1 перенесена в контракт, 1 → F-45. Коммиты 04a4c95, 1428ba4. Не запушено.
- Харнес, PR контракта (D-045 b): worktree `/home/danil/_VIRTO/vc-loadtests-contract`, ветка `feat/vcst-6059-contract`
  поверх ветки безопасности (D-057). Из #221: model.json (без блоков `stand`/`cleanup` — это этап 3), `lib/model.js`,
  `lib/{metrics,step-map,steps}.js`, `k6.config.js`, `main.js` (`handleSummary` → summary.json), `write-run-json.mjs`,
  `LOADTEST_ERROR`, входы `profile`/`runId`/`thresholdFactor`; checkout без `ref` — запускается присланный коммит (F-41).
  Без гейта, ruleset, es-export, Dockerfile-пина, DUMP/RESP, `dumpRequests`. Офлайн: `validateModel` → [], профили
  разрешаются, `write-run-json` пишет run.json. Ревью high: 4 мелких, 2 исправлены. Коммиты 0638590, fa53992. Не запушено.
- F-46: в `main` харнеса много старых файлов (JMeter, CSV аккаунтов, zip) — не проверены, вне этапа.
- По «да» владельца: открыты харнес [#223](https://github.com/VirtoCommerce/vc-loadtests/pull/223) (безопасность, база `main`)
  и [#224](https://github.com/VirtoCommerce/vc-loadtests/pull/224) (контракт, база — ветка #223); #221 закрыт комментарием
  со ссылками (D-055). D-059: до конца этапа 1 пуш и PR — без вопросов.
- Плагин: начат разбор `run.mjs`, `tools/{dispatch,guard}.mjs`, `lib/{core,branch-rules}.mjs` из save-ветки; кода ещё нет.
  Продолжение: [stage1-continue.md](stage1-continue.md).
- Продолжение под /goal: плагин 0.4.0 — `/loadtest-run` (`run.mjs` launch/pollOnce/register, `tools/dispatch.mjs`
  с проверкой «sha = голова ref», `lib/branch-rules.mjs` с `scenarios/`), перенесены `script-check/{har,walk,schema,
  triage,diff,fix}.mjs` и `lib/decisions.mjs`; новая `script-check/script-files.mjs` — сторона скрипта из файлов
  (requestMap + getVars, D-046). D-060: линия обхода — vc-init 0.14.0, PR [#794](https://github.com/VirtoCommerce/ai-tools/pull/794)
  (147/147 тестов моста, гейты, ревью high). Ждёт: слияние #794 и тег `vc-init--v0.14.0` — владелец.
- vc-loadtest 0.4.0 — PR [#795](https://github.com/VirtoCommerce/ai-tools/pull/795): `/loadtest-script` (обход → триаж по файлам
  → fix с проверкой диффа → CI-смоук ≤ 3 → `decisions.json` → HTML «до / после»), `/loadtest-run`, `/loadtest`, линия
  обхода в `/loadtest-init` + install-deps. Офлайн-кейсы 35/35, песочница триажа, гейты зелёные, ревью high: 1 важная +
  3 мелких, 3 исправлены. Живой проверки нет — приёмка владельцем: [stage1-acceptance.md](stage1-acceptance.md).
  F-47: локальный смоук (D-056) не сделан — только CI.
- Страница хода работы обновлена (`page/data.json`, версия 1797354199-d6cb). По «да» владельца правлен статус-комментарий
  113908 в VCST-7216 (этап 1: PR открыты, порядок слияния, приёмка). Ждёт владельца: слияния, тег `vc-init--v0.14.0`,
  пароль пула (F-03), приёмка по [stage1-acceptance.md](stage1-acceptance.md).
- Первая живая проверка скила обновления (песочница: копия ветки контракта, локальный origin, заглушка моста; витрина
  `vcptcore-loadtest`, два анонимных обхода Group1 на `playwright-chrome` — пароля пула у линии нет): `begin` →
  обход → `save-har` → `triage` → `report` работают. Найдено и исправлено в #795 (f8f9d007, b3fdd699): шаги, помеченные
  missing, сравнивались (их запросы шли как «removed» и могли склеиться в ложное переименование); склеенные шаги
  (Enter в поиске открывает результаты) давали стоп S8; страница писала «wired by hand» до правки; опечатка в метке
  молча выкидывала шаг (теперь стоп). Офлайн-кейсы 39/39. Видно на витрине: GetStore → InitializeApplication,
  Categories → GetCategory, новый GetPageContext (устаревшие поля, S6), изменённые наборы полей у 6 операций.
  Не проверено: обход со входом (нужна линия vc-init 0.14.0), `fix`, смоук.
- Ревью в цикле в отдельных сессиях: #794 (3 прохода, 2 важных исправлены, `08a19c3e`), #795 (2 прохода, 6 важных
  исправлены, `884f9023`), #223/#224 (по одному чистому проходу, мелочи; #223 `cdb4f6c`, #224 `e7bd897` содержит #223).
- Харнес [#225](https://github.com/VirtoCommerce/vc-loadtests/pull/225): старый пароль пула (19 файлов вне `K6_Platform`) и
  ещё 25 паролей-литералов в старых JMeter-скриптах заменены на плейсхолдер / свойства JMeter, пароль убран из логов
  ошибок; ревью high (3 находки, исправлены). F-46 закрывается, F-48 — смена найденных паролей на их стендах.
- 2026-12-16: конфликт #795 с main (после слияния #794) — только `CHANGELOG.md`, разрешён слиянием (86ca9966), офлайн-кейсы
  39/39, гейты зелёные. #794 (ac92cc81) и #795 (ddc1cd49) слиты владельцем; по «да» владельца поставлен тег
  `vc-init--v0.14.0` на ac92cc81.
- 2026-12-16: харнес #223 (8e6b682) и #225 (47e3726) слиты в main; #224 слит через 10 с после #223 в свою базу
  `fix/vcst-6059-security` (b3f5eb1) — GitHub не успел перенацелить, в main контракта нет (model.json 404). Открыт
  [#226](https://github.com/VirtoCommerce/vc-loadtests/pull/226): та же ветка `feat/vcst-6059-contract` (e7bd897) в main;
  пробное слияние с main чистое, `validateModel` → [], YAML ок. Сливать merge-коммитом.
- 2026-12-16: #226 слит в main харнеса (f5ef9e4), `model.json` и `write-run-json.mjs` на main. Все PR этапа 1 слиты;
  ждёт владельца: смена пароля пула (F-03), приёмка (D-054).

## 2026-12-15 — этап 0 (init)

- D-048: этапы по одному. D-049: пин `base` (ветка по умолчанию харнеса), один workflow.
- vc-init 0.13.0 (ветка `feat/vc-init-loadtest`, PR #791): коммит dbd5ce95 — убраны `export-es` и `--dump-requests`;
  пины `repo`, `workflow`, `base`; `checkPinnedRef` на внутренней стороне. Тесты моста 145/145; гейты context, env:sync,
  harness, docs:index, release, test:roi — OK. Не запушено.
- vc-loadtest 0.3.0 (ветка `feat/vc-loadtest-init-full`, без PR): коммит 1cfbf619 — init читает ветку по умолчанию, один
  workflow (`needs-workflow`), проверка без ruleset/cleanup/stockFloor. Сквозной прогон в песочнице (поддельные мост и
  vc-secrets, локальный харнес с веткой `master`): needs-trust → ready, `base=master` в задаче; два workflow → вопрос;
  повтор — без изменений. Гейты OK. Не запушено, PR не открыт.
- Независимое ревью обоих коммитов: важных ошибок нет, `checkPinnedRef` не обойти (проверяется до любого
  использования секретов). Исправлено: старая форма пинов отказывает с подсказкой (327f86c1); имя ветки по
  умолчанию проверяется по `PIN_SHAPES.base` vc-init до клона (1faf207d); устаревший комментарий. F-42…F-44 — в followups.
- По «да» владельца: ветка #791 запушена (описание PR исправлено под D-043/D-046/D-049); открыт PR #793
  (vc-loadtest 0.3.0). Порядок слияния: #791 → тег `vc-init--v0.13.0` → #793. Живая проверка init на нашем харнесе —
  в конце этапа 1 (в `main` харнеса ещё нет model.json).
- Code review high по #791 (6 находок) и #793 (4): исправлено 8, 1 не требует правки (тест write-secrets-decl в bridge —
  есть прецедент secrets-decl.test.mjs), 1 перенесена (sha ∈ ref — в dispatch.mjs, F-42). #791: exclude учитывается
  только ниже метки vc-loadtest, старые задачи удаляются, строже форма ветки, отказ на host-governed (9e3d6357,
  тесты 146/146). #793: недоделанный клон докачивается, форма workflow из vc-init, понятный отказ, каталог (d50d6a8f;
  песочница: обрыв загрузки → повтор → ready). Оба запушены.
- Повторное ревью high: важных нет, 4 мелочи — исправлены: в клоне харнеса недостающая запись дописывается под
  метку exclude, имя ветки не кончается точкой (e01293e7); локальный репо без remote отказывается как чужой, сообщение
  о недостающем в vc-init (#793). Тесты 146/146, песочница, гейты; запушено.
- Третье ревью: #793 — без находок; #791 — лог называет файл (`.git/info/exclude` в клоне) — исправлено.
- #791 слит владельцем (41393c7); тег `vc-init--v0.13.0` (лёгкий, release-process §Step 5a) поставлен и запушен по
  его команде. В #793 влит main (конфликт CHANGELOG разрешён: обе записи), PR снова MERGEABLE, ждёт слияния.
- **Этап 0 закрыт:** #793 слит владельцем (e1fc0b7) — vc-loadtest 0.3.0 в main; тег не нужен (D-050).
- Вопросы этапа 1 решены владельцем: D-051…D-054. Уборка (D-055): #750 закрыт, влитые ветки удалены,
  `loadtest-history` удалена на GitHub. Goal-промт этапа 1: [stage1-goal.md](stage1-goal.md).
- Ветка плана `feat/vc-loadtest-plan` запушена (по «да» владельца). Jira VCST-7216: статус-комментарий 113908
  заменён — «этап 0 закрыт, этап 1 следующий» (по «да» владельца).

---

# vc-loadtest MVP — build progress

Brief: `docs/superpowers/plans/2026-12-04-vc-loadtest-mvp-goal.md`. Spec: `docs/superpowers/specs/2026-12-02-vc-loadtest-design.md`.
Started 2026-12-06 07:38 UTC. Hours are the wall-clock of the agent's work, not a person's.

Worktrees: `ai-tools` → `/home/danil/_VIRTO/ai-tools-vc-loadtest-mvp` (branch `feat/vc-loadtest-mvp`, no upstream);
harness → `/home/danil/_VIRTO/vc-loadtests` (branch `feat/vcst-6059-harness`).

## §11a criteria

Offline evidence: `npm run loadtest:reference` → **77 of 77 reference cases pass** (full output:
[`reference-check-output.txt`](reference-check-output.txt); also from a clean `git archive HEAD`). Live evidence:
[`acceptance-runbook.md`](acceptance-runbook.md).

| # | Criterion | State | Evidence |
|---|---|---|---|
| 1 | Two consecutive sprint runs through `/loadtest sprint`, person's time measured | ready for acceptance | runbook B1 (needs the stand, CI, Jira; gates G-01…G-13, O-01, O-03) |
| 2a | Migrated 26-18 → INCONCLUSIVE, classes from the ES error documents | proven offline (synthetic); real-export re-proof ready for acceptance | `report-2a` + `report-2a-control` (D-002: synthetic documents with the §10 q1 numbers through the real migration code); runbook A2 step 3 |
| 2b | Substituted `summary.json` → DEGRADED; breached threshold → FAIL | proven offline | `report-2b-degraded`, `report-2b-fail`, controls `report-2b-control` (PASS) and `report-2b-baseline-only` (worse than baseline only ⇒ PASS) |
| 2c | Stand: zeroed stock + group 3 orders → NO-GO both reasons → GO after fixes, stock = golden; group 4 without orders → NO-GO the fixes do not clear | proven offline (mock stand); live ready for acceptance | `stand-2c-dirty`, `stand-2c-clean-control`, `stand-2c-group4-missing`, `stand-golden-encrypted` (+2 controls); runbook A3 (incl. the UNCONFIRMED API checklist) |
| 3 | A threshold-failed run (exit 99) is in the history and in ES | offline half proven; live ready for acceptance | `report-3-offline` (exit-99 smoke judged, written to a bare-remote history), `8e`; harness keeps run.json/artifact on `always()` and statistics for a factor smoke; runbook A6 |
| 4 | Session drop → `/loadtest-run --resume` to the report | offline half proven (fake GitHub API); live ready for acceptance | `run-4-resume` (state as written at dispatch → resume finds the run by run-name, registers it with the stand's reset id, hands over to `/loadtest-report`, no second dispatch), `run-4-resume-by-name` (`--run-id` for a run the folder never recorded), control `run-4-resume-control` (unknown id ⇒ exit 2, nothing dispatched or registered) — the case found and fixed a real bug (`register` reported the run's status instead of `registered`); runbook B1 step 2 |
| 5 | The debug run gates the PR | proven offline (fakes); live ready for acceptance | `script-a` (3 failures ⇒ no PR, hand-off), `script-b` (PR with the run), `script-c` (resume merged/closed/main≠merge), `script-f/j/k`, `script-e` + control; runbook A5 |
| 6 | Cleanup permission → NO-GO, nothing deleted | proven offline (mock stand, zero mutating calls); live ready for acceptance | `stand-6-over-limit`, `stand-6-outside-group3`, `-outside-group3-approved`, `-no-allow`, `-wrong-environment`, `-wrong-store`, `-approval-stale`, controls `stand-6-control`, `-over-limit-approved`, `-approval-control`; runbook A4 |
| 7 | Migrated 26-19 → INCONCLUSIVE by completed orders, not clean | proven offline (synthetic); real-export re-proof ready for acceptance | `report-7`, `report-7-control`, `report-7-clean-orders` (+ control: only the orders clause decides); `derive-thresholds` prints whether the real line's rule catches it (D-005 item 7); runbook A2 |
| 8 | `run.json`: k6 version, image sha256, HTTP protocol, golden reset id; stock = golden after restore | proven offline; live ready for acceptance | `8a`–`8f` (8f runs the harness's real `write-run-json.mjs`), `stand-2c-dirty` (sample = golden); runbook A3, B1 |

None is `not done`.

## Tasks

| Task | Status | Estimate h | Spent h (agent wall-clock, with parallel subagents) |
|---|---|---|---|
| VCST-6073 vc-init bridge | done | 10 | ≈0.3 |
| VCST-6059 harness | done | 22 | ≈0.3 |
| VCST-6072 plugin core | done | 29 | ≈0.3 |
| VCST-6065 /loadtest-stand | done | 26 | ≈0.3 (subagent, in parallel) |
| VCST-6070 /loadtest-script | done | 31 | ≈0.3 (subagent, in parallel) |
| VCST-6061 /loadtest-report | done | 44 | ≈0.3 (subagent, in parallel) |
| **Total** | | **162** | **≈1.3 h of session wall-clock** (07:38–08:55 UTC), not comparable with person-hours: the 162 h include the debugging on real runs and the acceptance (§1a), which are the human session |

## VCST-6073 — vc-init bridge tools — done

**Plan.** Spec §2.4, §3, §6, §10 q10. Files: `plugins/vc-init/bridge/{allowlist,run}.mjs`, new committed
`bridge/loadtest.test.mjs`, `skills/project-init/{write-secrets-decl,profile-set,gen-profile}.mjs`,
`scripts/lib/project-profile.mjs` (+ vc-fix's copy), `README.md`, `plugin.json` 0.12.0, `CHANGELOG.md`.
Proxy: D-001 (groups, pins as task args, who enforces what). Review decisions: D-003.

**Built.** Tools `loadtest-dispatch` (group `loadtest-dispatch`, re-binds `github-pat`), `loadtest-stand`
(group `loadtest`, the two new stand password secrets), `loadtest-publish` (group `loadtest-publish`,
re-binds `jira-token`). Each resolves `scripts/tools/{dispatch,stand,publish}.mjs` from the vc-loadtest
install (`trustedOnly` on the inner side). Pins `--pin repo=…`, `--pin workflow.run=…`,
`--pin workflow.export-es=…`, `--pin host=…` live only in the task declarations; the inner side validates
them and sets `VC_LOADTEST_PINS` after dropping the caller's env. No session route.

**Commits.** `b55c14ef` (code), `b66144d8` (ledger).

**Gates.**
- `node --test plugins/vc-init/bridge/*.test.mjs` → `ℹ pass 141` / `ℹ fail 0` (131 before; 10 new loadtest tests).
- `npm run context:check` → exit 0; `0 breach(es)`, DOC-002…DOC-008 all at baseline.
- `npm run env:sync:check` → `every env-loader copy matches its source (31 copies)`.
- `npx tsx --test scripts/unit/gen-profile.test.mjs scripts/unit/reconcile-profile.test.mjs` → `ℹ pass 23`.
- Temporary check (not committed): a fresh `gen-profile` run in an isolated `VC_FIX_HOME` keeps
  `loadtest: {"harnessPath":"/x"}` next to `perf`.

**Review.** `/code-review high`: 4 findings — 3 fixed (axis switch left a dangling secret binding; a value
flag swallowed the next flag; a shadowed helper name), 1 moved to VCST-6065 (the stand script reads
`LOADTEST_*` before loading the env layers). Five-reader review (fresh subagent): 1 blocker (gen-profile
dropped the `loadtest` block — fixed) and 5 should-fix (all fixed or recorded in D-003).

**Open gates.** G-02 merge the vc-init change, G-03 tag `vc-init--v0.12.0` (human-gates.md).

## VCST-6059 — harness — done

**Plan.** Spec §6 (harness list), §6.1, §6.2, §7.1, §7.4a, §10 q1/q6/q8. Repo `/home/danil/_VIRTO/vc-loadtests`, branch
`feat/vcst-6059-harness`. Files: `K6_Platform/load-tests/{model.json, k6.config.js, main.js, lib/model.js, lib/metrics.js,
lib/utils.js, requests/{_ParentRequest,Token,Logout,CreateOrderFromCart}.js}`, `K6_Platform/{docker-compose.yml,Dockerfile.k6,README.md}`,
`K6_Platform/pipeline/{write-run-json.mjs, es-export.mjs, get-installed-version.ps1}`, `.github/workflows/{main.yml, es-export.yml}`, `.gitignore`.
No proxy question needed: every item is spelled out in §6; numbers are placeholders by the GOLDEN RULE (brief §3).

**Commits (local).** `7058e8c` (harness), `f92e16e` (review fixes). PR text: `pr-vc-loadtests.md`.

**Gates / checks (offline; temporary scripts in the session scratchpad, nothing committed).**
- k6 config and `main.js` loaded in Node with stubbed `k6/*` modules: `smoke` → 4 `per-vu-iterations` scenarios, 95 thresholds
  (per-operation empties from `InitRequests()`), sanity bound `p(95)<200000`, with `THRESHOLD_FACTOR=0.001` → `p(95)<200`;
  `sprint-closed` → throws "thresholds.sprint-closed are not derived yet"; unknown profile → throws.
- modelVersion `447ef39c` computed identically by k6 (`k6/crypto`) and by `write-run-json.mjs` (Node).
- `write-run-json.mjs`: exit-99 run with summary → `complete`, `thresholdsBreached: true`, `httpProtocols {"HTTP/2.0":120}`,
  k6 version line, platform version, `resetId: null`; no summary → `aborted`, runId `gh-<id>`.
- `es-export.mjs` against a mock ES → `statistic 1, errors 2`, tokens/password/cookies masked, exit 0.
- `python3 yaml.safe_load` on both workflows; `pwsh` parse of `get-installed-version.ps1` → ok.

**Review.** `/code-review high` (subagent): 6 important + 3 nits; five-role review: 0 blockers, ~12 should-fix. All fixed in
`f92e16e` except: `textSummary` from jslib stays (the harness already imports jslib at runtime); the derivation script and the
real ES/k6/Docker runs are acceptance steps (human-gates G-04…G-10).

**Not provable offline (→ acceptance-runbook):** a real smoke run (artifact, run.json engine fields, report.html), the exit-99
run kept in ES statistics, the `Dockerfile.k6` build, the ES export on the real cluster.

## VCST-6072 — plugin core — done

**Plan.** Spec §2.4, §3, §6. Files: `plugins/vc-loadtest/{.claude-plugin/plugin.json, package.json, LICENSE, README.md}`,
`knowledge/{run-folder.md, plugin-root.md}`, `scripts/lib/{core,history,branch-rules}.mjs` + the env-loader copies
(`scripts/maintenance/sync-env-loader.mjs` now lists vc-loadtest), `scripts/{run,init,chain,reference-check}.mjs`,
`scripts/tools/{guard,dispatch}.mjs`, `scripts/reference/run.mjs` + `fixtures/reference/run-json-engine/`,
`commands/{loadtest,loadtest-init,loadtest-run}.md`, root `package.json` (`loadtest:reference`), `plugins/CLAUDE.md`.
Wave 3 runs in parallel in three subagents on disjoint paths (stand / script / report); the lead integrates,
reviews and commits. No marketplace entry: publishing is after acceptance (spec §10 q13, brief §2 — gate).

**Checks so far (temporary, scratchpad, nothing committed).**
- `History` against a local bare remote: first sync creates the orphan branch, two runs written, pin, commit+push,
  a second clone syncs and sees both runs, the pin and `find()`; a non-JSON file is refused.
- `dispatch.mjs` with a fake `gh`: dispatch on main (`profile=sprint` resolved to `sprint-closed` at that sha);
  head ≠ checked sha → refused; fix branch touching `model.json` → refused; branch touching only `graphql/` →
  dispatched with `dumpRequests=true`; unknown profile → refused; dump on a sprint run → refused; export-es → its
  pinned workflow; without the bridge → exit 2.
- End to end through the real bridge: `run.mjs --inner loadtest-dispatch --pin …` with a caller-set
  `VC_LOADTEST_PINS={"repo":"evil/repo"}` → the plugin script dispatched to the TRUSTED pins
  (`VirtoCommerce/vc-loadtests`, `main.yml`).
- `preflight()`: a stand checked before the last run ended → refused with the reason.
- `npm run loadtest:reference -- run` → `6 of 6 reference cases pass` (item 8, incl. the harness's real
  `write-run-json.mjs` on fixture inputs).

**Done since.** Commits `dfee5de5` (core), `48c80cb0`, `d826379e`, `88f41cdd` (review fixes). `/code-review high`: 10
findings (reconcile overwrote dispatched runs and took debug smokes; history push not retried; a failed fetch read as "no
history"; the script PR read from the wrong state key; aborted runs missing from "last run"; transient download failures
filed as aborted; retry counter never incremented; discarded runs looping; the sprint key) — all fixed. Five-reader review:
1 blocker (two reference fixtures were gitignored — fixed: the HAR fixture is now `.har.json`, the fixture run folder is
un-ignored; verified from a clean `git archive`), 6 should-fix (thresholds preflight, state at dispatch, resume by run-name,
300-file compare cap, resetId "unknown" as a caveat, README tag/git notes) — all fixed.

## VCST-6065 — /loadtest-stand — done

**Plan.** Spec §5, §5.1, §2.4, §6.1. Files: `scripts/tools/stand.mjs` (bridge tool), `scripts/lib/{stand-decision,platform-api}.mjs`,
`scripts/stand-step.mjs`, `commands/loadtest-stand.md`, `scripts/reference/stand.mjs`, `fixtures/reference/stand-*`. Built by a
subagent on disjoint paths, integrated and reviewed by the lead. Proxy: D-004 (golden ZIP encrypted, password in vc-secrets),
D-005 items 8–9.

**Commits.** `76cd7082`, `d822a338` (D-004/D-005), `4cfeee92`, `b2eaf4eb` (review fixes).

**Gates.** `node scripts/reference-check.mjs stand` → `37 of 37`; command 14,266 chars (< 19,000); tool refuses without the
bridge (exit 2).

**Review.** `/code-review high`: 10 findings (blockers did not stop fixes; deletions recorded only at the end; no token renewal;
orders without line items passed silently; ZIP absence trusted blindly; reindex clock skew; approval bound to the count only;
`golden --out` anywhere; AdjustInventory off; reindex round) — all fixed with reference cases. Five-reader: 0 blockers, 4
should-fix (stuck RESTORE_ERRORS, overlapping ranges, busy gate on every changing verb, `restore --golden` path) + nits — all
fixed. **UNCONFIRMED platform API shapes** (10) are listed for acceptance in the runbook A3 step 0.

## VCST-6070 — /loadtest-script — done

**Plan.** Spec §4.1 (MVP: steps 2, 3, 4, 6), §3, §6.1. Files: `scripts/script-check.mjs`, `scripts/script-check/{har,dump,diff,schema,fix,debug-gate}.mjs`,
`commands/loadtest-script.md`, `scripts/reference/script.mjs`, `fixtures/reference/script-check/`; harness `LOADTEST_RESP` line
(`570abbf`). Built by a subagent; D-007 (`graphql` package for the schema check).

**Commits.** `a87c8ad5`, `daf8d15f`, `67b380a0` (review fixes).

**Gates.** `node scripts/reference-check.mjs script` → `12 of 12`; command 13,207 chars.

**Review.** `/code-review high`: 10 findings (PR retry after a passed run, state across branches, two-dot diff, group-finished
check, header values in the PR body, 1×1 smoke, discard counting, 503 as env-data, breached threshold ignored, Go escapes) — all
fixed. Five-reader: 0 blockers, 7 should-fix (person approval enforced in code, no commit onto an open PR, changedOps at the new
head, HARs masked after compare, k6 exception parsing, response sizes, runbook A5) — all fixed.

## VCST-6061 — /loadtest-report — done

**Plan.** Spec §7.1, §7.2, §7.4, §7.4a, §7.6, §10 q1. Files: `knowledge/error-classes.json`, `scripts/lib/{signatures,summary,verdict,legacy,jira}.mjs`,
`scripts/{report,migrate-legacy,derive-thresholds}.mjs`, `scripts/tools/publish.mjs`, `commands/loadtest-report.md`,
`scripts/reference/report.mjs`, `fixtures/reference/report-*`. Built by a subagent; proxy: D-002, D-005, D-006.

**Commits.** `599c07b7`, `ba8d38cb`, `d5f21116` (review fixes).

**Gates.** `node scripts/reference-check.mjs report` → `19 of 19`; command 8,297 chars; `publish.mjs` refuses without the bridge.

**Review.** `/code-review high`: 10 findings (signatures merging 500/502, judged-by-thresholds, retryOf never written — fixed in
run.mjs/chain.mjs, minEffect 0, re-publish using later runs, GUID regex, zero-sample legacy, comment paging, `--pin --dry-run`,
unmeasured thresholds) — all fixed. Five-reader: 0 blockers, 7 should-fix (unjudged "within minimum effect", 0-error default,
hosts/tokens in signatures, D-002 wording, item 7 control, infrastructure before network) + nits — all fixed.

## Definition of done — evidence

| # | Item | Holds | Evidence |
|---|---|---|---|
| 1 | All six tasks done; nothing Post-MVP built | yes | Tasks table above. Not built: App Insights (§7.3), DB-copy reset, `sprint-open`/stress/soak/spike, client questionnaire/script from scratch, CI templates, noise band; `/loadtest-script` steps 1 and 5 explicitly skipped. |
| 2 | Committed on local branches, trees clean, PR texts, nothing pushed | yes | ai-tools `feat/vc-loadtest-mvp` (no upstream): 19+ commits ahead of `origin/main`, `git status` clean; harness `feat/vcst-6059-harness`: `7058e8c`, `f92e16e`, `570abbf`, clean; [`pr-ai-tools.md`](pr-ai-tools.md), [`pr-vc-loadtests.md`](pr-vc-loadtests.md). No `git push`, no PR, no tag, no workflow dispatch, no stand call, no Jira write was made. |
| 3 | `context:check` passes; bridge tests pass; type-owned gates pass | yes | `npm run context:check` → exit 0, `0 breach(es)`, DOC-002…DOC-008 at baseline; `node --test plugins/vc-init/bridge/*.test.mjs` → `ℹ pass 142` / `ℹ fail 0`; `npm run env:sync:check` → `every env-loader copy matches its source (41 copies)`; `scripts/unit/{gen-profile,reconcile-profile}` → `ℹ pass 23`; `npm run loadtest:reference` → `77 of 77`. |
| 4 | No new `scripts/unit/` file; no temporary test left; no secret / client name | yes | `git diff --name-only --diff-filter=A origin/main...HEAD -- scripts/unit` → 0 files; the only new `*.test.*` on the branch is `plugins/vc-init/bridge/loadtest.test.mjs` (the allowed exception); no temporary test is left in either tree: `git status --porcelain --ignored` (outside `node_modules`) is empty in both repositories and no `*.test.*`/`*.spec.*`/`*tmp*`/`scratch*` file exists under the plugin or the harness (DoD audit below); secret-pattern grep on the added lines of both branches → 0 hits; client-name grep on `plugins/` → 0. |
| 5 | Each task through `/code-review high` and the five-reader review, findings fixed or recorded | yes | Each task section above; decisions D-001…D-007. |
| 6 | Every §11a criterion proven offline or ready for acceptance with a runbook entry | yes | §11a table above; runbook A1–A6, B1. |
| 7 | Gates and runbook enough for a newcomer | yes | [`human-gates.md`](human-gates.md) (G-01…G-13, O-01…O-07, each with the exact action), [`acceptance-runbook.md`](acceptance-runbook.md). |
| 8 | One-screen summary | yes | Below. |

## DoD audit — re-checked at the end of the build (commands and their output)

- **Item 2 — PR texts are committed in the ai-tools branch.** `git ls-files docs/superpowers/plans/vc-loadtest-mvp/` lists
  `pr-ai-tools.md` and `pr-vc-loadtests.md` (the brief puts every repo's PR text in this ledger folder; the harness PR is
  opened from it with `--body-file`). Trees: `git status --porcelain | wc -l` → `0` in both repositories, and
  `git status --porcelain --ignored` (outside `node_modules`) → nothing in either. Branches: ai-tools
  `feat/vc-loadtest-mvp` (no upstream set — `git branch --unset-upstream` at creation), harness `feat/vcst-6059-harness`
  (local only, never pushed).
- **Item 4 — no temporary test left in the tree** (what the DoD asks). `find plugins/vc-loadtest vc-loadtests/K6_Platform
  -name '*.test.*' -o -name '*.spec.*' -o -name '*tmp*' -o -name 'scratch*'` → nothing, and both trees are clean including
  ignored files, so nothing temporary survives in either repository whatever was created during the build. The lead's own
  check scripts were written in the session scratchpad (`k6stub/`, `hist/`, `fakegh/`, `es/`, `rj/`, `gp/`); the subagents
  reported running theirs inline or deleting them, which the clean-tree check confirms. One accidental write into the worktree — `gen-profile.mjs` run without
  `VC_FIX_HOME` wrote `project-profile.json` and two `.gitignore` lines — was reverted at once (`git checkout -- .gitignore`,
  `rm project-profile.json`) before any commit; the check was then repeated in the scratchpad.
- **Item 5 — every review is done and its fixes are committed.** `/code-review high` fixes: `48c80cb0` (core), `4cfeee92`
  (stand), `daf8d15f` (script), `ba8d38cb` (report), plus `b55c14ef`/`f92e16e` for vc-init and the harness. Five-reader fixes:
  `88f41cdd` (core), `b2eaf4eb` (stand), `67b380a0` (script), `d5f21116` (report), plus D-003 (vc-init) and `f92e16e`
  (harness). The last two reviews' fixes (stand, script) were re-verified after commit: `npm run loadtest:reference` →
  `77 of 77`, bridge tests `142 pass / 0 fail`, `context:check` exit 0.
- **Item 6 — "ready for acceptance" items have runbook entries.** §11a 1 → runbook B1; 3 → A6; 4 → B1 step 2; the live halves
  of 2 → A2 (2a, 7), A3 (2c), and 5 → A5; 6 → A4; 8 → A3 + B1. They need the stand, CI and Jira, which the brief reserves for
  the human acceptance session (brief §2 "Never": dispatch, k6 against a stand, Jira writes); the DoD accepts exactly this
  state ("proven offline or ready for acceptance with a runbook entry").
- **Item 7 — a newcomer can finish from the two files.** `human-gates.md`: G-01…G-13 in execution order and O-01…O-07, each
  with why, the recommendation and the exact command or click; `acceptance-runbook.md`: §0 gates, sitting A (A1–A6), sitting
  B (B1), each with steps, expected output and the evidence path.
- **Post-fix verification of the last two review rounds.** A fresh verifier subagent re-read `b2eaf4eb` (stand) and
  `67b380a0` (script) against their 15 claimed fixes: **15 of 15 VERIFIED** with file:line, gates re-run (`77 of 77`,
  `142 pass / 0 fail`, `context:check` exit 0), no broken earlier rule, both commands under 19,000 chars. Its weak spots were
  fixed in the closing commit: the BACK_URL refusal no longer echoes the raw URL (it could carry `user:pass@`); HAR masking now
  decodes base64 bodies, masks query-string tokens/codes and token fields inside escaped JSON, and masks EVERY HAR before any
  is read (a read failure can no longer leave later files unmasked). Re-checked: `77 of 77`; a temporary masking probe with
  four secret placements → "masked ok".
- **DoD item 6 ruling (owner-proxy, D-008).** Criteria 1, 3 and 4 in "ready for acceptance" with runbook entries satisfy
  item 6 as written; running them is a HUMAN_GATE (brief §2) already covered by G-01…G-13, O-01, O-03. On the proxy's
  advice criterion 4 got its offline half (`run-4-resume` + by-name + control, above) and the runbook its exact A6 history
  command (`report.mjs <runId> --no-publish`, added) and B1's "no code change between the two runs" condition. Re-checked:
  `npm run loadtest:reference` → `77 of 77`.
- **Final independent DoD audit** (a fresh read-only auditor subagent, every item checked against both repositories with
  its own commands): items 1–7 **HOLD** (clean trees incl. ignored files, no upstream, no tags on the branch commits,
  `context:check` exit 0, bridge `142 pass / 0 fail`, `env:sync:check` 41 copies, `loadtest:reference` `77 of 77`, only
  the allowed bridge test added, secret/client grep clean, fix commits present, every §11a row with an existing runbook
  entry, every gate with an exact action). Item 8 was formally open only because this audit section followed the summary —
  fixed: the summary is now the last section.

- **Item 4 — the temporary-script log.** Every temporary check script the build wrote is outside both repositories, in the
  session scratchpad `/tmp/claude-1000/-home-danil--VIRTO-ai-tools/83bfd4c7-…/scratchpad/` (listed at the end of the build):
  `k6stub/{hooks,register,stub,run,main}.mjs` (k6 config/main loaded in Node), `hist/t.mjs` (History against a bare
  remote), `fakegh/bin/gh` (dispatch.mjs and the bridge end to end), `es/mock.mjs` (es-export against a mock ES),
  `scrubtest.mjs` (the ES scrub), `rj/` (write-run-json inputs), `gp/` (gen-profile in an isolated `VC_FIX_HOME`), and
  `c7.mjs`, `probe.mjs` written there by review subagents. Inside the repositories the subagents reported deleting their
  temporary tests; the clean-tree and find checks above confirm none survived. The reference cases that stay
  (`scripts/reference/*.mjs`) are the D-002 operator feature, not tests (no `node:test`, no `*.test.*` name).
- **Re-checked after `77b1fdad`:** `git status --porcelain --ignored` (outside `node_modules`) → empty in both repositories;
  `npm run loadtest:reference` → `77 of 77`; bridge tests `142 pass / 0 fail`; `context:check` exit 0; the summary below is
  the last section of this file.

- **Independent re-audit at HEAD `3e78a16c` (ai-tools) / `570abbf` (harness).** The same auditor re-ran every check with its
  own commands: **ALL 8 HOLD** — clean trees incl. ignored files, no upstream, no tags; `context:check` exit 0, bridge
  `142 pass / 0 fail`, `env:sync:check` 41 copies, `loadtest:reference` `77 of 77`; only the allowed bridge test added; every
  file of the temporary-script log exists in the scratchpad and none inside either repository; every §11a row with an
  existing runbook entry; every gate with an exact action; the summary is the last section.

## Summary for the owner, CTO, delivery manager, developers and QA head

**Where the build stops (brief §6 "Stop early").** Everything the build may do is done and evidenced; the only remaining work
is the live proof of §11a criteria 1, 3 and 4 (and the live halves of 2, 5, 6, 8), which needs a workflow dispatch, k6 on
the stand, ES and Jira — HUMAN_GATEs (brief §2 "Never"; owner-proxy D-008). Items 2–4 and 7–8 hold (independent re-audit
above). The gates that block the rest, in order: **G-01 → G-04 → G-05/G-06/G-07 → G-08 → G-09 → G-02 → G-03 → G-10 →
G-11/G-12/G-13 → O-01/O-02/O-03**, then `acceptance-runbook.md` sittings A and B.

**Built (local, unpushed).** In `ai-tools` (`feat/vc-loadtest-mvp`): vc-init 0.12.0 with three pinned bridge tools
(`loadtest-dispatch`, `loadtest-stand`, `loadtest-publish`) — pins only in the trusted vc-secrets task args, no session route,
committed bridge tests; and the `vc-loadtest` plugin 0.1.0 (off by default, not in the catalog): `/loadtest` chain,
`/loadtest-init`, `/loadtest-script`, `/loadtest-stand`, `/loadtest-run`, `/loadtest-report`, the history on
`loadtest-history`, the ES migration and the threshold derivation. In `vc-loadtests` (`feat/vcst-6059-harness`): `model.json` as
the one source, `summary.json`/`run.json` with engine fields, the reworked workflow (inputs, concurrency, exit 99 kept, secrets
per step), the ES export workflow, the pinned `Dockerfile.k6`, and the error log without passwords or tokens (the old one leaked
both into the Actions log and ES).

**Time.** ≈1.3 h of session wall-clock against the 162 h estimate — the estimate's "debugging on real runs" (12 h) and the
acceptance are still ahead, and person review time is not in this number.

**Open gates, in order.** G-01 push + PRs → G-04 copy the k6 tar to its versioned name → G-05/G-06/G-07 harness secrets, the
read-only CI account, rotate the JmeterAccount password (it is in git history) → G-08 merge the harness PR → G-09 branch rules →
G-02 merge ai-tools → G-03 tag `vc-init--v0.12.0` → G-10 the Docker test build → G-11/G-12 stand passwords, trust, golden ZIP →
O-01/O-02 approve the derived thresholds and `standErrorLimit` → O-03 write `cleanup.allow` → then the acceptance runbook.

**Risks.** (1) Ten platform API shapes in `/loadtest-stand` are unconfirmed and the encrypted-golden reader is untested against a
real platform ZIP (runbook A3 step 0) — `/loadtest-stand` deletes orders, so run its first live check attended. (2) The legacy
reference cases are synthetic; the real ES export may differ in shape (D-002 flip signal). (3) Thresholds and verdict parameters
do not exist yet: no sprint run starts and no verdict is judged until O-01. (4) `actions/upload-artifact`, `run-name` matching
and the `gh run view --log` format are inferred, not observed. (5) A 502 storm that breaches an error threshold is a FAIL, not
INCONCLUSIVE, as the spec reads (D-005 item 5) — the owner may want that changed.

## Live bring-up on vcptcore-loadtest — 2026-12-08 (test mode, D-009)

The first real runs against the stand, from the harness branch `feat/vcst-6059-harness` (nothing merged to main).
Open items live in `followups.md`; owner decisions in `decisions.md` D-009…D-013.

**Proven end to end.**
- Harness alone: manual smokes 48037163530, 48040612559 (4/4 groups, 1 order after the smoke cart fix `1946994`).
- Plugin run → report: `lt-smoke-20261208-122809Z-1cb3` (48059939855), INCONCLUSIVE as expected (no stand check yet).
- Stand: `/loadtest-stand check --profile sprint-closed` → **GO** after the fixes below.
- **The whole `/loadtest smoke` chain** (chain `chain-mxerzdc4`, session in the harness clone): script (main-smoke
  `lt-smoke-20261208-141650Z-34d2`, browser walk of all 4 groups with HAR, schema valid, compare 60 mechanical /
  42 needs-a-person / 73 notes, run on the current script by choice) → stand (cleanup of 3 post-baseline orders
  after a yes in chat, 606 carts cleared, GO) → run `lt-smoke-20261208-144016Z-57bc` (48084179629, 1 order, 0 errors)
  → report `--dry-run` PASS, `official: false`.

**Architecture results (what the live runs taught).**
- The bridge model holds: every stand/GitHub call went through `$VC_RUN` with pinned tasks; no password or token
  entered a chat, a file or a log. The output redactor masks a secret even inside other text — which revealed that the
  pool password is a prefix of the pool logins (F-03/F-12).
- Test mode (D-009) works for dispatch/run/report, but every component that names `main` must read
  `project-profile.json loadtest.baseRef` (`harnessBaseRef`) — three such places were missed in `/loadtest-script`
  and found only live (below). A harness clone may be single-branch: always resolve the base through `FETCH_HEAD`.
- Running the plugin unreleased: `claude --plugin-dir <vc-init> --plugin-dir <vc-loadtest>` plus
  `--settings '{"enabledPlugins":{"vc-loadtest@inline":true}}'` (the plugin is `defaultEnabled: false`, F-07);
  commands are namespaced `/vc-loadtest:<cmd>`. A `--plugin-dir` vc-init overrides the installed one.
- The browser walk needs a Playwright lane that records HAR; vc-init adds `recordHar` only when the project has
  `config/mcp-playwright-<lane>.config.json` (F-13) — the harness clone got one locally. The walk account must be in
  the order-creating group's range (Group3), stored in the harness `test-accounts.local.json` (`WALK`, password by
  reference `{ "use": "USER_PASSWORD" }`, name `WALK_PASSWORD_LT`).
- Stand state is now modelled, not assumed: `stand.ordersBaselineAt` (D-010) makes the existing 7079 orders a zero
  point (order search `startDate` filters on CreatedDate, verified live: 0 after the baseline); `stand.stockTarget`
  9999 (D-011) replaces the unset `stockFloor`.
- The storefront moved to 2.59.0 under the script: GetStore→InitializeApplication, Categories→GetCategory (3 documents),
  AddItem→UpdateShortCartItemQuantity, ~10 new calls, checkout on the cart page (F-14). The current script still
  completes every group, but a sprint run on it measures the old traffic model.

**Bugs found live and fixed (ai-tools `feat/vc-loadtest-mvp`).**
| Commit | Bug |
|---|---|
| `04c5926d` | stand check: pool sign-in without `storeId` → 20/20 SIGN_IN_FAILED (password grant needs `storeId` for store-bound customers, KB-0282419E); env taken from model.json instead of the profile's `loadtest.env` |
| `e7442bb1` | no way to keep pre-existing orders out of ORDERS_LEFT / cleanup → `stand.ordersBaselineAt` |
| `0669375b` | INDEX_NOT_READY that no reindex clears: an untracked product is `isInStock` with quantity 0 in xAPI and has no REST stock (KB-3CE92072) → only tracked products are compared; mismatch ids written to stand.json |
| `dbd22f76` | `/loadtest-script` smoke-main dispatched with origin/main's sha in test mode (refused) |
| `4cf6acdb` | single-branch clone: `origin/<base>` never exists → base sha, fix branch and merge-bases from `FETCH_HEAD` |
| `3a74d9c5` | the test-mode main smoke was looked up under branch `main` → never found |
| `cde67455` | `/loadtest-report --dry-run` ran a pushing `reconcile` (pushed manual smokes to `loadtest-history`, reverted `23aa371`) → `reconcile --dry-run` |

Harness (`feat/vcst-6059-harness`): `1946994` smoke cart 3 lines, `f35930a` temporary k6 tar name (F-01), `3e303af`
model.json stockTarget 9999 + ordersBaselineAt. Reference suite 77/77 after every change.

**Stand state after the session.** GO for `sprint-closed`; stock 9999 on every tracked product; orders before
2026-12-08T12:53:04Z kept as the baseline; Group4 959/978/985/1000 got one order each (CO261208-00003…00006);
`loadtest-history` holds no runs.

## F-17 — the autonomous sprint cycle (spec §3a, §4.1a, §6.1a, §7.1/§7.2/§7.4; D-014…D-026) — done 2026-12-09

Started 2026-12-09. Closes F-17 and F-14 (F-14's 42 "needs a person" items are no longer asked: the cycle sorts them).

**Plan.**
| # | Piece | Where | Done when |
|---|---|---|---|
| 1 | `--ref` = `main` or `loadtest/sprint-NN-NN` (D-014 supersedes D-001's `loadtest/script-…`) | vc-init `bridge/allowlist.mjs` + `loadtest.test.mjs`, README | bridge tests green |
| 2 | Sprint branch rules: allow `graphql/`, `requests/`, `reports/<NN-NN>/`, `reports/epochs.json`; refuse a removed/changed `check()` against main | plugin `lib/branch-rules.mjs`, `tools/dispatch.mjs` | reference cases (item 5) |
| 3 | Triage follow / finding / noise with E1–E5, S1–S9 over two walks; journal `decisions.json`; `script.accepted`; "seen since" | plugin `script-check/triage.mjs`, `lib/decisions.mjs`, `har.mjs` (responses), `script-check.mjs` (`mark`, `triage`) | reference cases (item 9) |
| 4 | Fix on `loadtest/sprint-NN-NN`, debug loop on smoke ≤ 3, no PR: passed ⇒ chain goes on at that sha; ran out ⇒ blocked | plugin `fix.mjs`, `debug-gate.mjs`, `chain.mjs`, `run.mjs` | reference cases (item 5) |
| 5 | Epochs per user action (`reports/epochs.json`), fingerprints, "not comparable" aggregates; step Trend read from summary | plugin `lib/epochs.mjs`, `lib/summary.mjs`, `lib/verdict.mjs` | reference cases |
| 6 | History in `load-tests/reports/` (lines from run.json), legacy in `reports/legacy/<index>/`, `loadtest-history` retired, migration verb | plugin `lib/history.mjs`, `report.mjs` | reference cases |
| 7 | `report.html` built by a script (first page: verdict, official?, compared with, pluses/minuses, findings, script changes, conditions), `report.md` = first page | plugin `lib/report-html.mjs`, `report.mjs` | same folder ⇒ same bytes (reference) |
| 8 | Harness: `Trend` per journey step; `loadtest-gate` workflow (squash-merge on the §3a conditions); ruleset for `main` | vc-loadtests `lib/steps.js`, `pipeline/loadtest-gate.mjs`, `.github/workflows/loadtest-gate.yml`, `.github/rulesets/main.json` | gate cases in the plugin's reference run against the harness's real gate |
| 9 | Commands/README/knowledge, ledger, followups F-17 + F-14 closed | plugin `commands/*.md` | `context:check` green |

**Result (2026-12-09).** All nine pieces done.
- vc-init `46a48a0c` — `--ref` is `main` or `loadtest/sprint-NN-NN`.
- Harness (`feat/vcst-6059-harness`, local, not pushed) `5dc84a2` — `step_duration` Trend per journey step,
  `pipeline/loadtest-gate.mjs` + `.github/workflows/loadtest-gate.yml`, `.github/rulesets/main.json`; `75335b1` — the
  gate compares the oracle and epochs.json with the merge-base.
- Plugin (`feat/vc-loadtest-mvp`, local commit, not pushed) — the sprint branch (`chain.mjs begin --sprint`,
  `fix.mjs beginSprint`), two walks with step marks (`script-check.mjs mark`), `triage` (follow / finding / noise,
  E1–E5, S1–S9, `script.accepted`), the journal `reports/<NN-NN>/decisions.json`, epochs (`lib/epochs.mjs`), fix kinds
  mechanical / wiring / note (rename is mechanical), the debug gate without a PR (passed + `passedSha` /
  needs-fix / blocked-debug / blocked-product), preflight on `passedSha`, dispatch refusing a sprint ref outside the
  allowed paths or with a changed oracle, history in `K6_Platform/load-tests/reports/` (`lib/history.mjs`), `report.md`
  + `report.html` (`lib/report-html.mjs`), `report.mjs --blocked`, `--pin` local only, `migrate-legacy.mjs` without git
  and `--from-history-branch`, `init.mjs` checks the main ruleset; commands, README and `knowledge/run-folder.md`.
- Reference: 86/86 (new area `cycle`: S1, S3, E1, rename in both walks vs one, the rename applied and journaled, the
  plugin's branch rules AND the harness's real `judgeGate` on model.json / a loosened check / INCONCLUSIVE / FAIL /
  a comment-only change, epochs and the gate's append-only rule, report.html same bytes, a blocked sprint's report).
  Bridge 142/0. `context:check` exit 0.
- Not run: anything live (no k6 on the stand, no workflow, no push, no Jira). Person's gates: G-09, G-14…G-17;
  F-18 (requestMap ambiguity, O-04).

### 2026-12-09 — local end-to-end of the sprint cycle on the real 12-08 walk (no stand, no workflow, no Jira)

- Bed: a bare clone of vc-loadtests as `origin` (main = the harness branch), the real HARs of `lt-script-20261208-141653Z-314f`,
  a fake bridge (git-gh → plain git; dispatch / run list / download answered from real run folders).
- Triage on the real walk first gave 41 false stops. Fixed by D-027 (E2 = non-empty `errors` or whole `data` null; O1)
  and D-028 (O2 empty cart, O3 cancelled, sign-out session window, GUID-only S4, WebSocket and `/cdn-cgi/` noise).
  Result: 0 stops; 93 follows; findings S1/S2/S6; observations O1–O3 shown apart in the report.
- fix applied 15 changes at first, three of them wrong for a shared request class (Categories renamed onto an existing
  GetCategory, variables the document still declares, a document only one group showed). D-029: 10 applied, the rest
  journaled `applied:false` with the reason; `changedOps` reads `super('…')`.
- Debug gate: the old smoke log fails ("InitializeApplication was never called") → needs-fix; a commit + a smoke of the
  renamed script → passed at its sha. preflight: GO at that sha (thresholds set only in the bed).
- Report + harness `judgeGate`: PASS and FAIL merge, INCONCLUSIVE (real model.json, not derived) does not; a loosened
  `check()` + model.json refused by the plugin and by the gate; a blocked sprint gets its report and is not merged.
  Found and fixed: a sprint-branch run was "not official" (D-030); the first page now sums changes by reason (75 lines).
- Reference 89/89 (new: cycle-9-observations, cycle-9-shared-class, cycle-9-rename-onto-class). Bridge 142/0.
  `context:check` exit 0.

## 2026-12-11 — debugging the launch workflow on the stub "script is current" (review §owner, D-035)

Focus (owner): script updating is frozen; the plugin's launch workflow is debugged on a stub. Order: 1 stub,
2 settle at the end of `/loadtest-stand`, 3 `stands/<name>.json` (D-031), 4 urgent D-032 items.

- **Step 1 — stub, done.** `chain.mjs begin --sprint NN-NN --profile smoke --assume-script-current` (D-035): no
  sprint branch, no walk, no debug smoke; script step `skipped` with the note, next step stand. Checked in a scratch
  folder: without `--profile smoke` ⇒ exit 3; with it ⇒ script `skipped`, `next` = stand; a second `begin` ⇒
  `unfinished`. A full-profile stub is F-20 (needs thresholds and the owner's yes). Nothing live yet.

## 2026-12-11 — v1 (D-037, goal `goal-v1.md`)

- Step 1: scope recorded as D-037.
- Step 2: the stub extended to `sprint-closed` (closes F-20). chain.mjs: a judged profile cuts the sprint branch from
  the base as it is and records `script` phase passed / passedSha = its head / mode assumed (run.mjs unchanged).
  report.mjs marks the run `scriptCheck: "assumed"` when `state.script.passedSha` = the run's sha; verdict.mjs:
  never official, `script: "assumed"`, caveat, never clean (no baseline); report.md / report.html / comment open with
  "Script not checked (скрипт не проверялся)". Harness gate (`vc-loadtests-v1` worktree, `feat/vcst-6059-harness`)
  refuses `official:false` / `script:"assumed"`. Reference 90/90 with the patched gate; against the old gate the new
  case is a MISMATCH (discriminating). F-21: run the reference with `VC_LOADTEST_HARNESS` until the clone has the gate.
- Step 4: `K6_Platform/tools/update/` (Update.js, CheckHeaders.js, analyzeUsage.js, HAR/har.har) deleted in the harness
  (`392f22b`, worktree `vc-loadtests-v1`, nothing referenced it). Pool password rotation = human gate C, steps in
  human-gates.md §v1 (admin resetpassword, KB-68941491).
- Step 6: commands renamed before the release (D-034): `commands/loadtest-stand.md` → `loadtest-data.md`, every
  `/loadtest-stand` in the plugin (code messages, README, knowledge, fixtures' expected text, vc-init's comment) →
  `/loadtest-data`; chain step `stand` → `data` (`CHAIN_STEPS`; a chain written before reads its old `stand` entry).
  Unchanged: the bridge tool `loadtest-stand`, `stand.json` / `kind: vc-loadtest-stand`, `stand-step.mjs`. No
  `/loadtest-build` in v1. The spec keeps the old name until it is edited for the target architecture (F-22).
  Reference 90/90 (with `VC_LOADTEST_HARNESS`), bridge 142/0, context:check exit 0.
- Step 7: release prepared (`release-v1.md`): marketplace entry for vc-loadtest, catalog 0.15.0 → 0.16.0,
  CHANGELOG entries vc-loadtest 0.1.0 (new) and vc-init 0.12.0 (its `--ref` line corrected to `loadtest/sprint-NN-NN`
  + the test-mode pin), tags `vc-init--v0.12.0` then `vc-loadtest--v0.1.0`. Offline battery exit 0 (6 commands);
  env/live ones not run. Waits on the full run (gates A, D) and gate E.
- Gate A: #222 was already merged into #221 (`d707306`); the two local harness commits rebased onto it
  (`7bb8b38` gate, `054dcb6` tools/update removal; worktree `vc-loadtests-v1`, not pushed).
- Step 5 (live, gate D yes for each): `chain.mjs begin --sprint 99-01 --profile sprint-closed --assume-script-current`
  → `loadtest/sprint-99-01` cut and pushed at `d707306`. `/loadtest-data`: check NO-GO `ORDERS_LEFT` (1 Group3 order
  after the zero point) → sales saved → cleanup asked in chat (no `cleanup.allow`), yes → 1 deleted → clear-carts 0 →
  restock 0 → repeat check GO. Run dispatched: `lt-sprint-closed-20261211-103303Z-a7fa` (GitHub 48764719081).
  Notes: the redactor masks the pool login prefix in the cleanup question (F-12, closes with gate C); vc-secrets
  resolved its install from another worktree (`this directory belongs to none of the 9 installs`) — works, check after
  the release.
- Step 5 done: the run finished 2026-12-11 (k6 success), registered (`run.json` complete), `/loadtest-report … --no-publish`
  → PASS, unofficial (`script:"assumed"`, not a baseline), all thresholds met (p95 overall 322 ms vs 10117), 1.1
  completed orders/min on the plateau; history `bd93f7c` pushed to `loadtest/sprint-99-01`. No Jira. The harness gate
  refuses this verdict. Chain: run done, report done.

## Phase after v1 (D-038), 2026-12-14
- `archive/k6-harness-12.26` pushed (= harness `main` 38a13f8). `loadtest-plugin` pushed clean from `main`; worktree
  `/home/danil/_VIRTO/vc-loadtests-plugin`; the harness changes squashed into `76ba5eb` (local, not pushed).
- Local stack: manifest from `vc-deploy-dev@vcptcore-loadtest` (platform 3.1076.0, 85 modules) →
  `qa-local-env provision -Mode backend -DbProvider sqlserver` started.
- Local stack up (`qa-local-env`, backend, sqlserver, fresh DB): platform 3.1076.0 on localhost:8090, all modules OK.
- Full restore of the owner's stand backup (`vc_backup_20261208125454`, 2026-12-08 12:54 = the stand's zero point;
  platform 3.1076.0, 25 modules, every section on, encrypted — password in vc-secrets `loadtest-backup-password`)
  into the empty DB, through the plugin's platform-api and a vc-secrets task (debug script, not committed):
  upload 1 s, import 1352 s (Security ≈350 s for 10 035 users, Orders ≈970 s for 29 057 orders), reindex 130 s,
  total 1484 s ≈ 25 min. Errors: import 2 (one variation skipped — property name `NFC_` fails the current
  validation; the Catalog summary line), index 1 (not yet read). Restored: 10 000 `JmeterAccount*` users,
  10 106 members, 1 473 products, 644 inventory rows, 0 carts (carts are not in a backup).

## 2026-12-14 — D-040 (variant A): own settings, /loadtest-init without /project-init

- Code: `.vc-loadtest/config.json` replaces the profile block (old block still read); `/loadtest-init` asks only
  stand URL + admin login (+ optional Jira); `check` signs in the admin and one load account; loopback stand
  (`localhost:<port>`, http only there) in the bridge pin, the stand URL check and the API transport.
- Checks: bridge tests 142/142, `loadtest:reference` 90/90, `context:check` exit 0. Commit `dd328de6` (not pushed).
- Clean clone of `loadtest-plugin` at `~/_VIRTO/lt-client`: `propose` read repo, workflows and branch by itself;
  `apply --stand-url http://localhost:8090 --admin-login admin --ref loadtest-plugin --shim <worktree run.mjs>`
  wrote the config, the tasks (`host=localhost:8090`, `ref=loadtest-plugin`) and VC_RUN/VC_SECRETS; git tree clean.
- Noticed: with no Jira the declaration writer warns "the jira axis is not a PAT" (reads as an error, it is not);
  `vc-init-onboard` is declared too (harmless). Both → followups F-27.
- Waiting on the operator: `vc-secrets set` ×3 and `trust` in lt-client, then `init.mjs check`.

## 2026-12-14 — D-041 + D-042: init from an empty folder, short profile through vc-init

- D-041: `/loadtest-init` starts in an empty folder — repository URL (GitHub or Azure Repos, read from the link),
  `bootstrap` → token + trust → `clone` through the bridge (git-gh / git-ado) → scan → `apply`. Azure: detected,
  recorded, cloned; Azure Pipelines not built (F-28). Empty repository: stop (F-29).
- D-042 (owner: «нужна только нагрузка, зачем заставлять» → вариант 2): settings back in `project-profile.json`
  (`loadtest` block through `profile-set.mjs`); vc-init's new `profile-minimal.mjs` writes a SHORT profile when none
  exists (`onboarding.complete: false, by: "loadtest"`); vc-fix / vc-test / vc-perf stop on it with "run /project-init
  to complete it"; `gen-profile.mjs` (the full /project-init) sets it complete. `.vc-loadtest/config.json` (D-040) is gone.
- Checks: bridge + plugin tests 156/156, repo unit tests on the profile 873/873, reference 90/90, context:check and
  env:sync:check green; smoke in scratch folders: short profile created/kept, the three consumers stop (exit 2).
- Release note (gate E): this branch is behind main on vc-fix (main 0.21.1) and vc-test (main 0.22.0). At the merge
  with main: vc-fix, vc-test, vc-perf each get a patch bump above main's (their loaders now stop on a short profile);
  vc-init stays 0.12.0 (new: profile-minimal.mjs, the `onboarding` field); vc-loadtest needs vc-init >= 0.12.0.
- Next: the owner runs `/loadtest-init` from an empty folder against the local stack.
