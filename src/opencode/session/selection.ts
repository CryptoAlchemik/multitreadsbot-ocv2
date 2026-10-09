import type { OpenCodeClientV2 } from "../client.js";
import { logger } from "../../utils/logger.js";

export interface SessionSelection {
  readonly agent?: string | null;
  readonly providerID?: string | null;
  readonly modelID?: string | null;
  readonly variant?: string | null;
}

function normalizeVariant(variant: string | null | undefined): string | undefined {
  return variant && variant !== "default" ? variant : undefined;
}

/**
 * V2 sessions keep agent/model as session state instead of per-prompt options.
 * Switches them only when they differ from the requested selection; failures propagate
 * so the prompt is not sent with the wrong agent or model.
 */
export async function applySessionSelection(
  client: OpenCodeClientV2,
  sessionID: string,
  selection: SessionSelection,
): Promise<void> {
  const session = await client.session.get({ sessionID });

  if (selection.agent && session.agent !== selection.agent) {
    logger.debug(`[SessionSelection] Switching agent: session=${sessionID}, agent=${selection.agent}`);
    await client.session.switchAgent({ sessionID, agent: selection.agent });
  }

  if (selection.providerID && selection.modelID) {
    const variant = normalizeVariant(selection.variant);
    const current = session.model;
    const unchanged =
      current?.providerID === selection.providerID &&
      current.id === selection.modelID &&
      normalizeVariant(current.variant) === variant;

    if (!unchanged) {
      logger.debug(
        `[SessionSelection] Switching model: session=${sessionID}, model=${selection.providerID}/${selection.modelID}`,
      );
      await client.session.switchModel({
        sessionID,
        model: {
          id: selection.modelID,
          providerID: selection.providerID,
          ...(variant ? { variant } : {}),
        },
      });
    }
  }
}
