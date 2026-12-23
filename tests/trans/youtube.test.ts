import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { config } from "../../src/config.js";
import { downloadYoutubeAudio, findYoutubeUrl, YoutubeRejectedError } from "../../src/trans/youtube.js";

describe("findYoutubeUrl", () => {
  it.each([
    ["https://www.youtube.com/watch?v=jNQXAC9IVRw", "jNQXAC9IVRw"],
    ["look https://youtu.be/jNQXAC9IVRw?t=5 ok", "jNQXAC9IVRw"],
    ["https://m.youtube.com/watch?feature=share&v=jNQXAC9IVRw&list=PL1", "jNQXAC9IVRw"],
    ["https://www.youtube.com/shorts/jNQXAC9IVRw", "jNQXAC9IVRw"],
    ["https://music.youtube.com/watch?v=jNQXAC9IVRw", "jNQXAC9IVRw"],
  ])("extracts %s", (text, id) => {
    expect(findYoutubeUrl(text)).toBe(`https://www.youtube.com/watch?v=${id}`);
  });

  it("returns undefined for other links and empty text", () => {
    expect(findYoutubeUrl("https://example.com/watch?v=jNQXAC9IVRw")).toBeUndefined();
    expect(findYoutubeUrl("https://www.youtube.com/@channel")).toBeUndefined();
    expect(findYoutubeUrl(undefined)).toBeUndefined();
  });
});

describe("downloadYoutubeAudio", () => {
  it("passes safe yt-dlp arguments, uses a cookie copy and cleans up", async () => {
    const cookies = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ytc-")), "cookies.txt");
    fs.writeFileSync(cookies, "# Netscape HTTP Cookie File\n");
    const saved = { ...config.trans.youtube };
    config.trans.youtube.cookiesPath = cookies;
    let seen: string[] = [];
    try {
      const audio = await downloadYoutubeAudio("https://www.youtube.com/watch?v=jNQXAC9IVRw", {
        run: async (_binary, args) => {
          seen = args;
          const out = args[args.indexOf("-o") + 1]!.replace("%(ext)s", "webm");
          fs.writeFileSync(out, "audio");
          return `{"title":"Me at the zoo","duration":19}\n`;
        },
      });
      expect(audio.title).toBe("Me at the zoo");
      expect(audio.durationSeconds).toBe(19);
      expect(seen).toContain("--no-playlist");
      expect(seen).toContain("--max-filesize");
      expect(seen.at(-2)).toBe("--");
      expect(seen[seen.indexOf("--cookies") + 1]).not.toBe(cookies);
      expect(fs.existsSync(audio.path)).toBe(true);
      await audio.cleanup();
      expect(fs.existsSync(audio.path)).toBe(false);
    } finally {
      Object.assign(config.trans.youtube, saved);
      fs.rmSync(path.dirname(cookies), { recursive: true, force: true });
    }
  });

  it("rejects when yt-dlp produced no file (filtered out) and removes the temp dir", async () => {
    let dir = "";
    await expect(
      downloadYoutubeAudio("https://www.youtube.com/watch?v=jNQXAC9IVRw", {
        run: async (_binary, args) => {
          dir = path.dirname(args[args.indexOf("-o") + 1]!);
          return "";
        },
      }),
    ).rejects.toBeInstanceOf(YoutubeRejectedError);
    expect(fs.existsSync(dir)).toBe(false);
  });
});
