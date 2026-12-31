import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config } from "../../src/config.js";
import { downloadYoutubeAudio } from "../../src/trans/youtube.js";

const URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
const PROXY_LINES = ["192.0.2.1:3128:tuser:tpass", "192.0.2.2:3128:tuser:tpass"];
const PROXY_URLS = ["http://tuser:tpass@192.0.2.1:3128", "http://tuser:tpass@192.0.2.2:3128"];
const BOT_CHECK = "ERROR: [youtube] x: Sign in to confirm you're not a bot.\n";
const PRIVATE = "ERROR: [youtube] x: Private video. Sign in if you've been granted access\n";
const RATE_LIMIT = "ERROR: unable to download video data: HTTP Error 429: Too Many Requests\n";

let dir: string;
let saved: typeof config.trans.youtube;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytp-"));
  saved = { ...config.trans.youtube };
  config.trans.youtube.proxiesFile = path.join(dir, "proxies.txt");
  fs.writeFileSync(config.trans.youtube.proxiesFile, `${PROXY_LINES.join("\n")}\n`);
  // Never fall back to the host-only cookie file from config defaults.
  config.trans.youtube.cookiesPath = path.join(dir, "cookies.txt");
  fs.writeFileSync(config.trans.youtube.cookiesPath, "# Netscape HTTP Cookie File\n");
});

afterEach(() => {
  Object.assign(config.trans.youtube, saved);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Fake yt-dlp: each outcome is "ok" or the stderr of a failure. The proxy is read from the config file, never from argv. */
function fakeRun(outcomes: string[]) {
  const attempts: Array<string | undefined> = [];
  const argvs: string[][] = [];
  const run = async (_binary: string, args: string[]) => {
    argvs.push(args);
    const configIndex = args.indexOf("--config-locations");
    const configText = configIndex >= 0 ? fs.readFileSync(args[configIndex + 1]!, "utf8") : "";
    attempts.push(configText.trim().replace(/^--proxy /, "") || undefined);
    const outcome = outcomes[attempts.length - 1] ?? "ok";
    if (outcome === "ok") {
      fs.writeFileSync(args[args.indexOf("-o") + 1]!.replace("%(ext)s", "webm"), "audio");
      return `{"title":"x","duration":19}\n`;
    }
    throw Object.assign(new Error("Command failed"), { stderr: outcome });
  };
  return { attempts, argvs, run };
}

describe("downloadYoutubeAudio with YTDLP_PROXIES_FILE", () => {
  it("rotates to another proxy after a bot check and succeeds", async () => {
    const { attempts, run } = fakeRun([BOT_CHECK, "ok"]);
    const audio = await downloadYoutubeAudio(URL, { run });
    await audio.cleanup();
    expect(attempts).toHaveLength(2);
    expect(new Set(attempts).size).toBe(2);
    expect(PROXY_URLS).toContain(attempts[1]);
  });

  it("does not rotate on a video-level failure", async () => {
    const { attempts, run } = fakeRun([PRIVATE]);
    await expect(downloadYoutubeAudio(URL, { run })).rejects.toMatchObject({ kind: "privateOrUnavailable" });
    expect(attempts).toHaveLength(1);
  });

  it("tries each proxy once, then throws proxiesExhausted with the last kind", async () => {
    const { attempts, run } = fakeRun([BOT_CHECK, RATE_LIMIT]);
    await expect(downloadYoutubeAudio(URL, { run })).rejects.toMatchObject({
      kind: "proxiesExhausted",
      lastKind: "rateLimited",
    });
    expect(attempts).toHaveLength(2);
    expect(new Set(attempts).size).toBe(2);
  });

  it("fails closed without any download when the proxy file is missing", async () => {
    fs.rmSync(config.trans.youtube.proxiesFile);
    const { attempts, run } = fakeRun(["ok"]);
    await expect(downloadYoutubeAudio(URL, { run })).rejects.toMatchObject({ kind: "proxyConfig" });
    expect(attempts).toHaveLength(0);
  });

  it("keeps the direct download when the proxy file setting is empty", async () => {
    config.trans.youtube.proxiesFile = "";
    const { attempts, run } = fakeRun(["ok"]);
    const audio = await downloadYoutubeAudio(URL, { run });
    await audio.cleanup();
    expect(attempts).toEqual([undefined]);
  });

  it("keeps proxy credentials out of argv and out of the stored stderr", async () => {
    const { argvs, run } = fakeRun([`ERROR: Private video via ${PROXY_URLS[0]}\n`]);
    const error = await downloadYoutubeAudio(URL, { run }).catch((caught: unknown) => caught);
    expect(JSON.stringify(argvs)).not.toContain("tpass");
    expect(error).toMatchObject({ kind: "privateOrUnavailable" });
    expect((error as { stderr: string }).stderr).not.toContain("tpass");
    expect((error as { stderr: string }).stderr).not.toContain("192.0.2.1");
  });
});
