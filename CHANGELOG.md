# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html): bug fixes bump the patch
number (`0.21.0` → `0.21.1`), new features bump the minor number (`0.21.1` → `0.22.0`).
Each version lists its commit id(s) and has a matching git tag `vX.Y.Z`.

## [Unreleased]

## [0.82.1] - 2026-12-26

Commits: `df5ba8c`, `709a882`

### Fixed

- limits gate no longer flags the MB display conversion in the job status popup

## [0.82.0] - 2026-12-26

Commits: `da84d7c`, `bc6113a`

### Added

- Status and Retry buttons for every transcription, including Bot API files up to 20 MB; Retry re-delivers finished jobs from saved parts

## [0.81.1] - 2026-12-24

Commits: `c981ae6`, `5e73db1`

### Fixed

- Transcript job buttons and Summary/Fix no longer expire: removed the 24 h job limit (L-83), claim age limit (L-85) and token TTL; Status and Retry work on finished jobs

## [0.81.0] - 2026-12-24

Commits: `fa8581a`, `c9121bf`, `f1dad22`, `25c22f5`, `02ab086`, `50f746a`, `ef20372`, `ef0735e`, `e600939`, `3f53c00`, `6f52fcf`, `6817339`

### Added

- Durable Status and Retry buttons on transcription status messages; Status shows state, chunk progress and elapsed time

### Fixed

- Every MCP-downloaded transcription is now durable and resumable, including the 20 MB to 512 MiB path, and progress reaches the status message

## [0.80.0] - 2026-12-24

Commits: `68571a0`, `736e3f8`

### Added

- YouTube audio downloads through a rotating proxy list (YTDLP_PROXIES_FILE), fail-closed without direct fallback

### Fixed

- Proxy credentials stay out of yt-dlp arguments and logs

## [0.79.2] - 2026-12-24

Commits: `f6c9456`, `cca78d3`

### Fixed

- YouTube download failures are classified (bot check, age, private, geo, rate limit) and shown to the user with a clear localized message; yt-dlp JS runtime is configurable via YTDLP_JS_RUNTIME

## [0.79.1] - 2026-12-24

Commits: `1cb5948`, `d1e7c01`

### Fixed

- Local test runs now go through scripts/test-batches.sh in small guarded batches (L-86)

## [0.79.0] - 2026-12-23

Commits: `cf557d7`, `a12b38e`, `cbcf683`

### Added

- Durable chunk progress with resume after a bot restart, per-chunk retry with partial transcript, chunk progress k/n in the status, STT timeout derived from measured speed (L-79..L-85)

### Fixed

- Long audio transcription no longer lost when one chunk fails or the bot restarts; STT timeout no longer shorter than real processing time

## [0.78.0] - 2026-12-23

Commits: `e24d18f`, `57dd11e`

### Added

- /trans <youtube link> (or reply to a message with one): downloads audio only with yt-dlp using account cookies, then transcribes it (limits L-75..L-77)

## [0.77.1] - 2026-12-23

Commits: `89fd1e0`, `9847467`

### Fixed

- /trans: transcript now has the clean-up and summary buttons, and allowed group members can use them

## [0.77.0] - 2026-12-23

Commits: `dce370c`, `da1eca9`

### Added

- /trans command: transcribes audio/video from the command message or the replied message in any group chat (no bound topic), reusing the existing STT pipeline; access, rate limit and concurrency configurable via TRANS_* (L-73, L-74)

## [0.76.2] - 2026-12-23

Commits: `ca1c8ff`, `57c568c`, `3b774b9`

### Fixed

- /ask reads the command from photo captions, sends images (photo or image document, also from the replied message) to the model and keeps them in dialogue branches

## [0.76.1] - 2026-12-23

Commits: `23e3271`, `70f6928`

### Fixed

- Transcription of files with a fractional probed duration (video, MCP-downloaded audio) no longer fails with UND_ERR_INVALID_ARG: STT timeouts are rounded up to whole milliseconds before they reach undici

## [0.76.0] - 2026-12-23

Commits: `4fa8b58`, `088dad0`

### Added

- /ask command: explain a message or continue a dialogue in any group chat without a bound topic; dialogue tree stored in SQLite (reply branches), own system prompt from agent-kit, access and model configurable via env and admin-only /ask model

## [0.75.0] - 2026-12-22

Commits: `090fecd`, `4988eb3`

### Added

- Shared transcription queue: large files wait in a FIFO, status message shows the queue position (also fed by the whisper service queue), transcription no longer blocks the update loop
- Server-side MCP download is removed right after the transcript is delivered

## [0.74.3] - 2026-12-22

Commits: `7980aec`, `7698b0d`

### Fixed

- Video and long-audio transcription no longer fails because ffmpeg was invoked with ffprobe arguments when FFMPEG_PATH has no .exe suffix

## [0.74.2] - 2026-12-22

Commits: `b5d6cf7`, `eb4b689`

### Fixed

- Large (>20 MB) media downloaded through the synchronous MCP adapter now accepts the plain metadata JSON and structuredContent result returned by chigwell telegram-mcp instead of failing with an invalid-response error.

## [0.74.1] - 2026-12-22

Commits: `688ab3d`, `33b795e`

### Fixed

- Large (e.g. 75 MB) audio files no longer fail with a generic error: the blocking MCP download timeout now scales with the file size (L-49), and download timeouts show a clear localized message

## [0.74.0] - 2026-12-22

Commits: `59105a4`, `c057427`

### Added

- Localized, typed user messages for local STT service failures (unreachable, timeout, bad API key, rate limit, too large, rejected audio, full server temp disk, server error) in all locales, instead of the generic 'Transcription failed'

## [0.73.1] - 2026-12-18

Commits: `1aa2e24`, `a07db34`

### Fixed

- STT: long local transcriptions no longer fail with 'fetch failed' after 300s; undici headersTimeout/bodyTimeout now follow the computed STT timeout

## [0.73.0] - 2026-12-14

Commits: `9804cd5`, `2314c5f`, `3c0a50c`, `f5362e6`, `3a5d9b4`, `863bd85`, `0d38292`, `d174320`, `319c6f6`, `b1624f0`, `b6fb956`, `599fd4c`, `b9febb8`, `c3cfc54`, `59383ca`, `fb94e2e`, `ccd0724`, `f3591df`

