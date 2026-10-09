/**
 * Permission request from OpenCode (maps to SDK PermissionRequest)
 */
export interface PermissionRequest {
  id: string; // Request ID for reply
  sessionID: string;
  permission: string; // "bash", "edit", "webfetch", etc.
  patterns: Array<string>; // Commands/files being requested
  metadata: { [key: string]: unknown }; // Additional context
  always: Array<string>; // Already approved patterns
  tool?: {
    messageID: string;
    callID: string;
  };
}

export interface V2PermissionRequestData {
  id: string;
  sessionID: string;
  action: string;
  resources: ReadonlyArray<string>;
  save?: ReadonlyArray<string>;
  metadata?: { readonly [key: string]: unknown };
}

export function fromV2PermissionRequest(data: V2PermissionRequestData): PermissionRequest {
  return {
    id: data.id,
    sessionID: data.sessionID,
    permission: data.action,
    patterns: [...data.resources],
    metadata: data.metadata ?? {},
    always: [...(data.save ?? [])],
  };
}

/**
 * Possible permission responses
 */
export type PermissionReply = "once" | "always" | "reject";

/**
 * State for active permission requests
 */
export interface PermissionState {
  requestsByMessageId: Map<number, PendingPermissionRequest>; // Telegram message ID -> request
}

export interface PendingPermissionRequest {
  request: PermissionRequest;
  sessionRoute: SessionRoute | null;
  shownAt?: number;
}
import type { SessionRoute } from "../session/route.js";
