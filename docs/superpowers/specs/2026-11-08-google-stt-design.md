# Google STT Option — Design Spec

Date: 2026-11-08
Status: Proposed (design only, no production code)
Scope: `multitreadsbot-ocv2` (Telegram bot). OpenChamber is out of scope.

## 1. Goal

Add a Google speech-recognition provider to the bot's voice-to-text path, selectable from `/whisper_model`, alongside the existing OpenAI-compatible local STT (`STT_API_URL`). Local STT stays the default. Google is opt-in.

## 2. Current state (verified in repo)

- `src/stt/client.ts`: `transcribeAudio` sends audio to an OpenAI-compatible endpoint (`STT_API_URL`, `STT_API_KEY`, `STT_MODEL`, `STT_LANGUAGE`). `computeSttTimeoutMs` derives the request timeout from audio length.
- `src/stt/model.ts`: `SttSettings` holds `model`, `prewarm`, `idleMinutes`. There is no provider field.
- `src/bot/commands/whisper-model.ts` and `whisper-model-menu.ts`: `wm:` callback menu; keyboard and text builders. Model rows exist; no provider row.
- `src/transcribe/handler.ts` and `src/bot/handlers/voice.ts`: callers of `transcribeAudio`.
- `src/tts/selection.ts`: `GEMINI_TTS_MODELS` allow-list. This is the pattern to mirror for STT Google models.
- `src/tts/gemini-pool.ts`, `src/book/key-pool.ts`, `src/book/key-gate.ts`, `src/book/key-cooldown-store.ts`: Gemini key catalog, lease, and cooldown. Cooldown is set only on HTTP 429 and persisted to `book-key-cooldowns.json`, shared with TTS.
- Key catalog: JSON files in `TTS_GEMINI_KEYS_DIR` (9 files). Each declares `tts_models: ["gemini-2.5-flash-preview-tts"]` only. The pool is therefore TTS-scoped.
- Env names in use: `STT_API_URL`, `STT_API_KEY`, `STT_LANGUAGE`, `STT_MODEL`, `STT_NOTE_PROMPT`, `TTS_GEMINI_API_KEY`, `TTS_GEMINI_KEYS_DIR`, `TTS_GEMINI_MODEL`. `GOOGLE_APPLICATION_CREDENTIALS` is unset. No GCP project is configured.

## 3. Google paths for Telegram voice (ogg/opus)

Telegram voice notes arrive as `audio/ogg` (Opus). The candidate paths:

| Path | Endpoint | Ogg/Opus | Auth | Notes |
|---|---|---|---|---|
| A. Gemini `gemini-3.5-transcribe` | `POST /v1beta/interactions` with uploaded file (Files API) | Documented: `audio/ogg`, `audio/opus` in supported MIME list | Gemini API key (existing pool) | Unary limit 1 h; 30 min when diarization or word timestamps are on. Language hints via `language_codes`. `smart` mode available. |
| B. Cloud Speech-to-Text v2 Chirp | `speech.googleapis.com` v2 `recognize` | Classic v1 docs list `OGG_OPUS` (8/12/16/24/48 kHz); Chirp v2 encoding list not fetched | Service account / ADC, GCP project, billing | New GCP setup; needs IAM and project config. |
| C. Gemini OpenAI-compatible | `generativelanguage.googleapis.com/v1beta/openai/` `audio/transcriptions` | Not verified for Gemini audio input | Gemini API key | Would fit the existing OpenAI-style client, but Gemini OpenAI compat doc does not list an STT endpoint in the pages read. Treat as unverified. |

### Recommendation (single)

**Path A: `gemini-3.5-transcribe` via the Interactions API, with the audio uploaded through the Files API.** Reasons:

1. Ogg/Opus is in the documented MIME list, so no transcoding is needed.
2. It reuses the existing Gemini key pool and key-gate code; no new cloud project.
3. `language_codes: ["ru-RU"]` (or an empty list for auto) matches `STT_LANGUAGE`.
4. Unary requests cover Telegram voice notes (typically under a few minutes) with a wide margin.

### Fallbacks

- **F1 (if Files API upload is awkward for small clips):** `generateContent` with inline `audio/ogg` on the same model. Inline is documented for audio understanding (20 MB total request limit), but inline is **not** documented for `gemini-3.5-transcribe` in the pages read. Verify with one tiny call before relying on it.
- **F2 (if Gemini transcription quality or availability is unacceptable):** Cloud STT v2 Chirp with `OGG_OPUS`. Requires a GCP project, service account, and billing.

### Verified facts vs assumptions

