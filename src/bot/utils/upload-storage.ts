import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../../config.js";

const MAX_NAME_LENGTH = 120;
const FALLBACK_NAME = "file";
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
  const baseName = originalName.split(/[\\/]/).pop() ?? "";
  const sanitized = baseName
    .replace(/\p{Cc}/gu, "")
    .replace(/^\.+/, "")
    .replace(/\.{2,}/g, "_")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .slice(0, MAX_NAME_LENGTH);

  return sanitized || FALLBACK_NAME;
}

export function formatUploadTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

export async function saveUploadedFile(input: SaveUploadedFileInput): Promise<SavedUpload> {
  const uploadDirectory = path.resolve(input.projectDirectory, config.files.uploadDir);
  await ensureUploadDirectory(uploadDirectory);

  const baseName = `${formatUploadTimestamp(input.now ?? new Date())}-${sanitizeUploadName(input.originalName)}`;
  const absolutePath = await writeUniqueFile(uploadDirectory, baseName, input.buffer);

  return {
    absolutePath,
    relativePath: path.relative(input.projectDirectory, absolutePath),
    size: input.buffer.length,
  };
}

async function ensureUploadDirectory(directory: string): Promise<void> {
  if (await pathExists(directory)) {
    return;
  }

  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, ".gitignore"), GITIGNORE_CONTENT);
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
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
    const fileName = attempt === 0 ? baseName : `${stem}-${attempt}${extension}`;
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
