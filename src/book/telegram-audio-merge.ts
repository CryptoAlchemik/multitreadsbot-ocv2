import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { InputFile, type Context } from "grammy";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { MAX_TELEGRAM_AUDIO_BYTES } from "./audio-join.js";
import { validateTelegramAudioRecords } from "./telegram-audio-records.js";
import { type StoredBookState } from "./progress.js";
import { normalizeTitle } from "./text-utils.js";
import { isValidOggAudio } from "./chapter-audio.js";

const TELEGRAM_FILE_URL_BASE = "https://api.telegram.org/file/bot";
const FFMPEG_TIMEOUT_MS = 120_000;
const MAX_MERGE_CHAPTERS = 80;
const MAX_MERGE_INPUT_BYTES = 200 * 1024 * 1024;
const MAX_MERGE_AUDIO_SECONDS = 8 * 60 * 60;

export class BookMergeError extends Error {
  constructor(readonly kind: "invalid" | "too_large" | "ambiguous", message: string) {
    super(message);
    this.name = "BookMergeError";
  }
}

interface FileResponse {
  readonly statusCode: number;
  readonly headers: { readonly [key: string]: string | string[] | undefined };
  readonly body: AsyncIterable<Uint8Array> & { destroy: (error?: Error) => unknown };
}

export const BOOK_MERGE_LIMITS = {
  maxChapterBytes: MAX_TELEGRAM_AUDIO_BYTES,
  maxInputBytes: MAX_MERGE_INPUT_BYTES,
  maxChapters: MAX_MERGE_CHAPTERS,
  maxDurationSec: MAX_MERGE_AUDIO_SECONDS,
  maxOutputBytes: MAX_TELEGRAM_AUDIO_BYTES,
} as const;

export function defaultMergeDependencies(): BookMergeDependencies {
  const dependencies: BookMergeDependencies = {
    ...BOOK_MERGE_LIMITS,
    requestFile: async (url) => {
      const { request } = await import("undici");
      return request(url, { headersTimeout: 60_000, bodyTimeout: 60_000 });
    },
    validateAudio: isValidOggAudio,
    validateAudioFile: (filePath) => validateOggFile(filePath, dependencies),
    probeDuration: async (audio) => probeAudioDuration(audio, dependencies),
    ffmpegTimeoutMs: FFMPEG_TIMEOUT_MS,
    encode: async (inputs, output) => decodeAndEncode(inputs, output, dependencies),
    spawnProcess: (args, input) => {
      const child = spawn(config.tts.ffmpegPath || "ffmpeg", [...args], {
        stdio: ["pipe", "ignore", "pipe"],
      });
      if (input) child.stdin.end(input);
      return child;
    },
  };
  return dependencies;
}

type TelegramFileApi = Pick<Context["api"], "getFile">;

interface FfmpegProcessOptions {
  readonly spawnProcess: (args: readonly string[]) => FfmpegChild;
  readonly timeoutMs: number;
}

interface FfmpegChild extends NodeJS.EventEmitter {
  readonly stdin: NodeJS.EventEmitter & { end: (input?: Buffer) => void };
  readonly stderr: NodeJS.EventEmitter;
  kill: (signal: NodeJS.Signals) => boolean;
}

export function runFfmpegProcess(args: readonly string[], options: FfmpegProcessOptions): Promise<string> {
  let child: FfmpegChild;
  try {
    child = options.spawnProcess(args);
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error("Could not start ffmpeg"));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let stderr = "";
    const settle = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(stderr);
    };
    const timeout = setTimeout(() => {
      const error = new BookMergeError("invalid", "Audio merge timed out");
      try {
        child.kill("SIGKILL");
      } catch {
        // Timeout must reject even if the child cannot be signalled.
      }
      settle(error);
    }, options.timeoutMs);
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
    child.once("error", (error: Error) => settle(error));
    child.once("close", (code: number | null) => {
      if (code === 0) settle();
      else settle(new BookMergeError("invalid", `Audio merge failed: ${stderr.trim()}`));
    });
  });
}

interface BookMergeDependencies {
  readonly requestFile: (url: string) => Promise<FileResponse>;
  readonly maxChapterBytes: number;
  readonly maxInputBytes: number;
  readonly maxChapters: number;
  readonly maxDurationSec: number;
  readonly maxOutputBytes: number;
  readonly validateAudio: (audio: Buffer) => Promise<boolean>;
  readonly validateAudioFile: (filePath: string) => Promise<boolean>;
  readonly probeDuration: (audio: Buffer) => Promise<number>;
  readonly ffmpegTimeoutMs: number;
  readonly encode: (inputs: readonly string[], output: string) => Promise<void>;
  readonly spawnProcess: (args: readonly string[], input?: Buffer) => FfmpegChild;
}

