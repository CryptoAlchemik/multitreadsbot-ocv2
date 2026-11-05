import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateSessionRouteBinding } from "../../src/session/route-validator.js";
import * as topicManager from "../../src/topic/manager.js";
import * as clientScope from "../../src/server/client-scope.js";
import type { ServerConfig } from "../../src/server/types.js";
import type { OpenCodeClient } from "../../src/server/client-scope.js";

describe("validateSessionRouteBinding", () => {
  const baseParams = {
    serverId: "srv-default",
    sessionId: "ses-12345",
    capturedChatId: 100,
    capturedThreadId: 200,
    callbackChatId: 100,
    callbackThreadId: 200,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns ok: true when binding and session existence both match", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue({
      scopeKey: "group:100:200",
      chatId: 100,
      threadId: 200,
    });

    vi.spyOn(clientScope, "getClientForServer").mockResolvedValue({
      serverId: "srv-default",
      server: {} as unknown as ServerConfig,
      client: {
        session: {
          get: vi.fn().mockResolvedValue({ id: "ses-12345" }),
        },
      } as unknown as OpenCodeClient,
    });

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: true });
  });

  it("returns route_transferred when callback chat or thread differs from captured", async () => {
    const result = await validateSessionRouteBinding({
      ...baseParams,
      callbackChatId: 999,
    });
    expect(result).toEqual({ ok: false, reason: "route_transferred" });

    const result2 = await validateSessionRouteBinding({
      ...baseParams,
      callbackThreadId: 999,
    });
    expect(result2).toEqual({ ok: false, reason: "route_transferred" });
  });

  it("returns route_binding_missing when getSessionRouteTarget returns null", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue(null);

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: false, reason: "route_binding_missing" });
  });

  it("returns route_transferred when getSessionRouteTarget returns a different chat or thread", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue({
      scopeKey: "group:100:300",
      chatId: 100,
      threadId: 300, // differs from 200
    });

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: false, reason: "route_transferred" });
  });

  it("returns route_unavailable when getClientForServer fails", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue({
      scopeKey: "group:100:200",
      chatId: 100,
      threadId: 200,
    });

    vi.spyOn(clientScope, "getClientForServer").mockRejectedValue(new Error("Server not found"));

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: false, reason: "route_unavailable" });
  });

  it("returns route_unavailable when client.session.get throws", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue({
      scopeKey: "group:100:200",
      chatId: 100,
      threadId: 200,
    });

    vi.spyOn(clientScope, "getClientForServer").mockResolvedValue({
      serverId: "srv-default",
      server: {} as unknown as ServerConfig,
      client: {
        session: {
          get: vi.fn().mockRejectedValue(new Error("Session not found")),
        },
      } as unknown as OpenCodeClient,
    });

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: false, reason: "route_unavailable" });
  });

  it("returns route_stale when returned session id does not match", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue({
      scopeKey: "group:100:200",
      chatId: 100,
      threadId: 200,
    });

    vi.spyOn(clientScope, "getClientForServer").mockResolvedValue({
      serverId: "srv-default",
      server: {} as unknown as ServerConfig,
      client: {
        session: {
          get: vi.fn().mockResolvedValue({ id: "ses-different" }),
        },
      } as unknown as OpenCodeClient,
    });

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: false, reason: "route_stale" });
  });

  it("proves client.session.get succeeding alone does NOT pass when route binding is missing", async () => {
    vi.spyOn(topicManager, "getSessionRouteTarget").mockReturnValue(null);

    const getSpy = vi.fn().mockResolvedValue({ id: "ses-12345" });
    vi.spyOn(clientScope, "getClientForServer").mockResolvedValue({
      serverId: "srv-default",
      server: {} as unknown as ServerConfig,
      client: { session: { get: getSpy } } as unknown as OpenCodeClient,
    });

    const result = await validateSessionRouteBinding(baseParams);
    expect(result).toEqual({ ok: false, reason: "route_binding_missing" });
    expect(getSpy).not.toHaveBeenCalled();
  });
});