Verified (fetched 2026-11-08):
- `gemini-3.5-transcribe` supports `audio/ogg` and `audio/opus` — https://ai.google.dev/gemini-api/docs/transcribe
- Unary limit 1 h; 30 min with diarization or word timestamps — same page.
- `language_codes` BCP-47 incl. `ru-RU`; `smart` and `verbatim` modes; `smart` is incompatible with timestamps and diarization — same page.
- Model supports `generateContent`/`countTokens` (from `GET /v1beta/models`, no generation) — https://ai.google.dev/gemini-api/docs/models/gemini-3.5-transcribe
- Pricing (paid): `gemini-3.5-transcribe` about $0.003/min audio input; free-tier entry listed as free of charge — https://ai.google.dev/gemini-api/docs/pricing
- Rate limits are per project, not per key; 429 `RESOURCE_EXHAUSTED` — https://ai.google.dev/gemini-api/docs/rate-limits
- Cloud STT v1 `OGG_OPUS` support and sample-rate constraints — https://cloud.google.com/speech-to-text/docs/encoding
- Cloud STT Standard $0.016/min; Dynamic batch $0.003/min — https://cloud.google.com/speech-to-text/pricing

Assumptions (not verified):
- Inline `audio/ogg` works on `gemini-3.5-transcribe` (F1).
- Gemini key pool keys work for `gemini-3.5-transcribe` (the JSON files only list TTS models).
- The price-change dates for `gemini-3.5-transcribe` pricing are not in the fetched text.
- Chirp v2 accepts `OGG_OPUS` for Telegram-sized clips.

## 4. Configuration (`settings.json`)

Add an `stt` block; absent block means current behavior.

```json
"stt": {
  "provider": "local",
  "model": "<existing local model id>",
  "google": { "model": "gemini-3.5-transcribe", "mode": "verbatim" }
}
```

- `provider`: `"local"` (default) | `"google"`.
- `google.model`: allow-list `GOOGLE_STT_MODELS = ["gemini-3.5-transcribe"]` in a new `src/stt/google-selection.ts`, mirroring `src/tts/selection.ts`.
- `google.mode`: `"verbatim"` (default; required for timestamps) | `"smart"`.
- Keys are **not** stored in `settings.json`. They come from env or the key dir (see §6).

Env additions (names only, `.env.example` to document):
- `STT_GOOGLE_ENABLED` is **not** added; provider choice lives in `settings.json` via `/whisper_model`.
- `STT_GOOGLE_API_KEY` (optional; if empty, use the Gemini key pool).
- `STT_GOOGLE_KEYS_DIR` (optional; default to `TTS_GEMINI_KEYS_DIR` only if Open Question Q1 resolves to shared pool).

## 5. Bot integration

### 5.1 Routing (`src/stt/client.ts`)

- `transcribeAudio(input)` reads `SttSettings.provider`.
- `"local"`: unchanged path (OpenAI-compatible HTTP to `STT_API_URL`).
- `"google"`: call `transcribeWithGoogle(input, settings.google)` in a new `src/stt/google-client.ts`.
- Both return the same result shape `{ text, durationMs }` so callers (`src/transcribe/handler.ts`, `src/bot/handlers/voice.ts`) do not change.

### 5.2 Google client (`src/stt/google-client.ts`)

1. Acquire a key lease (see §6).
2. Upload the ogg file via Files API (`files.upload`, `audio/ogg`), or use F1 inline if the check in §10 passes.
3. Call `POST https://generativelanguage.googleapis.com/v1beta/interactions` with `model`, `input` (audio), and `generation_config.transcription_config` (`language_codes` from `STT_LANGUAGE`, `mode`, `custom_vocabulary` from `STT_NOTE_PROMPT` terms if any).
4. Read `output_text`.
5. Delete the uploaded file after the response (best effort; log on failure).

Prompts: `STT_NOTE_PROMPT` is free-form text for the local model. For Google, it is **not** sent as a prompt. It can map to `custom_vocabulary` only if it is a term list (Open Question Q4). Otherwise it is ignored with a `debug` log.

### 5.3 Timeouts

- Reuse `computeSttTimeoutMs(durationSeconds)` for the HTTP timeout.
- Add a fixed upload timeout separate from generation timeout. Values are set in code; not user-configurable.

### 5.4 Cost and size guard

- Max duration for Google: 10 min per voice message (config constant `GOOGLE_STT_MAX_SECONDS = 600`). Longer audio is rejected with a localized message before upload.
- Max file size: 14 MiB raw audio. Inline base64 expands it by 4/3, so the request stays under Gemini's 20 MB inline request limit.
- Language: Whisper codes such as `ru`/`en` map to BCP-47 (`ru-RU`/`en-US`) via `src/stt/google-language.ts`; other well-formed BCP-47 tags pass through.
- Rationale: bounds paid usage per message; Telegram voice rarely exceeds this.

