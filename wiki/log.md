# Log

## [2026-12-22] ingest | Решение об администраторах бота

- Добавлена страница `wiki/modules/authorization-and-admins.md`: администраторы = `config.telegram.allowedUserIds` (`src/config.ts`, `src/bot/middleware/auth.ts`), отдельного списка админов нет. Основание: решение оператора 2026-12-22.
- Обновлены `wiki/index.md` и `wiki/_sidebar.md`.
- Проверка: `npm run check:wiki`.

## [2026-12-04] ingest | Согласование числовых ограничений оператором

- `wiki/modules/numeric-limits.md`: добавлен раздел «Согласовано оператором (2026-12-04)» с версией 0.68.1. Согласованы сохраняемые значения, включая `TELEGRAM_NOT_ACCEPTED_STATUSES = {400, 413, 429}` и параметры тестов 60 с и 300 с. Построчные `remove` этим изменением не выполнены.
- Проверка: `npm run check:wiki`.

## [2026-12-04] ingest | Инвентаризация числовых ограничений

- Добавлена страница `wiki/modules/numeric-limits.md`: ограничения из `src/` с доказательствами (официальные URL Telegram Bot API, открыты 2026-12-04) и без них, предложения keep / keep-needs-source / remove. Значения не финальны до согласования с пользователем.
- Обновлены индекс, sidebar.

## [2026-12-01] ingest | Полный функциональный каталог и bootstrap reverse tunnel

- Добавлены страницы `wiki/modules/` по темам и маршрутизации, сессиям/OpenCode, серверам/onboarding, мониторингу, stack/CLI, задачам/оркестрации, DevOps/квотам, аудио/STT/TTS и аудиокнигам.
- Добавлены `wiki/docs/readme-and-commands.md`, `wiki/docs/contributing.md` и полное руководство `wiki/docs/local-opencode-reverse-tunnel.md` для локальной машины Windows/Linux, центрального хоста и подхвата сервера ботом.
- Обновлены индекс, sidebar, общие страницы и регламент wiki; добавлена команда проверки `npm run check:wiki` и checker `scripts/check-wiki.mjs`.
- Исправлены найденные при аудите сведения: OpenCode API default port `4096`, V2 API paths, SSH reverse-forward `permitlisten`, режим `tunnel` и исключение loopback URL из текущего remote monitor.

## [2026-11-26] init | Инициализация структуры wiki проекта opencode-telegram-group-topics-bot

- Создан каркас Docsify: `wiki/index.html`, `wiki/_sidebar.md`.
- Зафиксирован источник рабочего снимка: коммит `f517aa89003ca17b6e76c0021f5db00a7e975e7e` (релиз v0.60.1), см. `wiki/raw/SOURCE-SNAPSHOT.md`.
- Созданы базовые страницы ядра wiki:
  - `wiki/overview.md` — обзор архитектуры, границы системы, ролевая модель тем Telegram, особенность классификатора loopback-мониторинга.
  - `wiki/pipeline.md` — сквозной конвейер вызова от Telegram через OpenCode V2 API/SSE до пользователя и транспортная схема SSH reverse tunnel.
  - `wiki/index.md` — полный каталог страниц wiki со сводками по каждому документу.
  - `wiki/docs/wiki-maintenance.md` — руководство по сопровождению wiki, синтаксис frontmatter и викиссылок, валидатор `npm run check:wiki`.
- Добавлен скрипт проверки `scripts/check-wiki.mjs` и npm-команда `check:wiki` без внешних зависимостей.

## [2026-12-05] ingest | Администратор выполняет команды в удалённых темах

- Исправлены `wiki/modules/servers-and-onboarding.md` (раздел 5) и `wiki/docs/readme-and-commands.md` (раздел 4): `REMOTE_EXCLUDED_COMMANDS` ограничивает только список мастера для участников, администратор может выполнять любую команду в удалённой теме; пять General-only команд выполняются в origin General. Путь исправлен на `src/bot/commands/remote_se.ts`.
- Источники: `src/bot/scope.ts` (`resolveAdminRemoteOriginContext`), `src/bot/middleware/auth.ts`, спецификация `docs/superpowers/specs/2026-12-05-remote-admin-all-commands-design.md`.
- Проверка: `npm run check:wiki`.

## [2026-12-04] ingest | consumer alert outbox в DevOps-модуле

Источники: `src/devops/alert-outbox.ts`, `src/devops/scheduler.ts`, релиз v0.66.1 (`803eb6a`), `tests/devops/alert-outbox.test.ts`.
Затронуто: `modules/devops-and-quotas` (раздел 2a, `updated`, `sources`), `log`.
Результат: описан consumer outbox (схема, курсор по байтам, at-least-once, лимит 10 за tick, дедупликация 200). Сквозная доставка от producer до топика не подтверждена на живом стеке: таймер ещё без `--alert-sink telegram`.
Проверка: `npm run check:wiki` OK (19 страниц).
