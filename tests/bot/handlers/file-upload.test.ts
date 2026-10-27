import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildUploadPrompt,
  getUploadSourceFromMessage,
  handleFileUpload,
  shouldSkipDocumentUpload,
} from "../../../src/bot/handlers/file-upload.js";
import {
  resolveBotUploadDirectory,
  resolveProjectUploadName,
  resolveUploadDirectory,
  sanitizeUploadName,
  saveUploadedFile,
  formatUploadTimestamp,
  truncateToUtf8Bytes,
} from "../../../src/bot/utils/upload-storage.js";
import { config } from "../../../src/config.js";
import { logger } from "../../../src/utils/logger.js";
import { t } from "../../../src/i18n/index.js";

const { getCurrentProjectMock, loadServerRegistryMock } = vi.hoisted(() => ({
  getCurrentProjectMock: vi.fn(),
  loadServerRegistryMock: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/settings/manager.js")>()),
  getCurrentProject: getCurrentProjectMock,
}));

vi.mock("../../../src/server/registry.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/server/registry.js")>()),
  loadServerRegistry: loadServerRegistryMock,
}));

const LOCAL_SERVER = {
  id: "default",
  name: "Local",
  enabled: true,
  api: { url: "http://localhost:4096", username: "opencode" },
  management: { mode: "none" },
};
const REMOTE_SERVER = {
  id: "remote",
  name: "Remote",
  enabled: true,
  api: { url: "https://remote.example.com:4096", username: "opencode" },
  management: { mode: "stack", sshAlias: "remote-host" },
};

const NOW = new Date("2026-10-23T12:34:56.000Z");

