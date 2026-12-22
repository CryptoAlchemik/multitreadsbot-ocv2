---
title: Полный индекс wiki
type: catalog
tags: [index, catalog, wiki]
updated: 2026-11-26
---

# Полный индекс wiki

Каталог всех существующих страниц wiki проекта `opencode-telegram-group-topics-bot`. В индекс включаются только созданные и верифицированные документы.

## Основные разделы

- [[overview]] — Обзор проекта, архитектурные слои, границы системы, ролевая модель тем Telegram и ограничения удалённого мониторинга.
- [[pipeline]] — Сквозной конвейер обработки сообщений от интерфейса Telegram через OpenCode V2 API и поток SSE до отправки ответа, а также транспортная схема через SSH reverse tunnel.

## Документация и регламенты

- [[docs/readme-and-commands]] — Практический старт для оператора, каталог актуальных команд и зафиксированные расхождения с README/PRODUCT.
- [[docs/contributing]] — Правила веток, проверок, коммитов и релизного процесса.
- [[docs/local-opencode-reverse-tunnel]] — Полный путь от локальной машины Windows/Linux через SSH reverse tunnel до выбора сервера в боте.
- [[docs/wiki-maintenance]] — Руководство по ведению и структуре wiki: схема frontmatter, синтаксис викиссылок, валидация через `npm run check:wiki` и правила фиксации изменений.

## Функциональные модули

- [[modules/topics-and-routing]] — Роли Telegram-тем, scope-изоляция, блокировка интеракций и статусные карточки.
- [[modules/sessions-and-opencode]] — Проекты, сессии, OpenCode V2 SDK/SSE, модели, вопросы и разрешения.
- [[modules/servers-and-onboarding]] — Реестр серверов, режимы управления, политики, onboarding и удалённые сессии.
- [[modules/server-monitor]] — Классификация, здоровье серверов, уведомления DOWN/UP, mute и backoff.
- [[modules/stack-and-cli]] — Runtime modes, CLI, конфигурационные пути и lifecycle stack services.
- [[modules/tasks-and-orchestration]] — Расписания, цели, субагенты и глобальный orchestrator.
- [[modules/devops-and-quotas]] — DevOps dashboard/watchdog, quota reporting и ручной triage.
- [[modules/audio-and-transcription]] — STT, транскрибация, MCP media downloads и TTS.
- [[modules/audiobook]] — Создание аудиокниг из файлов, синтез глав и доставка альбомов.
- [[modules/numeric-limits]] — Инвентаризация числовых ограничений в `src/` с признаком доказательства (PROOF-SOURCED / NO PROOF) и предложением действия.
- [[modules/authorization-and-admins]] — Решение 2026-12-22: администраторы бота = `config.telegram.allowedUserIds`, отдельного списка админов нет; проверка в `auth.ts`.

## Журнал и аудит источника

- [[log]] — Накопительный журнал изменений wiki (append-only audit log).
- [[raw/SOURCE-SNAPSHOT]] — Сведения о базовом коммите снимка репозитория (`f517aa89003ca17b6e76c0021f5db00a7e975e7e`), статусе незакоммиченных изменений и границах авторитетности.
