import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  handleDocumentMessage,
  type DocumentHandlerDeps,
} from "../../../src/bot/handlers/document.js";
import { t } from "../../../src/i18n/index.js";
import { config } from "../../../src/config.js";

const TEST_PDF_FALLBACK_MODEL = { providerID: "opencode", modelID: "muse-spark-1.3-contributor-free" };

const { getClientForScopeMock, scopedClient, getCurrentProjectMock } = vi.hoisted(() => {
  const scopedClient = { id: "scoped-client" };
  return {
    scopedClient,
    getClientForScopeMock: vi.fn(async () => ({ serverId: "default", client: scopedClient })),
    getCurrentProjectMock: vi.fn(),
  };
});

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: getClientForScopeMock,
}));

vi.mock("../../../src/settings/manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/settings/manager.js")>()),
  getCurrentProject: getCurrentProjectMock,
}));

const { loadServerRegistryMock } = vi.hoisted(() => ({ loadServerRegistryMock: vi.fn() }));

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

let projectDirectory: string;

function createDocumentContext(overrides: Partial<Context["message"]> = {}): {
  ctx: Context;
  replyMock: ReturnType<typeof vi.fn>;
} {
  const replyMock = vi.fn().mockResolvedValue({ message_id: 101 });

  const ctx = {
    chat: { id: 777 },
    message: {
      document: {
        file_id: "doc-file-id",
        file_unique_id: "unique-id",
        file_name: "test.txt",
        mime_type: "text/plain",
        file_size: 1024,
      },
      caption: "",
      ...overrides,
    },
    reply: replyMock,
    api: {
      getFile: vi.fn().mockResolvedValue({
        file_path: "documents/test.txt",
        file_size: 1024,
      }),
    },
  } as unknown as Context;

  return { ctx, replyMock };
}

function createDocumentDeps(overrides: Partial<DocumentHandlerDeps> = {}): {
  deps: DocumentHandlerDeps;
  processPromptMock: ReturnType<typeof vi.fn>;
  downloadMock: ReturnType<typeof vi.fn>;
  getCapabilitiesMock: ReturnType<typeof vi.fn>;
  getStoredModelMock: ReturnType<typeof vi.fn>;
} {
  const processPromptMock = vi.fn().mockResolvedValue(true);
  const downloadMock = vi.fn().mockResolvedValue({
    buffer: Buffer.from("file content here"),
    filePath: "documents/test.txt",
  });
  const getCapabilitiesMock = vi.fn().mockResolvedValue({
    tools: true,
    input: ["text", "image", "pdf"],
    output: ["text"],
  });
  const getStoredModelMock = vi.fn().mockReturnValue({
    providerID: "test-provider",
    modelID: "test-model",
  });

  const deps: DocumentHandlerDeps = {
    bot: {} as DocumentHandlerDeps["bot"],
    ensureEventSubscription: vi.fn().mockResolvedValue(undefined),
    downloadFile: downloadMock,
    getModelCapabilities: getCapabilitiesMock,
    getStoredModel: getStoredModelMock,
    processPrompt: processPromptMock,
    ...overrides,
  };

  return { deps, processPromptMock, downloadMock, getCapabilitiesMock, getStoredModelMock };
}

