import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const CONFIRMATION_TTL_MS = 15 * 60 * 1000;
const TERMINAL_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_RECORDS = 500;

export type ConfirmationState = "pending" | "claimed" | "completed" | "failed" | "expired";
export type ConfirmationContext = {
  readonly chatId: number;
  readonly threadId?: number;
  readonly messageId: number;
};
export type NewConfirmation = ConfirmationContext & {
  readonly fileId: string;
  readonly filename: string;
  readonly declaredSizeBytes: number;
  readonly now: number;
};
export type LargeMediaConfirmation = ConfirmationContext & {
  readonly token: string;
  readonly fileId: string;
  readonly filename: string;
  readonly declaredSizeBytes: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly state: ConfirmationState;
  readonly claimedAt?: number;
  readonly promptMessageId?: number;
};
export type ClaimResult = "claimed" | "already-claimed-or-terminal" | "expired" | "scope-mismatch" | "unknown";

type ConfirmationRow = {
  readonly token: string;
  readonly chat_id: number;
  readonly thread_id: number | null;
  readonly source_message_id: number;
  readonly prompt_message_id: number | null;
  readonly file_id: string;
  readonly filename: string;
  readonly declared_size_bytes: number;
  readonly created_at: number;
  readonly expires_at: number;
  readonly state: ConfirmationState;
  readonly claimed_at: number | null;
};

function toConfirmation(row: ConfirmationRow): LargeMediaConfirmation {
  return {
    token: row.token,
    chatId: row.chat_id,
    ...(row.thread_id === null ? {} : { threadId: row.thread_id }),
    messageId: row.source_message_id,
    fileId: row.file_id,
    filename: row.filename,
    declaredSizeBytes: row.declared_size_bytes,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    state: row.state,
    ...(row.prompt_message_id === null ? {} : { promptMessageId: row.prompt_message_id }),
    ...(row.claimed_at === null ? {} : { claimedAt: row.claimed_at }),
  };
}

