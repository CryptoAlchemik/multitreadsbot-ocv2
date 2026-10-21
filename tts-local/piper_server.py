#!/usr/bin/env python3
"""Local Piper TTS HTTP service for the Telegram bot.

Endpoints:
  GET  /health      -> {"status", "loaded": [voices], "resident": bool, "voices": [...]}
  GET  /voices      -> {"voices": [...]}
  POST /synthesize  -> audio/wav; JSON body {"text": "...", "voice": "ru_RU-irina-medium"}

Memory policy: the process itself is cheap (no model loaded). While global /tts is
enabled in the bot's settings.json and PIPER_KEEP_LOADED_WHEN_TTS_ENABLED is true, the
default voice is kept loaded permanently ("resident"). Otherwise loaded voices are
unloaded after PIPER_IDLE_SECONDS without requests.

Configuration (environment):
  PIPER_HOST (127.0.0.1), PIPER_PORT (5005), PIPER_VOICES_DIR, PIPER_DEFAULT_VOICE,
  PIPER_SETTINGS_FILE (bot settings.json, read for global.ttsEnabled),
  PIPER_IDLE_SECONDS (300), PIPER_MAX_TEXT_CHARS (4000),
  PIPER_KEEP_LOADED_WHEN_TTS_ENABLED (true): keep the default voice resident while /tts is on
  PIPER_EXIT_ON_IDLE (false): terminate the whole process after PIPER_IDLE_SECONDS without
    requests (used when the bot starts the service on demand)
"""

import gc
import io
import json
import logging
import os
import re
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from piper import PiperVoice

HOST = os.environ.get("PIPER_HOST", "127.0.0.1")
PORT = int(os.environ.get("PIPER_PORT", "5005"))
VOICES_DIR = Path(os.environ.get("PIPER_VOICES_DIR", "/var/opt/piper-tts/voices"))
DEFAULT_VOICE = os.environ.get("PIPER_DEFAULT_VOICE", "ru_RU-irina-medium")
SETTINGS_FILE = os.environ.get("PIPER_SETTINGS_FILE", "")
IDLE_SECONDS = int(os.environ.get("PIPER_IDLE_SECONDS", "300"))
MAX_TEXT_CHARS = int(os.environ.get("PIPER_MAX_TEXT_CHARS", "4000"))
KEEP_LOADED_WHEN_ENABLED = os.environ.get(
    "PIPER_KEEP_LOADED_WHEN_TTS_ENABLED", "true"
).strip().lower() not in ("0", "false", "no", "off")
EXIT_ON_IDLE = os.environ.get("PIPER_EXIT_ON_IDLE", "false").strip().lower() in (
    "1",
    "true",
    "yes",
    "on",
)
HOUSEKEEPING_INTERVAL_SECONDS = 10
VOICE_NAME_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+$")

log = logging.getLogger("piper-server")


class VoicePool:
    """Loads Piper voices lazily and unloads them according to the memory policy."""

    def __init__(self) -> None:
        self._voices: dict[str, PiperVoice] = {}
        self._last_used = time.monotonic()
        self._lock = threading.Lock()

    def available(self) -> list[str]:
        return sorted(path.stem for path in VOICES_DIR.glob("*.onnx"))

    def loaded(self) -> list[str]:
        with self._lock:
            return sorted(self._voices)

    def synthesize(self, text: str, voice_name: str) -> bytes:
        with self._lock:
            self._last_used = time.monotonic()
            voice = self._get_locked(voice_name)
            buffer = io.BytesIO()
            with wave.open(buffer, "wb") as wav_file:
                voice.synthesize_wav(text, wav_file)
            self._last_used = time.monotonic()
            return buffer.getvalue()

    def preload(self, voice_name: str) -> None:
        with self._lock:
            self._get_locked(voice_name)

    def unload_all(self) -> None:
        with self._lock:
            if not self._voices:
                return
            self._voices.clear()
        gc.collect()
        log.info("Unloaded all voices (idle, /tts disabled)")

    def idle_seconds(self) -> float:
        return time.monotonic() - self._last_used

    def _get_locked(self, voice_name: str) -> PiperVoice:
        voice = self._voices.get(voice_name)
        if voice is not None:
            return voice
        model_path = VOICES_DIR / f"{voice_name}.onnx"
        if not model_path.is_file():
            raise FileNotFoundError(f"voice not found: {voice_name}")
        started = time.monotonic()
        voice = PiperVoice.load(model_path)
        self._voices[voice_name] = voice
        log.info("Loaded voice %s in %.1fs", voice_name, time.monotonic() - started)
        return voice


