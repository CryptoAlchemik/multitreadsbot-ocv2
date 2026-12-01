---
title: Мониторинг доступности серверов и оповещения
type: module
tags: [monitoring, health-check, server-monitor, availability, failover, loopback-limitation]
updated: 2026-11-26
sources: [src/server-monitor/runtime.ts, src/server-monitor/notifier.ts, src/server-monitor/mute-handler.ts, src/server-monitor/types.ts]
---

# Мониторинг доступности серверов и оповещения

Фоновый сервис мониторинга (`src/server-monitor/runtime.ts`) осуществляет периодическую проверку доступности серверов из реестра `servers.json`, фиксирует инциденты недоступности и отправляет оповещения администратору.

---

> ### ⚠️ КРИТИЧЕСКОЕ ОГРАНИЧЕНИЕ: КЛАССИФИКАЦИЯ `isRemoteServer()` И LOOPBACK-ТУННЕЛИ
>
> В функции `isRemoteServer(server: ServerConfig)` модуля `src/server-monitor/runtime.ts` реализовано следующее правило классификации:
>
> ```typescript
> export function isRemoteServer(server: ServerConfig): boolean {
>   if (server.management.mode === "stack" && Boolean(server.management.sshAlias)) {
>     return true;
>   }
>
>   try {
>     const parsed = new URL(server.api.url);
>     return parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1";
>   } catch {
>     return false;
>   }
> }
> ```
>
> **Следствие для архитектуры обратных туннелей (Reverse Tunnel)**:
> Сервер, подключённый через локальный обратный SSH-туннель с адресом API вида `http://127.0.0.1:<port>` или `http://localhost:<port>` и режимом `management.mode: "external"`, **не считается удалённым** (`isRemoteServer` возвращает `false`).
>
> Соответственно, в текущей версии кодовой базы **такой сервер исключается из списка фонового опроса доступности и не мониторится сервисом `server-monitor`**. Любые утверждения о том, что обратный SSH-туннель на loopback-интерфейсе автоматически отслеживается монитором, являются неверными для текущей реализации.

---

## 1. Периодичность опроса и проверка здоровья

Фоновый цикл мониторинга запускается с настраиваемым интервалом (по умолчанию 60 секунд, `DEFAULT_INTERVAL_MS = 60 * 1000`):

1. Запрашивается список всех включённых серверов (`server.enabled === true`).
2. Применяется фильтр `isRemoteServer(server)`.
3. Для каждого отобранного сервера вызывается метод проверки здоровья `deps.checkHealth(server)`:
   - Проверяется доступность эндпоинта OpenCode API через HTTP GET;
   - Замеряется время ответа и статус HTTP 200 OK.

## 2. Фиксация сбоев и переходы состояний (UP ➔ DOWN)

При первой неудачной попытке проверки здоровья:
- Формируется событие перехода состояния `kind: "down"`.
- Администратору в Telegram отправляется уведомление о сбое (`src/server-monitor/notifier.ts`).
- В персистентном хранилище `settings.json` создаётся запись `ServerAvailabilityRecord`:
  - `unavailableSince`: метка времени начала сбоя в формате ISO;
  - `lastError`: описание ошибки (например, `Health check failed` или детали сетевого таймаута);
  - `nextNotificationAt`: время следующего напоминания;
  - `notificationIntervalMs`: начальный интервал повтора (60 секунд, `FIRST_REMINDER_INTERVAL_MS`);
  - `notificationsMuted: false`: признак отключения звука/уведомлений.

## 3. Напоминания и экспоненциальная задержка (Exponential Backoff)

Если сервер остаётся недоступным, монитор не спамит сообщениями на каждом цикле проверки, а использует алгоритм экспоненциальной задержки:

- Первое напоминание отправляется через 1 минуту (`FIRST_REMINDER_INTERVAL_MS = 60_000`).
- С каждым последующим напоминанием интервал удваивается:
  ```typescript
  const nextInterval = Math.min(reminderDelay * 2, MAX_REMINDER_INTERVAL_MS);
  ```
- Максимальный интервал ограничен 12 часами (`MAX_REMINDER_INTERVAL_MS = 12 * 60 * 60 * 1000`).
- В тексте напоминания отображается общее время простоя (Downtime).

## 4. Отключение уведомлений (Mute)

В сообщении о сбое Telegram-бот выводит инлайн-кнопку отключения уведомлений (`src/server-monitor/mute-handler.ts`).
- При нажатии флаг `notificationsMuted` в записи доступности устанавливается в `true`.
- Монитор продолжает отслеживать доступность в фоновом режиме, но прекращает отправку повторных напоминаний до момента восстановления.

## 5. Восстановление доступности (DOWN ➔ UP)

Когда сервер снова успешно проходит проверку здоровья после зафиксированного сбоя:
- Монитор отправляет уведомление о восстановлении (`kind: "up"`), указывая общую продолжительность инцидента.
- Запись инцидента удаляется из `settings.json` вызовом `clearAvailability(serverId)`.
- Состояние сбрасывается в исходное.

## 6. Проверка резервного сервера (Failover Hook)

В архитектуре предусмотрен специальный хук `runFailoverCheck` для назначенного сервера (`biohackingServerId`). При фиксации сбоя этого сервера монитор выполняет дополнительную диагностику готовности резервного узла и включает статус резервирования в отчёт об аварии.

## Связанные разделы

- [[modules/servers-and-onboarding]] — Реестр серверов и параметры подключений.
- [[overview]] — Общие архитектурные ограничения проекта.
- [[docs/readme-and-commands]] — Команды оператора и проверка статуса.
