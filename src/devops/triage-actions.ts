import { randomBytes } from "node:crypto";
import { InlineKeyboard } from "grammy";
import Database from "better-sqlite3";
import path from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";

export const TRIAGE_MODELS = [
  { id: "cliproxy/gpt-6-luna", label: "cliproxy/gpt-6-luna" },
  { id: "cliproxy/claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "cliproxy/gpt-5.5", label: "GPT-5.5" },
  { id: "cliproxy/gemini-3.8-flash-high", label: "Gemini 3.8 Flash High" },
] as const;

export const TRIAGE_ACTOR_ENV = "DEVOPS_TRIAGE_ALLOWED_USER_ID";
export const PTY_ACTION_TITLE = "PTY awaiting";

export function parseQuotaSessionId(reasons: readonly string[]): string | null {
  const ids = reasons
    .filter((reason) => reason.startsWith("quota-exhausted:"))
    .flatMap((reason) => reason.slice("quota-exhausted:".length).split(","));
  if (ids.length !== 1 || !/^ses_[A-Za-z0-9]+$/.test(ids[0] ?? "")) {
    return null;
  }
  return ids[0] ?? null;
}

export function quotaMicroAgentTriage(candidate: { readonly sessionId: string; readonly model: string | null }): string {
  const base = "The latest assistant message contains a structured provider quota/rate-limit failure.";
  const current = candidate.model ? ` Current model: ${candidate.model}.` : " Current model is unknown.";
  return `${base}${current} Session ${candidate.sessionId} awaits a human-selected allowed model. Do not execute tools, modify files, change models, or send prompts.`;
}

export function triageAnalysisFromModelOutput(stdout: string): string {
  const parsed: unknown = JSON.parse(stdout);
  const text = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "analysis") : undefined;
  if (typeof text !== "string" || !text.trim()) return "Analysis unavailable; manual review required.";
  return text.slice(0, 1200);
}

export function newTriageNonce(): string {
  return randomBytes(12).toString("base64url");
}

export function isTriageActorAllowed(configuredActor: string | undefined, actorId: number): boolean {
  return configuredActor !== undefined && /^\d+$/.test(configuredActor) && Number(configuredActor) === actorId;
}

export function isTriageCallbackScopeAllowed(input: {
  readonly authorized: boolean;
  readonly chatId: number | undefined;
  readonly threadId: number | undefined;
  readonly messageId: number | undefined;
  readonly expectedChatId: number | undefined;
  readonly expectedThreadId: number | undefined;
  readonly chatType: string | undefined;
}): boolean {
  return input.authorized && input.chatId !== undefined && input.threadId !== undefined &&
    input.messageId !== undefined && input.chatId === input.expectedChatId &&
    input.threadId === input.expectedThreadId && input.chatType === "supergroup";
}

export function isTriageCallbackDataWellFormed(data: string): boolean {
  return /^devops:triage:[A-Za-z0-9_-]{16}:\d$/.test(data);
}

export function formatTriageExpiry(expiresAt: number): string {
  return new Date(expiresAt).toISOString();
}

export function buildTriageModelKeyboard(nonce: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const [index, model] of TRIAGE_MODELS.entries()) {
    if (index > 0 && index % 2 === 0) keyboard.row();
    keyboard.text(model.label, `devops:triage:${nonce}:${index}`);
  }
  return keyboard;
}

export function isSafeTriageNonce(nonce: string): boolean {
  return /^[A-Za-z0-9_-]{16}$/.test(nonce);
}

export interface NewTriageAction {
  readonly nonce: string;
  readonly actorId?: number;
  readonly chatId: number;
  readonly threadId: number;
  readonly messageId?: number;
  readonly sessionId: string;
  readonly modelIndex: number;
  readonly expiresAt: number;
  readonly title: string;
  readonly analysis: string;
  readonly serverId: string;
  readonly scopeKey: string;
}

export interface TriageAction extends Omit<NewTriageAction, "actorId" | "messageId"> {
  readonly nonce: string;
  readonly actorId: number;
  readonly messageId: number;
  readonly state: "pending" | "claimed" | "model_applied" | "completed" | "failed";
}

const ALLOWED_QUOTA_MODELS = new Set<string>(TRIAGE_MODELS.map((model) => model.id));

