import { spawn } from "node:child_process";
import { stat, rm } from "node:fs/promises";

export const GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES = 14 * 1024 * 1024;
// Two simultaneous requests can each hold the audio Buffer plus a multipart Blob copy.
// A 128 MiB per-request cap bounds this transient application memory to roughly 512 MiB.
export const LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES = 128 * 1024 * 1024;
const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;

/** Extracts the entire first audio track to Ogg/Opus without decoding video frames. */
export async function extractFullAudioTrack(
  ffmpegPath: string,
  source: string,
  destination: string,
  maxOutputBytes = LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES,
): Promise<void> {
  const args = [
    "-nostdin",
    "-y",
    "-i",
    source,
    "-map",
    "0:a:0",
    "-vn",
    "-c:a",
    "libopus",
    "-f",
    "ogg",
    destination,
  ];
  await new Promise<void>((resolve, reject) => {
    const process = spawn(ffmpegPath, args, { stdio: "ignore" });
    let timedOut = false;
    let exceededLimit = false;
    let checkingSize = false;
    const sizeMonitor = setInterval(() => {
      if (checkingSize) return;
      checkingSize = true;
      void stat(destination)
        .then((output) => {
          if (output.size > maxOutputBytes) {
            exceededLimit = true;
            process.kill("SIGKILL");
          }
        })
        .catch((error: unknown) => {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        })
        .finally(() => {
          checkingSize = false;
        });
    }, 25);
    sizeMonitor.unref();
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill("SIGKILL");
    }, FFMPEG_TIMEOUT_MS);
    timer.unref();
    let spawnError: Error | undefined;
    process.once("error", (error) => {
      spawnError = error;
    });
    process.once("close", async (code) => {
      clearTimeout(timer);
      clearInterval(sizeMonitor);
      try {
        if (spawnError) throw spawnError;
        if (timedOut) throw new Error("Audio extraction timed out");
        if (exceededLimit) throw new Error("Extracted audio exceeds the output size limit");
        if (code !== 0) throw new Error("Audio extraction failed");
        if ((await stat(destination)).size >= maxOutputBytes)
          throw new Error(
            "Extracted audio reached the output size limit; the full track cannot be verified",
          );
      } catch (error) {
        await rm(destination, { force: true });
        reject(error);
        return;
      }
      resolve();
    });
  });
}
