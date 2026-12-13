# OpenCode Telegram Bridge

## Assistant completion delivery recovery

Accepted prompt origins and assistant-message delivery checkpoints are persisted in `settings.json` and scoped by OpenCode server, session, and assistant message ID. Telegram acknowledgements are recorded per response chunk; text delivery is the durable delivered boundary, while optional TTS is best-effort and does not change text-delivery state. A reconnect retries retryable deliveries with a finite per-chunk attempt cap, including ambiguous outcomes; this explicitly accepts duplicate risk because Telegram sends and local settings writes are not transactional. Recovery scans OpenCode history through a bounded cursor-based search and preserves missing/out-of-window records as unresolved for a repeat scan; it never silently treats a failed lookup as delivered. Origin and delivery histories use bounded deterministic retention: only delivered records may be evicted, and capacity is rejected rather than dropping retryable state or active origins.

Telegram bot client for OpenCode that lets you run and monitor coding tasks on your local machine from Telegram.

This fork extends the original single-chat bot with thread-scoped group workflows: the General topic acts as the control lane, and each created topic can host its own OpenCode session.

Fork maintenance notes live in [`FORK_SYNC.md`](./FORK_SYNC.md).

## Concept

The app works as a bridge between Telegram and a locally running OpenCode server:

- You send prompts from Telegram
- The bot forwards them to OpenCode
- The app listens to OpenCode SSE events
- Results are aggregated and sent back in Telegram-friendly format

No public inbound ports are required for normal usage.

## Target Usage Scenario

1. The user works on a project locally with OpenCode (Desktop/TUI).
2. They finish the local session and leave the computer.
3. Later, while away, they run this bridge service and connect via Telegram.
4. In a forum-enabled supergroup, they use the General topic to manage projects and create new session topics.
5. Each session topic becomes an independent coding lane with its own session, status, and pinned updates.
6. They send coding tasks and receive periodic progress updates.
7. They receive completed assistant responses in chat and continue the workflow asynchronously.

## Functional Requirements

### OpenCode server management

- Check OpenCode server status (running / not running)
- Start OpenCode server from the app (`opencode serve`)
- Stop OpenCode server from the app

### Project management

- Fetch available projects from OpenCode API (name + path)
- Select and switch projects
- Persist selected project between restarts (`settings.json`)

### Session management

- Fetch last N sessions (name + date)
- Select and attach to an existing session
- Create a new session
- Use OpenCode-generated session title (based on conversation)

### Task handling

- Send text prompts to OpenCode
- Accept voice/audio messages, transcribe via Whisper-compatible STT API, and forward recognized text as prompts
- Confirmed media transcription is available only when MCP tool discovery advertises the exact serialized `confirmed_large_max_bytes: 1073741824` capability. It is fail-closed at 1 GiB actual downloaded bytes and admits only one confirmed large-media job at a time, bounding aggregate source bytes. Unknown declared sizes begin with a finite 64 MiB in-process reservation. Confirmation tokens expire after 15 minutes, and interrupted or unbound prompts are disabled/removed where possible. Audio is transcribed sequentially in chunks of at most 570 seconds with up to five seconds of overlap; only matching text boundaries are deduplicated, while unmatched text is preserved. Oversized encoded chunks fail rather than being silently truncated.
- Optionally send a TTS audio file of the final assistant reply in addition to text when `/tts` is enabled globally
- Interrupt current task (ESC equivalent)
- Handle OpenCode questions with inline options and custom text answers
- Send selected/custom answers back to OpenCode (`question.reply`)
- Handle permission requests interactively (`allow once` / `always` / `reject`)

### Result delivery

- Send each completed assistant response after completion signal from SSE
- [x] Append a compact provider-free footer to every completed assistant response with the agent, observed model IDs, elapsed time, and root usage on the first line, and subagents on a second line only when present
- Optionally attach a TTS audio file for completed replies when `/tts` is enabled globally
- Do not expose raw chain-of-thought; send a lightweight thinking indicator instead
- Split long responses into multiple Telegram messages
- Send code updates as files (size-limited)

### Session status in chat

- Keep a pinned status message in the chat
- Show session title, project, model, context usage, and changed files
- Auto-update status from SSE and tool events
- Preserve pinned message ID across bot restarts

### Security

- Whitelist by Telegram user ID (single-user mode)
- The host stack config `/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf` enables one `ocv2-bot` supervised process (no replica setting); its PID is tracked at `/run/opencode-stack/ocv2-bot.pid`. Audiobook merge concurrency is guarded in-process and assumes this single-instance runtime.
- Ignore messages from non-authorized users

