import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { InlineKeyboard } from "grammy";
import { getRuntimePaths } from "../runtime/paths.js";
import type { DynamicModelError } from "./types.js";

export const MODEL_RESEARCH_CALLBACK_PREFIX = "devops:model_research:";
export const MODEL_RESEARCH_TTL_MS = 30 * 60 * 1000; // 30 minutes

export interface ModelResearchAction {
  readonly nonce: string;
  readonly actorId: number | null;
  readonly chatId: number;
  readonly threadId: number;
  readonly messageId: number;
  readonly models: readonly string[];
  readonly expiresAt: number;
  readonly state: "pending" | "claimed" | "completed" | "failed";
  readonly createdAt: number;
}

type ModelResearchActionRow = {
  readonly nonce: string;
  readonly actor_id: number | null;
  readonly chat_id: number;
  readonly thread_id: number;
  readonly message_id: number;
  readonly models_json: string;
  readonly expires_at: number;
  readonly state: "pending" | "claimed" | "completed" | "failed";
  readonly created_at: number;
};

export function newModelResearchNonce(): string {
  return randomBytes(12).toString("base64url");
}

export function isSafeModelResearchNonce(nonce: string): boolean {
  return /^[A-Za-z0-9_-]{16}$/.test(nonce);
}

export function parseModelResearchCallback(data: string): string | null {
  const match = /^devops:model_research:([A-Za-z0-9_-]{16})$/.exec(data);
  return match?.[1] ?? null;
}

