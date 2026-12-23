import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskStore } from "../../src/ask/store.js";
import { buildAskMessages, composeAskUserContent, parseAskText } from "../../src/ask/context.js";
import {
  DEFAULT_ASK_SYSTEM_PROMPT,
  loadAskSystemPrompt,
  resetAskPromptCacheForTests,
} from "../../src/ask/prompt.js";

function exchange(
  store: AskStore,
  parentId: number | null,
  q: string,
  a: string,
  ids: [number, number[]],
) {
  return store.recordExchange({
    chatId: -100,
    parentId,
    user: { content: q, authorId: 1, messageId: ids[0] },
    assistant: { content: a, model: "m", messageIds: ids[1] },
  });
}

describe("AskStore branching", () => {
  let store: AskStore;
  beforeEach(() => {
    store = new AskStore(":memory:");
  });
  afterEach(() => store.close());

  it("maps every answer chunk to the same node and returns the chain oldest first", () => {
    const first = exchange(store, null, "q1", "a1", [10, [11, 12]]);
    expect(store.findNodeByMessage(-100, 11)?.id).toBe(first.assistantNodeId);
    expect(store.findNodeByMessage(-100, 12)?.id).toBe(first.assistantNodeId);
    const second = exchange(store, first.assistantNodeId, "q2", "a2", [20, [21]]);
    const chain = store.getChain(second.assistantNodeId, 10);
    expect(chain.map((n) => n.content)).toEqual(["q1", "a1", "q2", "a2"]);
  });

  it("creates separate branches when two replies hit the same or an old answer", () => {
    const root = exchange(store, null, "q1", "a1", [10, [11]]);
    const branchA = exchange(store, root.assistantNodeId, "qa", "aa", [20, [21]]);
    const branchB = exchange(store, root.assistantNodeId, "qb", "ab", [30, [31]]);
    const chainA = store.getChain(branchA.assistantNodeId, 10).map((n) => n.content);
    const chainB = store.getChain(branchB.assistantNodeId, 10).map((n) => n.content);
    expect(chainA).toEqual(["q1", "a1", "qa", "aa"]);
    expect(chainB).toEqual(["q1", "a1", "qb", "ab"]);
  });

  it("limits chain depth and keeps the newest nodes", () => {
    let parent: number | null = null;
    let last = 0;
    for (let i = 0; i < 5; i += 1) {
      const r = exchange(store, parent, `q${i}`, `a${i}`, [100 + i * 10, [101 + i * 10]]);
      parent = r.assistantNodeId;
      last = r.assistantNodeId;
    }
    expect(store.getChain(last, 4).map((n) => n.content)).toEqual(["q3", "a3", "q4", "a4"]);
  });

  it("stores settings and user lists", () => {
    store.setSetting("model", "x");
    expect(store.getSetting("model")).toBe("x");
    store.setSetting("model", null);
    expect(store.getSetting("model")).toBeUndefined();
    store.addUser("ask_allowed_users", 5, 1);
    expect(store.hasUser("ask_allowed_users", 5)).toBe(true);
    store.removeUser("ask_allowed_users", 5);
    expect(store.hasUser("ask_allowed_users", 5)).toBe(false);
  });
});

describe("ask context", () => {
  it("parses commands and plain replies", () => {
    expect(parseAskText("/ask")).toEqual({ args: "", isCommand: true });
    expect(parseAskText("/ask@bot why?")).toEqual({ args: "why?", isCommand: true });
    expect(parseAskText("/status")).toBeNull();
    expect(parseAskText("and more?")).toEqual({ args: "and more?", isCommand: false });
  });

  it("uses the default task for a bare /ask on a quoted message", () => {
    const content = composeAskUserContent({
      args: "",
      quoted: { author: "Bob", text: "Earth is flat" },
      defaultTask: "EXPLAIN",
      isContinuation: false,
    });
    expect(content).toContain("Earth is flat");
    expect(content).toContain("EXPLAIN");
  });

  it("uses the custom prompt instead of the default one", () => {
    const content = composeAskUserContent({
      args: "translate",
      quoted: { author: "Bob", text: "hola" },
      defaultTask: "EXPLAIN",
      isContinuation: false,
    });
    expect(content).toContain("translate");
    expect(content).not.toContain("EXPLAIN");
  });

  it("returns null for an empty /ask without a quote", () => {
    expect(composeAskUserContent({ args: "", defaultTask: "x", isContinuation: false })).toBeNull();
  });

  it("trims history to the budget and starts with a user turn", () => {
    const chain = [
      {
        id: 1,
        chatId: 1,
        parentId: null,
        role: "user",
        content: "aaaa",
        model: null,
        authorId: 1,
        createdAt: 0,
        images: [],
      },
      {
        id: 2,
        chatId: 1,
        parentId: 1,
        role: "assistant",
        content: "bbbb",
        model: "m",
        authorId: null,
        createdAt: 0,
        images: [],
      },
      {
        id: 3,
        chatId: 1,
        parentId: 2,
        role: "user",
        content: "cccc",
        model: null,
        authorId: 1,
        createdAt: 0,
        images: [],
      },
      {
        id: 4,
        chatId: 1,
        parentId: 3,
        role: "assistant",
        content: "dddd",
        model: "m",
        authorId: null,
        createdAt: 0,
        images: [],
      },
    ] as const;
    const messages = buildAskMessages("sys", chain, "now", [], {
      maxNodes: 10,
      maxChars: 11,
      maxImages: 4,
    });
    expect(messages.map((m) => m.content)).toEqual(["sys", "cccc", "dddd", "now"]);
  });
});

describe("ask system prompt", () => {
  afterEach(() => resetAskPromptCacheForTests());

  it("reads the prompt from the agent-kit file and falls back to the built-in one", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ask-prompt-"));
    const file = path.join(dir, "ask-system.md");
    fs.writeFileSync(file, "custom prompt\n");
    expect(loadAskSystemPrompt(file)).toBe("custom prompt");
    expect(loadAskSystemPrompt(path.join(dir, "missing.md"))).toBe(DEFAULT_ASK_SYSTEM_PROMPT);
    vi.restoreAllMocks();
  });
});
