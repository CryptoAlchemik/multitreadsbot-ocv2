import { en, type I18nDictionary } from "./en.js";

export const de: I18nDictionary = {
  ...en,
  "transcribe.large_confirm": "📝 {filename} ist {size} MiB groß. Mit der Schaltfläche wird diese Datei heruntergeladen und transkribiert. Dateien über 1 GiB werden nicht akzeptiert.",
  "transcribe.large_confirm_button": "Diese Datei transkribieren",
  "transcribe.large_already": "Diese Datei wurde bereits angenommen, wird verarbeitet oder ist abgelaufen.",
  "transcribe.large_busy": "Zu viele Bestätigungen für große Dateien ausstehend. Bitte später erneut versuchen.",
  "transcribe.large_unsupported": "Der konfigurierte Downloader unterstützt keine großen Medien.",
  "transcribe.large_too_large": "Dateien über 1 GiB können nicht transkribiert werden.",
  "remote_se.prompt_commands":
    "Schritt 3/4: Wähle die Befehle, die Remote-Nutzer in diesem Topic verwenden dürfen. Standardmäßig sind alle aktiv; tippen zum Umschalten.",
  "remote_se.button.commands_done": "✅ Fertig",
  "remote_se.button.edit_commands": "⌨️ Erlaubte Befehle bearbeiten",
  "remote_se.prompt_commands_edit":
    "Wähle die Befehle, die Remote-Nutzer in diesem Topic verwenden dürfen. Tippen zum Umschalten, dann „Fertig“ zum Speichern.",
  "remote_se.commands_updated": "✅ Erlaubte Befehle aktualisiert.",
  "remote_se.command_not_allowed":
    "⚠️ /{command} ist für Remote-Nutzer in diesem Topic nicht aktiviert.",
  "remote_se.callback_not_allowed": "Du darfst diese Sitzung nicht verwenden.",
  "cmd.description.status": "Server- und Sitzungsstatus",
  "cmd.description.new": "Neue Sitzung erstellen",
  "cmd.description.end": "Aktuelle Themen-Sitzung beenden und archivieren",
  "cmd.description.abort": "Aktuelle Aktion abbrechen",
  "cmd.description.stop": "Aktuelle Aktion stoppen",
  "cmd.description.sessions": "Sitzungen auflisten",
  "cmd.description.active_sessions": "Aktive Sitzungen nach Zeitraum auflisten",
  "cmd.description.last": "Neueste Sitzungsnachricht anzeigen",
  "cmd.description.last_u": "Neueste Benutzernachrichten anzeigen",
  "cmd.description.tts": "Audioantworten umschalten",
  "cmd.description.projects": "Projekte auflisten",
  "cmd.description.worktree": "Git-Worktrees wechseln",
  "cmd.description.task": "Geplante Aufgabe erstellen",
  "cmd.description.tasklist": "Geplante Aufgaben anzeigen",
  "cmd.description.commands": "Benutzerdefinierte Befehle",
  "cmd.description.model": "Modell auswählen",
  "cmd.description.agent": "Agent auswählen",
  "cmd.description.cleanup": "Veraltete Themen schließen",
  "cmd.description.opencode_start": "OpenCode-Server starten",
  "cmd.description.opencode_stop": "OpenCode-Server stoppen",
  "cmd.description.opencode_restart": "OpenCode-Server neu starten",
  "cmd.description.help": "Hilfe",
  "cmd.description.open": "Projekt durch Ordner-Auswahl hinzufügen",
  "cmd.description.ls": "Verzeichnisinhalt auflisten",
  "cmd.description.mcps": "MCP servers",
  "cmd.description.servers": "Select OpenCode server",
  "servers.message":
    "Aktueller Server: {server}\nBereich: {scope}\n\nWähle einen OpenCode-Server für diesen Bereich.",
  "servers.scope.global": "globaler Bereich",
  "servers.scope.dm": "dieser DM-Chat",
  "servers.scope.general": "dieses General-Topic",
  "servers.scope.topic": "dieses Topic #{thread}",
  "servers.selected_callback": "Server ausgewählt: {name}",
  "cmd.description.service": "Stack-Dienst steuern",
  "cmd.description.remote_se": "Remote-Sitzung konfigurieren",

  "last.assistant_fragment_title": "LLM-Antwortfragment zur Anfrage:",
  "last.user_fragment_title": "Benutzernachrichtenfragment:",
  "last.request_label": "Anfrage:",
  "last.request_unknown": "unbekannt",

  "callback.unknown_command": "Unbekannter Befehl",
  "callback.processing_error": "Verarbeitungsfehler",

  "error.load_agents": "❌ Agentenliste konnte nicht geladen werden",
  "error.load_models": "❌ Modellliste konnte nicht geladen werden",
  "error.load_variants": "❌ Variantenliste konnte nicht geladen werden",
  "error.context_button": "❌ Kontext-Button konnte nicht verarbeitet werden",
  "error.generic": "🔴 Etwas ist schiefgelaufen.",

  "common.server_label": "Routed to server: {server}",

  "interaction.blocked.expired": "⚠️ Diese Interaktion ist abgelaufen. Bitte starte sie erneut.",
  "interaction.blocked.expected_callback":
    "⚠️ Bitte benutze für diesen Schritt die Inline-Buttons oder tippe auf Abbrechen.",
  "interaction.blocked.expected_text": "⚠️ Bitte sende für diesen Schritt eine Textnachricht.",
  "interaction.blocked.expected_command": "⚠️ Bitte sende für diesen Schritt einen Befehl.",
  "interaction.blocked.command_not_allowed":
    "⚠️ Dieser Befehl ist in diesem Schritt nicht verfügbar.",
  "interaction.blocked.finish_current":
    "⚠️ Schließe zuerst die aktuelle Interaktion ab (antworten oder abbrechen), dann öffne ein anderes Menü.",

  "inline.blocked.expected_choice":
    "⚠️ Wähle eine Option über die Inline-Buttons oder tippe auf Abbrechen.",
  "inline.blocked.command_not_allowed":
    "⚠️ Dieser Befehl ist nicht verfügbar, solange das Inline-Menü aktiv ist.",

  "question.blocked.expected_answer":
    "⚠️ Beantworte die aktuelle Frage über Buttons, Eigene Antwort oder Abbrechen.",
  "question.blocked.command_not_allowed":
    "⚠️ Dieser Befehl ist erst verfügbar, wenn der aktuelle Frage-Flow abgeschlossen ist.",

  "inline.button.cancel": "❌ Abbrechen",
  "inline.inactive_callback": "Dieses Menü ist inaktiv",
  "inline.cancelled_callback": "Abgebrochen",
  "server_confirmation.prompt": "⚠️ {action} auf Server {server} bestätigen?",
  "server_confirmation.button.confirm": "✅ Bestätigen",
  "server_confirmation.button.cancel": "❌ Abbrechen",
  "server_confirmation.action.prompt": "Prompt-Ausführung",
  "server_confirmation.action.start": "Serverstart",
  "server_confirmation.action.stop": "Serverstopp",
  "server_confirmation.action.restart": "Serverneustart",
  "server_confirmation.action.commands": "Befehlsausführung",
  "server_confirmation.action.scheduledTask": "Ausführung geplanter Aufgabe",
  "server_confirmation.action.service": "Steuerung eines Stack-Dienstes",
  "server_confirmation.inactive_callback": "Diese Bestätigung ist inaktiv",
  "server_confirmation.cancelled_callback": "Abgebrochen",
  "server_confirmation.confirmed_callback": "Bestätigt",
  "opencode_restart.restarting": "🔄 OpenCode-Server wird neu gestartet...",
  "opencode_restart.success": "✅ OpenCode-Stack-Neustart abgeschlossen\n\nServer: {server}",
  "opencode_restart.error": "🔴 Fehler beim Neustarten des Servers.",

  "common.unknown": "unbekannt",
  "common.unknown_error": "unbekannter Fehler",

  "end.topic_only": "⚠️ Verwende /end in einem dedizierten Sitzungsthema.",
  "end.no_active_session": "⚠️ Dieses Thema hat keine aktive OpenCode-Sitzung zum Beenden.",
  "end.topic_unbound": "⚠️ Dieses Thema ist nicht mit der aktuellen OpenCode-Sitzung verknüpft.",
  "end.in_progress": "🔄 Beende diese Sitzung und bereite die Speicherübergabe vor...",
  "end.archive_error":
    "🔴 OpenCode-Sitzung konnte nicht archiviert werden. Das Thema wurde nicht gelöscht.",
  "end.report_error":
    "🔴 Der Abschlussstatus konnte nicht an General gesendet werden. Das Thema wurde nicht gelöscht.",
  "end.agentmemory_triggered":
    "OpenCode-Archivsignal gesendet; agentmemory sollte den Sitzungsstopp über sein OpenCode-Plugin verarbeiten.",
  "end.general_report":
    "🧠 Sitzung beendet\n\nSitzung: {title}\nID: {sessionId}\nAgentmemory: {agentmemory}\n\nDas Telegram-Thema wird jetzt gelöscht.",
  "end.topic_delete_no_rights":
    "⚠️ Die Sitzung wurde archiviert, aber ich kann das Thema nicht löschen. Gib dem Bot Manage Topics/Delete Messages-Rechte und entferne das Thema manuell.",
  "end.topic_delete_error":
    "⚠️ Die Sitzung wurde archiviert, aber das Telegram-Thema konnte nicht gelöscht werden. Es bleibt zur manuellen Bereinigung bestehen.",
  "end.completed": "✅ Sitzung archiviert und Thema gelöscht.",

  "start.welcome":
    "👋 Willkommen beim OpenCode Telegram Group Topics Bot!\n\nNutze Befehle:\n/projects — Projekt auswählen\n/sessions — Sitzungsliste\n/new — neue Sitzung\n/status — Status\n/help — Hilfe\n\nNutze die unteren Buttons, um Modus, Modell und Variante zu wählen.",
  "help.keyboard_hint":
    "💡 Nutze die unteren Buttons für Modus, Modell, Variante und Kontextaktionen.",
  "help.text":
    "📖 **Hilfe**\n\n/status - Serverstatus prüfen\n/sessions - Sitzungsliste\n/new - Neue Sitzung erstellen\n/help - Hilfe",

  "bot.thinking": "💭 Denke...",
  "bot.project_not_selected":
    "🏗 Projekt ist nicht ausgewählt.\n\nWähle zuerst ein Projekt mit /projects.",
  "bot.creating_session": "🔄 Erstelle eine neue Sitzung...",
  "bot.create_session_error":
    "🔴 Sitzung konnte nicht erstellt werden. Versuche /new oder prüfe den Serverstatus mit /status.",
  "bot.session_created": "✅ Sitzung erstellt: {title}",
  "session.default_title": "Neue Sitzung",
  "session.untitled_title": "Unbenannte Sitzung",
  "bot.session_busy":
    "⏳ Deine letzte Anfrage wird noch verarbeitet, deshalb wurde diese neue nicht gestartet.\n\nWarum das passiert ist: OpenCode erlaubt pro Sitzung nur einen aktiven Lauf gleichzeitig.\nWas du tun kannst: warte auf die aktuelle Antwort oder nutze /abort, wenn es festhängt, und sende die Nachricht dann erneut.",
  "bot.session_queued":
    "📝 Deine Nachricht wurde für diese Sitzung in die Warteschlange gestellt.\n\nPosition in der Warteschlange: {position}\nWas als Nächstes passiert: Sie startet automatisch, sobald der aktuelle Lauf fertig ist.",
  "bot.session_queue_send_now": "⚡ Jetzt senden",
  "bot.session_queue_cancel": "✖️ Senden abbrechen",
  "bot.session_queue_cancel_done": "Nachricht aus der Warteschlange abgebrochen",
  "bot.session_queue_send_now_done": "An die laufende Sitzung gesendet",
  "bot.session_queue_send_now_inactive": "Diese Nachricht wartet nicht mehr in der Warteschlange",
  "bot.session_queue_started":
    "▶️ Die nächste Nachricht aus der Warteschlange für diese Sitzung wird jetzt gestartet.\n\nEingeplante Nachricht:\n{preview}",
  "bot.session_reset_project_mismatch":
    "⚠️ Die aktive Sitzung passt nicht zum ausgewählten Projekt und wurde daher zurückgesetzt. Nutze /sessions zur Auswahl oder /new, um eine neue Sitzung zu erstellen.",
  "bot.prompt_before_dispatch_error":
    "⚠️ Die Nachricht wurde nicht an den Agenten gesendet, weil das Vorbereiten des Ziels fehlgeschlagen ist.\n\nWas tun: Bot-Logs prüfen und das Ziel erneut senden.",
  "bot.prompt_send_error":
    "⚠️ Ich konnte diese Nachricht nicht an OpenCode senden.\n\nWahrscheinliche Ursache: eine vorübergehende Verbindungsstörung zwischen Bot und OpenCode-Server.\nWas du tun kannst: sende die Nachricht erneut. Wenn es weiter passiert, nutze /status und prüfe, ob OpenCode erreichbar ist.",
  "bot.prompt_send_error_session_not_found":
    "⚠️ Ich konnte diese Nachricht nicht senden, weil die aktive Sitzung nicht mehr verfügbar ist.\n\nWarum das passiert ist: die Sitzung wurde möglicherweise zurückgesetzt, gewechselt oder gelöscht.\nWas du tun kannst: wähl eine Sitzung mit /sessions oder erstelle eine neue mit /new und sende die Nachricht dann erneut.",
  "bot.session_error": "🔴 OpenCode meldete einen Fehler: {message}",
  "bot.session_interrupted":
    "Ausführung vom Server gestoppt ({reason}): Die Sitzung war zu lange inaktiv, evtl. wartete sie auf eine unbeantwortete Berechtigungsanfrage. Senden Sie eine Nachricht, um fortzufahren.",
  "bot.session_retry":
    "🔁 {message}\n\nDer Provider liefert bei wiederholten Versuchen immer wieder denselben Fehler. Mit /abort abbrechen.",
  "bot.unknown_command":
    "⚠️ Unbekannter Befehl: {command}. Nutze /help, um verfügbare Befehle zu sehen.",
  "bot.photo_downloading": "⏳ Lade Foto herunter...",
  "bot.photo_too_large": "⚠️ Foto ist zu groß (max. {maxSizeMb}MB)",
  "bot.photo_model_no_image":
    "⚠️ Das aktuelle Modell unterstützt keine Bildeingabe. Sende nur Text.",
  "bot.photo_download_error": "🔴 Foto konnte nicht heruntergeladen werden",
  "bot.photo_no_caption":
    "💡 Tipp: Füge eine Bildunterschrift hinzu, um zu beschreiben, was du mit diesem Foto tun möchtest.",
  "bot.file_downloading": "⏳ Lade Datei herunter...",
  "bot.file_too_large": "⚠️ Datei ist zu groß (max. {maxSizeMb}MB)",
  "bot.file_download_error": "🔴 Datei konnte nicht heruntergeladen werden",
  "bot.model_no_pdf": "⚠️ Das aktuelle Modell unterstützt keine PDF-Eingabe. Sende nur Text.",
  "bot.pdf_model_fallback": "📄 PDF wird von {model} gelesen",
  "bot.upload_saving": "📥 Datei {name} wird empfangen…",
  "bot.upload_saved": "📎 Datei gespeichert: {path}",
  "bot.upload_too_large": "⚠️ Datei ist für Telegram-Bots zu groß (max. {maxSizeMb}MB)",
  "bot.upload_no_project":
    "🔴 Für dieses Thema ist kein Projekt ausgewählt oder sein Ordner fehlt auf diesem Server. Datei nicht gespeichert.",
  "bot.upload_error": "🔴 Hochgeladene Datei konnte nicht gespeichert werden",
  "bot.upload_prompt_error":
    "🔴 Datei gespeichert unter {path}, konnte aber nicht an den Agenten gesendet werden.",
  "bot.upload_remote_unsupported":
    "🔴 Uploads werden nur für Projekte auf diesem Server unterstützt. Datei nicht gespeichert.",

  "status.header_running": "🟢 OpenCode-Server läuft",
  "status.health.healthy": "OK",
  "status.health.unhealthy": "Nicht OK",
  "status.line.health": "Status: {health}",
  "status.line.server": "Server: {server}",
  "status.line.version": "Version: {version}",
  "status.line.bot_version": "Bot-Version: {version}",
  "status.line.managed_yes": "Vom Bot verwaltet: Ja",
  "status.line.managed_no": "Vom Bot verwaltet: Nein",
  "status.line.pid": "PID: {pid}",
  "status.line.uptime_sec": "Betriebszeit: {seconds} s",
  "status.line.mode": "Agent: {mode}",
  "status.line.model": "Modell: {model}",
  "status.line.tts": "TTS-Antworten: {tts}",
  "status.tts.on": "Ein",
  "status.tts.off": "Aus",
  "status.stack.header": "🖥 Stack-Dienste",
  "status.stack.service": "{icon} {name}",
  "status.stack.icon.running": "🟢",
  "status.stack.icon.stopped": "🔴",
  "status.stack.healthy": " (healthy)",
  "status.stack.unhealthy": " (unhealthy)",
  "status.agent_not_set": "nicht gesetzt",
  "status.project_selected": "🏗 Projekt: {project}",
  "status.project_not_selected": "🏗 Projekt: nicht ausgewählt",
  "status.project_hint": "Nutze /projects, um ein Projekt auszuwahlen",
  "status.session_selected": "📋 Aktuelle Sitzung: {title}",
  "status.session_not_selected": "📋 Aktuelle Sitzung: nicht ausgewählt",
  "status.session_hint": "Nutze /sessions zur Auswahl oder /new zum Erstellen",
  "status.server_unavailable":
    "🔴 OpenCode-Server ist nicht verfügbar\n\nNutze /opencode_start, um den Server zu starten.",

  "tts.enabled": "🔊 Audioantworten global aktiviert.",
  "tts.not_configured":
    "⚠️ Audioantworten sind nicht verfugbar. Setze zuerst `TTS_API_URL` und `TTS_API_KEY`.",
  "tts.disabled": "🔇 Audioantworten global deaktiviert.",
  "delivery.retry_exhausted": "⚠️ Die Antwort konnte nach mehreren Versuchen nicht zugestellt werden. Bitte senden Sie Ihre letzte Nachricht erneut.",
  "tts.failed": "⚠️ Audioreply konnte nicht erzeugt werden.",
  "tts.card.gemini_key": "Gemini-Schlüssel: {key}",
  "tts.card.button.choose_key": "🔑 Gemini-Schlüssel",
  "tts.key.missing": "Der ausgewählte Gemini-Schlüssel ist nicht mehr im Pool verfügbar. Wählen Sie einen verfügbaren Schlüssel.",
  "tts.key.catalog_unavailable": "Der Gemini-Schlüssel-Pool ist derzeit nicht verfügbar.",
  "tts.key.store_unavailable": "Der Cooldown-Speicher für Gemini-Schlüssel ist nicht verfügbar. Bitte versuchen Sie es nach der Wiederherstellung des Dienstes erneut.",
  "tts.key.choose_button": "🔑 Schlüssel wählen",
  "tts.key.retry_button": "🔁 Wiederholen",
  "tts.key.cooling_error_exact": "⏳ Gemini-Schlüssel kühlt bis {until} ab. Sie können einen anderen Schlüssel wählen oder nach dem Cooldown wiederholen.",
  "tts.key.cooling_error_estimated": "⏳ Gemini-Schlüssel kühlt bis etwa {until} (GESCHÄTZT) ab. Sie können einen anderen Schlüssel wählen oder nach dem Cooldown wiederholen.",
  "tts.key.selected": "{name} ausgewählt.",
  "tts.retry.expired": "⚠️ Diese Sprachwiederholungsanfrage ist abgelaufen oder ungültig. Bitte fordern Sie die Sprachantwort erneut an.",
  "tts.retry.unauthorized": "⚠️ Sie sind nicht berechtigt, diese Sprachantwort zu wiederholen.",
  "tts.retry.already_claimed": "⏳ Sprachwiederholung ist bereits in Bearbeitung oder wurde verarbeitet.",
  "tts.retry.route_stale": "⚠️ Die Sitzung für diese Sprachantwort ist nicht mehr aktiv.",
  "tts.retry.route_transferred": "⚠️ Die Sitzungsbindung für dieses Thema hat sich geändert.",
  "tts.retry.limits_exceeded": "⚠️ Der Antworttext überschreitet das Limit für Sprachwiederholungen. Bitte rufen Sie die Antwort erneut auf.",

  "projects.empty":
    "📭 Keine Projekte gefunden.\n\nÖffne ein Verzeichnis in OpenCode und erstelle mindestens eine Sitzung, dann erscheint es hier.",
  "projects.select": "Projekt auswählen:",
  "projects.select_with_current": "Projekt auswählen:\n\nAktuell: 🏗 {project}",
  "projects.page_indicator": "Seite {current}/{total}",
  "projects.prev_page": "⬅️ Zurück",
  "projects.next_page": "Weiter ➡️",
  "projects.fetch_error":
    "🔴 OpenCode-Server ist nicht verfügbar oder beim Laden der Projekte ist ein Fehler aufgetreten.",
  "projects.page_load_error": "Diese Seite konnte nicht geladen werden. Bitte versuche es erneut.",
  "projects.selected":
    "✅ Projekt ausgewählt: {project}\n\n📋 Sitzung wurde zurückgesetzt. Nutze /sessions oder /new für dieses Projekt.",
  "projects.select_error": "🔴 Projekt konnte nicht ausgewählt werden.",
  "projects.locked.topic_scope":
    "⚠️ Dieses Thema ist an seinen eigenen Projekt-/Sitzungsbereich gebunden. Wechsle Projekte nur im General-Thema, bevor du Themen erstellst.",
  "projects.locked.group_project":
    "⚠️ Diese Gruppe ist bereits für folgendes Projekt konfiguriert: {project}. Erstelle eine neue Gruppe, wenn du in einem anderen Repository arbeiten willst.",
  "projects.locked.callback": "Projektwechsel ist für diese Gruppe gesperrt.",

  "open.back": "⬆️ Hoch",
  "open.roots": "📋 Zurück zur Auswahl",
  "open.prev_page": "⬅️ Zurück",
  "open.next_page": "Weiter ➡️",
  "open.select_current": "✅ Diesen Ordner wählen",
  "open.select_root": "📂 Stammverzeichnis zum Durchsuchen wählen:",
  "open.access_denied": "⛔ Zugriff verweigert: Pfad liegt außerhalb erlaubter Verzeichnisse",
  "open.scan_error": "🔴 Verzeichnis kann nicht durchsucht werden: {error}",
  "open.open_error": "🔴 Verzeichnisbrowser konnte nicht geöffnet werden.",
  "open.selected":
    "✅ Projekt hinzugefügt: {project}\n\n📋 Verwende /sessions oder /new zum Arbeiten.",
  "open.select_error": "🔴 Projekt konnte nicht hinzugefügt werden.",
  "open.create_folder": "🆕 Ordner erstellen",
  "open.folder_created": "✅ Ordner erstellt",
  "open.folder_create_error": "🔴 Ordner konnte nicht erstellt werden.",
  "open.no_subfolders": "📭 Keine Unterordner",
  "open.subfolder_count": "{count} Unterordner",
  "open.subfolders_count": "{count} Unterordner",

  "sessions.project_not_selected":
    "🏗 Projekt ist nicht ausgewählt.\n\nWähle zuerst ein Projekt mit /projects.",
  "sessions.empty": "📭 Keine Sitzungen gefunden.\n\nErstelle eine neue Sitzung mit /new.",
  "sessions.select": "Sitzung auswählen:",
  "sessions.select_page": "Sitzung auswählen (Seite {page}):",
  "sessions.select_with_archived": "Sitzung auswählen (inklusive archivierter):",
  "sessions.select_with_archived_page": "Sitzung auswählen (inklusive archivierter, Seite {page}):",
  "sessions.fetch_error":
    "🔴 OpenCode-Server ist nicht verfügbar oder beim Laden der Sitzungen ist ein Fehler aufgetreten.",
  "sessions.select_project_first": "🔴 Projekt ist nicht ausgewählt. Nutze /projects.",
  "sessions.page_empty_callback": "Auf dieser Seite gibt es keine Sitzungen",
  "sessions.page_load_error_callback":
    "Diese Seite kann nicht geladen werden. Bitte versuche es erneut.",
  "sessions.button.prev_page": "⬅️ Zurück",
  "sessions.button.next_page": "Weiter ➡️",
  "sessions.button.show_archived": "📦 Archivierte Sitzungen auch anzeigen",
  "sessions.topic_locked":
    "⚠️ Dieses Thema ist an seine aktuelle Sitzung gebunden. Verwende /new im General-Thema, um ein weiteres Thema zu erstellen.",
  "sessions.general_overview": "Übersicht der Themen-Sitzungen:",
  "sessions.general_item": "• {topic} (Thread #{thread}) - {status}",
  "sessions.general_empty": "Noch keine Sitzungs-Themen. Verwende /new, um eins zu erstellen.",
  "sessions.bound_topic_link": "🔗 Thema für diese Sitzung: {url}",
  "sessions.created_topic_link": "✅ Thema für diese Sitzung erstellt: {url}",
  "sessions.loading_context": "⏳ Lade Kontext und letzte Nachrichten...",
  "sessions.selected": "✅ Sitzung ausgewählt: {title}",
  "sessions.select_error": "🔴 Sitzung konnte nicht ausgewählt werden.",
  "sessions.preview.empty": "Keine neuen Nachrichten.",
  "sessions.preview.title": "Letzte Nachrichten:",
  "sessions.preview.you": "Du:",
  "sessions.preview.agent": "Agent:",
  "sessions.resume.assistant_title": "Letzte Agentennachricht:",
  "sessions.resume.last_turn_title": "Letzte sichtbare Nachricht:",

  "last.title": "Neueste Nachricht:",
  "last.session_not_selected": "📋 Keine Sitzung ausgewählt. Nutze zuerst /sessions oder /new.",
  "last.empty": "Keine aktuellen sichtbaren Nachrichten in dieser Sitzung.",
  "last.fetch_error": "🔴 Die neueste Sitzungsnachricht konnte nicht geladen werden.",

  "new.project_not_selected":
    "🏗 Projekt ist nicht ausgewählt.\n\nWähle zuerst ein Projekt mit /projects.",
  "new.created": "✅ Neue Sitzung erstellt: {title}",
  "new.topic_only_in_general":
    "⚠️ Führe /new im General-Thema aus, um ein eigenes Sitzungs-Thema zu erstellen.",
  "new.requires_forum_general":
    "⚠️ /new benötigt das General-Thema in einer forum-fähigen Supergruppe.",
  "new.topic_created": "✅ Sitzungs-Thema ist bereit: {title}\nID: {sessionId}",
  "new.general_created": "✅ Neue OpenCode-Sitzung und Gruppenthema erstellt.",
  "new.topic_create_error":
    "🔴 Sitzungs-Thema konnte nicht erstellt werden. Prüfe Forum-Berechtigungen und versuche es erneut.",
  "new.topic_create_no_rights":
    '🔴 Ich kann in dieser Gruppe keine Foren-Themen erstellen. Bitte gib dem Bot die Berechtigung "Themen verwalten" und versuche dann /new erneut.',
  "new.general_open_link": "🔗 Thema öffnen: {url}",
  "new.create_error":
    "🔴 OpenCode-Server ist nicht verfügbar oder beim Erstellen der Sitzung ist ein Fehler aufgetreten.",

  "task.project_not_selected":
    "🏗 Projekt ist nicht ausgewählt.\n\nWähle zuerst ein Projekt mit /projects.",
  "task.output_topic_blocked":
    "⚠️ Prompts sind in Scheduled Task Output deaktiviert. Nutze 🎛️ Session Control, um Projekte, Sessions und geplante Aufgaben zu verwalten.",
  "task.output_topic_commands_only":
    "⚠️ Die meisten Befehle sind in Scheduled Task Output deaktiviert. Nutze 🎛️ Session Control, um Projekte, Sessions und geplante Aufgaben zu verwalten.",
  "task.schedule_prompt":
    "Sende den Zeitplan für diese Aufgabe. Beispiele: `jeden Werktag um 09:00` oder `morgen um 18:30`.\n\nNachdem der Zeitplan erkannt wurde, kannst du Agent- und Modell-Standards aus 🎛️ Session Control noch ändern, bevor du den finalen Prompt sendest.",
  "task.schedule_parsing": "⏳ Der Zeitplan wird noch analysiert. Warte auf die Vorschau.",
  "task.schedule_preview":
    "Zeitplan erkannt.\n\nZusammenfassung: {summary}\nNächster Lauf: {nextRunAt}",
  "task.prompt_prompt":
    "Sende den Prompt für diese geplante Aufgabe. Du kannst Agent, Modell oder Variante aus 🎛️ Session Control noch ändern; die Aufgabe verwendet die Standardwerte, die aktiv sind, wenn du den finalen Prompt sendest.",
  "task.schedule_error":
    "⚠️ Dieser Zeitplan konnte nicht verstanden werden: {message}\n\nSende eine klarere Beschreibung.",
  "task.created":
    "✅ Geplante Aufgabe erstellt.\n\nZeitplan: {summary}\nNächster Lauf: {nextRunAt}",
  "task.created_topic_link": "🔗 Geplante Ausführungen werden hier gesendet: {url}",
  "task.create_error": "🔴 Die geplante Aufgabe konnte nicht erstellt werden.",
  "task.blocked.expected_text":
    "⚠️ Schließe zuerst die Einrichtung der geplanten Aufgabe ab oder nutze /abort zum Abbrechen.",
  "task.blocked.command_not_allowed":
    "⚠️ Dieser Befehl ist während der Einrichtung einer geplanten Aufgabe nicht verfügbar.",
  "task.blocked.finish_or_abort_to_change_defaults":
    "⚠️ Diese Aufgabe hat die aktuellen Standardwerte aus 🎛️ Session Control bereits übernommen. Schließe sie so ab oder nutze /abort und starte /task neu, wenn du andere Standardwerte möchtest.",
  "task.blocked.only_defaults_before_prompt":
    "⚠️ Die Einrichtung der geplanten Aufgabe ist aktiv. Vor dem finalen Prompt kannst du nur Agent-, Modell- oder Varianten-Standards ändern; sonst schließe die Einrichtung ab oder nutze /abort.",
  "task.list.title": "Geplante Aufgaben:",
  "task.list.empty": "📭 Keine geplanten Aufgaben für dieses Projekt in diesem Chat.",
  "task.list.none": "nicht geplant",
  "task.list.next_run": "Nächster Lauf: {value}",
  "task.list.status": "Status: {value}",
  "task.list.prompt": "Prompt: {value}",
  "task.list.delete_button": "Löschen #{index}",
  "task.list.deleted": "Geplante Aufgabe gelöscht",
  "task.list.delete_missing": "Geplante Aufgabe nicht gefunden",
  "task.list.delete_error": "Geplante Aufgabe konnte nicht gelöscht werden",
  "task.run.error.interactive_question":
    "Die geplante Aufgabe hat eine interaktive Frage gestellt und kann unbeaufsichtigt nicht fortfahren.",
  "task.run.error.interactive_permission":
    "Die geplante Aufgabe hat eine interaktive Berechtigung angefordert und kann unbeaufsichtigt nicht fortfahren.",

  "cleanup.topic_use_general": "⚠️ Führe /cleanup im General-Thema aus.",
  "cleanup.requires_forum_general":
    "⚠️ /cleanup ist nur im General-Thema einer forum-fähigen Supergruppe verfügbar.",
  "cleanup.no_topics": "✅ Keine Themen-Sitzungen zum Aufräumen.",
  "cleanup.result":
    "🧹 Aufräumen abgeschlossen. Geprüft: {inspected}, geschlossen: {closed}, übersprungen: {skipped}, fehlgeschlagen: {failed}.",

  "stop.no_active_session":
    "🛑 Agent wurde nicht gestartet\n\nErstelle eine Sitzung mit /new oder wähle eine über /sessions aus.",
  "stop.cancelled_interaction":
    "✅ Die aktuelle Einrichtung wurde abgebrochen. Du kannst jetzt Standardwerte ändern oder neu starten.",
  "stop.in_progress":
    "🛑 Event-Stream gestoppt, sende Abbruchsignal...\n\nWarte darauf, dass der Agent stoppt.",
  "stop.warn_unconfirmed":
    "⚠️ Event-Stream gestoppt, aber der Server hat den Abbruch nicht bestätigt.\n\nPrüfe /status und versuche /abort in ein paar Sekunden erneut.",
  "stop.warn_maybe_finished":
    "⚠️ Event-Stream gestoppt, aber der Agent konnte bereits fertig sein.",
  "stop.success":
    "✅ Agent-Aktion unterbrochen. Von diesem Lauf werden keine weiteren Nachrichten gesendet.",
  "stop.warn_still_busy":
    "⚠️ Signal gesendet, aber der Agent ist noch beschäftigt.\n\nDer Event-Stream ist bereits deaktiviert, daher werden keine Zwischenmeldungen gesendet.",
  "stop.warn_timeout":
    "⚠️ Timeout beim Abbruch.\n\nDer Event-Stream ist bereits deaktiviert, versuche /abort in ein paar Sekunden erneut.",
  "stop.warn_local_only":
    "⚠️ Event-Stream lokal gestoppt, aber serverseitiger Abbruch ist fehlgeschlagen.",
  "stop.error":
    "🔴 Aktion konnte nicht gestoppt werden.\n\nEvent-Stream ist gestoppt, versuche /abort erneut.",

  "opencode_start.already_running_managed":
    "⚠️ OpenCode-Server läuft bereits\n\nPID: {pid}\nBetriebszeit: {seconds} Sekunden",
  "opencode_start.already_running_external":
    "✅ OpenCode-Server läuft bereits als externer Prozess\n\nVersion: {version}\n\nDieser Server wurde nicht vom Bot gestartet, daher kann /opencode-stop ihn nicht stoppen.",
  "opencode_start.starting": "🔄 Starte OpenCode-Server...",
  "opencode_start.start_error":
    "🔴 OpenCode-Server konnte nicht gestartet werden\n\nFehler: {error}\n\nPrüfe, ob OpenCode CLI installiert und im PATH verfügbar ist:\nopencode --version\nnpm install -g @opencode-ai/cli",
  "opencode_start.started_not_ready":
    "⚠️ OpenCode-Server gestartet, aber reagiert nicht\n\nPID: {pid}\n\nDer Server startet möglicherweise noch. Versuche /status in ein paar Sekunden.",
  "opencode_start.success":
    "✅ OpenCode-Server erfolgreich gestartet\n\nPID: {pid}\nVersion: {version}",
  "opencode_start.stack_success": "✅ OpenCode stack start command completed\n\nServer: {server}",
  "opencode_start.error":
    "🔴 Beim Starten des Servers ist ein Fehler aufgetreten.\n\nSiehe Anwendungslogs für Details.",
  "opencode_stop.external_running":
    "⚠️ OpenCode-Server läuft als externer Prozess\n\nDieser Server wurde nicht über /opencode-start gestartet.\nStoppe ihn manuell oder nutze /status, um den Zustand zu prüfen.",
  "opencode_stop.not_running": "⚠️ OpenCode-Server läuft nicht",
  "opencode_stop.stopping": "🛑 Stoppe OpenCode-Server...\n\nPID: {pid}",
  "opencode_stop.stop_error": "🔴 OpenCode-Server konnte nicht gestoppt werden\n\nFehler: {error}",
  "opencode_stop.success": "✅ OpenCode-Server erfolgreich gestoppt",
  "opencode_stop.stack_success": "✅ OpenCode stack stop command completed\n\nServer: {server}",
  "opencode_stop.error":
    "🔴 Beim Stoppen des Servers ist ein Fehler aufgetreten.\n\nSiehe Anwendungslogs für Details.",

  "agent.changed_callback": "Modus geändert: {name}",
  "agent.changed_message": "✅ Modus geändert zu: {name}",
  "agent.change_error_callback": "Agent konnte nicht geändert werden",
  "agent.menu.current": "Aktueller Agent: {name}\n\nAgent auswählen:",
  "agent.menu.select": "Agent auswählen:",
  "agent.menu.empty": "⚠️ Keine verfügbaren Agenten",
  "agent.menu.error": "🔴 Agentenliste konnte nicht geladen werden",

  "model.changed_callback": "Modell geändert: {name}",
  "model.changed_message": "✅ Modell geändert zu: {name}",
  "model.change_error_callback": "Modell konnte nicht geändert werden",
  "model.menu.empty": "⚠️ Keine verfügbaren Modelle",
  "model.menu.select": "Modell auswählen:",
  "model.menu.current": "Aktuelles Modell: {name}\n\nModell auswählen:",
  "model.menu.favorites_title":
    "⭐ Favoriten (Füge Modelle in OpenCode CLI zu den Favoriten hinzu)",
  "model.menu.favorites_empty": "— Leer.",
  "model.menu.recent_title": "🕘 Zuletzt verwendet",
  "model.menu.recent_empty": "— Leer.",
  "model.menu.available_title": "📦 Alle verfügbaren Laufzeitmodelle",
  "model.menu.available_empty": "— OpenCode hat keine Laufzeitmodelle zurückgegeben.",
  "model.menu.favorites_hint":
    "ℹ️ Füge Modelle in OpenCode CLI zu den Favoriten hinzu, damit sie oben angezeigt werden.",
  "model.menu.error": "🔴 Modellliste konnte nicht geladen werden",
  "model.search.button": "🔍 Suche",
  "model.search.prompt": "🔍 Modellnamen zum Suchen eingeben:",
  "model.search.results_title": 'Suchergebnisse für "{query}":',
  "model.search.no_results": 'Keine Modelle gefunden für "{query}"',
  "model.search.search_again": "↩ Erneut suchen",
  "model.search.error": "Suche fehlgeschlagen",

  "variant.model_not_selected_callback": "Fehler: Modell ist nicht ausgewählt",
  "variant.changed_callback": "Variante geändert: {name}",
  "variant.changed_message": "✅ Variante geändert zu: {name}",
  "variant.change_error_callback": "Variante konnte nicht geändert werden",
  "variant.select_model_first": "⚠️ Zuerst ein Modell auswählen",
  "variant.menu.empty": "⚠️ Keine verfügbaren Varianten",
  "variant.menu.current": "Aktuelle Variante: {name}\n\nVariante auswählen:",
  "variant.menu.error": "🔴 Variantenliste konnte nicht geladen werden",

  "context.button.confirm": "✅ Ja, Kontext komprimieren",
  "context.no_active_session": "⚠️ Keine aktive Sitzung. Erstelle eine Sitzung mit /new",
  "context.confirm_text":
    '📊 Kontext-Komprimierung für Sitzung "{title}"\n\nDadurch wird die Kontextnutzung reduziert, indem alte Nachrichten aus dem Verlauf entfernt werden. Die aktuelle Aufgabe wird nicht unterbrochen.\n\nFortfahren?',
  "context.general_not_available":
    "⚠️ Kontext-Kompaktierung ist nur innerhalb eines Sitzungs-Themas verfügbar, nicht im General-Thema.",
  "context.general_not_available_callback": "Öffne zuerst ein Sitzungs-Thema.",
  "context.callback_session_not_found": "Sitzung nicht gefunden",
  "context.callback_compacting": "Komprimiere Kontext...",
  "context.progress": "⏳ Komprimiere Kontext...",
  "context.error": "❌ Kontext-Komprimierung fehlgeschlagen",
  "context.success": "✅ Kontext erfolgreich komprimiert",
  "context.after_compaction": "✅ Kontextfenster nach der Komprimierung: {context}",

  "permission.inactive_callback": "Berechtigungsanfrage ist inaktiv",
  "permission.processing_error_callback": "Verarbeitungsfehler",
  "permission.no_active_request_callback": "Fehler: keine aktive Anfrage",
  "permission.reply.once": "Einmal erlaubt",
  "permission.reply.always": "Immer erlaubt",
  "permission.reply.reject": "Abgelehnt",
  "permission.send_reply_error": "❌ Antwort auf Berechtigungsanfrage konnte nicht gesendet werden",
  "permission.blocked.expected_reply":
    "⚠️ Bitte beantworte zuerst die Berechtigungsanfrage mit den Buttons oben.",
  "permission.blocked.command_not_allowed":
    "⚠️ Dieser Befehl ist erst verfügbar, wenn du die Berechtigungsanfrage beantwortet hast.",
  "permission.header": "{emoji} Berechtigungsanfrage: {name}\n\n",
  "permission.button.allow": "✅ Einmal erlauben",
  "permission.button.always": "🔓 Immer erlauben",
  "permission.button.reject": "❌ Ablehnen",
  "permission.name.bash": "Bash",
  "permission.name.edit": "Bearbeiten",
  "permission.name.write": "Schreiben",
  "permission.name.read": "Lesen",
  "permission.name.webfetch": "Web-Abruf",
  "permission.name.websearch": "Web-Suche",
  "permission.name.glob": "Dateisuche",
  "permission.name.grep": "Inhaltssuche",
  "permission.name.list": "Verzeichnis auflisten",
  "permission.name.task": "Task",
  "permission.name.lsp": "LSP",
  "permission.name.external_directory": "Externes Verzeichnis",

  "question.inactive_callback": "Umfrage ist inaktiv",
  "question.processing_error_callback": "Verarbeitungsfehler",
  "question.select_one_required_callback": "Wähle mindestens eine Option",
  "question.enter_custom_callback": "Sende deine eigene Antwort als Nachricht",
  "question.cancelled": "❌ Umfrage abgebrochen",
  "question.answer_already_received": "Antwort bereits erhalten, bitte warten...",
  "question.completed_no_answers": "✅ Umfrage abgeschlossen (keine Antworten)",
  "question.no_active_project": "❌ Kein aktives Projekt",
  "question.no_active_request": "❌ Keine aktive Anfrage",
  "question.send_answers_error": "❌ Antworten konnten nicht an den Agenten gesendet werden",
  "question.expired_not_delivered":
    "⚠️ Die Frage ist abgelaufen oder wurde abgebrochen, daher wurde deine Antwort NICHT an den Agenten übermittelt.",
  "question.detached_notice":
    "ℹ️ Die Frage des Agenten wurde unterbrochen, aber du kannst weiterhin antworten — deine Antwort wird als normale Nachricht an den Agenten gesendet.",
  "question.answers_sent_as_message":
    "✅ Die Frage war bereits abgelaufen, daher wurde deine Antwort als normale Nachricht an den Agenten gesendet.",
  "question.late_answers_empty":
    "ℹ️ Die Frage wurde geschlossen und es gab keine Antworten, daher wurde nichts an den Agenten gesendet.",
  "question.multi_hint": "\n(Du kannst mehrere Optionen auswählen)",
  "question.button.submit": "✅ Fertig",
  "question.button.custom": "🔤 Eigene Antwort",
  "question.button.cancel": "❌ Abbrechen",
  "question.button.skip": "⏭ Überspringen",
  "question.use_custom_button_first":
    '⚠️ Um Text zu senden, tippe zuerst bei der aktuellen Frage auf "Eigene Antwort".',
  "question.summary.title": "✅ Umfrage abgeschlossen!\n\n",
  "question.summary.question": "Frage {index}:\n{question}\n\n",
  "question.summary.answer": "Antwort:\n{answer}\n\n",

  "keyboard.agent_mode": "{emoji} {name} Agent",
  "keyboard.context": "📊 {used} / {limit} ({percent}%)",
  "keyboard.context_empty": "📊 Steuerung",
  "keyboard.general_defaults": "Neue Sitzungs-Standards:",
  "keyboard.general_defaults_info":
    "Diese Standardwerte gelten für neu erstellte Sitzungen in dieser Gruppe:\n• Agent\n• Modell\n• Variante",
  "keyboard.variant": "💭 {name}",
  "keyboard.variant_default": "💡 Standard",
  "keyboard.updated": "⌨️ Tastatur aktualisiert",
  "keyboard.dm.status": "/status",
  "keyboard.dm.help": "/help",
  "keyboard.dm.opencode_start": "/opencode_start",
  "keyboard.dm.opencode_stop": "/opencode_stop",

  "pinned.default_session_title": "neue Sitzung",
  "pinned.unknown": "Unbekannt",
  "pinned.line.project": "Projekt: {project}",
  "pinned.line.model": "Modell: {model}",
  "pinned.line.context": "Kontext: {used} / {limit} ({percent}%)",
  "pinned.line.cost": "Kosten: {cost}",
  "subagent.completed": "Abgeschlossen",
  "subagent.failed": "Fehlgeschlagen",
  "subagent.working": "Arbeitet",
  "subagent.line.task": "Aufgabe: {task}",
  "subagent.line.agent": "Agent: {agent}",
  "pinned.files.title": "Dateien ({count}):",
  "pinned.files.item": "  {path}{diff}",
  "pinned.files.more": "  ... und {count} mehr",

  "tool.todo.overflow": "*({count} weitere Aufgaben)*",
  "tool.file_header.write":
    "Datei/Pfad schreiben: {path}\n============================================================\n\n",
  "tool.file_header.edit":
    "Datei/Pfad bearbeiten: {path}\n============================================================\n\n",

  "runtime.wizard.ask_token": "Telegram-Bot-Token eingeben (von @BotFather).\n> ",
  "runtime.wizard.ask_language":
    "Oberflächensprache auswählen.\nGib die Sprach-Nummer aus der Liste oder den Locale-Code ein.\nDrücke Enter, um die Standardsprache beizubehalten: {defaultLocale}\n{options}\n> ",
  "runtime.wizard.language_invalid":
    "Gib eine Sprach-Nummer aus der Liste oder einen unterstützten Locale-Code ein.\n",
  "runtime.wizard.language_selected": "Ausgewählte Sprache: {language}\n",
  "runtime.wizard.token_required": "Token ist erforderlich. Bitte versuche es erneut.\n",
  "runtime.wizard.token_invalid":
    "Token sieht ungültig aus (erwartetes Format <id>:<secret>). Bitte versuche es erneut.\n",
  "runtime.wizard.ask_user_id":
    "Gib deine Telegram User ID ein (du bekommst sie bei @userinfobot).\n> ",
  "runtime.wizard.user_id_invalid": "Gib eine positive ganze Zahl ein (> 0).\n",
  "runtime.wizard.ask_api_url":
    "OpenCode API URL eingeben (optional).\nEnter drücken für Standard: {defaultUrl}\n> ",
  "runtime.wizard.ask_server_username":
    "Benutzernamen des OpenCode-Servers eingeben (optional).\nEnter drücken für Standard: {defaultUsername}\n> ",
  "runtime.wizard.ask_server_password":
    "Passwort des OpenCode-Servers eingeben (optional, Eingabe verborgen).\nEnter drücken zum Überspringen.\n> ",
  "runtime.wizard.api_url_invalid":
    "Gib eine gültige URL (http/https) ein oder drücke Enter für Standard.\n",
  "runtime.wizard.start": "OpenCode Telegram Group Topics Bot Einrichtung.\n",
  "runtime.wizard.saved": "Konfiguration gespeichert:\n- {envPath}\n- {settingsPath}\n",
  "runtime.wizard.not_configured_starting":
    "Anwendung ist noch nicht konfiguriert. Starte Assistent...\n",
  "runtime.wizard.tty_required":
    "Der interaktive Assistent erfordert ein TTY-Terminal. Führe `opencode-telegram-group-topics-bot config` in einer interaktiven Shell aus.",

  "rename.no_session": "⚠️ Keine aktive Sitzung. Erstelle oder wähle zuerst eine Sitzung.",
  "rename.prompt": "📝 Neuen Titel für die Sitzung eingeben:\n\nAktuell: {title}",
  "rename.empty_title": "⚠️ Titel darf nicht leer sein.",
  "rename.success": "✅ Sitzung umbenannt in: {title}",
  "rename.error": "🔴 Sitzung konnte nicht umbenannt werden.",
  "rename.cancelled": "❌ Umbenennen abgebrochen.",
  "rename.inactive_callback": "Umbenennen-Anfrage ist inaktiv",
  "rename.inactive": "⚠️ Umbenennen-Anfrage ist nicht aktiv. Starte /rename erneut.",
  "rename.blocked.expected_name":
    "⚠️ Sende den neuen Sitzungsnamen als Text oder tippe in der Umbenennen-Nachricht auf Abbrechen.",
  "rename.blocked.command_not_allowed":
    "⚠️ Dieser Befehl ist nicht verfügbar, solange beim Umbenennen auf einen neuen Namen gewartet wird.",
  "rename.button.cancel": "❌ Abbrechen",

  "commands.select": "Wähle einen OpenCode-Befehl:",
  "commands.empty": "📭 Für dieses Projekt sind keine OpenCode-Befehle verfügbar.",
  "commands.fetch_error": "🔴 OpenCode-Befehle konnten nicht geladen werden.",
  "commands.no_description": "Keine Beschreibung",
  "commands.select_page": "Wähle einen OpenCode-Befehl ({current}/{total}):",
  "commands.button.execute": "✅ Ausführen",
  "commands.button.prev_page": "⬅️ Zurück",
  "commands.button.next_page": "Weiter ➡️",
  "commands.button.cancel": "❌ Abbrechen",
  "commands.confirm":
    "{command} ausführen? Sende eine Textantwort für Argumente oder tippe auf Ausführen, um den Befehl direkt zu starten.",
  "commands.inactive_callback": "Dieses Befehlsmenü ist inaktiv",
  "commands.cancelled_callback": "Abgebrochen",
  "commands.execute_callback": "Befehl wird ausgeführt...",
  "commands.executing": "⚡ OpenCode-Befehl wird gestartet\n{command}",
  "commands.arguments_empty":
    "⚠️ Argumente dürfen nicht leer sein. Sende Text oder tippe auf Ausführen.",
  "commands.execute_error": "🔴 OpenCode-Befehl konnte nicht ausgeführt werden.",

  "cmd.description.rename": "Aktuelle Sitzung umbenennen",
  "cmd.description.goal": "Sitzungsziel setzen, anzeigen, pausieren, fortsetzen oder löschen",
  "goal.no_session": "⚠️ Keine aktive Sitzung. Erstelle oder wähle zuerst eine Sitzung.",
  "goal.disabled":
    "⚠️ Ziele sind für Server {server} deaktiviert. Setze goal.provider in servers.json, um sie zu aktivieren.",
  "goal.omo_unavailable":
    "⚠️ Ziel-Provider omo nicht verfügbar: Der OpenCode-Server hat noch keinen /goal-Befehl.",
  "goal.omo_forwarded": "🎯 Wird an OpenCode weitergeleitet\n{command}",
  "goal.objective_too_long": "⚠️ Zieltext ist zu lang (maximal {max} Zeichen).",
  "goal.error": "🔴 Zielbefehl fehlgeschlagen. Details stehen in den Bot-Logs.",
  "goal.set":
    "🎯 Ziel gesetzt und die Aufgabe an den Agenten gesendet. Sie wird automatisch fortgeführt, bis das Ziel erreicht ist.",
  "goal.queued":
    "🎯 Ziel angenommen. Der Agent ist gerade beschäftigt, daher wird das Ziel nach seiner aktuellen Antwort in die Warteschlange gestellt und an ihn gesendet.",
  "goal.no_goal": "ℹ️ Für diese Sitzung ist kein Ziel gesetzt.",
  "goal.cleared": "🗑 Ziel gelöscht.",
  "goal.paused": "⏸ Ziel pausiert.",
  "goal.resumed":
    "▶️ Ziel fortgesetzt und eine Fortsetzung an den Agenten gesendet. Sie wird automatisch fortgeführt, bis das Ziel erreicht ist.",
  "goal.pinned_message": "🎯 Ziel:\n{objective}",
  "goal.state.active": "aktiv",
  "goal.state.paused": "pausiert",
  "goal.state.blocked": "blockiert",
  "goal.state.budget_limited": "Budget ausgeschöpft",
  "goal.state.complete": "abgeschlossen",
  "goal.status_title": "🎯 Ziel: {status}",
  "goal.status_reason": "Grund: {reason}",
  "goal.status_usage": "Durchläufe: {turns}, Tokens: {tokens}",
  "goal.status_budget": "Token-Budget: {budget}",
  "goal.status_objective": "Aufgabe:\n{objective}",

  "cli.usage":
    "Verwendung:\n  opencode-telegram-group-topics-bot [start] [--mode sources|installed]\n  opencode-telegram-group-topics-bot status\n  opencode-telegram-group-topics-bot stop\n  opencode-telegram-group-topics-bot config [--mode sources|installed]\n\nHinweise:\n  - Ohne Befehl wird standardmäßig `start` verwendet\n  - `config` nutzt standardmäßig den Modus `installed`, außer `--mode sources` wird gesetzt",
  "cli.placeholder.status":
    "Befehl `status` ist derzeit ein Platzhalter. Echte Statusprüfungen werden in der Service-Schicht hinzugefügt (Phase 5).",
  "cli.placeholder.stop":
    "Befehl `stop` ist derzeit ein Platzhalter. Ein echter Stop des Hintergrundprozesses wird in der Service-Schicht hinzugefügt (Phase 5).",
  "cli.placeholder.unavailable": "Befehl ist nicht verfügbar.",
  "cli.error.prefix": "CLI-Fehler: {message}",
  "cli.args.unknown_command": "Unbekannter Befehl: {value}",
  "cli.args.mode_requires_value": "Option --mode erfordert einen Wert: sources|installed",
  "cli.args.invalid_mode": "Ungültiger Wert für --mode: {value}. Erwartet sources|installed",
  "cli.args.unknown_option": "Unbekannte Option: {value}",
  "cli.args.mode_only_start": "Option --mode wird nur für die Befehle start und config unterstützt",

  "legacy.models.fetch_error":
    "🔴 Modellliste konnte nicht geladen werden. Prüfe den Serverstatus mit /status.",
  "legacy.models.empty": "📋 Keine verfügbaren Modelle. Konfiguriere Provider in OpenCode.",
  "legacy.models.header": "📋 Verfügbare Modelle:\n\n",
  "legacy.models.no_provider_models": "  ⚠️ Keine verfügbaren Modelle\n",
  "legacy.models.env_hint": "💡 Um ein Modell in .env zu nutzen:\n",
  "legacy.models.error": "🔴 Beim Laden der Modellliste ist ein Fehler aufgetreten.",

  "stt.recognizing": "🎤 Erkenne Audio...",
  "stt.recognized": "🎤 Erkannt:\n{text}",
  "stt.not_configured":
    "🎤 Spracherkennung ist nicht konfiguriert.\n\nSetze STT_API_URL und STT_API_KEY in .env, um sie zu aktivieren.",
  "stt.error": "🔴 Audio konnte nicht erkannt werden: {error}",
  "transcribe.topic_name": "📝 Transkriptionen",
  "transcribe.topic_created":
    "📝 <b>Transkriptionen</b>\n\nSende hier eine Audio-, Sprachnachricht-, Video- oder Dokumentdatei, und ich transkribiere sie. Über den Buttons unter einem Transkript kannst du es bereinigen oder zusammenfassen lassen.",
  "transcribe.topic_exists": "📝 Das Transkriptions-Thema existiert bereits: {link}",
  "transcribe.topic_exists_no_link": "📝 Das Transkriptions-Thema existiert bereits.",
  "transcribe.wrong_place":
    "📝 Führe /whisper im allgemeinen Thema einer konfigurierten Gruppe aus.",
  "transcribe.only_files":
    "📝 Sende hier eine Audio-, Video- oder Dokumentdatei. Textnachrichten werden in diesem Thema nicht verarbeitet.",
  "transcribe.too_large": "📝 Die Datei ist zu groß ({size} MB). Das Limit beträgt 20 MB.",
  "transcribe.processing": "📝 Wird transkribiert...",
  "transcribe.error": "🔴 Die Datei konnte nicht transkribiert werden: {error}",
  "transcribe.empty_result": "📝 In der Datei wurde keine Sprache erkannt.",
  "transcribe.expired": "Dieses Transkript ist abgelaufen. Sende die Datei erneut.",
  "transcribe.button.fix": "✏️ Bereinigen",
  "transcribe.button.summary": "📋 Zusammenfassung",
  "transcribe.working": "⏳ Wird bearbeitet...",
  "transcribe.llm_error": "🔴 Das Transkript konnte nicht verarbeitet werden: {error}",
  "transcribe.llm_empty": "🔴 Das Modell hat ein leeres Ergebnis geliefert.",
  "cmd.description.whisper": "Transkriptions-Thema erstellen",
  "cmd.description.whisper_book": "Buch in Hörbuch umwandeln",
  "cmd.description.allwhisper_book": "Alle Hörbuch-Themen und ihren Fortschritt auflisten",
  "cmd.description.whisper_model": "Spracherkennungs-Modell und Leerlaufzeit wählen",
  "stt.model.wrong_place": "🎤 Führe /whisper_model im allgemeinen Thema einer konfigurierten Gruppe aus.",
  "stt.model.menu": "🎤 <b>Modell für Spracherkennung</b>\n\nAngewendet: {applied}\nAusstehend: {staged}",
  "stt.model.apply_unavailable": "Änderungen anwenden ist noch nicht verfügbar. Deine Auswahl bleibt vorgemerkt.",
  "stt.google.noKey": "🔴 Die Google-Spracherkennung hat gerade keinen verfügbaren API-Schlüssel. Versuche es später erneut oder stelle den Anbieter auf Lokal um.",
  "stt.google.rateLimited": "🔴 Die Google-Spracherkennung ist gerade durch das Kontingent begrenzt. Versuche es in ein paar Minuten erneut.",
  "stt.google.tooLong": "🔴 Diese Sprachnachricht ist für die Google-Spracherkennung zu lang (maximal 10 Minuten).",
  "stt.google.badInput": "🔴 Die Google-Spracherkennung konnte dieses Audio nicht verarbeiten.",
  "stt.google.timeout": "🔴 Die Google-Spracherkennung hat das Zeitlimit überschritten. Versuche es erneut.",
  "stt.google.failed": "🔴 Die Google-Spracherkennung ist fehlgeschlagen. Versuche es später erneut.",
  "stt.google.button.mode": "Modus: {current} → {next}",
  "stt.google.status_no_key": "Google: kein Schlüssel für dieses Modell verfügbar",
  "stt.google.status_ready": "Google: bereit",
  "stt.google.status_cooled": "Google: pausiert bis {until}",
  "stt.google.privacyNote": "Datenschutz Google: Sprachnachrichten werden zur Transkription an die Gemini-API von Google gesendet (ca. ${price} pro Minute, bis zu {maxMinutes} Minuten pro Nachricht). Der lokale Modus hält das Audio auf diesem Server.",
  "stt.model.pending_note": "Vorladen und Leerlauf-Minuten sind noch nicht aktiv: Der Dienst liest sie nicht.",
  "stt.model.idle_pending_note":
    "Leerlauf-Minuten sind noch nicht aktiv: Der Dienst liest sie nicht.",
  "stt.model.state.installed": "Modellstatus: auf dem Spracherkennungsdienst installiert.",
  "stt.model.state.not_installed":
    "Modellstatus: auf dem Spracherkennungsdienst nicht installiert.",
  "stt.model.state.downloading":
    "Modellstatus: wird auf dem Spracherkennungsdienst heruntergeladen…",
  "stt.model.state.download_failed": "Modellstatus: der letzte Download ist fehlgeschlagen.",
  "stt.model.state.unknown": "Modellstatus: der Spracherkennungsdienst meldet ihn nicht.",
  "stt.model.state.unavailable":
    "Modellstatus: Status des Spracherkennungsdienstes nicht verfügbar.",
  "stt.model.explain_no_download":
    "Download nicht verfügbar: Der Spracherkennungsdienst kann Modelle noch nicht herunterladen.",
  "stt.model.explain_unknown":
    "Download und Anwenden sind nicht verfügbar, bis der Dienst den Modellstatus meldet.",
  "stt.model.explain_unavailable":
    "Download und Anwenden sind nicht verfügbar: Der Spracherkennungsdienst ist nicht erreichbar oder nicht konfiguriert.",
  "stt.model.button.download": "Modell herunterladen",
  "stt.model.button.retry_download": "Download wiederholen",
  "stt.model.button.prewarm_active": "Vorladen: {state}",
  "stt.model.download_done":
    "🎤 Modell <b>{model}</b> ist installiert. Das Menü wird aktualisiert.",
  "stt.model.download_timeout":
    "🎤 Der Download von <b>{model}</b> läuft nach 30 Minuten noch. Prüfe es später mit /whisper_model.",
  "stt.model.download_gone":
    "🎤 Der Spracherkennungsdienst führt <b>{model}</b> nicht mehr. Prüfe den Dienst.",
  "stt.model.download_running": "Ein Download dieses Modells läuft bereits.",
  "stt.model.not_installed_for_transcribe":
    "🔴 Das Spracherkennungsmodell {model} ist auf dem Dienst nicht installiert. Installiert: {installed}. Öffne /whisper_model, um es herunterzuladen.",
  "stt.model.installed_unknown": "unbekannt (der Dienst hat sie nicht gemeldet)",
  "stt.model.idle_invalid": "🔴 Sende eine ganze Zahl von Minuten zwischen 0 und 1000.",
  "stt.model.busy": "In diesem Chat läuft bereits eine andere Interaktion. Schließe sie ab oder warte, bis sie abläuft, und führe dann /whisper_model erneut aus.",
  "stt.model.values": "{model}, Vorladen {prewarm}, Leerlauf {idle} Min.",
  "stt.model.state_on": "an",
  "stt.model.state_off": "aus",
  "stt.model.button.prewarm": "Vorladen: {state} (noch inaktiv)",
  "stt.model.button.idle": "Leerlauf-Minuten: {minutes} (noch inaktiv)",
  "stt.model.button.apply": "Anwenden",
  "stt.model.button.apply_confirm": "Anwenden bestätigen",
  "stt.model.button.download_confirm": "Download bestätigen",
  "stt.model.download_offer": "🎤 Modell <b>{model}</b> ist auf dem Spracherkennungsdienst nicht heruntergeladen. Herunterladen?\n\nBis zur Bestätigung ändert sich nichts.",
  "stt.model.download_started": "🎤 Download von <b>{model}</b> gestartet. Die Einstellungen bleiben unverändert.",
  "stt.model.download_failed": "Download konnte nicht gestartet werden. Einstellungen bleiben unverändert.",
  "stt.model.not_ready": "Anwenden nicht möglich: Das Modell ist auf dem Dienst nicht als installiert bestätigt.",
  "stt.model.button.cancel": "Abbrechen",
  "stt.model.idle_prompt": "Sende die Leerlaufzeit in Minuten (0–1000) als Nachricht.",
  "stt.model.confirm": "🎤 <b>Änderung der Spracherkennung anwenden?</b>\n\nAngewendet: {applied}\nNeu: {staged}",
  "stt.model.apply_done": "🎤 Angewendet: {staged}",
  "stt.model.apply_failed": "Die Änderung konnte nicht angewendet werden. Angewendete Einstellungen bleiben unverändert.",
  "stt.model.cancelled": "🎤 Änderung der Spracherkennung abgebrochen.",
  "stt.model.expired": "Dieses Menü ist abgelaufen. Führe /whisper_model erneut aus.",
  "stt.model.not_owner": "Nur der Benutzer, der dieses Menü geöffnet hat, kann es ändern.",
  "book.wrong_place":
    "🔊 Führen Sie /whisper_book im Thema «General» einer konfigurierten Forum-Gruppe aus.",
  "book.topic_placeholder": "📚 Neues Buch",
  "book.default_session_title": "Hörbuch",
  "book.topic_created":
    "📚 Hörbuch-Thema erstellt: {link}\nSenden Sie Ihre Buchdatei (EPUB, FB2, TXT, Markdown, PDF bis 20 MB) dorthin.",
  "book.topic_created_no_link":
    "📚 Hörbuch-Thema erstellt. Öffnen Sie es und senden Sie Ihre Buchdatei (EPUB, FB2, TXT, Markdown, PDF bis 20 MB).",
  "book.send_file_prompt":
    "📖 Senden Sie Ihre Buchdatei hierher.\nUnterstützte Formate: EPUB, FB2, TXT, Markdown, PDF (bis 20 MB).",
  "book.expecting_document":
    "📖 Bitte senden Sie eine Buchdatei als Dokument (EPUB, FB2, TXT, Markdown, PDF).",
  "book.file_too_large": "⚠️ Datei ist zu groß ({size} MB). Das Telegram-Bot-Limit beträgt 20 MB.",
  "book.unsupported_format": "⚠️ Nicht unterstütztes Format. Unterstützt: EPUB, FB2, TXT, Markdown, PDF.",
  "book.parsing": "📖 Buch wird verarbeitet...",
  "book.error_unsupported_format": "⚠️ Nicht unterstütztes Buchformat.",
  "book.error_empty_book": "⚠️ Buch enthält keinen lesbaren Text.",
  "book.error_parse_failed": "⚠️ Verarbeiten der Buchdatei fehlgeschlagen.",
  "book.error_generic": "🔴 Buchverarbeitungsfehler: {error}",
  "book.all.title": "📚 <b>Hörbuch-Themen:</b>",
  "book.all.line": "• {title} — {status}, Kapitel {delivered}/{total} (Thema {threadId})",
  "book.all.empty": "📚 Noch keine Hörbuch-Themen.",
  "book.all.status.awaiting_file": "wartet auf Datei",
  "book.all.status.configuring": "Einrichtung",
  "book.all.status.running": "läuft",
  "book.all.status.paused": "pausiert",
  "book.all.status.done": "fertig",
  "book.all.status.unknown": "unbekannt",
  "book.toc_header": "📑 <b>Inhaltsverzeichnis:</b>",
  "book.no_toc_split":
    "📑 Kein Inhaltsverzeichnis gefunden. Das Buch wurde in {count} logische Teile (~20–30k Zeichen) aufgeteilt.",
  "book.menu.title":
    "🔊 <b>Hörbuch-Einstellungen:</b> {title}\nKapitel / Teile: {count}\n\nWählen Sie Modell und Stimme für die Synthese:",
  "book.menu.samples_checking":
    "🎧 Sprachbeispiele werden in Ihren privaten Chat gesendet: {delivered}/{total} zugestellt...",
  "book.menu.samples_sent": "🎧 Sprachbeispiele an Ihren privaten Chat gesendet.",
  "book.menu.samples_partial":
    "🎧 Sprachbeispiele: {delivered}/{total} zugestellt, das Senden läuft weiter. Mit „Proben senden“ die fehlenden erneut anfordern.",
  "book.menu.samples_dm_blocked":
    "⚠️ Sprachbeispiele konnten nicht gesendet werden. Bitte starten Sie den Bot zuerst im privaten Chat.",
  "book.button.send_samples": "🎧 Proben an DM",
  "book.button.retry_samples": "🔁 Proben erneut senden",
  "book.button.start": "▶️ Starten",
  "book.button.stop": "⏹ Anhalten",
  "book.button.next": "▶️ Nächstes Kapitel",
  "book.button.auto": "⏭ Automatisch fortsetzen",
  "book.button.retry": "🔁 Wiederholen",
  "book.button.skip": "⏭ Kapitel überspringen",
  "book.status.progress": "🔊 Fragment {current}/{total} — {title}: Unterabschnitt {done}/{subChunks}…",
  "book.status.source_part": "Teil {part}/{total}",
  "book.status.chapter_ready":
    "✅ Kapitel {current}/{total} «{title}» ist bereit.\nMit nächstem Kapitel «{nextTitle}» fortfahren?",
  "book.status.completed": "🎉 Alle Kapitel von «{title}» wurden synthetisiert!",
  "book.button.resend_chapters": "Kapitel-Audios erneut senden",
  "book.merge.failed": "⚠️ Kapitel-Audiodaten sind unvollständig oder ungültig; die Audios wurden nicht erneut gesendet.",
  "book.merge.unavailable": "⚠️ Das erneute Senden ist für dieses Buch oder Thema nicht verfügbar.",
  "book.merge.too_large": "⚠️ Zu viele Kapitel für ein sicheres erneutes Senden.",
  "book.merge.ambiguous": "⚠️ Telegram hat möglicherweise eine Audiogruppe angenommen, aber die Antwort ging verloren. Es wird nicht automatisch erneut gesendet; prüfe das Thema vor einem weiteren Versuch.",
  "book.merge.busy": "⚠️ Kapitel-Audios werden bereits erneut gesendet. Bitte später noch einmal versuchen.",
  "book.merge.sent": "✅ Kapitel-Audios wurden erneut separat gesendet und werden nicht automatisch erneut versendet.",
  "book.merge.confirm_recovery": "Für einige Audiogruppen ist der Zustellstatus unbekannt. Prüfe dieses Thema. Bestätige unten, um ALLE unsicheren Gruppen erneut zu senden (Duplikate sind möglich); sicher nicht gesendete Gruppen werden anschließend einmal gesendet. Die Bestätigung erlaubt den erneuten Versand jeder unsicheren Gruppe.",
  "book.merge.confirm_button": "Alle unsicheren Gruppen erneut senden",
  "book.status.album_failed": "⚠️ Die Kapitel-Audios sind bereit, aber das vollständige Hörbuchalbum konnte nicht geprüft oder zugestellt werden. Die Dateien bleiben gespeichert; mit „Erneut versuchen“ ohne erneute Synthese fortfahren.",
  "book.status.album_checkpoint_ambiguous": "⚠️ Telegram hat eine Hörbuchgruppe möglicherweise angenommen, aber der Fortschritt konnte nicht gespeichert werden. Es wurde nichts Weiteres gesendet und die Audiodateien bleiben erhalten. Ein erneuter Versuch ist gesperrt, bis ein Operator den Sendestatus dieser Gruppe bestätigt, damit sie nicht doppelt gesendet wird.",
  "book.status.album_not_sent": "⚠️ Für diese Hörbuchgruppe wurde nichts gesendet, weil der Fortschritt vorher nicht gespeichert werden konnte. Die Audiodateien bleiben erhalten. Erneut versuchen ist sicher.",
  "book.status.album_group_rejected": "⚠️ Telegram hat diese Hörbuchgruppe abgelehnt, daher wurde keine Datei angenommen. Die Audiodateien bleiben erhalten. Ein erneuter Versuch sendet nur diese Gruppe.",
  "book.status.completion_checkpoint_ambiguous": "⚠️ Das Hörbuchalbum wurde gesendet, aber der Abschlussstatus konnte nicht gespeichert werden. Es wurde kein weiteres Audio gesendet; ein erneuter Versuch setzt den Abschluss fort, ohne das Album erneut zu senden.",
  "book.status.completed_checkpoint_ambiguous": "⚠️ Die Abschlussmeldung kann erneut erscheinen, da ihr Speicherstatus nicht bestätigt werden konnte. Die Audiodateien bleiben erhalten; ein erneuter Versuch sendet das Album nicht erneut, kann aber die Meldung wiederholen.",
  "book.status.album_checkpoint_unpersisted": "🚨 Telegram könnte eine Hörbuchgruppe angenommen haben, aber der Fortschrittsspeicher ist nicht verfügbar. Ein sicherer erneuter Versuch ist noch nicht möglich. Buch nicht neu starten oder erneut versuchen, bis der Speicher repariert ist; der Versandstatus ist unklar.",
  "book.status.completion_checkpoint_unpersisted": "🚨 Album und/oder Abschlussmeldung könnten bereits gesendet worden sein, aber der Abschlussstatus konnte nicht gespeichert werden. Noch kein sicherer erneuter Versuch möglich. Speicher reparieren, bevor das Buch neu gestartet wird; Audiodateien bleiben erhalten.",
  "book.status.skip_unavailable": "Während der Veröffentlichung des vollständigen Hörbuchalbums können keine Kapitel übersprungen werden.",
  "book.album_caption": "📚 {title} — Hörbuchalbum {part}",
  "book.status.stopped": "⏹ Hörbuch-Synthese angehalten.",
  "book.status.failed": "🔴 Fehler bei Synthese von Kapitel {current} «{title}»: {error}",
  "book.status.restarted":
    "🔄 Bot neu gestartet. Drücken Sie ▶️, um «{title}» ab Kapitel {current} fortzusetzen.",
  "book.not_your_book": "⚠️ Nur der Benutzer, der dieses Hörbuch gestartet hat, kann es steuern.",
  "book.project_not_selected": "⚠️ Kein OpenCode-Projekt ausgewählt. Wählen Sie zuerst ein Projekt.",
  "book.part_caption": "🔊 {chapter} - Teil {part}/{total} ({duration})",
  "book.part_file_label": "Teil",
  "book.full_caption": "🔊 {chapter} - ganzes Kapitel ({duration})",
  "book.translation.audio_caption": "🇷🇺 Russische Übersetzung — {chapter}",
  "book.translation.album_caption": "🇷🇺 Russische Übersetzung — {title} (Teil {part})",
  "book.button.translation_on": "🇷🇺 Übersetzung: an",
  "book.button.translation_off": "🇷🇺 Übersetzung: aus",
  "book.translation.model_stale": "⚠️ Diese Übersetzermodell-Auswahl ist nicht mehr verfügbar.",
  "book.translation.model_selected": "Übersetzermodell ausgewählt.",
  "book.translation.model_locked": "Das Übersetzermodell kann nach Beginn der Übersetzung nicht geändert werden.",
  "book.translation.action_unavailable": "⚠️ Diese Übersetzungsaktion ist nicht mehr verfügbar.",
  "book.translation.translate_chapter": "🇷🇺 Kapitel {chapter} übersetzen",
  "book.translation.translate_remaining": "🇷🇺 Verbleibende Kapitel übersetzen",
  "book.translation.remaining_prompt": "Das Original-Hörbuch ist fertig. Abgeschlossene Kapitel ins Russische übersetzen?",
  "book.translation.sent": "🇷🇺 Russische Audiodatei für {chapter} gesendet.",
  "book.translation.failed": "⚠️ Übersetzung oder Audio für {chapter} fehlgeschlagen; das Original bleibt unverändert.",
  "book.translation.retry_prompt": "Telegram könnte das russische Audio für {chapter} erhalten haben. Nur erneut senden, wenn ein Duplikat akzeptabel ist.",
  "book.translation.album_retry_prompt": "Telegram könnte ein übersetztes Hörbuchalbum erhalten haben. Nur erneut senden, wenn mögliche Duplikate akzeptabel sind.",
  "book.translation.retry_button": "Erneuten Audio-Versand bestätigen",
  "book.translation.retry_confirmed": "Erneuter Versand bestätigt.",
  "book.translation.busy": "⚠️ Eine andere Hörbuchaktion läuft bereits.",
  "book.translation.start_toggle": "🇷🇺 Neue Kapitel auch auf Russisch vertonen",
  "book.button.order_narrate_first": "🔁 Reihenfolge: vertonen → übersetzen",
  "book.button.order_translate_first": "🔁 Reihenfolge: übersetzen → vertonen",
  "book.order.changed": "Reihenfolge geändert. Sie gilt ab dem nächsten Kapitel.",
  "book.error.detail": "Fehler: {code}\nDetails: {detail}",
  "book.error.retry_after": "erneut in {seconds} s",
  "book.error.sentence_download": "Die Datei konnte nicht von Telegram heruntergeladen werden.",
  "book.error.sentence_send":
    "Das Audio konnte nicht an Telegram gesendet werden. Bereits zugestellte Teile werden nicht erneut gesendet.",
  "book.error.sentence_synth": "Sprachsynthese fehlgeschlagen.",
  "book.error.sentence_topic": "Das Thema konnte nicht umbenannt werden.",
  "book.error.sentence_generic": "Bei der Verarbeitung des Buches ist ein Fehler aufgetreten.",
  "book.status.full_too_large":
    "⚠️ Die vollständige Audiodatei von «{title}» überschreitet das Telegram-Limit von 50 MB. Die oben gesendeten Teile sind das vollständige Kapitel.",
  "book.busy_hint": "🔊 Hörbuch wird verarbeitet. Verwende die Steuerungstasten unten.",
  "book.button.parts_on": "📦 Teile: an",
  "book.button.parts_off": "📦 Teile: aus",
  "book.button.keys": "🔑 Schlüssel wechseln ({available} von {total} verfügbar)",
  "book.button.back": "⬅️ Zurück",
  "book.error.sentence_key": "Der für dieses Buch gewählte Gemini-Schlüssel ist nicht verfügbar.",
  "book.key.primary_label": "Hauptschlüssel",
  "book.key.pool_label": "Schlüssel {number}",
  "book.key.menu_header": "🔑 <b>Gemini-Schlüssel:</b> Schlüssel für dieses Buch wählen",
  "book.key.cooling_exact": "⏳ {label}: verfügbar ab {until}",
  "book.key.cooling_estimated": "⏳ {label}: verfügbar ab {until} (ESTIMATED)",
  "book.key.unavailable": "⚠️ Der gewählte Gemini-Schlüssel ist nicht mehr im Schlüsselpool. Bitte wähle einen anderen.",
  "book.key.cooling_error_exact": "⏳ Der gewählte Gemini-Schlüssel ist gesperrt bis {until}. Wähle einen anderen Schlüssel, um fortzufahren.",
  "book.key.cooling_error_estimated": "⏳ Der gewählte Gemini-Schlüssel ist ungefähr bis {until} gesperrt (ESTIMATED). Wähle einen anderen Schlüssel, um fortzufahren.",
  "book.key.rotated": "Zu einem anderen verfügbaren Schlüssel gewechselt.",
  "book.key.selected": "Schlüssel für dieses Buch gewählt.",
  "book.key.no_alternative": "Derzeit ist kein anderer Schlüssel verfügbar.",
  "book.key.stale": "⚠️ Dieser Schlüssel ist nicht mehr verfügbar. Das Menü wurde aktualisiert.",
  "book.key.not_durable": "⚠️ Die Sperre konnte nicht auf der Festplatte gespeichert werden; sie gilt nur bis zum Neustart.",
  "book.stale": "⚠️ Buchsitzung nicht gefunden oder abgelaufen.",
  "stt.empty_result": "🎤 Keine Sprache in der Audionachricht erkannt.",

  "start.welcome_dm":
    "👋 Der DM-Modus ist auf Bot-/Serverstatus und Steuerbefehle beschränkt.\n\nNutze einen Gruppen-Topic-Thread für Projekt-/Sitzungsarbeit.",
  "status.global_overview": "📈 Globaler Überblick",
  "status.global_projects": "Projekte: {count}",
  "status.global_sessions": "Sitzungen: {count}",
  "dm.restricted.command":
    "⚠️ Sitzungs-Steuerbefehle sind im DM deaktiviert. Nutze einen Gruppen-Topic-Thread für Projekt-/Sitzungsarbeit.",
  "dm.restricted.prompt":
    "⚠️ Prompts sind im DM deaktiviert. Nutze einen Gruppen-Topic-Thread, um OpenCode-Aufgaben auszuführen.",
  "help.dm.title": "DM-Steuerbefehle",
  "help.dm.command_start": "DM-Modus-Hinweise anzeigen",
  "help.dm.hint": "Nutze Gruppen-Topic-Threads für Projekt-/Sitzungsarbeit.",
  "status.dm.title": "DM-Statusübersicht",
  "status.dm.hint": "Nutze Gruppen-Topic-Threads, um OpenCode-Sitzungen auszuführen.",
  "group.general.prompts_disabled":
    "⚠️ Prompts sind im General-Thema deaktiviert. Verwende /new, um ein eigenes Sitzungs-Thema zu erstellen.",
  "topic.moved_away": "⚠️ Die Sitzung dieses Themas wurde in ein anderes Thema verschoben (Thread {threadId}). Nutze dieses Thema oder gehe zum General-Thema und führe /new aus.",
  "topic.unbound":
    "⚠️ Dieses Thema ist keiner Sitzung zugeordnet. Gehe zum General-Thema und führe /new aus.",
  "cmd.description.skills": "Skills catalog",
  "topic.worktree_missing":
    "⚠️ This topic is linked to a worktree that is no longer available. Switch to Session Control, choose an available worktree, and create a new topic.",
  "projects.worktree_missing":
    "⚠️ The selected project directory is no longer available. Choose an available project or worktree from /projects.",
  "worktree.branch_detached": "detached HEAD",
  "worktree.select_with_current": "Worktree auswählen:",
  "worktree.project_not_selected":
    "🏗 Es ist kein Projekt ausgewählt.\n\nWähle zuerst ein Projekt mit /projects.",
  "worktree.not_git_repo":
    "🌿 Git-Worktrees sind für das aktuelle Projekt nicht verfügbar. Wähle zuerst ein Git-Repository.",
  "worktree.not_git_repo_callback": "Aktuelles Projekt ist kein Git-Repository",
  "worktree.empty": "📭 Für das aktuelle Repository wurden keine Git-Worktrees gefunden.",
  "worktree.fetch_error": "🔴 Git-Worktrees konnten nicht geladen werden.",
  "worktree.page_empty_callback": "Keine Worktrees auf dieser Seite",
  "worktree.selection_missing_callback": "Der ausgewählte Worktree ist nicht mehr verfügbar",
  "worktree.already_selected_callback": "Dieser Worktree ist bereits ausgewählt",
  "worktree.selected":
    "✅ Worktree ausgewählt: {worktree}\n\n📋 Die Sitzung wurde zurückgesetzt. Nutze /sessions oder /new, um fortzufahren.",
  "worktree.select_error": "🔴 Worktree konnte nicht ausgewählt werden.",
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

  "commands.download.downloading": "Datei wird heruntergeladen...",
  "commands.download.not_found": "Datei nicht gefunden",
  "commands.download.not_file": "Pfad ist keine Datei",
  "commands.download.file_too_large": "Datei ist zu groß",
  "commands.download.size": "Größe",
  "commands.download.modified": "Geändert",
  "commands.download.error": "Datei konnte nicht heruntergeladen werden.",

  "mcps.select": "MCP servers:",
  "mcps.empty": "📭 No MCP servers configured.",
  "mcps.fetch_error": "🔴 Failed to load MCP servers.",
  "mcps.toggle_error": "🔴 Failed to toggle MCP server.",
  "mcps.enabling": "Enabling...",
  "mcps.disabling": "Disabling...",
  "mcps.status.connected": "🟢 Verbunden",
  "mcps.status.disabled": "🔴 Deaktiviert",
  "mcps.status.failed": "⚠️ Fehlgeschlagen",
  "mcps.status.needs_auth": "🔒 Anmeldung erforderlich",
  "mcps.status.pending": "⏳ Ausstehend",
  "mcps.detail.title": "Server: {name}",
  "mcps.detail.status": "Status: {status}",
  "mcps.detail.error": "Error: {error}",
  "mcps.button.enable": "🟢 Enable",
  "mcps.button.disable": "🔴 Disable",
  "mcps.button.back": "⬅️ Back",
  "mcps.auth_required": "This server requires authorization and cannot be enabled from the bot.",

  "ls.access_denied": "⛔ Zugriff verweigert: Pfad liegt außerhalb des aktuellen Projekts",
  "ls.scan_error": "🔴 Verzeichnis kann nicht aufgelistet werden",
  "ls.header": "Verzeichnisinhalt",
  "ls.total": "Gesamt: {count} Einträge",
  "ls.file.header": "Dateidetails",
  "ls.file.download": "📥 Herunterladen",
  "ls.file.back": "⬅️ Zurück",

  "server_monitor.down_title": "🔴 Remote-Server {server} ist nicht erreichbar",
  "server_monitor.up_title": "🟢 Remote-Server {server} ist wieder erreichbar",
  "server_monitor.url": "URL: {url}",
  "server_monitor.transition": "Statuswechsel: {from} ➔ {to}",
  "server_monitor.mute_button": "🔕 Erinnerungen bis zur Wiederherstellung stummschalten",
  "server_monitor.muted_callback": "Erinnerungen sind bis zur Wiederherstellung stummgeschaltet.",
  "server_monitor.inactive_callback": "Dieser Ausfall ist nicht mehr aktiv.",
  "server_monitor.failover_header": "🔄 biohacking.biz Failover-Bericht:",
  "server_monitor.failover_failed": "⚠️ Failover-Prüfung/Umschaltung fehlgeschlagen",
  "devops.topic_name": "🛠 DevOps & Systemzustand",
  "devops.card.title": "<b>🛠 DevOps &amp; Systemzustand</b>",
  "devops.card.projects": "Projekte: <b>{projects}</b>",
  "devops.card.tasks": "Aufgaben: <b>{tasks}</b> (blockiert: {blocked})",
  "devops.card.watchdog_config": "Watchdog-Konfiguration: {icon}",
  "devops.card.systemd_units": "Systemd-Units: {units}",
  "devops.card.last_check": "<b>Letzte Watchdog-Prüfung:</b> {icon}",
  "devops.card.checked_at": "Geprüft um: {time}",
  "devops.card.processes": "Prozesse: {checked}, Ziele: {targets}",
  "devops.card.findings": "<b>Befunde:</b>",
  "devops.finding": "• {action}: <code>{kind}</code> pid {pid} ({reasons}){consecutive}",
  "devops.finding.consecutive": " — {count} Prüfungen in Folge ({minutes} Min.)",
  "devops.truncated": "...[gekürzt]",
  "devops.button.check": "🔍 Watchdog prüfen",
  "devops.button.sync": "🔄 Aufgaben synchronisieren",
  "devops.button.report": "📊 Bericht anzeigen",
  "devops.button.refresh": "♻️ Dashboard aktualisieren",
  "devops.alert.findings_changed": "🚨 <b>Watchdog-Befunde haben sich geändert</b>\n\n{details}",
  "devops.alert.recovered": "✅ <b>Watchdog erholt</b>: keine Befunde.",
  "devops.alert.publish_failure": "⚠️ <b>Veröffentlichung des GitHub-Issues fehlgeschlagen</b>\nHost: <code>{host}</code>\nTyp: <code>{kind}</code>\nAktion: <code>{action}</code>\nPID: <code>{pid}</code>\nFehler: <code>{errorClass}</code>\nDetails: {message}",
  "devops.command.unavailable": "❌ DevOps-Integration nicht verfügbar.",
  "devops.command.topic_active":
    "🛠 <b>DevOps &amp; Systemzustand</b>\n\nForum-Thema aktiv (Thread-ID: <code>{threadId}</code>).\nNutze die Schaltflächen unten, um Prüfungen auszuführen, Aufgaben zu synchronisieren oder Berichte anzuzeigen:",
  "devops.command.topic_failed": "❌ DevOps-Thema konnte nicht geöffnet werden.",
  "devops.check.running": "🔍 Watchdog-Gesundheitsprüfung läuft...",
  "devops.check.in_progress": "⏳ Eine Watchdog-Prüfung läuft bereits.",
  "devops.check.failed": "❌ Fehler bei der Watchdog-Prüfung.",
  "devops.sync.running":
    "🔄 Aufgaben werden extrahiert und der GitHub-Sync als Vorschau berechnet (Trockenlauf)...",
  "devops.sync.failed": "❌ Fehler beim Synchronisieren der Aufgaben mit GitHub.",
  "devops.report.running": "📊 Neuester Betriebsbericht wird abgerufen...",
  "devops.report.failed": "❌ Fehler beim Erstellen des DevOps-Berichts.",
  "devops.refresh.done": "♻️ Dashboard aktualisiert.",
  "devops.refresh.failed": "❌ Dashboard konnte nicht aktualisiert werden.",
  "offline_queue.alert_thread": "⚠️ OpenCode ist nicht erreichbar. Deine Nachricht ist gespeichert und wurde nicht gesendet. In der Warteschlange: {count}. Sobald OpenCode wieder da ist, frage ich, ob sie gesendet werden soll.",
  "offline_queue.alert_general": "⚠️ OpenCode-Server {server} ist nicht erreichbar. Nachrichten in Themen werden zwischengespeichert; nach der Wiederherstellung bekommt jedes Thema eine Senden-oder-Verwerfen-Frage.",
  "offline_queue.recovered_question": "✅ OpenCode ist wieder da. Thema „{topic}“ hat {count} ungesendete Nachricht(en) aus dem Ausfall:",
  "offline_queue.question_item": "{time} — {text}",
  "offline_queue.question_more": "…und {count} weitere",
  "offline_queue.btn_send": "📤 Senden",
  "offline_queue.btn_discard": "🗑 Verwerfen",
  "offline_queue.result_sent": "📤 Gesendet: {count}.",
  "offline_queue.result_discarded": "🗑 Verworfen: {count}.",
  "offline_queue.already_handled": "Bereits erledigt.",
  "offline_queue.not_saved_too_long": "❌ OpenCode ist nicht erreichbar, die Nachricht wurde nicht gespeichert: sie ist länger als {limit} Bytes. Sende sie nach der Wiederherstellung erneut.",
  "offline_queue.not_saved_thread_full": "❌ OpenCode ist nicht erreichbar, die Nachricht wurde nicht gespeichert: dieses Thema hat bereits {limit} Nachrichten in der Warteschlange.",
  "offline_queue.not_saved_queue_full": "❌ OpenCode ist nicht erreichbar, die Nachricht wurde nicht gespeichert: die Warteschlange enthält bereits {limit} Nachrichten.",
  "offline_queue.not_saved_persist_failed": "❌ OpenCode ist nicht erreichbar, die Nachricht wurde nicht gespeichert: das Schreiben auf die Festplatte ist fehlgeschlagen.",
  "offline_queue.media_not_saved": "❌ OpenCode ist nicht erreichbar. Anhänge und Sprachnachrichten werden nicht gespeichert; sende sie nach der Wiederherstellung erneut.",
  "offline_queue.expired": "⌛ {count} Nachricht(en) aus der Warteschlange sind älter als 24 Stunden und wurden nicht gesendet.",
  "offline_queue.resend_interrupted": "⚠️ OpenCode ist wieder nicht erreichbar. Gesendet: {sent}, noch in der Warteschlange: {left}. Ich frage nach der Wiederherstellung erneut.",
  "offline_queue.wrong_chat": "Diese Schaltfläche gehört zu einem anderen Thema.",
};
