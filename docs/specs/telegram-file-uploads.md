# Telegram file uploads

## Goal

A user can send any file to a bound topic and the agent receives it. Files are saved into the
project directory and the agent gets the absolute path in the prompt.

## Behavior

| Telegram message                                             | Result                                            |
| ------------------------------------------------------------ | ------------------------------------------------- |
| Document, non-text and non-PDF MIME (zip, docx, xlsx, ...)   | Saved to disk, path passed to the agent           |
| Document, text MIME larger than `CODE_FILE_MAX_SIZE_KB`      | Saved to disk, path passed (was rejected)         |
| Video, animation, video note                                 | Saved to disk, path passed                        |
| Audio, only when STT is not configured                       | Saved to disk, path passed (STT keeps transcribing when configured) |
| Document with image MIME                                     | Saved to disk, path passed                        |
| Photo, PDF, small text document, voice (STT configured)      | Unchanged                                         |

## Storage

Storage location is set by `TELEGRAM_UPLOAD_STORAGE` (`config.files.uploadStorage`):

- `bot` (default): `<bot root>/<TELEGRAM_UPLOAD_DIR>/<project segment>/<file>`.
  - Bot root is the bot's package root, resolved from the module location (`import.meta.url`),
    not from `process.cwd()`. The same depth-based resolution as `src/utils/bot-version.ts`.
    In a source checkout or a `dist/` build this is the repo root. For a global npm install it is
    inside `node_modules` (see Installed package below).
  - Project segment is `<readable name>-<8 hex>`: the basename of the project worktree, sanitized
    like file names and capped at 180 bytes, plus the first 8 hex digits of the SHA-256 of the
    resolved project path. The hash keeps `/a/app` and `/b/app` apart. It never yields `.`, `..`,
    a hidden name, or a path separator, so traversal is impossible.
  - An empty project directory is rejected with an error, which the handler answers with
    `bot.upload_error`. Nothing is written.
  - `TELEGRAM_UPLOAD_DIR` is relative to the bot root. Values that resolve outside the bot root,
    or equal the bot root (`.`), log an error and fall back to `.telegram-uploads`.
  - The file is outside the project. The OpenCode agent may need external-directory read
    permission to open it.
- Installed package: a global `npm install` puts the bot root inside `node_modules`. Uploads there
  are lost on upgrade and the folder may be read-only. Installed users should set
  `TELEGRAM_UPLOAD_STORAGE=project`.
- `project`: `<project directory>/<TELEGRAM_UPLOAD_DIR>/<file>`, the original behavior.
  `TELEGRAM_UPLOAD_DIR` must resolve inside the project, otherwise it falls back to `.telegram-uploads`.
- `TELEGRAM_UPLOAD_DIR` defaults to `.telegram-uploads`.
- Unknown `TELEGRAM_UPLOAD_STORAGE` values log a warning once per process and use `bot`.
- The storage root (`<bot root>/<TELEGRAM_UPLOAD_DIR>` in bot mode, the upload folder in project
  mode) gets a `.gitignore` containing `*`, so uploads never reach git. The bot repo `.gitignore`
  also ignores `.telegram-uploads/`.
- File name: `YYYYMMDD-HHMMSS-<sanitized name>` (UTC).
- Sanitization: basename only (`/` and `\` split, so traversal is removed), control characters
  removed, `..` runs replaced with `_`, leading dots removed, characters outside Unicode letters,
  digits, `.`, `_`, `-` replaced with `_`, at most 120 characters, fallback `file`.
- Collisions: `-1`, `-2`, ... inserted before the extension.
- Project directory: resolved the same way as prompt processing (`getCurrentProject(scopeKey)`).
  It must exist locally, since the bot and the OpenCode server share the host.

## Agent prompt

```text
[Telegram upload] The user sent a file: <name> (<mime>, <size>). Saved at: <absolute path>
<caption, or "No message was attached; ask the user what to do with the file if unclear.">
```

## User feedback (i18n keys in all locales)

- `bot.upload_saving`: sent before download.
- `bot.upload_saved`: sent after the file is saved; shows the project-relative path.
- `bot.upload_too_large`: file larger than 20 MB (Telegram Bot API `getFile` limit).
- `bot.upload_no_project`: no project directory or it does not exist locally.
- `bot.upload_error`: any other failure. No stack traces reach the user.

## Scope guards

New media handlers reuse the photo/document guards: unconfigured group, unbound group topic,
and silently ignored group general prompts.

## Configuration

- `TELEGRAM_UPLOAD_STORAGE` (optional, `bot` or `project`, default `bot`). See Storage.
- `TELEGRAM_UPLOAD_DIR` (optional, default `.telegram-uploads`). Relative to the bot root in `bot`
  mode and to the project in `project` mode.
- `CODE_FILE_MAX_SIZE_KB` now only controls whether a text file is inlined into the prompt.
  Larger text files are uploaded by path.

## Hardening (review fixes)

- File name limits are counted in UTF-8 bytes. The stem is capped at 180 bytes and the extension
  at 32 bytes, cut on code point boundaries, so the stored name stays within 255 bytes.
- Every save runs `mkdir -p` and writes `.gitignore` with flag `wx`, ignoring `EEXIST`, so a
  directory that lost its `.gitignore` gets it back.
- Control characters (including newlines) are stripped from the file name and MIME type before
  they go into the prompt.
- Save failures reply `bot.upload_error`. Prompt failures reply `bot.upload_prompt_error` with the
  saved path. A prompt that is not submitted (returns false) is only logged.
- A download that fails with Telegram's "file is too big" error replies `bot.upload_too_large`.
- Remote servers: the project's server is checked with `isRemoteServer` (the helper used by the
  server monitor). Uploads to a remote server reply `bot.upload_remote_unsupported` and save nothing.
- Worktree topics whose worktree is missing reply `topic.worktree_missing` (the same as prompt.ts).
- Audio without STT goes to the upload flow in both the normal and question-active branches. With
  STT configured, audio stays on transcription.
- Animations are also Telegram documents. The document handler skips messages that carry
  `animation`, so each one is handled only by the animation handler.
- `handleFileUpload` never throws. Its body, including the first reply, runs inside try/catch.

## Out of scope

- Cleanup of old uploads.