### 5.5 `/whisper_model` UI

- New keyboard row: "Provider: Local | Google" (callback `wm:provider:local` / `wm:provider:google`).
- When provider is `google`, show a "Google model" row listing `GOOGLE_STT_MODELS` (callback `wm:gmodel:<id>`), plus a "Mode: verbatim/smart" toggle.
- When provider is `google` and no key is available (§6.3), show the status line, not the row, and keep provider set but mark unavailable.
- Local model rows and download/prewarm logic are hidden while provider is `google`.
- Menu text builder in `whisper-model-menu.ts` gets a provider line. Callback handling in `whisper-model.ts` extends the existing `wm:` switch.

### 5.6 Error mapping

| Condition | User message key | Log level |
|---|---|---|
| No key available (all cooled or none configured) | `stt.google.noKey` | warn |
| HTTP 429 / `RESOURCE_EXHAUSTED` | `stt.google.rateLimited` | warn; record cooldown |
| Audio over max duration | `stt.google.tooLong` | info |
| HTTP 400 unsupported audio / language | `stt.google.badInput` | warn |
| Timeout | `stt.google.timeout` | warn |
| Other 5xx / network | `stt.google.failed` | error (context: op, duration) |

Never send stack traces or raw API bodies to the user.

### 5.7 Missing key, cooldown, and fallback

- If provider is `google` and no key is available, **do not silently fall back to local** unless the user enabled fallback (Open Question Q2). Default: return `stt.google.noKey` to the user.
- Cooldown: reuse the existing key cooldown store; a 429 on a Google STT call marks that key cooled, same as TTS.
- Fallback option (if Q2 = yes): on `noKey` or 429 only, retry once with local STT if `STT_API_URL` is configured.

### 5.8 Privacy note

- Google STT sends voice audio to Google. Show a one-line note in `/whisper_model` when provider is `google` (`stt.google.privacyNote`).
- Do not log audio bytes, transcripts, or file URIs at info level. Debug logs may include byte length and duration only.

### 5.9 Logging

Follow AGENTS.md: `logger.debug` for request details (model, mode, duration, bytes), `logger.info` for each completed transcription (provider, duration), `logger.warn` for 429/timeout/no key, `logger.error` for unexpected failures. Never log key values; key names only, masked.

### 5.10 i18n

Add keys under `stt.google.*` and `whisperModel.provider.*` in all 6 locale files under `src/i18n/` (confirm exact directory during implementation). Keys:
- `stt.google.noKey`, `stt.google.rateLimited`, `stt.google.tooLong`, `stt.google.badInput`, `stt.google.timeout`, `stt.google.failed`, `stt.google.privacyNote`
- `whisperModel.provider.label`, `whisperModel.provider.local`, `whisperModel.provider.google`, `whisperModel.googleModel.label`, `whisperModel.mode.verbatim`, `whisperModel.mode.smart`

## 6. Key handling

- Source of keys, in order: `STT_GOOGLE_API_KEY` (single key) if set; otherwise the Gemini key catalog (`TTS_GEMINI_KEYS_DIR` or `STT_GOOGLE_KEYS_DIR`) filtered by `stt_models` containing the chosen model.
- Requires catalog change: each key JSON may declare `stt_models`. Keys without it are excluded from STT (safe default). Existing TTS keys are unchanged.
- Keys never printed. Logs use key file names with masking (`gemini_tts_***3f2`).
- Key files keep existing permission checks (`drwx------`, `0600`).
- Keys live outside git; `.env.example` lists names only.

### 6.1 Lease and cooldown

- Reuse `key-gate.ts` lease and `key-cooldown-store.ts`. Cooldown key namespace is shared with TTS; a key cooled for TTS is also skipped for STT (acceptable: Google rate limits are per project, see §3).
- Only HTTP 429 creates a cooldown.

### 6.2 Process

Single attempt per request with one retry on 429 to a different key (if available). No retry loops.

### 6.3 Status

`whisper-model` status line shows: `Google: ready` | `Google: no key` | `Google: cooled (until HH:MM)`.

## 7. Test plan

Unit tests (Vitest, `tests/stt/`):
- `google-selection.test.ts`: allow-list, invalid model rejected, default mode.
- `google-client.test.ts`: use a `node:http` fake server on a random port as the Gemini base URL. Cases:
  - success: returns `output_text`;
  - 429 with `RESOURCE_EXHAUSTED`: maps to `rateLimited`, cooldown recorded;
  - 400 unsupported format: maps to `badInput`;
  - slow response beyond `computeSttTimeoutMs`: maps to `timeout`;
  - 5xx: maps to `failed`;
  - file deletion called after success and after failure (best effort).
