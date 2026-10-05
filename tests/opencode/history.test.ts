import { describe, expect, it } from "vitest";
import { extractTextFromMessage, loadSessionHistoryItems } from "../../src/session/history.js";

describe("session history", () => {
  it("extracts visible text from a V2 assistant message", () => {
    // Given a V2 assistant message with text and non-visible reasoning content.
    const message = {
      id: "msg-1",
      time: { created: 1 },
      type: "assistant",
      agent: "build",
      model: { providerID: "openai", modelID: "gpt-5" },
      content: [
        { type: "text", text: "Hello" },
        { type: "reasoning", text: "thinking" },
      ],
    };

    // When its visible text is extracted.
    const text = extractTextFromMessage(message);

    // Then only assistant text content is returned.
    expect(text).toBe("Hello");
  });

  it("loads visible V2 messages from message.list", async () => {
    // Given a V2 client returning user and assistant messages.
    const list = async () => ({
      data: [
        { id: "user-1", time: { created: 1 }, type: "user" as const, text: "Request" },
        {
          id: "assistant-1",
          time: { created: 2 },
          type: "assistant" as const,
          agent: "build",
          model: { providerID: "openai", modelID: "gpt-5" },
          content: [{ type: "text" as const, text: "Response" }],
        },
      ],
      cursor: {},
    });

    // When history is loaded.
    const items = await loadSessionHistoryItems("session-1", "/repo", undefined, {
      message: { list },
    } as never);

    // Then the V2 message payload is transformed into visible history.
    expect(items).toEqual([
      { role: "assistant", text: "Response", created: 2 },
      { role: "user", text: "Request", created: 1 },
    ]);
  });
});
