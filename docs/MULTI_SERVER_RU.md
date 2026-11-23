# Руководство по multi-server плагину

Этот документ описывает, как устроена поддержка нескольких OpenCode серверов в Telegram-боте, как ее настроить и как подключать новый сервер.

## Для кого это руководство

Руководство рассчитано на разработчика или администратора, который уже развернул центральный Telegram-бот и хочет управлять несколькими OpenCode окружениями из одного интерфейса: локальным dev, staging, prod или отдельными серверными стеками.

## Что решает плагин

Multi-server плагин превращает один экземпляр бота в control plane для нескольких OpenCode серверов.

- Один Telegram-бот опрашивает Telegram API.
- Каждый Telegram scope хранит выбранный OpenCode сервер.
- General topic используется для выбора сервера, проекта и создания новых сессий.
- Новые session topics наследуют выбранный сервер и после создания остаются привязанными к нему.
- `/status`, `/projects`, `/sessions`, `/new`, `/open`, `/ls`, `/commands`, `/mcps`, `/task`, `/tasklist` и prompt routing идут через scoped server client.
- `/opencode_start`, `/opencode_stop`, `/opencode_restart` и `/service` управляют стеком выбранного сервера.

## Основные файлы

### `servers.json`

`servers.json` отвечает за реестр серверов и маршрутизацию:

- ID и отображаемое имя сервера.
- URL OpenCode API.
- имя пользователя и имя env-переменной с паролем.
- способ управления стеком: локально или через SSH.
- путь к `opencode-stack.sh` на целевом хосте.
- политику подтверждений для опасных действий.

Пароли, токены и приватные ключи нельзя хранить в `servers.json`. Для паролей используйте `passwordEnv`, а само значение задавайте в `.env` или защищенном environment-файле.

### `opencode-stack.services.conf`

`opencode-stack.services.conf` отвечает за состав сервисов на конкретном host:

- какие сервисы включены;
- команды запуска;
- директории;
- порты;
- Docker container names;
- systemd unit names;
- health/version checks.

Этот файл должен лежать рядом с `opencode-stack.sh` на соответствующем сервере, если не задан `OPENCODE_STACK_SERVICES_CONFIG`.

### `opencode-stack.sh`

`opencode-stack.sh` выполняет lifecycle операции:

```bash
./opencode-stack.sh start
./opencode-stack.sh stop
./opencode-stack.sh restart
./opencode-stack.sh status --json
./opencode-stack.sh start-service opencode-server
./opencode-stack.sh stop-service openchamber
./opencode-stack.sh restart-service agentmemory
```

Для этого проекта запуск, остановку и рестарт на хосте нужно выполнять через helper script, а не через ручной `npm start`, `node dist/index.js` или прямой kill процесса.

## Где лежит `servers.json`

Бот ищет `servers.json` в зависимости от режима запуска:

- Source mode: `./servers.json` в корне репозитория.
- Installed mode на Linux: `~/.config/opencode-telegram-group-topics-bot/servers.json`.
- Installed mode на macOS: `~/Library/Application Support/opencode-telegram-group-topics-bot/servers.json`.
- Installed mode на Windows: `%APPDATA%\opencode-telegram-group-topics-bot\servers.json`.
- Custom mode: `${OPENCODE_TELEGRAM_HOME}/servers.json`.

Если `servers.json` отсутствует, бот работает в single-server режиме и использует legacy переменные из `.env`: `OPENCODE_API_URL`, `OPENCODE_SERVER_USERNAME`, `OPENCODE_SERVER_PASSWORD`.

## Пример `servers.json`

```json
{
  "defaultServerId": "dev",
  "servers": [
    {
      "id": "dev",
      "name": "Local Dev",
      "stage": "dev",
      "enabled": true,
      "api": {
        "url": "http://127.0.0.1:4096",
        "username": "opencode",
        "passwordEnv": "DEV_OPENCODE_SERVER_PASSWORD"
      },
      "management": {
        "mode": "stack",
        "stackScript": "/var/opt/multitreadsbot-ocv2/opencode-stack.sh",
        "statusFormat": "json"
      },
      "policy": {
        "requiresConfirmation": false
      }
    },
    {
      "id": "prod",
      "name": "Production",
      "stage": "prod",
      "enabled": true,
      "api": {
        "url": "https://opencode-prod.example.com",
        "username": "opencode",
        "passwordEnv": "PROD_OPENCODE_SERVER_PASSWORD"
      },
      "management": {
        "mode": "stack",
        "sshAlias": "opencode-prod",
        "stackScript": "/var/opt/opencode-stack-scripts/opencode-stack.sh",
        "statusFormat": "json"
      },
      "policy": {
        "requiresConfirmation": true,
        "protectedActions": ["prompt", "stop", "restart", "service"]
      }
    }
  ]
}
```

## Поля `servers.json`

