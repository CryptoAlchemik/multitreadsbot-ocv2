import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, readdir, rename, rm, stat, unlink } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";

export type TranscribeJob = {
  readonly chatId: number;
  readonly threadId?: number;
  readonly messageId: number;
  readonly statusMessageId: number;
  readonly originalFilename: string;
  readonly sourcePath: string;
  readonly sourceSize: number;
  readonly sourceHash: string;
  readonly startedAt: number;
  readonly fileId?: string;
  /** Absent in manifests written before v0.82.0, which were all MCP jobs. */
  readonly source?: TranscribeJobSource;
  readonly durationSeconds?: number;
  readonly phase?: TranscribeJobPhase;
  readonly chunkTotal?: number;
  readonly lastError?: TranscribeJobError;
  readonly finishedAt?: number;
  readonly chars?: number;
};

export type TranscribeJobPhase = "downloading" | "transcribing" | "failed" | "done";
export type TranscribeJobError = "timeout" | "unsupported" | "failed";
export type TranscribeJobSource = "botapi" | "mcp";

const JOB_PHASES: readonly string[] = ["downloading", "transcribing", "failed", "done"];
const JOB_ERRORS: readonly string[] = ["timeout", "unsupported", "failed"];
const JOB_SOURCES: readonly string[] = ["botapi", "mcp"];

function parseTranscribeJob(value: unknown): TranscribeJob {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Invalid transcription job manifest");
  if (
    !Object.hasOwn(value, "chatId") ||
    !Object.hasOwn(value, "messageId") ||
    !Object.hasOwn(value, "statusMessageId") ||
    !Object.hasOwn(value, "sourceSize") ||
    !Object.hasOwn(value, "startedAt") ||
    !Object.hasOwn(value, "originalFilename") ||
    !Object.hasOwn(value, "sourcePath") ||
    !Object.hasOwn(value, "sourceHash")
  )
    throw new Error("Invalid transcription job manifest");
  if (
    !("chatId" in value) ||
    typeof value.chatId !== "number" ||
    !Number.isSafeInteger(value.chatId) ||
    !("messageId" in value) ||
    typeof value.messageId !== "number" ||
    !Number.isSafeInteger(value.messageId) ||
    !("statusMessageId" in value) ||
    typeof value.statusMessageId !== "number" ||
    !Number.isSafeInteger(value.statusMessageId) ||
    !("sourceSize" in value) ||
    typeof value.sourceSize !== "number" ||
    !Number.isSafeInteger(value.sourceSize) ||
    value.sourceSize < 0 ||
    !("startedAt" in value) ||
    typeof value.startedAt !== "number" ||
    !Number.isSafeInteger(value.startedAt) ||
    ("threadId" in value &&
      value.threadId !== undefined &&
      (typeof value.threadId !== "number" || !Number.isSafeInteger(value.threadId))) ||
    !("originalFilename" in value) ||
    typeof value.originalFilename !== "string" ||
    !("sourcePath" in value) ||
    typeof value.sourcePath !== "string" ||
    !("sourceHash" in value) ||
    typeof value.sourceHash !== "string" ||
    (!/^[a-f\d]{64}$/i.test(value.sourceHash) &&
      !(
        value.sourceHash === "" &&
        (("source" in value && value.source === "botapi") ||
          ("phase" in value && (value.phase === "downloading" || value.phase === "failed")))
      )) ||
    ("source" in value &&
      value.source !== undefined &&
      (typeof value.source !== "string" || !JOB_SOURCES.includes(value.source))) ||
    ("durationSeconds" in value &&
      value.durationSeconds !== undefined &&
      (typeof value.durationSeconds !== "number" || !Number.isFinite(value.durationSeconds))) ||
    ("fileId" in value && value.fileId !== undefined && typeof value.fileId !== "string") ||
    ("phase" in value &&
      value.phase !== undefined &&
      (typeof value.phase !== "string" || !JOB_PHASES.includes(value.phase))) ||
    ("chunkTotal" in value &&
      value.chunkTotal !== undefined &&
      (typeof value.chunkTotal !== "number" || !Number.isSafeInteger(value.chunkTotal))) ||
    ("lastError" in value &&
      value.lastError !== undefined &&
      (typeof value.lastError !== "string" || !JOB_ERRORS.includes(value.lastError))) ||
    ("finishedAt" in value &&
      value.finishedAt !== undefined &&
      (typeof value.finishedAt !== "number" || !Number.isSafeInteger(value.finishedAt))) ||
    ("chars" in value &&
      value.chars !== undefined &&
      (typeof value.chars !== "number" || !Number.isSafeInteger(value.chars)))
  ) {
    throw new Error("Invalid transcription job manifest");
  }
  const threadId =
    "threadId" in value && typeof value.threadId === "number" ? value.threadId : undefined;
  const fileId = "fileId" in value && typeof value.fileId === "string" ? value.fileId : undefined;
  const phase = "phase" in value && typeof value.phase === "string" ? value.phase : undefined;
  const chunkTotal =
    "chunkTotal" in value && typeof value.chunkTotal === "number" ? value.chunkTotal : undefined;
  const lastError =
    "lastError" in value && typeof value.lastError === "string" ? value.lastError : undefined;
  const finishedAt =
    "finishedAt" in value && typeof value.finishedAt === "number" ? value.finishedAt : undefined;
  const chars = "chars" in value && typeof value.chars === "number" ? value.chars : undefined;
  const source =
    "source" in value && typeof value.source === "string"
      ? (value.source as TranscribeJobSource)
      : undefined;
  const durationSeconds =
    "durationSeconds" in value && typeof value.durationSeconds === "number"
      ? value.durationSeconds
      : undefined;
  return {
    chatId: value.chatId,
    ...(threadId === undefined ? {} : { threadId }),
    messageId: value.messageId,
    statusMessageId: value.statusMessageId,
    originalFilename: value.originalFilename,
    sourcePath: value.sourcePath,
    sourceSize: value.sourceSize,
    sourceHash: value.sourceHash,
    startedAt: value.startedAt,
    ...(fileId === undefined ? {} : { fileId }),
    ...(source === undefined ? {} : { source }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
    ...(phase === undefined ? {} : { phase: phase as TranscribeJobPhase }),
    ...(chunkTotal === undefined ? {} : { chunkTotal }),
    ...(lastError === undefined ? {} : { lastError: lastError as TranscribeJobError }),
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(chars === undefined ? {} : { chars }),
  };
}

const root = (): string => join(getRuntimePaths().appHome, "transcribe-jobs");
const jobDir = (key: string): string => join(root(), key);

export type TranscribeJobClaim = {
  readonly path: string;
  readonly owner: string;
};

type ClaimRecord = {
  readonly owner: string;
  readonly pid: number;
  readonly claimedAt: number;
  readonly startTicks?: number;
};

function parseClaim(value: unknown): ClaimRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  if (
    !("owner" in value) ||
    typeof value.owner !== "string" ||
    !("pid" in value) ||
    typeof value.pid !== "number" ||
    !Number.isSafeInteger(value.pid) ||
    !("claimedAt" in value) ||
    typeof value.claimedAt !== "number" ||
    !Number.isSafeInteger(value.claimedAt) ||
    ("startTicks" in value &&
      value.startTicks !== undefined &&
      typeof value.startTicks !== "number")
  )
    return undefined;
  const startTicks =
    "startTicks" in value && typeof value.startTicks === "number" ? value.startTicks : undefined;
  return {
    owner: value.owner,
    pid: value.pid,
    claimedAt: value.claimedAt,
    ...(startTicks === undefined ? {} : { startTicks }),
  };
}

