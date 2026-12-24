import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../config.js";
import { classifyYoutubeStderr, YoutubeDownloadError } from "./youtube-error.js";

const YOUTUBE_ID = "[\\w-]{11}";
const YOUTUBE_URL = new RegExp(
  `https?://(?:(?:www|m|music)\\.)?youtube\\.com/(?:watch\\?(?:[^\\s#]*&)?v=|shorts/|live/|embed/)(${YOUTUBE_ID})|https?://youtu\\.be/(${YOUTUBE_ID})`,
  "i",
);

/** Returns the canonical watch URL of the first YouTube video link in the text, or undefined. */
export function findYoutubeUrl(text: string | undefined): string | undefined {
  const match = text ? YOUTUBE_URL.exec(text) : null;
  const id = match?.[1] ?? match?.[2];
  return id ? `https://www.youtube.com/watch?v=${id}` : undefined;
}

export class YoutubeRejectedError extends Error {}

export interface YoutubeAudio {
  readonly path: string;
  readonly title: string;
  readonly durationSeconds?: number;
  readonly cleanup: () => Promise<void>;
}

export interface YoutubeDeps {
  readonly run?: (binary: string, args: string[], timeoutMs: number) => Promise<string>;
}

function runProcess(binary: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: String(stderr) }));
      else resolve(stdout);
    });
  });
}

async function runYtDlp(run: NonNullable<YoutubeDeps["run"]>, binary: string, args: string[], timeoutMs: number): Promise<string> {
  try {
    return await run(binary, args, timeoutMs);
  } catch (error) {
    const stderr = typeof (error as { stderr?: unknown }).stderr === "string" ? (error as { stderr: string }).stderr : "";
    const kind = classifyYoutubeStderr(stderr);
    throw new YoutubeDownloadError(kind, `yt-dlp failed: ${kind}`, stderr);
  }
}

export function isYoutubeConfigured(): boolean {
  return config.trans.youtube.enabled;
}

/** Downloads only the audio track of one video (never a playlist) into a private temp dir. */
export async function downloadYoutubeAudio(url: string, deps: YoutubeDeps = {}): Promise<YoutubeAudio> {
  const { path: binary, jsRuntime, cookiesPath, maxDurationSeconds, maxBytes, timeoutMs } = config.trans.youtube;
  const dir = await mkdtemp(join(tmpdir(), "trans-yt-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const args = [
      "--no-playlist",
      "--no-warnings",
      "--no-simulate",
      "--js-runtimes",
      jsRuntime,
      "--match-filter",
      `duration<=${maxDurationSeconds} & !is_live`,
      "--max-filesize",
      String(maxBytes),
      "-f",
      "bestaudio",
      "--print",
      "before_dl:%(.{title,duration})j",
      "-o",
      join(dir, "audio.%(ext)s"),
    ];
    if (cookiesPath) {
      // yt-dlp rewrites the cookie jar on exit, so each run works on its own copy.
      const copy = join(dir, "cookies.txt");
      await copyFile(cookiesPath, copy);
      args.push("--cookies", copy);
    }
    args.push("--", url);
    const stdout = await runYtDlp(deps.run ?? runProcess, binary, args, timeoutMs);
    const files = (await readdir(dir)).filter((name) => name.startsWith("audio.") && !name.endsWith(".part"));
    if (files.length === 0) throw new YoutubeRejectedError("Video is too long, too large or live");
    let title = "YouTube";
    let durationSeconds: number | undefined;
    const infoLine = stdout.split("\n").find((line) => line.startsWith("{"));
    if (infoLine) {
      try {
        const info = JSON.parse(infoLine) as { title?: unknown; duration?: unknown };
        if (typeof info.title === "string" && info.title.trim()) title = info.title.trim().slice(0, 100);
        if (typeof info.duration === "number" && info.duration > 0) durationSeconds = info.duration;
      } catch {
        // title stays generic
      }
    }
    return { path: join(dir, files[0]), title, durationSeconds, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