export function parseTriageCallback(data: string): { readonly nonce: string; readonly modelIndex: number } | null {
  const match = /^devops:triage:([A-Za-z0-9_-]{16}):(\d)$/.exec(data);
  if (!match) return null;
  const nonce = match[1];
  const modelIndex = Number(match[2]);
  const selected = TRIAGE_MODELS[modelIndex];
  return nonce && selected && ALLOWED_QUOTA_MODELS.has(selected.id) ? { nonce, modelIndex } : null;
}

export function triageCallbackNonce(data: string): string | null {
  const match = /^devops:triage:([A-Za-z0-9_-]{16}):\d$/.exec(data);
  return match?.[1] ?? null;
}

export function parseTriageCandidateOutput(stdout: string): readonly {
  readonly sessionId: string;
  readonly model: string | null;
  readonly sinceMs: number;
}[] {
  const parsed: unknown = JSON.parse(stdout);
  if (typeof parsed !== "object" || parsed === null) return [];
  const candidates = Reflect.get(parsed, "candidates");
  if (!Array.isArray(candidates)) return [];
  return candidates.flatMap((candidate: unknown) => {
    if (typeof candidate !== "object" || candidate === null) return [];
    const sessionId: unknown = Reflect.get(candidate, "session_id");
    const model: unknown = Reflect.get(candidate, "model");
    const sinceMs: unknown = Reflect.get(candidate, "since_ms");
    if (typeof sessionId !== "string" || !/^ses_[A-Za-z0-9]+$/.test(sessionId) ||
        (typeof model !== "string" && model !== null) || typeof sinceMs !== "number" ||
        !Number.isSafeInteger(sinceMs) || sinceMs < 0) return [];
    return [{ sessionId, model, sinceMs }];
  });
}

export function buildQuotaTriageAlert(candidate: {
  readonly sessionId: string;
  readonly model: string | null;
}, analysis: string): string {
  const safeAnalysis = analysis.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const safeModel = (candidate.model ?? "unknown model").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const safeSessionId = candidate.sessionId.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `⚠️ Quota exhausted for <code>${safeSessionId}</code> (${safeModel})\n${safeAnalysis}`;
}

export function quotaTriageActionSignature(sessionId: string, sinceMs: number): string {
  return `${sessionId}:${sinceMs}`;
}

export function mapTriageModel(modelIndex: number): { readonly providerId: string; readonly modelId: string } | null {
  const model = TRIAGE_MODELS[modelIndex];
  if (!model || !ALLOWED_QUOTA_MODELS.has(model.id)) return null;
  const [providerId, ...modelParts] = model.id.split("/");
  const modelId = modelParts.join("/");
  return providerId && modelId ? { providerId, modelId } : null;
}

export function quotaContinuationText(modelId: string): string {
  return `The prior run stopped after a provider quota/rate-limit error. Continue the existing task using the newly selected model ${modelId}. First inspect the latest session context and proceed only with the original user request.`;
}

export async function handleTriageCallbackAction(input: {
  readonly data: string;
  readonly scope: TriageCallbackScope;
  readonly store: TriageActionStorePort;
  readonly isBindingCurrent: (action: TriageAction) => boolean;
  readonly switchModel: (action: TriageAction, model: { readonly providerId: string; readonly modelId: string }) => Promise<void>;
  readonly continueSession: (action: TriageAction, model: { readonly providerId: string; readonly modelId: string }) => Promise<void>;
}): Promise<"unmatched" | "rejected" | "applied" | "partial"> {
  const callback = parseTriageCallback(input.data);
  if (!callback) return "unmatched";
  const claimed = input.store.claim(callback.nonce, { ...input.scope, modelIndex: callback.modelIndex });
  if (!claimed) return "rejected";
  const selected = mapTriageModel(callback.modelIndex);
  if (!selected) {
    input.store.setState(callback.nonce, "failed");
    return "rejected";
  }
  if (!input.isBindingCurrent(claimed)) {
    input.store.setState(callback.nonce, "failed");
    return "rejected";
  }
  try {
    await input.switchModel(claimed, selected);
    input.store.setState(callback.nonce, "model_applied");
  } catch (error) {
    input.store.setState(callback.nonce, "failed");
    throw error;
  }
  if (!input.isBindingCurrent(claimed)) {
    input.store.setState(callback.nonce, "failed");
    return "rejected";
  }
  try {
    await input.continueSession(claimed, selected);
    input.store.setState(callback.nonce, "completed");
    return "applied";
  } catch {
    input.store.setState(callback.nonce, "failed");
    return "partial";
  }
}

