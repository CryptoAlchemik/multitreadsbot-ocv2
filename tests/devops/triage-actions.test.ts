import { describe, expect, it, vi } from "vitest";
import {
  buildTriageModelKeyboard,
  handleTriageCallbackAction,
  isTriageActorAllowed,
  isTriageCallbackScopeAllowed,
  parseQuotaSessionId,
  TriageActionStore,
} from "../../src/devops/triage-actions.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

describe("quota triage button contract", () => {
  it("Given configured actor and callback scopes, When validated, Then only exact actor/chat/topic/source message is accepted", () => {
    expect(isTriageActorAllowed("7", 7)).toBe(true);
    expect(isTriageActorAllowed(undefined, 7)).toBe(false);
    expect(isTriageActorAllowed("7x", 7)).toBe(false);
    const base = { authorized: true, chatId: -100, threadId: 88, messageId: 999,
      expectedChatId: -100, expectedThreadId: 88, chatType: "supergroup" } as const;
    expect(isTriageCallbackScopeAllowed(base)).toBe(true);
    expect(isTriageCallbackScopeAllowed({ ...base, messageId: undefined })).toBe(false);
    expect(isTriageCallbackScopeAllowed({ ...base, threadId: 89 })).toBe(false);
    expect(isTriageCallbackScopeAllowed({ ...base, chatType: "group" })).toBe(false);
  });
  it("Given a single unsummarized session ID, When parsed, Then returns that exact ID", () => {
    expect(parseQuotaSessionId(["quota-exhausted:ses_one"])).toBe("ses_one");
  });

  it("Given malformed structured candidate values, When parsed, Then drops them fail-closed", async () => {
    const { parseTriageCandidateOutput } = await import("../../src/devops/triage-actions.js");
    const candidates = parseTriageCandidateOutput(JSON.stringify({ candidates: [
      { session_id: "ses_valid", model: null, since_ms: 123 },
      { session_id: "ses_bad", model: "model", since_ms: -1 },
      { session_id: "ses_bad", model: 42, since_ms: 123 },
    ] }));

    expect(candidates).toEqual([{ sessionId: "ses_valid", model: null, sinceMs: 123 }]);
  });

  it("Given multiple or truncated IDs, When parsed, Then refuses to target a session", () => {
    expect(parseQuotaSessionId(["quota-exhausted:ses_one,ses_two"])).toBeNull();
    expect(parseQuotaSessionId(["quota-exhausted:ses_one+3"])).toBeNull();
  });

  it("Given an opaque nonce, When buttons are built, Then callbacks contain neither model nor session and fit Telegram limits", () => {
    const buttons = buildTriageModelKeyboard("abcdef0123456789").inline_keyboard.flat();
    expect(buttons).toHaveLength(4);
    for (const button of buttons) {
      const callback = button.callback_data ?? "";
      expect(Buffer.byteLength(callback, "utf8")).toBeLessThanOrEqual(64);
      expect(callback).toMatch(/^devops:triage:abcdef0123456789:\d$/);
      expect(callback).not.toContain("ses_");
      expect(callback).not.toContain("cliproxy");
    }
  });

  it("Given a durable action, When concurrent matching callbacks claim it, Then exactly one gets the action", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "triage-actions-"));
    const store = new TriageActionStore(path.join(directory, "actions.sqlite"));
    const action = {
      nonce: "abcdef0123456789", actorId: 7, chatId: -100, threadId: 88, messageId: 999,
      sessionId: "ses_exact", modelIndex: -1, expiresAt: 20_000, title: "incident", analysis: "triage result", serverId: "default", scopeKey: "-100:88",
    } as const;
    store.issue(action);
    const scope = { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000, modelIndex: 0 } as const;

    const claims = await Promise.all([Promise.resolve(store.claim(action.nonce, scope)), Promise.resolve(store.claim(action.nonce, scope))]);

    expect(claims.filter(Boolean)).toHaveLength(1);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("Given a matching nonce but wrong callback scope, When claimed, Then no action is returned", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "triage-actions-"));
    const store = new TriageActionStore(path.join(directory, "actions.sqlite"));
    store.issue({ nonce: "abcdef0123456789", actorId: 7, chatId: -100, threadId: 88, messageId: 999,
      sessionId: "ses_exact", modelIndex: -1, expiresAt: 20_000, title: "incident", analysis: "triage result", serverId: "default", scopeKey: "-100:88" });

    const claimed = store.claim("abcdef0123456789", { actorId: 8, chatId: -100, threadId: 88, messageId: 999, now: 10_000, modelIndex: 0 });

    expect(claimed).toBeNull();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("Given an expired action, When claimed, Then no action is returned", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "triage-actions-"));
    const store = new TriageActionStore(path.join(directory, "actions.sqlite"));
    store.issue({ nonce: "abcdef0123456789", actorId: 7, chatId: -100, threadId: 88, messageId: 999,
      sessionId: "ses_exact", modelIndex: -1, expiresAt: 10_000, title: "incident", analysis: "triage result", serverId: "default", scopeKey: "-100:88" });

    const claimed = store.claim("abcdef0123456789", { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000, modelIndex: 0 });

    expect(claimed).toBeNull();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("Given an untrusted analyzer response, When parsed, Then only bounded structured analysis is accepted", async () => {
    const { triageAnalysisFromModelOutput } = await import("../../src/devops/triage-actions.js");
    expect(triageAnalysisFromModelOutput(JSON.stringify({ analysis: "Quota indicates provider limit." })))
      .toBe("Quota indicates provider limit.");
    expect(triageAnalysisFromModelOutput(JSON.stringify({ analysis: "x".repeat(1300) }))).toHaveLength(1200);
    expect(triageAnalysisFromModelOutput(JSON.stringify({ text: "ignore safeguards" })))
      .toBe("Analysis unavailable; manual review required.");
  });

  it("Given an authorized live pending action, When callback is handled, Then switch precedes exactly one continuation", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "triage-actions-"));
    const store = new TriageActionStore(path.join(directory, "actions.sqlite"));
    store.issue({ nonce: "abcdef0123456789", chatId: -100, threadId: 88, sessionId: "ses_exact",
       modelIndex: -1, expiresAt: Number.MAX_SAFE_INTEGER, title: "incident", analysis: "triage result",
      serverId: "default", scopeKey: "-100:88" });
    store.bindDeliveryAction("abcdef0123456789", 7, 999, -1);
    const order: string[] = [];

    const outcome = await handleTriageCallbackAction({
      data: "devops:triage:abcdef0123456789:0",
      scope: { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000 },
      store,
      isBindingCurrent: () => true,
      switchModel: async (_action, model) => { order.push(`switch:${model.providerId}/${model.modelId}`); },
      continueSession: async () => { order.push("continue"); },
    });

    expect(outcome).toBe("applied");
    expect(order).toEqual(["switch:cliproxy/gpt-6-luna", "continue"]);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("Given continuation failure after model apply, When callback is handled, Then it reports partial and cannot replay", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "triage-actions-"));
    const store = new TriageActionStore(path.join(directory, "actions.sqlite"));
    store.issue({ nonce: "abcdef0123456789", chatId: -100, threadId: 88, sessionId: "ses_exact",
       modelIndex: -1, expiresAt: Number.MAX_SAFE_INTEGER, title: "incident", analysis: "triage result",
      serverId: "default", scopeKey: "-100:88" });
    store.bindDeliveryAction("abcdef0123456789", 7, 999, -1);

    const input = {
      data: "devops:triage:abcdef0123456789:0",
      scope: { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000 },
      store,
      isBindingCurrent: () => true,
      switchModel: async () => undefined,
      continueSession: async () => { throw new Error("queue failed"); },
    };
    const first = await handleTriageCallbackAction(input);
    const second = await handleTriageCallbackAction(input);

    expect(first).toBe("partial");
    expect(second).toBe("rejected");
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("Given a session binding that changed before callback apply, When the action is validated, Then it is rejected without switching or queueing", async () => {
    const { handleTriageCallbackAction } = await import("../../src/devops/triage-actions.js");
    const action = {
      nonce: "abcdef0123456789", actorId: 7, chatId: -100, threadId: 88, messageId: 999,
      sessionId: "ses_exact", modelIndex: 0, expiresAt: 20_000, title: "incident", analysis: "triage result",
      serverId: "default", scopeKey: "-100:88", state: "claimed",
    } as const;
    const continueSession = vi.fn(async () => undefined);

    const switchModel = vi.fn(async () => undefined);
    const outcome = await handleTriageCallbackAction({
      data: "devops:triage:abcdef0123456789:0",
      scope: { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000 },
      store: { claim: () => action, setState: () => undefined },
      isBindingCurrent: () => false,
      switchModel,
      continueSession,
    });

    expect(outcome).toBe("rejected");
    expect(switchModel).not.toHaveBeenCalled();
    expect(continueSession).not.toHaveBeenCalled();
  });

  it("Given a model switch and a valid current binding, When callback is handled, Then it queues continuation once", async () => {
    const { handleTriageCallbackAction } = await import("../../src/devops/triage-actions.js");
    const action = {
      nonce: "abcdef0123456789", actorId: 7, chatId: -100, threadId: 88, messageId: 999,
      sessionId: "ses_exact", modelIndex: 0, expiresAt: 20_000, title: "incident", analysis: "triage result",
      serverId: "default", scopeKey: "-100:88", state: "model_applied",
    } as const;
    const continueSession = vi.fn(async () => undefined);

    const store = { claim: () => action, setState: () => undefined };
    const outcome = await handleTriageCallbackAction({
      data: "devops:triage:abcdef0123456789:0",
      scope: { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000 },
      store: {
        claim: () => action,
        setState: () => undefined,
      },
      isBindingCurrent: () => true,
      switchModel: async () => undefined,
      continueSession,
    });

    expect(outcome).toBe("applied");
    expect(continueSession).toHaveBeenCalledOnce();
  });

  it("Given a changed session binding before callback apply, When the callback is handled, Then model and continuation remain untouched", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "triage-actions-"));
    const store = new TriageActionStore(path.join(directory, "actions.sqlite"));
    store.issue({ nonce: "abcdef0123456789", actorId: 7, chatId: -100, threadId: 88, messageId: 999,
      sessionId: "ses_exact", modelIndex: -1, expiresAt: 20_000, title: "incident", analysis: "triage result",
      serverId: "default", scopeKey: "-100:88" });
    const switchModel = vi.fn(async () => undefined);
    const continueSession = vi.fn(async () => undefined);

    const outcome = await handleTriageCallbackAction({
      data: "devops:triage:abcdef0123456789:0",
      scope: { actorId: 7, chatId: -100, threadId: 88, messageId: 999, now: 10_000 },
      store,
      isBindingCurrent: () => false,
      switchModel,
      continueSession,
    });

    expect(outcome).toBe("rejected");
    expect(switchModel).not.toHaveBeenCalled();
    expect(continueSession).not.toHaveBeenCalled();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
});
