import fs from "node:fs/promises";
import { waitForScheduledTaskResult } from "../scheduled-task/executor.js";
import { getClientForScope } from "../server/client-scope.js";
import { logger } from "../utils/logger.js";
import { applySessionSelection, type SessionSelection } from "./session/selection.js";

export interface OneShotPromptOptions {
  scopeKey: string;
  directory: string;
  title: string;
  prompt: string;
  selection: SessionSelection;
  /** Attachments such as a `data:image/jpeg;base64,…` page image; omitted from the prompt when unset. */
  files?: ReadonlyArray<{ uri: string; name?: string }>;
  /** Overrides the general scheduled-task execution timeout for this call. */
  timeoutMs?: number;
}

/**
 * Runs a single prompt in a temporary OpenCode session and returns the assistant text.
 * The session is created in `directory` and always removed afterwards. It is never bound
 * to a topic or made the current session, so its output is not delivered to chats.
 */
export async function runOneShotPrompt(options: OneShotPromptOptions): Promise<string> {
  const { client } = await getClientForScope(options.scopeKey);
  await fs.mkdir(options.directory, { recursive: true });

  const session = await client.session.create({
    location: { directory: options.directory },
    title: options.title,
  });

  try {
    await applySessionSelection(client, session.id, options.selection);
    await client.session.prompt({
      sessionID: session.id,
      text: options.prompt,
      ...(options.files?.length ? { files: options.files } : {}),
    });
    return await waitForScheduledTaskResult(client, options.title, session.id, options.directory, options.timeoutMs);
  } finally {
    try {
      await client.session.remove({ sessionID: session.id });
    } catch (error) {
      logger.warn(`[OneShot] Failed to delete temporary session: sessionId=${session.id}`, error);
    }
  }
}