export interface TriageCallbackScope {
  readonly actorId: number;
  readonly chatId: number;
  readonly threadId: number;
  readonly messageId: number;
  readonly now: number;
}

export interface TriageActionStorePort {
  issue(action: NewTriageAction): void;
  bindDeliveryAction(nonce: string, actorId: number, messageId: number, modelIndex: number): void;
  getPending(nonce: string): { readonly modelIndex: number } | null;
  setState(nonce: string, state: "model_applied" | "completed" | "failed"): void;
  claim(nonce: string, scope: TriageCallbackScope & { readonly modelIndex: number }): TriageAction | null;
}

export class TriageActionStore {
  private readonly db: Database.Database;

  constructor(databasePath = path.join(getRuntimePaths().appHome, "devops-triage.sqlite")) {
    this.db = new Database(databasePath, { timeout: 5_000 });
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.pragma("busy_timeout = 5000");
    this.db.exec(`CREATE TABLE IF NOT EXISTS triage_actions (
      nonce TEXT PRIMARY KEY, actor_id INTEGER, chat_id INTEGER NOT NULL,
      thread_id INTEGER NOT NULL, message_id INTEGER NOT NULL, session_id TEXT NOT NULL,
      model_index INTEGER NOT NULL, expires_at INTEGER NOT NULL, title TEXT NOT NULL, analysis TEXT NOT NULL,
      server_id TEXT NOT NULL, scope_key TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending','claimed','model_applied','completed','failed'))
    )`);
  }

