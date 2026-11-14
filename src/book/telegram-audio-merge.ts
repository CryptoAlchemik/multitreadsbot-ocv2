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
  readonly body: AsyncIterable<Uint8Array>;
}

type TelegramFileApi = Pick<Context["api"], "getFile">;

export async function downloadTelegramAudio(
  api: TelegramFileApi,
  fileId: string,
  requestFile: (url: string) => Promise<FileResponse>,
  maxBytes = MAX_TELEGRAM_AUDIO_BYTES,
): Promise<Buffer> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new BookMergeError("invalid", "Telegram file path unavailable");
  const response = await requestFile(`${TELEGRAM_FILE_URL_BASE}${config.telegram.token}/${file.file_path}`);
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
    if (size > maxBytes) throw new BookMergeError("too_large", "Telegram audio exceeds the merge input limit");
    chunks.push(Buffer.from(chunk));
  }
  if (size === 0) throw new BookMergeError("invalid", "Telegram audio is empty");
  return Buffer.concat(chunks, size);
}

export async function mergeDeliveredBookAudio(api: Context["api"], book: StoredBookState): Promise<void> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) throw new BookMergeError("invalid", "Chapter audio records are incomplete");
  if (records.length > MAX_MERGE_CHAPTERS) throw new BookMergeError("too_large", "The chapter count exceeds the merge safety limit");

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "book-merge-"));
  try {
    const inputs: string[] = [];
    let totalInputBytes = 0;
    let totalDurationSec = 0;
    for (const record of records) {
      const remainingBytes = MAX_MERGE_INPUT_BYTES - totalInputBytes;
      const audio = await downloadTelegramAudio(api, record.fileId, async (url) => {
        const { request } = await import("undici");
        return request(url, { headersTimeout: 60_000, bodyTimeout: 60_000 });
      }, Math.min(MAX_TELEGRAM_AUDIO_BYTES, remainingBytes));
      totalInputBytes += audio.length;
      const durationSec = await probeAudioDuration(audio);
      totalDurationSec += durationSec;
      if (totalDurationSec > MAX_MERGE_AUDIO_SECONDS) {
        throw new BookMergeError("too_large", "The audiobook duration exceeds the merge safety limit");
      }
      const input = path.join(directory, `chapter-${record.chapterIndex}.ogg`);
      await fs.writeFile(input, audio, { flag: "wx" });
      inputs.push(input);
    }

    const output = path.join(directory, "book.ogg");
    await decodeAndEncode(inputs, output);
    const outputStat = await fs.stat(output);
    if (outputStat.size === 0 || outputStat.size > MAX_TELEGRAM_AUDIO_BYTES) {
      throw new BookMergeError("too_large", "Merged audiobook exceeds Telegram upload size limit");
    }
    if (!(await isValidOggAudio(await fs.readFile(output)))) throw new Error("Merged audiobook failed audio validation");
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

async function probeAudioDuration(audio: Buffer): Promise<number> {
  if (!(await isValidOggAudio(audio))) throw new BookMergeError("invalid", "Telegram chapter audio is corrupt");
  const child = spawn(config.tts.ffmpegPath || "ffmpeg", ["-hide_banner", "-i", "pipe:0", "-f", "null", "-"], { stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), FFMPEG_TIMEOUT_MS);
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new BookMergeError("invalid", "Could not decode chapter audio"));
    });
    child.stdin.end(audio);
  });
  const duration = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!duration) throw new BookMergeError("invalid", "Audio duration is unavailable");
  const [, hours, minutes, seconds] = duration;
  const result = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  if (!Number.isFinite(result) || result <= 0) throw new BookMergeError("invalid", "Audio duration is invalid");
  return result;
}

async function decodeAndEncode(inputs: readonly string[], output: string): Promise<void> {
  const args = ["-hide_banner", "-loglevel", "error", "-xerror"];
  for (const input of inputs) args.push("-i", input);
  const filters = inputs.map((_, index) => `[${index}:a:0]`).join("") + `concat=n=${inputs.length}:v=0:a=1[out]`;
  args.push("-filter_complex", filters, "-map", "[out]", "-c:a", "libopus", "-b:a", "24k", "-application", "voip", "-f", "ogg", output);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(config.tts.ffmpegPath || "ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, FFMPEG_TIMEOUT_MS);
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-500); });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new BookMergeError("invalid", timedOut ? "Audio merge timed out" : `Audio merge failed: ${stderr.trim()}`));
    });
  });
}
