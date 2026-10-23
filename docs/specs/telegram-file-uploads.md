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

## Out of scope

- Uploads to remote (non-local) OpenCode servers.
- Cleanup of old uploads.
