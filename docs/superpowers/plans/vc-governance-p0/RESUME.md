# vc-governance P0 — где мы сейчас (2026-12-24) и как продолжить

Точка возобновления VCST-7135. Работай на русском. Состояние критериев — [progress.md](progress.md) (на 2026-12-07,
с тех пор код не менялся), решения — [decisions.md](decisions.md), человеческие шаги — [human-gates.md](human-gates.md),
приёмка — [acceptance-runbook.md](acceptance-runbook.md), описания PR — `pr-1-quick-fixes.md`, `pr-2-vc-init.md`,
`pr-3-vc-governance.md`.

## Ветки в VirtoCommerce/ai-tools

| Ветка | Что | Сверх main | Отстаёт от main |
|---|---|---|---|
| `feat/VCST-7135-agent-governance` (03e0359a) | спека `docs/superpowers/specs/2026-11-30-vc-governance-design.md` (ревизия 04.12), бриф P0 `docs/superpowers/plans/2026-12-07-vc-governance-p0-goal.md`, агент `.claude/agents/owner-proxy.md` | 2 | 93 |
| `governance/pr1-quick-fixes` (e84164a0) | быстрые исправления, vc-fix 0.21.1 | 8 | 84 |
| `governance/pr2-vc-init` (69e8163c) | vc-init 0.12.0 | 5 | 84 |
| `governance/pr3-vc-governance` (этот файл) | плагин vc-governance 0.1.0 и журнал P0 | 23 | 84 |

Ни один PR не открыт. Все ветки запушены, локальных изменений нет. Неотслеживаемая копия спеки в основном клоне
ai-tools (`docs/superpowers/specs/2026-11-30-vc-governance-design.md`, черновик от 02.12) устарела: верная версия — в ветках.

## Состояние P0

- Все критерии M1–M12 и быстрые исправления доказаны офлайн или готовы к приёмке по runbook.
- Тесты 396/396 на b0345b39; guard p95 46–59 мс при лимите 150 мс (Linux); правила укладываются в 8 000 символов.
- Не сделано, всё это человеческие шаги: Windows-проверки, установка пилотного маркетплейса, политика клиента из
  приватного репозитория, правила релиза (tag ruleset, CODEOWNERS, обязательное ревью main), двухнедельный пилот.

## Что мешает PR (проверено 2026-12-24 через `git merge-tree` с main)

- Версии ушли вперёд: в main vc-fix 0.21.3, vc-init 0.15.1, vc-test 0.22.2. Ветки берут vc-fix 0.21.1 и vc-init
  0.12.0, поэтому номера нужно поднять выше main (vc-fix 0.21.4, vc-init 0.16.0 или по правилам репозитория).
- Конфликты pr3 с main: `CHANGELOG.md`, `CLAUDE.md`, `plugins/vc-init/.claude-plugin/plugin.json`,
  `plugins/vc-init/README.md`, `plugins/vc-init/bridge/run.mjs` (мост vc-init сильно менялся ради vc-loadtest).

## Следующие шаги

1. Перебазировать pr1 → pr2 → pr3 на текущий main, разрешить конфликты, поднять версии, прогнать тесты
   (`test-floor.mjs`, мост vc-init) и `npm run context:check`.
2. Открыть PR по порядку pr1, pr2, pr3 — только после «да» владельца; сливает владелец.
3. Человеческие шаги из human-gates.md: пилотная ветка маркетплейса, приватный репозиторий политики, правила релиза.
4. acceptance-runbook.md (Windows, установка, канарейки), затем двухнедельный пилот.

## Промпт для продолжения (вставить в Claude Code в клоне ai-tools)

> Продолжаем VCST-7135: плагин vc-governance, этап P0. Прочитай `docs/superpowers/plans/vc-governance-p0/RESUME.md`
> в ветке `governance/pr3-vc-governance` VirtoCommerce/ai-tools, затем progress.md и human-gates.md рядом с ним.
> Источник истины — спека и бриф в ветке `feat/VCST-7135-agent-governance`. Задача: перебазируй три ветки на текущий
> main (сделай это в отдельных worktree), разреши конфликты, подними версии выше main, прогони тесты и
> context:check. Потом скажи, что готово к PR, и перечисли человеческие шаги. PR не открывай без моего согласия.
> Отвечай по-русски.