/** Linux process start time in clock ticks (`/proc/<pid>/stat` field 22); undefined where unavailable. */
function readStartTicks(pid: number): number | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(fields[19]);
    return Number.isSafeInteger(ticks) ? ticks : undefined;
  } catch {
    return undefined;
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return false;
    if (error instanceof Error && "code" in error && error.code === "EPERM") return true;
    throw error;
  }
}

function parseClaimText(contents: string): ClaimRecord | undefined {
  try {
    return parseClaim(JSON.parse(contents));
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

// A claim is live only while its pid runs with the same start time it recorded, so a reused pid does not keep it.
function isActiveClaim(record: ClaimRecord | undefined): boolean {
  return (
    record !== undefined &&
    processIsAlive(record.pid) &&
    (record.startTicks === undefined || readStartTicks(record.pid) === record.startTicks)
  );
}

async function takeReclaimLock(lockPath: string): Promise<boolean> {
  try {
    const file = await open(lockPath, "wx", 0o600);
    try {
      await file.writeFile(String(process.pid));
    } finally {
      await file.close();
    }
    return true;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    const holder = Number(await readFile(lockPath, "utf8").catch(() => ""));
    if (!Number.isSafeInteger(holder) || holder <= 0 || !processIsAlive(holder))
      await unlink(lockPath).catch(() => undefined);
    return false;
  }
}

// Only the reclaim-lock holder removes a stale claim, so a fresh claim cannot be deleted by another reclaimer.
async function removeStaleClaim(path: string): Promise<void> {
  const lockPath = `${path}.reclaim`;
  if (!(await takeReclaimLock(lockPath))) return;
  try {
    const contents = await readFile(path, "utf8").catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    });
    if (contents === undefined || isActiveClaim(parseClaimText(contents))) return;
    await unlink(path);
  } finally {
    await unlink(lockPath).catch(() => undefined);
  }
}