- `client.routing.test.ts`: `provider: local` calls OpenAI-compatible URL; `provider: google` calls Google client; no call to local when provider is google.
- `key-catalog.test.ts`: keys without `stt_models` are excluded from STT; TTS selection unchanged.
- `whisper-model-menu.test.ts`: provider row present; Google model row only when provider is google; privacy note present.
- `i18n.test.ts`: every new key exists in all 6 locales.

Manual checks (after implementation, with user approval for any restart):
- One real voice note in Russian with `provider: google` (one paid call).
- Forced `noKey` by pointing key dir to empty path (no paid call).

Regression: `npm run build`, `npm run lint`, `npm test`.

## 8. Rollout and rollback

- Default: `stt.provider` absent or `local`. No behavior change on upgrade.
- Rollout: release via `release.sh` on merge to main (version bump happens only then). Restart `ocv2-bot` through the stack script with user approval.
- Enable: `/whisper_model` → Provider → Google. Stored in `settings.json`.
- Rollback: `/whisper_model` → Provider → Local (no restart). Or remove the `stt` block from `settings.json`.
- Code rollback: revert the release commit; `google-client.ts` is not imported when provider is local.

## 9. Task breakdown

1. **Settings and allow-list** — `src/stt/model.ts` (add `provider`, `google`), `src/stt/google-selection.ts` (new), tests in `tests/stt/google-selection.test.ts`.
2. **Key catalog extension** — `src/book/key-pool.ts` (parse optional `stt_models`), `src/tts/gemini-pool.ts` (filter for STT lease), tests `tests/book/key-catalog.test.ts`.
3. **Google client** — `src/stt/google-client.ts` (new): Files API upload, Interactions call, error mapping, timeouts; tests `tests/stt/google-client.test.ts` with node:http fake server.
4. **Routing** — `src/stt/client.ts` (provider branch in `transcribeAudio`, duration guard), tests `tests/stt/client.routing.test.ts`.
5. **Menu and callbacks** — `src/bot/commands/whisper-model-menu.ts` (provider row, Google rows, privacy note, status), `src/bot/commands/whisper-model.ts` (`wm:provider:*`, `wm:gmodel:*`, `wm:mode:*`); tests `tests/bot/whisper-model-menu.test.ts`.
6. **i18n and env docs** — six locale files under `src/i18n/` (confirm path), `.env.example` (names only), `tests/i18n.test.ts` coverage.
7. **Docs** — `PRODUCT.md` checkboxes for Google STT; `README` env section; no CHANGELOG or version edits on the feature branch.

## 10. Open questions

- **Q1. Key scope:** Should STT use the existing TTS-scoped Gemini key pool (add `stt_models` to each JSON) or a separate `STT_GOOGLE_KEYS_DIR`?
  Recommendation: reuse the pool; add `stt_models` to each key file. Keeps one key inventory and one cooldown store.
- **Q2. Fallback to local on Google failure:** Should a missing key or 429 fall back to local STT automatically?
  Recommendation: no by default; show the error. Make it a per-user toggle later if needed.
- **Q3. Inline audio:** Is inline `audio/ogg` accepted by `gemini-3.5-transcribe` via `generateContent`?
  Recommendation: implement Files API upload first (documented). Run one tiny inline probe (≤1 s clip, one call, only if a key exists) before deciding to add F1.
- **Q4. `STT_NOTE_PROMPT` mapping:** Should it feed `custom_vocabulary`?
  Recommendation: only if it is a plain term list; otherwise ignore for Google. Note that `custom_vocabulary` cannot be combined with timestamps or diarization (not used here).
- **Q5. Mode default:** `verbatim` or `smart`?
  Recommendation: `verbatim` (closest to the local model output; `smart` removes filler words the user may want).
- **Q6. Pricing check:** Confirm current `gemini-3.5-transcribe` price and free-tier status on the pricing page before enabling by default.
  Recommendation: keep provider opt-in; document the cost per minute in the privacy note.
- **Q7. Chirp (F2) readiness:** Is a GCP project with billing available?
  Recommendation: no GCP setup now; keep as F2 only.

## 11. Out of scope

- OpenChamber (dictates directly to whisper-stt; not routed through the bot).
- Streaming or live transcription (`gemini-3.5-transcribe-live`).
- Speaker diarization and word timestamps in the bot UI.
- Changes to TTS behavior.