POOL = VoicePool()


def tts_enabled() -> bool:
    """Reads the bot's global /tts flag; a missing or broken file counts as disabled."""
    if not SETTINGS_FILE:
        return False
    try:
        with open(SETTINGS_FILE, encoding="utf-8") as handle:
            return bool(json.load(handle).get("global", {}).get("ttsEnabled", False))
    except (OSError, ValueError):
        return False


def resident_wanted() -> bool:
    return KEEP_LOADED_WHEN_ENABLED and tts_enabled()


def housekeeping_loop() -> None:
    resident = None
    while True:
        enabled = resident_wanted()
        if enabled and DEFAULT_VOICE not in POOL.loaded():
            try:
                POOL.preload(DEFAULT_VOICE)
            except Exception:  # noqa: BLE001 - keep the loop alive, error is logged
                log.exception("Failed to preload default voice %s", DEFAULT_VOICE)
        if enabled != resident:
            log.info("Resident mode: %s", "on (/tts enabled)" if enabled else "off")
            resident = enabled
        if not enabled and POOL.idle_seconds() >= IDLE_SECONDS:
            if EXIT_ON_IDLE:
                log.info("Idle for %ds, exiting (the bot restarts the service on demand)", IDLE_SECONDS)
                logging.shutdown()
                os._exit(0)
            POOL.unload_all()
        time.sleep(HOUSEKEEPING_INTERVAL_SECONDS)


class Handler(BaseHTTPRequestHandler):
    server_version = "PiperServer/1"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        log.debug("%s - %s", self.address_string(), format % args)

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send_json(
                200,
                {
                    "status": "ok",
                    "loaded": POOL.loaded(),
                    "resident": resident_wanted(),
                    "defaultVoice": DEFAULT_VOICE,
                    "voices": POOL.available(),
                },
            )
        elif self.path == "/voices":
            self._send_json(200, {"voices": POOL.available()})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/synthesize":
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, OSError):
            self._send_json(400, {"error": "invalid JSON body"})
            return

        text = str(payload.get("text", "")).strip()
        voice_name = str(payload.get("voice") or DEFAULT_VOICE)
        if not text:
            self._send_json(400, {"error": "text is empty"})
            return
        if len(text) > MAX_TEXT_CHARS:
            self._send_json(413, {"error": f"text is longer than {MAX_TEXT_CHARS} characters"})
            return
        if not VOICE_NAME_PATTERN.match(voice_name):
            self._send_json(400, {"error": "invalid voice name"})
            return

        try:
            audio = POOL.synthesize(text, voice_name)
        except FileNotFoundError as error:
            self._send_json(404, {"error": str(error)})
            return
        except Exception as error:  # noqa: BLE001 - reported to the client
            log.exception("Synthesis failed")
            self._send_json(500, {"error": f"synthesis failed: {error}"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)


def main() -> None:
    logging.basicConfig(
        level=os.environ.get("PIPER_LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    threading.Thread(target=housekeeping_loop, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    log.info(
        "Listening on %s:%d (voices dir %s, default %s, idle %s after %ds)",
        HOST,
        PORT,
        VOICES_DIR,
        DEFAULT_VOICE,
        "exit" if EXIT_ON_IDLE else "unload",
        IDLE_SECONDS,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