### Configuration

- Telegram bot token
- Allowed Telegram user ID
- Default model provider and model ID
- Selected project persisted in `settings.json`
- Configurable sessions list size (default: 10)
- Configurable bot locale
- Configurable visibility for service messages (thinking/tool calls)
- Configurable max code file size in KB (default: 100)
- Optional STT settings for voice transcription (`STT_API_URL`, `STT_API_KEY`, `STT_LANGUAGE`; `STT_MODEL` is a deprecated fallback, the model is chosen with `/whisper_model`)
- `/whisper_model` (General topic only): choose the STT model (`small` by default, `medium`, `large-v3-turbo`); defaults are prewarm off and idle TTL 100 minutes. Apply, prewarm and idle TTL are not active yet: the menu says so and Apply is hidden until the whisper-stt service supports it
- Optional TTS credentials for global audio replies (`TTS_API_URL`, `TTS_API_KEY`, `TTS_MODEL`, `TTS_VOICE`); reply behavior is toggled with `/tts`

## Current Product Scope

### Bot commands

Current command set:

- [x] `/status` - server, project, and session status
- [x] `/new` - create a new session
- [x] `/end` - archive the current topic session and delete its Telegram topic
- [x] `/abort` - stop the current task
- [x] `/sessions` - show and switch recent sessions; in General with a selected project lists that project's sessions across its worktrees, with the period picker (now, last 1h, last 3h, last 24h) as buttons; in General without a selected project offers periods across all projects on current server, excluding archived sessions; project topics stay locked to their bound session
- [x] `/subagents` - list child sessions with task and model; active children open live topic views, completed children show history
- [x] `/projects` - show and switch projects
- [x] `/open` - add and select a project by browsing allowed directories; create a folder by typing its name; set a per-project topic tag (`<tag>: <session title>`) for new or new and existing sessions
- [x] `/ls` - interactive file browser for the current project directory
- [x] `/rename` - rename current session
- [x] `/goal` - show, set, pause, resume, or clear the current session goal; the continuation loop is provided by a per-server goal provider (`openchamber` or `omo`) configured in `servers.json`, default `off`
- [x] `/commands` - browse and run custom commands (plus built-ins like `init` and `review`)
- [x] `/mcps` - browse and toggle MCP servers
- [x] `/task` - create a scheduled task for the current project
- [x] `/tasklist` - list and delete scheduled tasks for the current project
- [x] `/opencode_start` - start local OpenCode server
- [x] `/opencode_stop` - stop local OpenCode server
- [x] `/whisper` - create a Transcribe forum topic (once) where audio, voice, video, and document files are transcribed; transcript buttons for clean-up and summary via one-shot LLM calls
- [x] Transcribe files up to 512 MiB through the local MCP Telegram downloader when they exceed the Bot API 20 MiB limit; the bot discovers `media_download_start` and `media_download_status` through standard MCP discovery, polls with bounded backoff, and consumes paths only after completion and under the configured trusted root. The server owns the shared queue (two active, 20 waiting), job/artifact cleanup after 24 hours, and artifacts; clients must share the server's filesystem and must migrate before the breaking removal of synchronous `media_download`. There are no cancel/delete tools. Google STT remains limited to 14 MiB and 10 minutes.
- [x] Confirmed large-media requests are persisted in SQLite and atomically claimed once; interrupted claims fail closed on process restart rather than retrying a potentially duplicated MCP download. Unknown-size MCP media requires confirmation and uses a finite 64 MiB initial in-process reservation; admission remains one active confirmed job. The 1 GiB opt-in is enabled only when MCP tool discovery describes the exact serialized maximum-size contract; other servers remain capped at 512 MiB.
- [x] `/help` - show command help

Model, agent, variant, and context actions are available from the persistent bottom keyboard.

Text messages (non-commands) are treated as prompts for OpenCode only when no blocking interaction is active. Voice/audio messages are transcribed and then sent as prompts when STT is configured. When `/tts` is enabled globally, completed assistant replies also include a generated audio file if TTS is configured.

Interaction routing rules:

- Only one interactive flow can be active at a time (inline menu, permission, question, rename, commands, skills, mcps, scheduled task creation)
- While an interaction is active, unrelated input is blocked with a contextual hint
- Allowed utility commands during active interactions: `/help`, `/status`, `/abort`
- Unknown slash commands return an explicit fallback message
- Interaction flows do not expire automatically and wait for explicit completion (`answer`, `cancel`, `/abort`, reset/cleanup)

