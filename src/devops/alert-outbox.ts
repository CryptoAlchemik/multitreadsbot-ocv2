/**
 * Consumes the watchdog alert outbox (JSONL) and delivers each valid event once.
 *
 * Event contract: `id` must be 64 lowercase hex characters. Producer contract gap:
 * the outbox row has no `signature` (or other recomputable field), so the consumer
 * cannot verify `id` as SHA-256 of the row. The producer must add a signature or
 * another recomputable field; until then the consumer only checks the format.
 * See docs/superpowers/specs/2026-09-16-devops-integration-design.md (section 6).
 */
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";
import { esc } from "./formatter.js";
import { t } from "../i18n/index.js";

export const DEFAULT_ALERT_OUTBOX_PATH = "/var/opt/opencode-devops/state/alert-outbox.jsonl";
const MAX_RECENT_IDS = 200;
const MAX_SENDS_PER_TICK = 10;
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
  "watchdog_finding",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorClass(value: unknown): value is AlertOutboxEvent["error_class"] {
  return typeof value === "string" && ERROR_CLASSES.some((candidate) => candidate === value);
}

function isStrictIso8601(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
      hour > 23 || minute > 59 || second > 59) return false;
  return !Number.isNaN(Date.parse(value));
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
    typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) ||
    !isStrictIso8601(created_at) ||
    typeof host !== "string" || host.length > 64 ||
    typeof kind !== "string" || kind.length > 64 ||
    typeof action !== "string" || action.length > 64 ||
    !(pid === null || (typeof pid === "number" && Number.isInteger(pid) && pid >= 1 && pid <= 4_194_304)) ||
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

async function readCursor(filePath: string): Promise<Cursor | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    data = undefined;
  }
  if (
    isRecord(data) && typeof data.offset === "number" && Number.isSafeInteger(data.offset) && data.offset >= 0 &&
    Array.isArray(data.deliveredIds) && data.deliveredIds.every((id) => typeof id === "string")
  ) {
    return { offset: data.offset, deliveredIds: data.deliveredIds.slice(-MAX_RECENT_IDS) };
  }
  await fs.rename(filePath, `${filePath}.corrupt`);
  return undefined;
}

async function writeCursor(filePath: string, cursor: Cursor): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(cursor));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(temporaryPath, filePath);
}

function renderAlert(event: AlertOutboxEvent): string {
  return t("devops.alert.publish_failure", {
    host: esc(event.host),
    kind: esc(event.kind),
    action: esc(event.action),
    pid: event.pid ?? "-",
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
    if (!cursor) {
      await writeCursor(this.cursorPath, { offset: content.lastIndexOf(10) + 1, deliveredIds: [] });
      logger.warn("[AlertOutbox] Cursor missing or corrupt; initialized at end of outbox");
      return;
    }
    if (cursor.offset > content.length) {
      logger.warn("[AlertOutbox] Cursor offset exceeds outbox size; restarting at beginning");
    }
    let offset = cursor.offset <= content.length ? cursor.offset : 0;
    let deliveredIds = [...cursor.deliveredIds];
    let sends = 0;
    for (let lineEnd = content.indexOf(10, offset); lineEnd !== -1; lineEnd = content.indexOf(10, offset)) {
      const line = content.subarray(offset, lineEnd).toString("utf8");
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        logger.warn("[AlertOutbox] Skipping invalid JSON line");
        offset = lineEnd + 1;
        await writeCursor(this.cursorPath, { offset, deliveredIds });
        continue;
      }
      const event = parseEvent(raw);
      if (!event) {
        logger.warn("[AlertOutbox] Skipping event with invalid schema");
      } else if (!deliveredIds.includes(event.id)) {
        await this.topicManager.sendAlert(renderAlert(event));
        deliveredIds = [...deliveredIds, event.id].slice(-MAX_RECENT_IDS);
        sends += 1;
      }
      offset = lineEnd + 1;
      await writeCursor(this.cursorPath, { offset, deliveredIds });
      if (sends >= MAX_SENDS_PER_TICK) break;
    }
  }
}
