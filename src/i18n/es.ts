import { en, type I18nDictionary } from "./en.js";

export const es: I18nDictionary = {
  ...en,
  "transcribe.large_confirm": "📝 {filename} ocupa {size} MiB. Pulsa el botón para descargar y transcribir este archivo. No se aceptan archivos de más de 1 GiB.",
  "transcribe.large_confirm_button": "Transcribir este archivo",
  "transcribe.large_already": "Este archivo ya se aceptó, se está procesando o ha caducado.",
  "transcribe.large_busy": "Hay demasiadas confirmaciones de archivos grandes pendientes. Inténtalo más tarde.",
  "transcribe.large_unsupported": "El descargador configurado no admite archivos multimedia grandes.",
  "transcribe.large_interrupted": "El procesamiento se interrumpió al reiniciar el bot. Vuelve a enviar el archivo para intentarlo de nuevo.",
  "transcribe.large_too_large": "No se pueden transcribir archivos de más de 1 GiB.",
  "remote_se.prompt_commands":
    "Paso 3/4: elige los comandos que los usuarios remotos pueden usar en este tema. Todos están activos por defecto; toca para cambiar.",
  "remote_se.button.commands_done": "✅ Listo",
  "remote_se.button.edit_commands": "⌨️ Editar comandos permitidos",
  "remote_se.prompt_commands_edit":
    "Elige los comandos que los usuarios remotos pueden usar en este tema. Toca para cambiar y luego pulsa «Listo» para guardar.",
  "remote_se.commands_updated": "✅ Comandos permitidos actualizados.",
  "remote_se.command_not_allowed":
    "⚠️ /{command} no está habilitado para usuarios remotos en este tema.",
  "remote_se.callback_not_allowed": "No tienes permiso para usar esta sesión.",
  "cmd.description.status": "Estado del servidor y de la sesión",
  "cmd.description.new": "Crear una sesión nueva",
  "cmd.description.end": "Finalizar y archivar la sesión del tema actual",
  "cmd.description.abort": "Abortar la acción actual",
  "cmd.description.stop": "Detener la acción actual",
  "cmd.description.sessions": "Listar sesiones",
  "cmd.description.active_sessions": "Listar sesiones activas por período",
  "cmd.description.last": "Mostrar el último mensaje de la sesión",
  "cmd.description.last_u": "Mostrar últimos mensajes del usuario",
  "cmd.description.tts": "Alternar respuestas de audio",
  "cmd.description.projects": "Listar proyectos",
  "cmd.description.worktree": "Cambiar worktrees de git",
  "cmd.description.task": "Crear una tarea programada",
  "cmd.description.tasklist": "Listar tareas programadas",
  "cmd.description.commands": "Comandos personalizados",
  "cmd.description.model": "Seleccionar modelo",
  "cmd.description.agent": "Seleccionar agente",
  "cmd.description.cleanup": "Cerrar temas obsoletos",
  "cmd.description.opencode_start": "Iniciar servidor OpenCode",
  "cmd.description.opencode_stop": "Detener servidor OpenCode",
  "cmd.description.opencode_restart": "Reiniciar servidor OpenCode",
  "cmd.description.help": "Ayuda",
  "cmd.description.open": "Añadir proyecto navegando directorios",
  "cmd.description.ls": "Listar contenidos del directorio",
  "cmd.description.mcps": "MCP servers",
  "cmd.description.servers": "Select OpenCode server",
  "servers.message":
    "Servidor actual: {server}\nÁmbito: {scope}\n\nElige un servidor de OpenCode para este ámbito.",
  "servers.scope.global": "ámbito global",
  "servers.scope.dm": "este DM",
  "servers.scope.general": "este tema General",
  "servers.scope.topic": "este tema #{thread}",
  "servers.selected_callback": "Servidor seleccionado: {name}",
  "cmd.description.service": "Controlar un servicio del stack",
  "cmd.description.remote_se": "Configurar una sesión remota",

  "last.assistant_fragment_title": "Fragmento de respuesta LLM para la solicitud:",
  "last.user_fragment_title": "Fragmento de mensaje del usuario:",
  "last.request_label": "Solicitud:",
  "last.request_unknown": "desconocida",

  "callback.unknown_command": "Comando desconocido",
  "callback.processing_error": "Error de procesamiento",

  "error.load_agents": "❌ No se pudo cargar la lista de agentes",
  "error.load_models": "❌ No se pudo cargar la lista de modelos",
  "error.load_variants": "❌ No se pudo cargar la lista de variantes",
  "error.context_button": "❌ No se pudo procesar el botón de contexto",
  "error.generic": "🔴 Algo salió mal.",

  "common.server_label": "Routed to server: {server}",

  "interaction.blocked.expired": "⚠️ Esta interacción ha expirado. Por favor, iníciala de nuevo.",
  "interaction.blocked.expected_callback":
    "⚠️ Para este paso, usa los botones en línea o toca Cancelar.",
  "interaction.blocked.expected_text": "⚠️ Para este paso, envía un mensaje de texto.",
  "interaction.blocked.expected_command": "⚠️ Para este paso, envía un comando.",
  "interaction.blocked.command_not_allowed":
    "⚠️ Este comando no está disponible en el paso actual.",
  "interaction.blocked.finish_current":
    "⚠️ Termina primero la interacción actual (responde o cancela) y después abre otro menú.",

  "inline.blocked.expected_choice":
    "⚠️ Elige una opción usando los botones en línea o toca Cancelar.",
  "inline.blocked.command_not_allowed":
    "⚠️ Este comando no está disponible mientras el menú en línea está activo.",

  "question.blocked.expected_answer":
    "⚠️ Responde la pregunta actual usando botones, Respuesta personalizada o Cancelar.",
  "question.blocked.command_not_allowed":
    "⚠️ Este comando no está disponible hasta que se complete el flujo de la pregunta actual.",

  "inline.button.cancel": "❌ Cancelar",
  "inline.inactive_callback": "Este menú está inactivo",
  "inline.cancelled_callback": "Cancelado",
  "server_confirmation.prompt": "⚠️ ¿Confirmar {action} en el servidor {server}?",
  "server_confirmation.button.confirm": "✅ Confirmar",
  "server_confirmation.button.cancel": "❌ Cancelar",
  "server_confirmation.action.prompt": "ejecución de prompt",
  "server_confirmation.action.start": "inicio del servidor",
  "server_confirmation.action.stop": "detención del servidor",
  "server_confirmation.action.restart": "reinicio del servidor",
  "server_confirmation.action.commands": "ejecución de comandos",
  "server_confirmation.action.scheduledTask": "ejecución de tarea programada",
  "server_confirmation.action.service": "control de servicio del stack",
  "server_confirmation.inactive_callback": "Esta confirmación está inactiva",
  "server_confirmation.cancelled_callback": "Cancelado",
  "server_confirmation.confirmed_callback": "Confirmado",
  "opencode_restart.restarting": "🔄 Reiniciando servidor OpenCode...",
  "opencode_restart.success": "✅ Reinicio de stack OpenCode completado\n\nServidor: {server}",
  "opencode_restart.error": "🔴 Se produjo un error al reiniciar el servidor.",

  "common.unknown": "desconocido",
  "common.unknown_error": "error desconocido",

  "end.topic_only": "⚠️ Usa /end dentro de un tema dedicado de sesión.",
  "end.no_active_session": "⚠️ Este tema no tiene una sesión activa de OpenCode para finalizar.",
  "end.topic_unbound": "⚠️ Este tema no está vinculado a la sesión actual de OpenCode.",
  "end.in_progress": "🔄 Finalizando esta sesión y preparando el traspaso a memoria...",
  "end.archive_error": "🔴 No se pudo archivar esta sesión de OpenCode. El tema no se eliminó.",
  "end.report_error": "🔴 No se pudo enviar el estado final a General. El tema no se eliminó.",
  "end.agentmemory_triggered":
    "Se envió la señal de archivado de OpenCode; agentmemory debería procesar la parada mediante su plugin de OpenCode.",
  "end.general_report":
    "🧠 Sesión finalizada\n\nSesión: {title}\nID: {sessionId}\nAgentmemory: {agentmemory}\n\nEliminando ahora el tema de Telegram.",
  "end.topic_delete_no_rights":
    "⚠️ La sesión fue archivada, pero no puedo eliminar el tema. Concede al bot permisos Manage Topics/Delete Messages y elimina el tema manualmente.",
  "end.topic_delete_error":
    "⚠️ La sesión fue archivada, pero falló la eliminación del tema de Telegram. El tema queda para limpieza manual.",
  "end.completed": "✅ Sesión archivada y tema eliminado.",

  "start.welcome":
    "👋 ¡Bienvenido a OpenCode Telegram Group Topics Bot!\n\nUsa los comandos:\n/projects — seleccionar proyecto\n/sessions — lista de sesiones\n/new — sesión nueva\n/status — estado\n/help — ayuda\n\nUsa los botones inferiores para elegir modo, modelo y variante.",
  "help.keyboard_hint":
    "💡 Usa los botones inferiores para modo del agente, modelo, variante y acciones de contexto.",
  "help.text":
    "📖 **Ayuda**\n\n/status - Ver estado del servidor\n/sessions - Lista de sesiones\n/new - Crear una sesión nueva\n/help - Ayuda",

  "bot.thinking": "💭 Pensando...",
  "bot.project_not_selected":
    "🏗 No hay un proyecto seleccionado.\n\nPrimero selecciona un proyecto con /projects.",
  "bot.creating_session": "🔄 Creando una sesión nueva...",
  "bot.create_session_error":
    "🔴 No se pudo crear la sesión. Prueba /new o revisa el estado del servidor con /status.",
  "bot.session_created": "✅ Sesión creada: {title}",
  "session.default_title": "Nueva sesión",
  "session.untitled_title": "Sesión sin título",
  "bot.session_busy":
    "⏳ Tu solicitud anterior todavía está en ejecución, por eso esta nueva no se inició.\n\nPor qué pasó: OpenCode acepta solo una ejecución activa por sesión.\nQué hacer: espera la respuesta actual, o usa /abort si parece bloqueada, y luego envía el mensaje de nuevo.",
  "bot.session_queued":
    "📝 Tu mensaje quedó en cola para esta sesión.\n\nPosición en la cola: {position}\nQué pasará ahora: se iniciará automáticamente cuando termine la ejecución actual.",
  "bot.session_queue_send_now": "⚡ Enviar ahora",
  "bot.session_queue_cancel": "✖️ Cancelar envío",
  "bot.session_queue_cancel_done": "Mensaje en cola cancelado",
  "bot.session_queue_send_now_done": "Enviado a la sesión en ejecución",
  "bot.session_queue_send_now_inactive": "Este mensaje ya no está en la cola",
  "bot.session_queue_started":
    "▶️ Se está iniciando el siguiente mensaje en cola para esta sesión.\n\nMensaje en cola:\n{preview}",
  "bot.session_reset_project_mismatch":
    "⚠️ La sesión activa no coincide con el proyecto seleccionado, así que se reinició. Usa /sessions para elegir una o /new para crear una nueva.",
  "bot.prompt_before_dispatch_error":
    "⚠️ El mensaje no se envió al agente porque falló la preparación del objetivo.\n\nQué hacer: revisa los logs del bot y envía el objetivo de nuevo.",
  "bot.prompt_send_error":
    "⚠️ No pude entregar este mensaje a OpenCode.\n\nCausa probable: un problema temporal de conexión entre el bot y el servidor OpenCode.\nQué hacer: envía el mensaje otra vez. Si sigue pasando, ejecuta /status y verifica que OpenCode esté accesible.",
  "bot.prompt_send_error_session_not_found":
    "⚠️ No pude entregar este mensaje porque la sesión activa ya no está disponible.\n\nPor qué pasó: la sesión pudo haberse reiniciado, cambiado o eliminado.\nQué hacer: selecciona una sesión con /sessions o crea una nueva con /new, y vuelve a enviar el mensaje.",
  "bot.session_error": "🔴 OpenCode devolvió un error: {message}",
  "bot.session_interrupted":
    "el servidor detuvo la ejecución ({reason}): la sesión estuvo inactiva demasiado tiempo, quizá esperando una solicitud de permiso sin respuesta. Envía un mensaje para continuar.",
  "bot.session_retry":
    "🔁 {message}\n\nEl proveedor devuelve el mismo error en intentos repetidos. Usa /abort para detenerlo.",
  "bot.unknown_command":
    "⚠️ Comando desconocido: {command}. Usa /help para ver los comandos disponibles.",
  "bot.photo_downloading": "⏳ Descargando foto...",
  "bot.photo_too_large": "⚠️ La foto es demasiado grande (max {maxSizeMb}MB)",
  "bot.photo_model_no_image":
    "⚠️ El modelo actual no admite entrada de imagen. Enviaré solo texto.",
  "bot.photo_download_error": "🔴 No se pudo descargar la foto",
  "bot.photo_no_caption":
    "💡 Consejo: agrega un pie de foto para describir que quieres hacer con esta foto.",
  "bot.file_downloading": "⏳ Descargando archivo...",
  "bot.file_too_large": "⚠️ El archivo es demasiado grande (max {maxSizeMb}MB)",
  "bot.file_download_error": "🔴 No se pudo descargar el archivo",
  "bot.model_no_pdf": "⚠️ El modelo actual no admite entrada PDF. Enviaré solo texto.",
  "bot.pdf_model_fallback": "📄 El PDF será leído por {model}",
  "bot.upload_saving": "📥 Recibiendo archivo {name}…",
  "bot.upload_saved": "📎 Archivo guardado: {path}",
  "bot.upload_too_large":
    "⚠️ El archivo es demasiado grande para bots de Telegram (máx. {maxSizeMb}MB)",
  "bot.upload_no_project":
    "🔴 No hay proyecto seleccionado para este tema o falta su carpeta en este servidor. Archivo no guardado.",
  "bot.upload_error": "🔴 No se pudo guardar el archivo subido",
  "bot.upload_prompt_error": "🔴 Archivo guardado en {path}, pero no se pudo enviar al agente.",
  "bot.upload_remote_unsupported":
    "🔴 Las subidas solo se admiten para proyectos de este servidor. Archivo no guardado.",

  "status.header_running": "🟢 OpenCode Server está en ejecución",
  "status.health.healthy": "Saludable",
  "status.health.unhealthy": "No saludable",
  "status.line.health": "Estado: {health}",
  "status.line.server": "Server: {server}",
  "status.line.version": "Versión: {version}",
  "status.line.bot_version": "Versión del bot: {version}",
  "status.line.managed_yes": "Administrado por el bot: Sí",
  "status.line.managed_no": "Administrado por el bot: No",
  "status.line.pid": "PID: {pid}",
  "status.line.uptime_sec": "Tiempo activo: {seconds} s",
  "status.line.mode": "Agente: {mode}",
  "status.line.model": "Modelo: {model}",
  "status.line.tts": "Respuestas TTS: {tts}",
  "status.tts.on": "Activadas",
  "status.tts.off": "Desactivadas",
  "status.stack.header": "🖥 Servicios del stack",
  "status.stack.service": "{icon} {name}",
  "status.stack.icon.running": "🟢",
  "status.stack.icon.stopped": "🔴",
  "status.stack.healthy": " (healthy)",
  "status.stack.unhealthy": " (unhealthy)",
  "status.agent_not_set": "no configurado",
  "status.project_selected": "🏗 Proyecto: {project}",
  "status.project_not_selected": "🏗 Proyecto: no seleccionado",
  "status.project_hint": "Usa /projects para seleccionar un proyecto",
  "status.session_selected": "📋 Sesión actual: {title}",
  "status.session_not_selected": "📋 Sesión actual: no seleccionada",
  "status.session_hint": "Usa /sessions para elegir una o /new para crear una",
  "status.server_unavailable":
    "🔴 OpenCode Server no está disponible\n\nUsa /opencode_start para iniciar el servidor.",

  "tts.enabled": "🔊 Respuestas de audio activadas globalmente.",
  "tts.not_configured":
    "⚠️ Las respuestas de audio no estan disponibles. Configura primero `TTS_API_URL` y `TTS_API_KEY`.",
  "tts.disabled": "🔇 Respuestas de audio desactivadas globalmente.",
  "delivery.retry_exhausted": "⚠️ No se pudo entregar la respuesta tras varios intentos. Envíe de nuevo su último mensaje.",
  "tts.failed": "⚠️ No se pudo generar la respuesta de audio.",
  "tts.card.gemini_key": "Clave de Gemini: {key}",
  "tts.card.button.choose_key": "🔑 Clave de Gemini",
  "tts.key.missing": "La clave de Gemini seleccionada ya no está disponible en el grupo. Elija una clave disponible para continuar.",
  "tts.key.catalog_unavailable": "El grupo de claves de Gemini no está disponible actualmente.",
  "tts.key.store_unavailable": "El almacenamiento de enfriamiento de claves de Gemini no está disponible. Inténtelo de nuevo después de que se restablezca el servicio.",
  "tts.key.choose_button": "🔑 Elegir clave",
  "tts.key.retry_button": "🔁 Reintentar",
  "tts.key.cooling_error_exact": "⏳ La clave de Gemini se está enfriando hasta {until}. Puede elegir otra clave o reintentar después del enfriamiento.",
  "tts.key.cooling_error_estimated": "⏳ La clave de Gemini se está enfriando aproximadamente hasta {until} (ESTIMADO). Puede elegir otra clave o reintentar después del enfriamiento.",
  "tts.key.selected": "Seleccionado {name}.",
  "tts.retry.expired": "⚠️ Esta solicitud de reintento de voz ha caducado o no es válida. Solicite la respuesta de audio nuevamente.",
  "tts.retry.unauthorized": "⚠️ No está autorizado para reintentar esta respuesta de voz.",
  "tts.retry.already_claimed": "⏳ El reintento de voz ya está en curso o ha sido procesado.",
  "tts.retry.route_stale": "⚠️ La sesión de esta respuesta de voz ya no está activa.",
  "tts.retry.route_transferred": "⚠️ La vinculación de sesión para este tema ha cambiado.",
  "tts.retry.limits_exceeded": "⚠️ El texto de la respuesta excede los límites de reintento de voz. Invoque la respuesta nuevamente.",

  "projects.empty":
    "📭 No se encontraron proyectos.\n\nAbre un directorio en OpenCode y crea al menos una sesión; entonces aparecerá aquí.",
  "projects.select": "Selecciona un proyecto:",
  "projects.select_with_current": "Selecciona un proyecto:\n\nActual: 🏗 {project}",
  "projects.page_indicator": "Página {current}/{total}",
  "projects.prev_page": "⬅️ Anterior",
  "projects.next_page": "Siguiente ➡️",
  "projects.fetch_error":
    "🔴 OpenCode Server no está disponible u ocurrió un error al cargar los proyectos.",
  "projects.page_load_error": "No se puede cargar esta página. Inténtalo de nuevo.",
  "projects.selected":
    "✅ Proyecto seleccionado: {project}\n\n📋 La sesión se reinició. Usa /sessions o /new para este proyecto.",
  "projects.select_error": "🔴 No se pudo seleccionar el proyecto.",
  "projects.locked.topic_scope":
    "⚠️ Este tema está vinculado a su propio ámbito de proyecto/sesión. Cambia de proyecto solo desde General antes de crear temas.",
  "projects.locked.group_project":
    "⚠️ Este grupo ya está configurado para el proyecto: {project}. Crea un grupo nuevo si quieres trabajar en otro repositorio.",
  "projects.locked.callback": "El cambio de proyecto está bloqueado para este grupo.",

  "open.back": "⬆️ Subir",
  "open.roots": "📋 Volver a raíces",
  "open.prev_page": "⬅️ Anterior",
  "open.next_page": "Siguiente ➡️",
  "open.select_current": "✅ Seleccionar esta carpeta",
  "open.select_root": "📂 Selecciona un directorio raíz para explorar:",
  "open.access_denied": "⛔ Acceso denegado: la ruta está fuera de los directorios permitidos",
  "open.scan_error": "🔴 No se puede explorar el directorio: {error}",
  "open.open_error": "🔴 No se pudo abrir el explorador de directorios.",
  "open.selected":
    "✅ Proyecto añadido: {project}\n\n📋 Usa /sessions o /new para empezar a trabajar.",
  "open.select_error": "🔴 No se pudo añadir el proyecto.",
  "open.create_folder": "🆕 Crear carpeta",
  "open.folder_created": "✅ Carpeta creada",
  "open.folder_create_error": "🔴 No se pudo crear la carpeta.",
  "open.no_subfolders": "📭 Sin subcarpetas",
  "open.subfolder_count": "{count} subcarpeta",
  "open.subfolders_count": "{count} subcarpetas",

  "sessions.project_not_selected":
    "🏗 No hay un proyecto seleccionado.\n\nPrimero selecciona un proyecto con /projects.",
  "sessions.empty": "📭 No se encontraron sesiones.\n\nCrea una sesión nueva con /new.",
  "sessions.select": "Selecciona una sesión:",
  "sessions.select_page": "Selecciona una sesión (página {page}):",
  "sessions.select_with_archived": "Selecciona una sesión (incluidas las archivadas):",
  "sessions.select_with_archived_page":
    "Selecciona una sesión (incluidas las archivadas, página {page}):",
  "sessions.fetch_error":
    "🔴 OpenCode Server no está disponible u ocurrió un error al cargar las sesiones.",
  "sessions.select_project_first": "🔴 No hay un proyecto seleccionado. Usa /projects.",
  "sessions.page_empty_callback": "No hay sesiones en esta página",
  "sessions.page_load_error_callback": "No se puede cargar esta página. Inténtalo de nuevo.",
  "sessions.button.prev_page": "⬅️ Anterior",
  "sessions.button.next_page": "Siguiente ➡️",
  "sessions.button.show_archived": "📦 Mostrar también sesiones archivadas",
  "sessions.topic_locked":
    "⚠️ Este tema está vinculado a su sesión actual. Usa /new en General para crear otro tema.",
  "sessions.general_overview": "Resumen de sesiones por tema:",
  "sessions.general_item": "• {topic} (hilo #{thread}) - {status}",
  "sessions.general_empty": "Aún no hay temas de sesión. Usa /new para crear uno.",
  "sessions.bound_topic_link": "🔗 Tema de esta sesión: {url}",
  "sessions.created_topic_link": "✅ Tema creado para esta sesión: {url}",
  "sessions.loading_context": "⏳ Cargando contexto y los últimos mensajes...",
  "sessions.selected": "✅ Sesión seleccionada: {title}",
  "sessions.select_error": "🔴 No se pudo seleccionar la sesión.",
  "sessions.preview.empty": "No hay mensajes recientes.",
  "sessions.preview.title": "Mensajes recientes:",
  "sessions.preview.you": "Tú:",
  "sessions.preview.agent": "Agente:",
  "sessions.resume.assistant_title": "Último mensaje del agente:",
  "sessions.resume.last_turn_title": "Último mensaje visible:",

  "last.title": "Último mensaje:",
  "last.session_not_selected": "📋 No hay una sesión seleccionada. Usa /sessions o /new primero.",
  "last.empty": "No hay mensajes visibles recientes en esta sesión.",
  "last.fetch_error": "🔴 No se pudo cargar el último mensaje de la sesión.",

  "new.project_not_selected":
    "🏗 No hay un proyecto seleccionado.\n\nPrimero selecciona un proyecto con /projects.",
  "new.created": "✅ Sesión nueva creada: {title}",
  "new.topic_only_in_general":
    "⚠️ Ejecuta /new desde el tema General para crear un tema de sesión dedicado.",
  "new.requires_forum_general":
    "⚠️ /new requiere el tema General en un supergrupo con foros habilitados.",
  "new.topic_created": "✅ El tema de sesión está listo: {title}\nID: {sessionId}",
  "new.general_created": "✅ Se creó una nueva sesión de OpenCode y un tema de grupo.",
  "new.topic_create_error":
    "🔴 No se pudo crear el tema de sesión. Verifica permisos de foro e inténtalo de nuevo.",
  "new.topic_create_no_rights":
    "🔴 No puedo crear temas del foro en este grupo. Otorga al bot el permiso de gestionar temas (Manage Topics) y vuelve a ejecutar /new.",
  "new.general_open_link": "🔗 Abrir tema: {url}",
  "new.create_error":
    "🔴 OpenCode Server no está disponible u ocurrió un error al crear la sesión.",

  "task.project_not_selected":
    "🏗 No hay un proyecto seleccionado.\n\nPrimero selecciona un proyecto con /projects.",
  "task.output_topic_blocked":
    "⚠️ Los prompts están desactivados en Scheduled Task Output. Usa 🎛️ Session Control para gestionar proyectos, sesiones y tareas programadas.",
  "task.output_topic_commands_only":
    "⚠️ La mayoría de los comandos están desactivados en Scheduled Task Output. Usa 🎛️ Session Control para gestionar proyectos, sesiones y tareas programadas.",
  "task.schedule_prompt":
    "Envía el horario para esta tarea. Ejemplos: `cada día laboral a las 09:00` o `mañana a las 18:30`.\n\nDespués de analizar el horario, todavía puedes cambiar los valores de agente y modelo de 🎛️ Session Control antes de enviar el prompt final.",
  "task.schedule_parsing": "⏳ Todavía estoy interpretando el horario. Espera la vista previa.",
  "task.schedule_preview":
    "Horario interpretado.\n\nResumen: {summary}\nPróxima ejecución: {nextRunAt}",
  "task.prompt_prompt":
    "Envía el prompt para esta tarea programada. Aún puedes cambiar el agente, modelo o variante de 🎛️ Session Control; la tarea usará los valores activos cuando envíes el prompt final.",
  "task.schedule_error":
    "⚠️ No pude interpretar ese horario: {message}\n\nEnvía una descripción más clara.",
  "task.created":
    "✅ Tarea programada creada.\n\nHorario: {summary}\nPróxima ejecución: {nextRunAt}",
  "task.created_topic_link": "🔗 Las ejecuciones programadas se publicarán aquí: {url}",
  "task.create_error": "🔴 No se pudo crear la tarea programada.",
  "task.blocked.expected_text":
    "⚠️ Termina primero la configuración de la tarea programada o usa /abort para cancelarla.",
  "task.blocked.command_not_allowed":
    "⚠️ Este comando no está disponible mientras la configuración de la tarea programada está activa.",
  "task.blocked.finish_or_abort_to_change_defaults":
    "⚠️ Esta tarea ya guardó los valores actuales de 🎛️ Session Control. Termínala así, o usa /abort y vuelve a iniciar /task si quieres otros valores.",
  "task.blocked.only_defaults_before_prompt":
    "⚠️ La configuración de la tarea programada está activa. Antes del prompt final solo puedes cambiar los valores de agente, modelo o variante; si no, termina la configuración o usa /abort.",
  "task.list.title": "Tareas programadas:",
  "task.list.empty": "📭 No hay tareas programadas para este proyecto en este chat.",
  "task.list.none": "sin programación",
  "task.list.next_run": "Próxima ejecución: {value}",
  "task.list.status": "Estado: {value}",
  "task.list.prompt": "Prompt: {value}",
  "task.list.delete_button": "Eliminar #{index}",
  "task.list.deleted": "Tarea programada eliminada",
  "task.list.delete_missing": "No se encontró la tarea programada",
  "task.list.delete_error": "No se pudo eliminar la tarea programada",
  "task.run.error.interactive_question":
    "La tarea programada solicitó una pregunta interactiva y no puede continuar sin supervisión.",
  "task.run.error.interactive_permission":
    "La tarea programada solicitó un permiso interactivo y no puede continuar sin supervisión.",

  "cleanup.topic_use_general": "⚠️ Ejecuta /cleanup desde el tema General.",
  "cleanup.requires_forum_general":
    "⚠️ /cleanup solo está disponible en el tema General de un supergrupo con foros habilitados.",
  "cleanup.no_topics": "✅ No hay temas de sesión para limpiar.",
  "cleanup.result":
    "🧹 Limpieza completa. Revisados: {inspected}, cerrados: {closed}, omitidos: {skipped}, fallidos: {failed}.",

  "stop.no_active_session":
    "🛑 El agente no se inició\n\nCrea una sesión con /new o selecciona una con /sessions.",
  "stop.cancelled_interaction":
    "✅ Se canceló la configuración actual. Ahora puedes cambiar los valores o empezar de nuevo.",
  "stop.in_progress":
    "🛑 Flujo de eventos detenido; enviando señal de aborto...\n\nEsperando a que el agente se detenga.",
  "stop.warn_unconfirmed":
    "⚠️ Flujo de eventos detenido, pero el servidor no confirmó el aborto.\n\nRevisa /status y vuelve a intentar /abort en unos segundos.",
  "stop.warn_maybe_finished":
    "⚠️ Flujo de eventos detenido, pero el agente podría haber terminado ya.",
  "stop.success":
    "✅ Acción del agente interrumpida. No se enviarán más mensajes de esta ejecución.",
  "stop.warn_still_busy":
    "⚠️ Señal enviada, pero el agente sigue ocupado.\n\nEl flujo de eventos ya está deshabilitado, así que no se enviarán mensajes intermedios.",
  "stop.warn_timeout":
    "⚠️ Tiempo de espera agotado al solicitar el aborto.\n\nEl flujo de eventos ya está deshabilitado; vuelve a intentar /abort en unos segundos.",
  "stop.warn_local_only":
    "⚠️ Flujo de eventos detenido localmente, pero el aborto en el servidor falló.",
  "stop.error":
    "🔴 No se pudo detener la acción.\n\nEl flujo de eventos está detenido; prueba /abort otra vez.",

  "opencode_start.already_running_managed":
    "⚠️ OpenCode Server ya está en ejecución\n\nPID: {pid}\nTiempo activo: {seconds} segundos",
  "opencode_start.already_running_external":
    "✅ OpenCode Server ya está en ejecución como un proceso externo\n\nVersión: {version}\n\nEste servidor no fue iniciado por el bot, por lo que /opencode-stop no puede detenerlo.",
  "opencode_start.starting": "🔄 Iniciando OpenCode Server...",
  "opencode_start.start_error":
    "🔴 No se pudo iniciar OpenCode Server\n\nError: {error}\n\nRevisa que OpenCode CLI esté instalado y disponible en PATH:\nopencode --version\nnpm install -g @opencode-ai/cli",
  "opencode_start.started_not_ready":
    "⚠️ OpenCode Server se inició, pero no responde\n\nPID: {pid}\n\nEl servidor puede estar iniciando. Prueba /status en unos segundos.",
  "opencode_start.success":
    "✅ OpenCode Server iniciado correctamente\n\nPID: {pid}\nVersión: {version}",
  "opencode_start.stack_success": "✅ OpenCode stack start command completed\n\nServer: {server}",
  "opencode_start.error":
    "🔴 Ocurrió un error al iniciar el servidor.\n\nRevisa los logs de la aplicación para más detalles.",
  "opencode_stop.external_running":
    "⚠️ OpenCode Server está en ejecución como un proceso externo\n\nEste servidor no fue iniciado con /opencode-start.\nDeténlo manualmente o usa /status para revisar el estado.",
  "opencode_stop.not_running": "⚠️ OpenCode Server no está en ejecución",
  "opencode_stop.stopping": "🛑 Deteniendo OpenCode Server...\n\nPID: {pid}",
  "opencode_stop.stop_error": "🔴 No se pudo detener OpenCode Server\n\nError: {error}",
  "opencode_stop.success": "✅ OpenCode Server detenido correctamente",
  "opencode_stop.stack_success": "✅ OpenCode stack stop command completed\n\nServer: {server}",
  "opencode_stop.error":
    "🔴 Ocurrió un error al detener el servidor.\n\nRevisa los logs de la aplicación para más detalles.",

  "agent.changed_callback": "Modo cambiado: {name}",
  "agent.changed_message": "✅ Modo cambiado a: {name}",
  "agent.change_error_callback": "No se pudo cambiar el agente",
  "agent.menu.current": "Agente actual: {name}\n\nSelecciona el agente:",
  "agent.menu.select": "Selecciona el agente:",
  "agent.menu.empty": "⚠️ No hay agentes disponibles",
  "agent.menu.error": "🔴 No se pudo obtener la lista de agentes",

  "model.changed_callback": "Modelo cambiado: {name}",
  "model.changed_message": "✅ Modelo cambiado a: {name}",
  "model.change_error_callback": "No se pudo cambiar el modelo",
  "model.menu.empty": "⚠️ No hay modelos disponibles",
  "model.menu.select": "Selecciona el modelo:",
  "model.menu.current": "Modelo actual: {name}\n\nSelecciona el modelo:",
  "model.menu.favorites_title": "⭐ Favoritos (Agrega modelos a favoritos en OpenCode CLI)",
  "model.menu.favorites_empty": "— Vacío.",
  "model.menu.recent_title": "🕘 Recientes",
  "model.menu.recent_empty": "— Vacío.",
  "model.menu.available_title": "📦 Todos los modelos disponibles en runtime",
  "model.menu.available_empty": "— OpenCode no devolvió modelos de runtime.",
  "model.menu.favorites_hint":
    "ℹ️ Agrega modelos a favoritos en OpenCode CLI para mantenerlos arriba de la lista.",
  "model.menu.error": "🔴 No se pudo obtener la lista de modelos",
  "model.search.button": "🔍 Buscar",
  "model.search.prompt": "🔍 Ingrese el nombre del modelo para buscar:",
  "model.search.results_title": 'Resultados de búsqueda para "{query}":',
  "model.search.no_results": 'No se encontraron modelos para "{query}"',
  "model.search.search_again": "↩ Buscar de nuevo",
  "model.search.error": "Búsqueda fallida",

  "variant.model_not_selected_callback": "Error: no hay un modelo seleccionado",
  "variant.changed_callback": "Variante cambiada: {name}",
  "variant.changed_message": "✅ Variante cambiada a: {name}",
  "variant.change_error_callback": "No se pudo cambiar la variante",
  "variant.select_model_first": "⚠️ Selecciona un modelo primero",
  "variant.menu.empty": "⚠️ No hay variantes disponibles",
  "variant.menu.current": "Variante actual: {name}\n\nSelecciona la variante:",
  "variant.menu.error": "🔴 No se pudo obtener la lista de variantes",

  "context.button.confirm": "✅ Sí, compactar contexto",
  "context.no_active_session": "⚠️ No hay una sesión activa. Crea una sesión con /new",
  "context.confirm_text":
    '📊 Compactación de contexto para la sesión "{title}"\n\nEsto reducirá el uso de contexto eliminando mensajes antiguos del historial. La tarea actual no se interrumpirá.\n\n¿Continuar?',
  "context.general_not_available":
    "⚠️ La compactación de contexto solo está disponible dentro de un tema de sesión, no en General.",
  "context.general_not_available_callback": "Primero abre un tema de sesión.",
  "context.callback_session_not_found": "Sesión no encontrada",
  "context.callback_compacting": "Compactando contexto...",
  "context.progress": "⏳ Compactando contexto...",
  "context.error": "❌ La compactación de contexto falló",
  "context.success": "✅ Contexto compactado correctamente",
  "context.after_compaction": "✅ La ventana de contexto tras la compactación es {context}",

  "permission.inactive_callback": "La solicitud de permisos está inactiva",
  "permission.processing_error_callback": "Error de procesamiento",
  "permission.no_active_request_callback": "Error: no hay una solicitud activa",
  "permission.reply.once": "Permitido una vez",
  "permission.reply.always": "Siempre permitido",
  "permission.reply.reject": "Rechazado",
  "permission.send_reply_error": "❌ No se pudo enviar la respuesta de permisos",
  "permission.blocked.expected_reply":
    "⚠️ Primero responde a la solicitud de permisos usando los botones de arriba.",
  "permission.blocked.command_not_allowed":
    "⚠️ Este comando no está disponible hasta que respondas a la solicitud de permisos.",
  "permission.header": "{emoji} Solicitud de permisos: {name}\n\n",
  "permission.button.allow": "✅ Permitir una vez",
  "permission.button.always": "🔓 Permitir siempre",
  "permission.button.reject": "❌ Rechazar",
  "permission.name.bash": "Bash",
  "permission.name.edit": "Editar",
  "permission.name.write": "Escribir",
  "permission.name.read": "Leer",
  "permission.name.webfetch": "Obtener web",
  "permission.name.websearch": "Buscar en la web",
  "permission.name.glob": "Buscar archivos",
  "permission.name.grep": "Buscar contenido",
  "permission.name.list": "Listar directorio",
  "permission.name.task": "Tarea",
  "permission.name.lsp": "LSP",
  "permission.name.external_directory": "Directorio externo",

  "question.inactive_callback": "La encuesta está inactiva",
  "question.processing_error_callback": "Error de procesamiento",
  "question.select_one_required_callback": "Selecciona al menos una opción",
  "question.enter_custom_callback": "Envía tu respuesta personalizada como mensaje",
  "question.cancelled": "❌ Encuesta cancelada",
  "question.answer_already_received": "Respuesta ya recibida, espera...",
  "question.completed_no_answers": "✅ Encuesta completada (sin respuestas)",
  "question.no_active_project": "❌ No hay un proyecto activo",
  "question.no_active_request": "❌ No hay una solicitud activa",
  "question.send_answers_error": "❌ No se pudieron enviar las respuestas al agente",
  "question.expired_not_delivered":
    "⚠️ La pregunta expiró o fue cancelada, por lo que tu respuesta NO se entregó al agente.",
  "question.detached_notice":
    "ℹ️ La pregunta del agente fue interrumpida, pero aún puedes responder: tu respuesta se enviará al agente como un mensaje normal.",
  "question.answers_sent_as_message":
    "✅ La pregunta ya había expirado, por lo que tu respuesta se envió al agente como un mensaje normal.",
  "question.late_answers_empty":
    "ℹ️ La pregunta se cerró y no hubo respuestas, por lo que no se envió nada al agente.",
  "question.multi_hint": "\n(Puedes seleccionar varias opciones)",
  "question.button.submit": "✅ Listo",
  "question.button.custom": "🔤 Respuesta personalizada",
  "question.button.cancel": "❌ Cancelar",
  "question.button.skip": "⏭ Omitir",
  "question.use_custom_button_first":
    '⚠️ Para enviar texto, primero toca "Respuesta personalizada" para la pregunta actual.',
  "question.summary.title": "✅ ¡Encuesta completada!\n\n",
  "question.summary.question": "Pregunta {index}:\n{question}\n\n",
  "question.summary.answer": "Respuesta:\n{answer}\n\n",

  "keyboard.agent_mode": "{emoji} Agente {name}",
  "keyboard.context": "📊 {used} / {limit} ({percent}%)",
  "keyboard.context_empty": "📊 Controles",
  "keyboard.general_defaults": "Valores por defecto de sesión:",
  "keyboard.general_defaults_info":
    "Estos valores se aplican a las sesiones nuevas creadas en este grupo:\n• Agente\n• Modelo\n• Variante",
  "keyboard.variant": "💭 {name}",
  "keyboard.variant_default": "💡 Predeterminado",
  "keyboard.updated": "⌨️ Teclado actualizado",
  "keyboard.dm.status": "/status",
  "keyboard.dm.help": "/help",
  "keyboard.dm.opencode_start": "/opencode_start",
  "keyboard.dm.opencode_stop": "/opencode_stop",

  "pinned.default_session_title": "sesión nueva",
  "pinned.unknown": "Desconocido",
  "pinned.line.project": "Proyecto: {project}",
  "pinned.line.model": "Modelo: {model}",
  "pinned.line.context": "Contexto: {used} / {limit} ({percent}%)",
  "pinned.line.cost": "Costo: {cost}",
  "subagent.completed": "Completado",
  "subagent.failed": "Fallido",
  "subagent.working": "Trabajando",
  "subagent.line.task": "Tarea: {task}",
  "subagent.line.agent": "Agente: {agent}",
  "pinned.files.title": "Archivos ({count}):",
  "pinned.files.item": "  {path}{diff}",
  "pinned.files.more": "  ... y {count} más",

  "tool.todo.overflow": "*({count} tareas más)*",
  "tool.file_header.write":
    "Escribir archivo/ruta: {path}\n============================================================\n\n",
  "tool.file_header.edit":
    "Editar archivo/ruta: {path}\n============================================================\n\n",

  "runtime.wizard.ask_token": "Introduce el token del bot de Telegram (obtenlo de @BotFather).\n> ",
  "runtime.wizard.ask_language":
    "Selecciona el idioma de la interfaz.\nIntroduce el número del idioma de la lista o el código de locale.\nPulsa Enter para mantener el idioma por defecto: {defaultLocale}\n{options}\n> ",
  "runtime.wizard.language_invalid":
    "Introduce un número de idioma de la lista o un código de locale compatible.\n",
  "runtime.wizard.language_selected": "Idioma seleccionado: {language}\n",
  "runtime.wizard.token_required": "El token es obligatorio. Inténtalo de nuevo.\n",
  "runtime.wizard.token_invalid":
    "El token parece inválido (se espera el formato <id>:<secret>). Inténtalo de nuevo.\n",
  "runtime.wizard.ask_user_id":
    "Introduce tu Telegram User ID (puedes obtenerlo de @userinfobot).\n> ",
  "runtime.wizard.user_id_invalid": "Introduce un entero positivo (> 0).\n",
  "runtime.wizard.ask_api_url":
    "Introduce la URL de la API de OpenCode (opcional).\nPulsa Enter para usar el valor por defecto: {defaultUrl}\n> ",
  "runtime.wizard.ask_server_username":
    "Introduce el nombre de usuario del servidor de OpenCode (opcional).\nPulsa Enter para usar el valor por defecto: {defaultUsername}\n> ",
  "runtime.wizard.ask_server_password":
    "Introduce la contraseña del servidor de OpenCode (opcional, entrada oculta).\nPulsa Enter para omitirla.\n> ",
  "runtime.wizard.api_url_invalid":
    "Introduce una URL válida (http/https) o pulsa Enter para usar el valor por defecto.\n",
  "runtime.wizard.start": "Configuración de OpenCode Telegram Group Topics Bot.\n",
  "runtime.wizard.saved": "Configuración guardada:\n- {envPath}\n- {settingsPath}\n",
  "runtime.wizard.not_configured_starting":
    "La aplicación aún no está configurada. Iniciando el asistente...\n",
  "runtime.wizard.tty_required":
    "El asistente interactivo requiere un terminal TTY. Ejecuta `opencode-telegram-group-topics-bot config` en una shell interactiva.",

  "rename.no_session": "⚠️ No hay una sesión activa. Crea o selecciona una sesión primero.",
  "rename.prompt": "📝 Introduce un nuevo título para la sesión:\n\nActual: {title}",
  "rename.empty_title": "⚠️ El título no puede estar vacío.",
  "rename.success": "✅ Sesión renombrada a: {title}",
  "rename.error": "🔴 No se pudo renombrar la sesión.",
  "rename.cancelled": "❌ Cambio de nombre cancelado.",
  "rename.inactive_callback": "La solicitud de cambio de nombre está inactiva",
  "rename.inactive":
    "⚠️ La solicitud de cambio de nombre no está activa. Ejecuta /rename otra vez.",
  "rename.blocked.expected_name":
    "⚠️ Introduce el nuevo nombre de la sesión como texto o toca Cancelar en el mensaje de cambio de nombre.",
  "rename.blocked.command_not_allowed":
    "⚠️ Este comando no está disponible mientras el cambio de nombre espera un nuevo nombre.",
  "rename.button.cancel": "❌ Cancelar",

  "commands.select": "Elige un comando de OpenCode:",
  "commands.empty": "📭 No hay comandos de OpenCode disponibles para este proyecto.",
  "commands.fetch_error": "🔴 No se pudieron cargar los comandos de OpenCode.",
  "commands.no_description": "Sin descripción",
  "commands.select_page": "Elige un comando de OpenCode ({current}/{total}):",
  "commands.button.execute": "✅ Ejecutar",
  "commands.button.prev_page": "⬅️ Anterior",
  "commands.button.next_page": "Siguiente ➡️",
  "commands.button.cancel": "❌ Cancelar",
  "commands.confirm":
    "¿Ejecutar {command}? Envía una respuesta de texto para pasar argumentos o toca Ejecutar para lanzarlo tal cual.",
  "commands.inactive_callback": "Este menú de comandos está inactivo",
  "commands.cancelled_callback": "Cancelado",
  "commands.execute_callback": "Ejecutando comando...",
  "commands.executing": "⚡ Iniciando comando de OpenCode\n{command}",
  "commands.arguments_empty":
    "⚠️ Los argumentos no pueden estar vacíos. Envía texto o toca Ejecutar.",
  "commands.execute_error": "🔴 No se pudo ejecutar el comando de OpenCode.",

  "cmd.description.rename": "Renombrar la sesión actual",
  "cmd.description.goal": "Definir, ver, pausar, reanudar o borrar el objetivo de la sesión",
  "goal.no_session": "⚠️ No hay una sesión activa. Crea o selecciona una sesión primero.",
  "goal.disabled":
    "⚠️ El objetivo está desactivado para el servidor {server}. Define goal.provider en servers.json para activarlo.",
  "goal.omo_unavailable":
    "⚠️ Proveedor de objetivos omo no disponible: el servidor de OpenCode aún no tiene el comando /goal.",
  "goal.omo_forwarded": "🎯 Enviando a OpenCode\n{command}",
  "goal.objective_too_long": "⚠️ El objetivo es demasiado largo (máximo {max} caracteres).",
  "goal.error": "🔴 El comando de objetivo falló. Revisa los logs del bot para más detalles.",
  "goal.set":
    "🎯 Objetivo definido y enviado al agente. Continúa automáticamente hasta completarlo.",
  "goal.queued":
    "🎯 Objetivo aceptado. El agente está ocupado, así que el objetivo se pondrá en cola y se enviará al agente después de su respuesta actual.",
  "goal.no_goal": "ℹ️ No hay ningún objetivo definido para esta sesión.",
  "goal.cleared": "🗑 Objetivo borrado.",
  "goal.paused": "⏸ Objetivo pausado.",
  "goal.resumed":
    "▶️ Objetivo reanudado y se envió una continuación al agente. Continúa automáticamente hasta completarlo.",
  "goal.pinned_message": "🎯 Objetivo:\n{objective}",
  "goal.state.active": "activo",
  "goal.state.paused": "pausado",
  "goal.state.blocked": "bloqueado",
  "goal.state.budget_limited": "límite de presupuesto",
  "goal.state.complete": "completado",
  "goal.status_title": "🎯 Objetivo: {status}",
  "goal.status_reason": "Motivo: {reason}",
  "goal.status_usage": "Turnos: {turns}, tokens: {tokens}",
  "goal.status_budget": "Presupuesto de tokens: {budget}",
  "goal.status_objective": "Tarea:\n{objective}",

  "cli.usage":
    "Uso:\n  opencode-telegram-group-topics-bot [start] [--mode sources|installed]\n  opencode-telegram-group-topics-bot status\n  opencode-telegram-group-topics-bot stop\n  opencode-telegram-group-topics-bot config [--mode sources|installed]\n\nNotas:\n  - Sin comando, el valor por defecto es `start`\n  - `config` usa el modo `installed` por defecto salvo que se indique `--mode sources`",
  "cli.placeholder.status":
    "El comando `status` es actualmente un marcador de posición. Las comprobaciones reales de estado se agregarán en la capa de servicio (Fase 5).",
  "cli.placeholder.stop":
    "El comando `stop` es actualmente un marcador de posición. La detención real del proceso en segundo plano se agregará en la capa de servicio (Fase 5).",
  "cli.placeholder.unavailable": "El comando no esta disponible.",
  "cli.error.prefix": "Error de CLI: {message}",
  "cli.args.unknown_command": "Comando desconocido: {value}",
  "cli.args.mode_requires_value": "La opción --mode requiere un valor: sources|installed",
  "cli.args.invalid_mode": "Valor de --mode inválido: {value}. Se espera sources|installed",
  "cli.args.unknown_option": "Opción desconocida: {value}",
  "cli.args.mode_only_start": "La opción --mode solo se admite para los comandos start y config",

  "legacy.models.fetch_error":
    "🔴 No se pudo obtener la lista de modelos. Revisa el estado del servidor con /status.",
  "legacy.models.empty": "📋 No hay modelos disponibles. Configura los proveedores en OpenCode.",
  "legacy.models.header": "📋 Modelos disponibles:\n\n",
  "legacy.models.no_provider_models": "  ⚠️ No hay modelos disponibles\n",
  "legacy.models.env_hint": "💡 Para usar el modelo en .env:\n",
  "legacy.models.error": "🔴 Ocurrió un error al cargar la lista de modelos.",

  "stt.recognizing": "🎤 Reconociendo audio...",
  "stt.recognized": "🎤 Reconocido:\n{text}",
  "stt.not_configured":
    "🎤 El reconocimiento de voz no está configurado.\n\nConfigura STT_API_URL y STT_API_KEY en .env para habilitarlo.",
  "stt.error": "🔴 No se pudo reconocer el audio: {error}",
  "transcribe.topic_name": "📝 Transcripciones",
  "transcribe.topic_created":
    "📝 <b>Transcripciones</b>\n\nEnvía aquí un archivo de audio, nota de voz, video o documento y lo transcribiré. Usa los botones debajo de una transcripción para limpiarla o resumirla.",
  "transcribe.topic_exists": "📝 El tema de transcripciones ya existe: {link}",
  "transcribe.topic_exists_no_link": "📝 El tema de transcripciones ya existe.",
  "transcribe.wrong_place": "📝 Ejecuta /whisper en el tema General de un grupo configurado.",
  "transcribe.only_files":
    "📝 Envía aquí un archivo de audio, video o documento. Los mensajes de texto no se procesan en este tema.",
  "transcribe.too_large": "📝 El archivo es demasiado grande ({size} MB). El límite es de 20 MB.",
  "transcribe.google_too_large": "📝 Google STT acepta audio de hasta 14 MiB y 10 minutos. Cambia a STT local para archivos mayores.",
  "transcribe.processing": "📝 Transcribiendo...",
  "transcribe.error": "🔴 No se pudo transcribir el archivo: {error}",
  "transcribe.empty_result": "📝 No se detectó voz en el archivo.",
  "transcribe.expired": "Esta transcripción ha caducado. Envía el archivo de nuevo.",
  "transcribe.button.fix": "✏️ Limpiar",
  "transcribe.button.summary": "📋 Resumen",
  "transcribe.working": "⏳ Procesando...",
  "transcribe.llm_error": "🔴 No se pudo procesar la transcripción: {error}",
  "transcribe.llm_empty": "🔴 El modelo devolvió un resultado vacío.",
  "cmd.description.whisper": "Crear el tema de transcripciones",
  "cmd.description.whisper_book": "Convertir un libro en audiolibro",
  "cmd.description.allwhisper_book": "Lista de todos los temas de audiolibros y su progreso",
  "cmd.description.whisper_model": "Elegir el modelo de voz a texto y el tiempo de inactividad",
  "stt.model.wrong_place": "🎤 Ejecuta /whisper_model en el tema General de un grupo configurado.",
  "stt.model.menu": "🎤 <b>Modelo de voz a texto</b>\n\nAplicado: {applied}\nPendiente: {staged}",
  "stt.model.apply_unavailable": "Aplicar cambios todavía no está disponible. Tu elección queda solo como pendiente.",
  "stt.google.noKey": "🔴 El reconocimiento de voz de Google no tiene ninguna clave de API disponible ahora. Inténtalo más tarde o cambia el proveedor a Local.",
  "stt.google.rateLimited": "🔴 El reconocimiento de voz de Google tiene un límite de cuota ahora mismo. Inténtalo de nuevo en unos minutos.",
  "stt.google.tooLong": "🔴 Este mensaje de voz es demasiado largo para el reconocimiento de Google (hasta 10 minutos).",
  "stt.google.badInput": "🔴 El reconocimiento de voz de Google no pudo procesar este audio.",
  "stt.google.timeout": "🔴 El reconocimiento de voz de Google superó el tiempo límite. Inténtalo de nuevo.",
  "stt.google.failed": "🔴 El reconocimiento de voz de Google falló. Inténtalo más tarde.",
  "stt.google.button.mode": "Modo: {current} → {next}",
  "stt.google.status_no_key": "Google: no hay clave disponible para este modelo",
  "stt.google.status_ready": "Google: listo",
  "stt.google.status_cooled": "Google: en pausa hasta {until}",
  "stt.google.privacyNote": "Privacidad de Google: los mensajes de voz se envían a la API Gemini de Google para transcribirlos (unos ${price} por minuto, hasta {maxMinutes} minutos por mensaje). El modo local mantiene el audio en este servidor.",
  "stt.model.pending_note": "La precarga y los minutos de inactividad aún no están activos: el servicio no los lee.",
  "stt.model.idle_pending_note":
    "Los minutos de inactividad aún no están activos: el servicio no los lee.",
  "stt.model.state.installed": "Estado del modelo: instalado en el servicio de voz a texto.",
  "stt.model.state.not_installed": "Estado del modelo: no instalado en el servicio de voz a texto.",
  "stt.model.state.downloading": "Estado del modelo: descargándose en el servicio de voz a texto…",
  "stt.model.state.download_failed": "Estado del modelo: la última descarga falló.",
  "stt.model.state.unknown": "Estado del modelo: el servicio de voz a texto no lo informa.",
  "stt.model.state.unavailable":
    "Estado del modelo: estado del servicio de voz a texto no disponible.",
  "stt.model.explain_no_download":
    "Descarga no disponible: el servicio de voz a texto aún no puede descargar modelos.",
  "stt.model.explain_unknown":
    "Descarga y aplicar no están disponibles hasta que el servicio informe el estado del modelo.",
  "stt.model.explain_unavailable":
    "Descarga y aplicar no están disponibles: no se puede acceder al servicio de voz a texto o no está configurado.",
  "stt.model.button.download": "Descargar modelo",
  "stt.model.button.retry_download": "Reintentar descarga",
  "stt.model.button.prewarm_active": "Precarga: {state}",
  "stt.model.download_done": "🎤 El modelo <b>{model}</b> está instalado. Actualizando el menú.",
  "stt.model.download_timeout":
    "🎤 La descarga de <b>{model}</b> sigue en curso tras 30 minutos. Revísala más tarde con /whisper_model.",
  "stt.model.download_gone":
    "🎤 El servicio de voz a texto ya no lista <b>{model}</b>. Revisa el servicio.",
  "stt.model.download_running": "Ya hay una descarga de este modelo en curso.",
  "stt.model.not_installed_for_transcribe":
    "🔴 El modelo de voz a texto {model} no está instalado en el servicio. Instalados: {installed}. Abre /whisper_model para descargarlo.",
  "stt.model.installed_unknown": "desconocido (el servicio no lo informó)",
  "stt.model.idle_invalid": "🔴 Envía un número entero de minutos entre 0 y 1000.",
  "stt.model.busy": "Otra interacción está activa en este chat. Termínala o espera a que caduque y ejecuta /whisper_model de nuevo.",
  "stt.model.values": "{model}, precarga {prewarm}, inactividad {idle} min",
  "stt.model.state_on": "activada",
  "stt.model.state_off": "desactivada",
  "stt.model.button.prewarm": "Precarga: {state} (aún inactiva)",
  "stt.model.button.idle": "Minutos de inactividad: {minutes} (aún inactivos)",
  "stt.model.button.apply": "Aplicar",
  "stt.model.button.apply_confirm": "Confirmar aplicar",
  "stt.model.button.download_confirm": "Confirmar descarga",
  "stt.model.download_offer": "🎤 El modelo <b>{model}</b> no está descargado en el servicio de reconocimiento. ¿Descargarlo?\n\nNada cambia hasta que confirmes.",
  "stt.model.download_started": "🎤 Descarga de <b>{model}</b> iniciada. Los ajustes no han cambiado.",
  "stt.model.download_failed": "No se pudo iniciar la descarga. Los ajustes no han cambiado.",
  "stt.model.not_ready": "No se puede aplicar: el modelo no está confirmado como instalado en el servicio.",
  "stt.model.button.cancel": "Cancelar",
  "stt.model.idle_prompt": "Envía los minutos de inactividad (0–1000) como mensaje.",
  "stt.model.confirm": "🎤 <b>¿Aplicar el cambio de voz a texto?</b>\n\nAplicado: {applied}\nNuevo: {staged}",
  "stt.model.apply_done": "🎤 Aplicado: {staged}",
  "stt.model.apply_failed": "No se pudo aplicar el cambio. Los ajustes aplicados no han cambiado.",
  "stt.model.cancelled": "🎤 Cambio de ajustes de voz a texto cancelado.",
  "stt.model.expired": "Este menú ha caducado. Ejecuta /whisper_model de nuevo.",
  "stt.model.not_owner": "Solo el usuario que abrió este menú puede cambiarlo.",
  "book.wrong_place":
    "🔊 Ejecute /whisper_book en el tema General de un grupo con foros configurado.",
  "book.topic_placeholder": "📚 Nuevo libro",
  "book.default_session_title": "Audiolibro",
  "book.topic_created":
    "📚 Tema de audiolibro creado: {link}\nEnvíe allí su archivo de libro (EPUB, FB2, TXT, Markdown, PDF hasta 20 MB).",
  "book.topic_created_no_link":
    "📚 Tema de audiolibro creado. Ábralo y envíe su archivo de libro (EPUB, FB2, TXT, Markdown, PDF hasta 20 MB).",
  "book.send_file_prompt":
    "📖 Envíe su archivo de libro aquí.\nFormatos compatibles: EPUB, FB2, TXT, Markdown, PDF (hasta 20 MB).",
  "book.expecting_document":
    "📖 Por favor, envíe el archivo del libro como documento (EPUB, FB2, TXT, Markdown, PDF).",
  "book.file_too_large":
    "⚠️ El archivo es demasiado grande ({size} MB). El límite de Telegram es de 20 MB.",
  "book.unsupported_format": "⚠️ Formato no compatible. Compatibles: EPUB, FB2, TXT, Markdown, PDF.",
  "book.parsing": "📖 Analizando libro...",
  "book.error_unsupported_format": "⚠️ Formato de libro no compatible.",
  "book.error_empty_book": "⚠️ El libro no contiene texto legible.",
  "book.error_parse_failed": "⚠️ Error al analizar el archivo del libro.",
  "book.error_generic": "🔴 Error al procesar el libro: {error}",
  "book.all.title": "📚 <b>Temas de audiolibros:</b>",
  "book.all.line": "• {title} — {status}, capítulos {delivered}/{total} (tema {threadId})",
  "book.all.empty": "📚 Aún no hay temas de audiolibros.",
  "book.all.status.awaiting_file": "esperando archivo",
  "book.all.status.configuring": "configuración",
  "book.all.status.running": "en curso",
  "book.all.status.paused": "en pausa",
  "book.all.status.done": "listo",
  "book.all.status.unknown": "desconocido",
  "book.toc_header": "📑 <b>Índice:</b>",
  "book.no_toc_split":
    "📑 No se encontró índice. El libro se dividió en {count} partes lógicas (~20–30k caracteres cada una).",
  "book.menu.title":
    "🔊 <b>Configuración de audiolibro:</b> {title}\nCapítulos / partes: {count}\n\nSeleccione modelo y voz para la síntesis:",
  "book.menu.samples_checking":
    "🎧 Enviando muestras de voz a su chat privado: {delivered}/{total} entregadas...",
  "book.menu.samples_sent": "🎧 Muestras de voz enviadas a su chat privado.",
  "book.menu.samples_partial":
    "🎧 Muestras de voz: {delivered}/{total} entregadas, el envío continúa. Pulse Muestras para reintentar las que faltan.",
  "book.menu.samples_dm_blocked":
    "⚠️ No se pudieron enviar muestras por privado. Inicie el bot en el chat privado primero.",
  "book.button.send_samples": "🎧 Muestras a DM",
  "book.button.retry_samples": "🔁 Reintentar muestras",
  "book.button.start": "▶️ Iniciar",
  "book.button.stop": "⏹ Detener",
  "book.button.next": "▶️ Siguiente capítulo",
  "book.button.auto": "⏭ Continuar todo",
  "book.button.retry": "🔁 Reintentar",
  "book.button.skip": "⏭ Omitir capítulo",
  "book.status.progress": "🔊 Fragmento {current}/{total} — {title}: subfragmento {done}/{subChunks}…",
  "book.status.source_part": "parte {part}/{total}",
  "book.status.chapter_ready":
    "✅ Capítulo {current}/{total} «{title}» listo.\n¿Continuar con el siguiente capítulo «{nextTitle}»?",
  "book.status.completed": "🎉 ¡Todos los capítulos de «{title}» han sido sintetizados!",
  "book.button.resend_chapters": "Reenviar audios de capítulos",
  "book.merge.failed": "⚠️ Los registros de audio están incompletos o no son válidos; no se reenviaron los capítulos.",
  "book.merge.unavailable": "⚠️ No se pueden reenviar los audios de esta obra o tema.",
  "book.merge.too_large": "⚠️ Hay demasiados capítulos para reenviarlos de forma segura.",
  "book.merge.ambiguous": "⚠️ Es posible que Telegram aceptara un grupo de audio, pero se perdió la respuesta. No se reenviará automáticamente; revisa el tema antes de intentarlo de nuevo.",
  "book.merge.busy": "⚠️ Ya se están reenviando audios. Inténtalo más tarde.",
  "book.merge.sent": "✅ Los audios se reenviaron por separado; no se reenviarán automáticamente.",
  "book.merge.confirm_recovery": "Algunos grupos de audio tienen un resultado de entrega desconocido. Revisa este tema. Confirma abajo para reenviar TODOS los grupos inciertos (puede haber duplicados); los grupos que definitivamente no se enviaron también se enviarán una vez. Al confirmar autorizas el reenvío de cada grupo incierto.",
  "book.merge.confirm_button": "Reenviar todos los grupos inciertos",
  "book.status.album_failed": "⚠️ El audio de los capítulos está listo, pero no se pudo validar o enviar el álbum completo. Los archivos se conservaron; pulsa «Reintentar» para continuar sin volver a sintetizar.",
  "book.status.album_checkpoint_ambiguous": "⚠️ Telegram puede haber aceptado un grupo del audiolibro, pero no se pudo guardar el progreso. No se envió nada más y los archivos de audio se conservan. Reintentar está bloqueado hasta que un operador confirme el resultado de este grupo, para que no se envíe dos veces.",
  "book.status.album_not_sent": "⚠️ No se envió nada de este grupo del audiolibro porque antes no se pudo guardar el progreso. Los archivos de audio se conservan. Reintentar es seguro.",
  "book.status.album_group_rejected": "⚠️ Telegram rechazó este grupo del audiolibro, así que no se aceptó ninguno de sus archivos. Los archivos de audio se conservan. Reintentar enviará solo este grupo.",
  "book.status.completion_checkpoint_ambiguous": "⚠️ El álbum del audiolibro se envió, pero no se pudo guardar el estado de finalización. No se envió más audio; al reintentar se continuará la finalización sin volver a enviar el álbum.",
  "book.status.completed_checkpoint_ambiguous": "⚠️ El aviso de finalización podría repetirse porque no se pudo confirmar su estado guardado. Se conservaron los archivos de audio; al reintentar no se enviará de nuevo el álbum, pero el aviso podría repetirse.",
  "book.status.album_checkpoint_unpersisted": "🚨 Es posible que Telegram haya aceptado un grupo del audiolibro, pero el almacenamiento del progreso no está disponible. Aún no hay un reintento seguro. No reinicies ni reintentes el libro hasta reparar el almacenamiento; el resultado del envío es incierto.",
  "book.status.completion_checkpoint_unpersisted": "🚨 Es posible que el álbum o el aviso ya se hayan enviado, pero no se pudo guardar el estado final. Aún no hay un reintento seguro. Repara el almacenamiento antes de reiniciar o reintentar; se conservaron los archivos de audio.",
  "book.status.skip_unavailable": "No se pueden omitir capítulos mientras se publica el álbum completo del audiolibro.",
  "book.album_caption": "📚 {title} — álbum de audiolibro {part}",
  "book.status.stopped": "⏹ Síntesis de audiolibro detenida.",
  "book.status.failed": "🔴 Error al sintetizar capítulo {current} «{title}»: {error}",
  "book.status.restarted":
    "🔄 Bot reiniciado. Pulse ▶️ para reanudar «{title}» desde el capítulo {current}.",
  "book.not_your_book": "⚠️ Solo el usuario que inició este audiolibro puede controlarlo.",
  "book.project_not_selected":
    "⚠️ Ningún proyecto OpenCode seleccionado. Seleccione un proyecto primero.",
  "book.part_caption": "🔊 {chapter} - parte {part}/{total} ({duration})",
  "book.part_file_label": "parte",
  "book.full_caption": "🔊 {chapter} - capítulo completo ({duration})",
  "book.translation.audio_caption": "🇷🇺 Traducción al ruso — {chapter}",
  "book.translation.album_caption": "🇷🇺 Traducción al ruso — {title} (parte {part})",
  "book.button.translation_on": "🇷🇺 Traducción: activada",
  "book.button.translation_off": "🇷🇺 Traducción: desactivada",
  "book.translation.model_stale": "⚠️ Esta opción de modelo traductor ya no está disponible.",
  "book.translation.model_selected": "Modelo traductor seleccionado.",
  "book.translation.model_locked": "El modelo traductor no se puede cambiar después de iniciar la traducción.",
  "book.translation.action_unavailable": "⚠️ Esta acción de traducción ya no está disponible.",
  "book.translation.translate_chapter": "🇷🇺 Traducir capítulo {chapter}",
  "book.translation.translate_remaining": "🇷🇺 Traducir capítulos restantes",
  "book.translation.remaining_prompt": "El audiolibro original está listo. ¿Traducir al ruso los capítulos terminados?",
  "book.translation.sent": "🇷🇺 Audio ruso enviado para {chapter}.",
  "book.translation.failed": "⚠️ Falló la traducción o el audio de {chapter}; el capítulo original no cambió.",
  "book.translation.retry_prompt": "Telegram podría haber recibido el audio ruso de {chapter}. Reintenta solo si aceptas un posible duplicado.",
  "book.translation.album_retry_prompt": "Telegram podría haber recibido un álbum traducido. Reintenta solo si aceptas posibles duplicados.",
  "book.translation.retry_button": "Confirmar reenvío de audio",
  "book.translation.retry_confirmed": "Reenvío confirmado.",
  "book.translation.busy": "⚠️ Ya se está ejecutando otra acción del audiolibro.",
  "book.translation.start_toggle": "🇷🇺 Narrar también los capítulos nuevos en ruso",
  "book.button.order_narrate_first": "🔁 Orden: narrar → traducir",
  "book.button.order_translate_first": "🔁 Orden: traducir → narrar",
  "book.order.changed": "Orden cambiado. Se aplica desde el siguiente capítulo.",
  "book.error.detail": "Error: {code}\nDetalles: {detail}",
  "book.error.retry_after": "reintentar en {seconds} s",
  "book.error.sentence_download": "No se pudo descargar el archivo de Telegram.",
  "book.error.sentence_send":
    "No se pudo enviar el audio a Telegram. Las partes ya entregadas no se volverán a enviar.",
  "book.error.sentence_synth": "Falló la síntesis de voz.",
  "book.error.sentence_topic": "No se pudo renombrar el tema.",
  "book.error.sentence_generic": "Se produjo un error al procesar el libro.",
  "book.status.full_too_large":
    "⚠️ El audio completo de «{title}» supera el límite de 50 MB de Telegram. Las partes enviadas arriba son el capítulo completo.",
  "book.busy_hint": "🔊 Audiolibro en curso. Usa los botones de control de abajo.",
  "book.button.parts_on": "📦 Partes: sí",
  "book.button.parts_off": "📦 Partes: no",
  "book.button.keys": "🔑 Cambiar clave ({available} de {total} disponibles)",
  "book.button.back": "⬅️ Atrás",
  "book.error.sentence_key": "La clave de Gemini elegida para este libro no está disponible.",
  "book.key.primary_label": "Clave principal",
  "book.key.pool_label": "Clave {number}",
  "book.key.menu_header": "🔑 <b>Clave de Gemini:</b> elige la clave para este libro",
  "book.key.cooling_exact": "⏳ {label}: disponible desde {until}",
  "book.key.cooling_estimated": "⏳ {label}: disponible desde {until} (ESTIMATED)",
  "book.key.unavailable": "⚠️ La clave de Gemini elegida ya no está en el grupo de claves. Elige otra.",
  "book.key.cooling_error_exact": "⏳ La clave de Gemini elegida está en pausa hasta {until}. Elige otra clave para continuar.",
  "book.key.cooling_error_estimated": "⏳ La clave de Gemini elegida está en pausa hasta aproximadamente {until} (ESTIMATED). Elige otra clave para continuar.",
  "book.key.rotated": "Se cambió a otra clave disponible.",
  "book.key.selected": "Clave elegida para este libro.",
  "book.key.no_alternative": "No hay otra clave disponible ahora.",
  "book.key.stale": "⚠️ Esta clave ya no está disponible. Se actualizó el menú.",
  "book.key.not_durable": "⚠️ No se pudo guardar la pausa en disco; solo dura hasta el reinicio del bot.",
  "book.stale": "⚠️ Sesión de libro no encontrada o expirada.",
  "stt.empty_result": "🎤 No se detectó voz en el mensaje de audio.",

  "start.welcome_dm":
    "👋 El modo de DM está limitado a comandos de estado/control del bot y servidor.\n\nUsa un hilo de tema en grupo para trabajar con proyectos y sesiones.",
  "status.global_overview": "📈 Resumen global",
  "status.global_projects": "Proyectos: {count}",
  "status.global_sessions": "Sesiones: {count}",
  "dm.restricted.command":
    "⚠️ Los comandos de control de sesión están deshabilitados en DM. Usa un hilo de tema en grupo para trabajar con proyectos/sesiones.",
  "dm.restricted.prompt":
    "⚠️ Los prompts están deshabilitados en DM. Usa un hilo de tema en grupo para ejecutar tareas de OpenCode.",
  "help.dm.title": "Comandos de control en DM",
  "help.dm.command_start": "mostrar guía del modo DM",
  "help.dm.hint": "Usa hilos de tema en grupo para trabajo de proyecto/sesión.",
  "status.dm.title": "Resumen de estado en DM",
  "status.dm.hint": "Usa hilos de tema en grupo para ejecutar sesiones de OpenCode.",
  "group.general.prompts_disabled":
    "⚠️ Los prompts están deshabilitados en el tema General. Usa /new para crear un tema de sesión dedicado.",
  "topic.moved_away": "⚠️ La sesión de este tema se movió a otro tema (hilo {threadId}). Usa ese tema o ve al tema General y ejecuta /new.",
  "topic.unbound":
    "⚠️ Este tema no está vinculado a ninguna sesión. Ve al tema General y ejecuta /new.",
  "cmd.description.skills": "Skills catalog",
  "topic.worktree_missing":
    "⚠️ This topic is linked to a worktree that is no longer available. Switch to Session Control, choose an available worktree, and create a new topic.",
  "projects.worktree_missing":
    "⚠️ The selected project directory is no longer available. Choose an available project or worktree from /projects.",
  "worktree.branch_detached": "detached HEAD",
  "worktree.select_with_current": "Selecciona un worktree:",
  "worktree.project_not_selected":
    "🏗 No hay un proyecto seleccionado.\n\nPrimero selecciona un proyecto con /projects.",
  "worktree.not_git_repo":
    "🌿 Los git worktrees no están disponibles para el proyecto actual. Selecciona primero un repositorio git.",
  "worktree.not_git_repo_callback": "El proyecto actual no es un repositorio git",
  "worktree.empty": "📭 No se encontraron git worktrees para el repositorio actual.",
  "worktree.fetch_error": "🔴 No se pudieron cargar los git worktrees.",
  "worktree.page_empty_callback": "No hay worktrees en esta página",
  "worktree.selection_missing_callback": "El worktree seleccionado ya no está disponible",
  "worktree.already_selected_callback": "Este worktree ya está seleccionado",
  "worktree.selected":
    "✅ Worktree seleccionado: {worktree}\n\n📋 La sesión se reinició. Usa /sessions o /new para continuar.",
  "worktree.select_error": "🔴 No se pudo seleccionar el worktree.",
  "skills.select": "Choose an OpenCode skill:",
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
  "skills.select_page": "Choose an OpenCode skill (page {page}):",
  "skills.button.prev_page": "⬅️ Prev",
  "skills.button.next_page": "Next ➡️",
  "skills.page_empty_callback": "No skills on this page",
  "skills.page_load_error_callback": "Cannot load this page. Please try again.",

  "commands.download.downloading": "Descargando archivo...",
  "commands.download.not_found": "Archivo no encontrado",
  "commands.download.not_file": "La ruta no es un archivo",
  "commands.download.file_too_large": "El archivo es demasiado grande",
  "commands.download.size": "Tamaño",
  "commands.download.modified": "Modificado",
  "commands.download.error": "No se pudo descargar el archivo.",

  "mcps.select": "MCP servers:",
  "mcps.empty": "📭 No MCP servers configured.",
  "mcps.fetch_error": "🔴 Failed to load MCP servers.",
  "mcps.toggle_error": "🔴 Failed to toggle MCP server.",
  "mcps.enabling": "Enabling...",
  "mcps.disabling": "Disabling...",
  "mcps.status.connected": "🟢 Conectado",
  "mcps.status.disabled": "🔴 Desactivado",
  "mcps.status.failed": "⚠️ Error",
  "mcps.status.needs_auth": "🔒 Requiere autenticación",
  "mcps.status.pending": "⏳ Pendiente",
  "mcps.detail.title": "Server: {name}",
  "mcps.detail.status": "Status: {status}",
  "mcps.detail.error": "Error: {error}",
  "mcps.button.enable": "🟢 Enable",
  "mcps.button.disable": "🔴 Disable",
  "mcps.button.back": "⬅️ Back",
  "mcps.auth_required": "This server requires authorization and cannot be enabled from the bot.",

  "ls.access_denied": "⛔ Acceso denegado: la ruta está fuera del proyecto actual",
  "ls.scan_error": "🔴 No se puede listar el directorio",
  "ls.header": "Listado del directorio",
  "ls.total": "Total: {count} elementos",
  "ls.file.header": "Detalles del archivo",
  "ls.file.download": "📥 Descargar",
  "ls.file.back": "⬅️ Volver",

  "server_monitor.down_title": "🔴 El servidor remoto {server} no está disponible",
  "server_monitor.up_title": "🟢 El servidor remoto {server} vuelve a estar disponible",
  "server_monitor.url": "URL: {url}",
  "server_monitor.transition": "Transición: {from} ➔ {to}",
  "server_monitor.mute_button": "🔕 Silenciar avisos hasta la recuperación",
  "server_monitor.muted_callback": "Los avisos se silenciaron hasta que el servidor se recupere.",
  "server_monitor.inactive_callback": "Esta interrupción ya no está activa.",
  "server_monitor.failover_header": "🔄 Informe de failover de biohacking.biz:",
  "server_monitor.failover_failed": "⚠️ Falló la comprobación/conmutación de failover",
  "devops.topic_name": "🛠 DevOps y estado del sistema",
  "devops.card.title": "<b>🛠 DevOps y estado del sistema</b>",
  "devops.card.projects": "Proyectos: <b>{projects}</b>",
  "devops.card.tasks": "Tareas: <b>{tasks}</b> (bloqueadas: {blocked})",
  "devops.card.watchdog_config": "Configuración de watchdog: {icon}",
  "devops.card.systemd_units": "Unidades systemd: {units}",
  "devops.card.last_check": "<b>Última comprobación de watchdog:</b> {icon}",
  "devops.card.checked_at": "Comprobado el: {time}",
  "devops.card.processes": "Procesos: {checked}, objetivos: {targets}",
  "devops.card.findings": "<b>Hallazgos:</b>",
  "devops.finding": "• {action}: <code>{kind}</code> pid {pid} ({reasons}){consecutive}",
  "devops.finding.consecutive": " — {count} comprobaciones consecutivas ({minutes} min)",
  "devops.truncated": "...[truncado]",
  "devops.button.check": "🔍 Comprobar watchdog",
  "devops.button.sync": "🔄 Sincronizar tareas",
  "devops.button.report": "📊 Ver informe",
  "devops.button.refresh": "♻️ Actualizar panel",
  "devops.alert.findings_changed": "🚨 <b>Cambiaron los hallazgos de watchdog</b>\n\n{details}",
  "devops.alert.recovered": "✅ <b>Watchdog recuperado</b>: sin hallazgos.",
  "devops.alert.publish_failure": "⚠️ <b>Falló la publicación del issue de GitHub</b>\nHost: <code>{host}</code>\nTipo: <code>{kind}</code>\nAcción: <code>{action}</code>\nPID: <code>{pid}</code>\nError: <code>{errorClass}</code>\nDetalles: {message}",
  "devops.command.unavailable": "❌ Integración de DevOps no disponible.",
  "devops.command.topic_active":
    "🛠 <b>DevOps y estado del sistema</b>\n\nTema del foro activo (ID del hilo: <code>{threadId}</code>).\nUsa los botones de abajo para ejecutar comprobaciones, sincronizar tareas o ver informes:",
  "devops.command.topic_failed": "❌ No se pudo acceder al tema de DevOps.",
  "devops.check.running": "🔍 Ejecutando la comprobación de salud de watchdog...",
  "devops.check.in_progress": "⏳ Ya hay una comprobación de watchdog en curso.",
  "devops.check.failed": "❌ Error al ejecutar la comprobación de watchdog.",
  "devops.sync.running":
    "🔄 Extrayendo tareas y previsualizando la sincronización con GitHub (simulación)...",
  "devops.sync.failed": "❌ Error al sincronizar tareas con GitHub.",
  "devops.report.running": "📊 Obteniendo el último informe de operaciones...",
  "devops.report.failed": "❌ Error al generar el informe de DevOps.",
  "devops.refresh.done": "♻️ Panel actualizado.",
  "devops.refresh.failed": "❌ No se pudo actualizar el panel.",
};
