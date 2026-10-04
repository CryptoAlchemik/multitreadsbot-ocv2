import type {
  LocationRef as ClientLocationRef,
  SessionInfo as ClientSessionInfo,
  SessionMessageInfo as ClientSessionMessageInfo,
} from "@opencode/client";

export type LocationRef = ClientLocationRef;
export type SessionInfo = ClientSessionInfo;
export type MessageInfo = ClientSessionMessageInfo;

export function locationFromSession(session: SessionInfo): LocationRef {
  return { directory: session.location.directory };
}

export function locationParam(ref: LocationRef): { readonly location: LocationRef } {
  return { location: ref };
}
