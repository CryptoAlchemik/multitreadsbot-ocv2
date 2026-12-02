import { describe, expect, it, vi } from "vitest";
import {
  editBotText,
  getUndeliveredChunkIndexes,
  sendBotRenderedPart,
  sendBotText,
} from "../../../src/bot/utils/telegram-text.js";

describe("bot/utils/telegram-text", () => {
  it("returns only chunk indexes without a confirmed Telegram message ID", () => {
    // Given: a delivery with a confirmed first chunk and an unconfirmed second chunk.
    // When: pending indexes are calculated for the rendered parts.
    const pending = getUndeliveredChunkIndexes([501], 2);

    // Then: recovery skips the already acknowledged first chunk.
    expect(pending).toEqual([1]);
  });

  it("retries chunks whose accepted Telegram response was not checkpointed", () => {
    expect(getUndeliveredChunkIndexes([501, 0], 3)).toEqual([1, 2]);
  });

  it("sends raw text by default", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);

    await sendBotText({
      api: { sendMessage },
      chatId: 123,
      text: "hello",
      options: { disable_notification: true },
    });

    expect(sendMessage).toHaveBeenCalledWith(123, "hello", {
      disable_notification: true,
    });
  });

  it("returns the Telegram message response for rendered delivery correlation", async () => {
    // Given: Telegram acknowledges a rendered assistant chunk.
    const response = { message_id: 731 };
    const sendMessage = vi.fn().mockResolvedValue(response);
    // When: the shared rendered-part sender completes.
    const sent = await sendBotRenderedPart({
      api: { sendMessage },
      chatId: 123,
      part: { text: "hello", fallbackText: "hello", source: "plain" },
    });
    // Then: the API response ID is available for durable correlation.
    expect(sent.message_id).toBe(731);
  });

  it("does not send an entities fallback after an explicit Telegram error", async () => {
    // Given: an entity-based send fails at the Telegram API boundary.
    const sendMessage = vi.fn().mockRejectedValue(new Error("network timeout"));
    // When: the rendered part sender handles the failure.
    await expect(sendBotRenderedPart({
      api: { sendMessage },
      chatId: 123,
      part: {
        text: "hello",
        fallbackText: "hello",
        source: "entities",
        entities: [{ type: "bold", offset: 0, length: 5 }],
      },
    })).rejects.toThrow("network timeout");
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("sends markdown_v2 text with markdown parse mode", async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);

    await sendBotText({
      api: { sendMessage },
      chatId: 123,
      text: "*hello*",
      format: "markdown_v2",
    });

    expect(sendMessage).toHaveBeenCalledWith(123, "*hello*", {
      parse_mode: "MarkdownV2",
    });
  });

  it("uses raw fallback text when markdown parse fails", async () => {
    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Bad Request: can't parse entities: Character '.' is reserved"),
      )
      .mockRejectedValueOnce(new Error("Bad Request: can't parse entities: unsupported start tag"))
      .mockResolvedValueOnce(undefined);

    await sendBotText({
      api: { sendMessage },
      chatId: 100,
      text: "Build succeeded.",
      rawFallbackText: "Build succeeded.",
      format: "markdown_v2",
    });

    expect(sendMessage).toHaveBeenCalledTimes(3);
    expect(sendMessage).toHaveBeenNthCalledWith(3, 100, "Build succeeded.", undefined);
  });

  it("edits raw text by default", async () => {
    const editMessageText = vi.fn().mockResolvedValue(undefined);

    await editBotText({
      api: { editMessageText },
      chatId: 321,
      messageId: 9,
      text: "hello",
    });

    expect(editMessageText).toHaveBeenCalledWith(321, 9, "hello", undefined);
  });
});