export function buildModelResearchKeyboard(nonce: string): InlineKeyboard {
  return new InlineKeyboard().text("🔍 Исследовать лимиты моделей", `${MODEL_RESEARCH_CALLBACK_PREFIX}${nonce}`);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function buildNewModelsAlert(models: readonly string[]): string {
  const lines = models.map((m) => `• <code>${escapeHtml(m)}</code>`);
  return `⚡️ <b>Обнаружены новые модели CliProxy:</b>\n${lines.join("\n")}`;
}

export function buildDynamicModelErrorAlert(status: string, errors: readonly DynamicModelError[]): string {
  const header = `⚠️ <b>Проблема в работе плагина dynamic-model:</b>\nСтатус: <code>${escapeHtml(status)}</code>`;
  if (errors.length === 0) return header;
  const errorLines = errors.slice(0, 10).map((e) => `• [${escapeHtml(e.source)}/${escapeHtml(e.level)}] ${escapeHtml(e.message)}`);
  const suffix = errors.length > 10 ? `\n<i>... и ещё ${errors.length - 10} ошибок</i>` : "";
  return `${header}\n\nОшибки:\n${errorLines.join("\n")}${suffix}`;
}

export function buildDynamicModelRecoveredAlert(): string {
  return "✅ <b>Плагин cliproxy.dynamic-models восстановлен и работает штатно.</b>";
}

export function formatResearchReportHtml(rawReport: string): string {
  let safe = escapeHtml(rawReport);
  safe = safe.replace(/\*\*(.*?)\*\*/g, "<b>$1</b>");
  safe = safe.replace(/`([^`]+)`/g, "<code>$1</code>");
  return safe;
}

export function splitTextIntoChunks(text: string, maxChunkLength = 3900): string[] {
  if (text.length <= maxChunkLength) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= maxChunkLength) {
      chunks.push(remaining);
      break;
    }
    let splitIdx = remaining.lastIndexOf("\n", maxChunkLength);
    if (splitIdx < maxChunkLength / 2) {
      splitIdx = maxChunkLength;
    }
    chunks.push(remaining.slice(0, splitIdx));
    remaining = remaining.slice(splitIdx).trimStart();
  }
  return chunks;
}

export function selectResearchModel(models: readonly { providerID: string; id: string }[]): { providerID: string; modelID: string } {
  const PREFERRED = [
    "cliproxy/gemini-3.8-flash-high",
    "cliproxy/gpt-5.6-luna",
    "cliproxy/claude-sonnet-5-5-high",
    "cliproxy/gpt-6-luna",
    "cliproxy/gpt-5.5",
  ];
  for (const pref of PREFERRED) {
    const [p, m] = pref.split("/");
    const found = models.find((item) => item.providerID === p && item.id === m);
    if (found) return { providerID: p, modelID: m };
  }
  const first = models[0];
  if (first) return { providerID: first.providerID, modelID: first.id };
  return { providerID: "cliproxy", modelID: "gemini-3.8-flash-high" };
}

export function buildModelResearchPrompt(models: readonly string[]): string {
  const modelList = models.map((m) => `- ${m}`).join("\n");
  return `Ты выполняешь техническое исследование лимитов и характеристик новых LLM-моделей, появившихся в CliProxy.

Новые модели для анализа:
${modelList}

Для каждой модели (или семейства моделей, если они делят общие лимиты) определи и структурируй:
1. Провайдер и назначение (семейство, поколение, ключевые сценарии: coding, reasoning, fast, multimodal).
2. Лимиты запросов (Rate Limits):
   - RPM (Requests Per Minute)
   - RPD (Requests Per Day)
   - TPM (Tokens Per Minute), если применимо
3. Контекст и генерация:
   - Размер контекстного окна (input context tokens)
   - Максимальный размер вывода (max output / generation tokens)
4. Thinking / Reasoning:
   - Поддерживаемые уровни thinking (low/medium/high/xhigh), влияют ли thinking-токены на лимит вывода и квоту.
5. Специфика тарифного плана Google AI Pro / Antigravity / CliProxy:
   - Доступность на тарифе Google AI Pro ($19.99/мес), скорость списания 5-часового и недельного пула квоты, поведение при исчерпании (fallback/cooldown).

Предоставь четкий, структурированный технический отчет на русском языке.`;
}

export class ModelResearchActionStore {
  private readonly db: Database.Database;

  constructor(databasePath = path.join(getRuntimePaths().appHome, "devops-triage.sqlite")) {
    this.db = new Database(databasePath, { timeout: 5_000 });
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.pragma("busy_timeout = 5000");
    this.db.exec(`CREATE TABLE IF NOT EXISTS model_research_actions (
      nonce TEXT PRIMARY KEY,
      actor_id INTEGER,
      chat_id INTEGER NOT NULL,
      thread_id INTEGER NOT NULL,
      message_id INTEGER NOT NULL,
      models_json TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending','claimed','completed','failed')),
      created_at INTEGER NOT NULL
    )`);
  }

  issue(input: {
    readonly nonce: string;
    readonly actorId?: number | null;
    readonly chatId: number;
    readonly threadId: number;
    readonly messageId?: number;
    readonly models: readonly string[];
    readonly expiresAt: number;
  }): void {
    if (!isSafeModelResearchNonce(input.nonce) || !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= 0) {
      throw new TypeError("invalid model research action identity or expiry");
    }
    this.db.prepare(`INSERT INTO model_research_actions
      (nonce, actor_id, chat_id, thread_id, message_id, models_json, expires_at, state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(
      input.nonce,
      input.actorId ?? null,
      input.chatId,
      input.threadId,
      input.messageId ?? 0,
      JSON.stringify(input.models),
      input.expiresAt,
      Date.now(),
    );
  }

  bindDelivery(nonce: string, messageId: number, actorId?: number | null): void {
    this.db.prepare(`UPDATE model_research_actions SET message_id = ?, actor_id = COALESCE(actor_id, ?) WHERE nonce = ?`)
      .run(messageId, actorId ?? null, nonce);
  }

  claim(nonce: string, scope: {
    readonly actorId?: number | null;
    readonly chatId: number;
    readonly threadId: number;
    readonly messageId: number;
    readonly now: number;
  }): ModelResearchAction | null {
    return this.db.transaction((): ModelResearchAction | null => {
      const row = this.db.prepare(`SELECT * FROM model_research_actions WHERE nonce = ?`).get(nonce) as ModelResearchActionRow | undefined;
      if (!row || row.state !== "pending" || row.expires_at <= scope.now) {
        return null;
      }
      if (row.chat_id !== scope.chatId || row.thread_id !== scope.threadId || row.message_id !== scope.messageId) {
        return null;
      }
      if (row.actor_id !== null && scope.actorId !== undefined && scope.actorId !== null && row.actor_id !== scope.actorId) {
        return null;
      }

      const res = this.db.prepare(`UPDATE model_research_actions SET state = 'claimed', actor_id = COALESCE(actor_id, ?) WHERE nonce = ? AND state = 'pending'`)
        .run(scope.actorId ?? null, nonce);
      if (res.changes !== 1) return null;

      let models: string[] = [];
      try {
        models = JSON.parse(row.models_json);
      } catch {
        models = [];
      }

      return {
        nonce: row.nonce,
        actorId: scope.actorId ?? row.actor_id,
        chatId: row.chat_id,
        threadId: row.thread_id,
        messageId: row.message_id,
        models,
        expiresAt: row.expires_at,
        state: "claimed",
        createdAt: row.created_at,
      };
    })();
  }

  setState(nonce: string, state: "completed" | "failed"): void {
    this.db.prepare(`UPDATE model_research_actions SET state = ? WHERE nonce = ?`).run(state, nonce);
  }

  listPending(): readonly ModelResearchAction[] {
    const rows = this.db.prepare(`SELECT * FROM model_research_actions WHERE state = 'pending'`).all() as ModelResearchActionRow[];
    return rows.map((row) => ({
      nonce: row.nonce,
      actorId: row.actor_id,
      chatId: row.chat_id,
      threadId: row.thread_id,
      messageId: row.message_id,
      models: JSON.parse(row.models_json),
      expiresAt: row.expires_at,
      state: row.state,
      createdAt: row.created_at,
    }));
  }

  pruneExpired(now: number): void {
    this.db.prepare(`UPDATE model_research_actions SET state = 'failed' WHERE state = 'pending' AND expires_at <= ?`).run(now);
  }

  close(): void {
    this.db.close();
  }
}