Model picker behavior:

- Uses OpenCode local model state (`favorite` + `recent`)
- Favorites are shown first, recent models are shown after favorites
- Models already present in favorites are not duplicated in recent
- Default configured model (`OPENCODE_MODEL_PROVIDER` + `OPENCODE_MODEL_ID`) is treated as favorite

### Main features already implemented

- [x] OpenCode server control and health checks via bot commands
- [x] Project management (list/switch) with inline menus
- [x] Session management (list/switch/create) with inline menus
- [x] Group-threaded workflow with General control topic plus per-session forum topics
- [x] Prompt execution through OpenCode with SSE-based event handling
- [x] Live assistant response streaming with thread-aware Telegram edits and fallback completion delivery
- [x] Subagent work status cards routed back into the parent topic thread
- [x] Interactive question and permission flows (buttons + custom text answers)
- [x] Single-active interaction routing with contextual blocking and cleanup recovery
- [x] Pinned status updates (session, project, model, context usage, changed files)
- [x] Topic binding ledger (`topic-ledger.jsonl` next to `settings.json`): append-only, fsync'd journal of bind/rebind/unbind/migrate/restore events
- [x] Startup reconcile of topic bindings against the ledger; a binding that was lost but whose session is still alive is restored and journaled as `restored`
- [x] Unbound topic replies: an intentional unbind (`/end`, `/new`, sanitize drop, removed session) gets the `topic.unbound` hint; a session moved to another topic gets `topic.moved_away` with the destination thread number; a topic with no ledger entry stays silent
- [x] Offline prompt queue (`offline-prompt-queue.json` next to `settings.json`): when OpenCode is unreachable (connect/transport errors, HTTP 502/503/504), a topic text prompt is saved instead of lost, with one alert per topic (queued counter) and one in General per outage; recovery is confirmed by repeated `server.info` probes, then each topic gets one "Send / Discard" question; attachments and voice in lost topics are not saved (the user is told so); limits L-24…L-32 are pending user approval
- [x] Session cost tracking in scoped pinned messages
- [x] Model and agent selection from Telegram (favorites first, recent next, no duplicates)
- [x] Context/variant controls from Telegram keyboard
- [x] Scheduled tasks with dedicated per-project scheduled topics in forum groups
- [x] Sending code blocks as files when needed
- [x] Configurable batching of service messages (thinking + tool updates): recommended `>=2` sec for Telegram rate limits; `0` = immediate
- [x] Configurable service message visibility via env flags (`HIDE_THINKING_MESSAGES`, `HIDE_TOOL_CALL_MESSAGES`)
- [x] Voice/audio transcription via Whisper-compatible APIs (OpenAI/Groq/Together and compatible providers)
- [x] Optional Google speech-to-text (`gemini-3.5-transcribe`, inline audio) selectable in `/whisper_model` (Provider → Google); local stays the default
- [x] Transcription topic (`/whisper`): transcripts posted in a dedicated topic, with clean-up and summary buttons running in temporary OpenCode sessions (`TRANSCRIBE_DIRECTORY`)
- [x] Optional global audio replies with `/tts` via OpenAI-compatible APIs
- [x] `/tts` wizard card: on/off, TTS service, Gemini model (incl. 3.x Interactions API) and voice selection stored in `settings.json`
- [x] On-demand Piper service start by the bot (`TTS_PIPER_START_CMD`), exits when idle
- [x] Local offline TTS provider (`TTS_PROVIDER=piper`) backed by `tts-local/piper_server.py` (voice resident while `/tts` is on, unloaded on idle otherwise)
- [x] Single-user security model (allowed Telegram user ID)
- [x] Persistent bot settings (`settings.json`) between restarts
- [x] Localization structure via dedicated i18n files
- [x] Interactive project file browsing and file download from Telegram (`/ls`)
- [x] MCP server browsing and toggle from Telegram (`/mcps`)
- [x] DevOps & System Health integration with `/var/opt/opencode-devops`:
  - Dedicated forum topic (`🛠 DevOps & System Health`) with live pinned status card
  - Periodic background watchdog check (default 10m) with alert and recovery notifications
  - Interactive bot commands covering every CLI step (`/devops`, `/devops_guide`, `/devops_status`,
    `/devops_check`, `/devops_discover`, `/devops_tasks`, `/devops_sync`, `/devops_report`); each
    reply explains the result and suggests the next step
  - Interactive inline keyboard with quick actions (Check, Status, Projects, Tasks, Sync, Report,
    Guide, Refresh)
  - GitHub sync preview with an explicit "Push to GitHub" confirmation (issues + `OC: <repo>` and
    `OC: Priorities` project boards); the periodic sync runs from the `opencode-devops-sync` timer
  - Watchdog scheduler starts at boot from the remembered DevOps chat (no `/devops` needed)
  - Manual quota triage: a quota-exhausted session gets an alert with model buttons; a press (only by
    the configured actor, in the DevOps topic, on that exact message, once, within 15 minutes) switches
    the session model and queues a continuation. Nothing is switched automatically
  - Manual PTY alert: a root session with a running PTY started with `notifyOnExit` (confirmed by the
    PTY plugin's minimal snapshot via `triage pty-candidates`) gets an alert with one "Wake session"
    button under the same scope rules; a press queues a wake prompt that forbids duplicates and
    restarts. No snapshot (stale, missing, malformed) means no alert; no PTY auto-restart
- [x] Quotas & usage report (`/quotas [30m|1h|24h|7d]`, default 24h):
  - Token usage read-only from the OpenCode DB, by provider/model and by project, with totals
  - Provider quota hits (`provider.quota` errors) per model with last time and message
  - Optional CLIProxy account state (per provider: active / unavailable / disabled, unavailable
    accounts with retry time); shown only when `CLIPROXY_MANAGEMENT_KEY` is set
  - Inline window buttons (1h / 24h / 7d) and refresh that edit the report in place
  - Live provider quota windows for active CLIProxy accounts (claude 5h/7d, codex 5h/7d + credits,
    antigravity per model, gemini, kimi, xai); providers without a loaded or enabled account are
    listed explicitly instead of being skipped
- [x] Global orchestrator topic (`/orchestrator on|off|mode|autonomy|interval|prio|tick|status`):
  - One "Orchestrator" forum topic bound to its own OpenCode session, with a pinned digest card
  - Deterministic digest (provider quota pressure, token share per project, DevOps state,
    operator priorities); the LLM only interprets it and proposes actions
  - `manual` mode: digest on request, alert on critical pressure; `auto` mode: the session is
    prompted whenever the digest signature changes
  - Autonomy `propose` (operator confirms) or `autonomous` (explicitly granted by the operator)
  - Starts at boot when enabled; the optional working directory is `ORCHESTRATOR_DIRECTORY`

## Current Task List

Open tasks for upcoming iterations:

- [x] Display MCP servers, formatters, and plugins in bot status/details
- [x] Configure visibility level for thinking and intermediate steps
- [x] Add server crash notifications in Telegram
- [x] Add periodic health checks and optional auto-restart for OpenCode server (hourly remote server health monitoring and failover transition reports)
- [x] Improve Telegram-compatible message formatting for richer outputs
- [x] Support sending photos from Telegram to OpenCode (screenshots, images)
- [x] Support sending PDF documents from Telegram to OpenCode
- [x] Support sending text files from Telegram to OpenCode (code, configs, etc.)
- [x] Accept arbitrary files (archives, office docs, video, etc.) from Telegram: saved into the bot upload folder (per project, default) or the project upload folder (`TELEGRAM_UPLOAD_STORAGE`) and passed to the agent by path
- [x] Add scheduled tasks
- [ ] Provide a Docker image and basic container deployment guide
- [x] Add voice transcription
- [x] Multi-server OpenCode registry support with legacy config fallback
- [x] Remote server soft-disable, SSH failure backoff, and automatic availability recovery
- [x] Config-driven process status validation and stack supervisor metrics
- [x] Scoped routing for multi-server projects, sessions, and events
- [x] Staging/Prod stage policies and confirmation gates
- [x] Document Windows/Linux OS-managed SSH reverse-tunnel startup and recovery options for a home OpenCode server behind NAT (guidance only; runtime remains environment-specific and unverified)
- [ ] Add one-minute remote API monitoring with exponential DOWN reminders capped at 12 hours and per-incident mute button; always notify on recovery
- [ ] Bot-managed tunnel lifecycle, automated restricted-account provisioning, and production SSH policy/runtime verification
- [x] Orchestration mode per scope (orchestrator system prompt, subagent model, permission presets)
- [x] Pin the selected project (name + worktree path) in General

## Possible Improvements

Optional or longer-term enhancements:

- [x] Create new OpenCode projects directly from Telegram (`/open` → create folder with a typed name)
- [x] Add project file browsing helpers (for example, `ls` and `open` flows)
- [ ] Improve support for git worktree-based workflows
