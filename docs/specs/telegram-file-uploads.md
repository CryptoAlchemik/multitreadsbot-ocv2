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

- Directory: `<project directory>/<TELEGRAM_UPLOAD_DIR>`, default `.telegram-uploads`.
- On first creation the directory gets a `.gitignore` containing `*`, so uploads never reach git.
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

- `TELEGRAM_UPLOAD_DIR` (optional, default `.telegram-uploads`).
- `CODE_FILE_MAX_SIZE_KB` now only controls whether a text file is inlined into the prompt.
  Larger text files are uploaded by path.

## Hardening (review fixes)

- File name limits are counted in UTF-8 bytes. The stem is capped at 180 bytes and the extension
  at 32 bytes, cut on code point boundaries, so the stored name stays within 255 bytes.
- Every save runs `mkdir -p` and writes `.gitignore` with flag `wx`, ignoring `EEXIST`, so a
  directory that lost its `.gitignore` gets it back.
- `TELEGRAM_UPLOAD_DIR` must resolve inside the project. Otherwise the bot logs an error and falls
  back to `.telegram-uploads`.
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
