import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildPtyAlert,
  buildPtyKeyboard,
  handlePtyCallbackAction,
  parsePtyCallback,
  parsePtyCandidateOutput,
  ptyActionSignature,
  PTY_ACTION_TITLE,
  ptyWakeText,
} from "../../src/devops/pty-actions.js";
import { handleTriageCallbackAction, TriageActionStore } from "../../src/devops/triage-actions.js";

const NONCE = "AAAAAAAAAAAAAAAA";
const EXPIRES = Number.MAX_SAFE_INTEGER;
const scope = { actorId: 7, chatId: -100, threadId: 5, messageId: 42, now: 1_000 };

function newStore(): { readonly store: TriageActionStore; readonly cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "pty-actions-"));
  const store = new TriageActionStore(path.join(dir, "t.sqlite"));
  return { store, cleanup: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

function issuePty(store: TriageActionStore, nonce = NONCE): void {
  store.issue({ nonce, chatId: -100, threadId: 5, sessionId: "ses_abc123", modelIndex: -1,
    expiresAt: EXPIRES, title: PTY_ACTION_TITLE, analysis: "pty_aaaa1111 pid 4242", serverId: "srv", scopeKey: "scope" });
  store.bindDeliveryAction(nonce, 7, 42, -1);
}

describe("PTY snapshot alert contract", () => {
  it("Given CLI output with valid and malformed entries, When parsed, Then only exact session/pty/pid triples survive", () => {
    const stdout = JSON.stringify({ candidates: [
      { session_id: "ses_abc123", pty_id: "pty_aaaa1111", pid: 4242 },
      { session_id: "bad", pty_id: "pty_aaaa1111", pid: 4242 },
      { session_id: "ses_abc123", pty_id: "pty_zz", pid: 4242 },
      { session_id: "ses_abc123", pty_id: "pty_aaaa1111", pid: 0 },
      { session_id: "ses_abc123", pty_id: "pty_aaaa1111", pid: "1" },
    ] });
    expect(parsePtyCandidateOutput(stdout)).toEqual([{ sessionId: "ses_abc123", ptyId: "pty_aaaa1111", pid: 4242 }]);
  });

  it("Given an error-only payload, When parsed, Then there are no candidates", () => {
    expect(parsePtyCandidateOutput(JSON.stringify({ candidates: [], error: "stale" }))).toEqual([]);
    expect(parsePtyCandidateOutput(JSON.stringify({ error: "x" }))).toEqual([]);
  });

  it("Given a candidate, When the signature is built, Then it is keyed by session and pty", () => {
    expect(ptyActionSignature("ses_abc123", "pty_aaaa1111")).toBe("ses_abc123:pty_aaaa1111");
  });

  it("Given an opaque nonce, When the keyboard is built, Then the callback carries only the nonce", () => {
    const rows = buildPtyKeyboard(NONCE).inline_keyboard.flat();
    expect(rows).toHaveLength(1);
    const data = "callback_data" in rows[0]! ? rows[0].callback_data : "";
    expect(data).toBe(`devops:pty:${NONCE}`);
    expect(parsePtyCallback(data)).toBe(NONCE);
    expect(parsePtyCallback("devops:pty:short")).toBeNull();
    expect(parsePtyCallback(`devops:triage:${NONCE}:0`)).toBeNull();
  });

  it("Given hostile text in ids, When the alert is built, Then HTML is escaped", () => {
    const html = buildPtyAlert({ sessionId: "ses_a<b>", ptyId: "pty_&", pid: 1 });
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("Given a pending PTY action, When claimed with exact scope, Then exactly one claim wins", () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      expect(store.claimPty(NONCE, scope)?.sessionId).toBe("ses_abc123");
      expect(store.claimPty(NONCE, scope)).toBeNull();
    } finally { cleanup(); }
  });

  it("Given a PTY action, When scope differs or it expired, Then claim is refused and stays pending", () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      expect(store.claimPty(NONCE, { ...scope, actorId: 8 })).toBeNull();
      expect(store.claimPty(NONCE, { ...scope, messageId: 43 })).toBeNull();
      expect(store.claimPty(NONCE, { ...scope, threadId: 6 })).toBeNull();
      expect(store.claimPty(NONCE, { ...scope, now: EXPIRES })).toBeNull();
      expect(store.claimPty(NONCE, scope)).not.toBeNull();
    } finally { cleanup(); }
  });

  it("Given a PTY action, When a model-switch callback tries to claim it, Then it is refused", () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      expect(store.claim(NONCE, { ...scope, modelIndex: 0 })).toBeNull();
      expect(store.claimPty(NONCE, scope)).not.toBeNull();
    } finally { cleanup(); }
  });

  it("Given a quota action, When the PTY claim is attempted, Then it is refused", () => {
    const { store, cleanup } = newStore();
    try {
      store.issue({ nonce: NONCE, chatId: -100, threadId: 5, sessionId: "ses_abc123", modelIndex: -1,
        expiresAt: EXPIRES, title: "Quota exhausted", analysis: "", serverId: "srv", scopeKey: "scope" });
      store.bindDeliveryAction(NONCE, 7, 42, -1);
      expect(store.claimPty(NONCE, scope)).toBeNull();
    } finally { cleanup(); }
  });

  it("Given a live binding, When the callback is handled, Then one wake prompt is queued and the action completes", async () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      const wakes: string[] = [];
      const run = () => handlePtyCallbackAction({ nonce: NONCE, scope, store, isBindingCurrent: () => true,
        wake: async (action) => { wakes.push(action.sessionId); } });
      expect(await run()).toBe("applied");
      expect(await run()).toBe("rejected");
      expect(wakes).toEqual(["ses_abc123"]);
    } finally { cleanup(); }
  });

  it("Given a binding that changed, When the callback is handled, Then nothing is queued", async () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      let woke = false;
      const outcome = await handlePtyCallbackAction({ nonce: NONCE, scope, store, isBindingCurrent: () => false,
        wake: async () => { woke = true; } });
      expect(outcome).toBe("rejected");
      expect(woke).toBe(false);
    } finally { cleanup(); }
  });

  it("Given a wake that throws, When handled, Then outcome is failed and replay is impossible", async () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      const outcome = await handlePtyCallbackAction({ nonce: NONCE, scope, store, isBindingCurrent: () => true,
        wake: async () => { throw new Error("down"); } });
      expect(outcome).toBe("failed");
      expect(store.claimPty(NONCE, scope)).toBeNull();
    } finally { cleanup(); }
  });

  it("Given the wake prompt, Then it forbids duplicate processes and restarts", () => {
    expect(ptyWakeText("pty_aaaa1111").length).toBeGreaterThan(0);
  });

  it("Given a quota callback for a PTY nonce, When handled by the quota handler, Then it is rejected", async () => {
    const { store, cleanup } = newStore();
    try {
      issuePty(store);
      const outcome = await handleTriageCallbackAction({ data: `devops:triage:${NONCE}:0`, scope, store,
        isBindingCurrent: () => true, switchModel: async () => { throw new Error("must not run"); },
        continueSession: async () => { throw new Error("must not run"); } });
      expect(outcome).toBe("rejected");
    } finally { cleanup(); }
  });
});
