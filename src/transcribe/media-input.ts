import type { Context } from "grammy";
import type { Message } from "grammy/types";
import { basename } from "node:path";

export interface TranscribeMediaInput {
  readonly fileId: string;
  readonly fileSizeBytes?: number;
  readonly durationSeconds?: number;
  readonly filename: string;
}

const AUDIO_VIDEO_EXTENSIONS = new Set([
  "mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus", "webm", "wma", "amr",
  "mp4", "mov", "mkv", "avi", "m4v", "3gp", "mpeg", "mpg",
]);

function sourceFilename(filename: string): string {
  return basename(filename.replaceAll("\\", "/")).replace(/[\r\n\u0000-\u001f\u007f]/g, "_").slice(0, 120) || "media";
}

/** Maps Telegram audio/video messages to STT input metadata. */
export function getTranscribeMediaInput(ctx: Context): TranscribeMediaInput | null {
  return getMessageMediaInput(ctx.message);
}

/** Same mapping for an arbitrary message, for example the one a command replies to. */
export function getMessageMediaInput(message: Message | undefined): TranscribeMediaInput | null {
  if (!message) return null;
  const voice = message.voice;
  if (voice) return { fileId: voice.file_id, fileSizeBytes: voice.file_size, durationSeconds: voice.duration, filename: "voice.ogg" };
  const audio = message.audio;
  if (audio) return { fileId: audio.file_id, fileSizeBytes: audio.file_size, durationSeconds: audio.duration, filename: sourceFilename(audio.file_name || "audio.mp3") };
  const video = message.video ?? message.video_note;
  if (video) return {
    fileId: video.file_id,
    fileSizeBytes: video.file_size,
    durationSeconds: video.duration,
    filename: sourceFilename("file_name" in video && video.file_name ? video.file_name : "video.mp4"),
  };
  const document = message.document;
  if (document && isTranscribableDocument(document.mime_type, document.file_name)) {
    return { fileId: document.file_id, fileSizeBytes: document.file_size, filename: sourceFilename(document.file_name || "document") };
  }
  return null;
}

/** Audio/video documents are detected by MIME type first, then by file extension. */
export function isTranscribableDocument(mimeType: string | undefined, fileName: string | undefined): boolean {
  if (mimeType && (mimeType.startsWith("audio/") || mimeType.startsWith("video/"))) return true;
  const extension = fileName?.split(".").pop()?.toLowerCase();
  return extension !== undefined && AUDIO_VIDEO_EXTENSIONS.has(extension);
}
