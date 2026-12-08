# whisper-stt Service API Contract (bot side)

This is the contract the bot's typed client (`src/stt/service-client.ts`) expects. Fields the
service does not send are read as unknown or unsupported, and unknown extra fields are ignored.
A download is offered only when the service reports `capabilities.download === true`.

## Base URL and auth

- `STT_API_URL` is the base URL including `/v1`, for example `http://127.0.0.1:<port>/v1`.
  The bot builds paths as `${STT_API_URL}${path}`.
- Every route except `GET /health` requires `Authorization: Bearer <STT_API_KEY>`.
- Missing or wrong key: `401` with `{"detail": "invalid or missing API key"}`.
- Server without a configured key: `500`. The bot treats it as `http` failure.

## Routes

### `GET /v1/models` (status)

Response `200`:

```json
{
  "object": "list",
  "data": [
    { "id": "small", "installed": false, "downloading": false, "download_error": null },
    { "id": "medium", "installed": true, "downloading": false, "download_error": null },
    { "id": "large-v3-turbo", "installed": false, "downloading": true, "download_error": null }
  ],
  "capabilities": { "download": true, "prewarm": true }
}
```

- `data[].id` is one of `small`, `medium`, `large-v3-turbo`.
- `data[].installed` is a boolean. It is `true` only when the model is in the local cache.
  If the service omits it, the bot treats install state as unknown and never offers a download.
- `data[].downloading` is a boolean and defaults to `false` when omitted.
- `data[].download_error` is a string or `null`. A non-null value means the last download failed
  and the menu shows the message with a retry button.
- `capabilities.download` is `true` only when `POST /v1/models/{id}/download` is implemented.
  If absent or `false`, the download offer is never shown and the menu explains why.
- `capabilities.prewarm` is `true` when the service honours `WHISPER_STT_PREWARM`. Only when it is
  not `true` does the menu add the "(not active yet)" note to the prewarm and idle settings.

### `POST /v1/models/{id}/download` (download)

- Requires the same bearer auth.
- `202`: download started or already in progress for `{id}`. The response body is empty.
  Repeating the call while the download runs is idempotent and returns `202` again.
- `404`: unknown model id.
- `401`: auth failure, see above.
- Downloads are never started by the service on its own. Each one is triggered by a call.
- Progress is read from `GET /v1/models` (`installed`, `downloading`, `download_error`).
  The bot polls every 3 s for at most 30 min, and stops early once the model is installed, a
  `download_error` appears, or the model is no longer listed.

### Apply (not an HTTP route)

There is no apply endpoint. Applying settings means writing `stt.env` and restarting
`whisper-stt.service`. That is a production action outside this contract and needs its own
explicit approval. The bot adapter returns `apply_unavailable` and never calls the service.

### Transcription on a model that is not installed

`POST /v1/audio/transcriptions` returns `409` with `{"detail": "model_not_installed: <id>"}` when
the requested model is not in the local cache. The bot logs the requested model and then:

1. Reads `GET /v1/models`. If a model is installed, it retries the transcription exactly once with
   the first installed model in the response order and logs a `WARN`. The configured setting is not
   changed.
2. Otherwise, or if the status request fails, it throws `SttModelNotInstalledError` with the
   requested model and the installed models (`null` when unknown). The user sees the requested
   model, the installed models, and a hint to run `/whisper_model`.

Any other `409` stays a plain HTTP error.

### `GET /health`

Returns `{"status": "ok", "model": <configured model>, "loaded": <loaded model or null>}`.
It is unauthenticated.

## Bot-side error reasons

The typed client in `src/stt/service-client.ts` maps failures to these reasons:

| Reason | Meaning |
| --- | --- |
| `not_configured` | `STT_API_URL` or `STT_API_KEY` is missing. No request is sent. |
| `unauthorized` | `401` from the service. |
| `network` | Timeout (10 s) or connection failure. |
| `http` | Any other non-success status. The status code is kept on the result. |
| `invalid_response` | Body does not match the status or the download contract. |
| `download_unavailable` | `capabilities.download` is not `true`. No POST is sent. |
| `apply_unavailable` | Apply is not part of the service contract yet. |

## Known blocks

1. **Per-request model vs one resident model.** `src/stt/client.ts` sends the applied `model`
   on every transcription. The service keeps one resident model and reloads on a different
   id, so requests with a different model evict the resident one. Settings written only to
   `stt.env` do not change the service's default until it is restarted.
2. **Idle TTL `0`.** The reaper runs every 60 s and unloads when idle time exceeds the TTL.
   With `0`, the model is unloaded at the next tick (up to 60 s after the last request),
   not immediately. Documented as the open point in the design spec.
3. **Prewarm** depends on the service reading `WHISPER_STT_PREWARM`. Until
   `capabilities.prewarm` is `true`, the bot marks prewarm and idle settings "(not active yet)".

## Per-request model vs resident model

The bot sends the applied model id in every transcription request. The service keeps a single
resident model, so a request with a different model id unloads the resident model and loads the
requested one. Apply must therefore keep `stt.env` `WHISPER_STT_MODEL` and the model the bot sends
consistent. Mixing clients that use different models causes reload thrash: each request evicts the
model the other client just loaded.

## Apply ordering and compensation

The service is changed before the bot persists `settings.json`. If persisting fails after a
successful service change, the bot must compensate by re-applying the previous settings to the
service, or report the divergence explicitly. This is a requirement for the future real Apply
adapter. The adapter is not enabled yet (`STT_APPLY_AVAILABLE=false`), and until it is, the bot
never calls the service for apply.
