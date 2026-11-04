export const en = {
  "cmd.description.status": "Server and session status",
  "cmd.description.new": "Create a new session",
  "cmd.description.end": "End and archive current topic session",
  "cmd.description.abort": "Abort current action",
  "cmd.description.stop": "Stop current action",
  "cmd.description.sessions": "List sessions",
  "cmd.description.last": "Show latest session message",
  "cmd.description.last_u": "Show latest user messages",
  "cmd.description.tts": "Audio replies: on/off, service and voice",
  "cmd.description.projects": "List projects",
  "cmd.description.worktree": "Switch git worktrees",
  "cmd.description.task": "Create a scheduled task",
  "cmd.description.tasklist": "List scheduled tasks",
  "cmd.description.commands": "Custom commands",
  "cmd.description.skills": "Skills catalog",
  "cmd.description.model": "Select model",
  "cmd.description.agent": "Select agent",
  "cmd.description.cleanup": "Close stale topic threads",
  "cmd.description.opencode_start": "Start OpenCode server",
  "cmd.description.opencode_stop": "Stop OpenCode server",
  "cmd.description.opencode_restart": "Restart OpenCode server",
  "cmd.description.help": "Help",
  "cmd.description.open": "Add a project by browsing directories",
  "cmd.description.ls": "List directory contents",
  "cmd.description.mcps": "MCP servers",
  "cmd.description.servers": "Select OpenCode server",
  "servers.message":
    "Current server: {server}\nScope: {scope}\n\nChoose an OpenCode server for this scope.",
  "servers.scope.global": "global scope",
  "servers.scope.dm": "this DM",
  "servers.scope.general": "this General topic",
  "servers.scope.topic": "this topic #{thread}",
  "servers.selected_callback": "Server selected: {name}",
  "cmd.description.server": "Add a new OpenCode server",
  "cmd.description.server_delete": "Disable a remote OpenCode server",
  "cmd.description.service": "Start, stop, or restart a stack service",
  "cmd.description.remote_se": "Configure a remote session for a third-party chat",
  "cmd.description.devops": "Open DevOps & System Health topic",
  "cmd.description.devops_check": "Run watchdog check now",
  "cmd.description.devops_sync": "Preview task sync to GitHub (then confirm)",
  "cmd.description.devops_report": "View full DevOps system report",
  "cmd.description.quotas": "Token usage, quota hits and CLIProxy accounts",
  "cmd.description.orchestrator": "Global orchestrator: projects, provider quotas, priorities",

  "last.assistant_fragment_title": "LLM answer fragment for request:",
  "last.user_fragment_title": "User message fragment:",
  "last.request_label": "Request:",
  "last.request_unknown": "unknown",

  "callback.unknown_command": "Unknown command",
  "callback.processing_error": "Processing error",

  "error.load_agents": "❌ Failed to load agents list",
  "error.load_models": "❌ Failed to load models list",
  "error.load_variants": "❌ Failed to load variants list",
  "error.context_button": "❌ Failed to process context button",
  "error.generic": "🔴 Something went wrong.",

  "common.server_label": "Routed to server: {server}",

  "interaction.blocked.expired": "⚠️ This interaction has expired. Please start it again.",
  "interaction.blocked.expected_callback":
    "⚠️ Please use the inline buttons for this step or tap Cancel.",
  "interaction.blocked.expected_text": "⚠️ Please send a text message for this step.",
  "interaction.blocked.expected_command": "⚠️ Please send a command for this step.",
  "interaction.blocked.command_not_allowed":
    "⚠️ This command is not available in the current step.",
  "interaction.blocked.finish_current":
    "⚠️ Finish the current interaction first (answer or cancel), then open another menu.",

  "inline.blocked.expected_choice": "⚠️ Choose an option using the inline buttons or tap Cancel.",
  "inline.blocked.command_not_allowed":
    "⚠️ This command is not available while inline menu is active.",

  "question.blocked.expected_answer":
    "⚠️ Answer the current question using buttons, Custom answer, or Cancel.",
  "question.blocked.command_not_allowed":
    "⚠️ This command is not available until current question flow is completed.",

  "inline.button.cancel": "❌ Cancel",
  "inline.inactive_callback": "This menu is inactive",
  "inline.cancelled_callback": "Cancelled",

  "server_confirmation.prompt": "⚠️ Confirm {action} on server {server}?",
  "server_confirmation.button.confirm": "✅ Confirm",
  "server_confirmation.button.cancel": "❌ Cancel",
  "server_confirmation.action.prompt": "prompt execution",
  "server_confirmation.action.start": "server start",
  "server_confirmation.action.stop": "server stop",
  "server_confirmation.action.restart": "server restart",
  "server_confirmation.action.commands": "command execution",
  "server_confirmation.action.scheduledTask": "scheduled task execution",
  "server_confirmation.action.service": "stack service control",
  "server_confirmation.inactive_callback": "This confirmation is inactive",
  "server_confirmation.cancelled_callback": "Cancelled",
  "server_confirmation.confirmed_callback": "Confirmed",

  "common.unknown": "unknown",
  "common.unknown_error": "unknown error",

  "end.topic_only": "⚠️ Use /end inside a dedicated session topic.",
  "end.no_active_session": "⚠️ This topic has no active OpenCode session to end.",
  "end.topic_unbound": "⚠️ This topic is not linked to the current OpenCode session.",
  "end.in_progress": "🔄 Ending this session and preparing the memory handoff...",
  "end.archive_error": "🔴 Failed to archive this OpenCode session. The topic was not deleted.",
  "end.report_error": "🔴 Failed to send the final status to General. The topic was not deleted.",
  "end.agentmemory_triggered":
    "OpenCode archive signal sent; agentmemory should process session stop via its OpenCode plugin.",
  "end.general_report":
    "🧠 Session ended\n\nSession: {title}\nID: {sessionId}\nAgentmemory: {agentmemory}\n\nDeleting the Telegram topic now.",
  "end.topic_delete_no_rights":
    "⚠️ Session was archived, but I cannot delete the topic. Grant the bot Manage Topics/Delete Messages rights, then remove the topic manually.",
  "end.topic_delete_error":
    "⚠️ Session was archived, but Telegram topic deletion failed. The topic was left in place for manual cleanup.",
  "end.completed": "✅ Session archived and topic deleted.",

  "start.welcome":
    "👋 Welcome to OpenCode Telegram Group Topics Bot!\n\nUse commands:\n/projects — select project\n/sessions — session list\n/new — new session\n/status — status\n/help — help\n\nUse the bottom buttons to select the agent, model, and variant.",
  "start.welcome_dm":
    "👋 DM mode is limited to bot/server status and control commands.\n\nUse a group topic thread for project/session work.",
  "help.keyboard_hint":
    "💡 Use the bottom keyboard buttons for the agent, model, variant, and context actions.",
  "help.text":
    "📖 **Help**\n\n/status - Check server status\n/sessions - Session list\n/new - Create new session\n/help - Help",

  "bot.thinking": "💭 Thinking...",
  "bot.project_not_selected":
    "🏗 Project is not selected.\n\nFirst select a project with /projects.",
  "bot.creating_session": "🔄 Creating a new session...",
  "bot.create_session_error":
    "🔴 Failed to create session. Try /new or check server status with /status.",
  "bot.session_created": "✅ Session created: {title}",
  "session.default_title": "New session",
  "session.untitled_title": "Untitled session",
  "bot.session_busy":
    "⏳ Your last request is still running, so this new one was not started.\n\nWhy this happened: OpenCode accepts one active run per session.\nWhat to do: wait for the current reply, or use /abort if it seems stuck, then send your message again.",
  "bot.session_queued":
    "📝 Your message was queued for this session.\n\nQueue position: {position}\nWhat happens next: it will start automatically after the current run finishes.",
  "bot.session_queue_send_now": "⚡ Send now",
  "bot.session_queue_cancel": "✖️ Cancel",
  "bot.session_queue_cancel_done": "Queued message cancelled",
  "bot.session_queue_send_now_done": "Sent to the running session",
  "bot.session_queue_send_now_inactive": "This queued message is no longer waiting",
  "bot.session_queue_started":
    "▶️ Starting the next queued message for this session.\n\nQueued message:\n{preview}",
  "bot.session_reset_project_mismatch":
    "⚠️ Active session does not match the selected project, so it was reset. Use /sessions to pick one or /new to create a new session.",
  "bot.prompt_before_dispatch_error":
    "⚠️ The message could not be sent to the agent because preparing the goal failed.\n\nWhat to do: check the bot logs, then send the goal again.",
  "bot.prompt_send_error":
    "⚠️ I could not deliver this message to OpenCode.\n\nLikely cause: a temporary connection hiccup between the bot and OpenCode server.\nWhat to do: send the message again. If it keeps happening, run /status and check that OpenCode is reachable.",
  "bot.prompt_send_error_session_not_found":
    "⚠️ I could not deliver this message because the active session is no longer available.\n\nWhy this happened: the session may have been reset, changed, or removed.\nWhat to do: choose a session with /sessions or create a new one with /new, then resend your message.",
  "bot.session_error": "🔴 OpenCode returned an error: {message}",
  "bot.session_interrupted":
    "run stopped by the server ({reason}): the session was idle too long, possibly waiting for an unanswered permission request. Send a message to continue.",
  "bot.session_retry":
    "🔁 {message}\n\nProvider keeps returning the same error on repeated retries. Use /abort to abort.",
  "bot.unknown_command": "⚠️ Unknown command: {command}. Use /help to see available commands.",
  "bot.photo_downloading": "⏳ Downloading photo...",
  "bot.photo_too_large": "⚠️ Photo is too large (max {maxSizeMb}MB)",
  "bot.photo_model_no_image": "⚠️ Current model doesn't support image input. Sending text only.",
  "bot.photo_download_error": "🔴 Failed to download photo",
  "bot.photo_no_caption": "💡 Tip: Add a caption to describe what you want to do with this photo.",
  "bot.file_downloading": "⏳ Downloading file...",
  "bot.file_too_large": "⚠️ File is too large (max {maxSizeMb}MB)",
  "bot.file_download_error": "🔴 Failed to download file",
  "bot.model_no_pdf": "⚠️ Current model doesn't support PDF input. Sending text only.",
  "bot.pdf_model_fallback": "📄 PDF will be read by {model}",
  "bot.upload_saving": "📥 Receiving file {name}…",
  "bot.upload_saved": "📎 File saved: {path}",
  "bot.upload_too_large": "⚠️ File is too large for Telegram bots (max {maxSizeMb}MB)",
  "bot.upload_no_project":
    "🔴 No project is selected for this topic, or its folder is missing on this server. File not saved.",
  "bot.upload_error": "🔴 Failed to save the uploaded file",
  "bot.upload_prompt_error": "🔴 File saved at {path}, but it could not be sent to the agent.",
  "bot.upload_remote_unsupported":
    "🔴 Uploads are only supported for projects on this server. File not saved.",

  "status.header_running": "🟢 OpenCode Server is running",
  "status.health.healthy": "Healthy",
  "status.health.unhealthy": "Unhealthy",
  "status.line.health": "Status: {health}",
  "status.line.server": "Server: {server}",
  "status.line.version": "Version: {version}",
  "status.line.bot_version": "Bot version: {version}",
  "status.line.managed_yes": "Started by this bot: Yes",
  "status.line.managed_no": "Started by this bot: No (external process)",
  "status.line.pid": "PID: {pid}",
  "status.line.uptime_sec": "Uptime: {seconds} sec",
  "status.line.mode": "Agent: {mode}",
  "status.line.model": "Model: {model}",
  "status.line.tts": "TTS replies: {tts}",
  "status.tts.on": "On",
  "status.tts.off": "Off",
  "status.stack.header": "🖥 Stack services",
  "status.stack.service": "{icon} {name}",
  "status.stack.icon.running": "🟢",
  "status.stack.icon.stopped": "🔴",
  "status.stack.healthy": " (healthy)",
  "status.stack.unhealthy": " (unhealthy)",
  "status.agent_not_set": "not set",
  "status.project_selected": "🏗 Project: {project}",
  "status.project_not_selected": "🏗 Project: not selected",
  "status.project_hint": "Use /projects to select a project",
  "status.session_selected": "📋 Current session: {title}",
  "status.session_not_selected": "📋 Current session: not selected",
  "status.session_hint": "Use /sessions to select one or /new to create one",
  "status.global_overview": "📈 Global overview",
  "status.global_projects": "Projects: {count}",
  "status.global_sessions": "Sessions: {count}",
  "status.server_unavailable":
    "🔴 OpenCode Server is unavailable\n\nUse /opencode_start to start the server.",

  "service.usage":
    "Usage: /service <start|stop|restart> <service>\n\nUse a service id or name from /status.",
  "service.usage_with_list":
    "Usage: /service <start|stop|restart> <service>\n\nServices: {services}",
  "service.unknown": "🔴 Unknown service `{service}`\n\nServices: {services}",
  "service.running": "🔄 Running {action} for service `{service}`...",
  "service.success": "✅ Service `{service}`: {result}",
  "service.error": "🔴 Failed to run {action} for service `{service}`\n\nError: {error}",
  "service.result.started": "started",
  "service.result.stopped": "stopped",
  "service.result.restarted": "restarted",

  "server_onboarding.usage": "Usage: /server [alias] or /server [ip]",
  "server_onboarding.ask_ip": 'SSH alias "{alias}" not found in ~/.ssh/config. Enter server IP:',
  "server_onboarding.ask_key": "Send the absolute SSH private key path for {ip}:",
  "server_onboarding.invalid_ip":
    "Invalid IP address: {ip}. Please provide a valid IPv4 address (e.g. 192.168.1.100):",
  "server_onboarding.alias_found": '✅ Found existing SSH alias "{alias}" (IP: {ip}).',
  "server_onboarding.key_required": "Send an absolute SSH private key path.",
  "server_onboarding.input_required": "Send a text value for this step.",
  "server_onboarding.ask_remote_bot_mode": "Choose Telegram bot mode on remote host:",
  "server_onboarding.remote_bot_disable": "❌ Disable (recommended for nodes)",
  "server_onboarding.remote_bot_keep": "♻️ Keep existing token",
  "server_onboarding.remote_bot_new_token": "🔑 Set new token",
  "server_onboarding.ask_remote_bot_token_env":
    "Send the remote token env var name, for example NEW_REMOTE_BOT_TOKEN:",
  "server_onboarding.ask_restore_selection": "Select repositories to restore on {target}:",
  "server_onboarding.button_confirm_restore": "✅ Confirm Selection",
  "server_onboarding.git_sync_on": "🔄 Git Sync: ON",
  "server_onboarding.git_sync_off": "🔄 Git Sync: OFF",
  "server_onboarding.inactive_callback": "This menu is no longer active.",
  "server_onboarding.select_at_least_one": "Please select at least one repository.",
  "server_onboarding.running": "Adding server {target}...",
  "server_onboarding.progress": "{message}",
  "server_onboarding.success": "Server added: {name} ({id}). Add password env var: {passwordEnv}",
  "server_onboarding.error": "Failed at {stage}: {error}",
  "server_delete.usage": "Usage: /server_del <ssh-alias>",
  "server_delete.success": "Server {name} ({alias}) has been disabled and removed from /servers.",
  "server_delete.error": "Could not disable server {alias}: {error}",
  "server_unavailable.command_blocked":
    "Server {server} is unavailable. Wait for automatic recovery or run /server {alias} to restore it.",
  "server_unavailable.notice":
    "Server {server} ({alias}) is unavailable after five SSH attempts. Commands are paused until recovery.",
  "server_unavailable.recovered":
    "Server {server} ({alias}) is reachable again and has been restored.",
  "server_recovery.choose": "Server {alias} is unavailable. Choose recovery:",
  "server_recovery.saved": "Enable saved configuration",
  "server_recovery.onboard": "Run onboarding again",
  "server_recovery.saved_success": "Saved configuration for {alias} is enabled.",

  "tts.enabled": "🔊 Audio replies enabled globally.",
  "tts.not_configured":
    "⚠️ Audio replies are unavailable. Set `TTS_API_URL` and `TTS_API_KEY` first.",
  "tts.disabled": "🔇 Audio replies disabled globally.",
  "tts.failed": "⚠️ Failed to generate audio reply.",
  "tts.failed.reason": "⚠️ Failed to generate audio reply.\nReason: {reason}",
  "tts.failed.timeout": "the TTS provider did not respond in time",
  "tts.failed.unreachable":
    "the TTS service is unreachable (check that it is running, TTS_PIPER_API_URL / TTS_PIPER_START_CMD)",
  "tts.failed.hint_auth":
    "Check the TTS API key and that the provider project still has access (for Gemini: AI Studio → Projects / Billing).",
  "tts.failed.hint_quota": "Request limit reached. Try again later or check the provider quota.",
  "cmd.description.toolview": "Tool call and file output mode",
  "toolview.title": "🛠️ Tool output in this topic",
  "toolview.title.project": "🛠️ Tool output for project {project} (all its topics)",
  "toolview.current": "Current mode: {mode}",
  "toolview.current.inherited": "default ({mode})",
  "toolview.hint":
    "On: full commands and code files. Short: first line only, files stay. Off: tool calls and code files hidden. Default: use the project setting from General, otherwise On. A topic setting overrides the project one.",
  "toolview.mode.inherit": "Default",
  "toolview.mode.full": "On",
  "toolview.mode.short": "Short",
  "toolview.mode.off": "Off",
  "toolview.changed": "Tool output: {mode}",
  "tts.button.say": "🔊 Read aloud",
  "tts.button.always": "🔁 Always for this session",
  "tts.button.always_off": "🔇 Stop voicing this session",
  "tts.button.generating": "Generating audio...",
  "tts.button.expired": "This reply is no longer available for voicing.",
  "tts.session.enabled": "Replies in this session will be voiced.",
  "tts.session.disabled": "Voicing for this session is off.",
  "tts.card.title": "🔊 Text-to-speech",
  "tts.card.status": "Audio replies: {status}",
  "tts.card.on": "on",
  "tts.card.off": "off",
  "tts.card.provider": "Service: {provider}",
  "tts.card.model": "Model: {model}",
  "tts.card.voice": "Voice: {voice}",
  "tts.card.button.turn_on": "🔊 Turn on",
  "tts.card.button.turn_off": "🔇 Turn off",
  "tts.card.provider_changed": "Service: {provider}",
  "tts.card.model_changed": "Model: {model}",
  "tts.card.voice_changed": "Voice: {voice}",
  "tts.card.unknown_action": "This option is no longer available.",
  "tts.provider.openai": "OpenAI-compatible",
  "tts.provider.gemini": "Gemini",
  "tts.provider.gcloud": "Google Cloud",
  "tts.provider.piper": "Piper (local)",

  "dm.restricted.command":
    "⚠️ Session control commands are disabled in DM. Use a group topic thread for project/session work.",
  "dm.restricted.prompt":
    "⚠️ Prompts are disabled in DM. Use a group topic thread to run OpenCode tasks.",
  "help.dm.title": "DM control commands",
  "help.dm.command_start": "show DM mode guidance",
  "help.dm.hint": "Use group topic threads for project/session work.",
  "status.dm.title": "DM status overview",
  "status.dm.hint": "Use group topic threads to run OpenCode sessions.",
  "group.general.prompts_disabled":
    "⚠️ Prompts are disabled in General topic. Use /new to create a dedicated session topic.",
  "topic.unbound": "⚠️ This topic is not linked to any session. Go to General topic and run /new.",
  "topic.worktree_missing":
    "⚠️ This topic is linked to a worktree that is no longer available. Switch to Session Control, choose an available worktree, and create a new topic.",

  "projects.empty":
    "📭 No projects found.\n\nOpen a directory in OpenCode and create at least one session, then it will appear here.",
  "projects.select": "Select a project:",
  "projects.select_with_current": "Select a project:\n\nCurrent: 🏗 {project}",
  "projects.page_indicator": "Page {current}/{total}",
  "projects.prev_page": "⬅️ Previous",
  "projects.next_page": "Next ➡️",
  "projects.fetch_error":
    "🔴 OpenCode Server is unavailable or an error occurred while loading projects.",
  "projects.page_load_error": "Cannot load this page. Please try again.",
  "projects.selected":
    "✅ Project selected: {project}\n\n📋 Session was reset. Use /sessions or /new for this project.",
  "projects.select_error": "🔴 Failed to select project.",
  "projects.locked.topic_scope":
    "⚠️ This topic is bound to its own project/session scope. Switch projects only from General before creating topics.",
  "projects.locked.group_project":
    "⚠️ This group is already configured for project: {project}. Create a new group if you want to work on another repository.",
  "projects.locked.callback": "Project switching is locked for this group.",
  "projects.worktree_missing":
    "⚠️ The selected project directory is no longer available. Choose an available project or worktree from /projects.",
  "worktree.branch_detached": "detached HEAD",
  "worktree.select_with_current": "Select a worktree:",
  "worktree.project_not_selected":
    "🏗 Project is not selected.\n\nFirst select a project with /projects.",
  "worktree.not_git_repo":
    "🌿 Git worktrees are unavailable for the current project. Select a git repository first.",
  "worktree.not_git_repo_callback": "Current project is not a git repository",
  "worktree.empty": "📭 No git worktrees found for the current repository.",
  "worktree.fetch_error": "🔴 Failed to load git worktrees.",
  "worktree.page_empty_callback": "No worktrees on this page",
  "worktree.selection_missing_callback": "Selected worktree is no longer available",
  "worktree.already_selected_callback": "This worktree is already selected",
  "worktree.selected":
    "✅ Worktree selected: {worktree}\n\n📋 Session was reset. Use /sessions or /new to continue.",
  "worktree.select_error": "🔴 Failed to select worktree.",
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

  "open.back": "⬆️ Up",
  "open.roots": "📋 Back to roots",
  "open.prev_page": "⬅️ Previous",
  "open.next_page": "Next ➡️",
  "open.select_current": "✅ Select this folder",
  "open.select_root": "📂 Select a root directory to browse:",
  "open.access_denied": "⛔ Access denied: path is outside allowed roots",
  "open.scan_error": "🔴 Cannot browse directory: {error}",
  "open.open_error": "🔴 Failed to open directory browser.",
  "open.selected": "✅ Project added: {project}\n\n📋 Use /sessions or /new to start working.",
  "open.select_error": "🔴 Failed to add project.",
  "remote_se.only_in_general":
    "⚠️ Remote session setup is only available in the General topic of the main chat.",
  "remote_se.prompt_chat_id":
    "Step 1/4: Send the numeric ID of the third-party chat or forward a message from it.",
  "remote_se.prompt_commands":
    "Step 3/4: Choose the commands remote users may run in this topic. All are enabled by default; tap to toggle.",
  "remote_se.button.commands_done": "✅ Done",
  "remote_se.command_not_allowed": "⚠️ /{command} is not enabled for remote users in this topic.",
  "remote_se.callback_not_allowed": "You are not allowed to use this session.",
  "remote_se.invalid_chat_id": "❌ Invalid chat ID. Please send a valid number.",
  "remote_se.bot_not_in_chat": "❌ The bot cannot access the specified chat.",
  "remote_se.chat_not_found":
    "❌ Chat not found. Check the ID (supergroup IDs start with -100) and that the bot is a member of the chat.",
  "remote_se.not_forum": "❌ The target chat must be a forum-enabled supergroup.",
  "remote_se.not_admin": "❌ The bot must be the chat creator or an administrator.",
  "remote_se.missing_manage_topics":
    "❌ The bot administrator account needs the Manage Topics permission.",
  "remote_se.button.retry": "🔄 Retry",
  "remote_se.prompt_users": "Step 2/4: Send the allowed Telegram user IDs separated by commas.",
  "remote_se.invalid_users": "❌ No valid user IDs were provided.",
  "remote_se.mode_admin": "🛡️ Admin approvals in the origin General topic",
  "remote_se.mode_local": "👥 Local approvals in the remote session topic",
  "remote_se.prompt_mode": "Step 4/4: Choose the permission approval mode.",
  "remote_se.creating": "🔄 Creating the remote session and forum topic...",
  "remote_se.creation_failed":
    "❌ Failed to create the remote session: {error}\n\nYou can retry the same step or cancel setup.",
  "remote_se.success": "✅ Remote session created in chat {chatId}, topic {topicId}.",
  "remote_se.menu_title": "Remote sessions:",
  "remote_se.button.create": "🆕 Connect a new remote session",
  "remote_se.button.edit": "⚙️ Configure: {title}",
  "remote_se.details":
    "Remote session “{topicName}”\n• Chat: {chatId}\n• Topic: #{threadId}\n• Allowed users: {users}\n• Approval mode: {mode}",
  "remote_se.button.edit_users": "👥 Edit allowed users",
  "remote_se.button.edit_commands": "⌨️ Edit allowed commands",
  "remote_se.prompt_commands_edit":
    "Choose the commands remote users may run in this topic. Tap to toggle, then press Done to save.",
  "remote_se.commands_updated": "✅ Allowed commands updated.",
  "remote_se.button.edit_mode": "🛡️ Edit approval mode",
  "remote_se.button.delete": "❌ Remove binding",
  "remote_se.button.back": "⬅️ Back",
  "remote_se.mode_updated": "✅ Approval mode updated.",
  "remote_se.deleted": "✅ Remote session binding removed (the topic itself was kept).",
  "remote_se.selected_topic_details": "Selected remote topic: chat {chatId}, topic {threadId}.",
  "remote_se.users_updated": "✅ Allowed users updated.",
  "open.create_folder": "🆕 Create folder",
  "open.folder_created": "✅ Folder created",
  "open.folder_create_error": "🔴 Failed to create folder.",
  "open.folder_name_prompt": "🆕 Send a name for the new folder in:\n{parent}",
  "open.folder_name_invalid":
    "⚠️ Invalid folder name. Use 1-100 characters without slashes, not starting with a dot.",
  "open.tag_offer": "🏷 Project tag: {current}",
  "open.folder_exists": '⚠️ A folder named "{name}" already exists. Send a different name.',
  "open.tag_button": "🏷 Project tag",
  "open.tag_none": "not set",
  "open.tag_prompt":
    '🏷 Send a tag (an emoji or short text) for project {project}.\nIt will be added to the start of topic names: "<tag>: <session title>".\n\nCurrent tag: {current}',
  "open.tag_remove": "🧹 Remove tag",
  "open.tag_invalid": "⚠️ Invalid tag. Use 1-16 characters on a single line.",
  "open.tag_scope_prompt":
    "🏷 Tag for project {project}: {tag}\n\nApply it to new sessions only, or rename existing topics too?",
  "open.tag_scope_prompt_removed":
    "🏷 Remove the tag from project {project}?\n\nApply it to new sessions only, or rename existing topics too?",
  "open.tag_scope_new": "🆕 New sessions only",
  "open.tag_scope_all": "🔄 New and existing",
  "open.tag_saved_new": "✅ Tag saved for new sessions of {project}: {tag}",
  "open.tag_progress": "⏳ Renaming existing topics of {project}...",
  "open.tag_saved_all":
    "✅ Tag saved for {project}: {tag}\nTopics renamed: {updated}, failed: {failed}",
  "open.tag_removed_new": "✅ Tag removed for new sessions of {project}",
  "open.tag_removed_all":
    "✅ Tag removed for {project}\nTopics renamed: {updated}, failed: {failed}",
  "open.tag_expired": "⚠️ This tag request has expired. Open the project again with /open.",
  "open.tag_error": "🔴 Failed to update the project tag.",
  "open.no_subfolders": "📭 No subfolders",
  "open.subfolder_count": "{count} subfolder",
  "open.subfolders_count": "{count} subfolders",

  "sessions.project_not_selected":
    "🏗 Project is not selected.\n\nFirst select a project with /projects.",
  "sessions.empty": "📭 No sessions found.\n\nCreate a new session with /new.",
  "sessions.select": "Select a session:",
  "sessions.select_page": "Select a session (page {page}):",
  "sessions.select_with_archived": "Select a session (including archived):",
  "sessions.select_with_archived_page": "Select a session (including archived, page {page}):",
  "sessions.fetch_error":
    "🔴 OpenCode Server is unavailable or an error occurred while loading sessions.",
  "sessions.select_project_first": "🔴 Project is not selected. Use /projects.",
  "sessions.page_empty_callback": "No sessions on this page",
  "sessions.page_load_error_callback": "Cannot load this page. Please try again.",
  "sessions.button.prev_page": "⬅️ Prev",
  "sessions.button.next_page": "Next ➡️",
  "sessions.button.show_archived": "📦 Show archived sessions too",
  "sessions.topic_locked":
    "⚠️ This topic is bound to its current session. Use /new in General to create another topic.",
  "sessions.general_overview": "Topic sessions overview:",
  "sessions.general_item": "• {topic} (thread #{thread}) - {status}",
  "sessions.general_empty": "No session topics yet. Use /new to create one.",
  "sessions.bound_topic_link": "🔗 Topic for this session: {url}",
  "sessions.created_topic_link": "✅ Created topic for this session: {url}",
  "sessions.loading_context": "⏳ Loading context and latest messages...",
  "sessions.selected": "✅ Session selected: {title}",
  "sessions.select_error": "🔴 Failed to select session.",
  "sessions.preview.empty": "No recent messages.",
  "sessions.preview.title": "Recent messages:",
  "sessions.preview.you": "You:",
  "sessions.preview.agent": "Agent:",
  "sessions.resume.assistant_title": "Last agent message:",
  "sessions.resume.last_turn_title": "Last visible message:",

  "last.title": "Latest message:",
  "last.session_not_selected": "📋 No session selected. Use /sessions or /new first.",
  "last.empty": "No recent visible messages in this session.",
  "last.fetch_error": "🔴 Failed to load the latest session message.",

  "new.project_not_selected":
    "🏗 Project is not selected.\n\nFirst select a project with /projects.",
  "new.created": "✅ New session created: {title}",
  "new.topic_only_in_general":
    "⚠️ Run /new from the General topic to create a dedicated session topic.",
  "new.requires_forum_general": "⚠️ /new requires the General topic in a forum-enabled supergroup.",
  "new.topic_created": "✅ Session topic is ready: {title}\nID: {sessionId}",
  "new.general_created": "✅ Created a new OpenCode session and group topic.",
  "new.topic_create_error":
    "🔴 Failed to create a session topic. Check forum permissions and try again.",
  "new.topic_create_no_rights":
    "🔴 I cannot create forum topics in this group. Please grant the bot topic management permission (Manage Topics), then retry /new.",
  "new.general_open_link": "🔗 Open topic: {url}",
  "new.create_error":
    "🔴 OpenCode Server is unavailable or an error occurred while creating session.",

  "task.project_not_selected":
    "🏗 Project is not selected.\n\nFirst select a project with /projects.",
  "task.output_topic_blocked":
    "⚠️ Prompts are disabled in Scheduled Task Output. Use 🎛️ Session Control to manage projects, sessions, and scheduled tasks.",
  "task.output_topic_commands_only":
    "⚠️ Most commands are disabled in Scheduled Task Output. Use 🎛️ Session Control to manage projects, sessions, and scheduled tasks.",
  "task.schedule_prompt":
    "Send the schedule for this task. Examples: `every weekday at 09:00` or `tomorrow at 18:30`.\n\nAfter the schedule is parsed, you can still change agent and model defaults from 🎛️ Session Control before sending the final task prompt.",
  "task.schedule_parsing":
    "⏳ Still parsing the schedule. Wait for the preview before sending more text.",
  "task.schedule_preview": "Schedule parsed.\n\nSummary: {summary}\nNext run: {nextRunAt}",
  "task.prompt_prompt":
    "Send the prompt for this scheduled task. You can still change the 🎛️ Session Control agent, model, or variant before sending it; this task will use whatever defaults are active when you send the final prompt.",
  "task.schedule_error":
    "⚠️ I could not parse that schedule: {message}\n\nSend a clearer schedule description.",
  "task.created": "✅ Scheduled task created.\n\nSchedule: {summary}\nNext run: {nextRunAt}",
  "task.created_topic_link": "🔗 Scheduled runs will be posted here: {url}",
  "task.create_error": "🔴 Failed to create the scheduled task.",
  "task.blocked.expected_text":
    "⚠️ Finish the scheduled task setup first by sending the requested text, or use /abort to cancel.",
  "task.blocked.command_not_allowed":
    "⚠️ This command is not available while scheduled task setup is active.",
  "task.blocked.finish_or_abort_to_change_defaults":
    "⚠️ This task already captured the current 🎛️ Session Control defaults. Finish it as-is, or use /abort and start /task again if you want different defaults.",
  "task.blocked.only_defaults_before_prompt":
    "⚠️ Scheduled task setup is active. Before the final prompt, you can only change agent, model, or variant defaults; otherwise finish the setup or use /abort.",
  "task.list.title": "Scheduled tasks:",
  "task.list.empty": "📭 No scheduled tasks for this project in this chat.",
  "task.list.none": "not scheduled",
  "task.list.next_run": "Next run: {value}",
  "task.list.status": "Status: {value}",
  "task.list.prompt": "Prompt: {value}",
  "task.list.delete_button": "Delete #{index}",
  "task.list.deleted": "Scheduled task deleted",
  "task.list.delete_missing": "Scheduled task not found",
  "task.list.delete_error": "Failed to delete scheduled task",
  "task.run.error.interactive_question":
    "Scheduled task requested an interactive question and cannot continue unattended.",
  "task.run.error.interactive_permission":
    "Scheduled task requested interactive permission and cannot continue unattended.",

  "cleanup.topic_use_general": "⚠️ Run /cleanup from the General topic.",
  "cleanup.requires_forum_general":
    "⚠️ /cleanup is available only in the General topic of a forum-enabled supergroup.",
  "cleanup.no_topics": "✅ No topic sessions to clean up.",
  "cleanup.result":
    "🧹 Cleanup complete. Checked: {inspected}, closed: {closed}, skipped: {skipped}, failed: {failed}.",

  "stop.no_active_session":
    "🛑 Agent was not started\n\nCreate a session with /new or select one via /sessions.",
  "stop.cancelled_interaction":
    "✅ Cancelled the current setup. You can now change defaults or start again.",
  "stop.in_progress":
    "🛑 Event stream stopped, sending abort signal...\n\nWaiting for agent to stop.",
  "stop.warn_unconfirmed":
    "⚠️ Event stream stopped, but server did not confirm abort.\n\nCheck /status and retry /abort in a few seconds.",
  "stop.warn_maybe_finished": "⚠️ Event stream stopped, but the agent may have already finished.",
  "stop.success": "✅ Agent action interrupted. No more messages from this run will be sent.",
  "stop.warn_still_busy":
    "⚠️ Signal sent, but agent is still busy.\n\nEvent stream is already disabled, so no intermediate messages will be sent.",
  "stop.warn_timeout":
    "⚠️ Abort request timeout.\n\nEvent stream is already disabled, retry /abort in a few seconds.",
  "stop.warn_local_only": "⚠️ Event stream stopped locally, but server-side abort failed.",
  "stop.error": "🔴 Failed to stop action.\n\nEvent stream is stopped, try /abort again.",

  "opencode_start.already_running_managed":
    "⚠️ OpenCode Server is already running\n\nPID: {pid}\nUptime: {seconds} seconds",
  "opencode_start.already_running_external":
    "✅ OpenCode Server is already running as an external process\n\nVersion: {version}\n\nThis server was not started by bot, so /opencode-stop cannot stop it.",
  "opencode_start.starting": "🔄 Starting OpenCode Server...",
  "opencode_start.start_error":
    "🔴 Failed to start OpenCode Server\n\nError: {error}\n\nCheck that OpenCode CLI is installed and available in PATH:\nopencode --version\nnpm install -g @opencode-ai/cli",
  "opencode_start.started_not_ready":
    "⚠️ OpenCode Server started, but is not responding\n\nPID: {pid}\n\nServer may still be starting. Try /status in a few seconds.",
  "opencode_start.success":
    "✅ OpenCode Server started successfully\n\nPID: {pid}\nVersion: {version}",
  "opencode_start.stack_success": "✅ OpenCode stack start command completed\n\nServer: {server}",
  "opencode_start.error":
    "🔴 An error occurred while starting server.\n\nCheck application logs for details.",
  "opencode_stop.external_running":
    "⚠️ OpenCode Server is running as an external process\n\nThis server was not started via /opencode-start.\nStop it manually or use /status to check state.",
  "opencode_stop.not_running": "⚠️ OpenCode Server is not running",
  "opencode_stop.stopping": "🛑 Stopping OpenCode Server...\n\nPID: {pid}",
  "opencode_stop.stop_error": "🔴 Failed to stop OpenCode Server\n\nError: {error}",
  "opencode_stop.success": "✅ OpenCode Server stopped successfully",
  "opencode_stop.stack_success": "✅ OpenCode stack stop command completed\n\nServer: {server}",
  "opencode_stop.error":
    "🔴 An error occurred while stopping server.\n\nCheck application logs for details.",
  "opencode_restart.restarting": "🔄 Restarting OpenCode Server...",
  "opencode_restart.success": "✅ OpenCode stack restart command completed\n\nServer: {server}",
  "opencode_restart.error":
    "🔴 An error occurred while restarting server.\n\nCheck application logs for details.",

  "agent.changed_callback": "Agent changed: {name}",
  "agent.changed_message": "✅ Agent changed to: {name}",
  "agent.change_error_callback": "Failed to change agent",
  "agent.menu.current": "Current agent: {name}\n\nSelect agent:",
  "agent.menu.select": "Select agent:",
  "agent.menu.empty": "⚠️ No available agents",
  "agent.menu.error": "🔴 Failed to get agents list",

  "model.changed_callback": "Model changed: {name}",
  "model.changed_message": "✅ Model changed to: {name}",
  "model.change_error_callback": "Failed to change model",
  "model.menu.empty": "⚠️ No available models",
  "model.menu.select": "Select model:",
  "model.menu.current": "Current model: {name}\n\nSelect model:",
  "model.menu.favorites_title": "⭐ Favorites (Add models to favorites in OpenCode CLI)",
  "model.menu.favorites_empty": "— Empty.",
  "model.menu.recent_title": "🕘 Recent",
  "model.menu.recent_empty": "— Empty.",
  "model.menu.available_title": "📦 All available runtime models",
  "model.menu.available_empty": "— No runtime models returned by OpenCode.",
  "model.menu.favorites_hint":
    "ℹ️ Add models to favorites in OpenCode CLI to keep them at the top.",
  "model.menu.error": "🔴 Failed to get models list",
  "model.search.button": "🔍 Search",
  "model.search.prompt": "🔍 Enter model name to search:",
  "model.search.results_title": 'Search results for "{query}":',
  "model.search.no_results": 'No models found for "{query}"',
  "model.search.search_again": "↩ Search again",
  "model.search.error": "Search failed",

  "variant.model_not_selected_callback": "Error: model is not selected",
  "variant.changed_callback": "Variant changed: {name}",
  "variant.changed_message": "✅ Variant changed to: {name}",
  "variant.change_error_callback": "Failed to change variant",
  "variant.select_model_first": "⚠️ Select a model first",
  "variant.menu.empty": "⚠️ No available variants",
  "variant.menu.current": "Current variant: {name}\n\nSelect variant:",
  "variant.menu.error": "🔴 Failed to get variants list",

  "context.button.confirm": "✅ Yes, compact context",
  "context.no_active_session": "⚠️ No active session. Create a session with /new",
  "context.confirm_text":
    '📊 Context compaction for session "{title}"\n\nThis will reduce context usage by removing old messages from history. Current task will not be interrupted.\n\nContinue?',
  "context.general_not_available":
    "⚠️ Context compaction is only available inside a session topic, not in General.",
  "context.general_not_available_callback": "Open a session topic first.",
  "context.callback_session_not_found": "Session not found",
  "context.callback_compacting": "Compacting context...",
  "context.progress": "⏳ Compacting context...",
  "context.error": "❌ Context compaction failed",
  "context.success": "✅ Context compacted successfully",
  "context.after_compaction": "✅ Context window after compaction is {context}",

  "permission.inactive_callback": "Permission request is inactive",
  "permission.processing_error_callback": "Processing error",
  "permission.no_active_request_callback": "Error: no active request",
  "permission.reply.once": "Allowed once",
  "permission.reply.always": "Always allowed",
  "permission.reply.reject": "Rejected",
  "permission.send_reply_error": "❌ Failed to send permission reply",
  "permission.blocked.expected_reply":
    "⚠️ Please answer the permission request first using the buttons above.",
  "permission.blocked.command_not_allowed":
    "⚠️ This command is not available until you answer the permission request.",
  "permission.header": "{emoji} Permission request: {name}\n\n",
  "permission.button.allow": "✅ Allow once",
  "permission.button.always": "🔓 Allow always",
  "permission.button.reject": "❌ Reject",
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
  "permission.name.external_directory": "External Directory",

  "question.inactive_callback": "Poll is inactive",
  "question.processing_error_callback": "Processing error",
  "question.select_one_required_callback": "Select at least one option",
  "question.enter_custom_callback": "Send your custom answer as a message",
  "question.cancelled": "❌ Poll cancelled",
  "question.answer_already_received": "Answer already received, please wait...",
  "question.completed_no_answers": "✅ Poll completed (no answers)",
  "question.no_active_project": "❌ No active project",
  "question.no_active_request": "❌ No active request",
  "question.send_answers_error": "❌ Failed to send answers to agent",
  "question.expired_not_delivered":
    "⚠️ The question expired or was cancelled, so your answer was NOT delivered to the agent.",
  "question.detached_notice":
    "ℹ️ The agent's question was interrupted, but you can still answer — your answer will be sent to the agent as a regular message.",
  "question.answers_sent_as_message":
    "✅ The question had already expired, so your answer was sent to the agent as a regular message.",
  "question.late_answers_empty":
    "ℹ️ The question was closed and no answers were given, so nothing was sent to the agent.",
  "question.multi_hint": "\n(You can select multiple options)",
  "question.button.submit": "✅ Done",
  "question.button.custom": "🔤 Custom answer",
  "question.button.cancel": "❌ Cancel",
  "question.button.skip": "⏭ Skip",
  "question.use_custom_button_first":
    '⚠️ To send text, tap "Custom answer" for the current question first.',
  "question.summary.title": "✅ Poll completed!\n\n",
  "question.summary.question": "Question {index}:\n{question}\n\n",
  "question.summary.answer": "Answer:\n{answer}\n\n",

  "keyboard.agent_mode": "{emoji} {name} Agent",
  "keyboard.context": "📊 {used} / {limit} ({percent}%)",
  "keyboard.context_empty": "📊 Controls",
  "keyboard.general_defaults": "New Session Defaults:",
  "keyboard.general_defaults_info":
    "These defaults apply to newly created sessions in this group:\n• Agent\n• Model\n• Variant",
  "keyboard.orchestration_off": "🎼 Orchestration: off",
  "keyboard.orchestration_on": "🎼 Orchestration: on",
  "orchestration.status.disabled":
    "🎼 Orchestration is off.\n\nWhen enabled, the session gets an orchestrator system prompt: the main agent splits work into subtasks and delegates them to subagents.",
  "orchestration.status.enabled": "🎼 Orchestration is on.",
  "orchestration.button.enable": "▶️ Enable",
  "orchestration.button.reconfigure": "⚙️ Reconfigure",
  "orchestration.button.disable": "⏹ Disable",
  "orchestration.button.done": "✔️ Done",
  "orchestration.button.back": "◀️ Back",
  "orchestration.section.favorites": "⭐ Favorites ({count})",
  "orchestration.section.recent": "🕘 Recent ({count})",
  "orchestration.section.provider": "📦 {provider} ({count})",
  "orchestration.step.model_section": "🎼 Step 1/3: choose the model for subagents.\n{section}",
  "orchestration.step.model": "🎼 Step 1/3: choose the model for subagents.",
  "orchestration.step.permissions":
    "🎼 Step 2/3: choose the permission level for the session and its subagents.",
  "orchestration.step.custom":
    "🎼 Custom permissions. Tap a category to cycle: ✅ allow → ❓ ask → 🚫 deny. Reading files and delegation to subagents are always allowed.",
  "orchestration.model.session_default": "Same as session model",
  "orchestration.mode.ask": "❓ Ask for permission",
  "orchestration.mode.allow_all": "✅ Allow everything",
  "orchestration.mode.custom": "🛠 Custom",
  "orchestration.category.edit": "✏️ File edits",
  "orchestration.category.shell": "💻 Shell commands",
  "orchestration.category.web": "🌐 Web fetch/search",
  "orchestration.category.external_directory": "📂 Outside project",
  "orchestration.effect.allow": "allow",
  "orchestration.effect.ask": "ask",
  "orchestration.effect.deny": "deny",
  "orchestration.summary.model": "🤖 Subagent model: {model}",
  "orchestration.step.goal":
    "🎼 Step 3/3: goal flow. The orchestrator first tells you the subagent models, count and tasks, then proposes acceptance criteria and, once you agree, sets them as the session /goal.",
  "orchestration.goal.on": "🎯 Goal flow: on",
  "orchestration.goal.off": "🎯 Goal flow: off",
  "orchestration.goal.failed":
    "⚠️ The goal was agreed but could not be set.\nReason: {reason}\nSet it manually: /goal {objective}",
  "orchestration.summary.goal_flow": "{state}",
  "orchestration.summary.permissions": "🔐 Permissions: {mode}",
  "orchestration.saved.enabled": "✅ Orchestration enabled.",
  "orchestration.saved.disabled": "⏹ Orchestration disabled.",
  "orchestration.saved.next_session": "It will be applied to the next session in this scope.",
  "orchestration.saved.apply_failed":
    "⚠️ Settings saved, but could not be applied to the current session yet. They will be retried with the next message.",
  "orchestration.error": "🔴 Failed to update orchestration settings.",
  "projects.selected_pinned": "📁 {project}\n📂 {path}",
  "projects.selected_hint": "📋 Session was reset. Use /sessions or /new for this project.",
  "keyboard.variant": "💭 {name}",
  "keyboard.variant_default": "💡 Default",
  "keyboard.updated": "⌨️ Keyboard updated",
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

  "tool.todo.overflow": "*({count} more tasks)*",
  "tool.file_header.write":
    "Write File/Path: {path}\n============================================================\n\n",
  "tool.file_header.edit":
    "Edit File/Path: {path}\n============================================================\n\n",

  "runtime.wizard.ask_token": "Enter Telegram bot token (get it from @BotFather).\n> ",
  "runtime.wizard.ask_language":
    "Select interface language.\nEnter the language number from the list or locale code.\nPress Enter to keep default language: {defaultLocale}\n{options}\n> ",
  "runtime.wizard.language_invalid":
    "Enter a language number from the list or a supported locale code.\n",
  "runtime.wizard.language_selected": "Selected language: {language}\n",
  "runtime.wizard.token_required": "Token is required. Please try again.\n",
  "runtime.wizard.token_invalid":
    "Token looks invalid (expected format <id>:<secret>). Please try again.\n",
  "runtime.wizard.ask_user_id":
    "Enter your Telegram User ID (you can get it from @userinfobot).\n> ",
  "runtime.wizard.user_id_invalid": "Enter a positive integer (> 0).\n",
  "runtime.wizard.ask_api_url":
    "Enter OpenCode API URL (optional).\nPress Enter to use default: {defaultUrl}\n> ",
  "runtime.wizard.ask_server_username":
    "Enter OpenCode server username (optional).\nPress Enter to use default: {defaultUsername}\n> ",
  "runtime.wizard.ask_server_password":
    "Enter OpenCode server password (optional, input hidden).\nPress Enter to skip.\n> ",
  "runtime.wizard.api_url_invalid": "Enter a valid URL (http/https) or press Enter for default.\n",
  "runtime.wizard.start": "OpenCode Telegram Group Topics Bot setup.\n",
  "runtime.wizard.saved": "Configuration saved:\n- {envPath}\n- {settingsPath}\n",
  "runtime.wizard.not_configured_starting":
    "Application is not configured yet. Starting wizard...\n",
  "runtime.wizard.tty_required":
    "Interactive wizard requires a TTY terminal. Run `opencode-telegram-group-topics-bot config` in an interactive shell.",

  "rename.no_session": "⚠️ No active session. Create or select a session first.",
  "rename.prompt": "📝 Enter new title for session:\n\nCurrent: {title}",
  "rename.empty_title": "⚠️ Title cannot be empty.",
  "rename.success": "✅ Session renamed to: {title}",
  "rename.error": "🔴 Failed to rename session.",
  "rename.cancelled": "❌ Rename cancelled.",
  "rename.inactive_callback": "Rename request is inactive",
  "rename.inactive": "⚠️ Rename request is not active. Run /rename again.",
  "rename.blocked.expected_name":
    "⚠️ Enter a new session name as text or tap Cancel in rename message.",
  "rename.blocked.command_not_allowed":
    "⚠️ This command is not available while rename is waiting for a new name.",
  "rename.button.cancel": "❌ Cancel",

  "commands.select": "Choose an OpenCode command:",
  "commands.empty": "📭 No OpenCode commands are available for this project.",
  "commands.fetch_error": "🔴 Failed to load OpenCode commands.",
  "commands.no_description": "No description",
  "commands.select_page": "Choose an OpenCode command ({current}/{total}):",
  "commands.button.execute": "✅ Execute",
  "commands.button.prev_page": "⬅️ Prev",
  "commands.button.next_page": "Next ➡️",
  "commands.button.cancel": "❌ Cancel",
  "commands.confirm":
    "Run {command}? Send a text reply to pass arguments, or tap Execute to run it as-is.",
  "commands.inactive_callback": "This command menu is inactive",
  "commands.cancelled_callback": "Cancelled",
  "commands.execute_callback": "Executing command...",
  "commands.executing": "⚡ Starting OpenCode command\n{command}",
  "commands.arguments_empty": "⚠️ Arguments cannot be empty. Send text or tap Execute.",
  "commands.execute_error": "🔴 Failed to execute OpenCode command.",

  "cmd.description.rename": "Rename current session",
  "cmd.description.goal": "Set, check, pause, resume, or clear the session goal",
  "goal.no_session": "⚠️ No active session. Create or select a session first.",
  "goal.disabled":
    "⚠️ Goal is disabled for server {server}. Set goal.provider in servers.json to enable it.",
  "goal.omo_unavailable":
    "⚠️ Goal provider omo unavailable: OpenCode server has no /goal command yet.",
  "goal.omo_forwarded": "🎯 Forwarding to OpenCode\n{command}",
  "goal.objective_too_long": "⚠️ Goal objective is too long (max {max} characters).",
  "goal.error": "🔴 Goal command failed. Check the bot logs for details.",
  "goal.set":
    "🎯 Goal set and the objective was sent to the agent. It continues automatically until the goal is complete.",
  "goal.queued":
    "🎯 Goal accepted. The agent is busy now, so the goal is queued and will be sent to the agent after its current reply.",
  "goal.no_goal": "ℹ️ No goal set for this session.",
  "goal.cleared": "🗑 Goal cleared.",
  "goal.paused": "⏸ Goal paused.",
  "goal.resumed":
    "▶️ Goal resumed and a continuation was sent to the agent. It continues automatically until the goal is complete.",
  "goal.pinned_message": "🎯 Goal:\n{objective}",
  "goal.state.active": "active",
  "goal.state.paused": "paused",
  "goal.state.blocked": "blocked",
  "goal.state.budget_limited": "budget limited",
  "goal.state.complete": "complete",
  "goal.status_title": "🎯 Goal: {status}",
  "goal.status_reason": "Reason: {reason}",
  "goal.status_usage": "Turns: {turns}, tokens: {tokens}",
  "goal.status_budget": "Token budget: {budget}",
  "goal.status_objective": "Objective:\n{objective}",

  "cli.usage":
    "Usage:\n  opencode-telegram-group-topics-bot [start] [--mode sources|installed]\n  opencode-telegram-group-topics-bot status\n  opencode-telegram-group-topics-bot stop\n  opencode-telegram-group-topics-bot config [--mode sources|installed]\n\nNotes:\n  - No command defaults to `start`\n  - `config` defaults to installed mode unless `--mode sources` is provided",
  "cli.placeholder.status":
    "Command `status` is currently a placeholder. Real status checks will be added in service layer (Phase 5).",
  "cli.placeholder.stop":
    "Command `stop` is currently a placeholder. Real background process stop will be added in service layer (Phase 5).",
  "cli.placeholder.unavailable": "Command is unavailable.",
  "cli.error.prefix": "CLI error: {message}",
  "cli.args.unknown_command": "Unknown command: {value}",
  "cli.args.mode_requires_value": "Option --mode requires a value: sources|installed",
  "cli.args.invalid_mode": "Invalid mode value: {value}. Expected sources|installed",
  "cli.args.unknown_option": "Unknown option: {value}",
  "cli.args.mode_only_start": "Option --mode is supported only for the start and config commands",

  "legacy.models.fetch_error": "🔴 Failed to get models list. Check server status with /status.",
  "legacy.models.empty": "📋 No available models. Configure providers in OpenCode.",
  "legacy.models.header": "📋 Available models:\n\n",
  "legacy.models.no_provider_models": "  ⚠️ No available models\n",
  "legacy.models.env_hint": "💡 To use model in .env:\n",
  "legacy.models.error": "🔴 An error occurred while loading models list.",

  "stt.recognizing": "🎤 Recognizing audio...",
  "stt.recognized": "🎤 Recognized:\n{text}",
  "stt.not_configured":
    "🎤 Voice recognition is not configured.\n\nSet STT_API_URL and STT_API_KEY in .env to enable it.",
  "stt.error": "🔴 Failed to recognize audio: {error}",
  "transcribe.topic_name": "📝 Transcriptions",
  "transcribe.topic_created":
    "📝 <b>Transcriptions</b>\n\nSend an audio, voice, video or document file here and I will transcribe it. Use the buttons under a transcript to clean it up or summarize it.",
  "transcribe.topic_exists": "📝 The transcriptions topic already exists: {link}",
  "transcribe.topic_exists_no_link": "📝 The transcriptions topic already exists.",
  "transcribe.wrong_place": "📝 Run /whisper in the General topic of a configured group.",
  "transcribe.only_files":
    "📝 Send an audio, voice, video or document file here. Text messages are not processed in this topic.",
  "transcribe.too_large": "📝 File is too large ({size} MB). The limit is 20 MB.",
  "transcribe.processing": "📝 Transcribing...",
  "transcribe.error": "🔴 Failed to transcribe the file: {error}",
  "transcribe.empty_result": "📝 No speech detected in the file.",
  "transcribe.expired": "This transcript has expired. Send the file again.",
  "transcribe.button.fix": "✏️ Clean up",
  "transcribe.button.summary": "📋 Summary",
  "transcribe.working": "⏳ Working on it...",
  "transcribe.llm_error": "🔴 Failed to process the transcript: {error}",
  "transcribe.llm_empty": "🔴 The model returned an empty result.",
  "cmd.description.whisper": "Create the transcriptions topic",
  "cmd.description.whisper_book": "Convert a book to an audiobook",
  "book.wrong_place": "🔊 Run /whisper_book in the General topic of a configured forum group.",
  "book.topic_placeholder": "📚 New book",
  "book.default_session_title": "Audiobook",
  "book.topic_created":
    "📚 Created audiobook session: {link}\nSend your book file (EPUB, FB2, TXT, PDF up to 20 MB) there.",
  "book.topic_created_no_link":
    "📚 Created audiobook topic. Open it and send your book file (EPUB, FB2, TXT, PDF up to 20 MB).",
  "book.send_file_prompt":
    "📖 Send your book file here.\nSupported formats: EPUB, FB2, TXT, PDF (up to 20 MB).",
  "book.expecting_document": "📖 Please send a book document file (EPUB, FB2, TXT, PDF).",
  "book.file_too_large": "⚠️ File is too large ({size} MB). Telegram bot limit is 20 MB.",
  "book.unsupported_format": "⚠️ Unsupported format. Supported: EPUB, FB2, TXT, PDF.",
  "book.parsing": "📖 Parsing book...",
  "book.error_unsupported_format": "⚠️ Unsupported book format.",
  "book.error_empty_book": "⚠️ Book contains no readable text.",
  "book.error_parse_failed": "⚠️ Failed to parse the book file.",
  "book.error_generic": "🔴 Book processing error: {error}",
  "book.toc_header": "📑 <b>Table of Contents:</b>",
  "book.no_toc_split":
    "📑 No table of contents found. The book has been split into {count} logical parts (~20–30k characters each).",
  "book.menu.title":
    "🔊 <b>Audiobook setup:</b> {title}\nChapters / parts: {count}\n\nSelect model and voice for synthesis:",
  "book.menu.samples_checking":
    "🎧 Sending voice samples to your private chat: {delivered}/{total} delivered...",
  "book.menu.samples_sent": "🎧 Voice samples sent to your private chat.",
  "book.menu.samples_partial":
    "🎧 Voice samples: {delivered}/{total} delivered, sending continues. Press Samples to retry the missing ones.",
  "book.menu.samples_dm_blocked":
    "⚠️ Could not send samples to DM. Please start the bot in private chat first.",
  "book.button.send_samples": "🎧 Send samples to DM",
  "book.button.retry_samples": "🔁 Retry samples in DM",
  "book.button.start": "▶️ Start",
  "book.button.stop": "⏹ Stop",
  "book.button.next": "▶️ Next chapter",
  "book.button.auto": "⏭ Auto-continue",
  "book.button.retry": "🔁 Retry",
  "book.button.skip": "⏭ Skip chapter",
  "book.status.progress": "🔊 Chapter {current}/{total} «{title}»: part {done}/{subChunks}…",
  "book.status.chapter_ready":
    "✅ Chapter {current}/{total} «{title}» is ready.\nProceed to next chapter «{nextTitle}»?",
  "book.status.completed": "🎉 All chapters of «{title}» have been synthesized!",
  "book.status.stopped": "⏹ Audiobook synthesis stopped.",
  "book.status.failed": "🔴 Error synthesizing chapter {current} «{title}»: {error}",
  "book.status.restarted":
    "🔄 Bot restarted. Press ▶️ to resume «{title}» from chapter {current}.",
  "book.not_your_book": "⚠️ Only the user who initiated this audiobook can control it.",
  "book.project_not_selected": "⚠️ No OpenCode project selected. Select a project first.",
  "book.part_caption": "🔊 {chapter} - part {part}/{total} ({duration})",
  "book.full_caption": "🔊 {chapter} - full chapter ({duration})",
  "book.error.send_failed":
    "Could not send «{title}» to Telegram. Retry to send the missing parts; parts already delivered are not sent again.",
  "book.status.full_too_large":
    "⚠️ The full audio of «{title}» exceeds Telegram's 50 MB limit. The parts above are the complete chapter.",
  "book.busy_hint": "🔊 Audiobook in progress. Use the control buttons below to manage playback.",
  "book.stale": "⚠️ Book session not found or expired.",
  "stt.empty_result": "🎤 No speech detected in the audio message.",

  "commands.download.downloading": "Downloading file...",
  "commands.download.not_found": "File not found",
  "commands.download.not_file": "Path is not a file",
  "commands.download.file_too_large": "File is too large",
  "commands.download.size": "Size",
  "commands.download.modified": "Modified",
  "commands.download.error": "Failed to download file.",

  "mcps.select": "MCP servers:",
  "mcps.empty": "📭 No MCP servers configured.",
  "mcps.fetch_error": "🔴 Failed to load MCP servers.",
  "mcps.toggle_error": "🔴 Failed to toggle MCP server.",
  "mcps.enabling": "Enabling...",
  "mcps.disabling": "Disabling...",
  "mcps.status.connected": "🟢 Connected",
  "mcps.status.disabled": "🔴 Disabled",
  "mcps.status.failed": "⚠️ Failed",
  "mcps.status.needs_auth": "🔒 Needs auth",
  "mcps.status.pending": "⏳ Pending",
  "mcps.detail.title": "Server: {name}",
  "mcps.detail.status": "Status: {status}",
  "mcps.detail.error": "Error: {error}",
  "mcps.button.enable": "🟢 Enable",
  "mcps.button.disable": "🔴 Disable",
  "mcps.button.back": "⬅️ Back",
  "mcps.auth_required": "This server requires authorization and cannot be enabled from the bot.",

  "ls.access_denied": "⛔ Access denied: path is outside the current project",
  "ls.scan_error": "🔴 Cannot list directory",
  "ls.header": "Directory Listing",
  "ls.total": "Total: {count} items",
  "ls.file.header": "File Details",
  "ls.file.download": "📥 Download",
  "ls.file.back": "⬅️ Back",

  "server_monitor.down_title": "🔴 Remote server {server} is down",
  "server_monitor.up_title": "🟢 Remote server {server} is back up",
  "server_monitor.url": "URL: {url}",
  "server_monitor.transition": "Transition: {from} ➔ {to}",
  "server_monitor.failover_header": "🔄 biohacking.biz failover report:",
  "server_monitor.failover_failed": "⚠️ Failover check/switch failed",
  "devops.topic_name": "🛠 DevOps & System Health",
  "devops.card.title": "<b>🛠 DevOps &amp; System Health</b>",
  "devops.card.projects": "Projects: <b>{projects}</b>",
  "devops.card.tasks": "Tasks: <b>{tasks}</b> (blocked: {blocked})",
  "devops.card.watchdog_config": "Watchdog config: {icon}",
  "devops.card.systemd_units": "Systemd units: {units}",
  "devops.card.last_check": "<b>Last watchdog check:</b> {icon}",
  "devops.card.checked_at": "Checked at: {time}",
  "devops.card.processes": "Processes: {checked}, targets: {targets}",
  "devops.card.findings": "<b>Findings:</b>",
  "devops.finding": "• {action}: <code>{kind}</code> pid {pid} ({reasons}){consecutive}",
  "devops.finding.consecutive": " — {count} consecutive checks ({minutes} min)",
  "devops.truncated": "...[truncated]",
  "devops.button.check": "🔍 Check Watchdog",
  "devops.button.sync": "🔄 Sync Tasks",
  "devops.button.report": "📊 View Report",
  "devops.button.refresh": "♻️ Refresh Dashboard",
  "devops.alert.findings_changed": "🚨 <b>Watchdog findings changed</b>\n\n{details}",
  "devops.alert.recovered": "✅ <b>Watchdog recovered</b>: no findings.",
  "devops.command.unavailable": "❌ DevOps integration unavailable.",
  "devops.command.topic_active":
    "🛠 <b>DevOps &amp; System Health</b>\n\nForum topic active (thread ID: <code>{threadId}</code>).\nNew here? Press 📖 Guide. Usual flow: 📋 Status → 🔍 Check → 🔄 Sync (preview, then confirm).",
  "devops.command.topic_failed": "❌ Failed to access DevOps topic.",
  "devops.check.running": "🔍 Running watchdog health check...",
  "devops.check.in_progress": "⏳ A watchdog check is already in progress.",
  "devops.check.failed":
    "❌ Error running watchdog check: {error}\nNext: /devops_status to see whether the CLI is reachable.",
  "devops.sync.running": "🔄 Extracting tasks and previewing the GitHub sync (dry run)...",
  "devops.sync.failed":
    "❌ Error syncing tasks with GitHub: {error}\nNext: check GitHub auth (GH_CONFIG_DIR=/root/.config/gh gh auth status) and retry.",
  "devops.report.running": "📊 Fetching latest operations report...",
  "devops.report.failed": "❌ Error generating DevOps report: {error}",
  "devops.refresh.done": "♻️ Dashboard refreshed.",
  "devops.refresh.failed": "❌ Failed to refresh dashboard.",
  "orchestrator.topic_name": "🧭 Orchestrator",
  "orchestrator.card.header":
    "🧭 Orchestrator · mode: {mode} · autonomy: {autonomy} · every {interval} min · pressure: {pressure}",
  "orchestrator.alert.critical": "🚨 Orchestrator: critical pressure\n{alerts}",
  "orchestrator.button.tick": "🔄 Digest now",
  "orchestrator.button.mode": "🔀 Mode",
  "orchestrator.button.quotas": "📊 Quotas",
  "orchestrator.status":
    "🧭 Orchestrator: {enabled}\nMode: {mode}\nAutonomy: {autonomy}\nInterval: {interval} min\nSession: {session}\nPriorities: {priorities}",
  "orchestrator.unavailable":
    "⚠️ Orchestrator needs a forum chat. Run the command in the group with topics.",
  "orchestrator.disabled": "Orchestrator is off. Enable it with /orchestrator on",
  "orchestrator.on.starting": "⏳ Starting orchestrator: creating topic and session...",
  "orchestrator.on.session_failed":
    "❌ Could not create the orchestrator session. Check that the OpenCode server is running and retry /orchestrator on",
  "orchestrator.on.done":
    "✅ Orchestrator is on. Open the 🧭 Orchestrator topic. Next: /orchestrator mode auto for proactive mode, /orchestrator prio <project> high to set priorities.",
  "orchestrator.off.done":
    "Orchestrator stopped. The topic and session are kept; /orchestrator on resumes it.",
  "orchestrator.mode.usage":
    "Usage: /orchestrator mode manual|auto\nmanual: digest only on request or critical alerts\nauto: the orchestrator is prompted whenever the situation changes",
  "orchestrator.mode.set": "✅ Mode: {mode}",
  "orchestrator.autonomy.usage":
    "Usage: /orchestrator autonomy propose|autonomous\npropose: only proposals, you confirm\nautonomous: you explicitly allow it to act within its scope",
  "orchestrator.autonomy.set": "✅ Autonomy: {autonomy}",
  "orchestrator.interval.invalid": "Usage: /orchestrator interval <minutes>, from {min} to {max}",
  "orchestrator.interval.set": "✅ Check interval: {minutes} min",
  "orchestrator.prio.usage": "Usage: /orchestrator prio <project> high|normal|low|paused|clear",
  "orchestrator.prio.set": "✅ Priority of {project}: {level}",
  "orchestrator.prio.cleared": "✅ Priority of {project} cleared",
  "orchestrator.tick.started": "⏳ Collecting the digest...",
  "orchestrator.quotas_hint": "Details: /quotas",
  "orchestrator.unknown": "Unknown subcommand: {subcommand}. See /orchestrator help",
  "orchestrator.failed": "❌ Orchestrator command failed. See the bot log.",
  "orchestrator.guide": [
    "🧭 Orchestrator: one topic that watches all projects, provider quotas and priorities.",
    "",
    "Order of steps:",
    "1. /orchestrator on: creates the topic and its session, sends the first digest",
    "2. /orchestrator prio <project> high|normal|low|paused|clear: set project priorities",
    "3. /orchestrator mode manual|auto: auto prompts the orchestrator on every change",
    "4. /orchestrator autonomy propose|autonomous: propose = you confirm every action",
    "5. /orchestrator interval <minutes>: how often the digest is collected (5-1440)",
    "",
    "Also: /orchestrator tick (digest now), /orchestrator status, /orchestrator off",
    "Talk to the orchestrator in its topic. Quota details: /quotas.",
  ].join("\n"),
  "cmd.description.devops_guide": "DevOps: where to start and step order",
  "cmd.description.devops_status": "DevOps: inventory, GitHub sync and timers status",
  "cmd.description.devops_discover": "DevOps: rediscover OpenCode projects and repos",
  "cmd.description.devops_tasks": "DevOps: extract tasks from OpenCode sessions",
  "devops.card.github":
    "GitHub: active tasks <b>{active}</b>, tracked issues <b>{tracked}</b>, last sync {lastSync}",
  "devops.card.boards": "Boards: {url}",
  "devops.button.status": "📋 Status",
  "devops.button.discover": "🗂 Projects",
  "devops.button.tasks": "📝 Tasks",
  "devops.button.guide": "📖 Guide",
  "devops.button.sync_live": "✅ Push to GitHub",
  "devops.more": "… and {count} more",
  "devops.guide":
    "📖 <b>DevOps: how to use</b>\n\n<b>Runs on its own (systemd):</b>\n• watchdog every 2 min — process health, incidents go to GitHub issues;\n• sync every 30 min — discover → tasks → GitHub issues + boards.\nThe bot runs a live watchdog check every 10 min, reflects the real watchdog journal, and posts here only when findings change.\n\nActions: <i>log</i> — first/early check; <i>degraded</i> — 2 consecutive checks; <i>restart_blocked</i> — 3+ checks, auto-restart disabled; <i>restart</i>/<i>restart_failed</i>/<i>restart_skipped</i> — restart performed/failed/skipped.\n\n<b>Where to start:</b>\n1. /devops_status (📋) — what is set up and what is missing.\n2. /devops_check (🔍) — process health right now.\n3. /devops_discover (🗂) — refresh the project list after adding a repo.\n4. /devops_tasks (📝) — collect tasks from OpenCode sessions.\n5. /devops_sync (🔄) — preview what goes to GitHub, then press ✅ to push.\n6. /devops_report (📊) — summary with active tasks and links.\n\n<b>What gets synced:</b> only active tasks (todo / in progress) of main sessions in projects with a GitHub remote. Finished tasks close their existing issues. Each repo gets the board «OC: &lt;repo&gt;», all tasks also land on «OC: Priorities».",
  "devops.check.healthy_details":
    "✅ All watched processes are healthy (processes: {checked}, targets: {targets}).\nNext: /devops_sync (🔄) or /devops_report (📊).",
  "devops.check.findings_details":
    "⚠️ Watchdog findings: {count}\n{findings}\n\nLive findings from the watchdog journal. <i>log</i> — first/early check; <i>degraded</i> — 2 consecutive checks; <i>restart_blocked</i> — 3+ checks, auto-restart disabled; <i>restart</i>/<i>restart_failed</i>/<i>restart_skipped</i> — restart performed/failed/skipped.\nNext: inspect the process, or loosen thresholds in config/watchdog.json if this is expected.",
  "devops.status.summary":
    "📋 <b>DevOps status</b>\nProjects: <b>{projects}</b>\nTasks: <b>{tasks}</b> (active: {active}, blocked: {blocked})\nTracked GitHub issues: {tracked}\nLast live sync: {lastSync}\nSystemd units: {units}\nBoards: {boards}\n\n<b>Next:</b>\n{next}",
  "devops.status.hint_units":
    "• Some systemd units are missing — run «bin/opencode-devops» install steps from its README.",
  "devops.status.hint_discover": "• No projects yet — press 🗂 Projects.",
  "devops.status.hint_tasks": "• No tasks yet — press 📝 Tasks.",
  "devops.status.hint_sync": "• Nothing pushed to GitHub yet — press 🔄 Sync.",
  "devops.status.hint_ok":
    "• Everything is set up. Timers keep GitHub in sync; use 🔍 Check or 📊 Report when needed.",
  "devops.status.failed": "❌ Failed to read DevOps status: {error}",
  "devops.discover.running": "🗂 Discovering OpenCode projects and their GitHub remotes...",
  "devops.discover.done":
    "🗂 <b>Projects discovered: {projects}</b>\nWith a GitHub repo: {withRepo}, without: {withoutRepo}\n\nProjects without a repo are not synced; add a GitHub remote to include them.\nNext: /devops_tasks (📝).",
  "devops.discover.failed": "❌ Project discovery failed: {error}",
  "devops.tasks.running": "📝 Extracting tasks from OpenCode sessions...",
  "devops.tasks.done":
    "📝 <b>Tasks extracted: {count}</b>\nBy status: {byStatus}\nWithout a GitHub repo: {withoutRepo}\n\nNext: /devops_sync (🔄) to preview what goes to GitHub.",
  "devops.tasks.failed": "❌ Task extraction failed: {error}",
  "devops.sync.preview_title": "<b>GitHub sync preview (dry run)</b>",
  "devops.sync.live_title": "<b>GitHub sync done</b>",
  "devops.sync.live_running": "🚀 Pushing tasks to GitHub issues and boards...",
  "devops.sync.extracted": "Extracted tasks: {extracted}",
  "devops.sync.counts":
    "Create: {created} | update: {updated} | unchanged: {unchanged} | skip: {skipped} | errors: {errors}",
  "devops.sync.boards": "Boards: {boards}",
  "devops.sync.issues_disabled":
    "⚠️ Issues are disabled in: {repos} — enable them in the repo settings to sync these tasks.",
  "devops.sync.error_lines": "Errors:",
  "devops.sync.next_confirm":
    "Next: press ✅ Push to GitHub to apply, or wait for the 30-min timer.",
  "devops.sync.next_nothing":
    "Nothing new to push. Skipped = finished tasks or projects without a GitHub repo.",
  "devops.sync.next_live":
    "Next: open the boards on GitHub; /devops_report (📊) lists active tasks with links.",
  "devops.report.next":
    "Next: /devops_sync (🔄) for tasks not on GitHub yet, /devops_check (🔍) for process health.",
  "quotas.title": "<b>📊 Provider quotas (used)</b>",
  "quotas.usage_title": "<b>📈 Usage</b> · {window}",
  "quotas.totals":
    "Fresh <b>{total}</b> tokens (in {input} · out {output}) · cache {cache} · {messages} msgs{quota}",
  "quotas.by_model_title": "<b>By model</b>",
  "quotas.model_line":
    "• <code>{provider}/{model}</code> — <b>{total}</b> · {messages} msgs{quota}",
  "quotas.quota_flag": " · ⚠ {count} quota hits",
  "quotas.by_project_title": "<b>By project</b>",
  "quotas.project_line": "• {project} — <b>{total}</b> · {messages} msgs",
  "quotas.cliproxy_disabled":
    "Provider quotas are disabled. Set CLIPROXY_MANAGEMENT_KEY (and optionally CLIPROXY_MANAGEMENT_URL) in the bot .env to enable them.",
  "quotas.providers_rejected": "Provider quotas unavailable: management key rejected by CLIProxy.",
  "quotas.providers_unreachable":
    "Provider quotas unavailable right now. Details are in the bot log.",
  "quotas.providers_none": "No connected providers with live quotas.",
  "quotas.provider_header": "<b>{icon}{provider}</b>{plan}{accounts}",
  "quotas.provider_unavailable_line": "<b>⚠️ {provider}</b> — quota unavailable",
  "quotas.plan": " ({plan})",
  "quotas.accounts_count": " · {count} acc.",
  "quotas.window_line": "<code>{label} {bar} {used}%</code>{reset}",
  "quotas.window_reset": " · resets in {duration}",
  "quotas.window_note": "{label}: {note}",
  "quotas.duration_days": "{count}d",
  "quotas.duration_hours": "{count}h",
  "quotas.duration_minutes": "{count}m",
  "quotas.duration_now": "now",
  "quotas.empty": "No token usage in this window.",
  "quotas.truncated": "...[truncated]",
  "quotas.invalid_window": "Usage: /quotas [30m | 1h | 24h | 7d]",
  "quotas.failed": "❌ Could not build the quota report. Details are in the bot log.",
  "quotas.button.window": "{window}",
  "quotas.button.refresh": "♻️ Refresh",
} as const;

export type I18nKey = keyof typeof en;
export type I18nDictionary = Record<I18nKey, string>;
