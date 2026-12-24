import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { classifyYoutubeStderr, YoutubeDownloadError, type YoutubeErrorKind } from "./youtube-error.js";
import { loadYoutubeProxies, ProxyRotation, scrubProxySecrets } from "./youtube-proxy.js";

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

/** Failures another proxy may fix; video-level failures (private, age, too long) stop at once. */
const ROTATING_KINDS: ReadonlySet<YoutubeErrorKind> = new Set(["botCheck", "rateLimited", "network", "geoBlocked"]);
const proxyRotation = new ProxyRotation();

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
    const killed = (error as { killed?: unknown }).killed === true;
    const kind = killed ? "network" : classifyYoutubeStderr(stderr);
    throw new YoutubeDownloadError(kind, `yt-dlp failed: ${kind}`, stderr);
  }
}

export function isYoutubeConfigured(): boolean {
  return config.trans.youtube.enabled;
}

interface YoutubeFile {
  readonly path: string;
  readonly stdout: string;
}

/** One yt-dlp run in its own directory; the directory is removed when the run produces no audio. */
async function attemptDownload(
  url: string,
  dir: string,
  run: NonNullable<YoutubeDeps["run"]>,
  proxy: string | undefined,
): Promise<YoutubeFile> {
  const { path: binary, jsRuntime, cookiesPath, maxDurationSeconds, maxBytes, timeoutMs } = config.trans.youtube;
  const attemptDir = await mkdtemp(join(dir, "attempt-"));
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
      join(attemptDir, "audio.%(ext)s"),
    ];
    if (cookiesPath) {
      // yt-dlp rewrites the cookie jar on exit, so each run works on its own copy.
      const copy = join(attemptDir, "cookies.txt");
      await copyFile(cookiesPath, copy);
      args.push("--cookies", copy);
    }
    const stdout = await withProxyConfig(attemptDir, proxy, (extraArgs) => {
      args.push(...extraArgs, "--", url);
      return runYtDlp(run, binary, args, timeoutMs);
    });
    const files = (await readdir(attemptDir)).filter((name) => name.startsWith("audio.") && !name.endsWith(".part"));
    if (files.length === 0) throw new YoutubeRejectedError("Video is too long, too large or live");
    return { path: join(attemptDir, files[0]!), stdout };
  } catch (error) {
    await rm(attemptDir, { recursive: true, force: true });
    throw error;
  }
}

/** Passes the proxy to yt-dlp through a 0600 config file, so its credentials never appear in the process arguments. */
async function withProxyConfig<T>(attemptDir: string, proxy: string | undefined, run: (extraArgs: string[]) => Promise<T>): Promise<T> {
  if (!proxy) return run([]);
  const file = join(attemptDir, "proxy.conf");
  await writeFile(file, `--proxy ${proxy}\n`, { mode: 0o600 });
  try {
    return await run(["--config-locations", file]);
  } finally {
    await rm(file, { force: true });
  }
}

/** Tries each proxy once in round-robin order; stops at the first video-level failure. Proxy secrets never leave this function in stderr. */
async function downloadThroughProxies(proxies: string[], attempt: (proxy: string) => Promise<YoutubeFile>): Promise<YoutubeFile> {
  let lastKind: YoutubeErrorKind = "other";
  let lastStderr = "";
  for (const index of proxyRotation.order(proxies.length)) {
    try {
      return await attempt(proxies[index]!);
    } catch (error) {
      if (!(error instanceof YoutubeDownloadError) || !ROTATING_KINDS.has(error.kind)) {
        throw error instanceof YoutubeDownloadError ? scrubDownloadError(error, proxies) : error;
      }
      logger.warn(`[Trans] YouTube proxy #${index + 1} failed kind=${error.kind}, trying the next proxy`);
      lastKind = error.kind;
      lastStderr = error.stderr;
    }
  }
  throw new YoutubeDownloadError("proxiesExhausted", "All YouTube proxies failed", scrubProxySecrets(lastStderr, proxies), lastKind);
}

function scrubDownloadError(error: YoutubeDownloadError, proxies: string[]): YoutubeDownloadError {
  return new YoutubeDownloadError(error.kind, error.message, scrubProxySecrets(error.stderr, proxies), error.lastKind);
}

/** Downloads only the audio track of one video (never a playlist) into a private temp dir. */
export async function downloadYoutubeAudio(url: string, deps: YoutubeDeps = {}): Promise<YoutubeAudio> {
  const { proxiesFile } = config.trans.youtube;
  const run = deps.run ?? runProcess;
  const dir = await mkdtemp(join(tmpdir(), "trans-yt-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const found = proxiesFile
      ? await downloadThroughProxies(await loadYoutubeProxies(proxiesFile), (proxy) => attemptDownload(url, dir, run, proxy))
      : await attemptDownload(url, dir, run, undefined);
    let title = "YouTube";
    let durationSeconds: number | undefined;
    const infoLine = found.stdout.split("\n").find((line) => line.startsWith("{"));
    if (infoLine) {
      try {
        const info = JSON.parse(infoLine) as { title?: unknown; duration?: unknown };
        if (typeof info.title === "string" && info.title.trim()) title = info.title.trim().slice(0, 100);
        if (typeof info.duration === "number" && info.duration > 0) durationSeconds = info.duration;
      } catch {
        // title stays generic
      }
    }
    return { path: found.path, title, durationSeconds, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