export async function downloadTelegramAudio(
  api: TelegramFileApi,
  fileId: string,
  requestFile: (url: string) => Promise<FileResponse>,
  maxBytes = MAX_TELEGRAM_AUDIO_BYTES,
  maxTotalBytes = maxBytes,
): Promise<Buffer> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new BookMergeError("invalid", "Telegram file path unavailable");
  const response = await requestFile(`${TELEGRAM_FILE_URL_BASE}${config.telegram.token}/${file.file_path}`);
  try {
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new BookMergeError("invalid", `Telegram file download failed: ${response.statusCode}`);
    }
    const contentLength = Number(response.headers["content-length"]);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new BookMergeError("too_large", "Telegram audio exceeds the merge input limit");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes || size > maxTotalBytes) throw new BookMergeError("too_large", "Telegram audio exceeds the merge input limit");
      chunks.push(Buffer.from(chunk));
    }
    if (size === 0) throw new BookMergeError("invalid", "Telegram audio is empty");
    return Buffer.concat(chunks, size);
  } catch (error) {
    try {
      response.body.destroy(error instanceof Error ? error : undefined);
    } catch {
      // Preserve the request/size error rather than masking it with cleanup failure.
    }
    throw error;
  }
}

export async function mergeDeliveredBookAudio(
  api: Context["api"],
  book: StoredBookState,
  dependencies: BookMergeDependencies = defaultMergeDependencies(),
): Promise<void> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) throw new BookMergeError("invalid", "Chapter audio records are incomplete");
  if (records.length > dependencies.maxChapters) throw new BookMergeError("too_large", "The chapter count exceeds the merge safety limit");

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "book-merge-"));
  try {
    const inputs: string[] = [];
    let totalInputBytes = 0;
    let totalDurationSec = 0;
    for (const record of records) {
      const remainingBytes = dependencies.maxInputBytes - totalInputBytes;
      const audio = await downloadTelegramAudio(api, record.fileId, dependencies.requestFile,
        dependencies.maxChapterBytes, remainingBytes);
      totalInputBytes += audio.length;
      const durationSec = await dependencies.probeDuration(audio);
      totalDurationSec += durationSec;
      if (totalDurationSec > dependencies.maxDurationSec) {
        throw new BookMergeError("too_large", "The audiobook duration exceeds the merge safety limit");
      }
      const input = path.join(directory, `chapter-${record.chapterIndex}.ogg`);
      await fs.writeFile(input, audio, { flag: "wx" });
      inputs.push(input);
    }

    const output = path.join(directory, "book.ogg");
    await dependencies.encode(inputs, output);
    const outputStat = await fs.stat(output);
    if (outputStat.size === 0 || outputStat.size > dependencies.maxOutputBytes) {
      throw new BookMergeError("too_large", "Merged audiobook exceeds Telegram upload size limit");
    }
    if (!(await dependencies.validateAudioFile(output))) throw new Error("Merged audiobook failed audio validation");
    try {
      await api.sendAudio(book.chatId, new InputFile(output, `${normalizeTitle(book.title) || "Audiobook"}.ogg`), {
        message_thread_id: book.threadId,
        title: book.title,
        performer: "Audiobook",
        caption: t("book.merge.caption", { title: book.title }),
      });
    } catch (error) {
      throw new BookMergeError("ambiguous", error instanceof Error ? error.name : "Telegram upload outcome is unknown");
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function probeAudioDuration(audio: Buffer, dependencies: BookMergeDependencies): Promise<number> {
  if (!(await dependencies.validateAudio(audio))) throw new BookMergeError("invalid", "Telegram chapter audio is corrupt");
  const child = dependencies.spawnProcess(["-hide_banner", "-i", "pipe:0", "-f", "null", "-"], audio);
  return probeChildDuration(child, dependencies.ffmpegTimeoutMs);
}

async function probeChildDuration(child: FfmpegChild, timeoutMs: number): Promise<number> {
  const stderr = await runFfmpegProcess([], { spawnProcess: () => child, timeoutMs });
  const duration = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!duration) throw new BookMergeError("invalid", "Audio duration is unavailable");
  const [, hours, minutes, seconds] = duration;
  const result = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  if (!Number.isFinite(result) || result <= 0) throw new BookMergeError("invalid", "Audio duration is invalid");
  return result;
}

async function decodeAndEncode(inputs: readonly string[], output: string, dependencies: BookMergeDependencies): Promise<void> {
  const args = ["-hide_banner", "-loglevel", "error", "-xerror"];
  for (const input of inputs) args.push("-i", input);
  const filters = inputs.map((_, index) => `[${index}:a:0]`).join("") + `concat=n=${inputs.length}:v=0:a=1[out]`;
  args.push("-filter_complex", filters, "-map", "[out]", "-c:a", "libopus", "-b:a", "24k", "-application", "voip", "-f", "ogg", output);

  await runFfmpegProcess(args, {
    spawnProcess: (commandArgs) => dependencies.spawnProcess(commandArgs),
    timeoutMs: dependencies.ffmpegTimeoutMs,
  });
}

export async function validateOggFile(filePath: string, dependencies: BookMergeDependencies): Promise<boolean> {
  try {
    await runFfmpegProcess(["-hide_banner", "-loglevel", "error", "-xerror", "-threads", "1", "-i", filePath, "-f", "null", "-"], {
      spawnProcess: (args) => dependencies.spawnProcess(args),
      timeoutMs: dependencies.ffmpegTimeoutMs,
    });
    return true;
  } catch (error) {
    if (error instanceof BookMergeError && error.kind === "invalid") return false;
    throw error;
  }
}