### Added

- Google translator with free and key modes; chart and table explanations as a separate artifact group with chapter and page; running header removal for PDF books; translation of finished chapters in paused books; clickable book titles in /allwhisper_book

### Fixed

- Translating a finished chapter no longer fails while the book is paused

## [0.72.0] - 2026-12-14

Commits: `55ce069`, `4203e4e`, `596b517`, `216eeb9`, `6e0a85b`

### Added

- New books translate through experimental generate.text with an explicit translator model, and /whisper_book creates no persistent OpenCode session for them

### Fixed

- Book menu no longer dead-ends for a configuring book without a menu message
- /whisper_book all opens the all-books listing

## [0.71.2] - 2026-12-13

Commits: `c0f08ff`, `48fa1fa`, `510faf5`

### Fixed

- Sessions: a session title that already carries the project tag no longer gets it duplicated in the General topic title (port of 080ed85)

## [0.71.1] - 2026-12-13

Commits: `05bcfb7`, `ad79a75`, `8ffbbdb`, `1ee06c3`, `c8b9d93`, `32c72d0`, `3dd19e0`, `02d3197`, `b0e1bf1`, `7803885`, `c563776`, `30b0afd`, `c5832e0`

### Fixed

- Streaming: a sealed earlier answer is finalized in place instead of sending a duplicate (D9)
- Streaming: the first preview after a failed final flush carries no stale Thinking line; the old answer is sent once (D13)
- Streaming: a sealed preview is not replayed as a prefix of a different message (D5)
- Completion queue: the run footer is on the last queued completion (D6)
- Completion queue: the latest text of a queued message updated during the loop is delivered (D7)
- Completion queue: a queued message is not finalized over another message's preview (D9)
- Streaming: a 400 when deleting stream messages during final cleanup no longer throws (R3-1)
- Completion queue: an exhausted final delivery restarts with a fresh budget on new activity (R3-2)
- Shutdown: the ledger flush is bounded by the shared shutdown deadline (N-09)
- Streaming: a failed stream task no longer leaves an unhandled rejection (F-1)

## [0.71.0] - 2026-12-12

Commits: `a67f411`, `82e6038`, `0f780bf`, `b0baa60`, `3efbd34`, `ea0894f`

### Added

- Book narration order switch per book: «narrate → translate» (default) or «translate → narrate»; available in the setup menu and at every chapter step, applies from the next chapter
- /allwhisper_book command listing whisper_book books across all topics
- CLI book-mark-delivered <book-id> --groups <list> [--confirm] records operator-verified final album groups without sending (plan mode by default)

### Fixed

- Book menu keeps the reply markup within Telegram limits: translator model buttons capped at 15 with the selected model first
- Intermediate chapter WAV files are removed after the full chapter is sent

## [0.70.1] - 2026-12-11

Commits: `35e04b5`, `d5de92a`, `1abbc64`, `1468e80`, `0be90fb`, `7896dc0`, `ac73aac`, `0e1a42f`, `66b1dc4`, `850ade6`, `83cfda4`

### Fixed

- Assistant completions are queued per message, so none is dropped when several finish close together; a permanent delivery error no longer blocks the queue
- 400 "message can't be edited" on a stale stream preview no longer aborts the user prompt: the previous stream is sealed/finalized safely and session.prompt is still called (D11)
- Final delivery keeps retrying when onFinalizeSession throws, and a message whose in-place finalize is permanently rejected is exhausted via full fallback instead of stalling (D12)

## [0.70.0] - 2026-12-11

Commits: `96a1259`, `3439c6d`, `5ef996d`, `b19c36a`, `b66614a`, `2d05076`, `ac48d9f`, `5469b22`, `f6bc223`, `7d39f97`, `91b60dd`, `f42f5eb`, `e379fbc`, `d167b3c`, `ecd44ec`, `a2b4070`, `6f81b75`, `b2a8d14`, `2d41475`, `90436a7`, `4756e8b`, `518815b`, `cc8fcd9`, `4c48599`

### Added

- Append-only topic binding ledger (topic-ledger.jsonl) next to settings.json: every bind/unbind/move is journaled with a reason; reconcile at startup restores bindings dropped from settings.json when the session is still alive
- topic.moved_away notice when a session was moved to another topic; seed script scripts/seed-topic-ledger.mjs (dry-run by default) migrates live bindings and historical ones from settings.json backups

### Changed

- Unbound topic gate now answers from the ledger: topic restored, intentional-unbind hint, or silence when there is no ledger entry (no more replies for unknown topics)

### Fixed

- settings.json is written atomically (tmp + fsync + rename, file mode kept) by saveSettings and SettingsManager, so a crash cannot truncate bindings
- Unreachable OpenCode server during reconcile is treated as unknown liveness: bindings are never restored or unbound on a timeout

## [0.69.3] - 2026-12-08

Commits: `49a5e76`, `7c47110`, `f035a47`

### Fixed

- Pending question forms are persisted and restored after a bot restart instead of being published again as a new message.

## [0.69.2] - 2026-12-08

Commits: `1e54aed`, `e32fac6`

### Fixed

- Remove the 10-per-tick send cap from the watchdog alert outbox consumer; retry on next tick instead

## [0.69.1] - 2026-12-08

Commits: `ce814ff`, `27d0daf`, `6b855ea`, `09cf87c`, `f3eb058`, `7ef34d4`, `75f40db`, `063050d`

### Fixed

- Voice and audio messages in unbound forum topics of unconfigured chats get the topic-not-linked reply instead of being silently ignored; photo, video and document handlers use the same order
- When the configured speech model is not installed on the STT service, retry once with the first installed model from `GET /v1/models` and log a warning; otherwise tell the user the requested model and the installed models
- `/new` in General refuses to create a topic when the created session directory differs from the General project, and rolls back the topic if the stored topic project, binding and session directory disagree

## [0.69.0] - 2026-12-08

Commits: `206ea6b`

### Added

- Pin accepted prompt messages silently to keep prompt history

## [0.68.3] - 2026-12-08

Commits: `186d342`, `843ff69`, `6ecd453`

### Fixed

