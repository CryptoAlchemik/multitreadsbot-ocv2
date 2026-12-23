import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireTranscribeJobClaim,
  loadChunkTexts,
  readTranscribeJob,
  removeTranscribeJob,
  releaseTranscribeJobClaim,
  saveChunkText,
  saveTranscribeJob,
  transcribeJobKey,
  tryReadTranscribeJob,
  type TranscribeJob,
} from "../../src/transcribe/job-store.js";

let home: string;
let previousHome: string | undefined;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "transcribe-job-store-test-"));
  previousHome = process.env.OPENCODE_TELEGRAM_HOME;
  process.env.OPENCODE_TELEGRAM_HOME = home;
});

afterEach(async () => {
  if (previousHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
  else process.env.OPENCODE_TELEGRAM_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

const job = (sourcePath: string): TranscribeJob => ({
  chatId: -100123,
  threadId: 555,
  messageId: 7,
  statusMessageId: 9,
  originalFilename: "recording.mp3",
  sourcePath,
  sourceSize: 5,
  sourceHash: "a".repeat(64),
  startedAt: 1_800_000_000_000,
});

describe("transcription job store", () => {
  it("atomically persists a completed chunk and reads the manifest", async () => {
    const key = transcribeJobKey(-100123, 7, "file");
    const manifest = job("/source/audio");

    await saveTranscribeJob(key, manifest);
    await saveChunkText(key, 2, "finished words");

    await expect(readTranscribeJob(key)).resolves.toEqual(manifest);
    await expect(loadChunkTexts(key)).resolves.toEqual({ 2: "finished words" });
    const directoryEntries = await readdir(join(home, "transcribe-jobs", key));
    expect(directoryEntries).toContain("chunk-2.txt");
    expect(directoryEntries.some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("distinguishes missing and corrupt manifests while cleanup removes the job", async () => {
    const key = transcribeJobKey(-100123, 7, "file");

    await expect(tryReadTranscribeJob(key)).resolves.toBeUndefined();
    await saveTranscribeJob(key, job("/source/audio"));
    await writeFile(join(home, "transcribe-jobs", key, "manifest.json"), "not-json");
    await expect(readTranscribeJob(key)).rejects.toThrow();
    await removeTranscribeJob(key);
    await expect(tryReadTranscribeJob(key)).resolves.toBeUndefined();
  });

  it("allows one concurrent claim for a job", async () => {
    const key = transcribeJobKey(-100123, 7, "file");

    const claims = await Promise.all([
      acquireTranscribeJobClaim(key),
      acquireTranscribeJobClaim(key),
    ]);

    expect(claims.filter((claim) => claim !== undefined)).toHaveLength(1);
    const claim = claims.find((candidate) => candidate !== undefined);
    if (!claim) throw new Error("Expected one transcription claim");
    await releaseTranscribeJobClaim(claim);
  });

  it("treats a claim held by a dead process as stale and takes it over", async () => {
    const key = transcribeJobKey(-100123, 7, "file");
    const directory = join(home, "transcribe-jobs", key);
    await saveTranscribeJob(key, job("/source/audio"));
    const deadPid = 2_147_483_646;
    await writeFile(
      join(directory, "claim.json"),
      JSON.stringify({ owner: "dead-owner", pid: deadPid, claimedAt: Date.now() }),
    );

    const claim = await acquireTranscribeJobClaim(key);

    expect(claim).toBeDefined();
    await releaseTranscribeJobClaim(claim!);
  });

  it("does not release a claim owned by another process", async () => {
    const key = transcribeJobKey(-100123, 7, "file");
    const claim = await acquireTranscribeJobClaim(key);
    if (!claim) throw new Error("Expected a transcription claim");

    await releaseTranscribeJobClaim({ path: claim.path, owner: "someone-else" });

    await expect(acquireTranscribeJobClaim(key)).resolves.toBeUndefined();
    await releaseTranscribeJobClaim(claim);
  });

  it("skips chunk files that disappear and ignores unrelated files", async () => {
    const key = transcribeJobKey(-100123, 7, "file");
    await saveTranscribeJob(key, job("/source/audio"));
    await saveChunkText(key, 0, "kept");
    await writeFile(join(home, "transcribe-jobs", key, "notes.txt"), "ignored");

    await expect(loadChunkTexts(key)).resolves.toEqual({ 0: "kept" });
  });

  it("returns no chunks for a job directory that does not exist", async () => {
    await expect(loadChunkTexts(transcribeJobKey(1, 2, "absent"))).resolves.toEqual({});
  });

  it("rejects a manifest with an invalid source hash", async () => {
    const key = transcribeJobKey(-100123, 7, "file");
    await saveTranscribeJob(key, { ...job("/source/audio"), sourceHash: "not-a-hash" });

    await expect(readTranscribeJob(key)).rejects.toThrow("Invalid transcription job manifest");
  });
});
