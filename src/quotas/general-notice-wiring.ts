import { config } from "../config.js";
import { deliverGeneralQuotaNotice, type GeneralQuotaTarget } from "./general-notice.js";
import { renderProfileNotice } from "./general-notice-render.js";

export { renderProfileNotice };

/**
 * Explicit General target from config. Returns undefined unless BOTH keys are set, so an
 * incomplete config fails closed to target-unconfigured. Never reads devops.chatId.
 */
export function getGeneralQuotaTarget(): GeneralQuotaTarget | undefined {
  const { generalChatId, generalThreadId } = config.quotaRouting;
  if (generalChatId === undefined || generalThreadId === undefined) return undefined;
  return { chatId: generalChatId, threadId: generalThreadId };
}

/** Sends through the bot API with the explicit topic thread. Errors propagate to the sender. */
export function makeGeneralQuotaSender(api: { sendMessage: (chatId: number, text: string, options: { message_thread_id: number }) => Promise<unknown> }) {
  return async (target: GeneralQuotaTarget, text: string): Promise<void> => {
    await api.sendMessage(target.chatId, text, { message_thread_id: target.threadId });
  };
}

/**
 * Production seam for a real configured-profile change. Called after selectQuotaProfile with its
 * boolean result: a no-op (changed === false) sends nothing. Exactly one notice per real change,
 * deduplicated by the transition id in the sender.
 */
export async function notifyGeneralQuotaProfileChange(input: {
  readonly changed: boolean;
  readonly target: GeneralQuotaTarget | undefined;
  readonly send: (target: GeneralQuotaTarget, text: string) => Promise<void>;
  readonly from: string;
  readonly to: string;
}): Promise<void> {
  if (!input.changed) return;
  await deliverGeneralQuotaNotice({
    target: input.target,
    send: input.send,
    render: (pending) => renderProfileNotice(pending),
  });
}