- Accept Telegram supergroup chat IDs beyond 1e12 so forum topic delivery origins are persisted and prompts dispatch
- Reply with the topic-not-linked notice for unbound forum topics instead of ignoring text and media

## [0.68.2] - 2026-12-05

Commits: `e22d0bc`, `3fb400f`

### Fixed

- Book state written by the CLI (album resolution) is no longer reverted by the running bot

## [0.68.1] - 2026-12-04

Commits: `e0f15e0`, `f7a41c5`, `d737a09`

### Added

- Default MCP download root is exported from config and asserted by the transcribe test, without the identity mock

### Fixed

- MCP download root default test runs the real resolver (CI runner has no /var/opt/.mcp)

## [0.68.0] - 2026-12-04

Commits: `eb442bd`, `34530f2`, `17f7235`

### Added

- Admin can run all commands inside remote topics; General-only commands (/new, /remote_se, /whisper, /whisper_book, /whisper_model) run against the admin's origin General from a remote topic

### Fixed

- Remote topic commands for admin

## [0.67.0] - 2026-12-04

Commits: `ef91211`, `56f28c6`, `db7df7f`, `b4c63bd`, `e615c29`, `952670a`, `fd3e623`, `7e6efb9`, `a940ad4`, `afd6e43`, `cad85a8`, `d2f83bb`, `d60d2f2`, `63d114e`, `44fe80f`, `977e4e5`, `d207fa1`

### Added

- Operator resolution for unresolved final album groups (book-album-resolve); final album audio from recorded fileId or source-bitrate M4A; test isolation from host paths

### Fixed

- Album M4A written as a seekable file with faststart (fixes undecodable AAC); temp files stay out of tmpfs; final album classifies the Telegram send outcome and never resends an unknown group; invented ffmpeg timeout and size cap removed

## [0.66.1] - 2026-12-04

Commits: `648e0aa`, `4f2ee2e`, `8540427`, `1cbe74d`, `df60782`, `ebd2f18`, `8c0a06a`, `df69303`, `bdd9423`, `803eb6a`

### Fixed

- DevOps watchdog alert outbox consumer delivers watchdog findings to Telegram (byte-based cursor, cap 10 per tick, no history replay)

## [0.66.0] - 2026-12-04

Commits: `00917ea`, `cea8cbb`

### Changed

- /sessions in General lists the selected project's sessions again; period buttons remain

## [0.65.3] - 2026-12-04

Commits: `6857710`, `ddd99fc`

### Fixed

- restart completion notice is delivered by the new bot process after a /restart_oc restart

## [0.65.2] - 2026-12-04

Commits: `adebafb`, `25d5315`

### Fixed

- Album audio conversion no longer times out at an unmeasured 60 s ffmpeg limit

## [0.65.1] - 2026-12-04

Commits: `f83e705`, `59b7e6b`, `9144a2c`, `9bafdcf`, `3de6f2b`, `e2eb103`, `44d4b77`, `819a831`, `fbb9237`, `542f2dd`

### Fixed

- Album audio sent at source bitrate; invented 45 MB size cap removed; album send result journal is written atomically and recoverable; unmeasured probe timeout removed

## [0.65.0] - 2026-12-03

Commits: `d549340`, `c151199`, `9b791ec`, `919efd1`

### Added

- automatic TTS key rotation on rate limit with "доступно X из Y" counter

### Fixed

- start on an available key when the selected key is cooling

## [0.64.3] - 2026-12-03

Commits: `1cbf4ca`, `74e3ada`, `fcc4c78`, `241cbf7`, `7566096`, `a53a200`, `0db6d66`, `98cdd3f`, `d9267ea`, `f66e72d`, `9cf44e5`, `66c21b1`, `a0d4085`, `a99cf40`, `9e5fd65`, `7449b31`, `4e7df75`, `b386b83`, `ff8bb07`, `e2affb2`, `1105a57`

### Fixed

- stale final message edit: one full fallback send on permanent "message can't be edited" instead of an unbounded re-finalize loop (topic 7999 resend loop)
- MCP download root and host scratch paths isolated in tests; CI workflow added (vitest in GitHub Actions)

## [0.64.2] - 2026-12-02

Commits: `ccb7983`, `6e6b55e`

### Fixed

- Show /activ_ses before /sessions in the Telegram command menu and help

## [0.64.1] - 2026-12-02

Commits: `4513416`, `1c719b9`, `0deccfc`, `110583b`, `cf48718`, `b986ae8`, `ee7791f`, `550697e`, `8e8fb1f`, `f775dc0`, `d0e1a6e`

### Added

- Chigwell download_media contract support and MCP roots declaration for the media adapter

### Fixed

- Reject ambiguous download_media responses; verify downloaded size via fstat

## [0.64.0] - 2026-12-02

Commits: `c85d9c1`, `f5d0be0`, `1d4bd6b`, `8e208c3`, `369d202`, `e1c7f01`, `f71d926`, `b583d83`, `3d9fcf3`, `d73d09a`, `e30ebca`, `953220b`

### Added

- Recover assistant message delivery with retries and reconciliation

### Fixed

- Redact hook and delivery errors; test real background handlers

## [0.63.1] - 2026-12-01

Commits: `81ac81a`, `5726ee0`, `41a35d8`

### Added

- Document bot service lifecycle on the production host

### Fixed

- Point bot lifecycle commands at the external stack helper

## [0.63.0] - 2026-12-01

Commits: `aa08f31`, `095b283`, `b0264bc`

### Added

- Read the external generic stack service inventory (STACK_PROCESS_SERVICES / STACK_SYSTEMD_SERVICES)

### Fixed

- Stack services config no longer relies on hard-coded service ids for generic services

## [0.62.1] - 2026-12-01

Commits: `54e22ac`, `bd270b9`

### Added

- Project wiki with feature, module and tunnel guides

### Changed

- Wiki check script wired as npm run check:wiki

## [0.62.0] - 2026-12-01

Commits: `e8e86b4`, `7000a69`

### Added

- Stack helper defaults point to the external /var/opt/opencode-stack-scripts helper

### Changed

- Bot repo no longer hosts lifecycle scripts; stack defaults and onboarding use the external stack helper