| Поле | Обязательное | Описание |
| --- | --- | --- |
| `defaultServerId` | Нет | Сервер по умолчанию. Лучше указывать enabled server. |
| `servers[].id` | Да | Уникальный стабильный ID сервера. Используется в сохраненном состоянии. |
| `servers[].name` | Да | Название, которое показывается в Telegram. |
| `servers[].stage` | Нет | `dev`, `staging`, `prod` или `custom`. |
| `servers[].enabled` | Да | Если `false`, сервер скрыт из `/servers`. |
| `servers[].api.url` | Да | OpenCode API URL. Для удаленных серверов используйте HTTPS. |
| `servers[].api.username` | Нет | Basic Auth username. По умолчанию `opencode`. |
| `servers[].api.passwordEnv` | Нет | Имя env-переменной, где лежит пароль. |
| `servers[].management.mode` | Да | Сейчас основной режим: `stack`. Также в типах есть `external`, `systemd`, `command`, `tunnel`; tunnel пока не production-ready. |
| `servers[].management.sshAlias` | Нет | SSH alias из `~/.ssh/config` для удаленного управления стеком. |
| `servers[].management.stackScript` | Для `stack` | Абсолютный путь к `opencode-stack.sh` на целевом host. |
| `servers[].policy.requiresConfirmation` | Нет | Требовать подтверждения для защищенных действий. |
| `servers[].policy.protectedActions` | Нет | Список действий: `prompt`, `start`, `stop`, `restart`, `commands`, `scheduledTask`, `service`. Реальные confirmation flows сейчас подключены для `prompt`, `stop`, `restart`, `service`. |

## Домашний OpenCode через SSH reverse tunnel

Для домашнего компьютера за NAT без постоянного IP используйте [инструкцию по SSH reverse tunnel](./ssh-reverse-tunnel/README.md). Домашний компьютер сам устанавливает исходящее SSH-соединение; входящие порты на домашнем роутере не нужны. OpenCode дома и порт туннеля на центральном сервере должны слушать только `127.0.0.1`. Существующий API-маршрут проверяется раз в минуту; повторы DOWN идут с удвоением интервала до 12 часов и могут быть отключены для текущего сбоя, но уведомление о восстановлении приходит всегда. Бот не управляет домашней SSH-службой. Инструкция сравнивает штатные менеджеры процессов Windows/Linux и варианты OpenSSH; существующий `management.mode: "tunnel"` пока не поддерживает production-сценарий обратного туннеля.

Используйте отдельную SSH-учётную запись и ключ только для туннеля, без shell и произвольных команд, проверяйте host key центрального сервера и не храните ключи/пароли в `servers.json`. Не настраивайте публичный fallback URL. До подключения администратор должен проверить ограничения SSH-ключа и фактический bind через `ss -ltn`; одной конфигурации клиента недостаточно.

## Как работает выбор сервера в Telegram

1. Откройте General topic.
2. Выполните `/servers`.
3. Выберите сервер кнопкой.
4. Выполните `/projects` и выберите проект на этом сервере.
5. Выполните `/new`, чтобы создать session topic.
6. Работайте внутри созданного topic.

Важно: session topic привязывается к серверу при создании. Если позже переключить сервер в General, уже созданные topics не переедут на новый сервер. Новые topics будут наследовать новый выбор.

## Управление стеком из Telegram

Команды whole-stack управления работают с выбранным сервером:

```text
/opencode_start
/opencode_stop
/opencode_restart
```

Команда `/service` управляет отдельным сервисом выбранного стека:

```text
/service restart opencode-server
/service stop openchamber
/service start agentmemory
```

Для remote server с `sshAlias` бот выполнит команду через SSH:

```text
ssh <sshAlias> <stackScript> status --json
ssh <sshAlias> <stackScript> restart-service opencode-server
```

Для local server без `sshAlias` helper запускается локально.

## Доступность удаленного сервера

`/server_del <ssh-алиас>` мягко отключает удаленный сервер: команда меняет
только `enabled` на `false` в `servers.json`. Она не подключается по SSH, не
останавливает host и не удаляет запись или SSH alias. Отключенный сервер не
показывается в `/servers` и не включается автоматически.

Для enabled remote server штатные lifecycle-команды повторяют SSH-подключение
не более пяти раз, с паузами 1, 2, 4 и 8 минут. После пятой ошибки бот хранит
в `settings.json` временный флаг недоступности, уведомляет General topic и
блокирует следующие lifecycle-команды без нового SSH-подключения.

Раз в четыре часа бот проверяет только enabled серверы с таким флагом. Успешный
`status --json` снимает флаг и отправляет в General уведомление о восстановлении.
`/server <ssh-алиас>` для недоступного сервера предлагает включить сохраненную
конфигурацию сразу или пройти onboarding заново с обновлением существующей записи.

## Автоматическое подключение нового сервера

