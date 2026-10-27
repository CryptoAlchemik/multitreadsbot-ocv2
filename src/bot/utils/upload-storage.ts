import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../../config.js";
import { logger } from "../../utils/logger.js";

// Stored name = timestamp (16 bytes) + stem + extension + collision suffix.
// 16 + 180 + 32 + suffix stays well within the 255-byte filesystem limit.
const MAX_STEM_BYTES = 180;
const MAX_EXTENSION_BYTES = 32;
const FALLBACK_NAME = "file";
const DEFAULT_UPLOAD_DIR = ".telegram-uploads";
const GITIGNORE_CONTENT = "*\n";
const PROJECT_HASH_HEX_LENGTH = 8;
// Same depth as src/utils/bot-version.ts: this file is src/bot/utils/ (dist/bot/utils/ when built).
const BOT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

// Warned once per process: the setting is read from env at startup and does not change.
let invalidUploadStorageWarned = false;

export interface SaveUploadedFileInput {
  projectDirectory: string;
  buffer: Buffer;
  originalName: string;
  now?: Date;
  /** Overrides the bot root used by bot storage mode (tests). Defaults to the bot's own folder. */
  botRoot?: string;
}

export interface SavedUpload {
  absolutePath: string;
  relativePath: string;
  size: number;
}

export function sanitizeUploadName(originalName: string): string {
  const baseName = (originalName.split(/[\\/]/).pop() ?? "").normalize("NFC");
  const sanitized = baseName
    .replace(/\p{Cc}/gu, "")
    .replace(/^\.+/, "")
    .replace(/\.{2,}/g, "_")
    .replace(/[^\p{L}\p{N}\p{M}._-]/gu, "_");

  return sanitized || FALLBACK_NAME;
}

/**
 * Trims a name to a UTF-8 byte budget without splitting a code point.
 * Iterating by code point keeps surrogate pairs intact.
 */
export function truncateToUtf8Bytes(value: string, maxBytes: number): string {
  let result = "";
  let usedBytes = 0;

  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (usedBytes + characterBytes > maxBytes) {
      break;
    }
    result += character;
    usedBytes += characterBytes;
  }

  return result;
}

/**
 * Splits a sanitized name into stem and extension and caps the stem so the stored name fits
 * within MAX_STEM_BYTES, keeping the extension. The collision suffix is added later and is short.
 */
function limitUploadStem(sanitizedName: string): string {
  const rawExtension = path.extname(sanitizedName);
  const extension = truncateToUtf8Bytes(rawExtension, MAX_EXTENSION_BYTES);
  const stem = sanitizedName.slice(0, sanitizedName.length - rawExtension.length);
  const limitedStem = truncateToUtf8Bytes(stem, MAX_STEM_BYTES);

  return `${limitedStem}${extension}`;
}

export function formatUploadTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

function isStrictlyInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== "" &&
    !path.isAbsolute(relative) &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`)
  );
}

/**
 * Resolves an upload folder name under a root and keeps it strictly inside that root. Falls back
 * to the default folder (and logs) when the configured value points outside the root.
 */
function resolveConfinedDirectory(root: string, uploadDir: string, rootLabel: string): string {
  const candidate = path.resolve(root, uploadDir);
  if (isStrictlyInside(root, candidate)) {
    return candidate;
  }

  const reason = candidate === root ? `equals ${rootLabel}` : `resolves outside ${rootLabel}`;
  logger.error(
    `[Upload] TELEGRAM_UPLOAD_DIR "${uploadDir}" ${reason}, using ${DEFAULT_UPLOAD_DIR}`,
  );
  return path.resolve(root, DEFAULT_UPLOAD_DIR);
}

/** Project mode: the upload folder inside the project. */
export function resolveUploadDirectory(projectDirectory: string, uploadDir: string): string {
  return resolveConfinedDirectory(path.resolve(projectDirectory), uploadDir, "the project");
}

/** Bot mode: the upload root inside the bot's own folder. */
export function resolveBotUploadDirectory(uploadDir: string, botRoot: string = BOT_ROOT): string {
  return resolveConfinedDirectory(path.resolve(botRoot), uploadDir, "the bot folder");
}

/**
 * Bot mode: one safe path segment per project. The readable worktree name comes first, then a short
 * hash of the full resolved path, so projects with the same basename (/a/app, /b/app) never share a folder.
 */
export function resolveProjectUploadName(projectDirectory: string): string {
  const resolvedProject = path.resolve(projectDirectory);
  const readableName = truncateToUtf8Bytes(
    sanitizeUploadName(path.basename(resolvedProject)),
    MAX_STEM_BYTES,
  );
  const pathHash = createHash("sha256")
    .update(resolvedProject)
    .digest("hex")
    .slice(0, PROJECT_HASH_HEX_LENGTH);

  return `${readableName}-${pathHash}`;
}

interface UploadLocation {
  uploadDirectory: string;
  gitignoreDirectory: string;
  displayBaseDirectory: string;
}

function resolveUploadLocation(input: SaveUploadedFileInput): UploadLocation {
  const invalidMode = config.files.uploadStorageInvalidValue;
  if (invalidMode !== null && !invalidUploadStorageWarned) {
    invalidUploadStorageWarned = true;
    logger.warn(`[Upload] Unknown TELEGRAM_UPLOAD_STORAGE "${invalidMode}", using bot`);
  }

  if (config.files.uploadStorage === "project") {
    const uploadDirectory = resolveUploadDirectory(input.projectDirectory, config.files.uploadDir);
    return {
      uploadDirectory,
      gitignoreDirectory: uploadDirectory,
      displayBaseDirectory: path.resolve(input.projectDirectory),
    };
  }

  const botRoot = path.resolve(input.botRoot ?? BOT_ROOT);
  const uploadRoot = resolveBotUploadDirectory(config.files.uploadDir, botRoot);
  return {
    uploadDirectory: path.join(uploadRoot, resolveProjectUploadName(input.projectDirectory)),
    gitignoreDirectory: uploadRoot,
    displayBaseDirectory: botRoot,
  };
}

export async function saveUploadedFile(input: SaveUploadedFileInput): Promise<SavedUpload> {
  if (input.projectDirectory.trim() === "") {
    throw new Error("Upload project directory is empty");
  }

  const location = resolveUploadLocation(input);
  await ensureUploadDirectory(location.uploadDirectory, location.gitignoreDirectory);

  const timestamp = formatUploadTimestamp(input.now ?? new Date());
  const baseName = `${timestamp}-${limitUploadStem(sanitizeUploadName(input.originalName))}`;
  const absolutePath = await writeUniqueFile(location.uploadDirectory, baseName, input.buffer);

  return {
    absolutePath,
    relativePath: path.relative(location.displayBaseDirectory, absolutePath),
    size: input.buffer.length,
  };
}

/**
 * Creates the directory if needed and makes sure the storage root has a .gitignore on every save,
 * so an existing directory that lost its .gitignore gets it back.
 */
async function ensureUploadDirectory(directory: string, gitignoreDirectory: string): Promise<void> {
  await mkdir(directory, { recursive: true });

  try {
    await writeFile(path.join(gitignoreDirectory, ".gitignore"), GITIGNORE_CONTENT, { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
      throw err;
    }
  }
}

async function writeUniqueFile(
  directory: string,
  baseName: string,
  buffer: Buffer,
): Promise<string> {
  const extension = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - extension.length);

  for (let attempt = 0; ; attempt += 1) {
    const suffix = attempt === 0 ? "" : `-${attempt}`;
    const fileName = `${stem}${suffix}${extension}`;
    const absolutePath = path.join(directory, fileName);

    try {
      await writeFile(absolutePath, buffer, { flag: "wx" });
      return absolutePath;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        throw err;
      }
    }
  }
}
