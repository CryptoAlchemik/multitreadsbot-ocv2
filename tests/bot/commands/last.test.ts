import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { lastCommand, lastUserCommand } from "../../../src/bot/commands/last.js";
import { resetLastCommandCursors } from "../../../src/bot/commands/last-cursors.js";
import { t } from "../../../src/i18n/index.js";
import { questionManager } from "../../../src/question/manager.js";

const mocked = vi.hoisted(() => ({
  getCurrentProjectMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  sessionMessagesMock: vi.fn(),
  remoteSessionMessagesMock: vi.fn(),
  getClientForServerMock: vi.fn(),
  showCurrentQuestionMock: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: mocked.getCurrentSessionMock,
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      messages: mocked.sessionMessagesMock,
    },
  },
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../../src/bot/handlers/question.js", () => ({
  showCurrentQuestion: mocked.showCurrentQuestionMock,
}));

describe("bot/commands/last", () => {
  beforeEach(() => {
    questionManager.clear();
    resetLastCommandCursors();
    mocked.getCurrentProjectMock.mockReset();
    mocked.getCurrentSessionMock.mockReset();
    mocked.sessionMessagesMock.mockReset();
    mocked.remoteSessionMessagesMock.mockReset();
    mocked.getClientForServerMock.mockReset();
    mocked.showCurrentQuestionMock.mockReset();

    mocked.getCurrentProjectMock.mockReturnValue({ id: "project-1", worktree: "/repo" });
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo",
      serverId: "default",
    });
    mocked.sessionMessagesMock.mockResolvedValue({
      data: [
        {
          info: { role: "assistant", time: { created: 2 } },
          parts: [{ type: "text", text: "Latest agent reply" }],
        },
      ],
      error: null,
    });
    mocked.remoteSessionMessagesMock.mockResolvedValue({
      data: [
        {
          info: { role: "assistant", time: { created: 2 } },
          parts: [{ type: "text", text: "Remote agent reply" }],
        },
      ],
      error: null,
    });
    mocked.getClientForServerMock.mockImplementation((serverId: string) => ({
      serverId,
      server: {
        name: serverId === "default" ? "Local" : "Remote",
      },
      client: {
        session: {
          messages: serverId === "default" ? mocked.sessionMessagesMock : mocked.remoteSessionMessagesMock,
        },
      },
    }));
  });

  it("shows one tail window of the latest assistant reply with the related user request", async () => {
    const latestReply = `${"A".repeat(2600)}${"B".repeat(2600)}`;
    mocked.sessionMessagesMock.mockResolvedValueOnce({
      data: [
        {
          info: { role: "user", time: { created: 1 } },
          parts: [{ type: "text", text: "Build the feature" }],
        },
        {
          info: { role: "assistant", time: { created: 2 } },
          parts: [{ type: "text", text: latestReply }],
        },
      ],
      error: null,
    });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/last", message_thread_id: 22 },
      reply: replyMock,
    } as unknown as Context;

    await lastCommand(ctx as never);

    expect(mocked.sessionMessagesMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      directory: "/repo",
    });
    const [[message, options]] = replyMock.mock.calls;
    expect(options).toEqual({ message_thread_id: 22 });
    expect(message).toContain(t("last.assistant_fragment_title"));
    expect(message).toContain("Build the feature");
    expect(message).toContain("B".repeat(1200));
    expect(message.length).toBeLessThanOrEqual(4096);
  });

  it("moves assistant windows upward before switching to the previous assistant reply", async () => {
    const latestReply = `${"A".repeat(2600)}${"B".repeat(2600)}`;
    mocked.sessionMessagesMock.mockResolvedValue({
      data: [
        {
          info: { role: "user", time: { created: 1 } },
          parts: [{ type: "text", text: "Older request" }],
        },
        {
          info: { role: "assistant", time: { created: 2 } },
          parts: [{ type: "text", text: "Older assistant reply" }],
        },
        {
          info: { role: "user", time: { created: 3 } },
          parts: [{ type: "text", text: "Latest request" }],
        },
        {
          info: { role: "assistant", time: { created: 4 } },
          parts: [{ type: "text", text: latestReply }],
        },
      ],
      error: null,
    });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/last", message_thread_id: 22 },
      reply: replyMock,
    } as unknown as Context;

    await lastCommand(ctx as never);
    await lastCommand(ctx as never);
    await lastCommand(ctx as never);

    expect(replyMock.mock.calls[0]?.[0]).toContain("B".repeat(1200));
    expect(replyMock.mock.calls[1]?.[0]).toContain("A".repeat(800));
    expect(replyMock.mock.calls[2]?.[0]).toContain("Older assistant reply");
    expect(replyMock.mock.calls[2]?.[0]).toContain("Older request");
  });

  it("scrolls user message windows from start to end", async () => {
    const latestUserMessage = `${"X".repeat(3800)}${"Y".repeat(1000)}`;
    mocked.sessionMessagesMock.mockResolvedValue({
      data: [
        {
          info: { role: "user", time: { created: 1 } },
          parts: [{ type: "text", text: "Older user message" }],
        },
        {
          info: { role: "user", time: { created: 2 } },
          parts: [{ type: "text", text: latestUserMessage }],
        },
      ],
      error: null,
    });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/last_u", message_thread_id: 22 },
      reply: replyMock,
    } as unknown as Context;

    await lastUserCommand(ctx as never);
    await lastUserCommand(ctx as never);
    await lastUserCommand(ctx as never);

    expect(replyMock.mock.calls[0]?.[0]).toContain("X".repeat(1200));
    expect(replyMock.mock.calls[0]?.[0]).not.toContain("Y".repeat(800));
    expect(replyMock.mock.calls[1]?.[0]).toContain("Y".repeat(500));
    expect(replyMock.mock.calls[2]?.[0]).toContain("Older user message");
  });

  it("returns an empty state when there are no visible messages", async () => {
    mocked.sessionMessagesMock.mockResolvedValue({ data: [], error: null });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: 42, type: "private" },
      message: { text: "/last" },
      reply: replyMock,
    } as unknown as Context;

    await lastCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledWith(t("last.empty"), {});
  });

  it("uses the session directory instead of the current project worktree", async () => {
    mocked.getCurrentProjectMock.mockReturnValue({ id: "project-1", worktree: "/other-repo" });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: 42, type: "private" },
      message: { text: "/last" },
      reply: replyMock,
    } as unknown as Context;

    await lastCommand(ctx as never);

    expect(mocked.sessionMessagesMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      directory: "/repo",
    });
  });

  it("loads last messages from the remote session server", async () => {
    // Given the current topic is bound to a session on a non-default server.
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "remote-session-1",
      title: "Remote Session",
      directory: "/repo",
      serverId: "prod",
    });
    mocked.sessionMessagesMock.mockResolvedValueOnce({ data: [], error: null });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/last", message_thread_id: 493 },
      reply: replyMock,
    } as unknown as Context;

    // When /last is executed in that remote topic.
    await lastCommand(ctx as never);

    // Then history is fetched from the session's server and the response stays in the topic.
    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("prod");
    expect(mocked.remoteSessionMessagesMock).toHaveBeenCalledWith({
      sessionID: "remote-session-1",
      directory: "/repo",
    });
    expect(mocked.sessionMessagesMock).not.toHaveBeenCalled();
    expect(replyMock.mock.calls[0]?.[0]).toContain("Remote agent reply");
    expect(replyMock.mock.calls[0]?.[1]).toEqual({ message_thread_id: 493 });
  });

  it("keeps fetch errors in the active thread", async () => {
    mocked.getCurrentProjectMock.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/last", message_thread_id: 22 },
      reply: replyMock,
    } as unknown as Context;

    await lastCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledWith(t("last.fetch_error"), { message_thread_id: 22 });
  });

  it("re-shows the active question when it was dismissed", async () => {
    questionManager.startQuestions(
      [
        {
          header: "Q1",
          question: "Pick one",
          options: [{ label: "Yes", description: "accept" }],
        },
      ],
      "req-1",
      "-100:22",
    );
    questionManager.clearActiveMessage("-100:22");

    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      api: {},
      message: { text: "/last", message_thread_id: 22 },
      reply: replyMock,
    } as unknown as Context;

    await lastCommand(ctx as never);

    expect(mocked.showCurrentQuestionMock).toHaveBeenCalledWith(ctx.api, -100, "-100:22", 22);
    expect(replyMock).not.toHaveBeenCalled();
    expect(mocked.sessionMessagesMock).not.toHaveBeenCalled();
  });
});