CLI может выполнить основной pipeline: проверить SSH-ключ, запустить remote restore через `/var/opt/opencode-stack-backup/bootstrap-restore.sh`, отключить Telegram polling на data-plane host, проверить `opencode-stack.sh status --json` и добавить запись в `servers.json`.

```bash
opencode-telegram-group-topics-bot server add <ip> --key <absolute-key-path>
```

Дополнительные параметры:

```bash
opencode-telegram-group-topics-bot server add <ip> \
  --key <absolute-key-path> \
  --id prod-eu-1 \
  --name "Prod EU 1" \
  --remote-bot disable \
  --dry-run
```

`--remote-bot` управляет Telegram polling на remote host:

- `disable` — записать `TELEGRAM_BOT_ENABLED="0"` на удаленном сервере. Это режим по умолчанию для data-plane серверов.
- `keep` — не менять remote Telegram bot settings.
- `new-token` — оставить remote bot включенным, но записать `TELEGRAM_BOT_TOKEN="$<env>"`; имя env задается через `--remote-bot-token-env NEW_REMOTE_BOT_TOKEN`.

При добавлении серверу автоматически присваивается SSH alias вида `opencode-203-0-113-10`. Он записывается управляемым блоком в SSH config пользователя, который запускает центральный бот. Именно этот alias затем используется командами `/status`, `/service`, `/opencode_start`, `/opencode_stop` и `/opencode_restart` через `management.sshAlias`.

Из Telegram используйте:

```text
/server [alias]
```

- Если `[alias]` уже есть в `~/.ssh/config`, бот сразу подключается, используя сконфигурированный хост и ключ без повторного запроса.
- Если алиас не найден или аргумент не передан, бот запросит алиас/IP и путь к SSH-ключу пошагово.
- Логи онбординга и процесса восстановления транслируются прямо в топик Telegram в реальном времени.

После успешного добавления задайте показанную env-переменную `passwordEnv` в `.env` центрального бота и перезапустите центральный bot stack через `opencode-stack.sh restart`.

## Ручное подключение нового сервера

1. Поднимите на новом host OpenCode API и убедитесь, что он доступен из хоста, где запущен центральный бот.
2. Для remote server включите HTTPS и Basic Auth.
3. Добавьте пароль API в `.env` центрального бота, например `PROD_OPENCODE_SERVER_PASSWORD=...`.
4. Если сервер remote, настройте SSH alias в `~/.ssh/config` для пользователя, который запускает бота.
5. Проверьте SSH без интерактивного ввода: `ssh opencode-prod /var/opt/opencode-stack-scripts/opencode-stack.sh status --json`.
6. На remote data-plane host отключите второй Telegram polling process: `TELEGRAM_BOT_ENABLED="0"` в `opencode-stack.services.conf`.
7. Добавьте новый объект в `servers.json` с уникальным `id`, `api.url`, `passwordEnv`, `management.stackScript` и, если нужно, `management.sshAlias`.
8. Перезапустите центральный бот через `opencode-stack.sh restart`.
9. В Telegram выполните `/servers`, выберите новый сервер и проверьте `/status`.
10. Выполните `/projects`, выберите проект и создайте тестовую сессию через `/new`.

## Минимальный checklist для нового сервера

- `id` уникален и не меняется после запуска.
- `enabled` установлен в `true`.
- `api.url` доступен с host центрального бота.
- Удаленный API защищен TLS и Basic Auth.
- `passwordEnv` указывает на существующую env-переменную.
- `sshAlias` работает без password prompt, если стек управляется удаленно.
- `stackScript` существует на целевом host и исполняемый.
- На remote host отключен `TELEGRAM_BOT_ENABLED`, если Telegram polling делает центральный бот.
- Для prod включены подтверждения минимум на `prompt`, `stop`, `restart`, `service`.

## Частые проблемы

### Сервер не появился в `/servers`

Проверьте, что `enabled: true`, JSON валидный, а бот перезапущен после изменения `servers.json`.

### `/status` показывает ошибку авторизации

Проверьте `passwordEnv`: имя переменной в `servers.json` должно совпадать с переменной в `.env` центрального бота.

### Remote stack не управляется

Проверьте `sshAlias`, путь `management.stackScript` и права на запуск script. Команда `ssh <alias> <stackScript> status --json` должна работать без prompt.

### Telegram возвращает `getUpdates 409 Conflict`

На remote host запущен второй bot polling process. Отключите `TELEGRAM_BOT_ENABLED="0"` на remote stack и оставьте polling только на центральном боте.

### Старый topic отправляет задачи не на тот сервер

Это ожидаемо, если topic был создан до переключения сервера. Создайте новый topic после выбора нужного сервера в General.

## Связанные документы

- [Multi-Server Configuration Guide](./MULTI_SERVER.md)
- [Stack Services Configuration Guide](./STACK_CONFIG.md)
