import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import {
  handleDocumentMessage,
  type DocumentHandlerDeps,
} from "../../../src/bot/handlers/document.js";
import { t } from "../../../src/i18n/index.js";
import { config } from "../../../src/config.js";

const TEST_PDF_FALLBACK_MODEL = { providerID: "opencode", modelID: "muse-spark-1.3-contributor-free" };

const { getClientForScopeMock, scopedClient } = vi.hoisted(() => {
  const scopedClient = { id: "scoped-client" };
  return {
    scopedClient,
    getClientForScopeMock: vi.fn(async () => ({ serverId: "default", client: scopedClient })),
  };
});

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: getClientForScopeMock,
}));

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
  beforeEach(() => {
    vi.restoreAllMocks();
    config.pdf.fallbackModel = { ...TEST_PDF_FALLBACK_MODEL };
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

    it("rejects text file larger than limit", async () => {
      const { ctx, replyMock } = createDocumentContext({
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

      expect(replyMock).toHaveBeenCalledWith(t("bot.text_file_too_large", { maxSizeKb: "100" }));
      expect(downloadMock).not.toHaveBeenCalled();
      expect(processPromptMock).not.toHaveBeenCalled();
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
    it("ignores unsupported MIME types silently", async () => {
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

      expect(replyMock).not.toHaveBeenCalled();
      expect(downloadMock).not.toHaveBeenCalled();
      expect(processPromptMock).not.toHaveBeenCalled();
    });

    it("ignores image files", async () => {
      const { ctx, replyMock } = createDocumentContext({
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

      expect(replyMock).not.toHaveBeenCalled();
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