## [0.61.1] - 2026-12-01

Commits: `50a40c2`, `0b76f1c`

### Fixed

- Restore reply keyboard on streamed replies and synchronize scoped model and agent selection

## [0.61.0] - 2026-11-30

Commits: `8aa454f`, `81b623b`, `c9bfcde`, `a690cce`, `5c6d59b`, `3bb031d`, `1ce5e7f`, `9c2346a`, `d26ae36`

### Added

- Support confirmed large-media transcription through MCP downloads

## [0.60.2] - 2026-11-30

Commits: `d9f84bf`, `cfd0075`, `f2bcec5`, `08e5c1b`, `4067859`, `7e37e87`, `ccc6163`

### Fixed

- add book chapter audio merge and Russian audiobook translation

## [0.60.1] - 2026-11-26

Commits: `6d2035b`, `770ba0e`

### Added

- Add CliProxy dynamic model monitoring to DevOps scheduler: notify on plugin errors, alert on newly discovered models in the DevOps forum topic, and provide an interactive action button to research model limits (RPM, RPD, TPM, context, thinking, Google AI Pro quota) via an isolated one-shot OpenCode session

## [0.60.0] - 2026-11-24

Base: `790cc51`
Commits: `febd900`, `5cf1016`

### Fixed

- Separate the active session period picker from the sessions list

## [0.59.0] - 2026-11-23

Commits: `5a9c561`, `a8f3839`

### Changed

- List sessions across Git worktrees

## [0.58.0] - 2026-11-23

Commits: `c6a0386`, `46599e1`, `d03d881`, `c59af26`

### Fixed

- Add persistent exponential DOWN reminders and per-outage mute for remote server monitoring

## [0.57.1] - 2026-11-23

Commits: `50d4318`, `e625fd8`, `e69f5e9`

### Fixed

- Keep active question prompts at the end of their Telegram topic when later updates arrive

## [0.57.0] - 2026-11-23

Commits: `28fc917`, `96bf63b`

### Added

- Browse sessions by time period and manage subagents from Telegram

## [0.56.0] - 2026-11-21

Commits: `e3130e6`, `9774334`

### Added

- Transcribe Telegram media larger than the Bot API limit through the MCP Telegram download service, with audio extraction and per-session transcription actions

## [0.55.0] - 2026-11-17

Commits: `e7143df`, `0d33c92`

### Added

- Parse Markdown audiobook chapters and synthesize sanitized chapter text

## [0.54.2] - 2026-11-14

Commits: `b4cf3a2`, `c7fa489`, `32f951d`, `dfbaccf`, `f2198c7`, `d218038`, `23113aa`, `884cce5`, `dcf858b`, `10de7cc`

### Fixed

- Add Telegram file-ID audiobook merge with bounded integrity validation

## [0.54.1] - 2026-11-11

Commits: `6a13c17`, `b3f5bc2`, `e60b1f6`

### Fixed

- Publish verified full-book audiobook albums with durable manual resume

## [0.54.0] - 2026-11-08

Commits: `67428e3`, `1dd10c1`, `7bba513`, `57b0e36`

### Added

- opt-in Google Gemini speech-to-text provider in /whisper_model

### Changed

- local STT remains default; Google input guards and localized errors

## [0.53.0] - 2026-11-08

Commits: `e1b0244`, `d120f2c`, `a8e632b`

### Added

- model install state, download confirmation and progress polling in /whisper_model
- localized 409 model_not_installed message pointing to /whisper_model

### Changed

- prewarm note is shown only when the STT service does not report prewarm capability

## [0.52.0] - 2026-11-07

Commits: `bf3bac3`, `0904569`

### Added

- /whisper_model command to choose the STT model (small, medium, large-v3-turbo), prewarm toggle and idle TTL (0-1000 minutes)
- typed STT service client and docs/STT_SERVICE_API.md contract (status/download/apply, proposed)

### Changed

- STT requests use the model chosen via /whisper_model (default small); STT_MODEL env is now a deprecated fallback and its default is small

### Fixed

- STT HTTP 400 "model must be one of ..." caused by the old whisper-large-v3-turbo model id

## [0.51.1] - 2026-11-07

Commits: `9330c62`, `8a269be`, `d074f00`

### Fixed

- Book chapters: the change-key button now opens the key list on the pressed failure message, keeps Retry/Skip after choosing a key, persists the choice immediately and answers the callback once

## [0.51.0] - 2026-11-07

Commits: `7927498`, `dbaaa94`

### Added

- Add manual PTY wake alert driven by the authoritative PTY snapshot (scoped one-shot Telegram button, no auto-restart)

## [0.50.0] - 2026-11-06

Commits: `57e100e`, `93d73c5`

### Added

- Add manual-first quota triage model-selection buttons

## [0.49.2] - 2026-11-06

Commits: `ec5c562`, `1af553c`

### Fixed

- Question/permission recovery no longer loops on sessions whose project directory was deleted; warns once and skips

## [0.49.1] - 2026-11-06

Commits: `7b37cc8`, `1c485a5`, `2d8b702`, `3da440c`, `d330bc5`

### Fixed

- Add audiobook key rotation from the setup button

## [0.49.0] - 2026-11-06

Commits: `704ac9a`, `db8e194`

### Added

- Default /quotas to the local calendar day with DST-aware TIMEZONE cutoffs and UTC fallback

## [0.48.3] - 2026-11-05

Commits: `bb3f92e`, `4185857`

### Fixed

- Handle raw Telegram 429 responses and retry question delivery

## [0.48.2] - 2026-11-05

Commits: `7994d13`, `2dfa4e6`

### Added

- attach reply keyboard when creating Orchestrator forum topic

### Fixed

- hydrate keyboard manager state from settings across restarts, preventing missing reply keyboard
- bound Telegram 429 retries and prevent dropped keyboard on model/agent/variant selection
- sync keyboard manager on OpenCode SSE model/agent selection events

## [0.48.1] - 2026-11-05

Commits: `b941f57`, `1f01f9a`

### Fixed

- Add Keys button to chapter failure message and validate configured TIMEZONE

## [0.48.0] - 2026-11-05

