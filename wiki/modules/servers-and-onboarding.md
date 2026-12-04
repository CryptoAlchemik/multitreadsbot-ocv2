---
title: Реестр серверов, онбординг и удалённое управление
type: module
tags: [servers, registry, onboarding, management, ssh, security, remote-sessions]
updated: 2026-12-05
sources: [src/server/registry.ts, src/server/types.ts, src/server/management.ts, src/server/onboarding/service.ts, src/bot/commands/server.ts, src/bot/commands/remote_se.ts, src/bot/middleware/auth.ts, src/bot/scope.ts]
---

# Реестр серверов, онбординг и удалённое управление

Бот поддерживает работу с несколькими независимыми экземплярами OpenCode (локальными и удалёнными), объединёнными в единый реестр серверов.

## 1. Реестр серверов (`servers.json`)

Конфигурация серверов загружается модулем `src/server/registry.ts` из файла `servers.json`. Структура файла описывается интерфейсом `ServerConfig` (`src/server/types.ts`):

```json
{
  "defaultServerId": "local-main",
  "servers": [
    {
      "id": "local-main",
      "name": "Основной сервер",
      "stage": "prod",
      "enabled": true,
      "api": {
        "url": "http://localhost:4096",
        "username": "opencode",
        "passwordEnv": "OPENCODE_SERVER_PASSWORD"
      },
      "management": {
        "mode": "stack",
        "stackScript": "/var/opt/multitreadsbot-ocv2/opencode-stack.sh"
      },
      "policy": {
        "requiresConfirmation": false
      }
    }
  ]
}
```

### Безопасность и хранение секретов

- Пароли и токены аутентификации **никогда не сохраняются в открытом виде** в файле `servers.json`.
- В блоке `api` задаётся поле `passwordEnv`, указывающее имя переменной окружения (например, `REMOTE_HOST_OPENCODE_PASSWORD`), из которой бот динамически считывает пароль во время работы.

## 2. Реализованные режимы управления (`management.mode`)

Модуль `src/server/management.ts` определяет поведение бота при вызове команд управления жизненным циклом (`/start_oc`, `/stop_oc`, `/restart_oc`, `/service`):

1. **`mode: "stack"` (Реализован)**:
   - Предназначен для серверов, управляемых скриптом стека (например, `opencode-stack.sh`).
   - Если указан `sshAlias`, скрипт запускается на удалённой машине через SSH: `ssh <sshAlias> <stackScript> <action>`.
   - Если `sshAlias` не задан, скрипт запускается локально.
2. **`mode: "external"` (Реализован)**:
   - Предназначен для внешних инстансов OpenCode, обратных SSH-туннелей (Reverse Tunnel) и сторонних серверов.
   - Бот взаимодействует с сервером только через HTTP API.
   - Попытка выполнить команды управления стеком для внешнего сервера возвращает ошибку: `Server <id> is external-managed`.
3. **`mode: "systemd"`, `"command"`, `"tunnel"` (Только типы / Не реализованы)**:
   - Эти режимы присутствуют в описании интерфейсов TypeScript, но метод `run()` в `src/server/management.ts` явно возвращает ошибку:
     ```typescript
     if (server.management.mode !== "stack") {
       return { success: false, error: `Management mode ${server.management.mode} is not implemented in MVP` };
     }
     ```
   - Для всех сценариев с SSH-туннелями и внешними сервисами следует использовать `management.mode: "external"`.

## 3. Мастер онбординга нового сервера (`/server`)

Команда `/server <alias|ip>` запускает пошаговый мастер добавления нового хоста в стек (`src/server/onboarding/service.ts`):

- **Ввод реквизитов**: если передан IP-адрес, бот запрашивает путь к приватному SSH-ключу; если передан готовый SSH-алиас, он используется напрямую.
- **Восстановление и развёртывание**: мастер позволяет выбрать компоненты стека OpenCode, настроить синхронизацию репозиториев Git и при необходимости развернуть копию бота на целевом хосте.
- **Потоковый лог**: прогресс подключения и выполнения шагов отображается в Telegram с обновлением статусного сообщения.

## 4. Политики подтверждения операций (`ServerPolicyConfig`)

В блоке `policy` конфигурации сервера можно ограничить выполнение критических операций:
- `requiresConfirmation: true`: перед запуском команд, влияющих на инфраструктуру, бот требует явного подтверждения в чате.
- `protectedActions`: список защищённых действий (`prompt`, `start`, `stop`, `restart`, `commands`, `scheduledTask`, `service`).

## 5. Сессии в удалённых супергруппах (`/remote_se`)

Команда `/remote_se` (`src/bot/commands/remote_se.ts`) позволяет администратору создать изолированную сессию в другой (удалённой) супергруппе Telegram:
- Администратор указывает целевой `chat_id` супергруппы и список разрешённых Telegram ID пользователей.
- Пользователи этой удалённой группы получают доступ исключительно к своему топику и базовым командам `/status` и `/new` в рамках выделенного проекта.
- Ограничение для участников задаётся `allowedCommands` привязки топика (`isRemoteCommandAllowed` в `src/bot/middleware/auth.ts`). Список `REMOTE_EXCLUDED_COMMANDS` влияет только на команды, которые мастер может выдать участникам, и не запрещает их администратору.
- Администратор (`TELEGRAM_ALLOWED_USER_ID`) может выполнять в удалённой теме любую команду бота, включая `/servers`, `/start_oc` и `/devops`.
- Пять команд, доступных только в General (`/new`, `/remote_se`, `/whisper`, `/whisper_book`, `/whisper_model`), при вызове администратором из удалённой темы выполняются в General-чате администратора, из которого создана эта привязка (`resolveAdminRemoteOriginContext` в `src/bot/scope.ts`).

## Связанные разделы

- [[modules/server-monitor]] — Мониторинг доступности серверов и ограничение loopback-туннелей.
- [[modules/stack-and-cli]] — Управление стеком через CLI и системные службы.
- [[docs/readme-and-commands]] — Список команд администрирования серверов.