describe("bot/handlers/document", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    config.pdf.fallbackModel = { ...TEST_PDF_FALLBACK_MODEL };
    config.files.uploadStorage = "project";
    projectDirectory = await mkdtemp(path.join(os.tmpdir(), "document-upload-"));
    getCurrentProjectMock.mockReturnValue({
      id: "project-id",
      worktree: projectDirectory,
      name: "project",
      serverId: "default",
    });
  });

  afterEach(async () => {
    await rm(projectDirectory, { recursive: true, force: true });
  });

  beforeEach(() => {
    loadServerRegistryMock.mockResolvedValue({
      getServer: () => LOCAL_SERVER,
      getDefaultServer: () => LOCAL_SERVER,
    });
  });

  describe("text files", () => {
    it("downloads and sends text file content as prompt", async () => {
      const { ctx, replyMock } = createDocumentContext();
      const { deps, processPromptMock, downloadMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.file_downloading"));
      expect(downloadMock).toHaveBeenCalled();
      expect(processPromptMock).toHaveBeenCalledWith(
        ctx,
        "--- Content of test.txt ---\nfile content here\n--- End of file ---\n\n",
        deps,
      );
    });

    describe("saved copy (bot storage mode)", () => {
      const SAVED = {
        absolutePath: "/bot/.telegram-uploads/proj-1234abcd/20261223-120000-test.txt",
        relativePath: ".telegram-uploads/proj-1234abcd/20261223-120000-test.txt",
        size: 17,
      };

      it("saves a copy and adds its path inside the file block", async () => {
        config.files.uploadStorage = "bot";
        const saveUploadMock = vi.fn().mockResolvedValue(SAVED);
        const { ctx } = createDocumentContext();
        const { deps, processPromptMock } = createDocumentDeps({ saveUpload: saveUploadMock });

        await handleDocumentMessage(ctx, deps);

        expect(saveUploadMock).toHaveBeenCalledWith({
          projectDirectory,
          buffer: Buffer.from("file content here"),
          originalName: "test.txt",
        });
        expect(processPromptMock).toHaveBeenCalledWith(
          ctx,
          `--- Content of test.txt ---\nSaved at: ${SAVED.absolutePath}\nfile content here\n--- End of file ---\n\n`,
          deps,
        );
      });

      it("does not save in project storage mode", async () => {
        config.files.uploadStorage = "project";
        const saveUploadMock = vi.fn();
        const { ctx } = createDocumentContext();
        const { deps, processPromptMock } = createDocumentDeps({ saveUpload: saveUploadMock });

        await handleDocumentMessage(ctx, deps);

        expect(saveUploadMock).not.toHaveBeenCalled();
        expect(processPromptMock).toHaveBeenCalledWith(
          ctx,
          "--- Content of test.txt ---\nfile content here\n--- End of file ---\n\n",
          deps,
        );
      });

      it("keeps the plain prompt when there is no project", async () => {
        config.files.uploadStorage = "bot";
        getCurrentProjectMock.mockReturnValue(undefined);
        const saveUploadMock = vi.fn();
        const { ctx } = createDocumentContext();
        const { deps, processPromptMock } = createDocumentDeps({ saveUpload: saveUploadMock });

        await handleDocumentMessage(ctx, deps);

        expect(saveUploadMock).not.toHaveBeenCalled();
        expect(processPromptMock).toHaveBeenCalledWith(
          ctx,
          "--- Content of test.txt ---\nfile content here\n--- End of file ---\n\n",
          deps,
        );
      });

      it("keeps the plain prompt when the project worktree is empty", async () => {
        config.files.uploadStorage = "bot";
        getCurrentProjectMock.mockReturnValue({
          id: "project-id",
          worktree: "   ",
          name: "project",
          serverId: "default",
        });
        const saveUploadMock = vi.fn();
        const { ctx } = createDocumentContext();
        const { deps, processPromptMock } = createDocumentDeps({ saveUpload: saveUploadMock });

        await handleDocumentMessage(ctx, deps);

        expect(saveUploadMock).not.toHaveBeenCalled();
        expect(processPromptMock).toHaveBeenCalledWith(
          ctx,
          "--- Content of test.txt ---\nfile content here\n--- End of file ---\n\n",
          deps,
        );
      });

      it("keeps the plain prompt when the project is on a remote server", async () => {
        config.files.uploadStorage = "bot";
        const remote = { ...LOCAL_SERVER, id: "remote", api: { ...LOCAL_SERVER.api, url: "http://10.0.0.5:4096" } };
        loadServerRegistryMock.mockResolvedValue({
          getServer: () => remote,
          getDefaultServer: () => remote,
        });
        const saveUploadMock = vi.fn();
        const { ctx } = createDocumentContext();
        const { deps, processPromptMock } = createDocumentDeps({ saveUpload: saveUploadMock });

        await handleDocumentMessage(ctx, deps);

        expect(saveUploadMock).not.toHaveBeenCalled();
        expect(processPromptMock).toHaveBeenCalledWith(
          ctx,
          "--- Content of test.txt ---\nfile content here\n--- End of file ---\n\n",
          deps,
        );
      });

      it("still sends the prompt when saving fails", async () => {
        config.files.uploadStorage = "bot";
        const saveUploadMock = vi.fn().mockRejectedValue(new Error("disk full"));
        const { ctx, replyMock } = createDocumentContext();
        const { deps, processPromptMock } = createDocumentDeps({ saveUpload: saveUploadMock });

        await handleDocumentMessage(ctx, deps);

        expect(replyMock).not.toHaveBeenCalledWith(t("bot.file_download_error"));
        expect(processPromptMock).toHaveBeenCalledWith(
          ctx,
          "--- Content of test.txt ---\nfile content here\n--- End of file ---\n\n",
          deps,
        );
      });
    });

    it("passes a large text document to the prompt path in full even when previous stream finalization fails (D11)", async () => {
      // The large document must reach processUserPrompt in one piece. The previous stream
      // finalization failure is absorbed inside processUserPrompt (see prompt.test.ts), so the
      // document handler itself must not swallow or truncate the prompt text.
      const largeText = "patch line\n".repeat(9000);
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "doc-file-id",
          file_unique_id: "unique-id",
          file_name: "kit-0.3.0-from-0.2.0.patch",
          mime_type: "text/plain",
          file_size: largeText.length,
        },
        caption: "Review this patch",
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps();
      downloadMock.mockResolvedValue({ buffer: Buffer.from(largeText), filePath: "documents/kit.patch" });

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.file_downloading"));
      expect(processPromptMock).toHaveBeenCalledTimes(1);
      const [, promptText] = processPromptMock.mock.calls[0] as [unknown, string];
      expect(promptText).toContain(largeText);
      expect(promptText).toMatch(/Review this patch$/);
    });

    it("includes caption in prompt after file content", async () => {
      const { ctx } = createDocumentContext({ caption: "Please review this file" });
      const { deps, processPromptMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(processPromptMock).toHaveBeenCalledWith(
        ctx,
        expect.stringContaining("Please review this file"),
        deps,
      );
    });

    it("saves text file larger than limit to the project and passes its path", async () => {
      const { ctx } = createDocumentContext({
        document: {
          file_id: "doc-file-id",
          file_unique_id: "unique-id",
          file_name: "large.txt",
          mime_type: "text/plain",
          file_size: 200 * 1024, // 200KB
        },
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(downloadMock).toHaveBeenCalled();
      expect(processPromptMock).toHaveBeenCalledWith(
        ctx,
        expect.stringContaining(`Saved at: ${path.join(projectDirectory, ".telegram-uploads")}`),
        deps,
      );
      const saved = await readdir(path.join(projectDirectory, ".telegram-uploads"));
      expect(saved).toContain(".gitignore");
      expect(saved.some((name) => name.endsWith("-large.txt"))).toBe(true);
    });

    it("accepts application/json as text file", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "doc-file-id",
          file_unique_id: "unique-id",
          file_name: "config.json",
          mime_type: "application/json",
          file_size: 500,
        },
      });
      const { deps, processPromptMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.file_downloading"));
      expect(processPromptMock).toHaveBeenCalled();
    });

    it("accepts application/xml as text file", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "doc-file-id",
          file_unique_id: "unique-id",
          file_name: "data.xml",
          mime_type: "application/xml",
          file_size: 500,
        },
      });
      const { deps, processPromptMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.file_downloading"));
      expect(processPromptMock).toHaveBeenCalled();
    });

    it("accepts application/javascript as text file", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "doc-file-id",
          file_unique_id: "unique-id",
          file_name: "script.js",
          mime_type: "application/javascript",
          file_size: 500,
        },
      });
      const { deps, processPromptMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.file_downloading"));
      expect(processPromptMock).toHaveBeenCalled();
    });
  });

  describe("PDF files", () => {
    it("downloads and sends PDF when model supports it", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
      });
      const { deps, processPromptMock, downloadMock, getCapabilitiesMock, getStoredModelMock } =
        createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(getStoredModelMock).toHaveBeenCalledWith(expect.any(String));
      expect(getCapabilitiesMock).toHaveBeenCalledWith("test-provider", "test-model", scopedClient);
      expect(replyMock).toHaveBeenCalledWith(t("bot.file_downloading"));
      expect(downloadMock).toHaveBeenCalled();
      expect(processPromptMock).toHaveBeenCalledWith(ctx, "", deps, [
        expect.objectContaining({
          mime: "application/pdf",
          filename: "document.pdf",
          url: expect.stringMatching(/^data:application\/pdf;base64,/),
        }),
      ]);
    });

    it("shows error when model does not support PDF", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
      });
      const { deps, processPromptMock } = createDocumentDeps({
        getModelCapabilities: vi.fn().mockResolvedValue({
          tools: true,
          input: ["text"],
          output: ["text"],
        }),
      });

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.model_no_pdf"));
      expect(processPromptMock).not.toHaveBeenCalled();
    });

    it("sends caption-only when model does not support PDF but caption exists", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
        caption: "Summarize this document",
      });
      const { deps, processPromptMock } = createDocumentDeps({
        getModelCapabilities: vi.fn().mockResolvedValue({
          tools: true,
          input: ["text"],
          output: ["text"],
        }),
      });

      await handleDocumentMessage(ctx, deps);

      expect(processPromptMock).toHaveBeenCalledWith(ctx, "Summarize this document", deps);
    });

    it("reads PDF with the fallback model for this prompt when the current model lacks PDF support", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
        caption: "Summarize",
      });
      const getCapabilitiesMock = vi
        .fn()
        .mockResolvedValueOnce({ tools: true, input: ["text"], output: ["text"] })
        .mockResolvedValueOnce({ tools: true, input: ["text", "pdf"], output: ["text"] });
      const { deps, processPromptMock } = createDocumentDeps({
        getModelCapabilities: getCapabilitiesMock,
      });

      await handleDocumentMessage(ctx, deps);

      expect(getCapabilitiesMock).toHaveBeenNthCalledWith(
        2,
        "opencode",
        "muse-spark-1.3-contributor-free",
        scopedClient,
      );
      expect(replyMock).toHaveBeenCalledWith(
        t("bot.pdf_model_fallback", { model: "opencode/muse-spark-1.3-contributor-free" }),
      );
      expect(replyMock).not.toHaveBeenCalledWith(t("bot.model_no_pdf"));
      expect(processPromptMock).toHaveBeenCalledWith(
        ctx,
        "Summarize",
        deps,
        [expect.objectContaining({ mime: "application/pdf", filename: "document.pdf" })],
        { modelOverride: { providerID: "opencode", modelID: "muse-spark-1.3-contributor-free" } },
      );
    });

    it("keeps the no-PDF message when the fallback model also lacks PDF support", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
      });
      const getCapabilitiesMock = vi.fn().mockResolvedValue({
        tools: true,
        input: ["text"],
        output: ["text"],
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps({
        getModelCapabilities: getCapabilitiesMock,
      });

      await handleDocumentMessage(ctx, deps);

      expect(getCapabilitiesMock).toHaveBeenCalledTimes(2);
      expect(replyMock).toHaveBeenCalledWith(t("bot.model_no_pdf"));
      expect(replyMock).not.toHaveBeenCalledWith(expect.stringContaining("📄"));
      expect(downloadMock).not.toHaveBeenCalled();
      expect(processPromptMock).not.toHaveBeenCalled();
    });

    it("shows the no-PDF message without trying a fallback when fallback is disabled", async () => {
      config.pdf.fallbackModel = null;
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
      });
      const getCapabilitiesMock = vi.fn().mockResolvedValue({
        tools: true,
        input: ["text"],
        output: ["text"],
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps({
        getModelCapabilities: getCapabilitiesMock,
      });

      await handleDocumentMessage(ctx, deps);

      expect(getCapabilitiesMock).toHaveBeenCalledTimes(1);
      expect(replyMock).toHaveBeenCalledWith(t("bot.model_no_pdf"));
      expect(replyMock).not.toHaveBeenCalledWith(expect.stringContaining("📄"));
      expect(downloadMock).not.toHaveBeenCalled();
      expect(processPromptMock).not.toHaveBeenCalled();
    });

    it("does not send the fallback notice when the prompt was not submitted", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "pdf-file-id",
          file_unique_id: "pdf-unique-id",
          file_name: "document.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
      });
      const getCapabilitiesMock = vi
        .fn()
        .mockResolvedValueOnce({ tools: true, input: ["text"], output: ["text"] })
        .mockResolvedValueOnce({ tools: true, input: ["text", "pdf"], output: ["text"] });
      const { deps, processPromptMock } = createDocumentDeps({
        getModelCapabilities: getCapabilitiesMock,
      });
      processPromptMock.mockResolvedValue(false);

      await handleDocumentMessage(ctx, deps);

      expect(processPromptMock).toHaveBeenCalledTimes(1);
      expect(replyMock).not.toHaveBeenCalledWith(expect.stringContaining("📄"));
    });
  });

  describe("unsupported file types", () => {
    it("uploads archives and passes the saved path to the agent", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "zip-file-id",
          file_unique_id: "zip-unique-id",
          file_name: "archive.zip",
          mime_type: "application/zip",
          file_size: 5000,
        },
        caption: "Unpack and review",
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_saving", { name: "archive.zip" }));
      expect(downloadMock).toHaveBeenCalledWith(ctx.api, "zip-file-id");
      expect(processPromptMock).toHaveBeenCalledWith(
        ctx,
        expect.stringMatching(
          /^\[Telegram upload\] The user sent a file: archive\.zip \(application\/zip, 17B\)\. Saved at: .*-archive\.zip\nUnpack and review$/,
        ),
        deps,
      );
    });

    it("uploads image files sent as documents", async () => {
      const { ctx } = createDocumentContext({
        document: {
          file_id: "image-file-id",
          file_unique_id: "image-unique-id",
          file_name: "photo.png",
          mime_type: "image/png",
          file_size: 5000,
        },
      });
      const { deps, processPromptMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(processPromptMock).toHaveBeenCalledWith(
        ctx,
        expect.stringContaining("No message was attached"),
        deps,
      );
    });
  });

  describe("upload limits and failures", () => {
    it("replies with the size limit when the file exceeds 20 MB", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "big-file-id",
          file_unique_id: "big-unique-id",
          file_name: "movie.mkv",
          mime_type: "video/x-matroska",
          file_size: 25 * 1024 * 1024,
        },
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_too_large", { maxSizeMb: "20" }));
      expect(downloadMock).not.toHaveBeenCalled();
      expect(processPromptMock).not.toHaveBeenCalled();
    });

    it("replies with the no-project message when the project folder is missing", async () => {
      getCurrentProjectMock.mockReturnValue({
        id: "project-id",
        worktree: path.join(projectDirectory, "missing"),
        name: "project",
        serverId: "default",
      });
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "zip-file-id",
          file_unique_id: "zip-unique-id",
          file_name: "archive.zip",
          mime_type: "application/zip",
          file_size: 5000,
        },
      });
      const { deps, processPromptMock, downloadMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_no_project"));
      expect(downloadMock).not.toHaveBeenCalled();
      expect(processPromptMock).not.toHaveBeenCalled();
    });

    it("replies with the upload error when saving fails", async () => {
      const { ctx, replyMock } = createDocumentContext({
        document: {
          file_id: "zip-file-id",
          file_unique_id: "zip-unique-id",
          file_name: "archive.zip",
          mime_type: "application/zip",
          file_size: 5000,
        },
      });
      const { deps, processPromptMock } = createDocumentDeps({
        downloadFile: vi.fn().mockRejectedValue(new Error("Network error")),
      });

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.upload_error"));
      expect(processPromptMock).not.toHaveBeenCalled();
    });
  });

  describe("error handling", () => {
    it("shows download error when file download fails", async () => {
      const { ctx, replyMock } = createDocumentContext();
      const { deps } = createDocumentDeps({
        downloadFile: vi.fn().mockRejectedValue(new Error("Network error")),
      });

      await handleDocumentMessage(ctx, deps);

      expect(replyMock).toHaveBeenCalledWith(t("bot.file_download_error"));
    });
  });

  describe("missing document", () => {
    it("returns early when no document in message", async () => {
      const ctx = { chat: { id: 777 }, message: {} } as unknown as Context;
      const { deps, processPromptMock } = createDocumentDeps();

      await handleDocumentMessage(ctx, deps);

      expect(processPromptMock).not.toHaveBeenCalled();
    });
  });
});