Commits: `f9946fe`, `edb6a5a`, `6255506`, `5507f26`, `d309c4f`, `07b8bdc`, `37c9a4c`, `c4bca22`, `72c1959`, `d2add1c`, `9e2590a`, `3ef1fba`, `0703aad`, `2c1ac33`, `a38f140`, `48b590d`, `b9befc6`, `1f70b50`, `1c1a01e`, `86b812c`, `e53f2ea`, `bca81d8`, `777f976`, `514e10d`, `e18b23f`, `29d3b3a`, `8567f2c`, `18f0b7e`, `90c5843`, `3957861`

### Added

- Gemini key pool and 429 quota recovery for audiobook synthesis and /tts reply audio
- Configurable extra key directory via TTS_GEMINI_KEYS_DIR and configured TIMEZONE support

### Fixed

- Chapter audio filenames formatting and optional intermediate parts toggle

## [0.47.2] - 2026-11-04

Commits: `d542a36`, `bfa9848`, `3c664ae`, `50f691d`

### Fixed

- Book audio upload no longer fails on chapter titles containing line breaks: titles are normalized to one line when parsing and when loading saved books, and uploaded audio file names are ASCII-safe
- Book errors now show the error name and a sanitized detail (for example RATE_LIMIT, TELEGRAM_SEND, DOWNLOAD_FAILED, PARSE_FAILED) instead of a generic message; secrets, URLs with credentials and stack traces are never shown
- Book topic is named '🔊 Author - Title' from the book metadata (file name when there is no metadata), renamed to the file name as soon as the file arrives and to the final name after parsing; rename failures are reported

## [0.47.1-47] - 2026-11-04

Commits: `4ee26ca`, `3fa5526`, `a088b58`, `99bd69e`, `df0aaae`, `e5c0096`, `bb3c5d8`, `7dfa980`, `dd8156c`

### Fixed

- Voice samples in DM: no more duplicates (per-user in-flight lock, sent-state shared across Gemini models, the Samples button sends only missing voices) and no more missing voices (Gemini 429 rate limits are waited out and retried, menu shows N/M delivered)
- FB2/EPUB book parsing: nested sections become separate chapters, short front matter is merged instead of being voiced as 'Chapter 1', oversized chapters are split, EPUB chapters end at the next TOC anchor
- Book synthesis: each sub-chunk audio is saved on disk and sent as a separate part as soon as it is ready, then one joined chapter file is sent; a chapter is marked done only after a duration sanity check; send failures and rate limits fail the chapter with retry/skip instead of silently finishing
- Gemini TTS: all audio parts of a response are joined correctly (multi-part WAV) and MAX_TOKENS is treated as truncation

## [0.47.0] - 2026-11-03

Commits: `4f1526d`, `8faa153`, `b6d8fc3`

### Added

- /whisper_book command: audiobooks from EPUB/FB2/TXT/PDF in a dedicated session topic with a speaker-icon title
- Table of contents detection or logical 20-30k character parts, per-chapter Gemini TTS with sub-chunking, truncation detection and retries, one joined audio file per chapter with a next-chapter prompt
- Voice and model selection menu with voice samples sent to the user's DM (sent-state is tracked)
- Resumable book progress stored in book-state.json

## [0.46.0] - 2026-11-03

Commits: `9addb0b`, `5e96a27`, `0f288eb`, `63b9b5b`

### Added

- Orchestration goal flow: orchestrator announces subagent models/tasks, proposes acceptance criteria and sets /goal from an agreed [[GOAL]] marker; separate default-on step in the orchestration dialog
- Subagent model picker is two-step (favorites / recent / providers, then models) and shows the full catalog
- OpenChamber favorite models are shown first with a star in model pickers and cached locally for when OpenChamber is unavailable

### Fixed

- Explicit warning with the reason when the orchestrator goal cannot be set

## [0.45.0] - 2026-11-01

Commits: `1dc1d19`, `71a94ad`, `f7086a9`

### Added

- Show consecutive count and duration for watchdog findings, new restart/restart_failed/restart_skipped labels

### Fixed

- Run watchdog-check live instead of --dry-run so escalation labels reflect real state

## [0.44.1-29] - 2026-10-30

Commits: `2387af0`, `49a8ce7`

### Fixed

- ocv2-bot no longer inherits the OpenCode server password as OPENCHAMBER_UI_PASSWORD, which broke /goal with HTTP 401

## [0.44.0] - 2026-10-30

Commits: `684091d`, `eacccd5`, `241cc50`, `22926cc`, `75e6b7a`

### Added

- Choose allowed commands per binding in /remote_se wizard for remote topics
- Edit allowed commands of existing remote sessions

### Changed

- AGENTS.md: single bot repo rule for remote work

### Fixed

- Remote topic access is checked against the topic's allowedUserIds, including inline (callback_query) buttons

## [0.43.0] - 2026-10-30

Commits: `8094c97`, `67ff995`, `d638733`, `463bae1`, `5911911`, `0cfeeb4`, `341c2e8`, `b8e551c`, `7fd3f25`

### Added

- Transcription topic: /whisper creates a dedicated forum topic (or links to the existing one) where audio, video, voice and document files are transcribed via the STT service; the transcript comes with 'Clean up' and 'Summary' buttons that run the selected model (reply keyboard) in a temporary OpenCode session (TRANSCRIBE_DIRECTORY)

### Changed

- STT request timeout now scales with audio duration (duration x 2 + 30 s)

## [0.42.1-42.40.21] - 2026-10-29

Commits: `d7da3c4`, `0be7f83`

### Fixed

- Stored topic session directory is synced with OpenCode before prompting, so prompts go to the session's actual project after it was moved

## [0.42.1-42.40] - 2026-10-29

Commits: `159de37`, `4813d61`, `74621bc`

### Fixed

- Provider quotas title shows used quota, totals split into fresh tokens and cache, quota-hits block removed, Antigravity quotas read from the group summary endpoint with fallback

## [0.42.1-42] - 2026-10-28

Commits: `b55eabf`, `ebbd72a`, `ba16155`

### Fixed

- Assistant footer shows the root agent instead of the subagent's, puts root usage on the first line (subagents on a second line only when present) and uses a compact icon-free token format

## [0.42.0] - 2026-10-27

Commits: `04800b6`, `cea3e14`

