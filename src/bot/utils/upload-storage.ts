import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../../config.js";
import { logger } from "../../utils/logger.js";

// Stored name = timestamp (16 bytes) + stem + extension + collision suffix.
// 16 + 180 + 32 + suffix stays well within the 255-byte filesystem limit.
const MAX_STEM_BYTES = 180;
const MAX_EXTENSION_BYTES = 32;
const FALLBACK_NAME = "file";
const DEFAULT_UPLOAD_DIR = ".telegram-uploads";
const GITIGNORE_CONTENT = "*\n";

export interface SaveUploadedFileInput {
  projectDirectory: string;
  buffer: Buffer;
  originalName: string;
  now?: Date;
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

/**
 * Resolves the upload directory and keeps it inside the project. Falls back to the default
 * directory (and logs) when the configured value points outside the project.
 */
export function resolveUploadDirectory(projectDirectory: string, uploadDir: string): string {
  const projectRoot = path.resolve(projectDirectory);
  const candidate = path.resolve(projectRoot, uploadDir);
  const relative = path.relative(projectRoot, candidate);
  const isInside =
    relative !== "" &&
    !path.isAbsolute(relative) &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`);

  if (isInside) {
    return candidate;
  }

  logger.error(
    `[Upload] TELEGRAM_UPLOAD_DIR "${uploadDir}" resolves outside the project, using ${DEFAULT_UPLOAD_DIR}`,
  );
  return path.resolve(projectRoot, DEFAULT_UPLOAD_DIR);
}

export async function saveUploadedFile(input: SaveUploadedFileInput): Promise<SavedUpload> {
  const uploadDirectory = resolveUploadDirectory(input.projectDirectory, config.files.uploadDir);
  await ensureUploadDirectory(uploadDirectory);

  const timestamp = formatUploadTimestamp(input.now ?? new Date());
  const baseName = `${timestamp}-${limitUploadStem(sanitizeUploadName(input.originalName))}`;
  const absolutePath = await writeUniqueFile(uploadDirectory, baseName, input.buffer);

  return {
    absolutePath,
    relativePath: path.relative(input.projectDirectory, absolutePath),
    size: input.buffer.length,
  };
}

/**
 * Creates the directory if needed and makes sure it has a .gitignore on every save, so an
 * existing directory that lost its .gitignore gets it back.
 */
async function ensureUploadDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });

  try {
    await writeFile(path.join(directory, ".gitignore"), GITIGNORE_CONTENT, { flag: "wx" });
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
