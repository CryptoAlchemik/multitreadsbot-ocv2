import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDynamicModelErrorAlert,
  buildDynamicModelRecoveredAlert,
  buildModelResearchKeyboard,
  buildModelResearchPrompt,
  buildNewModelsAlert,
  formatResearchReportHtml,
  isSafeModelResearchNonce,
  MODEL_RESEARCH_CALLBACK_PREFIX,
  ModelResearchActionStore,
  newModelResearchNonce,
  parseModelResearchCallback,
  selectResearchModel,
  splitTextIntoChunks,
} from "../../src/devops/model-research-actions.js";

describe("model-research-actions", () => {
  let tmpDir: string;
  let dbPath: string;
  let store: ModelResearchActionStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "research-test-"));
    dbPath = path.join(tmpDir, "test.sqlite");
    store = new ModelResearchActionStore(dbPath);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates safe 16-char base64url nonces", () => {
    const nonce = newModelResearchNonce();
    expect(nonce).toHaveLength(16);
    expect(isSafeModelResearchNonce(nonce)).toBe(true);
  });

  it("parses valid model research callback queries", () => {
    const nonce = newModelResearchNonce();
    const data = `${MODEL_RESEARCH_CALLBACK_PREFIX}${nonce}`;
    expect(parseModelResearchCallback(data)).toBe(nonce);
    expect(parseModelResearchCallback("devops:other:123")).toBeNull();
    expect(parseModelResearchCallback(`${MODEL_RESEARCH_CALLBACK_PREFIX}short`)).toBeNull();
  });

  it("builds inline keyboard with correct callback_data", () => {
    const nonce = "0123456789abcdef";
    const kb = buildModelResearchKeyboard(nonce);
    expect(kb.inline_keyboard[0]?.[0]?.text).toContain("Исследовать лимиты моделей");
    expect(kb.inline_keyboard[0]?.[0]?.callback_data).toBe(`devops:model_research:${nonce}`);
  });

  it("builds new models alert HTML escaping", () => {
    const models = ["gemini-4-carbon-high", "gpt-6.2<test>&sol"];
    const alert = buildNewModelsAlert(models);
    expect(alert).toContain("Обнаружены новые модели CliProxy:");
    expect(alert).toContain("<code>gemini-4-carbon-high</code>");
    expect(alert).toContain("<code>gpt-6.2&lt;test&gt;&amp;sol</code>");
  });

  it("builds dynamic model error alert and recovery alert", () => {
    const errAlert = buildDynamicModelErrorAlert("failed", [
      { source: "plugin", level: "error", message: "Boom <crash>" },
    ]);
    expect(errAlert).toContain("Проблема в работе плагина dynamic-model:");
    expect(errAlert).toContain("Статус: <code>failed</code>");
    expect(errAlert).toContain("Boom &lt;crash&gt;");

    const recAlert = buildDynamicModelRecoveredAlert();
    expect(recAlert).toContain("восстановлен");
  });

  it("builds research prompt containing all model names", () => {
    const prompt = buildModelResearchPrompt(["gemini-4-carbon-high", "gemini-4-neon-xhigh"]);
    expect(prompt).toContain("- gemini-4-carbon-high");
    expect(prompt).toContain("- gemini-4-neon-xhigh");
    expect(prompt).toContain("Google AI Pro");
    expect(prompt).toContain("RPM");
  });

  it("selects best research model based on preference", () => {
    const models = [
      { providerID: "cliproxy", id: "gpt-4" },
      { providerID: "cliproxy", id: "gemini-3.8-flash-high" },
    ];
    const selected = selectResearchModel(models);
    expect(selected).toEqual({ providerID: "cliproxy", modelID: "gemini-3.8-flash-high" });
  });

  it("splits long text chunks cleanly", () => {
    const text = "A".repeat(2000) + "\n" + "B".repeat(2500);
    const chunks = splitTextIntoChunks(text, 3000);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toBe("A".repeat(2000));
    expect(chunks[1]).toBe("B".repeat(2500));
  });

  it("formats research report markdown to safe HTML", () => {
    const md = "Header with **bold** and `code` and <unclosed>";
    const html = formatResearchReportHtml(md);
    expect(html).toContain("<b>bold</b>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("&lt;unclosed&gt;");
  });

  it("stores, binds, and atomically claims research actions", () => {
    const nonce = newModelResearchNonce();
    const expiresAt = Date.now() + 60_000;

    store.issue({
      nonce,
      chatId: -1001,
      threadId: 10,
      models: ["m1", "m2"],
      expiresAt,
    });

    store.bindDelivery(nonce, 42, 999);

    const pending = store.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.nonce).toBe(nonce);
    expect(pending[0]?.messageId).toBe(42);

    // Wrong message ID claim fails
    const failClaim = store.claim(nonce, {
      actorId: 999,
      chatId: -1001,
      threadId: 10,
      messageId: 99,
      now: Date.now(),
    });
    expect(failClaim).toBeNull();

    // Correct claim succeeds
    const claimed = store.claim(nonce, {
      actorId: 999,
      chatId: -1001,
      threadId: 10,
      messageId: 42,
      now: Date.now(),
    });
    expect(claimed).not.toBeNull();
    expect(claimed?.models).toEqual(["m1", "m2"]);
    expect(claimed?.state).toBe("claimed");

    // Double-claim fails
    const secondClaim = store.claim(nonce, {
      actorId: 999,
      chatId: -1001,
      threadId: 10,
      messageId: 42,
      now: Date.now(),
    });
    expect(secondClaim).toBeNull();

    store.setState(nonce, "completed");
  });

  it("prunes expired actions", () => {
    const nonce = newModelResearchNonce();
    store.issue({
      nonce,
      chatId: -1001,
      threadId: 10,
      models: ["m1"],
      expiresAt: 1000,
    });

    store.pruneExpired(2000);
    expect(store.listPending()).toHaveLength(0);
  });
});
