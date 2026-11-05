import type { I18nDictionary } from "./en.js";

export const ru: I18nDictionary = {
  "cmd.description.status": "Статус сервера и сессии",
  "cmd.description.new": "Создать новую сессию",
  "cmd.description.end": "Завершить и архивировать сессию топика",
  "cmd.description.abort": "Прервать текущее действие",
  "cmd.description.stop": "Прервать текущее действие",
  "cmd.description.sessions": "Список сессий",
  "cmd.description.last": "Показать последнее сообщение сессии",
  "cmd.description.last_u": "Показать последние сообщения пользователя",
  "cmd.description.tts": "Аудиоответы: вкл/выкл, сервис и голос",
  "cmd.description.projects": "Список проектов",
  "cmd.description.worktree": "Переключить git worktree",
  "cmd.description.task": "Создать отложенную задачу",
  "cmd.description.tasklist": "Список отложенных задач",
  "cmd.description.commands": "Пользовательские команды",
  "cmd.description.model": "Выбрать модель",
  "cmd.description.agent": "Выбрать режим агента",
  "cmd.description.cleanup": "Закрыть устаревшие темы",
  "cmd.description.opencode_start": "Запустить OpenCode сервер",
  "cmd.description.opencode_stop": "Остановить OpenCode сервер",
  "cmd.description.opencode_restart": "Перезапустить OpenCode сервер",
  "cmd.description.help": "Справка",
  "cmd.description.open": "Добавить проект через обзор папок",
  "cmd.description.ls": "Список содержимого каталога",
  "cmd.description.mcps": "MCP серверы",
  "cmd.description.servers": "Select OpenCode server",
  "servers.message":
    "Текущий сервер: {server}\nОбласть: {scope}\n\nВыберите сервер OpenCode для этой области.",
  "servers.scope.global": "глобальная область",
  "servers.scope.dm": "этот личный чат",
  "servers.scope.general": "этот топик General",
  "servers.scope.topic": "этот топик #{thread}",
  "servers.selected_callback": "Выбран сервер: {name}",
  "cmd.description.server": "Добавить новый OpenCode сервер",
  "cmd.description.server_delete": "Отключить удаленный OpenCode сервер",
  "cmd.description.service": "Управлять сервисом стека",
  "cmd.description.remote_se": "Настроить удаленную сессию",
  "cmd.description.devops": "Открыть топик DevOps и состояния системы",
  "cmd.description.devops_check": "Запустить проверку сторожа (watchdog)",
  "cmd.description.devops_sync": "Предпросмотр синхронизации задач с GitHub (затем подтвердить)",
  "cmd.description.devops_report": "Посмотреть отчет DevOps системы",
  "cmd.description.quotas": "Расход токенов, попадания в квоту и аккаунты CLIProxy",
  "cmd.description.orchestrator": "Глобальный оркестратор: проекты, квоты провайдеров, приоритеты",

  "last.assistant_fragment_title": "Фрагмент ответа LLM на запрос:",
  "last.user_fragment_title": "Фрагмент сообщения пользователя:",
  "last.request_label": "Запрос:",
  "last.request_unknown": "неизвестен",

  "callback.unknown_command": "Неизвестная команда",
  "callback.processing_error": "Ошибка обработки",

  "error.load_agents": "❌ Ошибка при загрузке списка агентов",
  "error.load_models": "❌ Ошибка при загрузке списка моделей",
  "error.load_variants": "❌ Ошибка при загрузке списка вариантов",
  "error.context_button": "❌ Ошибка при обработке кнопки контекста",
  "error.generic": "🔴 Произошла ошибка.",

  "common.server_label": "Маршрут на сервер: {server}",

  "interaction.blocked.expired": "⚠️ Текущая интеракция устарела. Запустите ее снова.",
  "interaction.blocked.expected_callback":
    "⚠️ Для этого шага используйте inline-кнопки или нажмите Отмена.",
  "interaction.blocked.expected_text": "⚠️ Для этого шага отправьте текстовое сообщение.",
  "interaction.blocked.expected_command": "⚠️ Для этого шага отправьте команду.",
  "interaction.blocked.command_not_allowed": "⚠️ Эта команда недоступна на текущем шаге.",
  "interaction.blocked.finish_current":
    "⚠️ Сначала завершите текущую интеракцию (ответьте или отмените), затем откройте другое меню.",

  "inline.blocked.expected_choice": "⚠️ Выберите вариант через inline-кнопки или нажмите Отмена.",
  "inline.blocked.command_not_allowed": "⚠️ Эта команда недоступна, пока активно inline-меню.",

  "question.blocked.expected_answer":
    "⚠️ Ответьте на текущий вопрос кнопками, через Свой ответ, или нажмите Отмена.",
  "question.blocked.command_not_allowed":
    "⚠️ Эта команда недоступна, пока не завершен текущий опрос.",

  "inline.button.cancel": "❌ Отмена",
  "inline.inactive_callback": "Это меню уже неактивно",
  "inline.cancelled_callback": "Отменено",
  "server_confirmation.prompt": "⚠️ Подтвердить {action} на сервере {server}?",
  "server_confirmation.button.confirm": "✅ Подтвердить",
  "server_confirmation.button.cancel": "❌ Отмена",
  "server_confirmation.action.prompt": "выполнение запроса",
  "server_confirmation.action.start": "запуск сервера",
  "server_confirmation.action.stop": "остановку сервера",
  "server_confirmation.action.restart": "перезапуск сервера",
  "server_confirmation.action.commands": "выполнение команды",
  "server_confirmation.action.scheduledTask": "выполнение запланированной задачи",
  "server_confirmation.action.service": "управление сервисом стека",
  "server_confirmation.inactive_callback": "Это подтверждение уже неактивно",
  "server_confirmation.cancelled_callback": "Отменено",
  "server_confirmation.confirmed_callback": "Подтверждено",
  "opencode_restart.restarting": "🔄 Перезапускаю сервер OpenCode...",
  "opencode_restart.success": "✅ Перезапуск стека OpenCode завершен\n\nСервер: {server}",
  "opencode_restart.error": "🔴 Произошла ошибка при перезапуске сервера.",

  "common.unknown": "неизвестна",
  "common.unknown_error": "неизвестная ошибка",

  "end.topic_only": "⚠️ Используйте /end внутри отдельного топика сессии.",
  "end.no_active_session": "⚠️ В этом топике нет активной сессии OpenCode для завершения.",
  "end.topic_unbound": "⚠️ Этот топик не связан с текущей сессией OpenCode.",
  "end.in_progress": "🔄 Завершаю сессию и готовлю передачу в память...",
  "end.archive_error": "🔴 Не удалось архивировать сессию OpenCode. Топик не удален.",
  "end.report_error": "🔴 Не удалось отправить финальный статус в General. Топик не удален.",
  "end.agentmemory_triggered":
    "Сигнал архивации OpenCode отправлен; agentmemory должен обработать остановку сессии через свой OpenCode plugin.",
  "end.general_report":
    "🧠 Сессия завершена\n\nСессия: {title}\nID: {sessionId}\nAgentmemory: {agentmemory}\n\nСейчас удаляю топик Telegram.",
  "end.topic_delete_no_rights":
    "⚠️ Сессия архивирована, но я не могу удалить топик. Выдайте боту права Manage Topics/Delete Messages и удалите топик вручную.",
  "end.topic_delete_error":
    "⚠️ Сессия архивирована, но Telegram не дал удалить топик. Топик оставлен для ручной очистки.",
  "end.completed": "✅ Сессия архивирована, топик удален.",

  "start.welcome":
    "👋 Добро пожаловать в OpenCode Telegram Group Topics Bot!\n\nИспользуйте команды:\n/projects — выбрать проект\n/sessions — список сессий\n/new — новая сессия\n/status — статус\n/help — справка\n\nРежим, модель и вариант выбираются кнопками внизу.",
  "help.keyboard_hint":
    "💡 Режим, модель, вариант и действия с контекстом доступны через нижние кнопки клавиатуры.",
  "help.text":
    "📖 **Справка**\n\n/status - Проверить статус сервера\n/sessions - Список сессий\n/new - Создать новую сессию\n/help - Справка",

  "bot.thinking": "💭 Думаю...",
  "bot.project_not_selected": "🏗 Проект не выбран.\n\nСначала выберите проект командой /projects.",
  "bot.creating_session": "🔄 Создаю новую сессию...",
  "bot.create_session_error":
    "🔴 Не удалось создать сессию. Попробуйте команду /new или проверьте статус сервера /status.",
  "bot.session_created": "✅ Сессия создана: {title}",
  "session.default_title": "Новая сессия",
  "session.untitled_title": "Сессия без названия",
  "bot.session_busy":
    "⏳ Предыдущий запрос все еще выполняется, поэтому новый не был запущен.\n\nПочему так: в одной сессии OpenCode обрабатывает только один активный запуск одновременно.\nЧто делать: дождитесь ответа, либо используйте /abort, если процесс завис, и отправьте сообщение снова.",
  "bot.session_queued":
    "📝 Ваше сообщение поставлено в очередь для этой сессии.\n\nПозиция в очереди: {position}\nЧто будет дальше: оно запустится автоматически после завершения текущего запуска.",
  "bot.session_queue_send_now": "⚡ Отправить сейчас",
  "bot.session_queue_cancel": "✖️ Отменить отправку",
  "bot.session_queue_cancel_done": "Сообщение из очереди отменено",
  "bot.session_queue_send_now_done": "Отправлено в работающую сессию",
  "bot.session_queue_send_now_inactive": "Это сообщение уже не ожидает в очереди",
  "bot.session_queue_started":
    "▶️ Запускается следующее сообщение из очереди для этой сессии.\n\nСообщение из очереди:\n{preview}",
  "bot.session_reset_project_mismatch":
    "⚠️ Активная сессия не соответствует выбранному проекту, поэтому была сброшена. Используйте /sessions для выбора или /new для создания новой сессии.",
  "bot.prompt_before_dispatch_error":
    "⚠️ Сообщение не отправлено агенту: не удалось подготовить цель.\n\nЧто делать: проверьте логи бота и отправьте цель снова.",
  "bot.prompt_send_error":
    "⚠️ Не удалось передать это сообщение в OpenCode.\n\nВозможная причина: временный сбой соединения между ботом и сервером OpenCode.\nЧто делать: отправьте сообщение еще раз. Если ошибка повторяется, выполните /status и проверьте доступность OpenCode.",
  "bot.prompt_send_error_session_not_found":
    "⚠️ Не удалось передать сообщение, потому что активная сессия больше недоступна.\n\nПочему так: сессия могла быть сброшена, переключена или удалена.\nЧто делать: выберите сессию через /sessions или создайте новую через /new, затем отправьте сообщение снова.",
  "bot.session_error": "🔴 OpenCode вернул ошибку: {message}",
  "bot.session_interrupted":
    "сервер остановил выполнение ({reason}): сессия слишком долго простаивала, возможно ждала ответа на запрос разрешения. Отправьте сообщение, чтобы продолжить.",
  "bot.session_retry":
    "🔁 {message}\n\nПровайдер возвращает одну и ту же ошибку при повторных запросах. Используйте /abort для остановки.",
  "bot.unknown_command": "⚠️ Неизвестная команда: {command}. Используйте /help для списка команд.",
  "bot.photo_downloading": "⏳ Скачиваю фото...",
  "bot.photo_too_large": "⚠️ Фото слишком большое (макс. {maxSizeMb}МБ)",
  "bot.photo_model_no_image":
    "⚠️ Текущая модель не поддерживает изображения. Отправляю только текст.",
  "bot.photo_download_error": "🔴 Не удалось скачать фото",
  "bot.photo_no_caption": "💡 Совет: Добавьте подпись, чтобы описать, что делать с этим фото.",
  "bot.file_downloading": "⏳ Скачиваю файл...",
  "bot.file_too_large": "⚠️ Файл слишком большой (макс. {maxSizeMb}МБ)",
  "bot.file_download_error": "🔴 Не удалось скачать файл",
  "bot.model_no_pdf": "⚠️ Текущая модель не поддерживает PDF. Отправляю только текст.",
  "bot.pdf_model_fallback": "📄 PDF будет прочитан моделью {model}",
  "bot.upload_saving": "📥 Получаю файл {name}…",
  "bot.upload_saved": "📎 Файл сохранён: {path}",
  "bot.upload_too_large": "⚠️ Файл слишком большой для ботов Telegram (макс. {maxSizeMb}МБ)",
  "bot.upload_no_project":
    "🔴 Для этой темы не выбран проект или его папка отсутствует на этом сервере. Файл не сохранён.",
  "bot.upload_error": "🔴 Не удалось сохранить загруженный файл",
  "bot.upload_prompt_error": "🔴 Файл сохранён в {path}, но не удалось передать его агенту.",
  "bot.upload_remote_unsupported":
    "🔴 Загрузки поддерживаются только для проектов на этом сервере. Файл не сохранён.",

  "status.header_running": "🟢 OpenCode Server запущен",
  "status.health.healthy": "Healthy",
  "status.health.unhealthy": "Unhealthy",
  "status.line.health": "Статус: {health}",
  "status.line.server": "Server: {server}",
  "status.line.version": "Версия: {version}",
  "status.line.bot_version": "Версия бота: {version}",
  "status.line.managed_yes": "Управляется ботом: Да",
  "status.line.managed_no": "Управляется ботом: Нет",
  "status.line.pid": "PID: {pid}",
  "status.line.uptime_sec": "Uptime: {seconds} сек",
  "status.line.mode": "Агент: {mode}",
  "status.line.model": "Модель: {model}",
  "status.line.tts": "TTS-ответы: {tts}",
  "status.tts.on": "Вкл",
  "status.tts.off": "Выкл",
  "status.stack.header": "🖥 Сервисы стека",
  "status.stack.service": "{icon} {name}",
  "status.stack.icon.running": "🟢",
  "status.stack.icon.stopped": "🔴",
  "status.stack.healthy": " (healthy)",
  "status.stack.unhealthy": " (unhealthy)",
  "status.agent_not_set": "не установлен",
  "status.project_selected": "🏗 Проект: {project}",
  "status.project_not_selected": "🏗 Проект: не выбран",
  "status.project_hint": "Используйте /projects для выбора проекта",
  "status.session_selected": "📋 Текущая сессия: {title}",
  "status.session_not_selected": "📋 Текущая сессия: не выбрана",
  "status.session_hint": "Используйте /sessions для выбора или /new для создания",
  "status.server_unavailable":
    "🔴 OpenCode Server недоступен\n\nИспользуйте /opencode_start для запуска сервера.",

  "service.usage":
    "Использование: /service <start|stop|restart> <service>\n\nУкажите id или имя сервиса из /status.",
  "service.usage_with_list":
    "Использование: /service <start|stop|restart> <service>\n\nСервисы: {services}",
  "service.unknown": "🔴 Неизвестный сервис `{service}`\n\nСервисы: {services}",
  "service.running": "🔄 Выполняю {action} для сервиса `{service}`...",
  "service.success": "✅ Сервис `{service}`: {result}",
  "service.error": "🔴 Не удалось выполнить {action} для `{service}`\n\nОшибка: {error}",
  "service.result.started": "запущен",
  "service.result.stopped": "остановлен",
  "service.result.restarted": "перезапущен",

  "server_onboarding.usage": "Использование: /server [alias] или /server [ip]",
  "server_onboarding.ask_ip": 'SSH алиас "{alias}" не найден в ~/.ssh/config. Введите IP сервера:',
  "server_onboarding.ask_key": "Отправьте абсолютный путь к SSH private key для {ip}:",
  "server_onboarding.invalid_ip":
    "Некорректный IP адрес: {ip}. Пожалуйста, введите корректный IPv4 (например, 192.168.1.100):",
  "server_onboarding.alias_found": '✅ Найден существующий SSH алиас "{alias}" (IP: {ip}).',
  "server_onboarding.key_required": "Отправьте абсолютный путь к SSH private key.",
  "server_onboarding.input_required": "Отправьте текстовое значение для этого шага.",
  "server_onboarding.ask_remote_bot_mode":
    "Укажите режим работы Telegram-бота на удаленном сервере:",
  "server_onboarding.remote_bot_disable": "❌ Отключить (рекомендуется для нод)",
  "server_onboarding.remote_bot_keep": "♻️ Оставить старый токен",
  "server_onboarding.remote_bot_new_token": "🔑 Задать новый токен",
  "server_onboarding.ask_remote_bot_token_env":
    "Отправьте имя env-переменной для нового remote token, например NEW_REMOTE_BOT_TOKEN:",
  "server_onboarding.ask_restore_selection":
    "Выберите репозитории для восстановления на сервере {target}:",
  "server_onboarding.button_confirm_restore": "✅ Подтвердить выбор",
  "server_onboarding.git_sync_on": "🔄 Синхронизация из Git: ВКЛ",
  "server_onboarding.git_sync_off": "🔄 Синхронизация из Git: ВЫКЛ",
  "server_onboarding.inactive_callback": "Это меню больше не активно.",
  "server_onboarding.select_at_least_one": "Выберите хотя бы один репозиторий.",
  "server_onboarding.running": "Добавляю сервер {target}...",
  "server_onboarding.progress": "{message}",
  "server_onboarding.success":
    "Сервер добавлен: {name} ({id}). Добавьте env-переменную с паролем: {passwordEnv}",
  "server_onboarding.error": "Ошибка на этапе {stage}: {error}",
  "server_delete.usage": "Использование: /server_del <ssh-алиас>",
  "server_delete.success": "Сервер {name} ({alias}) отключен и удален из /servers.",
  "server_delete.error": "Не удалось отключить сервер {alias}: {error}",
  "server_unavailable.command_blocked":
    "Сервер {server} недоступен. Дождитесь автоматического восстановления или выполните /server {alias}, чтобы восстановить его.",
  "server_unavailable.notice":
    "Сервер {server} ({alias}) недоступен после пяти попыток SSH. Команды приостановлены до восстановления.",
  "server_unavailable.recovered": "Сервер {server} ({alias}) снова доступен и восстановлен.",
  "server_recovery.choose": "Сервер {alias} недоступен. Выберите восстановление:",
  "server_recovery.saved": "Включить сохраненную конфигурацию",
  "server_recovery.onboard": "Запустить onboarding заново",
  "server_recovery.saved_success": "Сохраненная конфигурация {alias} включена.",

  "tts.enabled": "🔊 Аудиоответы включены глобально.",
  "tts.not_configured":
    "⚠️ Аудиоответы недоступны. Сначала настройте TTS-провайдера (`TTS_API_URL` и `TTS_API_KEY` либо `TTS_GEMINI_API_KEY`).",
  "tts.disabled": "🔇 Аудиоответы выключены глобально.",
  "tts.failed": "⚠️ Не удалось создать аудиоответ.",
  "tts.failed.reason": "⚠️ Не удалось создать аудиоответ.\nПричина: {reason}",
  "tts.failed.timeout": "TTS-провайдер не ответил вовремя",
  "tts.failed.unreachable":
    "TTS-сервис недоступен (проверьте, что он запущен, TTS_PIPER_API_URL / TTS_PIPER_START_CMD)",
  "tts.failed.hint_auth":
    "Проверьте TTS-ключ и что у проекта провайдера есть доступ (для Gemini: AI Studio → Projects / Billing).",
  "tts.failed.hint_quota":
    "Достигнут лимит запросов. Повторите позже или проверьте квоту провайдера.",
  "cmd.description.toolview": "Режим вывода вызовов инструментов и файлов",
  "toolview.title": "🛠️ Вывод инструментов в этом топике",
  "toolview.title.project": "🛠️ Вывод инструментов для проекта {project} (все его топики)",
  "toolview.current": "Текущий режим: {mode}",
  "toolview.current.inherited": "по умолчанию ({mode})",
  "toolview.hint":
    "Вкл: полные команды и файлы с кодом. Сокращённо: только первая строка, файлы остаются. Выкл: вызовы инструментов и файлы с кодом скрыты. По умолчанию: настройка проекта из General, иначе Вкл. Настройка топика приоритетнее настройки проекта.",
  "toolview.mode.inherit": "По умолчанию",
  "toolview.mode.full": "Вкл",
  "toolview.mode.short": "Сокращённо",
  "toolview.mode.off": "Выкл",
  "toolview.changed": "Вывод инструментов: {mode}",
  "tts.button.say": "🔊 Озвучить это",
  "tts.button.always": "🔁 Всегда для этой сессии",
  "tts.button.always_off": "🔇 Не озвучивать эту сессию",
  "tts.button.generating": "Создаю аудио...",
  "tts.button.expired": "Этот ответ больше нельзя озвучить.",
  "tts.session.enabled": "Ответы этой сессии будут озвучиваться.",
  "tts.session.disabled": "Озвучка этой сессии выключена.",
  "tts.card.title": "🔊 Озвучка",
  "tts.card.status": "Аудиоответы: {status}",
  "tts.card.on": "включены",
  "tts.card.off": "выключены",
  "tts.card.provider": "Сервис: {provider}",
  "tts.card.model": "Модель: {model}",
  "tts.card.voice": "Голос: {voice}",
  "tts.card.button.turn_on": "🔊 Включить",
  "tts.card.button.turn_off": "🔇 Выключить",
  "tts.card.provider_changed": "Сервис: {provider}",
  "tts.card.model_changed": "Модель: {model}",
  "tts.card.voice_changed": "Голос: {voice}",
  "tts.card.unknown_action": "Этот вариант больше недоступен.",
  "tts.provider.openai": "OpenAI-совместимый",
  "tts.provider.gemini": "Gemini",
  "tts.provider.gcloud": "Google Cloud",
  "tts.provider.piper": "Piper (локально)",

  "projects.empty":
    "📭 Проектов нет.\n\nОткройте директорию в OpenCode и создайте хотя бы одну сессию, после этого она появится здесь.",
  "projects.select": "Выберите проект:",
  "projects.select_with_current": "Выберите проект:\n\nТекущий: 🏗 {project}",
  "projects.page_indicator": "Страница {current}/{total}",
  "projects.prev_page": "⬅️ Назад",
  "projects.next_page": "Вперёд ➡️",
  "projects.fetch_error":
    "🔴 OpenCode Server недоступен или произошла ошибка при получении списка проектов.",
  "projects.page_load_error": "Не удалось загрузить эту страницу. Попробуйте снова.",
  "projects.selected":
    "✅ Проект выбран: {project}\n\n📋 Сессия сброшена. Используйте /sessions или /new для работы с этим проектом.",
  "projects.select_error": "🔴 Ошибка при выборе проекта.",
  "projects.locked.topic_scope":
    "⚠️ Этот топик привязан к собственному контексту проекта/сессии. Переключайте проекты только из General до создания топиков.",
  "projects.locked.group_project":
    "⚠️ Эта группа уже настроена для проекта: {project}. Создайте новую группу, если хотите работать с другим репозиторием.",
  "projects.locked.callback": "Смена проекта для этой группы заблокирована.",

  "open.back": "⬆️ Наверх",
  "open.roots": "📋 К списку корней",
  "open.prev_page": "⬅️ Назад",
  "open.next_page": "Далее ➡️",
  "open.select_current": "✅ Выбрать эту папку",
  "open.select_root": "📂 Выберите корневой каталог для просмотра:",
  "open.access_denied": "⛔ Доступ запрещён: путь за пределами разрешённых каталогов",
  "open.scan_error": "🔴 Не удалось открыть каталог: {error}",
  "open.open_error": "🔴 Не удалось открыть обозреватель каталогов.",
  "open.selected":
    "✅ Проект добавлен: {project}\n\n📋 Используйте /sessions или /new для начала работы.",
  "open.select_error": "🔴 Не удалось добавить проект.",
  "remote_se.only_in_general": "⚠️ Настройка удаленной сессии доступна только в General.",
  "remote_se.prompt_chat_id": "Шаг 1/4: отправьте числовой ID стороннего чата.",
  "remote_se.prompt_commands":
    "Шаг 3/4: выберите команды, которые удаленные пользователи могут использовать в этом топике. По умолчанию включены все; нажмите, чтобы переключить.",
  "remote_se.button.commands_done": "✅ Готово",
  "remote_se.command_not_allowed":
    "⚠️ /{command} недоступна удаленным пользователям в этом топике.",
  "remote_se.callback_not_allowed": "У вас нет доступа к этой сессии.",
  "remote_se.invalid_chat_id": "❌ Некорректный ID чата.",
  "remote_se.bot_not_in_chat": "❌ Бот не имеет доступа к указанному чату.",
  "remote_se.chat_not_found":
    "❌ Чат не найден. Проверьте ID (для супергрупп он начинается с -100) и что бот добавлен в чат.",
  "remote_se.not_forum": "❌ Целевой чат должен быть супергруппой с темами.",
  "remote_se.not_admin": "❌ Бот должен быть создателем или администратором.",
  "remote_se.missing_manage_topics": "❌ Боту необходимо право управления темами.",
  "remote_se.button.retry": "🔄 Проверить снова",
  "remote_se.prompt_users": "Шаг 2/4: отправьте разрешенные Telegram ID через запятую.",
  "remote_se.invalid_users": "❌ Не указано корректных ID пользователей.",
  "remote_se.mode_admin": "🛡️ Подтверждения в исходном General",
  "remote_se.mode_local": "👥 Подтверждения в удаленном топике",
  "remote_se.prompt_mode": "Шаг 4/4: выберите режим подтверждений.",
  "remote_se.creating": "🔄 Создаю удаленную сессию и топик...",
  "remote_se.creation_failed":
    "❌ Не удалось создать удаленную сессию: {error}\n\nМожно повторить этот шаг или отменить настройку.",
  "remote_se.success": "✅ Удаленная сессия создана в чате {chatId}, топик {topicId}.",
  "remote_se.menu_title": "Удаленные сессии:",
  "remote_se.button.create": "🆕 Подключить новую удаленную сессию",
  "remote_se.button.edit": "⚙️ Настроить: {title}",
  "remote_se.details":
    "Удаленная сессия «{topicName}»\n• Чат: {chatId}\n• Топик: #{threadId}\n• Разрешенные пользователи: {users}\n• Режим подтверждений: {mode}",
  "remote_se.button.edit_users": "👥 Изменить пользователей",
  "remote_se.button.edit_commands": "⌨️ Изменить разрешенные команды",
  "remote_se.prompt_commands_edit":
    "Выберите команды, которые удаленные пользователи могут использовать в этом топике. Нажимайте, чтобы переключить, затем «Готово», чтобы сохранить.",
  "remote_se.commands_updated": "✅ Список разрешенных команд обновлен.",
  "remote_se.button.edit_mode": "🛡️ Изменить режим подтверждений",
  "remote_se.button.delete": "❌ Удалить привязку",
  "remote_se.button.back": "⬅️ Назад",
  "remote_se.mode_updated": "✅ Режим подтверждений обновлен.",
  "remote_se.deleted": "✅ Привязка удаленной сессии удалена (сам топик остался).",
  "remote_se.selected_topic_details": "Выбран удаленный топик: чат {chatId}, топик {threadId}.",
  "remote_se.users_updated": "✅ Список пользователей обновлен.",
  "open.create_folder": "🆕 Создать папку",
  "open.folder_created": "✅ Папка создана",
  "open.folder_create_error": "🔴 Не удалось создать папку.",
  "open.folder_name_prompt": "🆕 Отправьте название новой папки в:\n{parent}",
  "open.folder_name_invalid":
    "⚠️ Некорректное название папки. Используйте 1-100 символов без слэшей, не начиная с точки.",
  "open.tag_offer": "🏷 Тег проекта: {current}",
  "open.folder_exists": '⚠️ Папка "{name}" уже существует. Отправьте другое название.',
  "open.tag_button": "🏷 Тег проекта",
  "open.tag_none": "не задан",
  "open.tag_prompt":
    '🏷 Отправьте тег (эмодзи или короткий текст) для проекта {project}.\nОн будет добавлен в начало названий топиков: "<тег>: <название сессии>".\n\nТекущий тег: {current}',
  "open.tag_remove": "🧹 Убрать тег",
  "open.tag_invalid": "⚠️ Некорректный тег. Используйте 1-16 символов в одной строке.",
  "open.tag_scope_prompt":
    "🏷 Тег проекта {project}: {tag}\n\nПрименить только к новым сессиям или переименовать и существующие топики?",
  "open.tag_scope_prompt_removed":
    "🏷 Убрать тег у проекта {project}?\n\nПрименить только к новым сессиям или переименовать и существующие топики?",
  "open.tag_scope_new": "🆕 Только новые",
  "open.tag_scope_all": "🔄 Новые и существующие",
  "open.tag_saved_new": "✅ Тег сохранён для новых сессий {project}: {tag}",
  "open.tag_progress": "⏳ Переименовываю существующие топики {project}...",
  "open.tag_saved_all":
    "✅ Тег сохранён для {project}: {tag}\nПереименовано топиков: {updated}, ошибок: {failed}",
  "open.tag_removed_new": "✅ Тег убран для новых сессий {project}",
  "open.tag_removed_all":
    "✅ Тег убран для {project}\nПереименовано топиков: {updated}, ошибок: {failed}",
  "open.tag_expired": "⚠️ Запрос тега устарел. Откройте проект заново через /open.",
  "open.tag_error": "🔴 Не удалось обновить тег проекта.",
  "open.no_subfolders": "📭 Нет подпапок",
  "open.subfolder_count": "{count} подпапка",
  "open.subfolders_count": "{count} подпапок",

  "sessions.project_not_selected":
    "🏗 Проект не выбран.\n\nСначала выберите проект командой /projects.",
  "sessions.empty": "📭 Сессий нет.\n\nСоздайте новую сессию командой /new.",
  "sessions.select": "Выберите сессию:",
  "sessions.select_page": "Выберите сессию (страница {page}):",
  "sessions.select_with_archived": "Выберите сессию (включая архивные):",
  "sessions.select_with_archived_page": "Выберите сессию (включая архивные, страница {page}):",
  "sessions.fetch_error":
    "🔴 OpenCode Server недоступен или произошла ошибка при получении списка сессий.",
  "sessions.select_project_first": "🔴 Проект не выбран. Используйте /projects.",
  "sessions.page_empty_callback": "На этой странице нет сессий",
  "sessions.page_load_error_callback":
    "Не удалось загрузить эту страницу. Пожалуйста, попробуйте снова.",
  "sessions.button.prev_page": "⬅️ Назад",
  "sessions.button.next_page": "Вперёд ➡️",
  "sessions.button.show_archived": "📦 Показать также архивные сессии",
  "sessions.topic_locked":
    "⚠️ Эта тема привязана к текущей сессии. Используйте /new в General, чтобы создать новую тему.",
  "sessions.general_overview": "Обзор сессий по темам:",
  "sessions.general_item": "• {topic} (тред #{thread}) - {status}",
  "sessions.general_empty": "Тем сессий пока нет. Используйте /new для создания.",
  "sessions.bound_topic_link": "🔗 Топик для этой сессии: {url}",
  "sessions.created_topic_link": "✅ Топик для этой сессии создан: {url}",
  "sessions.loading_context": "⏳ Загружаю контекст и последние сообщения...",
  "sessions.selected": "✅ Сессия выбрана: {title}",
  "sessions.select_error": "🔴 Ошибка при выборе сессии.",
  "sessions.preview.empty": "Последних сообщений нет.",
  "sessions.preview.title": "Последние сообщения:",
  "sessions.preview.you": "Вы:",
  "sessions.preview.agent": "Агент:",
  "sessions.resume.assistant_title": "Последнее сообщение агента:",
  "sessions.resume.last_turn_title": "Последнее видимое сообщение:",

  "last.title": "Последнее сообщение:",
  "last.session_not_selected": "📋 Сессия не выбрана. Сначала используйте /sessions или /new.",
  "last.empty": "В этой сессии нет недавних видимых сообщений.",
  "last.fetch_error": "🔴 Не удалось загрузить последнее сообщение сессии.",

  "new.project_not_selected": "🏗 Проект не выбран.\n\nСначала выберите проект командой /projects.",
  "new.created": "✅ Создана новая сессия: {title}",
  "new.topic_only_in_general":
    "⚠️ Запустите /new в теме General, чтобы создать отдельную тему сессии.",
  "new.requires_forum_general":
    "⚠️ /new требует тему General в супергруппе с включёнными форумами.",
  "new.topic_created": "✅ Тема сессии готова: {title}\nID: {sessionId}",
  "new.general_created": "✅ Созданы новая сессия OpenCode и тема группы.",
  "new.topic_create_error":
    "🔴 Не удалось создать тему сессии. Проверьте права форума и попробуйте снова.",
  "new.topic_create_no_rights":
    '🔴 Я не могу создавать темы форума в этой группе. Выдайте боту право "Управление темами" и повторите /new.',
  "new.general_open_link": "🔗 Открыть тему: {url}",
  "new.create_error": "🔴 OpenCode Server недоступен или произошла ошибка при создании сессии.",

  "task.project_not_selected":
    "🏗 Проект не выбран.\n\nСначала выберите проект командой /projects.",
  "task.output_topic_blocked":
    "⚠️ Промпты отключены в Scheduled Task Output. Используйте 🎛️ Session Control для управления проектами, сессиями и отложенными задачами.",
  "task.output_topic_commands_only":
    "⚠️ Большинство команд отключено в Scheduled Task Output. Используйте 🎛️ Session Control для управления проектами, сессиями и отложенными задачами.",
  "task.schedule_prompt":
    "Отправьте расписание для этой задачи. Примеры: `каждый будний день в 09:00` или `завтра в 18:30`.\n\nПосле разбора расписания вы еще можете изменить настройки агента и модели из 🎛️ Session Control перед отправкой финального промпта.",
  "task.schedule_parsing": "⏳ Я все еще разбираю расписание. Дождитесь предпросмотра.",
  "task.schedule_preview":
    "Расписание распознано.\n\nОписание: {summary}\nСледующий запуск: {nextRunAt}",
  "task.prompt_prompt":
    "Отправьте промпт для этой отложенной задачи. Вы все еще можете изменить агента, модель или вариант из 🎛️ Session Control; задача использует те значения, которые активны в момент отправки финального промпта.",
  "task.schedule_error":
    "⚠️ Я не смог разобрать это расписание: {message}\n\nОтправьте более понятное описание.",
  "task.created":
    "✅ Отложенная задача создана.\n\nРасписание: {summary}\nСледующий запуск: {nextRunAt}",
  "task.created_topic_link": "🔗 Запуски по расписанию будут публиковаться здесь: {url}",
  "task.create_error": "🔴 Не удалось создать отложенную задачу.",
  "task.blocked.expected_text":
    "⚠️ Сначала завершите настройку отложенной задачи или используйте /abort для отмены.",
  "task.blocked.command_not_allowed":
    "⚠️ Эта команда недоступна, пока активна настройка отложенной задачи.",
  "task.blocked.finish_or_abort_to_change_defaults":
    "⚠️ Эта задача уже запомнила текущие настройки по умолчанию из 🎛️ Session Control. Завершите ее как есть или используйте /abort и снова запустите /task, если нужны другие настройки.",
  "task.blocked.only_defaults_before_prompt":
    "⚠️ Идет настройка отложенной задачи. До отправки финального промпта можно менять только значения агента, модели или варианта; иначе завершите настройку или используйте /abort.",
  "task.list.title": "Отложенные задачи:",
  "task.list.empty": "📭 Для этого проекта в этом чате нет отложенных задач.",
  "task.list.none": "не запланировано",
  "task.list.next_run": "Следующий запуск: {value}",
  "task.list.status": "Статус: {value}",
  "task.list.prompt": "Промпт: {value}",
  "task.list.delete_button": "Удалить #{index}",
  "task.list.deleted": "Отложенная задача удалена",
  "task.list.delete_missing": "Отложенная задача не найдена",
  "task.list.delete_error": "Не удалось удалить отложенную задачу",
  "task.run.error.interactive_question":
    "Задача по расписанию задала интерактивный вопрос и не может продолжить выполнение без участия пользователя.",
  "task.run.error.interactive_permission":
    "Задача по расписанию запросила интерактивное разрешение и не может продолжить выполнение без участия пользователя.",

  "cleanup.topic_use_general": "⚠️ Выполните /cleanup из темы General.",
  "cleanup.requires_forum_general":
    "⚠️ /cleanup доступен только в теме General супергруппы с включёнными форумами.",
  "cleanup.no_topics": "✅ Нет тем сессий для очистки.",
  "cleanup.result":
    "🧹 Очистка завершена. Проверено: {inspected}, закрыто: {closed}, пропущено: {skipped}, ошибок: {failed}.",

  "stop.no_active_session":
    "🛑 Агент не был запущен\n\nСначала создайте сессию командой /new или выберите существующую через /sessions.",
  "stop.cancelled_interaction":
    "✅ Текущая настройка отменена. Теперь можно изменить параметры по умолчанию или начать заново.",
  "stop.in_progress":
    "🛑 Отключил поток событий и отправляю сигнал прерывания...\n\nОжидание остановки агента.",
  "stop.warn_unconfirmed":
    "⚠️ Поток событий остановлен, но сервер не подтвердил прерывание.\n\nПроверьте /status и повторите /abort через пару секунд.",
  "stop.warn_maybe_finished":
    "⚠️ Поток событий остановлен, но агент мог уже завершиться к моменту запроса.",
  "stop.success":
    "✅ Действие агента прервано. Новые сообщения от текущего запуска больше не придут.",
  "stop.warn_still_busy":
    "⚠️ Сигнал отправлен, но агент еще busy.\n\nПоток событий уже отключен, поэтому бот не будет присылать промежуточные сообщения.",
  "stop.warn_timeout":
    "⚠️ Таймаут запроса на прерывание.\n\nПоток событий уже отключен, повторите /abort через пару секунд.",
  "stop.warn_local_only":
    "⚠️ Поток событий остановлен локально, но при прерывании на сервере произошла ошибка.",
  "stop.error":
    "🔴 Ошибка при прерывании действия.\n\nПоток событий остановлен, попробуйте /abort еще раз.",

  "opencode_start.already_running_managed":
    "⚠️ OpenCode Server уже запущен\n\nPID: {pid}\nUptime: {seconds} секунд",
  "opencode_start.already_running_external":
    "✅ OpenCode Server уже запущен внешним процессом\n\nВерсия: {version}\n\nЭтот сервер не был запущен через бота, поэтому команда /opencode-stop не сможет его остановить.",
  "opencode_start.starting": "🔄 Запускаю OpenCode Server...",
  "opencode_start.start_error":
    "🔴 Не удалось запустить OpenCode Server\n\nОшибка: {error}\n\nПроверьте, что OpenCode CLI установлен и доступен в PATH:\nopencode --version\nnpm install -g @opencode-ai/cli",
  "opencode_start.started_not_ready":
    "⚠️ OpenCode Server запущен, но не отвечает\n\nPID: {pid}\n\nСервер может запускаться. Попробуйте /status через несколько секунд.",
  "opencode_start.success": "✅ OpenCode Server успешно запущен\n\nPID: {pid}\nВерсия: {version}",
  "opencode_start.stack_success": "✅ OpenCode stack start command completed\n\nServer: {server}",
  "opencode_start.error":
    "🔴 Произошла ошибка при запуске сервера.\n\nПроверьте логи приложения для подробностей.",
  "opencode_stop.external_running":
    "⚠️ OpenCode Server запущен внешним процессом\n\nЭтот сервер не был запущен через /opencode-start.\nОстановите его вручную или используйте /status для проверки состояния.",
  "opencode_stop.not_running": "⚠️ OpenCode Server не запущен",
  "opencode_stop.stopping": "🛑 Останавливаю OpenCode Server...\n\nPID: {pid}",
  "opencode_stop.stop_error": "🔴 Не удалось остановить OpenCode Server\n\nОшибка: {error}",
  "opencode_stop.success": "✅ OpenCode Server успешно остановлен",
  "opencode_stop.stack_success": "✅ OpenCode stack stop command completed\n\nServer: {server}",
  "opencode_stop.error":
    "🔴 Произошла ошибка при остановке сервера.\n\nПроверьте логи приложения для подробностей.",

  "agent.changed_callback": "Режим изменен: {name}",
  "agent.changed_message": "✅ Режим изменен на: {name}",
  "agent.change_error_callback": "Ошибка при смене агента",
  "agent.menu.current": "Текущий агент: {name}\n\nВыберите агента:",
  "agent.menu.select": "Выберите агента:",
  "agent.menu.empty": "⚠️ Нет доступных агентов",
  "agent.menu.error": "🔴 Не удалось получить список агентов",

  "model.changed_callback": "Модель изменена: {name}",
  "model.changed_message": "✅ Модель изменена на: {name}",
  "model.change_error_callback": "Ошибка при смене модели",
  "model.menu.empty": "⚠️ Нет доступных моделей",
  "model.menu.select": "Выберите модель:",
  "model.menu.current": "Текущая модель: {name}\n\nВыберите модель:",
  "model.menu.favorites_title": "⭐ Избранное (Добавляйте модели в избранное через OpenCode CLI)",
  "model.menu.favorites_empty": "— Список пуст.",
  "model.menu.recent_title": "🕘 Недавние",
  "model.menu.recent_empty": "— Список пуст.",
  "model.menu.available_title": "📦 Все runtime-модели",
  "model.menu.available_empty": "— OpenCode не вернул runtime-модели.",
  "model.menu.favorites_hint":
    "ℹ️ Добавляйте модели в избранное через OpenCode CLI, чтобы они были вверху списка.",
  "model.menu.error": "🔴 Не удалось получить список моделей",
  "model.search.button": "🔍 Поиск",
  "model.search.prompt": "🔍 Введите название модели для поиска:",
  "model.search.results_title": 'Результаты поиска для "{query}":',
  "model.search.no_results": 'Модели не найдены для "{query}"',
  "model.search.search_again": "↩ Искать снова",
  "model.search.error": "Ошибка поиска",

  "variant.model_not_selected_callback": "Ошибка: модель не выбрана",
  "variant.changed_callback": "Вариант изменен: {name}",
  "variant.changed_message": "✅ Вариант изменен на: {name}",
  "variant.change_error_callback": "Ошибка при смене варианта",
  "variant.select_model_first": "⚠️ Сначала выберите модель",
  "variant.menu.empty": "⚠️ Нет доступных вариантов",
  "variant.menu.current": "Текущий вариант: {name}\n\nВыберите вариант:",
  "variant.menu.error": "🔴 Не удалось получить список вариантов",

  "context.button.confirm": "✅ Да, сжать контекст",
  "context.no_active_session": "⚠️ Нет активной сессии. Создайте сессию командой /new",
  "context.confirm_text":
    '📊 Сжатие контекста для сессии "{title}"\n\nЭто уменьшит использование контекста, удалив старые сообщения из истории. Текущая задача не будет прервана.\n\nПродолжить?',
  "context.general_not_available":
    "⚠️ Сжатие контекста доступно только внутри топика сессии, а не в General.",
  "context.general_not_available_callback": "Сначала откройте топик сессии.",
  "context.callback_session_not_found": "Сессия не найдена",
  "context.callback_compacting": "Сжатие контекста...",
  "context.progress": "⏳ Сжимаю контекст...",
  "context.error": "❌ Ошибка при сжатии контекста",
  "context.success": "✅ Контекст успешно сжат",
  "context.after_compaction": "✅ Окно контекста после сжатия: {context}",

  "permission.inactive_callback": "Запрос разрешения неактивен",
  "permission.processing_error_callback": "Ошибка при обработке",
  "permission.no_active_request_callback": "Ошибка: нет активного запроса",
  "permission.reply.once": "Разрешено однократно",
  "permission.reply.always": "Разрешено всегда",
  "permission.reply.reject": "Отклонено",
  "permission.send_reply_error": "❌ Не удалось отправить ответ на запрос разрешения",
  "permission.blocked.expected_reply": "⚠️ Сначала ответьте на запрос разрешения кнопками выше.",
  "permission.blocked.command_not_allowed":
    "⚠️ Эта команда недоступна, пока вы не ответите на запрос разрешения.",
  "permission.header": "{emoji} Запрос разрешения: {name}\n\n",
  "permission.button.allow": "✅ Разрешить один раз",
  "permission.button.always": "🔓 Разрешить всегда",
  "permission.button.reject": "❌ Отклонить",
  "permission.name.bash": "Bash",
  "permission.name.edit": "Edit",
  "permission.name.write": "Write",
  "permission.name.read": "Read",
  "permission.name.webfetch": "Web Fetch",
  "permission.name.websearch": "Web Search",
  "permission.name.glob": "File Search",
  "permission.name.grep": "Content Search",
  "permission.name.list": "List Directory",
  "permission.name.task": "Task",
  "permission.name.lsp": "LSP",
  "permission.name.external_directory": "Внешняя директория",

  "question.inactive_callback": "Опрос неактивен",
  "question.processing_error_callback": "Ошибка при обработке",
  "question.select_one_required_callback": "Выберите хотя бы один вариант",
  "question.enter_custom_callback": "Введите свой ответ сообщением",
  "question.cancelled": "❌ Опрос отменен",
  "question.answer_already_received": "Ответ уже получен, подождите...",
  "question.completed_no_answers": "✅ Опрос завершен (без ответов)",
  "question.no_active_project": "❌ Нет активного проекта",
  "question.no_active_request": "❌ Нет активного запроса",
  "question.send_answers_error": "❌ Не удалось отправить ответы агенту",
  "question.expired_not_delivered":
    "⚠️ Вопрос устарел или был отменён, поэтому ваш ответ НЕ доставлен агенту.",
  "question.detached_notice":
    "ℹ️ Вопрос агента был прерван, но вы всё ещё можете ответить — ответ будет отправлен агенту обычным сообщением.",
  "question.answers_sent_as_message":
    "✅ Вопрос уже устарел, поэтому ваш ответ отправлен агенту обычным сообщением.",
  "question.late_answers_empty":
    "ℹ️ Вопрос закрыт, и ответов не было, поэтому агенту ничего не отправлено.",
  "question.multi_hint": "\n(Можно выбрать несколько вариантов)",
  "question.button.submit": "✅ Готово",
  "question.button.custom": "🔤 Свой ответ",
  "question.button.cancel": "❌ Отмена",
  "question.button.skip": "⏭ Пропустить",
  "question.use_custom_button_first":
    '⚠️ Чтобы отправить текст, сначала нажмите кнопку "Свой ответ" для текущего вопроса.',
  "question.summary.title": "✅ Опрос завершен!\n\n",
  "question.summary.question": "Вопрос {index}:\n{question}\n\n",
  "question.summary.answer": "Ответ:\n{answer}\n\n",

  "keyboard.agent_mode": "{emoji} {name} Agent",
  "keyboard.context": "📊 {used} / {limit} ({percent}%)",
  "keyboard.context_empty": "📊 Управление",
  "keyboard.general_defaults": "Параметры новой сессии:",
  "keyboard.general_defaults_info":
    "Эти значения будут применяться к новым сессиям, созданным в этой группе:\n• Агент\n• Модель\n• Вариант",
  "keyboard.orchestration_off": "🎼 Оркестрация: выкл",
  "keyboard.orchestration_on": "🎼 Оркестрация: вкл",
  "orchestration.status.disabled":
    "🎼 Оркестрация выключена.\n\nПри включении сессия получает системный промт оркестратора: главный агент разбивает задачу на подзадачи и делегирует их сабагентам.",
  "orchestration.status.enabled": "🎼 Оркестрация включена.",
  "orchestration.button.enable": "▶️ Включить",
  "orchestration.button.reconfigure": "⚙️ Перенастроить",
  "orchestration.button.disable": "⏹ Выключить",
  "orchestration.button.done": "✔️ Готово",
  "orchestration.button.back": "◀️ Назад",
  "orchestration.section.favorites": "⭐ Избранные ({count})",
  "orchestration.section.recent": "🕘 Недавние ({count})",
  "orchestration.section.provider": "📦 {provider} ({count})",
  "orchestration.step.model_section": "🎼 Шаг 1/3: выберите модель для сабагентов.\n{section}",
  "orchestration.step.model": "🎼 Шаг 1/3: выберите модель для сабагентов.",
  "orchestration.step.permissions": "🎼 Шаг 2/3: выберите уровень прав для сессии и её сабагентов.",
  "orchestration.step.custom":
    "🎼 Кастомные права. Нажимайте на категорию для переключения: ✅ разрешено → ❓ спрашивать → 🚫 запрещено. Чтение файлов и делегирование сабагентам разрешены всегда.",
  "orchestration.model.session_default": "Как у сессии",
  "orchestration.mode.ask": "❓ Спрашивать разрешение",
  "orchestration.mode.allow_all": "✅ Всё разрешено",
  "orchestration.mode.custom": "🛠 Кастом",
  "orchestration.category.edit": "✏️ Изменение файлов",
  "orchestration.category.shell": "💻 Команды shell",
  "orchestration.category.web": "🌐 Веб-запросы/поиск",
  "orchestration.category.external_directory": "📂 Вне проекта",
  "orchestration.effect.allow": "разрешено",
  "orchestration.effect.ask": "спрашивать",
  "orchestration.effect.deny": "запрещено",
  "orchestration.summary.model": "🤖 Модель сабагентов: {model}",
  "orchestration.step.goal":
    "🎼 Шаг 3/3: цель и критерии. Оркестратор сначала сообщает, на каких моделях, сколько и с какими задачами запускает сабагентов, затем предлагает критерии приёмки и после вашего согласия ставит их как /goal сессии.",
  "orchestration.goal.on": "🎯 Цель и критерии: вкл",
  "orchestration.goal.off": "🎯 Цель и критерии: выкл",
  "orchestration.goal.failed":
    "⚠️ Цель согласована, но выставить её не удалось.\nПричина: {reason}\nУстановите вручную: /goal {objective}",
  "orchestration.summary.goal_flow": "{state}",
  "orchestration.summary.permissions": "🔐 Права: {mode}",
  "orchestration.saved.enabled": "✅ Оркестрация включена.",
  "orchestration.saved.disabled": "⏹ Оркестрация выключена.",
  "orchestration.saved.next_session": "Будет применена к следующей сессии в этой области.",
  "orchestration.saved.apply_failed":
    "⚠️ Настройки сохранены, но пока не применены к текущей сессии. Повторим при следующем сообщении.",
  "orchestration.error": "🔴 Не удалось обновить настройки оркестрации.",
  "projects.selected_pinned": "📁 {project}\n📂 {path}",
  "projects.selected_hint":
    "📋 Сессия сброшена. Используйте /sessions или /new для работы с этим проектом.",
  "keyboard.variant": "💭 {name}",
  "keyboard.variant_default": "💡 Default",
  "keyboard.updated": "⌨️ Клавиатура обновлена",
  "keyboard.dm.status": "/status",
  "keyboard.dm.help": "/help",
  "keyboard.dm.opencode_start": "/opencode_start",
  "keyboard.dm.opencode_stop": "/opencode_stop",

  "pinned.default_session_title": "new session",
  "pinned.unknown": "Unknown",
  "pinned.line.project": "Project: {project}",
  "pinned.line.model": "Model: {model}",
  "pinned.line.context": "Context: {used} / {limit} ({percent}%)",
  "pinned.line.cost": "Cost: {cost}",
  "subagent.completed": "Completed",
  "subagent.failed": "Failed",
  "subagent.working": "Working",
  "subagent.line.task": "Task: {task}",
  "subagent.line.agent": "Agent: {agent}",
  "pinned.files.title": "Files ({count}):",
  "pinned.files.item": "  {path}{diff}",
  "pinned.files.more": "  ... and {count} more",

  "tool.todo.overflow": "*(ещё {count} задач)*",
  "tool.file_header.write":
    "Write File/Path: {path}\n============================================================\n\n",
  "tool.file_header.edit":
    "Edit File/Path: {path}\n============================================================\n\n",

  "runtime.wizard.ask_token": "Введите токен Telegram-бота (получить у @BotFather).\n> ",
  "runtime.wizard.ask_language":
    "Выберите язык интерфейса.\nВведите номер языка из списка или код локали.\nНажмите Enter, чтобы оставить язык по умолчанию: {defaultLocale}\n{options}\n> ",
  "runtime.wizard.language_invalid":
    "Введите номер языка из списка или поддерживаемый код локали.\n",
  "runtime.wizard.language_selected": "Выбран язык: {language}\n",
  "runtime.wizard.token_required": "Токен обязателен. Попробуйте еще раз.\n",
  "runtime.wizard.token_invalid":
    "Похоже на невалидный токен (ожидается формат <id>:<secret>). Попробуйте еще раз.\n",
  "runtime.wizard.ask_user_id": "Введите ваш Telegram User ID (можно узнать у @userinfobot).\n> ",
  "runtime.wizard.user_id_invalid": "Введите положительное целое число (> 0).\n",
  "runtime.wizard.ask_api_url":
    "Введите URL OpenCode API (опционально).\nНажмите Enter для значения по умолчанию: {defaultUrl}\n> ",
  "runtime.wizard.ask_server_username":
    "Введите имя пользователя сервера OpenCode (опционально).\nНажмите Enter для значения по умолчанию: {defaultUsername}\n> ",
  "runtime.wizard.ask_server_password":
    "Введите пароль сервера OpenCode (опционально, ввод скрыт).\nНажмите Enter, чтобы пропустить.\n> ",
  "runtime.wizard.api_url_invalid":
    "Введите корректный URL (http/https) или нажмите Enter для значения по умолчанию.\n",
  "runtime.wizard.start": "Настройка OpenCode Telegram Group Topics Bot.\n",
  "runtime.wizard.saved": "Конфигурация сохранена:\n- {envPath}\n- {settingsPath}\n",
  "runtime.wizard.not_configured_starting":
    "Приложение еще не сконфигурировано. Запускаю wizard...\n",
  "runtime.wizard.tty_required":
    "Интерактивный wizard требует TTY-терминал. Запустите `opencode-telegram-group-topics-bot config` в интерактивной оболочке.",

  "rename.no_session": "⚠️ Нет активной сессии. Сначала создайте или выберите сессию.",
  "rename.prompt": "📝 Введите новое название сессии:\n\nТекущее: {title}",
  "rename.empty_title": "⚠️ Название не может быть пустым.",
  "rename.success": "✅ Сессия переименована в: {title}",
  "rename.error": "🔴 Не удалось переименовать сессию.",
  "rename.cancelled": "❌ Переименование отменено.",
  "rename.inactive_callback": "Запрос переименования неактивен",
  "rename.inactive": "⚠️ Запрос переименования неактивен. Выполните /rename снова.",
  "rename.blocked.expected_name":
    "⚠️ Введите новое название текстом или нажмите Отмена в сообщении переименования.",
  "rename.blocked.command_not_allowed":
    "⚠️ Эта команда недоступна, пока ожидается новое название сессии.",
  "rename.button.cancel": "❌ Отмена",

  "commands.select": "Выберите команду OpenCode:",
  "commands.empty": "📭 Для этого проекта нет доступных команд OpenCode.",
  "commands.fetch_error": "🔴 Не удалось загрузить список команд OpenCode.",
  "commands.no_description": "Без описания",
  "commands.select_page": "Выберите команду OpenCode ({current}/{total}):",
  "commands.button.execute": "✅ Выполнить",
  "commands.button.prev_page": "⬅️ Назад",
  "commands.button.next_page": "Далее ➡️",
  "commands.button.cancel": "❌ Отмена",
  "commands.confirm":
    "Выполнить {command}? Отправьте текстовым сообщением аргументы или нажмите Выполнить, чтобы запустить команду без изменений.",
  "commands.inactive_callback": "Это меню команд уже неактивно",
  "commands.cancelled_callback": "Отменено",
  "commands.execute_callback": "Запускаю команду...",
  "commands.executing": "⚡ Запускаю команду OpenCode\n{command}",
  "commands.arguments_empty":
    "⚠️ Аргументы не могут быть пустыми. Отправьте текст или нажмите Выполнить.",
  "commands.execute_error": "🔴 Не удалось выполнить команду OpenCode.",

  "cmd.description.rename": "Переименовать текущую сессию",
  "cmd.description.goal": "Задать, посмотреть, приостановить, возобновить или сбросить цель сессии",
  "goal.no_session": "⚠️ Нет активной сессии. Сначала создайте или выберите сессию.",
  "goal.disabled":
    "⚠️ Цели отключены для сервера {server}. Установите goal.provider в servers.json, чтобы включить их.",
  "goal.omo_unavailable":
    "⚠️ Провайдер целей omo недоступен: на сервере OpenCode пока нет команды /goal.",
  "goal.omo_forwarded": "🎯 Передаю в OpenCode\n{command}",
  "goal.objective_too_long": "⚠️ Текст цели слишком длинный (максимум {max} символов).",
  "goal.error": "🔴 Команда цели не выполнена. Подробности в логах бота.",
  "goal.set":
    "🎯 Цель задана, и её текст отправлен агенту. Работа продолжается автоматически, пока цель не будет выполнена.",
  "goal.queued":
    "🎯 Цель принята. Агент сейчас занят — цель встанет в очередь и будет отправлена после его ответа.",
  "goal.no_goal": "ℹ️ Для этой сессии цель не задана.",
  "goal.cleared": "🗑 Цель сброшена.",
  "goal.paused": "⏸ Цель приостановлена.",
  "goal.resumed":
    "▶️ Цель возобновлена, агенту отправлено продолжение. Работа продолжается автоматически, пока цель не будет выполнена.",
  "goal.pinned_message": "🎯 Цель:\n{objective}",
  "goal.state.active": "активна",
  "goal.state.paused": "приостановлена",
  "goal.state.blocked": "заблокирована",
  "goal.state.budget_limited": "лимит бюджета",
  "goal.state.complete": "выполнена",
  "goal.status_title": "🎯 Цель: {status}",
  "goal.status_reason": "Причина: {reason}",
  "goal.status_usage": "Ходы: {turns}, токены: {tokens}",
  "goal.status_budget": "Бюджет токенов: {budget}",
  "goal.status_objective": "Задача:\n{objective}",

  "cli.usage":
    "Использование:\n  opencode-telegram-group-topics-bot [start] [--mode sources|installed]\n  opencode-telegram-group-topics-bot status\n  opencode-telegram-group-topics-bot stop\n  opencode-telegram-group-topics-bot config [--mode sources|installed]\n\nЗаметки:\n  - Без команды по умолчанию используется `start`\n  - Для `config` по умолчанию используется режим `installed`, если не указан `--mode sources`",
  "cli.placeholder.status":
    "Команда `status` пока работает как заглушка. Реальная проверка статуса появится на этапе service-слоя (Этап 5).",
  "cli.placeholder.stop":
    "Команда `stop` пока работает как заглушка. Реальная остановка фонового процесса появится на этапе service-слоя (Этап 5).",
  "cli.placeholder.unavailable": "Команда недоступна.",
  "cli.error.prefix": "CLI error: {message}",
  "cli.args.unknown_command": "Неизвестная команда: {value}",
  "cli.args.mode_requires_value": "Опция --mode требует значение: sources|installed",
  "cli.args.invalid_mode": "Некорректное значение --mode: {value}. Ожидается sources|installed",
  "cli.args.unknown_option": "Неизвестная опция: {value}",
  "cli.args.mode_only_start": "Опция --mode поддерживается только для команд start и config",

  "legacy.models.fetch_error":
    "🔴 Не удалось получить список моделей. Проверьте статус сервера /status.",
  "legacy.models.empty": "📋 Нет доступных моделей. Настройте провайдеры через OpenCode.",
  "legacy.models.header": "📋 Доступные модели:\n\n",
  "legacy.models.no_provider_models": "  ⚠️ Нет доступных моделей\n",
  "legacy.models.env_hint": "💡 Для использования модели в .env:\n",
  "legacy.models.error": "🔴 Произошла ошибка при получении списка моделей.",

  "stt.recognizing": "🎤 Распознаю аудио...",
  "stt.recognized": "🎤 Распознано:\n{text}",
  "stt.not_configured":
    "🎤 Распознавание голоса не настроено.\n\nУстановите STT_API_URL и STT_API_KEY в .env для включения.",
  "stt.error": "🔴 Не удалось распознать аудио: {error}",
  "transcribe.topic_name": "📝 Транскрибации",
  "transcribe.topic_created":
    "📝 <b>Транскрибации</b>\n\nОтправляйте сюда аудио, голосовые, видео или документы — я распознаю их. Кнопки под транскрибацией помогут её очистить или сделать краткое резюме.",
  "transcribe.topic_exists": "📝 Тема транскрибаций уже существует: {link}",
  "transcribe.topic_exists_no_link": "📝 Тема транскрибаций уже существует.",
  "transcribe.wrong_place": "📝 Выполните /whisper в общей теме настроенной группы.",
  "transcribe.only_files":
    "📝 Отправьте сюда аудио, видео или документ. Текстовые сообщения в этой теме не обрабатываются.",
  "transcribe.too_large": "📝 Файл слишком большой ({size} МБ). Лимит — 20 МБ.",
  "transcribe.processing": "📝 Распознаю...",
  "transcribe.error": "🔴 Не удалось распознать файл: {error}",
  "transcribe.empty_result": "📝 В файле не обнаружена речь.",
  "transcribe.expired": "Срок действия этой транскрибации истёк. Отправьте файл заново.",
  "transcribe.button.fix": "✏️ Очистить",
  "transcribe.button.summary": "📋 Резюме",
  "transcribe.working": "⏳ Обрабатываю...",
  "transcribe.llm_error": "🔴 Не удалось обработать транскрибацию: {error}",
  "transcribe.llm_empty": "🔴 Модель вернула пустой результат.",
  "cmd.description.whisper": "Создать тему транскрибаций",
  "cmd.description.whisper_book": "Преобразовать книгу в аудиокнигу",
  "book.wrong_place": "🔊 Запустите /whisper_book в теме General настроенной группы-форума.",
  "book.topic_placeholder": "📚 Новая книга",
  "book.default_session_title": "Аудиокнига",
  "book.topic_created":
    "📚 Создана тема для аудиокниги: {link}\nОтправьте туда файл книги (EPUB, FB2, TXT, PDF до 20 МБ).",
  "book.topic_created_no_link":
    "📚 Создана тема для аудиокниги. Перейдите в неё и отправьте файл книги (EPUB, FB2, TXT, PDF до 20 МБ).",
  "book.send_file_prompt":
    "📖 Отправьте сюда файл книги.\nПоддерживаемые форматы: EPUB, FB2, TXT, PDF (до 20 МБ).",
  "book.expecting_document":
    "📖 Пожалуйста, отправьте файл книги как документ (EPUB, FB2, TXT, PDF).",
  "book.file_too_large": "⚠️ Файл слишком большой ({size} МБ). Лимит бота Telegram — 20 МБ.",
  "book.unsupported_format": "⚠️ Неподдерживаемый формат. Поддерживаются: EPUB, FB2, TXT, PDF.",
  "book.parsing": "📖 Читаем и разбираем книгу...",
  "book.error_unsupported_format": "⚠️ Неподдерживаемый формат книги.",
  "book.error_empty_book": "⚠️ В книге не найдено читаемого текста.",
  "book.error_parse_failed": "⚠️ Не удалось разобрать файл книги.",
  "book.error_generic": "🔴 Ошибка обработки книги: {error}",
  "book.toc_header": "📑 <b>Оглавление:</b>",
  "book.no_toc_split":
    "📑 Оглавление не найдено. Книга разбита на {count} логических частей (~20–30 тыс. символов каждая).",
  "book.menu.title":
    "🔊 <b>Настройка аудиокниги:</b> {title}\nГлав / частей: {count}\n\nВыберите модель и голос для озвучивания:",
  "book.menu.samples_checking":
    "🎧 Отправляем примеры голосов в личные сообщения: {delivered}/{total} доставлено...",
  "book.menu.samples_sent": "🎧 Примеры голосов отправлены вам в личные сообщения.",
  "book.menu.samples_partial":
    "🎧 Примеры голосов: доставлено {delivered}/{total}, отправка продолжается. Нажмите «Примеры», чтобы повторить недостающие.",
  "book.menu.samples_dm_blocked":
    "⚠️ Не удалось отправить примеры в ЛС. Пожалуйста, откройте бота в личных сообщениях и нажмите Start.",
  "book.button.send_samples": "🎧 Примеры в ЛС",
  "book.button.retry_samples": "🔁 Повторить отправку примеров",
  "book.button.start": "▶️ Начать озвучивание",
  "book.button.stop": "⏹ Стоп",
  "book.button.next": "▶️ Следующая глава",
  "book.button.auto": "⏭ Озвучить всю книгу",
  "book.button.retry": "🔁 Повторить",
  "book.button.skip": "⏭ Пропустить главу",
  "book.status.progress": "🔊 Глава {current}/{total} «{title}»: часть {done}/{subChunks}…",
  "book.status.chapter_ready":
    "✅ Глава {current}/{total} «{title}» готова.\nПерейти к следующей главе «{nextTitle}»?",
  "book.status.completed": "🎉 Все главы книги «{title}» успешно озвучены!",
  "book.status.stopped": "⏹ Озвучивание книги остановлено.",
  "book.status.failed": "🔴 Ошибка озвучивания главы {current} «{title}»: {error}",
  "book.status.restarted":
    "🔄 Бот перезапущен. Нажмите ▶️, чтобы продолжить «{title}» с главы {current}.",
  "book.not_your_book": "⚠️ Управлять озвучиванием может только пользователь, запустивший его.",
  "book.project_not_selected": "⚠️ Проект OpenCode не выбран. Сначала выберите проект.",
  "book.part_caption": "🔊 {chapter} - часть {part}/{total} ({duration})",
  "book.part_file_label": "часть",
  "book.full_caption": "🔊 {chapter} - вся глава ({duration})",
  "book.error.detail": "Ошибка: {code}\nПодробности: {detail}",
  "book.error.retry_after": "повтор через {seconds} с",
  "book.error.sentence_download": "Не удалось скачать файл из Telegram.",
  "book.error.sentence_send":
    "Не удалось отправить аудио в Telegram. Уже доставленные части повторно не отправляются.",
  "book.error.sentence_synth": "Не удалось синтезировать речь.",
  "book.error.sentence_topic": "Не удалось переименовать тему.",
  "book.error.sentence_generic": "Ошибка при обработке книги.",
  "book.status.full_too_large":
    "⚠️ Полный аудиофайл «{title}» превышает лимит Telegram в 50 МБ. Части, отправленные выше, составляют полную главу.",
  "book.busy_hint": "🔊 Аудиокнига уже обрабатывается. Используйте кнопки управления ниже.",
  "book.button.parts_on": "📦 Части: вкл",
  "book.button.parts_off": "📦 Части: выкл",
  "book.button.keys": "🔑 Ключ Gemini",
  "book.button.back": "⬅️ Назад",
  "book.error.sentence_key": "Ключ Gemini, выбранный для этой книги, недоступен.",
  "book.key.primary_label": "Основной ключ",
  "book.key.pool_label": "Ключ {number}",
  "book.key.menu_header": "🔑 <b>Ключ Gemini:</b> выберите ключ для этой книги",
  "book.key.cooling_exact": "⏳ {label}: доступен с {until}",
  "book.key.cooling_estimated": "⏳ {label}: доступен с {until} (ESTIMATED)",
  "book.key.unavailable": "⚠️ Выбранного ключа Gemini больше нет в пуле. Выберите другой.",
  "book.key.cooling_error_exact": "⏳ Выбранный ключ Gemini на паузе до {until}. Выберите другой ключ, чтобы продолжить.",
  "book.key.cooling_error_estimated": "⏳ Выбранный ключ Gemini на паузе примерно до {until} (ESTIMATED). Выберите другой ключ, чтобы продолжить.",
  "book.key.stale": "⚠️ Этот ключ больше недоступен. Меню обновлено.",
  "book.key.not_durable": "⚠️ Паузу не удалось сохранить на диск; она действует только до перезапуска.",
  "book.stale": "⚠️ Сессия книги не найдена или устарела.",
  "stt.empty_result": "🎤 В аудиосообщении не обнаружена речь.",

  "start.welcome_dm":
    "👋 В режиме ЛС доступны только команды статуса/управления ботом и сервером.\n\nДля работы с проектами и сессиями используйте топик в группе.",
  "status.global_overview": "📈 Глобальный обзор",
  "status.global_projects": "Проекты: {count}",
  "status.global_sessions": "Сессии: {count}",
  "dm.restricted.command":
    "⚠️ Команды управления сессией отключены в ЛС. Используйте топик в группе для работы с проектами/сессиями.",
  "dm.restricted.prompt":
    "⚠️ Промпты отключены в ЛС. Используйте топик в группе для запуска задач OpenCode.",
  "help.dm.title": "Команды управления в ЛС",
  "help.dm.command_start": "показать подсказки режима ЛС",
  "help.dm.hint": "Используйте топики в группе для работы с проектами/сессиями.",
  "status.dm.title": "Обзор статуса в ЛС",
  "status.dm.hint": "Используйте топики в группе для запуска сессий OpenCode.",
  "group.general.prompts_disabled":
    "⚠️ Промпты отключены в теме General. Используйте /new, чтобы создать отдельную тему сессии.",
  "topic.unbound":
    "⚠️ Эта тема не связана ни с одной сессией. Перейдите в тему General и выполните /new.",
  "cmd.description.skills": "Skills catalog",
  "topic.worktree_missing":
    "⚠️ This topic is linked to a worktree that is no longer available. Switch to Session Control, choose an available worktree, and create a new topic.",
  "projects.worktree_missing":
    "⚠️ The selected project directory is no longer available. Choose an available project or worktree from /projects.",
  "worktree.branch_detached": "detached HEAD",
  "worktree.select_with_current": "Выберите worktree:",
  "worktree.project_not_selected":
    "🏗 Проект не выбран.\n\nСначала выберите проект командой /projects.",
  "worktree.not_git_repo":
    "🌿 Git worktree недоступны для текущего проекта. Сначала выберите git-репозиторий.",
  "worktree.not_git_repo_callback": "Текущий проект не является git-репозиторием",
  "worktree.empty": "📭 Для текущего репозитория не найдено ни одного worktree.",
  "worktree.fetch_error": "🔴 Не удалось загрузить git worktree.",
  "worktree.page_empty_callback": "На этой странице нет worktree",
  "worktree.selection_missing_callback": "Выбранный worktree больше недоступен",
  "worktree.already_selected_callback": "Этот worktree уже выбран",
  "worktree.selected":
    "✅ Выбран worktree: {worktree}\n\n📋 Сессия была сброшена. Используйте /sessions или /new для продолжения.",
  "worktree.select_error": "🔴 Не удалось выбрать worktree.",
  "skills.select": "Выберите навык OpenCode:",
  "skills.empty": "📭 No OpenCode skills are available for this project.",
  "skills.fetch_error": "🔴 Failed to load OpenCode skills.",
  "skills.no_description": "No description",
  "skills.button.execute": "✅ Execute",
  "skills.button.cancel": "❌ Cancel",
  "skills.confirm":
    "Choose how to run skill {skill}. Tap Execute to run it directly, or send text arguments.",
  "skills.inactive_callback": "This skill menu is inactive",
  "skills.cancelled_callback": "Cancelled",
  "skills.execute_callback": "Using skill...",
  "skills.executing_prefix": "⚡ Using skill:",
  "skills.arguments_empty": "⚠️ Arguments cannot be empty. Send text or tap Execute.",
  "skills.select_page": "Выберите навык OpenCode (страница {page}):",
  "skills.button.prev_page": "⬅️ Prev",
  "skills.button.next_page": "Next ➡️",
  "skills.page_empty_callback": "No skills on this page",
  "skills.page_load_error_callback": "Cannot load this page. Please try again.",

  "commands.download.downloading": "Скачиваю файл...",
  "commands.download.not_found": "Файл не найден",
  "commands.download.not_file": "Путь не является файлом",
  "commands.download.file_too_large": "Файл слишком большой",
  "commands.download.size": "Размер",
  "commands.download.modified": "Изменён",
  "commands.download.error": "Не удалось скачать файл.",

  "mcps.select": "MCP серверы:",
  "mcps.empty": "📭 MCP серверы не настроены.",
  "mcps.fetch_error": "🔴 Не удалось загрузить MCP серверы.",
  "mcps.toggle_error": "🔴 Не удалось переключить MCP сервер.",
  "mcps.enabling": "Включаю...",
  "mcps.disabling": "Выключаю...",
  "mcps.status.connected": "🟢 Подключен",
  "mcps.status.disabled": "🔴 Отключен",
  "mcps.status.failed": "⚠️ Ошибка",
  "mcps.status.needs_auth": "🔒 Требуется авторизация",
  "mcps.status.pending": "⏳ Подключается",
  "mcps.detail.title": "Сервер: {name}",
  "mcps.detail.status": "Статус: {status}",
  "mcps.detail.error": "Ошибка: {error}",
  "mcps.button.enable": "🟢 Включить",
  "mcps.button.disable": "🔴 Выключить",
  "mcps.button.back": "⬅️ Назад",
  "mcps.auth_required": "Этот сервер требует авторизации и не может быть включен из бота.",

  "ls.access_denied": "⛔ Доступ запрещён: путь находится за пределами текущего проекта",
  "ls.scan_error": "🔴 Не удается перечислить каталог",
  "ls.header": "Список каталога",
  "ls.total": "Всего: {count} элементов",
  "ls.file.header": "Сведения о файле",
  "ls.file.download": "📥 Скачать",
  "ls.file.back": "⬅️ Назад",

  "server_monitor.down_title": "🔴 Удаленный сервер {server} недоступен",
  "server_monitor.up_title": "🟢 Удаленный сервер {server} снова доступен",
  "server_monitor.url": "URL: {url}",
  "server_monitor.transition": "Состояние: {from} ➔ {to}",
  "server_monitor.failover_header": "🔄 Отчет о переключении biohacking.biz:",
  "server_monitor.failover_failed": "⚠️ Ошибка при проверке/переключении failover",
  "devops.topic_name": "🛠 DevOps и состояние системы",
  "devops.card.title": "<b>🛠 DevOps и состояние системы</b>",
  "devops.card.projects": "Проекты: <b>{projects}</b>",
  "devops.card.tasks": "Задачи: <b>{tasks}</b> (заблокировано: {blocked})",
  "devops.card.watchdog_config": "Конфигурация watchdog: {icon}",
  "devops.card.systemd_units": "Юниты systemd: {units}",
  "devops.card.last_check": "<b>Последняя проверка watchdog:</b> {icon}",
  "devops.card.checked_at": "Проверено: {time}",
  "devops.card.processes": "Процессы: {checked}, цели: {targets}",
  "devops.card.findings": "<b>Обнаруженные проблемы:</b>",
  "devops.finding": "• {action}: <code>{kind}</code> pid {pid} ({reasons}){consecutive}",
  "devops.finding.consecutive": " — {count} проверок подряд ({minutes} мин)",
  "devops.truncated": "...[обрезано]",
  "devops.button.check": "🔍 Проверить watchdog",
  "devops.button.sync": "🔄 Синхронизировать задачи",
  "devops.button.report": "📊 Открыть отчет",
  "devops.button.refresh": "♻️ Обновить панель",
  "devops.alert.findings_changed": "🚨 <b>Изменился список проблем watchdog</b>\n\n{details}",
  "devops.alert.recovered": "✅ <b>Watchdog: состояние восстановлено</b>, проблем нет.",
  "devops.command.unavailable": "❌ Интеграция DevOps недоступна.",
  "devops.command.topic_active":
    "🛠 <b>DevOps и состояние системы</b>\n\nТопик форума активен (ID темы: <code>{threadId}</code>).\nВпервые здесь? Нажмите 📖 Инструкция. Обычный порядок: 📋 Статус → 🔍 Проверка → 🔄 Синхронизация (предпросмотр, затем подтверждение).",
  "devops.command.topic_failed": "❌ Не удалось открыть топик DevOps.",
  "devops.check.running": "🔍 Запускаю проверку watchdog...",
  "devops.check.in_progress": "⏳ Проверка watchdog уже выполняется.",
  "devops.check.failed":
    "❌ Ошибка проверки watchdog: {error}\nДальше: /devops_status — проверить, доступен ли CLI.",
  "devops.sync.running":
    "🔄 Извлекаю задачи и готовлю предпросмотр синхронизации с GitHub (пробный запуск)...",
  "devops.sync.failed":
    "❌ Ошибка синхронизации с GitHub: {error}\nДальше: проверьте авторизацию GitHub (GH_CONFIG_DIR=/root/.config/gh gh auth status) и повторите.",
  "devops.report.running": "📊 Получаю последний отчет об операциях...",
  "devops.report.failed": "❌ Ошибка при создании отчета DevOps: {error}",
  "devops.refresh.done": "♻️ Панель обновлена.",
  "devops.refresh.failed": "❌ Не удалось обновить панель.",
  "orchestrator.topic_name": "🧭 Оркестратор",
  "orchestrator.card.header":
    "🧭 Оркестратор · режим: {mode} · автономность: {autonomy} · каждые {interval} мин · нагрузка: {pressure}",
  "orchestrator.alert.critical": "🚨 Оркестратор: критическая нагрузка\n{alerts}",
  "orchestrator.button.tick": "🔄 Сводка сейчас",
  "orchestrator.button.mode": "🔀 Режим",
  "orchestrator.button.quotas": "📊 Квоты",
  "orchestrator.status":
    "🧭 Оркестратор: {enabled}\nРежим: {mode}\nАвтономность: {autonomy}\nИнтервал: {interval} мин\nСессия: {session}\nПриоритеты: {priorities}",
  "orchestrator.unavailable":
    "⚠️ Оркестратору нужен форум-чат. Запустите команду в группе с топиками.",
  "orchestrator.disabled": "Оркестратор выключен. Включите: /orchestrator on",
  "orchestrator.on.starting": "⏳ Запускаю оркестратор: создаю топик и сессию...",
  "orchestrator.on.session_failed":
    "❌ Не удалось создать сессию оркестратора. Проверьте, что сервер OpenCode работает, и повторите /orchestrator on",
  "orchestrator.on.done":
    "✅ Оркестратор включён. Откройте топик 🧭 Оркестратор. Дальше: /orchestrator mode auto для проактивного режима, /orchestrator prio <проект> high для приоритетов.",
  "orchestrator.off.done":
    "Оркестратор остановлен. Топик и сессия сохранены; /orchestrator on запустит снова.",
  "orchestrator.mode.usage":
    "Использование: /orchestrator mode manual|auto\nmanual: сводка по запросу и при критических алертах\nauto: оркестратор получает запрос при каждом изменении ситуации",
  "orchestrator.mode.set": "✅ Режим: {mode}",
  "orchestrator.autonomy.usage":
    "Использование: /orchestrator autonomy propose|autonomous\npropose: только предложения, подтверждаете вы\nautonomous: вы явно разрешаете действовать в рамках его полномочий",
  "orchestrator.autonomy.set": "✅ Автономность: {autonomy}",
  "orchestrator.interval.invalid":
    "Использование: /orchestrator interval <минуты>, от {min} до {max}",
  "orchestrator.interval.set": "✅ Интервал проверки: {minutes} мин",
  "orchestrator.prio.usage":
    "Использование: /orchestrator prio <проект> high|normal|low|paused|clear",
  "orchestrator.prio.set": "✅ Приоритет {project}: {level}",
  "orchestrator.prio.cleared": "✅ Приоритет {project} сброшен",
  "orchestrator.tick.started": "⏳ Собираю сводку...",
  "orchestrator.quotas_hint": "Подробности: /quotas",
  "orchestrator.unknown": "Неизвестная подкоманда: {subcommand}. См. /orchestrator help",
  "orchestrator.failed": "❌ Команда оркестратора не выполнена. Подробности в логе бота.",
  "orchestrator.guide": [
    "🧭 Оркестратор: один топик, который следит за всеми проектами, квотами провайдеров и приоритетами.",
    "",
    "Порядок шагов:",
    "1. /orchestrator on: создаёт топик и сессию, присылает первую сводку",
    "2. /orchestrator prio <проект> high|normal|low|paused|clear: приоритеты проектов",
    "3. /orchestrator mode manual|auto: auto будит оркестратор при каждом изменении",
    "4. /orchestrator autonomy propose|autonomous: propose = каждое действие подтверждаете вы",
    "5. /orchestrator interval <минуты>: как часто собирается сводка (5-1440)",
    "",
    "Ещё: /orchestrator tick (сводка сейчас), /orchestrator status, /orchestrator off",
    "Общайтесь с оркестратором в его топике. Детали квот: /quotas.",
  ].join("\n"),
  "cmd.description.devops_guide": "DevOps: с чего начать и порядок шагов",
  "cmd.description.devops_status": "DevOps: проекты, синхронизация с GitHub и таймеры",
  "cmd.description.devops_discover": "DevOps: заново найти проекты OpenCode и репозитории",
  "cmd.description.devops_tasks": "DevOps: извлечь задачи из сессий OpenCode",
  "devops.card.github":
    "GitHub: активных задач <b>{active}</b>, issues <b>{tracked}</b>, последняя синхронизация {lastSync}",
  "devops.card.boards": "Доски: {url}",
  "devops.button.status": "📋 Статус",
  "devops.button.discover": "🗂 Проекты",
  "devops.button.tasks": "📝 Задачи",
  "devops.button.guide": "📖 Инструкция",
  "devops.button.sync_live": "✅ Отправить в GitHub",
  "devops.more": "… и ещё {count}",
  "devops.guide":
    "📖 <b>DevOps: как пользоваться</b>\n\n<b>Работает само (systemd):</b>\n• watchdog каждые 2 мин — здоровье процессов, инциденты уходят в GitHub issues;\n• синхронизация каждые 30 мин — проекты → задачи → GitHub issues + доски.\nБот запускает боевую проверку watchdog раз в 10 мин, отражает реальный журнал и пишет сюда только при изменении находок.\n\nДействия: <i>log</i> — первая/ранняя проверка; <i>degraded</i> — 2 проверки подряд; <i>restart_blocked</i> — 3+ проверок, автоперезапуск выключен; <i>restart</i>/<i>restart_failed</i>/<i>restart_skipped</i> — перезапуск выполнен/не удался/пропущен.\n\n<b>С чего начать:</b>\n1. /devops_status (📋) — что настроено и чего не хватает.\n2. /devops_check (🔍) — здоровье процессов прямо сейчас.\n3. /devops_discover (🗂) — обновить список проектов после добавления репозитория.\n4. /devops_tasks (📝) — собрать задачи из сессий OpenCode.\n5. /devops_sync (🔄) — посмотреть, что уйдёт в GitHub, затем нажать ✅.\n6. /devops_report (📊) — сводка с активными задачами и ссылками.\n\n<b>Что синхронизируется:</b> только активные задачи (todo / в работе) основных сессий в проектах с GitHub-репозиторием. Завершённые задачи закрывают уже созданные issues. У каждого репозитория своя доска «OC: &lt;repo&gt;», все задачи также попадают на «OC: Priorities».",
  "devops.check.healthy_details":
    "✅ Все отслеживаемые процессы в норме (процессов: {checked}, целей: {targets}).\nДальше: /devops_sync (🔄) или /devops_report (📊).",
  "devops.check.findings_details":
    "⚠️ Находки watchdog: {count}\n{findings}\n\nБоевая проверка, состояние из журнала watchdog. <i>log</i> — первая/ранняя проверка; <i>degraded</i> — 2 проверки подряд; <i>restart_blocked</i> — 3+ проверок, автоперезапуск выключен; <i>restart</i>/<i>restart_failed</i>/<i>restart_skipped</i> — перезапуск выполнен/не удался/пропущен.\nДальше: проверьте процесс или ослабьте пороги в config/watchdog.json, если это ожидаемо.",
  "devops.status.summary":
    "📋 <b>Статус DevOps</b>\nПроекты: <b>{projects}</b>\nЗадачи: <b>{tasks}</b> (активных: {active}, заблокировано: {blocked})\nОтслеживаемых issues: {tracked}\nПоследняя живая синхронизация: {lastSync}\nЮниты systemd: {units}\nДоски: {boards}\n\n<b>Дальше:</b>\n{next}",
  "devops.status.hint_units":
    "• Не все юниты systemd установлены — см. шаги установки в README opencode-devops.",
  "devops.status.hint_discover": "• Проектов пока нет — нажмите 🗂 Проекты.",
  "devops.status.hint_tasks": "• Задач пока нет — нажмите 📝 Задачи.",
  "devops.status.hint_sync": "• В GitHub ещё ничего не отправлено — нажмите 🔄 Синхронизация.",
  "devops.status.hint_ok":
    "• Всё настроено. Таймеры держат GitHub в актуальном состоянии; 🔍 Проверка и 📊 Отчёт — по необходимости.",
  "devops.status.failed": "❌ Не удалось получить статус DevOps: {error}",
  "devops.discover.running": "🗂 Ищу проекты OpenCode и их GitHub-репозитории...",
  "devops.discover.done":
    "🗂 <b>Найдено проектов: {projects}</b>\nС GitHub-репозиторием: {withRepo}, без: {withoutRepo}\n\nПроекты без репозитория не синхронизируются; добавьте GitHub remote, чтобы включить их.\nДальше: /devops_tasks (📝).",
  "devops.discover.failed": "❌ Ошибка поиска проектов: {error}",
  "devops.tasks.running": "📝 Извлекаю задачи из сессий OpenCode...",
  "devops.tasks.done":
    "📝 <b>Извлечено задач: {count}</b>\nПо статусам: {byStatus}\nБез GitHub-репозитория: {withoutRepo}\n\nДальше: /devops_sync (🔄) — посмотреть, что уйдёт в GitHub.",
  "devops.tasks.failed": "❌ Ошибка извлечения задач: {error}",
  "devops.sync.preview_title": "<b>Предпросмотр синхронизации с GitHub (пробный запуск)</b>",
  "devops.sync.live_title": "<b>Синхронизация с GitHub выполнена</b>",
  "devops.sync.live_running": "🚀 Отправляю задачи в GitHub issues и на доски...",
  "devops.sync.extracted": "Извлечено задач: {extracted}",
  "devops.sync.counts":
    "Создать: {created} | обновить: {updated} | без изменений: {unchanged} | пропущено: {skipped} | ошибок: {errors}",
  "devops.sync.boards": "Доски: {boards}",
  "devops.sync.issues_disabled":
    "⚠️ Issues выключены в: {repos} — включите их в настройках репозитория, чтобы синхронизировать эти задачи.",
  "devops.sync.error_lines": "Ошибки:",
  "devops.sync.next_confirm":
    "Дальше: нажмите ✅ Отправить в GitHub или дождитесь 30-минутного таймера.",
  "devops.sync.next_nothing":
    "Отправлять нечего. Пропущенные — завершённые задачи или проекты без GitHub-репозитория.",
  "devops.sync.next_live":
    "Дальше: откройте доски на GitHub; /devops_report (📊) покажет активные задачи со ссылками.",
  "devops.report.next":
    "Дальше: /devops_sync (🔄) — для задач, которых ещё нет в GitHub; /devops_check (🔍) — здоровье процессов.",
  "quotas.title": "<b>📊 Квоты провайдеров (использовано)</b>",
  "quotas.usage_title": "<b>📈 Использование</b> · {window}",
  "quotas.totals":
    "Новых <b>{total}</b> токенов (вх. {input} · исх. {output}) · кэш {cache} · {messages} сообщ.{quota}",
  "quotas.by_model_title": "<b>По моделям</b>",
  "quotas.model_line":
    "• <code>{provider}/{model}</code> — <b>{total}</b> · {messages} сообщ.{quota}",
  "quotas.quota_flag": " · ⚠ {count} упоров в квоту",
  "quotas.by_project_title": "<b>По проектам</b>",
  "quotas.project_line": "• {project} — <b>{total}</b> · {messages} сообщ.",
  "quotas.cliproxy_disabled":
    "Квоты провайдеров отключены. Чтобы включить, задайте CLIPROXY_MANAGEMENT_KEY (и при необходимости CLIPROXY_MANAGEMENT_URL) в .env бота.",
  "quotas.providers_rejected": "Квоты провайдеров недоступны: CLIProxy отклонил management-ключ.",
  "quotas.providers_unreachable": "Квоты провайдеров сейчас недоступны. Подробности в логе бота.",
  "quotas.providers_none": "Нет подключённых провайдеров с живыми квотами.",
  "quotas.provider_header": "<b>{icon}{provider}</b>{plan}{accounts}",
  "quotas.provider_unavailable_line": "<b>⚠️ {provider}</b> — квота недоступна",
  "quotas.plan": " ({plan})",
  "quotas.accounts_count": " · {count} акк.",
  "quotas.window_line": "<code>{label} {bar} {used}%</code>{reset}",
  "quotas.window_reset": " · сброс через {duration}",
  "quotas.window_note": "{label}: {note}",
  "quotas.duration_days": "{count} д",
  "quotas.duration_hours": "{count} ч",
  "quotas.duration_minutes": "{count} мин",
  "quotas.duration_now": "сейчас",
  "quotas.empty": "Использования токенов в этом окне нет.",
  "quotas.truncated": "...[обрезано]",
  "quotas.invalid_window": "Использование: /quotas [30m | 1h | 24h | 7d]",
  "quotas.failed": "❌ Не удалось собрать отчёт по квотам. Подробности в логе бота.",
  "quotas.button.window": "{window}",
  "quotas.button.refresh": "♻️ Обновить",
};