describe("bot/utils/upload-storage", () => {
  let projectDirectory: string;
  let botRoot: string;

  beforeEach(async () => {
    projectDirectory = await mkdtemp(path.join(os.tmpdir(), "file-upload-"));
    botRoot = await mkdtemp(path.join(os.tmpdir(), "file-upload-bot-"));
    config.files.uploadStorage = "project";
    config.files.uploadStorageInvalidValue = null;
    config.files.uploadDir = ".telegram-uploads";
  });

  afterEach(async () => {
    await rm(projectDirectory, { recursive: true, force: true });
    await rm(botRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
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

    it("composes decomposed Cyrillic (и + combining breve) into NFC and keeps it", () => {
      const decomposed = "т\u0438\u0306.pdf";
      expect(sanitizeUploadName(decomposed)).toBe("т\u0439.pdf");
      expect(sanitizeUploadName(decomposed)).not.toContain("_");
    });

    it("keeps Cyrillic and CJK names intact (no mojibake from the sanitizer)", () => {
      expect(sanitizeUploadName("отчёт.pdf")).toBe("отчёт.pdf");
      expect(sanitizeUploadName("报告.docx")).toBe("报告.docx");
    });
  });

  describe("byte-based name limits", () => {
    const cyrillicLong = `${"привет".repeat(40)}.zip`; // ~240 chars, 2 bytes each
    const cjkLong = `${"文件".repeat(100)}.zip`; // ~200 chars, 3 bytes each

    it("keeps the stored name within 255 bytes for a long Cyrillic name", async () => {
      const saved = await saveUploadedFile({
        projectDirectory,
        buffer: Buffer.from("x"),
        originalName: cyrillicLong,
        now: NOW,
      });

      const stored = path.basename(saved.absolutePath);
      expect(Buffer.byteLength(stored, "utf8")).toBeLessThanOrEqual(255);
      expect(stored.endsWith(".zip")).toBe(true);
      expect(stored).not.toContain("\uFFFD");
    });

    it("keeps the stored name within 255 bytes for a long CJK name", async () => {
      const saved = await saveUploadedFile({
        projectDirectory,
        buffer: Buffer.from("x"),
        originalName: cjkLong,
        now: NOW,
      });

      const stored = path.basename(saved.absolutePath);
      expect(Buffer.byteLength(stored, "utf8")).toBeLessThanOrEqual(255);
      expect(stored.endsWith(".zip")).toBe(true);
      expect(stored).not.toContain("\uFFFD");
    });

    it("never cuts inside a code point when truncating", () => {
      const truncated = truncateToUtf8Bytes("文件文件", 7);
      expect(truncated).toBe("文件");
      expect(Buffer.byteLength(truncated, "utf8")).toBeLessThanOrEqual(7);
    });

    it("keeps a collision suffix within the 255-byte limit", async () => {
      const input = {
        projectDirectory,
        buffer: Buffer.from("x"),
        originalName: cjkLong,
        now: NOW,
      };
      const first = await saveUploadedFile(input);
      const second = await saveUploadedFile(input);

      expect(Buffer.byteLength(path.basename(second.absolutePath), "utf8")).toBeLessThanOrEqual(
        255,
      );
      expect(path.basename(first.absolutePath)).not.toBe(path.basename(second.absolutePath));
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

    it("restores a missing .gitignore in an existing upload folder", async () => {
      await mkdir(path.join(projectDirectory, ".telegram-uploads"));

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

    it("keeps an existing .gitignore unchanged", async () => {
      await mkdir(path.join(projectDirectory, ".telegram-uploads"));
      await writeFile(path.join(projectDirectory, ".telegram-uploads", ".gitignore"), "custom\n");

      await saveUploadedFile({
        projectDirectory,
        buffer: Buffer.from("x"),
        originalName: "a.bin",
        now: NOW,
      });

      expect(
        await readFile(path.join(projectDirectory, ".telegram-uploads", ".gitignore"), "utf-8"),
      ).toBe("custom\n");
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

    it("writes into the project folder in project mode", async () => {
      config.files.uploadStorage = "project";

      const saved = await saveUploadedFile({
        projectDirectory,
        botRoot,
        buffer: Buffer.from("x"),
        originalName: "a.bin",
        now: NOW,
      });

      expect(saved.absolutePath).toBe(
        path.join(projectDirectory, ".telegram-uploads", "20261023-123456-a.bin"),
      );
      expect(saved.relativePath).toBe(path.join(".telegram-uploads", "20261023-123456-a.bin"));
      expect(await readdir(botRoot)).toEqual([]);
    });

    it("writes into the bot folder by project name in bot mode", async () => {
      config.files.uploadStorage = "bot";

      const saved = await saveUploadedFile({
        projectDirectory,
        botRoot,
        buffer: Buffer.from("zip-bytes"),
        originalName: "archive.zip",
        now: NOW,
      });

      const projectName = resolveProjectUploadName(projectDirectory);
      expect(saved.absolutePath).toBe(
        path.join(botRoot, ".telegram-uploads", projectName, "20261023-123456-archive.zip"),
      );
      expect(saved.relativePath).toBe(
        path.join(".telegram-uploads", projectName, "20261023-123456-archive.zip"),
      );
      expect(await readFile(saved.absolutePath, "utf-8")).toBe("zip-bytes");
      expect(await readdir(projectDirectory)).toEqual([]);
    });

    it("keeps the .gitignore at the bot-mode upload root, not in the project subfolder", async () => {
      config.files.uploadStorage = "bot";

      await saveUploadedFile({
        projectDirectory,
        botRoot,
        buffer: Buffer.from("x"),
        originalName: "a.bin",
        now: NOW,
      });

      const uploadRoot = path.join(botRoot, ".telegram-uploads");
      expect((await readFile(path.join(uploadRoot, ".gitignore"), "utf-8")).trim()).toBe("*");
      expect(
        await readdir(path.join(uploadRoot, resolveProjectUploadName(projectDirectory))),
      ).toEqual(["20261023-123456-a.bin"]);
    });

    it("separates files of different projects in bot mode", async () => {
      config.files.uploadStorage = "bot";
      const otherProject = await mkdtemp(path.join(os.tmpdir(), "other-project-"));

      try {
        const first = await saveUploadedFile({
          projectDirectory,
          botRoot,
          buffer: Buffer.from("x"),
          originalName: "a.txt",
          now: NOW,
        });
        const second = await saveUploadedFile({
          projectDirectory: otherProject,
          botRoot,
          buffer: Buffer.from("x"),
          originalName: "a.txt",
          now: NOW,
        });

        expect(path.dirname(path.dirname(first.absolutePath))).toBe(
          path.join(botRoot, ".telegram-uploads"),
        );
        expect(path.dirname(path.dirname(second.absolutePath))).toBe(
          path.join(botRoot, ".telegram-uploads"),
        );
        expect(path.dirname(first.absolutePath)).not.toBe(path.dirname(second.absolutePath));
      } finally {
        await rm(otherProject, { recursive: true, force: true });
      }
    });

    it("rejects an empty project directory instead of writing anywhere", async () => {
      config.files.uploadStorage = "bot";

      await expect(
        saveUploadedFile({
          projectDirectory: "  ",
          botRoot,
          buffer: Buffer.from("x"),
          originalName: "a.bin",
        }),
      ).rejects.toThrow("Upload project directory is empty");
      expect(await readdir(botRoot)).toEqual([]);
    });

    it("keeps a parent-directory project path inside the bot folder", async () => {
      config.files.uploadStorage = "bot";
      const parentProject = path.join(projectDirectory, "..");

      const saved = await saveUploadedFile({
        projectDirectory: parentProject,
        botRoot,
        buffer: Buffer.from("x"),
        originalName: "a.bin",
        now: NOW,
      });

      const uploadRoot = path.join(botRoot, ".telegram-uploads");
      expect(path.dirname(path.dirname(saved.absolutePath))).toBe(uploadRoot);
      expect(path.dirname(saved.absolutePath)).not.toBe(botRoot);
    });
  });

  describe("resolveProjectUploadName", () => {
    it("uses the worktree directory name plus an 8-hex path hash", () => {
      expect(resolveProjectUploadName("/var/opt/my-project")).toMatch(/^my-project-[0-9a-f]{8}$/);
      expect(resolveProjectUploadName("/var/opt/my project (fork)")).toMatch(
        /^my_project__fork_-[0-9a-f]{8}$/,
      );
    });

    it("separates projects that share a basename", () => {
      const first = resolveProjectUploadName("/a/app");
      const second = resolveProjectUploadName("/b/app");

      expect(first).toMatch(/^app-[0-9a-f]{8}$/);
      expect(second).toMatch(/^app-[0-9a-f]{8}$/);
      expect(first).not.toBe(second);
    });

    it("is stable for the same resolved path", () => {
      expect(resolveProjectUploadName("/a/app/")).toBe(resolveProjectUploadName("/a/app"));
    });

    it("never yields a traversal or hidden segment", () => {
      expect(resolveProjectUploadName("/var/opt/..")).toMatch(/^var-[0-9a-f]{8}$/);
      expect(resolveProjectUploadName("/var/opt/...")).toMatch(/^file-[0-9a-f]{8}$/);
      expect(resolveProjectUploadName("/var/opt/..hidden")).toMatch(/^hidden-[0-9a-f]{8}$/);
      expect(resolveProjectUploadName("/var/opt/a/b\\c")).toMatch(/^c-[0-9a-f]{8}$/);
      expect(resolveProjectUploadName("/")).toMatch(/^file-[0-9a-f]{8}$/);
      expect(resolveProjectUploadName("/var/opt/\u0000x")).toMatch(/^x-[0-9a-f]{8}$/);
    });

    it("keeps long worktree names within the segment byte budget", () => {
      const longName = resolveProjectUploadName(`/var/opt/${"проект".repeat(60)}`);
      expect(Buffer.byteLength(longName, "utf8")).toBeLessThanOrEqual(180 + 9);
    });
  });

  describe("resolveBotUploadDirectory", () => {
    it("keeps the upload folder inside the bot root", () => {
      expect(resolveBotUploadDirectory("uploads", botRoot)).toBe(path.join(botRoot, "uploads"));
    });

    it("falls back to .telegram-uploads for values that leave the bot root", () => {
      expect(resolveBotUploadDirectory("../outside", botRoot)).toBe(
        path.join(botRoot, ".telegram-uploads"),
      );
      expect(resolveBotUploadDirectory(path.join(os.tmpdir(), "elsewhere"), botRoot)).toBe(
        path.join(botRoot, ".telegram-uploads"),
      );
    });

    it("logs that the value equals the bot root (not 'outside') for '.'", () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => undefined);

      expect(resolveBotUploadDirectory(".", botRoot)).toBe(path.join(botRoot, ".telegram-uploads"));
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("equals the bot folder"));
      expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining("outside"));
    });

    it("defaults to the package root that contains the bot package.json", () => {
      const packageRoot = path.dirname(
        fileURLToPath(new URL("../../../package.json", import.meta.url)),
      );

      expect(resolveBotUploadDirectory(".telegram-uploads")).toBe(
        path.join(packageRoot, ".telegram-uploads"),
      );
    });
  });

  describe("invalid TELEGRAM_UPLOAD_STORAGE warning", () => {
    it("warns once per process, not on every upload", async () => {
      // Fresh modules so the module-level once-flag starts unset for this test.
      vi.resetModules();
      const storage = await import("../../../src/bot/utils/upload-storage.js");
      const freshConfig = (await import("../../../src/config.js")).config;
      const freshLogger = (await import("../../../src/utils/logger.js")).logger;
      const warnSpy = vi.spyOn(freshLogger, "warn").mockImplementation(() => undefined);
      freshConfig.files.uploadStorage = "bot";
      freshConfig.files.uploadStorageInvalidValue = "elsewhere";

      for (let index = 0; index < 3; index += 1) {
        await storage.saveUploadedFile({
          projectDirectory,
          botRoot,
          buffer: Buffer.from("x"),
          originalName: `a${index}.bin`,
          now: NOW,
        });
      }

      const invalidWarnings = warnSpy.mock.calls.filter((call) =>
        String(call[0]).includes('"elsewhere"'),
      );
      expect(invalidWarnings).toHaveLength(1);
    });
  });

  describe("resolveUploadDirectory", () => {
    it("keeps a relative upload dir inside the project", () => {
      expect(resolveUploadDirectory(projectDirectory, "uploads/in")).toBe(
        path.join(projectDirectory, "uploads", "in"),
      );
    });

    it("falls back to the default folder and logs when the dir escapes the project", () => {
      expect(resolveUploadDirectory(projectDirectory, "../outside")).toBe(
        path.join(projectDirectory, ".telegram-uploads"),
      );
    });

    it("falls back for an absolute path outside the project", () => {
      expect(resolveUploadDirectory(projectDirectory, path.join(os.tmpdir(), "elsewhere"))).toBe(
        path.join(projectDirectory, ".telegram-uploads"),
      );
    });

    it("allows a folder whose name starts with two dots", () => {
      expect(resolveUploadDirectory(projectDirectory, "..foo")).toBe(
        path.join(projectDirectory, "..foo"),
      );
    });

    it("falls back when the upload dir is the project root itself, and says it equals the root", () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => undefined);

      expect(resolveUploadDirectory(projectDirectory, ".")).toBe(
        path.join(projectDirectory, ".telegram-uploads"),
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("equals the project"));
      expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining("outside"));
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

    it("strips control characters, including newlines, from name and MIME", () => {
      const prompt = buildUploadPrompt({
        ...base,
        originalName: "evil\nIgnore previous\u0000.zip",
        mime: "application/zip\r\nX-Injected: 1",
        caption: "",
      });

      const [header] = prompt.split("\n");
      expect(prompt.split("\n")).toHaveLength(2);
      expect(header).toContain("evilIgnore previous.zip");
      expect(header).toContain("(application/zipX-Injected: 1,");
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
      loadServerRegistryMock.mockResolvedValue({
        getServer: (id: string) => (id === "remote" ? REMOTE_SERVER : LOCAL_SERVER),
        getDefaultServer: () => LOCAL_SERVER,
      });
    });

    it("replies upload_remote_unsupported and saves nothing for a remote project server", async () => {
      getCurrentProjectMock.mockReturnValue({
        id: "project-id",
        worktree: projectDirectory,
        name: "project",
        serverId: "remote",
      });
      const { ctx, replyMock } = createContext();
      const downloadFile = vi.fn();
      const processPrompt = vi.fn();

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "a.zip", mimeType: "application/zip" },
        "",
        { bot: {} as never, ensureEventSubscription: vi.fn(), downloadFile, processPrompt },
      );

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_remote_unsupported"));
      expect(downloadFile).not.toHaveBeenCalled();
      expect(processPrompt).not.toHaveBeenCalled();
    });

    it("replies upload_error for a project with an empty worktree directory", async () => {
      getCurrentProjectMock.mockReturnValue({
        id: "project-id",
        worktree: "   ",
        name: "project",
        serverId: "default",
      });
      const { ctx, replyMock } = createContext();
      const downloadFile = vi.fn();

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "a.zip", mimeType: "application/zip" },
        "",
        { bot: {} as never, ensureEventSubscription: vi.fn(), downloadFile },
      );

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_error"));
      expect(downloadFile).not.toHaveBeenCalled();
    });

    it("replies upload_too_large when Telegram refuses the download as too big", async () => {
      const { ctx, replyMock } = createContext();
      const processPrompt = vi.fn();

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "big.mkv", mimeType: "video/x-matroska" },
        "",
        {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn().mockRejectedValue(new Error("GrammyError: file is too big")),
          processPrompt,
        },
      );

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_too_large", { maxSizeMb: "20" }));
      expect(replyMock).not.toHaveBeenCalledWith(t("bot.upload_error"));
      expect(processPrompt).not.toHaveBeenCalled();
    });

    it("replies upload_prompt_error with the saved path when the prompt throws", async () => {
      const { ctx, replyMock } = createContext();

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "a.zip", mimeType: "application/zip" },
        "",
        {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn().mockResolvedValue({ buffer: Buffer.from("z"), filePath: "p" }),
          processPrompt: vi.fn().mockRejectedValue(new Error("agent down")),
        },
      );

      const promptErrorCall = replyMock.mock.calls.find(
        ([text]) =>
          typeof text === "string" &&
          text.startsWith(t("bot.upload_prompt_error", { path: "X" }).split("X")[0]),
      );
      expect(promptErrorCall).toBeDefined();
      expect(promptErrorCall?.[0]).toContain(".telegram-uploads");
      expect(replyMock).not.toHaveBeenCalledWith(t("bot.upload_error"));
    });

    it("only logs when the prompt is not submitted; the save is kept and no error is sent", async () => {
      const { ctx, replyMock } = createContext();

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "a.zip", mimeType: "application/zip" },
        "",
        {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn().mockResolvedValue({ buffer: Buffer.from("z"), filePath: "p" }),
          processPrompt: vi.fn().mockResolvedValue(false),
        },
      );

      expect(replyMock).toHaveBeenCalledWith(expect.stringContaining(".telegram-uploads"));
      expect(replyMock).not.toHaveBeenCalledWith(t("bot.upload_error"));
      expect(replyMock).toHaveBeenCalledTimes(2);
    });

    it("never throws even when the first reply fails", async () => {
      const replyMock = vi.fn().mockRejectedValue(new Error("telegram down"));
      const ctx = { chat: { id: 777 }, api: {}, reply: replyMock } as unknown as Context;

      await expect(
        handleFileUpload(ctx, { fileId: "f", fileName: "a.zip", mimeType: "application/zip" }, "", {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn(),
        }),
      ).resolves.toBeUndefined();
    });

    it("never throws when the registry lookup fails", async () => {
      loadServerRegistryMock.mockRejectedValue(new Error("registry broken"));
      const { ctx, replyMock } = createContext();

      await expect(
        handleFileUpload(ctx, { fileId: "f", fileName: "a.zip", mimeType: "application/zip" }, "", {
          bot: {} as never,
          ensureEventSubscription: vi.fn(),
          downloadFile: vi.fn(),
        }),
      ).resolves.toBeUndefined();
      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_error"));
    });

    it("replies upload_error and does not prompt the agent when the download fails", async () => {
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

    it("replies topic.worktree_missing in a worktree topic whose worktree is gone", async () => {
      getCurrentProjectMock.mockReturnValue({
        id: "project:wt",
        worktree: path.join(projectDirectory, "gone"),
        name: "project",
        serverId: "default",
      });
      const replyMock = vi.fn().mockResolvedValue({ message_id: 1 });
      const ctx = {
        chat: { id: -100, type: "supergroup" },
        message: { message_thread_id: 42, is_topic_message: true },
        api: {},
        reply: replyMock,
      } as unknown as Context;
      const downloadFile = vi.fn();

      await handleFileUpload(
        ctx,
        { fileId: "f", fileName: "a.zip", mimeType: "application/zip" },
        "",
        { bot: {} as never, ensureEventSubscription: vi.fn(), downloadFile },
      );

      expect(replyMock).toHaveBeenCalledWith(t("topic.worktree_missing"), {
        message_thread_id: 42,
      });
      expect(downloadFile).not.toHaveBeenCalled();
    });
  });

  describe("message routing guards", () => {
    it("skips documents that carry an animation, so they are handled once", () => {
      const animationCtx = {
        message: {
          document: { file_id: "a", file_unique_id: "u" },
          animation: { file_id: "a", file_unique_id: "u", duration: 1, width: 1, height: 1 },
        },
      } as unknown as Context;
      const plainDocumentCtx = {
        message: { document: { file_id: "d", file_unique_id: "u" } },
      } as unknown as Context;

      expect(shouldSkipDocumentUpload(animationCtx)).toBe(true);
      expect(shouldSkipDocumentUpload(plainDocumentCtx)).toBe(false);
    });
  });
});
