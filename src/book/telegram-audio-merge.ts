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

export async function mergeDeliveredBookAudio(api: Context["api"], book: StoredBookState): Promise<void> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) {
    await api.sendMessage(book.chatId, t("book.merge.failed"), { message_thread_id: book.threadId });
    return;
  }

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "book-merge-"));
  try {
    const inputs: string[] = [];
    for (const record of records) {
      const file = await api.getFile(record.fileId);
      if (!file.file_path) throw new Error("Telegram file path unavailable");
      const url = `${TELEGRAM_FILE_URL_BASE}${config.telegram.token}/${file.file_path}`;
      const { request } = await import("undici");
      const response = await request(url, { headersTimeout: 60_000, bodyTimeout: 60_000 });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`Telegram file download failed: ${response.statusCode}`);
      }
      const audio = Buffer.from(await response.body.arrayBuffer());
      if (audio.length === 0 || audio.length > MAX_TELEGRAM_AUDIO_BYTES || !(await isValidOggAudio(audio))) {
        throw new Error("Telegram chapter audio is corrupt or unsupported");
      }
      const input = path.join(directory, `chapter-${record.chapterIndex}.ogg`);
      await fs.writeFile(input, audio, { flag: "wx" });
      inputs.push(input);
    }

    const output = path.join(directory, "book.ogg");
    await decodeAndEncode(inputs, output);
    const outputStat = await fs.stat(output);
    if (outputStat.size === 0 || outputStat.size > MAX_TELEGRAM_AUDIO_BYTES) {
      await api.sendMessage(book.chatId, t("book.merge.too_large"), { message_thread_id: book.threadId });
      return;
    }
    if (!(await isValidOggAudio(await fs.readFile(output)))) throw new Error("Merged audiobook failed audio validation");
    await api.sendAudio(book.chatId, new InputFile(output, `${normalizeTitle(book.title) || "Audiobook"}.ogg`), {
      message_thread_id: book.threadId,
      title: book.title,
      performer: book.chapters.length > 0 ? "Audiobook" : book.title,
      caption: t("book.merge.caption", { title: book.title }),
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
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
      else reject(new Error(timedOut ? "Audio merge timed out" : `Audio merge failed: ${stderr.trim()}`));
    });
  });
}
