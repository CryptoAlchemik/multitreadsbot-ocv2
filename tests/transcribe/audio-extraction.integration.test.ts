import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { extractFullAudioTrack } from "../../src/transcribe/audio-extraction.js";

const execFileAsync = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || (ffmpeg.includes("/") ? ffmpeg.replace(/ffmpeg(?=\.exe?$)/, "ffprobe") : "ffprobe");
const directory = await mkdtemp(join(tmpdir(), "transcribe-ffmpeg-integration-"));

function isFfmpegAvailable(): boolean {
  try {
    execFileSync(ffmpeg, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

afterAll(async () => rm(directory, { recursive: true, force: true }));

describe.skipIf(!isFfmpegAvailable())("ffmpeg audio extraction integration (requires ffmpeg binary)", () => {
  it("extracts the full audio track from generated video to bounded Ogg/Opus", async () => {
    const source = join(directory, "source.mp4");
    const destination = join(directory, "audio.ogg");
    await execFileAsync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=1000:duration=3", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=3", "-shortest", "-c:v", "mpeg4", "-c:a", "aac", source]);
    await extractFullAudioTrack(ffmpeg, source, destination);
    const { stdout } = await execFileAsync(ffprobe, ["-v", "error", "-show_entries", "format=duration,format_name", "-of", "default=noprint_wrappers=1", destination]);
    const duration = Number(stdout.match(/duration=([\d.]+)/)?.[1]);
    const file = await stat(destination);
    expect(stdout).toContain("format_name=ogg");
    expect(duration).toBeGreaterThanOrEqual(3);
    expect(file.size).toBeGreaterThan(0);
    expect(file.size).toBeLessThanOrEqual(14 * 1024 * 1024);
  });
});
