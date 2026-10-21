# Local Piper TTS service

Offline text-to-speech for the bot (`TTS_PROVIDER=piper`). A small HTTP service that keeps
[Piper](https://github.com/OHF-Voice/piper1-gpl) voices in memory (GPL-3.0, runs as a separate
process, not linked into the bot).

## On-demand start (recommended)

Set `TTS_PIPER_START_CMD` in the bot's `.env` and the bot launches this service itself on the first
voice request (about 3-6 s cold start), waits for `/health`, and retries once if the service
exited right after the check. The service is started detached with `PIPER_EXIT_ON_IDLE=true`, so it
terminates after `TTS_PIPER_IDLE_SECONDS` (default 300) without requests and uses no memory while
nobody listens. Set `TTS_PIPER_KEEP_LOADED=true` to keep it running with the voice loaded while
global `/tts` is on. Only local service URLs (`127.0.0.1`/`localhost`) are auto-started; the
service log is `<bot home>/logs/piper-service.log`.

```env
TTS_PROVIDER=piper
TTS_PIPER_START_CMD=/var/opt/piper-tts/venv/bin/python /var/opt/multitreadsbot-ocv2/tts-local/piper_server.py
```

## Memory policy

- Global `/tts` **on** (`global.ttsEnabled` in the bot's `settings.json`) and
  `PIPER_KEEP_LOADED_WHEN_TTS_ENABLED=true` (default): the default voice is preloaded and stays
  in memory (~260 MB).
- Otherwise (`/tts` off, or the option set to `false`): voices are loaded on demand and unloaded
  after `PIPER_IDLE_SECONDS` without requests (next reply pays ~2-3 s load time).

## Install (already done on this host)

```bash
mkdir -p /var/opt/piper-tts/voices && cd /var/opt/piper-tts
python3 -m venv venv && venv/bin/pip install piper-tts
for v in irina denis dmitri ruslan; do
  venv/bin/python -m piper.download_voices ru_RU-$v-medium --download-dir voices
done
```

## Run

```bash
PIPER_SETTINGS_FILE=/root/.config/multitreadsbot-ocv2/settings.json \
  /var/opt/piper-tts/venv/bin/python tts-local/piper_server.py
```

Manual run is only needed without `TTS_PIPER_START_CMD`; the service is not part of the
`opencode-stack.sh` stack.

## Environment

| Variable               | Default                     | Meaning                                        |
| ---------------------- | --------------------------- | ---------------------------------------------- |
| `PIPER_HOST`           | `127.0.0.1`                 | Bind address                                   |
| `PIPER_PORT`           | `5005`                      | Port                                           |
| `PIPER_VOICES_DIR`     | `/var/opt/piper-tts/voices` | Directory with `*.onnx` + `*.onnx.json`        |
| `PIPER_DEFAULT_VOICE`  | `ru_RU-irina-medium`        | Voice kept resident while `/tts` is on         |
| `PIPER_SETTINGS_FILE`  | (empty)                     | Bot `settings.json`; empty means `/tts` is off |
| `PIPER_IDLE_SECONDS`   | `300`                       | Idle time before unloading while `/tts` is off |
| `PIPER_MAX_TEXT_CHARS` | `4000`                      | Request size limit                             |
| `PIPER_EXIT_ON_IDLE`   | `false`                     | Exit the process (not just unload) when idle   |

Bot side (`.env`): `TTS_PROVIDER=piper`, `TTS_PIPER_API_URL=http://127.0.0.1:5005`,
`TTS_PIPER_VOICE=ru_RU-irina-medium`.

## API

- `GET /health` – status, loaded voices, resident flag
- `GET /voices` – available voices
- `POST /synthesize` – `{"text": "...", "voice": "ru_RU-irina-medium"}` → `audio/wav`