### Added

- Compact two-line footer on assistant replies: agent, model, elapsed time, token usage (with cache) for the main agent and subagents, and subagent count

### Fixed

- Footer metadata is now tracked on every dispatch path (/new, /goal, /commands, scheduled tasks, orchestrator) and no longer leaks into the next reply

## [0.41.0] - 2026-10-27

Commits: `a1b2e65`, `9e92136`, `cbf6063`

### Added

- Configurable upload storage: TELEGRAM_UPLOAD_STORAGE=bot (default, files go to the bot folder .telegram-uploads/<project>-<hash>/) or project (files go to the project's .telegram-uploads folder).

## [0.40.0] - 2026-10-23

Commits: `84f350b`, `7d75c51`

### Changed

- /quotas report is compact: provider quota bars come first, antigravity models are grouped into Gemini and Claude/GPT bars, disabled providers and accounts are hidden, enabled account count is shown per provider, usage by model and project moves below the quotas, and the quota hits block shows only when there are hits

## [0.39.0] - 2026-10-23

Commits: `23bdf7d`, `5132478`

### Added

- Voice buttons ('Read aloud' / 'Always for this session') under /last assistant replies; the whole reply is voiced, not only the shown window

## [0.38.1-22] - 2026-10-23

Commits: `8b66ba4`, `8706464`

### Fixed

- Format and pin project selection in General scope for /open and /worktree

## [0.38.0] - 2026-10-23

Commits: `73d8652`, `1eb16b3`, `d27e69f`, `a846d3a`

### Added

- Accept arbitrary files (archives, office documents, video, animations, video notes, audio without STT, large text files) sent to a topic: the bot saves them into the project's .telegram-uploads folder (git-ignored) and passes the path to the agent; unsupported documents are no longer dropped silently.

## [0.37.26-25.21] - 2026-10-23

Commits: `6c38aae`, `000ddef`

### Fixed

- Voice buttons ('Voice this' / 'Always for this session') kept working only until the bot restarted; the pending replies and per-session mode are now stored in tts-state.json (30 days, 300 replies)
- TTS failures that are not HTTP errors (service unreachable, startup failure) now state the reason in the Telegram reply instead of a bare 'failed' message

## [0.37.26-25] - 2026-10-23

Commits: `e70e7b4`

### Fixed

- Selecting a project in /open no longer fails with an expired callback query when the project list is slow, so the project message and tag offer are still sent

## [0.37.25] - 2026-10-21

Commits: `5ceee72`

### Fixed

- Changing a project tag with "new and existing" no longer hangs the menu: topics are renamed in the background with a progress message, Telegram rate-limit retries are capped and session title lookups time out

## [0.37.0] - 2026-10-21

Commits: `b6946a9`, `104e841`, `31c34d1`

### Added

- Guided DevOps watchdog workflow covering every opencode-devops CLI step, GitHub sync confirmation and boot-time scheduling
- /quotas token usage report with live CLIProxy provider quota windows for claude, codex, antigravity, gemini, kimi and xai
- Global /orchestrator topic with its own session, deterministic digest, project priorities and manual/auto operator-controlled autonomy

### Changed

- DevOps CLI calls use the configured GitHub CLI credentials and surface suggested next steps

## [0.36.0] - 2026-10-21

Commits: `c835735`, `0325af8`

### Added

- On-demand Piper service: the bot starts it via TTS_PIPER_START_CMD on the first voice request, retries once if it exited, and the service exits after TTS_PIPER_IDLE_SECONDS of idle (TTS_PIPER_KEEP_LOADED keeps it running while /tts is on)

## [0.35.0] - 2026-10-21

Commits: `846b6ad`, `85c83bf`

### Added

- /tts wizard card: on/off toggle, TTS service, Gemini model and voice selection stored in settings.json (env values stay as defaults)
- Gemini 3.x TTS models (gemini-3.8-flash-tts, gemini-3.8-flash-lite-tts, gemini-3.1-flash-tts-preview) via the Interactions API

## [0.34.2233] - 2026-10-21

Commits: `6913447`

### Fixed

- Cancel button on the queued message notice now deletes the notice instead of leaving it in the topic.

## [0.34.22] - 2026-10-21

Commits: `ec32606`, `53666d7`

### Added

- Document Orchestration mode in English and Chinese READMEs

### Fixed

- Enforce strict prohibition of direct execution and shell in orchestrator prompt

## [0.34.0] - 2026-10-21

Commits: `f69afad`, `a5b17f3`

### Added

- Piper service option `PIPER_KEEP_LOADED_WHEN_TTS_ENABLED` (default true): set to false to unload the voice after idle even while /tts is on

## [0.33.21] - 2026-10-21

Commits: `ad3c80c`, `3139c5b`

### Fixed

- Scope project switch cleanup to current topic session to prevent dropping active sessions in other forum topics
- Drop queued prompt requests for detached or aborted sessions instead of hanging them indefinitely

## [0.33.0] - 2026-10-21

Commits: `5bceca4`

### Added

- Cancel button on the queued message notice that drops the message from the bot queue without sending it.

## [0.32.0] - 2026-10-21

Commits: `1899ea6`, `8ad9b1d`

### Added

- Local offline TTS provider `TTS_PROVIDER=piper` (config: `TTS_PIPER_API_URL`, `TTS_PIPER_VOICE`) backed by the Piper HTTP service in `tts-local/piper_server.py`
- Piper service keeps the default voice in memory while global /tts is on and unloads voices after idle while it is off

## [0.31.21] - 2026-10-21

Commits: `814619c`

### Fixed

- TTS failures now report the provider reason (HTTP status, message, auth/quota hints) in the Telegram reply instead of a bare error
- Long replies are voiced in chunks of up to 1000 characters and the TTS request timeout is 120s, so long texts no longer time out

## [0.31.0] - 2026-10-20

Commits: `2598701`

### Added

- `/toolview` command: tool output mode per topic (on / short / off). In General it applies to the whole current project; a topic setting overrides the project one.
- Short mode collapses tool details to the first line and keeps code files.

### Changed

- Topic and project tool output mode takes priority over `HIDE_TOOL_CALL_MESSAGES` / `HIDE_TOOL_FILE_MESSAGES`, which remain the default when nothing is chosen.

### Fixed

- Multiline shell/execute/MCP tool inputs no longer flood messages with code.

## [0.29.2] - 2026-10-20

Commits: `140cff4`

### Fixed

- Use repository folder name instead of full path in project selection message

## [0.29.1] - 2026-10-20

Commits: `8715ad8`

### Fixed

- Restore the DevOps chatId declaration so settings compilation and boot-time watchdog startup work

## [0.29.0] - 2026-10-16

Commits: `51330ba` (51330bac2f6c3b65b247d8b7ba4531e6a2c59004)

### Added

- The "message queued" notice now has a "⚡ Send now" button that removes the message from the bot
  queue and delivers it to the running session immediately (`delivery: "steer"`), so replies such
  as one-time codes requested by an orchestrator are no longer blocked behind the current run.

## [0.26.0] - 2026-10-16

Commits: `1829c00` (1829c0022ef3d4de876b0662c94e7967cde36995)

### Added

- `/open` folder browser shows the assigned project tag in front of folders that are projects with
  a tag (for the currently selected server).

## [0.25.2] - 2026-10-15

Commits: `c07e21f` (c07e21f27bc3239152c713abc5ed287bc87558f1)

### Fixed

- Final delivery never ran for V2 sessions, so the TTS reply buttons and automatic voice replies
  did not appear. Session events without a `location` (such as `session.execution.succeeded`) were
  dropped by the event dispatcher; they are now routed by the last known directory of their
  session, or to all subscribers when the session is unknown.
- `session.execution.succeeded` is now treated as a completion signal by the summary aggregator.

### Changed

- Added debug logs for completion signals and final delivery.

## [0.25.1] - 2026-10-15

Commits: `3ae5c33` (3ae5c33a630c96579119ed9abb9ab72a9c2f025b)

### Removed

- The "Remain Anonymous" check in the `/remote_se` wizard (added in 0.23.0) and its Retry /
  "Continue anyway" prompt. Telegram ignores this right for bots, so it cannot make the bot write
  on behalf of the group; the wizard no longer asks about it.

## [0.25.0] - 2026-10-15

Commits: `951b0db` (951b0db098523fbe0c4cf7375fa82a1f7156a523)

### Added

- Per-project topic tag in `/open`: after a project is selected, a "Project tag" button asks for an
  emoji or short text (sent as a message). Topics of that project are named `<tag>: <session title>`
  (for example `❤️: Fix bug`). When the tag changes, the bot asks whether to apply it to new
  sessions only or to new and existing sessions (existing topics are renamed). The tag can be removed
  the same way. Tags are stored per server and project in `settings.json` (`projectTags`) and are kept
  when a session is renamed.
- `/open` → "Create folder" now asks for the folder name as a text message (validated, with a cancel
  button and a message when the folder already exists) and then returns to the folder browser.

### Changed

- `formatTopicTitle` accepts an optional project tag and keeps it when the title is truncated.

### Removed

- The auto-generated `new-project-<time>` folder name in `/open`.

## [0.24.0] - 2026-10-15

Commits: `db4aa27` (db4aa27dfd1e73887a9d77f2d84e17ba90021de2)

### Added

- `/remote_se` settings card for an existing remote session: shows the chat, topic, allowed users and
  approval mode, with buttons to edit users, switch the approval mode (admin/local), delete the
  binding, and go back to the list. The edit/mode/delete flow had been lost in the multi-server port.

### Changed

- `/remote_se` menu labels are clearer: existing sessions are listed as "Configure: <topic name>" and
  the create button reads "Connect a new remote session", so they no longer look like two "new
  session" menus.
- The bot version is now read from `dist/build-info.json` written by `npm run build`, so the reported
  version always matches the compiled code (it falls back to `package.json` only without a build).

## [0.23.0] - 2026-10-14

Commits: `6944df0` (6944df03f18c63e3277fcafc043a47161ea565ba)

### Added

- `/remote_se` now checks that the bot is an anonymous administrator ("Remain Anonymous") in the
  target group, so its messages are signed with the group name. If not, the wizard explains how to
  enable it and offers Retry or "Continue anyway"; other permission problems still block the wizard.

## [0.22.1] - 2026-10-12

Commits: `2bff784` (2bff784356709c3a2fac346feb8cff8c32bba62d)

### Fixed

- Permission requests and questions raised by subagent (child) sessions are now shown in the topic
  of the parent session, both live and by the periodic permission recovery. Before, they were
  dropped, so the run hung until OpenCode interrupted it.
- A run interrupted by the server (`shutdown` / `inactivity`) now posts a notice in the topic
  instead of ending silently.
- Messages from unauthorized members of a group no longer clear the bot command menu for the
  whole group.
- Users granted access through `/remote_se` lost it once their remote topic was ended, because
  the allow list lived only on that topic binding. The list is now also stored per group
  (`groups.<chatId>.allowedUserIds`) and gives access in every topic of that group; in General
  they can still use only `/new` and `/status`.

### Changed

- Diagnostics: incoming text logs `threadId`, `is_topic_message` and the resolved scope; each early
  exit of the prompt handler logs its reason; unauthorized attempts log the chat id.

## [0.22.0] - 2026-10-12

Commits: `0c3b51e` (0c3b51e98ff94624291eadf4e1f9fea34ac48c19)

### Added

- Orchestration mode: a `🎼 Orchestration` reply-keyboard button (in General it replaces the
  "New Session Defaults:" label, in topics it is an extra row). The setup flow picks the
  subagent model (or session default) and a permission level: ask for everything, allow
  everything, or custom per-category (edit / shell / web / external directories → allow/ask/deny).
- When enabled, the bot injects an orchestrator system prompt into the session through
  OpenCode session instructions (key `telegram-bot.orchestration`) and applies session
  permission rules (inherited by subagents); disabling removes both. Settings are stored
  per scope and inherited by new topics created from General.
- Selecting a project in General posts a message that starts with the project name and the
  worktree path, and pins it (previous pins are kept).

### Changed

- Keyboard layout options for General/topic scopes are built by one helper
  (`getMainKeyboardOptionsForScope`) instead of duplicated blocks.

## [0.21.0] - 2026-10-12

Commits: `b4a9205` (b4a9205cb119bda05567ff79a78186121eb01b4b)

### Added

- `/service` accepts either the service id or the display name shown in `/status`
  (case-insensitive, names with spaces allowed), e.g. `/service restart OpenCode V2 (secondary)`.
- `/service` without arguments shows the live service list as `id (name)`; `supervisor` is excluded.
- i18n keys `service.usage_with_list` and `service.unknown` (en, ru).
- Versioning rule in `AGENTS.md` and this changelog.

### Changed

- `/service` now uses the live service list from the stack script (the same source as `/status`)
  instead of a hard-coded list; unknown service names are rejected with the current list.
- Stack status fetching/parsing moved to `src/service/stack-services.ts` and shared by `/status`
  and `/service`.

### Removed

- Hard-coded service list from the `service.usage` text.

[Unreleased]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.82.1...HEAD
[0.82.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.82.0...v0.82.1
[0.82.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.81.1...v0.82.0
[0.81.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.81.0...v0.81.1
[0.81.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.80.0...v0.81.0
[0.80.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.79.2...v0.80.0
[0.79.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.79.1...v0.79.2
[0.79.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.79.0...v0.79.1
[0.79.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.78.0...v0.79.0
[0.78.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.77.1...v0.78.0
[0.77.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.77.0...v0.77.1
[0.77.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.76.2...v0.77.0
[0.76.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.76.1...v0.76.2
[0.76.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.76.0...v0.76.1
[0.76.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.75.0...v0.76.0
[0.75.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.74.3...v0.75.0
[0.74.3]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.74.2...v0.74.3
[0.74.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.74.1...v0.74.2
[0.74.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.74.0...v0.74.1
[0.74.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.73.1...v0.74.0
[0.73.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.73.0...v0.73.1
[0.73.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.72.0...v0.73.0
[0.72.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.71.2...v0.72.0
[0.71.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.71.1...v0.71.2
[0.71.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.71.0...v0.71.1
[0.71.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.70.1...v0.71.0
[0.70.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.70.0...v0.70.1
[0.70.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.69.3...v0.70.0
[0.69.3]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.69.2...v0.69.3
[0.69.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.69.1...v0.69.2
[0.69.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.69.0...v0.69.1
[0.69.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.68.3...v0.69.0
[0.68.3]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.68.2...v0.68.3
[0.68.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.68.1...v0.68.2
[0.68.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.68.0...v0.68.1
[0.68.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.67.0...v0.68.0
[0.67.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.66.1...v0.67.0
[0.66.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.66.0...v0.66.1
[0.66.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.65.3...v0.66.0
[0.65.3]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.65.2...v0.65.3
[0.65.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.65.1...v0.65.2
[0.65.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.65.0...v0.65.1
[0.65.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.64.3...v0.65.0
[0.64.3]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.64.2...v0.64.3
[0.64.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.64.1...v0.64.2
[0.64.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.64.0...v0.64.1
[0.64.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.63.1...v0.64.0
[0.63.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.63.0...v0.63.1
[0.63.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.62.1...v0.63.0
[0.62.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.62.0...v0.62.1
[0.62.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.61.1...v0.62.0
[0.61.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.61.0...v0.61.1
[0.61.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.60.2...v0.61.0
[0.60.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.60.1...v0.60.2
[0.60.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.60.0...v0.60.1
[0.60.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.59.0...v0.60.0
[0.59.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.58.0...v0.59.0
[0.58.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.57.1...v0.58.0
[0.57.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.57.0...v0.57.1
[0.57.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.56.0...v0.57.0
[0.56.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.55.0...v0.56.0
[0.55.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.54.2...v0.55.0
[0.54.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.54.1...v0.54.2
[0.54.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.54.0...v0.54.1
[0.54.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.53.0...v0.54.0
[0.53.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.52.0...v0.53.0
[0.52.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.51.1...v0.52.0
[0.51.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.51.0...v0.51.1
[0.51.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.50.0...v0.51.0
[0.50.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.49.2...v0.50.0
[0.49.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.49.1...v0.49.2
[0.49.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.49.0...v0.49.1
[0.49.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.48.3...v0.49.0
[0.48.3]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.48.2...v0.48.3
[0.48.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.48.1...v0.48.2
[0.48.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.48.0...v0.48.1
[0.48.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.47.2...v0.48.0
[0.47.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.47.1-47...v0.47.2
[0.47.1-47]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.47.0...v0.47.1-47
[0.47.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.46.0...v0.47.0
[0.46.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.45.0...v0.46.0
[0.45.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.44.1-29...v0.45.0
[0.44.1-29]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.44.0...v0.44.1-29
[0.44.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.43.0...v0.44.0
[0.43.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.42.1-42.40.21...v0.43.0
[0.42.1-42.40.21]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.42.1-42.40...v0.42.1-42.40.21
[0.42.1-42.40]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.42.1-42...v0.42.1-42.40
[0.42.1-42]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.42.0...v0.42.1-42
[0.42.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.41.0...v0.42.0
[0.41.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.40.0...v0.41.0
[0.40.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.39.0...v0.40.0
[0.39.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.38.1-22...v0.39.0
[0.38.1-22]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.38.0...v0.38.1-22
[0.38.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.37.26-25.21...v0.38.0
[0.37.26-25.21]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.37.26-25...v0.37.26-25.21
[0.37.26-25]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.37.25...v0.37.26-25
[0.37.25]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.37.0...v0.37.25
[0.37.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.34.2233...v0.35.0
[0.34.2233]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.34.22...v0.34.2233
[0.34.22]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.34.0...v0.34.22
[0.34.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.33.21...v0.34.0
[0.33.21]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.33.0...v0.33.21
[0.33.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.31.21...v0.32.0
[0.31.21]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.31.0...v0.31.21
[0.31.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.29.2...v0.31.0
[0.29.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.29.1...v0.29.2
[0.29.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.29.0...v0.29.1
[0.29.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.26.0...v0.29.0
[0.26.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.25.2...v0.26.0
[0.25.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.25.1...v0.25.2
[0.25.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.25.0...v0.25.1
[0.25.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.22.1...v0.23.0
[0.22.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/releases/tag/v0.21.0
