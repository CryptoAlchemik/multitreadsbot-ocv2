import { InlineKeyboard } from "grammy";
import { PTY_ACTION_TITLE } from "./triage-actions.js";
import type { TriageAction, TriageCallbackScope } from "./triage-actions.js";

export { PTY_ACTION_TITLE };

export const PTY_CALLBACK_PREFIX = "devops:pty:";

export interface PtyCandidate {
  readonly sessionId: string;
  readonly ptyId: string;
  readonly pid: number;
}

export function parsePtyCandidateOutput(stdout: string): readonly PtyCandidate[] {
  const parsed: unknown = JSON.parse(stdout);
  if (typeof parsed !== "object" || parsed === null) return [];
  const candidates = Reflect.get(parsed, "candidates");
  if (!Array.isArray(candidates)) return [];
  return candidates.flatMap((candidate: unknown) => {
    if (typeof candidate !== "object" || candidate === null) return [];
    const sessionId: unknown = Reflect.get(candidate, "session_id");
    const ptyId: unknown = Reflect.get(candidate, "pty_id");
    const pid: unknown = Reflect.get(candidate, "pid");
    if (typeof sessionId !== "string" || !/^ses_[A-Za-z0-9]+$/.test(sessionId) ||
        typeof ptyId !== "string" || !/^pty_[0-9a-f]{8}$/.test(ptyId) ||
        typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return [];
    return [{ sessionId, ptyId, pid }];
  });
}

export function ptyActionSignature(sessionId: string, ptyId: string): string {
  return `${sessionId}:${ptyId}`;
}

export function buildPtyKeyboard(nonce: string): InlineKeyboard {
  return new InlineKeyboard().text("Wake session", `${PTY_CALLBACK_PREFIX}${nonce}`);
}

export function parsePtyCallback(data: string): string | null {
  const match = /^devops:pty:([A-Za-z0-9_-]{16})$/.exec(data);
  return match?.[1] ?? null;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function buildPtyAlert(candidate: PtyCandidate): string {
  return `⏳ Session <code>${escapeHtml(candidate.sessionId)}</code> has a running PTY ` +
    `<code>${escapeHtml(candidate.ptyId)}</code> (pid ${candidate.pid}) with exit notification. ` +
    "The wake-up is manual: press the button only if the session looks stuck.";
}

export function ptyWakeText(ptyId: string): string {
  return `Manual check: PTY ${ptyId} was started by this session with notifyOnExit. ` +
    "Call pty_list and pty_read to inspect it. Do not start a duplicate process and do not restart or kill it unless the user asks. " +
    "Continue the original task only when the PTY has exited.";
}

export interface PtyActionStorePort {
  claimPty(nonce: string, scope: TriageCallbackScope): TriageAction | null;
  setState(nonce: string, state: "completed" | "failed"): void;
}

export async function handlePtyCallbackAction(input: {
  readonly nonce: string;
  readonly scope: TriageCallbackScope;
  readonly store: PtyActionStorePort;
  readonly isBindingCurrent: (action: TriageAction) => boolean;
  readonly wake: (action: TriageAction) => Promise<void>;
}): Promise<"rejected" | "applied" | "failed"> {
  const claimed = input.store.claimPty(input.nonce, input.scope);
  if (!claimed) return "rejected";
  if (!input.isBindingCurrent(claimed)) {
    input.store.setState(input.nonce, "failed");
    return "rejected";
  }
  try {
    await input.wake(claimed);
  } catch {
    input.store.setState(input.nonce, "failed");
    return "failed";
  }
  input.store.setState(input.nonce, "completed");
  return "applied";
}
