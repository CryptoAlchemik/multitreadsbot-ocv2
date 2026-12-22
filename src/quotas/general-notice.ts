import { recordQuotaNoticeOutcome } from "../settings/manager.js";

/** Explicit General topic target from config (never devops.chatId, never enumerated). */
export interface GeneralQuotaTarget {
  readonly chatId: number;
  readonly threadId: number;
}

export type GeneralQuotaNoticeOutcome = "sent" | "duplicate" | "failed" | "target-unconfigured" | "none";

/**
 * Delivers the pending global quota transition to the General target, once.
 * The claim is persisted before the send, so concurrent callers see it in flight. Dedup is by
 * transition id in deliveredTransitionIds, so it survives restart. A delivery error is recorded as
 * failed, the claim is released for a retry, and nothing is rerouted to another chat.
 */
export async function deliverGeneralQuotaNotice(input: {
  readonly target: GeneralQuotaTarget | undefined;
  readonly send: (target: GeneralQuotaTarget, text: string) => Promise<void>;
  readonly render: (pending: { from: string; to: string }) => string;
}): Promise<GeneralQuotaNoticeOutcome> {
  if (!input.target) {
    await recordQuotaNoticeOutcome({ status: "target-unconfigured" });
    return "target-unconfigured";
  }
  const claim = await recordQuotaNoticeOutcome({ claim: true });
  if (claim.kind !== "claimed") return claim.kind;
  try {
    await input.send(input.target, input.render(claim.pending));
  } catch {
    await recordQuotaNoticeOutcome({ status: "failed" });
    return "failed";
  }
  await recordQuotaNoticeOutcome({ status: "sent", deliveredId: claim.pending.id });
  return "sent";
}
