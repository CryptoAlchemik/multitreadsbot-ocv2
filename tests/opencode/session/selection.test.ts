import { describe, expect, it, vi } from "vitest";
import { applySessionSelection } from "../../../src/opencode/session/selection.js";
import type { OpenCodeClientV2 } from "../../../src/opencode/client.js";

function createClient(session: {
  agent?: string;
  model?: { id: string; providerID: string; variant?: string };
}) {
  const getMock = vi.fn().mockResolvedValue(session);
  const switchAgentMock = vi.fn().mockResolvedValue(undefined);
  const switchModelMock = vi.fn().mockResolvedValue(undefined);
  const client = {
    session: { get: getMock, switchAgent: switchAgentMock, switchModel: switchModelMock },
  } as unknown as OpenCodeClientV2;
  return { client, switchAgentMock, switchModelMock };
}

describe("opencode/session/selection", () => {
  it("skips switching when agent and model already match", async () => {
    const { client, switchAgentMock, switchModelMock } = createClient({
      agent: "build",
      model: { id: "gpt-5", providerID: "openai" },
    });

    await applySessionSelection(client, "s1", {
      agent: "build",
      providerID: "openai",
      modelID: "gpt-5",
      variant: "default",
    });

    expect(switchAgentMock).not.toHaveBeenCalled();
    expect(switchModelMock).not.toHaveBeenCalled();
  });

  it("switches agent and model with variant when they differ", async () => {
    const { client, switchAgentMock, switchModelMock } = createClient({ agent: "build" });

    await applySessionSelection(client, "s1", {
      agent: "plan",
      providerID: "openai",
      modelID: "gpt-5",
      variant: "high",
    });

    expect(switchAgentMock).toHaveBeenCalledWith({ sessionID: "s1", agent: "plan" });
    expect(switchModelMock).toHaveBeenCalledWith({
      sessionID: "s1",
      model: { id: "gpt-5", providerID: "openai", variant: "high" },
    });
  });

  it("propagates switch failures so the prompt is not sent with the wrong model", async () => {
    const { client, switchModelMock } = createClient({});
    switchModelMock.mockRejectedValueOnce(new Error("unknown model"));

    await expect(
      applySessionSelection(client, "s1", { providerID: "openai", modelID: "missing" }),
    ).rejects.toThrow("unknown model");
  });
});
