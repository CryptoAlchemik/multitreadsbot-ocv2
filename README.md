# OpenCode Telegram Group Topics Bot

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

Languages: English (`en`), Deutsch (`de`), Espanol (`es`), Francais (`fr`), Russkiy (`ru`), [Jian ti Zhong wen (`zh-CN` 中文说明)](./README.zh-CN.md)

A Telegram bot for [OpenCode](https://opencode.ai) that turns one Telegram supergroup into a multi-session mobile workspace.

This project is a fork of the original single-chat bot: [grinev/opencode-telegram-bot](https://github.com/grinev/opencode-telegram-bot) by Ruslan Grinev.

- Use the upstream project if you want the simpler single-chat workflow.
- Use this fork if you want one **General** control topic plus dedicated forum topics for parallel OpenCode sessions.

No inbound ports are required on the host running the bot. The bot communicates with OpenCode servers (local or remote authenticated public APIs) and the Telegram Bot API.

You can run many session topics in parallel inside one group, and many groups in parallel across different projects.

Platforms: macOS, Windows, Linux

Fork sync notes: [`FORK_SYNC.md`](./FORK_SYNC.md)

<p align="center">
  <img src="assets/screencast.gif" width="45%" alt="OpenCode Telegram Group Topics Bot screencast" />
</p>

## At a Glance

- One Telegram group usually maps to one repo / project workspace.
- The **General** topic is the control lane for `/projects`, `/sessions`, `/new`, and status checks.
- Each new OpenCode session gets its own forum topic.
- Each topic keeps its own session, model, agent, and pinned status state.
- Optional TTS replies can be toggled globally with `/tts` and persist across restarts.
- Subagent child-session work is summarized back into the parent topic as live status cards.
- Multiple topics can run at the same time, and multiple groups can be active at the same time.
- Each control or session scope keeps its selected OpenCode server, so one bot can route work across local and remote stacks.
- DMs are for light control/status usage, not the main multi-session workflow.

## Quick Start

### 1. Prerequisites

- Install **Node.js 20+**
- Install **OpenCode** from [opencode.ai](https://opencode.ai) or [GitHub](https://github.com/sst/opencode)
- Create a Telegram bot with [@BotFather](https://t.me/BotFather)
- Get your Telegram numeric user ID from [@userinfobot](https://t.me/userinfobot)

### 2. Create and Prepare the Telegram Group

1. Create a new Telegram **supergroup** for one OpenCode project/repository.
2. Add your bot to that group.
3. Make the bot an admin with permission to **Manage Topics**.
4. Enable **Topics** in the group settings.
5. In [@BotFather](https://t.me/BotFather), run `/setprivacy` for the bot and choose **Disable**.
6. Keep the default **General** topic - that is the control lane.

### 3. Start OpenCode

Run OpenCode on the machine where the bot will live:

```bash
opencode serve
```

Default API URL: `http://localhost:4096`

### 4. Install the Bot

#### Option A: `npx`

```bash
npx opencode-telegram-group-topics-bot
```

#### Option B: Global install

```bash
npm install -g opencode-telegram-group-topics-bot
opencode-telegram-group-topics-bot config
opencode-telegram-group-topics-bot start
```

#### Option C: Run from source

```bash
git clone https://github.com/shanekunz/opencode-telegram-group-topics-bot.git
cd opencode-telegram-group-topics-bot
npm install
npm run build
node dist/cli.js config --mode sources
npm run dev
```

`dist/cli.js` is the compiled CLI entrypoint produced by `npm run build`.

### 5. Complete the Setup Wizard

The wizard asks for:

- interface language
- Telegram bot token
- allowed Telegram user ID
- OpenCode API URL
- optional OpenCode server username/password

### 6. First-Time Verification

1. Open a DM with your bot and run `/start`.
2. Confirm the bot replies.
3. Open your Telegram group and run `/start` in **General**.
4. Run `/status` and confirm the bot can reach OpenCode.
5. Run `/projects` in **General** and pick the repo for this group.
6. Run `/new` in **General** to create a session topic.
7. Open the new topic and send a prompt.

If that works, your group workspace is ready.

## Daily Workflow

1. Start OpenCode with `opencode serve`
2. Start the bot
3. Open the Telegram group and go to **General**
4. Use `/projects` to confirm the selected repo
5. Use `/new` to create a new session topic
6. Work inside the topic thread
7. Use `/sessions` in **General** to revisit older session lanes

## Parallel Workloads and Telegram Rate Limits

- This fork is designed for parallel work: many topic threads in one group, and many groups across projects.
- Telegram enforces message rate limits, especially when many topics are receiving updates at once.
- The bot handles those limits gracefully and slows or staggers Telegram updates when needed.
- Your OpenCode sessions continue running even if Telegram updates become less frequent.
- In heavy parallel usage, expect less real-time chatter per topic, but not lost OpenCode work.

## Commands

| Command                             | Description                                                     |
| ----------------------------------- | --------------------------------------------------------------- |
| `/status`                           | Server health, stack services, project, session, and model info |
| `/servers`                          | List and select the active OpenCode server                      |
| `/server_del SSH_ALIAS`              | Soft-disable a remote server and hide it from `/servers`        |
| `/new`                              | Create a new session topic                                      |
| `/end`                              | Archive the current session and delete its topic                |
| `/abort`                            | Abort the current task                                          |
| `/sessions`                         | Browse and switch sessions; in General, filter recent sessions by activity period on the selected server |
| `/subagents`                        | In a session topic, list child sessions with their task and model; active children can be opened and completed children reviewed |
| `/projects`                         | Switch between OpenCode projects                                |
| `/tts`                              | Audio replies card: on/off, TTS service, model and voice        |
| `/toolview`                         | Per-topic tool output mode: on / short / off                    |
| `/rename`                           | Rename the current session                                      |
| `/goal [pause\|resume\|clear\|OBJECTIVE]` | Show, set, pause, resume, or clear the current session goal |
| `/commands`                         | Browse and run custom commands                                  |
| `/task`                             | Create a scheduled task for the current project                 |
| `/tasklist`                         | List and delete scheduled tasks for the current project         |
| `/opencode_start`                   | Start the selected server's stack                               |
| `/opencode_stop`                    | Stop the selected server's stack                                |
| `/opencode_restart`                 | Restart the selected server's stack                             |
| `/server <alias|ip>`                | Onboard a new server through the restore wizard                 |
| `/service start\|stop\|restart NAME` | Control one named service on the selected stack                 |
| `/remote_se`                        | Create a scoped session topic in another forum supergroup       |
| `/devops`                           | Open or create the dedicated DevOps topic and show dashboard    |
| `/devops_check`                     | Trigger an immediate watchdog & dynamic model health check      |
| `/devops_status`                    | Show stack health, active tasks, and sync status                |
| `/devops_sync`                      | Preview and trigger GitHub task & issue synchronization         |
| `/devops_report`                    | Generate and display 24h operational report                     |
| `/help`                             | Show available commands                                         |

Any normal text message in a session topic is treated as a prompt when no blocking interaction is active.

`/server <alias|ip>` starts guided onboarding for a new server. If the value is an existing SSH alias, the bot uses it directly; otherwise it prompts for the server IP and SSH key path before launching the restore wizard. The alias is passed to the recovery scripts for backup naming and generated metadata. `/servers` remains the separate command for choosing the active OpenCode server scope used by status, lifecycle, service, project, and session commands. `restore` is not a `/server` subcommand; if you run `/server restore`, `restore` is treated as the server alias.

## Server Onboarding

Use `/server <alias|ip>` to add a new OpenCode stack host from Telegram. The bot keeps the chat UX small: it asks for an SSH alias or IP/key, shows the restore component checkbox menu, lets you toggle Git sync, asks whether the remote Telegram bot should be disabled or configured with a new token, and streams restore progress back to the chat.

Restore execution is delegated to the external `opencode-stack-backup` kit. The bot's `OnboardingKitProvider` runs `server-restore-wizard.mjs --jsonl-stdout --yes` on the target host and parses JSONL events for progress updates. Component detection, config archive selection or credential prompting, restore preview, pre-restore backup creation, removal of deselected installed components, and final restore report generation stay inside the restore kit; the bot does not duplicate that logic.

Use `/end` from inside a dedicated session topic when the work in that lane is finished. The bot archives the OpenCode session, posts a final status in the General topic so agentmemory processing is visible, and then deletes the Telegram topic. The bot must be an admin with permission to manage/delete topics; if Telegram refuses deletion, the session remains archived and the General topic receives a warning for manual cleanup.

## Orchestration Mode

The bot provides a dedicated **Orchestration** mode (configured via the inline keyboard menu in the **General** topic or inside individual forum session topics).

When Orchestration is active:

- **Strict Role Separation**: The main session agent operates strictly as an orchestrator/coordinator. Its sole responsibility is decomposing complex tasks, planning workflows, delegating subtasks to child subagents, and synthesizing the final answer for the user.
- **Strict Prohibitions**:
  - **No Direct Task Execution**: The orchestrator is strictly forbidden from directly implementing code, debugging, researching, extracting media, or modifying files in the primary session context. All implementation work must be delegated to subagents via the `subagent` tool (alias `task`).
  - **No Direct Shell**: The orchestrator is strictly forbidden from executing commands with the `shell` tool directly in the primary session. All terminal operations and shell scripts must run within isolated child subagents.
- **Context & Token Economy**: Heavy tool outputs, large diffs, compiler errors, and search dumps are contained within ephemeral child subagent sessions. This keeps the parent conversation context lean, avoids prompt-cache thrashing, and prevents context ballooning.
- **Dedicated Subagent Model**: You can configure a specific model for subagents (for example, fast, cost-effective models like Claude Haiku or Gemini Flash) while running a reasoning/coordinator model at the top level.
- **Granular Permission Controls**: Orchestration permission policies can be set to:
  - `allow_all`: Subagent tools are executed automatically without confirmation prompts.
  - `ask`: The bot asks for Telegram confirmation on risky operations.
  - `custom`: Per-category controls (`allow`, `ask`, or `deny`) for file editing, shell commands, web access, and external directory access.
- **Live Child Summaries**: Ongoing subagent activities stream back to the Telegram topic as real-time status updates and progress cards.

## DevOps & Dynamic Model Monitoring

The bot integrates with the host's `opencode-devops` tooling to provide system health monitoring, process watchdog alerts, and CliProxy dynamic model tracking inside a dedicated forum topic (**🛠 DevOps и состояние системы**).

- **DevOps Dashboard**: Run `/devops` or `/devops_status` to view project counts, active/blocked tasks, watchdog health, and GitHub project board sync status.
- **Process Watchdog**: Background watchdog checks run every 10 minutes to detect stalled sessions, hung processes, and MCP leaks without spamming repetitive notifications.
- **Dynamic Model Monitoring**:
  - Automatically tracks the OpenCode `cliproxy.dynamic-models` plugin health via `opencode-devops dynamic-model check`.
  - Alerts the DevOps topic immediately if plugin failures, crashes, or discovery errors occur in the systemd journal or logs.
  - Posts an alert whenever new models are detected in CliProxy with an interactive inline button: `🔍 Исследовать лимиты моделей`.
  - Clicking the research button triggers an isolated one-shot OpenCode session (`runOneShotPrompt`) that analyzes the new models' rate limits (RPM/RPD/TPM), context window, output limits, thinking token rules, and Google AI Pro / CliProxy quota specifics, delivering a formatted technical report directly back into the DevOps topic.

## How This Fork Differs From Upstream

| Topic          | Upstream                    | This fork                   |
| -------------- | --------------------------- | --------------------------- |
| Main UX        | One chat                    | One group with forum topics |
| Session layout | Switch sessions in one lane | One topic per session lane  |
| Best for       | Simplicity                  | Parallel mobile workflows   |
| Complexity     | Lower                       | Higher                      |

If you want the simpler path, use the upstream project.

## Configuration

The bot supports multi-server routing and configurable local/remote stack management. Configuration has two deliberately separate owners:

- `servers.json` owns the OpenCode server registry: API endpoints, credentials-by-environment-variable, SSH routing, stack-script paths, and confirmation policy.
- `/var/opt/opencode-stack-scripts/opencode-stack.services.conf` owns local stack composition and commands. The supervisor is maintained separately from this bot repository.

- For details on managing multiple environments, see [Multi-Server Setup Guide](docs/MULTI_SERVER.md) or the Russian guide [Руководство по multi-server плагину](docs/MULTI_SERVER_RU.md).
- For details on stack composition, status, and named-service control, see [Stack Services Setup Guide](docs/STACK_CONFIG.md).

### `opencode-stack.sh` Environment

On the production host, the stack helper and service inventory live in the separate `/var/opt/opencode-stack-scripts` repository; lifecycle commands must use that external helper, not a copy in this bot repository. Local status defaults to `/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf`; set `OPENCODE_STACK_SERVICES_CONFIG` to override it. Remote server stack paths remain configured per server.

The stack helper sources `/etc/default/opencode-stack` when that file is readable. Set `OPENCODE_STACK_ENV_FILE` before invoking the helper to use a different file. Values supplied directly by the caller take precedence over values from the file, and file values take precedence over the helper's derived defaults. This applies to all configurable stack variables, including `LOG_DIR` and `STATE_DIR`.

`OPENCODE_SERVER_PASSWORD` has no built-in password. It defaults to empty and must be set by the caller or stack env file for `start` and `supervisor`. Direct `status` calls also load the stack env file so authenticated OpenCode health checks can use the configured credential without displaying it.

The external helper `/var/opt/opencode-stack-scripts/opencode-stack.sh` loads `/var/opt/opencode-stack-scripts/opencode-stack.services.conf`. Set `OPENCODE_STACK_SCRIPT` to that path when configuring local management; set `OPENCODE_STACK_SERVICES_CONFIG` to override its inventory. Do not invoke a bot-repository copy of the supervisor. On this production host, `opencode-stack.service` owns process supervision and launches the bot directly from `dist/index.js`; use the external helper's `restart-service ocv2-bot` to restart it without restarting `opencode-v2.service`. `/status` and the external helper's `status --json` report services from that inventory. Remote server entries retain their explicitly configured stack script paths.

The service manager is being migrated to the separate `opencode-stack-scripts` repository. Its legacy `opencode-stack.sh` and `opencode-stack.services.conf` files remain in this repository for historical/remote-host compatibility; do not use them for local production process control.

### Host Bot Service Lifecycle (deployment)

On the production host, the authoritative bot process is the generic `ocv2-bot`
process managed by the stack supervisor, not a standalone systemd bot unit. The
service inventory is
`/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf`; it sets
marker `ocv2-bot`, PID file `/run/opencode-stack/ocv2-bot.pid`, working
directory `/var/opt/multitreadsbot-ocv2`, and log
`/var/log/opencode-stack/ocv2-bot.log`. The running supervisor is
`opencode-stack.service` and its effective `ExecStart` is the external helper
`/var/opt/opencode-stack-scripts/opencode-stack.sh supervisor`.

Use the same explicit inventory for bot-only lifecycle operations:

```bash
export OPENCODE_STACK_SERVICES_CONFIG=/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf
/var/opt/opencode-stack-scripts/opencode-stack.sh status --json
/var/opt/opencode-stack-scripts/opencode-stack.sh start-service ocv2-bot
/var/opt/opencode-stack-scripts/opencode-stack.sh stop-service ocv2-bot
/var/opt/opencode-stack-scripts/opencode-stack.sh restart-service ocv2-bot
```

The helper reads `OPENCODE_STACK_SERVICES_CONFIG` before loading its services
inventory. On this host that inventory is also explicitly set in the systemd
drop-in for `opencode-stack.service`; passing it explicitly avoids accidentally
using the script's colocated default inventory. `restart-service` schedules a
detached worker, so verify completion rather than treating “restart scheduled”
as success. Check the PID file, resolve `/proc/<pid>/cwd` to confirm the repo,
inspect the bot log for startup/polling errors, and verify Telegram responds.
The helper's plain `status` output describes its built-in services; use
`status --json` with the production inventory to see generic `ocv2-bot` status.
Do not use the bot repository's legacy `opencode-stack.sh`; it is not present on
this host.

`opencode-v2.service` is a separate systemd-owned OpenCode server. Although the
bot may currently appear in that unit's cgroup, it is not the bot lifecycle
owner; restarting OpenCode V2 can terminate the bot as a side effect. Do not
restart that unit to deploy the bot. Do not start a second raw `npm start` or
`node dist/index.js` process, or manually kill the bot: the supervisor may
restart it and create competing Telegram polling clients (409 conflicts).

### Config Location

- Source mode stores config in the repository root.
- Installed mode stores config in the platform app-data directory.
- `OPENCODE_TELEGRAM_HOME` overrides both and forces a custom config directory.

Installed-mode config paths:

- macOS: `~/Library/Application Support/opencode-telegram-group-topics-bot/.env`
- Windows: `%APPDATA%\opencode-telegram-group-topics-bot\.env`
- Linux: `~/.config/opencode-telegram-group-topics-bot/.env`

### Environment Variables

| Variable                           | Description                                                                          | Required | Default                  |
| ---------------------------------- | ------------------------------------------------------------------------------------ | :------: | ------------------------ |
| `TELEGRAM_BOT_TOKEN`               | Bot token from @BotFather                                                            |   Yes    | -                        |
| `TELEGRAM_ALLOWED_USER_ID`         | Your numeric Telegram user ID                                                        |   Yes    | -                        |
| `TELEGRAM_PROXY_URL`               | Proxy URL for Telegram API (SOCKS5/HTTP)                                             |    No    | -                        |
| `QUOTA_GENERAL_CHAT_ID`            | Chat ID of the General topic for global quota notices (both QUOTA_GENERAL keys required; unset sends nothing) | No | - |
| `QUOTA_GENERAL_THREAD_ID`          | Topic thread ID of the General topic for quota notices (example: `t.me/c/<digits>/1` means thread `1`) | No | - |
| `OPENCODE_API_URL`                 | OpenCode server URL                                                                  |    No    | `http://localhost:4096`  |
| `OPENCODE_SERVER_USERNAME`         | Server auth username                                                                 |    No    | `opencode`               |
| `OPENCODE_SERVER_PASSWORD`         | Server auth password                                                                 |    No    | -                        |
| `OPENCODE_MODEL_PROVIDER`          | Default model provider                                                               |   Yes    | `opencode`               |
| `OPENCODE_MODEL_ID`                | Default model ID                                                                     |   Yes    | `big-pickle`             |
| `BOT_LOCALE`                       | Bot UI language (`en`, `de`, `es`, `fr`, `ru`, `zh`)                                 |    No    | `en`                     |
| `SESSIONS_LIST_LIMIT`              | Sessions per page in `/sessions`                                                     |    No    | `10`                     |
| `PROJECTS_LIST_LIMIT`              | Projects per page in `/projects`                                                     |    No    | `10`                     |
| `COMMANDS_LIST_LIMIT`              | Commands per page in `/commands`                                                     |    No    | `10`                     |
| `SCHEDULED_TASK_POLL_INTERVAL_SEC` | Scheduled task poll interval in seconds                                              |    No    | `30`                     |
| `SERVICE_MESSAGES_INTERVAL_SEC`    | Service messages interval; keep `>=2` to avoid Telegram rate limits, `0` = immediate |    No    | `5`                      |
| `HIDE_THINKING_MESSAGES`           | Hide `Thinking...` service messages                                                  |    No    | `false`                  |
| `HIDE_TOOL_CALL_MESSAGES`          | Hide tool-call service messages                                                      |    No    | `false`                  |
| `MESSAGE_FORMAT_MODE`              | Assistant reply formatting mode: `markdown` or `raw`                                 |    No    | `markdown`               |
| `RESPONSE_STREAM_THROTTLE_MS`      | Delay between streamed assistant updates in ms                                       |    No    | `1000`                   |
| `BASH_TOOL_DISPLAY_MAX_LENGTH`     | Maximum displayed length for `bash` tool commands in Telegram summaries              |    No    | `128`                    |
| `CODE_FILE_MAX_SIZE_KB`            | Max text file size (KB) to inline into the prompt; larger files are uploaded by path |    No    | `100`                    |
| `TELEGRAM_UPLOAD_STORAGE`          | Where uploads are saved: `bot` (bot folder, per project subfolder) or `project`. Installed via global npm: use `project` (see below) |    No    | `bot`                    |
| `TELEGRAM_UPLOAD_DIR`              | Upload folder name (gitignored); relative to the bot folder in `bot` mode, or the project in `project` mode | No | `.telegram-uploads` |
| `STT_API_URL`                      | Whisper-compatible API base URL                                                      |    No    | -                        |
| `STT_API_KEY`                      | API key for your STT provider                                                        |    No    | -                        |
| `STT_MODEL`                        | Deprecated fallback for the STT model. Use `/whisper_model` in the General topic instead | No | `small` |
| `STT_GOOGLE_API_KEY`               | Gemini API key for Google speech-to-text (`gemini-3.5-transcribe`); takes precedence over key-file keys | No | -                        |
| `STT_GOOGLE_API_URL`               | Gemini API base URL override (testing only)                                          | No | `https://generativelanguage.googleapis.com/v1beta` |
| `STT_LANGUAGE`                     | Optional language hint                                                               |    No    | -                        |
| `TRANSCRIBE_DIRECTORY`             | Working directory for temporary OpenCode sessions of the transcription topic         |    No    | `/var/opt/opencode-scratch/transcribe` |
| `TTS_API_URL`                      | TTS API base URL                                                                     |    No    | -                        |
| `TTS_API_KEY`                      | TTS API key                                                                          |    No    | -                        |
| `TTS_MODEL`                        | TTS model name passed to `/audio/speech`                                             |    No    | `gpt-4o-mini-tts`        |
| `TTS_VOICE`                        | OpenAI-compatible TTS voice name                                                     |    No    | `alloy`                  |
| `TTS_PROVIDER`                     | `openai`, `gemini`, `gcloud` or `piper` (local, offline)                             |    No    | `openai`                 |
| `TTS_GEMINI_KEYS_DIR`              | Directory with extra Gemini key files for the book key pool; blank disables the pool. Relative paths resolve against the project root | No | - |
| `TTS_PIPER_API_URL`                | Local Piper service URL (`TTS_PROVIDER=piper`, see `tts-local/README.md`)            |    No    | `http://127.0.0.1:5005`  |
| `TTS_PIPER_VOICE`                  | Piper voice name, e.g. `ru_RU-irina-medium`                                          |    No    | `ru_RU-irina-medium`     |
| `LOG_LEVEL`                        | Log level (`debug`, `info`, `warn`, `error`)                                         |    No    | `info`                   |

Keep your `.env` private. It contains your bot token.

**Uploads and installed packages.** In `bot` mode (default), uploads go to `<bot root>/.telegram-uploads/<project>/`. From a source checkout the bot root is the repo. From a global `npm install` it is inside `node_modules`, so uploads are lost on upgrade and the folder may be read-only. Installed users should set `TELEGRAM_UPLOAD_STORAGE=project`, which saves into each project's own upload folder. In `bot` mode the file is outside the project, so the agent may need external-directory read permission.

### Optional: Voice and Audio Transcription

If `STT_API_URL` and `STT_API_KEY` are set, the bot can transcribe Telegram voice/audio messages before sending them to OpenCode. The transcription request timeout scales with the audio length (`duration * 2 + 30` seconds, e.g. 150 s for a 60 s message) and falls back to 120 s when the duration is unknown.

If TTS credentials are configured, you can toggle spoken replies globally with `/tts`. The `/tts` card also lets you pick the TTS service (only configured ones are offered), the Gemini model (2.5 via `generateContent`, 3.x via the Interactions API) and the voice (Piper voices come from the running service). The choices are stored in `settings.json`, override `TTS_PROVIDER` / `TTS_GEMINI_MODEL` / `TTS_GEMINI_VOICE` / `TTS_PIPER_VOICE`, and persist across restarts.

TTS configuration example:

```env
TTS_API_URL=https://api.openai.com/v1
TTS_API_KEY=your-tts-api-key
TTS_MODEL=gpt-4o-mini-tts
TTS_VOICE=alloy
```

Local offline TTS with Piper (no API key): set `TTS_PROVIDER=piper` and `TTS_PIPER_START_CMD`, and the bot starts the service from `tts-local/` on the first voice request and lets it exit after `TTS_PIPER_IDLE_SECONDS` of idle (without the start command, run the service yourself). With `TTS_PIPER_KEEP_LOADED=true` the service stays running with the voice loaded while `/tts` is on.

Whisper-compatible examples:

- OpenAI: `https://api.openai.com/v1`
- Groq: `https://api.groq.com/openai/v1`
- Together: `https://api.together.xyz/v1`

### Transcription Topic

Google speech-to-text is an opt-in alternative to the local Whisper service. In `/whisper_model`, choose Provider → Google, then pick the Gemini model and mode (verbatim by default, or smart). Voice audio is sent inline to Google's Gemini API, and the menu shows an approximate price per minute. The provider uses keys from the Gemini key file that list `"stt_models": ["gemini-3.5-transcribe"]` (keys without that field are never used for STT), or `STT_GOOGLE_API_KEY` when it is set. Audio is limited to 10 minutes and 14 MiB of raw audio (base64 inline expansion keeps the request under Gemini's 20 MB limit). Rate-limited keys cool down until the provider's retry time. There is no automatic fallback to local: switch the provider back to Local at any time, and the change takes effect immediately without a restart.

Send `/whisper_model` in the General topic to choose the speech-to-text model (`small` by default, `medium`, `large-v3-turbo`). The menu shows each model as installed, not installed, downloading, or unknown. When the service supports downloads, a not-installed model can be downloaded after you confirm; the menu follows its progress and reports success or failure. Applying the choice is not available yet: the menu shows the pending choice, and prewarm and idle minutes are marked as not active yet unless the service reports prewarm support. Transcription with a model that is not installed asks you to run `/whisper_model`.

Send `/whisper` in the General topic of the forum group. The bot creates a `Transcriptions` topic (once). If it already exists, the bot replies with a link to it: `https://t.me/<username>/<threadId>` when the group has a public username, otherwise `https://t.me/c/<N>/<threadId>` for supergroups with id `-100<N>`. Groups that cannot be linked get a plain notice without a link. The new topic gets the reply keyboard for model, agent, and variant selection.

Send audio, voice, video, video note, or document files with audio/video MIME types or extensions in that topic. Each file is transcribed with the STT settings above and the transcript is posted as a reply to the file: as text when it fits (about 4000 characters), otherwise as a text document named from the source filename (for example, `recording.mp3.txt`). Video audio extraction keeps the full audio track without trimming; it rejects output over the configured size limit rather than returning a partial track. Files over 512 MiB through 1 GiB require an explicit inline confirmation, expire after 15 minutes, and are offered only when MCP tool discovery advertises `confirmed_large_media` with the `maxMediaBytes=1073741824` contract. Unknown-size uploads also require confirmation before MCP download; the downloaded artifact is independently capped by its actual size, so files above 1 GiB fail closed. Only one confirmed job is admitted at a time, bounding aggregate source bytes to 1 GiB. If the bot restarts during confirmed processing, pressing the stale button removes it and explains that the file must be resent. Long audio is submitted as sequential chunks no longer than 570 seconds with a 5-second overlap; chunk transcripts are concatenated conservatively so repeated speech is never silently removed. An encoded chunk over the provider byte limit fails closed rather than being truncated. Files up to 512 MiB that exceed Telegram's Bot API limit use the local MCP Telegram async API: the bot starts a job and polls its status with bounded backoff until it reaches a terminal state, then reads a path only after `complete` and only inside `MCP_TELEGRAM_DOWNLOAD_ROOT` (default `/var/opt/.mcp/mcp-telegram/downloads`). The MCP server owns the shared queue and completed artifacts and removes terminal jobs and artifacts 24 hours after completion; the bot never deletes shared artifacts. The returned path is local to the MCP server host, so the bot and MCP server must share access to the same filesystem and configured trusted download root. The async API has two active and up to 20 queued jobs globally; queue positions are advisory snapshots, duplicate media requests reuse a job, and there are no cancel/delete tools. **Breaking coordinated cutover:** the async-only server removes the old synchronous `media_download` tool and provides no compatibility alias. Do not deploy it until every hard-coded client is migrated to discover/call `media_download_start` and `media_download_status`, built, tested against the async result/error contract, and ready for the same cutover; then deploy server and clients together. If any client is not ready, postpone server deployment. Plain text, photos, and other messages in the topic are not sent to OpenCode.

Under each transcript, two buttons run one-shot LLM calls on the transcript text, with the output in the transcript's language:

- **Clean up**: fixes punctuation, capitalization, and obvious recognition errors, and splits paragraphs without adding or removing content.
- **Summary**: a short structured summary with key points and action items when present.

Each call uses a temporary OpenCode session in `TRANSCRIBE_DIRECTORY` (default `/var/opt/opencode-scratch/transcribe`), which is removed afterwards. It does not change your current session. Buttons expire after about 24 hours; after that the bot shows an alert asking you to re-transcribe.

### Model Picker Notes

- Favorites are shown before recent models
- The current model is marked with `✅`
- The default model from `OPENCODE_MODEL_PROVIDER` + `OPENCODE_MODEL_ID` is always included

To add favorites, open the OpenCode TUI and press `Cmd+F` / `Ctrl+F` on a model.

## Features

- Thread-scoped OpenCode sessions inside Telegram forum topics
- Scheduled tasks with a dedicated per-project scheduled topic in forum groups
- Pinned live status messages per topic
- Live assistant response streaming and streamed tool-call updates
- Model, agent, variant, and context controls from the keyboard
- Orchestration mode with strict subagent delegation and context protection
- Custom OpenCode command execution
- Interactive permission and question handling
- Voice/audio transcription support
- File attachments for images, PDFs, and text files
- Any other file (archives, office documents, video, audio): saved into the project upload folder and passed to the agent by path
- Central administrator access plus explicit per-remote-session user allowlists

## Security

The Telegram user whose ID matches `TELEGRAM_ALLOWED_USER_ID` is the central administrator. A `/remote_se` binding can additionally grant explicitly listed Telegram user IDs access to that remote topic. Those users are limited to their allowlisted remote session lane, plus `/new` and `/status` in that remote forum's General topic. The administrator can run every command inside a remote session topic; the five General-only commands (`/new`, `/remote_se`, `/whisper`, `/whisper_book`, `/whisper_model`) act on the origin General lane of that topic's binding.

Since the bot runs on a local/controlled host, no public inbound ports are exposed on the bot itself. When connecting to remote OpenCode servers, communications are secured via TLS and Basic Authentication.

## Development

### Run from source

```bash
git clone https://github.com/shanekunz/opencode-telegram-group-topics-bot.git
cd opencode-telegram-group-topics-bot
npm install
npm run build
node dist/cli.js config --mode sources
npm run dev
```

### Scripts

| Script                          | Description             |
| ------------------------------- | ----------------------- |
| `npm run dev`                   | Build and start         |
| `npm run build`                 | Compile TypeScript      |
| `npm start`                     | Run compiled code       |
| `npm run release:notes:preview` | Preview release notes   |
| `npm run lint`                  | Run ESLint              |
| `npm run format`                | Run Prettier            |
| `npm test`                      | Run tests               |
| `npm run test:coverage`         | Run tests with coverage |

No watcher is used because the bot maintains persistent SSE and polling connections.

## Troubleshooting

**Bot does not respond**

- Confirm `TELEGRAM_ALLOWED_USER_ID` matches your real Telegram user ID
- Confirm the bot token is correct
- Make sure you disabled privacy mode in BotFather for group usage

**OpenCode server is unavailable**

- Make sure `opencode serve` is running
- Confirm `OPENCODE_API_URL` points to the correct address

**Cannot create new session topics**

- Confirm the group is a supergroup with Topics enabled
- Confirm the bot is an admin with **Manage Topics** permission
- Run `/new` from **General**, not inside an existing session topic

**No models appear in the picker**

- Add favorites in the OpenCode TUI
- Confirm `OPENCODE_MODEL_PROVIDER` and `OPENCODE_MODEL_ID` are valid for your setup

**Linux permission issues**

- Check the CLI binary is executable: `chmod +x $(which opencode-telegram-group-topics-bot)`
- Check the config directory is writable: `~/.config/opencode-telegram-group-topics-bot/`

## Contributing

Please follow [CONTRIBUTING.md](CONTRIBUTING.md).

## Community

Open issues in this repository for this fork. For upstream discussion, see [grinev/opencode-telegram-bot](https://github.com/grinev/opencode-telegram-bot).

## License

[MIT](LICENSE) • Original project © Ruslan Grinev • Fork changes © Shane Kunz
