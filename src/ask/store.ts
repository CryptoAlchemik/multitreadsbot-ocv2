import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getRuntimePaths } from "../runtime/paths.js";

export type AskRole = "user" | "assistant";

export interface AskNode {
  id: number;
  chatId: number;
  parentId: number | null;
  role: AskRole;
  content: string;
  model: string | null;
  authorId: number | null;
  createdAt: number;
  images: AskImage[];
}

export interface AskImage {
  mime: string;
  data: Buffer;
}

export interface AskExchangeInput {
  chatId: number;
  parentId: number | null;
  user: { content: string; authorId: number | null; messageId: number; images?: AskImage[] };
  assistant: { content: string; model: string; messageIds: number[] };
}

interface NodeRow {
  id: number;
  chat_id: number;
  parent_id: number | null;
  role: AskRole;
  content: string;
  model: string | null;
  author_id: number | null;
  created_at: number;
}

// Dialogue = tree. Every node is one turn; a branch is the parent chain of the node a user replied to.
// Several Telegram messages (answer chunks) may point to the same node.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS ask_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  parent_id INTEGER REFERENCES ask_nodes(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  model TEXT,
  author_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ask_nodes_parent ON ask_nodes(parent_id);
CREATE TABLE IF NOT EXISTS ask_messages (
  chat_id INTEGER NOT NULL,
  tg_message_id INTEGER NOT NULL,
  node_id INTEGER NOT NULL REFERENCES ask_nodes(id) ON DELETE CASCADE,
  PRIMARY KEY (chat_id, tg_message_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_ask_messages_node ON ask_messages(node_id);
CREATE TABLE IF NOT EXISTS ask_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id INTEGER NOT NULL REFERENCES ask_nodes(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ask_images_node ON ask_images(node_id);
CREATE TABLE IF NOT EXISTS ask_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ask_admins (
  user_id INTEGER PRIMARY KEY, added_by INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ask_allowed_users (
  user_id INTEGER PRIMARY KEY, added_by INTEGER, created_at INTEGER NOT NULL
);
`;

function toNode(row: NodeRow): AskNode {
  return {
    id: row.id,
    chatId: row.chat_id,
    parentId: row.parent_id,
    role: row.role,
    content: row.content,
    model: row.model,
    authorId: row.author_id,
    createdAt: row.created_at,
    images: [],
  };
}

export class AskStore {
  private readonly db: Database.Database;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.db = new Database(databasePath, { timeout: 5_000 });
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  findNodeByMessage(chatId: number, messageId: number): AskNode | undefined {
    const row = this.db
      .prepare(
        `SELECT n.* FROM ask_messages m JOIN ask_nodes n ON n.id = m.node_id
         WHERE m.chat_id = ? AND m.tg_message_id = ?`,
      )
      .get(chatId, messageId) as NodeRow | undefined;
    return row ? toNode(row) : undefined;
  }

  /** Parent chain of a node, oldest first, at most `limit` nodes ending with the node itself. */
  getChain(nodeId: number, limit: number): AskNode[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE chain(id, parent_id, chat_id, role, content, model, author_id, created_at, depth) AS (
           SELECT id, parent_id, chat_id, role, content, model, author_id, created_at, 1
             FROM ask_nodes WHERE id = ?
           UNION ALL
           SELECT n.id, n.parent_id, n.chat_id, n.role, n.content, n.model, n.author_id, n.created_at, c.depth + 1
             FROM ask_nodes n JOIN chain c ON n.id = c.parent_id WHERE c.depth < ?
         )
         SELECT * FROM chain ORDER BY depth DESC`,
      )
      .all(nodeId, limit) as NodeRow[];
    const nodes = rows.map(toNode);
    const imageQuery = this.db.prepare(
      `SELECT mime, data FROM ask_images WHERE node_id = ? ORDER BY id`,
    );
    for (const node of nodes) {
      node.images = imageQuery.all(node.id) as AskImage[];
    }
    return nodes;
  }

  /** Stores a finished question/answer pair atomically; a failed LLM call leaves no trace. */
  recordExchange(input: AskExchangeInput): { userNodeId: number; assistantNodeId: number } {
    const insertNode = this.db.prepare(
      `INSERT INTO ask_nodes (chat_id, parent_id, role, content, model, author_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const link = this.db.prepare(
      `INSERT OR REPLACE INTO ask_messages (chat_id, tg_message_id, node_id) VALUES (?, ?, ?)`,
    );
    return this.db.transaction(() => {
      const now = Date.now();
      const userNodeId = Number(
        insertNode.run(
          input.chatId,
          input.parentId,
          "user",
          input.user.content,
          null,
          input.user.authorId,
          now,
        ).lastInsertRowid,
      );
      const assistantNodeId = Number(
        insertNode.run(
          input.chatId,
          userNodeId,
          "assistant",
          input.assistant.content,
          input.assistant.model,
          null,
          now,
        ).lastInsertRowid,
      );
      const insertImage = this.db.prepare(
        `INSERT INTO ask_images (node_id, mime, data) VALUES (?, ?, ?)`,
      );
      for (const image of input.user.images ?? []) {
        insertImage.run(userNodeId, image.mime, image.data);
      }
      link.run(input.chatId, input.user.messageId, userNodeId);
      for (const messageId of input.assistant.messageIds) {
        link.run(input.chatId, messageId, assistantNodeId);
      }
      return { userNodeId, assistantNodeId };
    })();
  }

  getSetting(key: string): string | undefined {
    const row = this.db.prepare(`SELECT value FROM ask_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) {
      this.db.prepare(`DELETE FROM ask_settings WHERE key = ?`).run(key);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO ask_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  hasUser(table: "ask_admins" | "ask_allowed_users", userId: number): boolean {
    return this.db.prepare(`SELECT 1 FROM ${table} WHERE user_id = ?`).get(userId) !== undefined;
  }

  addUser(table: "ask_admins" | "ask_allowed_users", userId: number, addedBy: number): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO ${table} (user_id, added_by, created_at) VALUES (?, ?, ?)`)
      .run(userId, addedBy, Date.now());
  }

  removeUser(table: "ask_admins" | "ask_allowed_users", userId: number): void {
    this.db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
  }

  listUsers(table: "ask_admins" | "ask_allowed_users"): number[] {
    const rows = this.db.prepare(`SELECT user_id FROM ${table} ORDER BY created_at`).all() as {
      user_id: number;
    }[];
    return rows.map((row) => row.user_id);
  }

  close(): void {
    this.db.close();
  }
}

let instance: AskStore | null = null;

export function getAskStore(): AskStore {
  instance ??= new AskStore(path.join(getRuntimePaths().appHome, "ask.sqlite"));
  return instance;
}

export function resetAskStoreForTests(): void {
  instance?.close();
  instance = null;
}
