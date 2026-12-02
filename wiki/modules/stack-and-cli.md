---
title: Управление стеком, CLI и жизненный цикл сервисов
type: module
tags: [stack, cli, runtime, systemd, opencode-stack, process-manager]
updated: 2026-11-26
sources: [src/cli.ts, src/cli/args.ts, src/runtime/mode.ts, src/runtime/paths.ts, src/process/manager.ts, src/bot/commands/definitions.ts]
---

# Управление стеком, CLI и жизненный цикл сервисов

Проект предоставляет два взаимодополняющих интерфейса управления: командную строку (CLI) для системного запуска бота на хосте и Telegram-команды для управления сервером OpenCode непосредственно из мессенджера.

## 1. Режимы работы среды (Runtime Modes)

Модуль `src/runtime/mode.ts` разделяет среду запуска на два изолированных режима:

1. **`sources` (Режим разработки)**:
   - Бот запускается напрямую из локального клона репозитория или рабочего дерева `git worktree`.
   - Конфигурационные файлы (`.env`, `settings.json`, `servers.json`) считываются из текущей рабочей директории процесса (`process.cwd()`).
   - Логи и временные файлы сохраняются в локальных подкаталогах `logs/` и `run/`.
2. **`installed` (Установленный сервис)**:
   - Используется при глобальной установке через `npm install -g` или при работе в виде системной службы.
   - Рабочие директории определяются модулем `src/runtime/paths.ts` в соответствии со стандартами операционной системы:
     - **Linux**: `$XDG_CONFIG_HOME/opencode-telegram-group-topics-bot` (по умолчанию `~/.config/opencode-telegram-group-topics-bot`);
     - **macOS**: `~/Library/Application Support/opencode-telegram-group-topics-bot`;
     - **Windows**: `%APPDATA%\opencode-telegram-group-topics-bot`.
   - Каталог можно переопределить переменной окружения `OPENCODE_TELEGRAM_HOME`.

Выбор режима задаётся аргументом командной строки `--mode installed|sources` либо переменной `OPENCODE_TELEGRAM_RUNTIME_MODE`.

## 2. Командная строка CLI (`src/cli.ts`)

Консольная утилита `opencode-telegram-group-topics-bot` (скомпилированный файл `dist/cli.js`) предоставляет команды управления процессом бота:

```bash
# Запуск бота на переднем плане (foreground)
opencode-telegram-group-topics-bot start [--mode installed|sources]

# Запуск в фоновом режиме демона (поддерживается только для режима installed)
opencode-telegram-group-topics-bot start --daemon

# Проверка статуса демона (PID, время работы, путь к логу)
opencode-telegram-group-topics-bot status

# Остановка фонового демона
opencode-telegram-group-topics-bot stop

# Вывод эффективных путей конфигурации
opencode-telegram-group-topics-bot config [--mode installed|sources]

# Добавление нового сервера в реестр через консоль
opencode-telegram-group-topics-bot server add <ip> --key <path> [--id <id>] [--name <name>] [--dry-run]
```

## 3. Команды управления стеком из Telegram

Для управления сервером OpenCode из чата Telegram зарегистрированы команды:

| Команда | Описание | Зарегистрированное имя в коде |
|---|---|---|
| `/start_oc` | Запуск стека OpenCode на активном сервере | `BOT_COMMAND.OPENCODE_START` (`start_oc`) |
| `/stop_oc` | Остановка стека OpenCode на активном сервере | `BOT_COMMAND.OPENCODE_STOP` (`stop_oc`) |
| `/restart_oc` | Перезапуск стека OpenCode на активном сервере | `BOT_COMMAND.OPENCODE_RESTART` (`restart_oc`) |
| `/service <action> <name>` | Управление отдельным сервисом стека (`start`, `stop`, `restart`) | `BOT_COMMAND.SERVICE` (`service`) |

> **Обратите внимание на расхождение с устаревшей документацией:**
> В некоторых исторических руководствах и файлах описания фигурировали имена `/opencode_start`, `/opencode_stop`, `/opencode_restart`. В реальной кодовой базе (файл `src/bot/commands/constants.ts` и `definitions.ts`) команды зарегистрированы под краткими именами: `/start_oc`, `/stop_oc`, `/restart_oc`.

## 4. Менеджер локальных процессов (`src/process/manager.ts`)

При локальном развёртывании без внешнего оркестратора бот может самостоятельно управлять дочерним процессом OpenCode (`opencode serve`):
- Запускает процесс через `child_process.spawn`.
- Сохраняет PID запущенного процесса в `settings.json`.
- При перезапуске бота метод `initialize()` проверяет жизнеспособность процесса по сохранённому PID через проверку сигналов (`process.kill(pid, 0)`). Если процесс завершился, выполняется очистка устаревших метаданных.

## 5. Эксплуатация в production-инфраструктуре

На production-хостах бот и компоненты OpenCode запускаются как сервисы под управлением systemd и скрипта стека `opencode-stack.sh`. Запрещается запускать параллельные неконтролируемые экземпляры через фоновый `npm start` или `nohup`, так как множественные подключения к Telegram Bot API приводят к конфликтам `409 Conflict: terminated by other getUpdates request`.

## Связанные разделы

- [[modules/servers-and-onboarding]] — Реестр серверов и параметры удалённых подключений.
- [[docs/readme-and-commands]] — Полный перечень команд оператора бота.
- [[docs/contributing]] — Регламент разработки и тестирования проекта.