  issue(action: NewTriageAction): void {
    if (!isSafeTriageNonce(action.nonce) || !/^ses_[A-Za-z0-9]+$/.test(action.sessionId) ||
        !Number.isSafeInteger(action.expiresAt) || action.expiresAt <= 0) {
      throw new TypeError("invalid triage action identity or expiry");
    }
    this.db.prepare(`INSERT INTO triage_actions
      (nonce, actor_id, chat_id, thread_id, message_id, session_id, model_index, expires_at, title, analysis, server_id, scope_key, state)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      action.nonce, action.actorId ?? null, action.chatId, action.threadId, action.messageId ?? 0,
        action.sessionId, action.modelIndex, action.expiresAt, action.title, action.analysis,
      action.serverId, action.scopeKey,
      "pending",
    );
  }

  getPending(nonce: string): { readonly modelIndex: number } | null {
    const row = this.db.prepare("SELECT model_index FROM triage_actions WHERE nonce=? AND state='pending'")
      .get(nonce) as { model_index: number } | undefined;
    return row ? { modelIndex: row.model_index } : null;
  }

  claim(nonce: string, scope: TriageCallbackScope & { readonly modelIndex: number }): TriageAction | null {
    return this.db.transaction((): TriageAction | null => {
      const chosenModel = TRIAGE_MODELS[scope.modelIndex];
      if (!chosenModel || !ALLOWED_QUOTA_MODELS.has(chosenModel.id)) return null;
      const update = this.db.prepare(`UPDATE triage_actions SET state='claimed', model_index=?
        WHERE nonce=? AND state='pending' AND model_index=-1 AND expires_at > ? AND title <> ?
          AND actor_id=? AND chat_id=? AND thread_id=? AND message_id=?`).run(
        scope.modelIndex, nonce, scope.now, PTY_ACTION_TITLE, scope.actorId, scope.chatId, scope.threadId, scope.messageId,
      );
      if (update.changes !== 1) return null;
      const row = this.db.prepare(`SELECT nonce, actor_id, chat_id, thread_id, message_id,
        session_id, model_index, expires_at, title, analysis, server_id, scope_key, state
        FROM triage_actions WHERE nonce=? AND state='claimed'`).get(nonce) as
      | { nonce: string; actor_id: number; chat_id: number; thread_id: number; message_id: number;
          session_id: string; model_index: number; expires_at: number; title: string; analysis: string; server_id: string; scope_key: string; state: TriageAction["state"] }
        | undefined;
      if (!row) return null;
      return {
        nonce: row.nonce, actorId: row.actor_id ?? 0, chatId: row.chat_id, threadId: row.thread_id,
        messageId: row.message_id, sessionId: row.session_id, modelIndex: row.model_index,
        expiresAt: row.expires_at, title: row.title, analysis: row.analysis, serverId: row.server_id,
        scopeKey: row.scope_key, state: "claimed",
      };
    })();
  }

  claimPty(nonce: string, scope: TriageCallbackScope): TriageAction | null {
    return this.db.transaction((): TriageAction | null => {
      const update = this.db.prepare(`UPDATE triage_actions SET state='claimed'
        WHERE nonce=? AND state='pending' AND model_index=-1 AND expires_at > ? AND title = ?
          AND actor_id=? AND chat_id=? AND thread_id=? AND message_id=?`).run(
        nonce, scope.now, PTY_ACTION_TITLE, scope.actorId, scope.chatId, scope.threadId, scope.messageId,
      );
      if (update.changes !== 1) return null;
      const row = this.db.prepare(`SELECT nonce, actor_id, chat_id, thread_id, message_id,
        session_id, model_index, expires_at, title, analysis, server_id, scope_key
        FROM triage_actions WHERE nonce=?`).get(nonce) as
        | { nonce: string; actor_id: number; chat_id: number; thread_id: number; message_id: number;
            session_id: string; model_index: number; expires_at: number; title: string; analysis: string; server_id: string; scope_key: string }
        | undefined;
      if (!row) return null;
      return {
        nonce: row.nonce, actorId: row.actor_id, chatId: row.chat_id, threadId: row.thread_id,
        messageId: row.message_id, sessionId: row.session_id, modelIndex: row.model_index,
        expiresAt: row.expires_at, title: row.title, analysis: row.analysis, serverId: row.server_id,
        scopeKey: row.scope_key, state: "claimed",
      };
    })();
  }

  setState(nonce: string, state: "model_applied" | "completed" | "failed"): void {
    this.db.prepare("UPDATE triage_actions SET state=? WHERE nonce=? AND state IN ('pending','claimed','model_applied')")
      .run(state, nonce);
  }

  listPending(): readonly TriageAction[] {
    return (this.db.prepare("SELECT nonce, actor_id, chat_id, thread_id, message_id, session_id, model_index, expires_at, title, analysis, server_id, scope_key, state FROM triage_actions WHERE state='pending'").all() as
      Array<{ nonce: string; actor_id: number | null; chat_id: number; thread_id: number; message_id: number; session_id: string; model_index: number; expires_at: number; title: string; analysis: string; server_id: string; scope_key: string; state: TriageAction["state"] }>).map((row) => ({
      nonce: row.nonce, actorId: row.actor_id ?? 0, chatId: row.chat_id, threadId: row.thread_id,
      messageId: row.message_id, sessionId: row.session_id, modelIndex: row.model_index,
      expiresAt: row.expires_at, title: row.title, analysis: row.analysis,
      serverId: row.server_id, scopeKey: row.scope_key, state: row.state,
    }));
  }

  bindMessage(nonce: string, messageId: number): void {
    this.db.prepare("UPDATE triage_actions SET message_id=? WHERE nonce=? AND state='pending'")
      .run(messageId, nonce);
  }

  bindDelivery(nonce: string, actorId: number, messageId: number): void {
    this.db.prepare("UPDATE triage_actions SET actor_id=?, message_id=? WHERE nonce=? AND state='pending'")
      .run(actorId, messageId, nonce);
  }

  bindModelIndex(nonce: string, modelIndex: number): void {
    this.db.prepare("UPDATE triage_actions SET model_index=? WHERE nonce=? AND state='pending'")
      .run(modelIndex, nonce);
  }

  bindDeliveryAction(nonce: string, actorId: number, messageId: number, modelIndex: number): void {
    const result = this.db.prepare("UPDATE triage_actions SET actor_id=?, message_id=?, model_index=? WHERE nonce=? AND state='pending' AND expires_at > ?")
      .run(actorId, messageId, modelIndex, nonce, Date.now());
    if (result.changes !== 1) throw new Error("triage action expired before delivery binding");
  }

  close(): void {
    this.db.close();
  }
}
