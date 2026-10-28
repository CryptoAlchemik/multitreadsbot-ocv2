import { describe, expect, it } from "vitest";
import type { AssistantRunInfo } from "../../../src/bot/assistant-run-state.js";
import { formatAssistantRunFooter } from "../../../src/bot/utils/assistant-run-footer.js";

describe("bot/utils/assistant-run-footer", () => {
  it("formats agent, model, and elapsed time", () => {
    const footer = formatAssistantRunFooter(
      {
        sessionId: "s1",
        startedAt: 1000,
        configuredAgent: "build",
        configuredProviderID: "openai",
        configuredModelID: "gpt-5",
      },
      3500,
    );

    expect(footer).toBe("🛠Build·gpt-5·2.5s·—");
    expect(footer).not.toMatch(/[🤖🕒👤]/u);
  });
});

const run: AssistantRunInfo = {
  sessionId: "s",
  startedAt: 0,
  configuredAgent: "build",
  configuredModelID: "gpt-5.6-sol",
  configuredProviderID: "SECRET_PROVIDER",
  rootTokens: { input: 9100, output: 2900, reasoning: 500, cacheRead: 38200, cacheWrite: 0 },
  childTokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  childSessionIds: [],
  rootModelIDs: [],
  childModelIDs: [],
};

describe("assistant-run-footer", () => {
  it("formats a compact single line without provider IDs when there are no descendants", () => {
    const footer = formatAssistantRunFooter(run, 42100);
    expect(footer.split("\n")).toHaveLength(1);
    expect(footer).toBe("🛠Build·gpt-5.6-sol·42.1s·Σ12.5k(9.1k↓/2.9k↑/500)·♻️38.2k↓/0↑");
    expect(footer).not.toMatch(/SECRET_PROVIDER|[\t ]|Main|Subagents|input|output|reasoning|cache/);
    expect(footer).not.toMatch(/[🤖🕒👤]/u);
  });

  it("renders observed zero usage numerically and unknown only without observations", () => {
    const footer = formatAssistantRunFooter(
      {
        ...run,
        rootModelIDs: [],
        rootTokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      },
      42100,
    );
    expect(footer.split("\n")).toHaveLength(1);
    expect(footer).toContain("Σ0(0↓/0↑/0)·♻️0↓/0↑");
    expect(footer).not.toMatch(/[🤖🕒👤]/u);
    const unknownFooter = formatAssistantRunFooter({ ...run, rootTokens: undefined }, 42100);
    expect(unknownFooter).toBe("🛠Build·gpt-5.6-sol·42.1s·—");
    expect(unknownFooter).not.toMatch(/[🤖🕒👤]/u);
  });

  it("renders descendant usage and sanitizes dynamic identifiers", () => {
    const footer = formatAssistantRunFooter(
      {
        ...run,
        configuredAgent: "Main Subagents input output reasoning cache",
        rootModelIDs: ["provider/Main input-model"],
        childModelIDs: ["provider/Subagents output-model"],
        childSessionIds: ["c1", "c2", "c3"],
        childTokens: {
          input: 13400,
          output: 4900,
          reasoning: 400,
          cacheRead: 52100,
          cacheWrite: 1200,
        },
      },
      42100,
    );
    const lines = footer.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toMatch(/[🤖🕒👤]/u);
    expect(lines[1].startsWith("🧩")).toBe(true);
    expect(lines[1].startsWith("🧩3🤖")).toBe(true);
    expect(lines[1]).toContain("🧩3🤖");
    expect(footer).not.toMatch(/Main|Subagents|input|output|reasoning|cache|provider/);
    expect(footer.length).toBeLessThanOrEqual(700);
  });

  it("keeps every footer within 700 characters and only truncates complete model segments", () => {
    const footer = formatAssistantRunFooter(
      {
        ...run,
        rootModelIDs: Array.from({ length: 150 }, (_, i) => `model-${i}-${"x".repeat(15)}`),
      },
      42100,
    );
    expect(footer.split("\n")).toHaveLength(1);
    expect(footer).not.toMatch(/[🤖🕒👤]/u);
    expect(footer.length).toBeLessThanOrEqual(700);
    expect(footer).toMatch(/\+\d+/);
    expect(footer).not.toMatch(/model-\d+-x*$/);
  });

  it("budgets root and child model lists together, preserving fixed segments", () => {
    const footer = formatAssistantRunFooter(
      {
        ...run,
        rootModelIDs: ["r".repeat(300), "root-second"],
        childModelIDs: ["c".repeat(300), "child-second"],
        childSessionIds: ["c1", "c2"],
      },
      42100,
    );
    const lines = footer.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toMatch(/[🤖🕒👤]/u);
    expect(lines[1].startsWith("🧩2🤖")).toBe(true);
    expect(lines[1]).toContain("🧩2🤖");
    expect(footer.length).toBeLessThanOrEqual(700);
    expect(lines[0]).toContain("Σ12.5k");
    expect(footer.match(/\+\d+/g)?.length).toBeGreaterThan(0);
  });

  it("never slices an overflow marker and replaces oversized identifiers atomically", () => {
    const footer = formatAssistantRunFooter(
      {
        ...run,
        configuredAgent: "a".repeat(2000),
        rootModelIDs: Array.from({ length: 120 }, (_, index) => `m${index}-${"x".repeat(30)}`),
        childModelIDs: ["z".repeat(2000)],
        childSessionIds: ["child"],
      },
      42100,
    );
    const lines = footer.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toMatch(/[🤖🕒👤]/u);
    expect(lines[1].startsWith("🧩1🤖")).toBe(true);
    expect(lines[1]).toContain("🧩1🤖");
    expect(footer.length).toBeLessThanOrEqual(700);
    expect(footer).not.toMatch(/\+\d*$/);
    expect(footer).toContain("+1");
  });

  it("formats new layout with 2 lines when descendants exist and 1 line when no descendants", () => {
    const runWithChildren: AssistantRunInfo = {
      sessionId: "s",
      startedAt: 1000,
      configuredAgent: "build",
      configuredModelID: "gpt-6-sol",
      rootTokens: { input: 18240, output: 761, reasoning: 85, cacheRead: 24100, cacheWrite: 0 },
      childTokens: { input: 4, output: 834, reasoning: 0, cacheRead: 17800, cacheWrite: 26300 },
      childSessionIds: ["c1"],
      rootModelIDs: ["gpt-6-sol"],
      childModelIDs: ["claude-haiku-5-5"],
    };

    const footerWithChildren = formatAssistantRunFooter(runWithChildren, 29700);
    const lines = footerWithChildren.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("🛠Build·gpt-6-sol·28.7s·Σ19.1k(18.2k↓/761↑/85)·♻️24.1k↓/0↑");
    expect(lines[1]).toBe("🧩1🤖claude-haiku-5-5·Σ838(4↓/834↑/0)·♻️17.8k↓/26.3k↑");
    expect(lines[0]).not.toMatch(/[🤖🕒👤]/u);
    expect(lines[1].startsWith("🧩")).toBe(true);
    expect(lines[1].startsWith("🧩1🤖")).toBe(true);
    expect(lines[1]).toContain("🧩1🤖");
    expect(footerWithChildren.length).toBeLessThanOrEqual(700);

    const runWithoutChildren: AssistantRunInfo = {
      ...runWithChildren,
      childSessionIds: [],
      childTokens: undefined,
      childModelIDs: [],
    };
    const footerWithoutChildren = formatAssistantRunFooter(runWithoutChildren, 29700);
    expect(footerWithoutChildren.split("\n")).toHaveLength(1);
    expect(footerWithoutChildren).toBe("🛠Build·gpt-6-sol·28.7s·Σ19.1k(18.2k↓/761↑/85)·♻️24.1k↓/0↑");
    expect(footerWithoutChildren).not.toMatch(/[🤖🕒👤]/u);
    expect(footerWithoutChildren.length).toBeLessThanOrEqual(700);
  });
});
