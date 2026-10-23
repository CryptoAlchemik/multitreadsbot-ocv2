import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildUploadPrompt,
  getUploadSourceFromMessage,
  handleFileUpload,
} from "../../../src/bot/handlers/file-upload.js";
import {
  sanitizeUploadName,
  saveUploadedFile,
  formatUploadTimestamp,
} from "../../../src/bot/utils/upload-storage.js";
import { t } from "../../../src/i18n/index.js";

const { getCurrentProjectMock } = vi.hoisted(() => ({ getCurrentProjectMock: vi.fn() }));

vi.mock("../../../src/settings/manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/settings/manager.js")>()),
  getCurrentProject: getCurrentProjectMock,
}));

const NOW = new Date("2026-10-23T12:34:56.000Z");

describe("bot/utils/upload-storage", () => {
  let projectDirectory: string;

  beforeEach(async () => {
    projectDirectory = await mkdtemp(path.join(os.tmpdir(), "file-upload-"));
  });

  afterEach(async () => {
    await rm(projectDirectory, { recursive: true, force: true });
  });

  describe("sanitizeUploadName", () => {
    it("keeps only the basename for path traversal attempts", () => {
      expect(sanitizeUploadName("../../etc/passwd")).toBe("passwd");
      expect(sanitizeUploadName("..\\..\\evil.sh")).toBe("evil.sh");
    });

    it("replaces unsafe characters and strips control characters", () => {
      expect(sanitizeUploadName("my report (final).pdf")).toBe("my_report__final_.pdf");
      expect(sanitizeUploadName("a\u0000b\u0007.txt")).toBe("ab.txt");
    });

    it("drops leading dots and falls back to a default name", () => {
      expect(sanitizeUploadName("..hidden")).toBe("hidden");
      expect(sanitizeUploadName("a..b.txt")).toBe("a_b.txt");
      expect(sanitizeUploadName("..")).toBe("file");
      expect(sanitizeUploadName("")).toBe("file");
    });

    it("limits the name length to 120 characters", () => {
      expect(sanitizeUploadName(`${"a".repeat(200)}.zip`)).toHaveLength(120);
    });
  });

  describe("formatUploadTimestamp", () => {
    it("formats the UTC time as YYYYMMDD-HHMMSS", () => {
      expect(formatUploadTimestamp(NOW)).toBe("20261023-123456");
    });
  });

  describe("saveUploadedFile", () => {
    it("writes the file into the upload folder with a timestamp prefix", async () => {
      const saved = await saveUploadedFile({
        projectDirectory,
        buffer: Buffer.from("zip-bytes"),
        originalName: "archive.zip",
        now: NOW,
      });

      expect(path.basename(saved.absolutePath)).toBe("20261023-123456-archive.zip");
      expect(saved.absolutePath.startsWith(path.join(projectDirectory, ".telegram-uploads"))).toBe(
        true,
      );
      expect(saved.relativePath).toBe(
        path.join(".telegram-uploads", "20261023-123456-archive.zip"),
      );
      expect(saved.size).toBe(9);
      expect(await readFile(saved.absolutePath, "utf-8")).toBe("zip-bytes");
    });

    it("creates a .gitignore that ignores the upload folder", async () => {
      await saveUploadedFile({
        projectDirectory,
        buffer: Buffer.from("x"),
        originalName: "a.bin",
        now: NOW,
      });

      const gitignore = await readFile(
        path.join(projectDirectory, ".telegram-uploads", ".gitignore"),
        "utf-8",
      );
      expect(gitignore.trim()).toBe("*");
    });

    it("appends a numeric suffix when the name already exists", async () => {
      const input = { projectDirectory, buffer: Buffer.from("x"), originalName: "a.txt", now: NOW };

      const first = await saveUploadedFile(input);
      const second = await saveUploadedFile(input);
      const third = await saveUploadedFile(input);

      expect(path.basename(first.absolutePath)).toBe("20261023-123456-a.txt");
      expect(path.basename(second.absolutePath)).toBe("20261023-123456-a-1.txt");
      expect(path.basename(third.absolutePath)).toBe("20261023-123456-a-2.txt");
    });

    it("never writes outside the upload folder for traversal names", async () => {
      const saved = await saveUploadedFile({
        projectDirectory,
        buffer: Buffer.from("x"),
        originalName: "../../escape.sh",
        now: NOW,
      });

      expect(path.dirname(saved.absolutePath)).toBe(
        path.join(projectDirectory, ".telegram-uploads"),
      );
      expect(await readdir(path.join(projectDirectory, ".telegram-uploads"))).toEqual(
        expect.arrayContaining([".gitignore", "20261023-123456-escape.sh"]),
      );
    });
  });

  describe("buildUploadPrompt", () => {
    const base = {
      absolutePath: "/project/.telegram-uploads/20261023-123456-a.zip",
      mime: "application/zip",
      size: 2048,
      originalName: "a.zip",
    };

    it("includes the saved path and the caption", () => {
      expect(buildUploadPrompt({ ...base, caption: "Unpack it" })).toBe(
        "[Telegram upload] The user sent a file: a.zip (application/zip, 2.0KB). Saved at: /project/.telegram-uploads/20261023-123456-a.zip\nUnpack it",
      );
    });

    it("asks what to do when there is no caption", () => {
      expect(buildUploadPrompt({ ...base, caption: "   " })).toContain(
        "No message was attached; ask the user what to do with the file if unclear.",
      );
    });
  });

  describe("getUploadSourceFromMessage", () => {
    it("uses fallback names for video notes and audio without a file name", () => {
      const videoNoteCtx = {
        message: { video_note: { file_id: "vn", file_unique_id: "u", length: 1, duration: 1 } },
      } as unknown as Context;
      const audioCtx = {
        message: {
          audio: { file_id: "au", file_unique_id: "u", duration: 1, mime_type: "audio/ogg" },
        },
      } as unknown as Context;

      expect(getUploadSourceFromMessage(videoNoteCtx)?.fileName).toBe("video_note.mp4");
      expect(getUploadSourceFromMessage(audioCtx)?.fileName).toBe("audio.ogg");
    });
  });

  describe("handleFileUpload", () => {
    function createContext(): { ctx: Context; replyMock: ReturnType<typeof vi.fn> } {
      const replyMock = vi.fn().mockResolvedValue({ message_id: 1 });
      const ctx = {
        chat: { id: 777 },
        api: {},
        reply: replyMock,
      } as unknown as Context;
      return { ctx, replyMock };
    }

    beforeEach(() => {
      getCurrentProjectMock.mockReturnValue({
        id: "project-id",
        worktree: projectDirectory,
        name: "project",
        serverId: "default",
      });
    });

    it("saves the file and never throws when the download fails", async () => {
      const { ctx, replyMock } = createContext();
      const processPrompt = vi.fn();

      await expect(
        handleFileUpload(ctx, { fileId: "f", fileName: "clip.mp4", mimeType: "video/mp4" }, "", {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn().mockRejectedValue(new Error("boom")),
          processPrompt,
        }),
      ).resolves.toBeUndefined();

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_error"));
      expect(processPrompt).not.toHaveBeenCalled();
    });

    it("reports the saved path and sends the prompt on success", async () => {
      const { ctx, replyMock } = createContext();
      const processPrompt = vi.fn().mockResolvedValue(true);

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "clip.mp4", mimeType: "video/mp4", fileSize: 10 },
        "Summarize",
        {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn().mockResolvedValue({ buffer: Buffer.from("v"), filePath: "p" }),
          processPrompt,
        },
      );

      expect(replyMock).toHaveBeenCalledWith(expect.stringContaining(".telegram-uploads"));
      expect(processPrompt).toHaveBeenCalledWith(
        ctx,
        expect.stringMatching(/Saved at: .*-clip\.mp4\nSummarize$/),
        expect.anything(),
      );
    });
  });
});