export class LargeMediaConfirmationStore {
  private readonly db: Database.Database;
  private readonly claimPending;
  private readonly bindPrompt;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path);
    this.db.pragma("secure_delete = ON");
    this.db.pragma("journal_mode = WAL");
    const existingColumns = this.db.prepare("PRAGMA table_info(large_media_confirmations)").all()
      .flatMap((column) => typeof column === "object" && column !== null && "name" in column && typeof column.name === "string"
        ? [{ name: column.name }]
        : []);
    if (existingColumns.length > 0 && (
      !existingColumns.some(({ name }) => name === "prompt_message_id")
      || !existingColumns.some(({ name }) => name === "source_message_id")
    )) {
      this.db.close();
      throw new Error("Large-media confirmation database schema is incompatible");
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS large_media_confirmations (
      token TEXT PRIMARY KEY,
      chat_id INTEGER NOT NULL,
      thread_id INTEGER,
      source_message_id INTEGER NOT NULL,
      prompt_message_id INTEGER,
      file_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      declared_size_bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending','claimed','completed','failed','expired')),
      claimed_at INTEGER,
      consumed_at INTEGER
    )`);
    this.db.exec("CREATE INDEX IF NOT EXISTS large_media_confirmations_state_created ON large_media_confirmations(state, created_at)");
    this.db.pragma("synchronous = FULL");
    chmodSync(path, 0o600);
    this.claimPending = this.db.prepare(`UPDATE large_media_confirmations
      SET state = 'claimed', claimed_at = ? WHERE token = ? AND state = 'pending'
        AND chat_id = ? AND thread_id IS ? AND prompt_message_id = ? AND expires_at > ?`);
    this.bindPrompt = this.db.prepare(`UPDATE large_media_confirmations
      SET prompt_message_id = ? WHERE token = ? AND state = 'pending' AND prompt_message_id IS NULL`);
  }

  createPending(input: NewConfirmation): LargeMediaConfirmation {
    this.prune(input.now);
    const token = randomBytes(16).toString("hex");
    const createdAt = input.now;
    const expiresAt = createdAt + CONFIRMATION_TTL_MS;
    this.db.transaction(() => {
      const count = this.db.prepare("SELECT COUNT(*) AS count FROM large_media_confirmations WHERE state = 'pending'")
        .get() as { readonly count: number };
      if (count.count >= MAX_RECORDS) throw new Error("Too many large media confirmations are pending");
      this.db.prepare(`INSERT INTO large_media_confirmations
        (token, chat_id, thread_id, source_message_id, file_id, filename, declared_size_bytes, created_at, expires_at, state)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`).run(
        token,
        input.chatId,
        input.threadId ?? null,
        input.messageId,
        input.fileId,
        input.filename,
        input.declaredSizeBytes,
        createdAt,
        expiresAt,
      );
    })();
    return {
      token,
      chatId: input.chatId,
      ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      messageId: input.messageId,
      fileId: input.fileId,
      filename: input.filename,
      declaredSizeBytes: input.declaredSizeBytes,
      createdAt,
      expiresAt,
      state: "pending",
    };
  }

  bindPromptMessage(token: string, promptMessageId: number): void {
    const result = this.db.transaction(() => this.bindPrompt.run(promptMessageId, token))();
    if (result.changes !== 1) throw new Error("Confirmation prompt could not be bound");
  }

  rejectIfPending(token: string, now = Date.now()): void {
    this.db.prepare("UPDATE large_media_confirmations SET state = 'failed', consumed_at = ? WHERE token = ? AND state = 'pending'").run(now, token);
    this.db.pragma("wal_checkpoint(TRUNCATE)");
  }

  claim(token: string, context: ConfirmationContext, now: number): ClaimResult {
    const row = this.db.prepare("SELECT * FROM large_media_confirmations WHERE token = ?")
      .get(token) as ConfirmationRow | undefined;
    if (!row) return "unknown";
    const scopeMatches = row.chat_id === context.chatId && row.thread_id === (context.threadId ?? null) && row.prompt_message_id === context.messageId;
    if (!scopeMatches) return "scope-mismatch";
    if (row.state !== "pending") return "already-claimed-or-terminal";
    if (now >= row.expires_at) {
      this.db.prepare("UPDATE large_media_confirmations SET state = 'expired', consumed_at = ? WHERE token = ? AND state = 'pending'").run(now, token);
      return "expired";
    }
    const result = this.claimPending.run(now, token, context.chatId, context.threadId ?? null, context.messageId, now);
    return result.changes === 1 ? "claimed" : "already-claimed-or-terminal";
  }

  failInterruptedClaims(now: number): void {
    this.db.prepare("UPDATE large_media_confirmations SET state = 'failed', consumed_at = ? WHERE state = 'claimed'").run(now);
    this.db.pragma("wal_checkpoint(TRUNCATE)");
  }

  get(token: string): LargeMediaConfirmation | null {
    const row = this.db.prepare("SELECT * FROM large_media_confirmations WHERE token = ?")
      .get(token) as ConfirmationRow | undefined;
    return row ? toConfirmation(row) : null;
  }

  markTerminal(token: string, state: "completed" | "failed", now: number): void {
    this.db.prepare("UPDATE large_media_confirmations SET state = ?, consumed_at = ? WHERE token = ? AND state = 'claimed'")
      .run(state, now, token);
    this.prune(now);
    this.db.pragma("wal_checkpoint(TRUNCATE)");
  }

  close(): void {
    this.db.pragma("wal_checkpoint(TRUNCATE)");
    this.db.close();
  }

  prune(now: number): void {
    this.db.prepare(`UPDATE large_media_confirmations SET state = 'expired'
      WHERE state = 'pending' AND expires_at <= ?`).run(now);
    this.db.prepare(`DELETE FROM large_media_confirmations
      WHERE (state IN ('completed','failed','expired') AND created_at <= ?)
         OR (state = 'pending' AND consumed_at IS NOT NULL AND consumed_at <= ?)`)
      .run(now - TERMINAL_RETENTION_MS, now - TERMINAL_RETENTION_MS);
    const count = this.db.prepare("SELECT COUNT(*) AS count FROM large_media_confirmations")
      .get() as { readonly count: number };
    if (count.count > MAX_RECORDS) {
      const pending = this.db.prepare("SELECT COUNT(*) AS count FROM large_media_confirmations WHERE state = 'pending'")
        .get() as { readonly count: number };
      const removable = Math.min(count.count - MAX_RECORDS, count.count - pending.count);
      if (removable <= 0) return;
      this.db.prepare(`DELETE FROM large_media_confirmations WHERE token IN (
        SELECT token FROM large_media_confirmations WHERE state IN ('completed','failed','expired') OR consumed_at IS NOT NULL
        ORDER BY created_at ASC LIMIT ?
      )`).run(removable);
    }
    this.db.pragma("wal_checkpoint(TRUNCATE)");
  }

}
