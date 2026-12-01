import fs from "node:fs/promises";
import path from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";
import { esc } from "./formatter.js";
import { t } from "../i18n/index.js";

export const DEFAULT_ALERT_OUTBOX_PATH = "/var/opt/opencode-devops/state/alert-outbox.jsonl";
const MAX_RECENT_IDS = 500;
const EVENT_KEYS = [
  "id",
  "created_at",
  "host",
  "kind",
  "action",
  "pid",
  "error_class",
  "message",
] as const;
const ERROR_CLASSES = [
  "gh_issue_comment_failed",
  "gh_issue_create_failed",
  "comment_limit_reached",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorClass(value: unknown): value is AlertOutboxEvent["error_class"] {
  return typeof value === "string" && ERROR_CLASSES.some((candidate) => candidate === value);
}

export type AlertOutboxEvent = {
  readonly id: string;
  readonly created_at: string;
  readonly host: string;
  readonly kind: string;
  readonly action: string;
  readonly pid: number | null;
  readonly error_class: (typeof ERROR_CLASSES)[number];
  readonly message: string;
};

export interface AlertTopicManager {
  sendAlert(html: string): Promise<void>;
}

export interface AlertOutbox {
  tick(): Promise<void>;
}

export interface AlertOutboxOptions {
  readonly outboxPath?: string;
  readonly cursorPath?: string;
}

type Cursor = {
  readonly offset: number;
  readonly deliveredIds: readonly string[];
};

function parseEvent(value: unknown): AlertOutboxEvent | undefined {
  if (!isRecord(value)) return undefined;
  const record = value;
  if (
    Object.keys(record).length !== EVENT_KEYS.length ||
    !EVENT_KEYS.every((key) => Object.hasOwn(record, key))
  ) return undefined;
  const { id, created_at, host, kind, action, pid, error_class, message } = record;
  if (
    typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id) ||
    typeof created_at !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|\+00:00)$/.test(created_at) ||
    Number.isNaN(Date.parse(created_at)) ||
    typeof host !== "string" || host.length > 64 ||
    typeof kind !== "string" || kind.length > 64 ||
    typeof action !== "string" || action.length > 64 ||
    !(pid === null || (typeof pid === "number" && Number.isInteger(pid))) ||
    !isErrorClass(error_class) ||
    typeof message !== "string" || message.length > 200
  ) return undefined;
  return {
    id,
    created_at,
    host,
    kind,
    action,
    pid,
    error_class,
    message,
  };
}

async function readCursor(filePath: string): Promise<Cursor> {
  try {
    const raw: unknown = JSON.parse(await fs.readFile(filePath, "utf8"));
    if (!isRecord(raw)) return { offset: 0, deliveredIds: [] };
    const data = raw;
    return typeof data.offset === "number" && Number.isSafeInteger(data.offset) && data.offset >= 0 &&
      Array.isArray(data.deliveredIds) && data.deliveredIds.every((id) => typeof id === "string")
      ? { offset: data.offset, deliveredIds: data.deliveredIds.slice(-MAX_RECENT_IDS) }
      : { offset: 0, deliveredIds: [] };
  } catch (error) {
    if (error instanceof SyntaxError) return { offset: 0, deliveredIds: [] };
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { offset: 0, deliveredIds: [] };
    }
    throw error;
  }
}

async function writeCursor(filePath: string, cursor: Cursor): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(temporaryPath, JSON.stringify(cursor), { mode: 0o600 });
  await fs.rename(temporaryPath, filePath);
  await fs.chmod(filePath, 0o600);
}

function renderAlert(event: AlertOutboxEvent): string {
  return t("devops.alert.publish_failure", {
    host: esc(event.host),
    kind: esc(event.kind),
    action: esc(event.action),
    pid: event.pid ?? "—",
    errorClass: esc(event.error_class),
    message: esc(event.message),
  });
}

export class AlertOutboxConsumer {
  private readonly outboxPath: string;
  private readonly cursorPath: string;

  constructor(private readonly topicManager: AlertTopicManager, options: AlertOutboxOptions = {}) {
    this.outboxPath = options.outboxPath ?? DEFAULT_ALERT_OUTBOX_PATH;
    this.cursorPath = options.cursorPath ?? path.join(getRuntimePaths().runDirPath, "devops-alert-outbox-cursor.json");
  }

  async tick(): Promise<void> {
    let content: Buffer;
    try {
      content = await fs.readFile(this.outboxPath);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }

    const cursor = await readCursor(this.cursorPath);
    if (cursor.offset > content.length) {
      logger.warn("[AlertOutbox] Cursor offset exceeds outbox size; restarting at beginning");
    }
    let offset = cursor.offset <= content.length ? cursor.offset : 0;
    let deliveredIds = [...cursor.deliveredIds];
    const text = content.subarray(offset).toString("utf8");
    const lines = text.split("\n");
    lines.pop();
    if (!text.endsWith("\n")) lines.pop();
    for (const line of lines) {
      const nextOffset = offset + Buffer.byteLength(`${line}\n`, "utf8");
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        logger.warn("[AlertOutbox] Skipping invalid JSON line");
        offset = nextOffset;
        await writeCursor(this.cursorPath, { offset, deliveredIds });
        continue;
      }
      const event = parseEvent(raw);
      if (!event) {
        logger.warn("[AlertOutbox] Skipping event with invalid schema");
      } else if (!deliveredIds.includes(event.id)) {
        await this.topicManager.sendAlert(renderAlert(event));
        deliveredIds = [...deliveredIds, event.id].slice(-MAX_RECENT_IDS);
      }
      offset = nextOffset;
      await writeCursor(this.cursorPath, { offset, deliveredIds });
    }
  }
}
