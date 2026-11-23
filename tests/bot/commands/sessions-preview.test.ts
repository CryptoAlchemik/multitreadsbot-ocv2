import { describe, expect, it, vi } from "vitest";
import { sendSessionPreview } from "../../../src/bot/commands/sessions-preview.js";

describe("sendSessionPreview", () => {
  it("edits the requested message using the session's latest assistant response", async () => {
    const messageList = vi.fn().mockResolvedValue({ data: [
      { type: "assistant", content: [{ type: "text", text: "Answer" }], time: { created: 1 } },
    ] });
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
    };
    const client = { message: { list: messageList } };

    await sendSessionPreview({
      api: api as never,
      chatId: 10,
      threadId: 20,
      messageId: 30,
      sessionId: "session-1",
      directory: "/repo",
      client: client as never,
    });

    expect(messageList).toHaveBeenCalledTimes(1);
    expect(api.editMessageText).toHaveBeenCalledWith(10, 30, expect.stringContaining("Answer"));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});
