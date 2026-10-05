import { opencodeClient } from "../opencode/client.js";
import type { MessageInfo } from "../opencode/types.js";
import { logger } from "../utils/logger.js";

export type SessionHistoryItem = {
  role: "user" | "assistant";
  text: string;
  created: number;
};

export type SessionHistoryClient = Pick<typeof opencodeClient, "message">;

function normalizeText(text: string): string | null {
  const normalized = text.trim();
  return normalized.length > 0 ? normalized : null;
}

export function extractTextFromMessage(message: MessageInfo): string | null {
  switch (message.type) {
    case "user":
      return normalizeText(message.text);
    case "assistant":
      return normalizeText(
        message.content
          .flatMap((content) => {
            switch (content.type) {
              case "text":
                return [content.text];
              case "reasoning":
              case "tool":
                return [];
              default:
                return assertNever(content);
            }
          })
          .join(""),
      );
    case "agent-switched":
    case "model-switched":
    case "location-switched":
    case "synthetic":
    case "system":
    case "skill":
    case "shell":
    case "compaction":
    case "idle":
      return null;
    default:
      return assertNever(message);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected message variant: ${JSON.stringify(value)}`);
}

export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  const clipped = text.slice(0, Math.max(0, maxLength - 3)).trimEnd();
  return `${clipped}...`;
}

export async function loadSessionHistoryItems(
  sessionId: string,
  directory: string,
  limit?: number,
  client: SessionHistoryClient = opencodeClient,
): Promise<SessionHistoryItem[]> {
  try {
    const parameters = {
      sessionID: sessionId,
      ...(typeof limit === "number" ? { limit } : {}),
    };

    const messages = (await client.message.list(parameters)).data;

    return messages
      .map((message, index) => {
        const role = message.type;
        if (role !== "user" && role !== "assistant") {
          return null;
        }

        const text = extractTextFromMessage(message);
        if (!text) {
          return null;
        }

        return {
          role,
          text,
          created: message.time.created,
          sourceIndex: index,
        } satisfies SessionHistoryItem & { sourceIndex: number };
      })
      .filter((item): item is SessionHistoryItem & { sourceIndex: number } => Boolean(item))
      .sort((left, right) => {
        if (right.created !== left.created) {
          return right.created - left.created;
        }

        return right.sourceIndex - left.sourceIndex;
      })
      .map(({ sourceIndex: _sourceIndex, ...item }) => item);
  } catch (err) {
    logger.error("[SessionHistory] Error loading session history:", err);
    return [];
  }
}

export async function loadLastAssistantMessage(
  sessionId: string,
  directory: string,
  client: SessionHistoryClient = opencodeClient,
): Promise<SessionHistoryItem | null> {
  const items = await loadSessionHistoryItems(sessionId, directory, undefined, client);
  return items.find((item) => item.role === "assistant") ?? null;
}

export async function loadLastVisibleTurn(
  sessionId: string,
  directory: string,
  client: SessionHistoryClient = opencodeClient,
): Promise<SessionHistoryItem | null> {
  const items = await loadSessionHistoryItems(sessionId, directory, undefined, client);
  return items[0] ?? null;
}