export async function acquireTranscribeJobClaim(
  key: string,
): Promise<TranscribeJobClaim | undefined> {
  const directory = jobDir(key);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "claim.json");
  const owner = randomUUID();
  for (;;) {
    try {
      const startTicks = readStartTicks(process.pid);
      const record: ClaimRecord = {
        owner,
        pid: process.pid,
        claimedAt: Date.now(),
        ...(startTicks === undefined ? {} : { startTicks }),
      };
      const temporaryPath = join(directory, `claim-${owner}.tmp`);
      const file = await open(temporaryPath, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify(record));
        await file.sync();
      } finally {
        await file.close();
      }
      try {
        await link(temporaryPath, path);
        return { path, owner };
      } finally {
        await unlink(temporaryPath).catch((error: unknown) => {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        });
      }
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      await removeStaleClaim(path);
      try {
        await stat(path);
        return undefined;
      } catch (statError) {
        if (statError instanceof Error && "code" in statError && statError.code === "ENOENT")
          continue;
        throw statError;
      }
    }
  }
}

export async function hasActiveTranscribeJobClaim(key: string): Promise<boolean> {
  try {
    const claimPath = join(jobDir(key), "claim.json");
    const contents = await readFile(claimPath, "utf8");
    const parsed: unknown = JSON.parse(contents);
    return isActiveClaim(parseClaim(parsed));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

export async function releaseTranscribeJobClaim(claim: TranscribeJobClaim): Promise<void> {
  try {
    const parsed: unknown = JSON.parse(await readFile(claim.path, "utf8"));
    const record = parseClaim(parsed);
    if (record?.owner === claim.owner) await unlink(claim.path);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

export function transcribeJobKey(chatId: number, messageId: number, fileId: string): string {
  return createHash("sha256").update(`${chatId}:${messageId}:${fileId}`).digest("hex");
}

export function transcribeJobCallbackId(key: string): string {
  return key.slice(0, 32);
}

export async function saveTranscribeJob(key: string, job: TranscribeJob): Promise<void> {
  const directory = jobDir(key);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `manifest-${process.pid}-${Date.now()}.tmp`);
  const file = await open(temporary, "w", 0o600);
  try {
    await file.writeFile(JSON.stringify(job));
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temporary, join(directory, "manifest.json"));
  const folder = await open(directory, "r");
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}

export async function readTranscribeJob(key: string): Promise<TranscribeJob> {
  const parsed: unknown = JSON.parse(await readFile(join(jobDir(key), "manifest.json"), "utf8"));
  return parseTranscribeJob(parsed);
}

export async function tryReadTranscribeJob(key: string): Promise<TranscribeJob | undefined> {
  try {
    return await readTranscribeJob(key);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function listTranscribeJobKeys(): Promise<readonly string[]> {
  try {
    return await readdir(root());
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

/** Chunk texts in order when every chunk 0..total-1 is stored; undefined when one is missing or the total is unknown. */
export function orderedChunkTexts(
  chunks: Readonly<Record<number, string>>,
  total: number | undefined,
): string[] | undefined {
  if (total === undefined) return undefined;
  const ordered: string[] = [];
  for (let index = 0; index < total; index += 1) {
    const text = chunks[index];
    if (text === undefined) return undefined;
    ordered.push(text);
  }
  return ordered;
}

export async function sourceMatchesJob(job: TranscribeJob): Promise<boolean> {
  try {
    const info = await stat(job.sourcePath);
    if (!info.isFile() || info.size !== job.sourceSize) return false;
    const digest = createHash("sha256")
      .update(await readFile(job.sourcePath))
      .digest("hex");
    return digest === job.sourceHash;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

export async function saveChunkText(key: string, index: number, text: string): Promise<void> {
  const directory = jobDir(key);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `chunk-${index}-${process.pid}-${Date.now()}.txt.tmp`);
  const file = await open(temporary, "w", 0o600);
  try {
    await file.writeFile(text);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temporary, join(directory, `chunk-${index}.txt`));
  const folder = await open(directory, "r");
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}

export async function loadChunkTexts(key: string): Promise<Record<number, string>> {
  const directory = jobDir(key);
  const chunks: Record<number, string> = {};
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return chunks;
    throw error;
  }
  for (const name of names) {
    const match = /^chunk-(\d+)\.txt$/.exec(name);
    const index = match?.[1];
    if (index !== undefined) {
      try {
        chunks[Number(index)] = await readFile(join(directory, name), "utf8");
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
    }
  }
  return chunks;
}

export async function removeTranscribeJob(key: string): Promise<void> {
  await rm(jobDir(key), { recursive: true, force: true });
}
