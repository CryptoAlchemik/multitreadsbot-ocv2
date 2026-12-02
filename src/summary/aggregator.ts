import type { FormField, FormInfo, V2Event } from "@opencode/client";
import type { CodeFileData } from "./formatter.js";
import { normalizePathForDisplay, prepareCodeFile } from "./formatter.js";
import type { Question } from "../question/types.js";
import { fromV2PermissionRequest, type PermissionRequest } from "../permission/types.js";
import type { FileChange } from "../pinned/types.js";
import { logger } from "../utils/logger.js";
import { t } from "../i18n/index.js";
import { getSessionById } from "../session/manager.js";
import {
  defaultSessionRoute,
  sessionMessageKey,
  sessionRouteKey,
  type SessionRoute,
} from "../session/route.js";

const SAFE_STRING_PATTERNS = new Set(["^[a-z]+$"]);

function isSafePattern(pattern: string): boolean {
  return SAFE_STRING_PATTERNS.has(pattern);
}

export interface SummaryInfo {
  sessionId: string;
  text: string;
  messageCount: number;
  lastUpdated: number;
}

type MessageCompleteCallback = (
  sessionId: string,
  messageId: string,
  messageText: string,
  route?: SessionRoute,
) => void;
type MessageUpdatedCallback = MessageCompleteCallback;

export interface ToolInfo {
  route?: SessionRoute;
  sessionId: string;
  messageId: string;
  callId: string;
  tool: string;
  state: ToolState;
  input?: { [key: string]: unknown };
  title?: string;
  metadata?: { [key: string]: unknown };
  hasFileAttachment?: boolean;
}

type ToolState = {
  readonly status: "running" | "completed" | "error";
  readonly input?: { readonly [key: string]: unknown };
  readonly metadata?: { readonly [key: string]: unknown };
  readonly title?: string;
  readonly time?: { readonly start: number };
};

type AggregatorEventType =
  | "session.created"
  | "session.text.delta"
  | "session.text.ended"
  | "session.reasoning.delta"
  | "session.tool.input.started"
  | "session.tool.input.delta"
  | "session.tool.input.ended"
  | "session.tool.called"
  | "session.tool.progress"
  | "session.tool.success"
  | "session.tool.failed"
  | "session.step.ended"
  | "session.step.started"
  | "session.agent.selected"
  | "session.model.selected"
  | "session.step.failed"
  | "session.execution.succeeded"
  | "session.execution.failed"
  | "session.execution.interrupted"
  | "session.retry.scheduled"
  | "session.idle"
  | "session.compaction.ended"
  | "form.created"
  | "form.replied"
  | "form.cancelled"
  | "permission.asked"
  | "permission.replied";
type AggregatorEvent = Extract<V2Event, { type: AggregatorEventType }>;

interface V2ToolCall {
  readonly route: SessionRoute;
  readonly sessionId: string;
  readonly messageId: string;
  readonly tool: string;
  input?: { readonly [key: string]: unknown };
  inputText: string;
  metadata?: { readonly [key: string]: unknown };
  taskMetadataApplied: boolean;
}

interface PreparedToolFileContext {
  readonly fileData: CodeFileData | null;
  readonly fileChange: FileChange | null;
}

interface PatchFileSection {
  readonly filePath: string;
  readonly diff: string;
}

function countDiffChanges(text: string): { readonly additions: number; readonly deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions };
}

function patchFileSections(patchText: string): readonly PatchFileSection[] {
  const sections: PatchFileSection[] = [];
  const matches = Array.from(patchText.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm));
  for (const [index, match] of matches.entries()) {
    const rawPath = match[1]?.trim();
    if (!rawPath) continue;
    const contentStart = (match.index ?? 0) + match[0].length + 1;
    const nextMatch = matches[index + 1];
    const contentEnd = nextMatch?.index ?? patchText.indexOf("*** End Patch", contentStart);
    sections.push({
      filePath: normalizePathForDisplay(rawPath),
      diff: patchText.slice(contentStart, contentEnd === -1 ? patchText.length : contentEnd).trim(),
    });
  }
  return sections;
}

function isToolInput(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseToolInput(text: string): { readonly [key: string]: unknown } | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isToolInput(parsed)) {
      return parsed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function isAggregatorEvent(event: V2Event): event is AggregatorEvent {
  switch (event.type) {
    case "session.created":
    case "session.text.delta":
    case "session.text.ended":
    case "session.reasoning.delta":
    case "session.tool.input.started":
    case "session.tool.input.delta":
    case "session.tool.input.ended":
    case "session.tool.called":
    case "session.tool.progress":
    case "session.tool.success":
    case "session.tool.failed":
    case "session.step.ended":
    case "session.step.started":
    case "session.agent.selected":
    case "session.model.selected":
    case "session.step.failed":
    case "session.execution.succeeded":
    case "session.execution.failed":
    case "session.execution.interrupted":
    case "session.retry.scheduled":
    case "session.idle":
    case "session.compaction.ended":
    case "form.created":
    case "form.replied":
    case "form.cancelled":
    case "permission.asked":
    case "permission.replied":
      return true;
    default:
      return false;
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled aggregator event: ${JSON.stringify(value)}`);
}

export interface ToolFileInfo extends ToolInfo {
  hasFileAttachment: true;
  fileData: CodeFileData;
}

type ToolCallback = (toolInfo: ToolInfo) => void;

type ToolFileCallback = (fileInfo: ToolFileInfo) => void;

type QuestionCallback = (
  sessionId: string,
  questions: Question[],
  requestID: string,
  route?: SessionRoute,
) => void;

type QuestionErrorCallback = (route?: SessionRoute) => void;

type ThinkingCallback = (sessionId: string, route?: SessionRoute) => void;

type TypingIndicatorCallback = (sessionId: string, route?: SessionRoute) => void;

export interface TokensInfo {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export type MetadataObservation =
  | { type: "step.started"; sessionId: string; eventId: string; route: SessionRoute; assistantMessageID: string; agent: string; modelID: string; providerID: string }
  | { type: "step.ended"; sessionId: string; eventId: string; route: SessionRoute; assistantMessageID: string; tokens: Omit<TokensInfo, "cost"> }
  | { type: "child.created"; sessionId: string; eventId: string; route: SessionRoute; parentID: string; agent?: string; modelID?: string; providerID?: string }
  | { type: "agent.selected"; sessionId: string; eventId: string; route: SessionRoute; agent: string }
  | { type: "model.selected"; sessionId: string; eventId: string; route: SessionRoute; modelID: string; providerID: string };
type MetadataObservationCallback = (observation: MetadataObservation) => void;

type TokensCallback = (sessionId: string, tokens: TokensInfo, route?: SessionRoute) => void;

type SessionCompactedCallback = (sessionId: string, directory: string, route?: SessionRoute) => void;
type SessionIdleCallback = (sessionId: string, route?: SessionRoute) => void;

type SessionErrorCallback = (sessionId: string, message: string, route?: SessionRoute) => void;

export interface SessionRetryInfo {
  route?: SessionRoute;
  sessionId: string;
  attempt?: number;
  message: string;
  next?: number;
}

type SessionRetryCallback = (retryInfo: SessionRetryInfo) => void;

export type SubagentStatus = "pending" | "running" | "completed" | "error";

export interface SubagentInfo {
  cardId: string;
  sessionId: string | null;
  parentSessionId: string;
  agent: string;
  description: string;
  prompt: string;
  command?: string;
  status: SubagentStatus;
  providerID?: string;
  modelID?: string;
  currentTool?: string;
  currentToolInput?: { [key: string]: unknown };
  currentToolTitle?: string;
  terminalMessage?: string;
  updatedAt: number;
}

type SubagentCallback = (sessionId: string, subagents: SubagentInfo[], route?: SessionRoute) => void;

type PermissionCallback = (request: PermissionRequest, route?: SessionRoute) => void;

type PermissionRepliedCallback = (
  info: { sessionID: string; requestID: string },
  route?: SessionRoute,
) => void;

type QuestionClosedCallback = (
  info: { sessionID: string; formID: string; reason: "replied" | "cancelled" },
  route?: SessionRoute,
) => void;

type SessionDiffCallback = (sessionId: string, diffs: FileChange[], route?: SessionRoute) => void;

type FileChangeCallback = (change: FileChange, sessionId: string, route?: SessionRoute) => void;

type ClearedCallback = () => void;

interface SubagentState extends SubagentInfo {
  hasSubtaskMetadata: boolean;
  hasTaskToolMetadata: boolean;
  hasSessionTitleMetadata: boolean;
  createdAt: number;
}

function invokeCallback(
  callback: (() => void) | (() => Promise<void>),
  errorMessage: string,
): void {
  try {
    const result = callback();
    if (result && typeof result.then === "function") {
      void result.catch((err) => {
        logger.error(errorMessage, err);
      });
    }
  } catch (err) {
    logger.error(errorMessage, err);
  }
}

class SummaryAggregator {
  private static readonly COMPLETION_DEBOUNCE_MS = 100;
  private static readonly COMPLETED_ASSISTANT_HISTORY_LIMIT = 200;

  private trackedSessionIds: Set<string> = new Set();
  private routesByKey: Map<string, SessionRoute> = new Map();
  private currentMessageParts: Map<string, string[]> = new Map();
  private pendingParts: Map<string, string[]> = new Map();
  private messages: Map<string, { role: string; route: SessionRoute; messageId: string }> = new Map();
  private readonly completedAssistantMessages = new Map<string, { route: SessionRoute; text: string }>();
  private messageCount = 0;
  private lastUpdated = 0;
  private onCompleteCallback: MessageCompleteCallback | null = null;
  private onMessageUpdatedCallback: MessageUpdatedCallback | null = null;
  private onToolCallback: ToolCallback | null = null;
  private onToolFileCallback: ToolFileCallback | null = null;
  private onQuestionCallback: QuestionCallback | null = null;
  private onQuestionErrorCallback: QuestionErrorCallback | null = null;
  private onQuestionClosedCallback: QuestionClosedCallback | null = null;
  private onThinkingCallback: ThinkingCallback | null = null;
  private onTypingIndicatorCallback: TypingIndicatorCallback | null = null;
  private onTokensCallback: TokensCallback | null = null;
  private onMetadataObservationCallback: MetadataObservationCallback | null = null;

  private emitMetadataObservation(observation: MetadataObservation): void {
    const callback = this.onMetadataObservationCallback;
    if (callback) {
      invokeCallback(
        () => callback(observation),
        "[Aggregator] Failed to process metadata observation",
      );
    }
  }
  private onSessionCompactedCallback: SessionCompactedCallback | null = null;
  private onSessionIdleCallback: SessionIdleCallback | null = null;
  private onSessionErrorCallback: SessionErrorCallback | null = null;
  private onSessionRetryCallback: SessionRetryCallback | null = null;
  private onSubagentCallback: SubagentCallback | null = null;
  private onPermissionCallback: PermissionCallback | null = null;
  private onPermissionRepliedCallback: PermissionRepliedCallback | null = null;
  private onSessionDiffCallback: SessionDiffCallback | null = null;
  private onFileChangeCallback: FileChangeCallback | null = null;
  private onClearedCallback: ClearedCallback | null = null;
  private processedToolStates: Set<string> = new Set();
  private thinkingFiredForMessages: Set<string> = new Set();
  private typingTimer: ReturnType<typeof setInterval> | null = null;
  private activeTypingSessions: Set<string> = new Set();
  private partHashes: Map<string, Set<string>> = new Map();
  private completionTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private stepFinishCosts: Map<string, number> = new Map();
  private lastStreamedMessageText: Map<string, string> = new Map();
  private trackedSessionParents: Map<string, string | null> = new Map();
  private subagentStates: Map<string, SubagentState> = new Map();
  private subagentOrderByParent: Map<string, string[]> = new Map();
  private subagentCardIdBySessionId: Map<string, string> = new Map();
  private pendingSubagentCardIdsByParent: Map<string, string[]> = new Map();
  private pendingChildSessionIdsByParent: Map<string, string[]> = new Map();
  private fallbackSubagentCardIdsByParent: Map<string, string[]> = new Map();
  private v2ToolCalls: Map<string, V2ToolCall> = new Map();

  private currentRoute: SessionRoute = defaultSessionRoute("");

  private normalizeRoute(route: SessionRoute | string): SessionRoute {
    return typeof route === "string" ? defaultSessionRoute(route) : route;
  }

  private routeForSessionId(sessionId: string): SessionRoute {
    return { serverId: this.currentRoute.serverId, sessionId };
  }

  private isDefaultRoute(route: SessionRoute): boolean {
    return route.serverId === "default";
  }

  private getSessionKey(sessionId: string): string {
    return sessionRouteKey(this.routeForSessionId(sessionId));
  }

  private getMessageKey(sessionId: string, messageId: string): string {
    return sessionMessageKey(this.routeForSessionId(sessionId), messageId);
  }

  private isTrackedSession(sessionId: string): boolean {
    return this.trackedSessionIds.has(this.getSessionKey(sessionId));
  }

  private isTrackedChildSession(sessionId: string): boolean {
    const parentSessionKey = this.trackedSessionParents.get(this.getSessionKey(sessionId));
    return typeof parentSessionKey === "string" && parentSessionKey.length > 0;
  }

  /** Resolve a tracked subagent (child) session route to the route of its tracked root session. */
  getRootSessionRoute(route: SessionRoute): SessionRoute | null {
    let sessionKey = sessionRouteKey(route);
    for (let depth = 0; depth < 32; depth += 1) {
      if (this.trackedSessionIds.has(sessionKey)) {
        return this.routesByKey.get(sessionKey) ?? null;
      }
      const parentKey = this.trackedSessionParents.get(sessionKey);
      if (!parentKey) {
        return null;
      }
      sessionKey = parentKey;
    }
    return null;
  }

  private getQueue(map: Map<string, string[]>, parentSessionId: string): string[] {
    const existing = map.get(parentSessionId);
    if (existing) {
      return existing;
    }

    const queue: string[] = [];
    map.set(parentSessionId, queue);
    return queue;
  }

  private dequeue(map: Map<string, string[]>, parentSessionId: string): string | undefined {
    const queue = map.get(parentSessionId);
    if (!queue || queue.length === 0) {
      return undefined;
    }

    const value = queue.shift();
    if (queue.length === 0) {
      map.delete(parentSessionId);
    }

    return value;
  }

  private removeFromQueue(
    map: Map<string, string[]>,
    parentSessionId: string,
    value: string,
  ): void {
    const queue = map.get(parentSessionId);
    if (!queue) {
      return;
    }

    const index = queue.indexOf(value);
    if (index >= 0) {
      queue.splice(index, 1);
    }

    if (queue.length === 0) {
      map.delete(parentSessionId);
    }
  }

  setOnComplete(callback: MessageCompleteCallback): void {
    this.onCompleteCallback = callback;
  }

  setOnMessageUpdated(callback: MessageUpdatedCallback): void {
    this.onMessageUpdatedCallback = callback;
  }

  setOnTool(callback: ToolCallback): void {
    this.onToolCallback = callback;
  }

  setOnToolFile(callback: ToolFileCallback): void {
    this.onToolFileCallback = callback;
  }

  setOnQuestion(callback: QuestionCallback): void {
    this.onQuestionCallback = callback;
  }

  setOnQuestionError(callback: QuestionErrorCallback): void {
    this.onQuestionErrorCallback = callback;
  }

  setOnQuestionClosed(callback: QuestionClosedCallback): void {
    this.onQuestionClosedCallback = callback;
  }

  setOnThinking(callback: ThinkingCallback): void {
    this.onThinkingCallback = callback;
  }

  setOnTypingIndicator(callback: TypingIndicatorCallback): void {
    this.onTypingIndicatorCallback = callback;
  }

  setOnTokens(callback: TokensCallback): void {
    this.onTokensCallback = callback;
  }

  setOnMetadataObservation(callback: MetadataObservationCallback): void {
    this.onMetadataObservationCallback = callback;
  }

  setOnSessionCompacted(callback: SessionCompactedCallback): void {
    this.onSessionCompactedCallback = callback;
  }

  setOnSessionIdle(callback: SessionIdleCallback): void {
    this.onSessionIdleCallback = callback;
  }

  setOnSessionError(callback: SessionErrorCallback): void {
    this.onSessionErrorCallback = callback;
  }

  setOnSessionRetry(callback: SessionRetryCallback): void {
    this.onSessionRetryCallback = callback;
  }

  setOnSubagent(callback: SubagentCallback): void {
    this.onSubagentCallback = callback;
  }

  setOnPermission(callback: PermissionCallback): void {
    this.onPermissionCallback = callback;
  }

  setOnPermissionReplied(callback: PermissionRepliedCallback): void {
    this.onPermissionRepliedCallback = callback;
  }

  setOnSessionDiff(callback: SessionDiffCallback): void {
    this.onSessionDiffCallback = callback;
  }

  setOnFileChange(callback: FileChangeCallback): void {
    this.onFileChangeCallback = callback;
  }

  setOnCleared(callback: ClearedCallback): void {
    this.onClearedCallback = callback;
  }

  private hasActiveMessageForSession(sessionId: string): boolean {
    for (const value of this.messages.values()) {
      if (value.route.serverId === this.currentRoute.serverId && value.route.sessionId === sessionId && value.role === "assistant") {
        return true;
      }
    }

    return false;
  }

  private emitTypingIndicators(): void {
    const callback = this.onTypingIndicatorCallback;
    if (!callback) {
      return;
    }

    for (const sessionKey of this.activeTypingSessions) {
      const route = this.routesByKey.get(sessionKey);
      if (!route) {
        continue;
      }
      try {
        if (this.isDefaultRoute(route)) {
          callback(route.sessionId);
        } else {
          callback(route.sessionId, route);
        }
      } catch (error) {
        logger.error("[Aggregator] Typing callback failed", { sessionId: route.sessionId }, error);
      }
    }
  }

  private startTypingIndicator(sessionId: string): void {
    this.activeTypingSessions.add(this.getSessionKey(sessionId));

    if (this.typingTimer) {
      return;
    }

    this.emitTypingIndicators();
    this.typingTimer = setInterval(() => {
      this.emitTypingIndicators();
    }, 4000);
  }

  stopTypingIndicator(route?: SessionRoute | string): void {
    if (route) {
      const normalizedRoute = this.normalizeRoute(route);
      this.activeTypingSessions.delete(sessionRouteKey(normalizedRoute));
    } else {
      this.activeTypingSessions.clear();
    }

    if (!this.typingTimer || this.activeTypingSessions.size > 0) {
      return;
    }

    clearInterval(this.typingTimer);
    this.typingTimer = null;
  }

  processEvent(event: V2Event, context?: { readonly serverId: string }): void {
    this.currentRoute = {
      serverId: context?.serverId ?? "default",
      sessionId: "sessionID" in event.data ? event.data.sessionID : "",
    };
    try {
      if (!isAggregatorEvent(event)) {
        logger.debug(`[Aggregator] Unhandled V2 event type: ${event.type}`);
        return;
      }
      this.processAggregatorEvent(event);
    } catch (error) {
      logger.error(
        "[Aggregator] Failed to process event",
        {
          eventType: event.type,
          sessionId: "sessionID" in event.data ? event.data.sessionID : undefined,
        },
        error,
      );
    }
  }

  private processAggregatorEvent(event: AggregatorEvent): void {
    switch (event.type) {
      case "session.created": return this.handleV2SessionCreated(event);
      case "session.text.delta": return this.handleV2TextDelta(event);
      case "session.text.ended": return this.handleV2TextEnded(event);
      case "session.reasoning.delta": return this.handleV2ReasoningDelta(event);
      case "session.tool.input.started": return this.handleV2ToolInputStarted(event);
      case "session.tool.input.delta": return this.handleV2ToolInputDelta(event);
      case "session.tool.input.ended": return this.handleV2ToolInputEnded(event);
      case "session.tool.called": return this.handleV2ToolCalled(event);
      case "session.tool.progress": return this.handleV2ToolProgress(event);
      case "session.tool.success": return this.handleV2ToolTerminal(event, "completed");
      case "session.tool.failed": return this.handleV2ToolTerminal(event, "error");
      case "session.step.ended": return this.handleV2StepEnded(event);
      case "session.step.started": return this.handleV2StepStarted(event);
      case "session.agent.selected": return this.handleV2AgentSelected(event);
      case "session.model.selected": return this.handleV2ModelSelected(event);
      case "session.step.failed": return this.handleV2Failure(event.data.sessionID, event.data.error.message);
      case "session.execution.succeeded": return this.handleV2Idle(event);
      case "session.execution.failed": return this.handleV2Failure(event.data.sessionID, event.data.error.message);
      case "session.execution.interrupted": return this.handleV2Interrupted(event);
      case "session.retry.scheduled": return this.handleV2Retry(event);
      case "session.idle": return this.handleV2Idle(event);
      case "session.compaction.ended": return this.handleV2Compaction(event);
      case "form.created": return this.handleV2Form(event);
      case "form.replied": return this.handleV2FormClosed(event.data.sessionID, event.data.id, "replied");
      case "form.cancelled": return this.handleV2FormClosed(event.data.sessionID, event.data.id, "cancelled");
      case "permission.asked": return this.handleV2Permission(event);
      case "permission.replied": return this.handleV2PermissionReplied(event);
      default: return assertNever(event);
    }
  }

  private ensureV2AssistantMessage(sessionId: string, messageId: string): string | null {
    if (!this.isTrackedSession(sessionId)) return null;
    const key = this.getMessageKey(sessionId, messageId);
    if (!this.messages.has(key)) {
      this.messages.set(key, { role: "assistant", route: this.routeForSessionId(sessionId), messageId });
      this.currentMessageParts.set(key, []);
      this.messageCount++;
      this.startTypingIndicator(sessionId);
    }
    return key;
  }

  private handleV2TextDelta(event: Extract<AggregatorEvent, { type: "session.text.delta" }>): void {
    const { sessionID, assistantMessageID, delta } = event.data;
    const key = this.ensureV2AssistantMessage(sessionID, assistantMessageID);
    if (!key || !delta) return;
    this.currentMessageParts.get(key)?.push(delta);
    this.emitMessageUpdated(key, sessionID);
  }

  private handleV2TextEnded(event: Extract<AggregatorEvent, { type: "session.text.ended" }>): void {
    const { sessionID, assistantMessageID, text } = event.data;
    const key = this.ensureV2AssistantMessage(sessionID, assistantMessageID);
    if (!key) {
      const route = this.routeForSessionId(sessionID);
      const completed = this.completedAssistantMessages.get(sessionMessageKey(route, assistantMessageID));
      if (completed) {
        this.emitAssistantCompletion(sessionID, assistantMessageID, completed.text, completed.route);
      }
      return;
    }
    if (this.currentMessageParts.get(key)?.join("") !== text) {
      this.currentMessageParts.set(key, [text]);
      this.emitMessageUpdated(key, sessionID);
    }
    this.scheduleMessageCompletion(key, sessionID);
  }

  private emitAssistantCompletion(sessionId: string, messageId: string, text: string, route: SessionRoute): void {
    if (!this.onCompleteCallback) return;
    if (this.isDefaultRoute(route)) this.onCompleteCallback(sessionId, messageId, text);
    else this.onCompleteCallback(sessionId, messageId, text, route);
  }

  private handleV2ReasoningDelta(event: Extract<AggregatorEvent, { type: "session.reasoning.delta" }>): void {
    const { sessionID, assistantMessageID } = event.data;
    const key = this.ensureV2AssistantMessage(sessionID, assistantMessageID);
    if (!key || this.thinkingFiredForMessages.has(key) || !this.onThinkingCallback) return;
    this.thinkingFiredForMessages.add(key);
    const route = this.routeForSessionId(sessionID);
    if (this.isDefaultRoute(route)) this.onThinkingCallback(sessionID);
    else this.onThinkingCallback(sessionID, route);
  }

  private toolCallKey(sessionId: string, id: string): string { return `${this.getSessionKey(sessionId)}:${id}`; }

  private handleV2ToolInputStarted(event: Extract<AggregatorEvent, { type: "session.tool.input.started" }>): void {
    const { sessionID, assistantMessageID, id, name } = event.data;
    if (!this.isTrackedSession(sessionID) && !this.isTrackedChildSession(sessionID)) return;
    this.v2ToolCalls.set(this.toolCallKey(sessionID, id), { route: this.routeForSessionId(sessionID), sessionId: sessionID, messageId: assistantMessageID, tool: name, inputText: "", taskMetadataApplied: false });
    if (this.isTrackedChildSession(sessionID)) this.updateV2SubagentTool(sessionID, name);
  }

  private handleV2ToolInputDelta(event: Extract<AggregatorEvent, { type: "session.tool.input.delta" }>): void {
    const call = this.v2ToolCalls.get(this.toolCallKey(event.data.sessionID, event.data.id));
    if (call) call.inputText += event.data.delta;
  }

  private handleV2ToolInputEnded(event: Extract<AggregatorEvent, { type: "session.tool.input.ended" }>): void {
    const call = this.v2ToolCalls.get(this.toolCallKey(event.data.sessionID, event.data.id));
    if (!call) return;
    call.inputText = event.data.text;
    call.input = parseToolInput(event.data.text);
  }

  private handleV2ToolCalled(event: Extract<AggregatorEvent, { type: "session.tool.called" }>): void {
    const call = this.v2ToolCalls.get(this.toolCallKey(event.data.sessionID, event.data.id));
    if (!call) return;
    call.input = event.data.input;
    this.applyV2TaskMetadata(call, event.data.input);
    this.emitV2Tool(call, event.data.id, { status: "running", input: event.data.input });
  }

  private handleV2ToolProgress(event: Extract<AggregatorEvent, { type: "session.tool.progress" }>): void {
    const call = this.v2ToolCalls.get(this.toolCallKey(event.data.sessionID, event.data.id));
    if (!call) return;
    call.metadata = event.data.metadata;
    this.emitV2Tool(call, event.data.id, { status: "running", input: call.input, metadata: call.metadata });
  }

  private handleV2ToolTerminal(event: Extract<AggregatorEvent, { type: "session.tool.success" | "session.tool.failed" }>, status: ToolState["status"]): void {
    const call = this.v2ToolCalls.get(this.toolCallKey(event.data.sessionID, event.data.id));
    if (!call) return;
    const input = call.input ?? parseToolInput(call.inputText);
    const metadata = event.data.metadata ?? call.metadata;
    this.applyV2TaskMetadata(call, input);
    this.emitV2Tool(call, event.data.id, { status, input, metadata });
    if (status === "completed") this.emitV2ToolFile(call, event.data.id, input, metadata);
    this.v2ToolCalls.delete(this.toolCallKey(event.data.sessionID, event.data.id));
  }

  private emitV2Tool(call: V2ToolCall, callId: string, state: ToolState): void {
    const key = `${this.toolCallKey(call.sessionId, callId)}:${state.status}:${JSON.stringify(state.metadata ?? {})}`;
    if (this.processedToolStates.has(key)) return;
    this.processedToolStates.add(key);
    this.onToolCallback?.({ route: call.route, sessionId: call.sessionId, messageId: call.messageId, callId, tool: call.tool, state, input: state.input, metadata: state.metadata, hasFileAttachment: false });
  }

  private emitV2ToolFile(
    call: V2ToolCall,
    callId: string,
    input: { readonly [key: string]: unknown } | undefined,
    metadata: { readonly [key: string]: unknown } | undefined,
  ): void {
    const contexts = this.prepareToolFileContexts(call.tool, input, metadata);
    if (contexts.length === 0) return;
    const route = call.route;
    for (const context of contexts) {
      const toolInfo: ToolInfo = { route, sessionId: call.sessionId, messageId: call.messageId, callId, tool: call.tool, state: { status: "completed", input, metadata }, input, metadata, hasFileAttachment: Boolean(context.fileData) };
      if (context.fileData) this.onToolFileCallback?.({ ...toolInfo, hasFileAttachment: true, fileData: context.fileData });
      if (!context.fileChange || !this.onFileChangeCallback) continue;
      if (this.isDefaultRoute(route)) this.onFileChangeCallback(context.fileChange, call.sessionId);
      else this.onFileChangeCallback(context.fileChange, call.sessionId, route);
    }
  }

  private prepareToolFileContexts(
    tool: string,
    input: { readonly [key: string]: unknown } | undefined,
    metadata: { readonly [key: string]: unknown } | undefined,
  ): readonly PreparedToolFileContext[] {
    const path = typeof input?.filePath === "string" ? normalizePathForDisplay(input.filePath) : "";
    if (tool === "write" && path && typeof input?.content === "string") {
      return [{ fileData: prepareCodeFile(input.content, path, "write"), fileChange: { file: path, additions: input.content.split("\n").length, deletions: 0 } }];
    }
    const metadataPath = typeof metadata?.filediff === "object" && metadata.filediff !== null && "file" in metadata.filediff && typeof metadata.filediff.file === "string" ? normalizePathForDisplay(metadata.filediff.file) : "";
    const diff = typeof metadata?.diff === "string" ? metadata.diff : tool === "apply_patch" && typeof input?.patchText === "string" ? input.patchText : "";
    if (tool === "apply_patch" && typeof input?.patchText === "string") {
      return patchFileSections(input.patchText).map(({ filePath, diff: sectionDiff }) => {
        const changes = countDiffChanges(sectionDiff);
        return { fileData: sectionDiff ? prepareCodeFile(sectionDiff, filePath, "edit") : null, fileChange: { file: filePath, additions: changes.additions, deletions: changes.deletions } };
      });
    }
    const filePath = metadataPath;
    if (tool !== "edit" || !filePath) return [];
    const changes = countDiffChanges(diff);
    return [{ fileData: diff ? prepareCodeFile(diff, filePath, "edit") : null, fileChange: { file: filePath, additions: changes.additions, deletions: changes.deletions } }];
  }

  private handleV2StepEnded(event: Extract<AggregatorEvent, { type: "session.step.ended" }>): void {
    const data = event.data as typeof event.data | undefined;
    const sessionID = data?.sessionID;
    const assistantMessageID = data?.assistantMessageID;
    const tokens = data?.tokens;
    if (typeof sessionID !== "string" || typeof assistantMessageID !== "string" || !tokens || !tokens.cache || ![tokens.input, tokens.output, tokens.reasoning, tokens.cache.read, tokens.cache.write, data.cost].every((value) => typeof value === "number" && Number.isFinite(value))) return;
    const cost = data.cost;
    const rootRoute = this.getRootSessionRoute(this.routeForSessionId(sessionID));
    if (!rootRoute) return;
    this.emitMetadataObservation({ type: "step.ended", sessionId: sessionID, eventId: event.id, route: rootRoute, assistantMessageID,
      tokens: { input: tokens.input, output: tokens.output, reasoning: tokens.reasoning, cacheRead: tokens.cache.read, cacheWrite: tokens.cache.write } });
    if (this.isTrackedChildSession(sessionID)) return;
    const key = this.ensureV2AssistantMessage(sessionID, assistantMessageID);
    if (!key) return;
    this.stepFinishCosts.set(key, (this.stepFinishCosts.get(key) ?? 0) + cost);
    const route = this.routeForSessionId(sessionID);
    const summary: TokensInfo = { input: tokens.input, output: tokens.output, reasoning: tokens.reasoning, cacheRead: tokens.cache.read, cacheWrite: tokens.cache.write, cost };
    if (this.isDefaultRoute(route)) this.onTokensCallback?.(sessionID, summary);
    else this.onTokensCallback?.(sessionID, summary, route);
  }

  private handleV2StepStarted(event: Extract<AggregatorEvent, { type: "session.step.started" }>): void {
    const data = event.data as typeof event.data | undefined;
    const { sessionID, assistantMessageID, agent, model } = data ?? {};
    if (typeof sessionID !== "string" || typeof assistantMessageID !== "string" || typeof agent !== "string" || !model || typeof model.id !== "string" || typeof model.providerID !== "string") return;
    const route = this.getRootSessionRoute(this.routeForSessionId(sessionID));
    if (route) this.emitMetadataObservation({ type: "step.started", sessionId: sessionID, eventId: event.id, route, assistantMessageID, agent, modelID: model.id, providerID: model.providerID });
  }

  private handleV2AgentSelected(event: Extract<AggregatorEvent, { type: "session.agent.selected" }>): void {
    if (typeof event.data?.sessionID !== "string" || typeof event.data.agent !== "string") return;
    const route = this.getRootSessionRoute(this.routeForSessionId(event.data.sessionID));
    if (route) this.emitMetadataObservation({ type: "agent.selected", sessionId: event.data.sessionID, eventId: event.id, route, agent: event.data.agent });
  }

  private handleV2ModelSelected(event: Extract<AggregatorEvent, { type: "session.model.selected" }>): void {
    if (typeof event.data?.sessionID !== "string" || typeof event.data.model?.id !== "string" || typeof event.data.model.providerID !== "string") return;
    const route = this.getRootSessionRoute(this.routeForSessionId(event.data.sessionID));
    if (route) this.emitMetadataObservation({ type: "model.selected", sessionId: event.data.sessionID, eventId: event.id, route, modelID: event.data.model.id, providerID: event.data.model.providerID });
  }

  private handleV2Failure(sessionId: string, message: string): void {
    this.clearV2ToolCallsForSession(sessionId);
    if (this.isTrackedChildSession(sessionId)) {
      this.setV2SubagentTerminalStatus(sessionId, "error", message);
      return;
    }
    if (!this.isTrackedSession(sessionId)) return;
    this.flushPendingCompletionsForSession(sessionId);
    this.stopTypingIndicator(this.routeForSessionId(sessionId));
    const route = this.routeForSessionId(sessionId);
    if (this.isDefaultRoute(route)) this.onSessionErrorCallback?.(sessionId, message);
    else this.onSessionErrorCallback?.(sessionId, message, route);
  }

  private handleV2Interrupted(event: Extract<AggregatorEvent, { type: "session.execution.interrupted" }>): void {
    const { sessionID, reason } = event.data;
    this.clearV2ToolCallsForSession(sessionID);
    if (this.isTrackedChildSession(sessionID)) {
      this.setV2SubagentTerminalStatus(sessionID, "error", reason);
      return;
    }
    if (!this.isTrackedSession(sessionID)) return;
    this.clearPendingSessionWork(sessionID);
    const route = this.routeForSessionId(sessionID);
    this.stopTypingIndicator(route);
    if (reason !== "shutdown" && reason !== "inactivity") return;
    // Not user-initiated: tell the topic the run stopped, otherwise it looks like a hang.
    logger.info(`[Aggregator] Session interrupted by server: sessionId=${sessionID}, reason=${reason}`);
    const message = t("bot.session_interrupted", { reason });
    if (this.isDefaultRoute(route)) this.onSessionErrorCallback?.(sessionID, message);
    else this.onSessionErrorCallback?.(sessionID, message, route);
  }

  private handleV2Retry(event: Extract<AggregatorEvent, { type: "session.retry.scheduled" }>): void {
    const { sessionID, attempt, at, error } = event.data;
    if (!this.isTrackedSession(sessionID) || !this.onSessionRetryCallback) return;
    const route = this.routeForSessionId(sessionID);
    this.onSessionRetryCallback({ sessionId: sessionID, attempt, message: error.message, next: at, ...(this.isDefaultRoute(route) ? {} : { route }) });
  }

  private handleV2Idle(
    event: Extract<AggregatorEvent, { type: "session.idle" | "session.execution.succeeded" }>,
  ): void {
    const { sessionID } = event.data;
    logger.debug(
      `[Aggregator] Session completion signal: type=${event.type}, session=${sessionID}, tracked=${this.isTrackedSession(sessionID)}, child=${this.isTrackedChildSession(sessionID)}`,
    );
    if (this.isTrackedChildSession(sessionID)) {
      this.setV2SubagentTerminalStatus(sessionID, "completed");
      return;
    }
    if (!this.isTrackedSession(sessionID)) return;
    this.flushPendingCompletionsForSession(sessionID);
    const route = this.routeForSessionId(sessionID);
    if (this.isDefaultRoute(route)) this.onSessionIdleCallback?.(sessionID);
    else this.onSessionIdleCallback?.(sessionID, route);
  }

  private handleV2SessionCreated(event: Extract<AggregatorEvent, { type: "session.created" }>): void {
    const data = event.data as typeof event.data | undefined;
    if (!data) return;
    const { sessionID, parentID, title } = data ?? {};
    if (typeof sessionID !== "string") return;
    if (!parentID || (!this.isTrackedSession(parentID) && !this.isTrackedChildSession(parentID))) return;
    const rootRoute = this.getRootSessionRoute(this.routeForSessionId(parentID));
    if (rootRoute) this.emitMetadataObservation({ type: "child.created", sessionId: sessionID, eventId: event.id, route: rootRoute, parentID,
      ...(typeof data.agent === "string" ? { agent: data.agent } : {}), ...(typeof data.model?.id === "string" ? { modelID: data.model.id } : {}), ...(typeof data.model?.providerID === "string" ? { providerID: data.model.providerID } : {}) });
    if (!this.trackedSessionParents.has(this.getSessionKey(sessionID))) this.trackChildSession(sessionID, parentID);
    const subagent = this.getOrCreateSubagentForSession(sessionID);
    this.enrichSubagentFromSessionTitle(subagent, title);
    this.emitSubagentState(this.getSessionKey(parentID));
  }

  private handleV2Compaction(event: Extract<AggregatorEvent, { type: "session.compaction.ended" }>): void {
    const { sessionID } = event.data;
    if (!this.isTrackedSession(sessionID) || !this.onSessionCompactedCallback) return;
    const session = getSessionById(sessionID);
    if (!session?.directory) return;
    const route = this.routeForSessionId(sessionID);
    invokeCallback(
      () => this.isDefaultRoute(route)
        ? this.onSessionCompactedCallback!(sessionID, session.directory)
        : this.onSessionCompactedCallback!(sessionID, session.directory, route),
      "[Aggregator] Error in session compacted callback:",
    );
  }

  private handleV2Form(event: Extract<AggregatorEvent, { type: "form.created" }>): void {
    const { form } = event.data;
    if (!this.isTrackedSession(form.sessionID) && !this.isTrackedChildSession(form.sessionID)) return;
    if (!this.onQuestionCallback) return;
    const questions = this.questionsFromForm(form);
    const route = this.routeForSessionId(form.sessionID);
    invokeCallback(
      () => this.isDefaultRoute(route)
        ? this.onQuestionCallback!(form.sessionID, questions, form.id)
        : this.onQuestionCallback!(form.sessionID, questions, form.id, route),
      "[Aggregator] Error in form callback:",
    );
  }

  private handleV2FormClosed(sessionID: string, formID: string, reason: "replied" | "cancelled"): void {
    if (!this.onQuestionClosedCallback) return;
    const info = { sessionID, formID, reason };
    const route = this.routeForSessionId(sessionID);
    invokeCallback(
      () => this.isDefaultRoute(route) ? this.onQuestionClosedCallback!(info) : this.onQuestionClosedCallback!(info, route),
      "[Aggregator] Error in form closed callback:",
    );
  }

  questionsFromForm(form: Pick<FormInfo, "fields">): Question[] {
    return form.fields.map((field) => this.questionFromV2Field(field));
  }

  private questionFromV2Field(field: FormField): Question {
    const header = field.title ?? field.key;
    const question = field.description ?? header;
    switch (field.type) {
      case "string": {
        const patternInvalid = field.pattern !== undefined && !isSafePattern(field.pattern);
        return { key: field.key, protocol: "value", type: field.type, question, header, options: (field.options ?? []).map((option) => ({ label: option.label, description: option.description ?? "", value: option.value })), custom: field.custom, required: field.required, minLength: field.minLength, maxLength: field.maxLength, pattern: field.pattern, placeholder: field.placeholder, patternInvalid, format: field.format, hidden: field.hidden, when: field.when ? [...field.when] : undefined, default: field.default };
      }
      case "number":
      case "integer": return { key: field.key, protocol: "value", type: field.type, question, header, options: [], required: field.required, minimum: typeof field.minimum === "number" ? field.minimum : undefined, maximum: typeof field.maximum === "number" ? field.maximum : undefined, hidden: field.hidden, when: field.when ? [...field.when] : undefined, default: field.default };
      case "boolean": return { key: field.key, protocol: "value", type: field.type, question, header, options: [], required: field.required, hidden: field.hidden, when: field.when ? [...field.when] : undefined, default: field.default };
      case "multiselect": return { key: field.key, protocol: "value", type: field.type, question, header, options: field.options.map((option) => ({ label: option.label, description: option.description ?? "", value: option.value })), multiple: true, custom: field.custom, required: field.required, minItems: field.minItems, maxItems: field.maxItems, hidden: field.hidden, when: field.when ? [...field.when] : undefined, default: [...(field.default ?? [])] };
      case "external": return { key: field.key, protocol: "value", type: field.type, question, header, options: [], url: field.url };
      default: return assertNever(field);
    }
  }

  private handleV2Permission(event: Extract<AggregatorEvent, { type: "permission.asked" }>): void {
    const request = event.data;
    if (!this.isTrackedSession(request.sessionID) && !this.isTrackedChildSession(request.sessionID)) {
      logger.debug(`[Aggregator] Ignoring permission request for untracked session: requestID=${request.id}, sessionId=${request.sessionID}`);
      return;
    }
    if (!this.onPermissionCallback) return;
    const permission = fromV2PermissionRequest(request);
    const route = this.routeForSessionId(request.sessionID);
    invokeCallback(
      () => this.isDefaultRoute(route) ? this.onPermissionCallback!(permission) : this.onPermissionCallback!(permission, route),
      "[Aggregator] Error in permission callback:",
    );
  }

  private handleV2PermissionReplied(event: Extract<AggregatorEvent, { type: "permission.replied" }>): void {
    if (!this.onPermissionRepliedCallback) return;
    const { sessionID, requestID } = event.data;
    const info = { sessionID, requestID };
    const route = this.routeForSessionId(sessionID);
    invokeCallback(
      () => this.isDefaultRoute(route) ? this.onPermissionRepliedCallback!(info) : this.onPermissionRepliedCallback!(info, route),
      "[Aggregator] Error in permission replied callback:",
    );
  }

  setSession(route: SessionRoute | string): void {
    const normalizedRoute = this.normalizeRoute(route);
    const routeKey = sessionRouteKey(normalizedRoute);
    this.routesByKey.set(routeKey, normalizedRoute);
    this.trackedSessionIds.add(routeKey);
    this.trackedSessionParents.set(routeKey, null);
  }

  isTrackingSession(route: SessionRoute): boolean {
    return this.trackedSessionIds.has(sessionRouteKey(route));
  }

  clearSession(route: SessionRoute | string): void {
    const normalizedRoute = this.normalizeRoute(route);
    const routeKey = sessionRouteKey(normalizedRoute);
    const routeKeys = this.collectDescendantRouteKeys(routeKey);
    for (const sessionKey of routeKeys) {
      this.trackedSessionIds.delete(sessionKey);
      this.trackedSessionParents.delete(sessionKey);
      this.routesByKey.delete(sessionKey);
      this.activeTypingSessions.delete(sessionKey);
      this.subagentCardIdBySessionId.delete(sessionKey);
      this.clearSubagentsForParent(sessionKey);
    }
    this.stopTypingIndicator(normalizedRoute);

    for (const [messageKey, message] of this.messages.entries()) {
      if (!routeKeys.has(sessionRouteKey(message.route))) continue;
      this.messages.delete(messageKey);
      this.currentMessageParts.delete(messageKey);
      this.pendingParts.delete(messageKey);
      this.partHashes.delete(messageKey);
      this.stepFinishCosts.delete(messageKey);
      this.lastStreamedMessageText.delete(messageKey);
      this.thinkingFiredForMessages.delete(messageKey);
      this.clearCompletionTimer(messageKey);
    }

    this.clearV2ToolCallsForRoutes(routeKeys);
  }

  private collectDescendantRouteKeys(rootRouteKey: string): Set<string> {
    const routeKeys = new Set([rootRouteKey]);
    let added = true;
    while (added) {
      added = false;
      for (const [sessionKey, parentKey] of this.trackedSessionParents.entries()) {
        if (parentKey && routeKeys.has(parentKey) && !routeKeys.has(sessionKey)) {
          routeKeys.add(sessionKey);
          added = true;
        }
      }
    }
    return routeKeys;
  }

  clear(): void {
    this.stopTypingIndicator();
    this.trackedSessionIds.clear();
    this.routesByKey.clear();
    this.trackedSessionParents.clear();
    this.currentMessageParts.clear();
    this.pendingParts.clear();
    this.messages.clear();
    this.partHashes.clear();
    this.stepFinishCosts.clear();
    this.lastStreamedMessageText.clear();
    for (const timer of this.completionTimers.values()) {
      clearTimeout(timer);
    }
    this.completionTimers.clear();
    this.processedToolStates.clear();
    this.thinkingFiredForMessages.clear();
    this.subagentStates.clear();
    this.subagentOrderByParent.clear();
    this.subagentCardIdBySessionId.clear();
    this.pendingSubagentCardIdsByParent.clear();
    this.pendingChildSessionIdsByParent.clear();
    this.fallbackSubagentCardIdsByParent.clear();
    this.v2ToolCalls.clear();
    this.messageCount = 0;
    this.lastUpdated = 0;

    if (this.onClearedCallback) {
      try {
        this.onClearedCallback();
      } catch (err) {
        logger.error("[Aggregator] Error in clear callback:", err);
      }
    }
  }

  private clearSubagentsForParent(parentSessionId: string): void {
    const cardIds = this.subagentOrderByParent.get(parentSessionId) ?? [];

    for (const cardId of cardIds) {
      const subagent = this.subagentStates.get(cardId);
      if (subagent?.sessionId) {
        this.subagentCardIdBySessionId.delete(
          sessionRouteKey({ serverId: this.routesByKey.get(parentSessionId)?.serverId ?? "default", sessionId: subagent.sessionId }),
        );
      }
      this.subagentStates.delete(cardId);
    }

    this.subagentOrderByParent.delete(parentSessionId);
    this.pendingSubagentCardIdsByParent.delete(parentSessionId);
    this.pendingChildSessionIdsByParent.delete(parentSessionId);
    this.fallbackSubagentCardIdsByParent.delete(parentSessionId);
  }

  private emitSubagentState(parentSessionId: string): void {
    const parentRoute = this.routesByKey.get(parentSessionId);
    if (!this.onSubagentCallback || !parentRoute || !this.trackedSessionIds.has(parentSessionId)) {
      return;
    }

    const cardIds = this.subagentOrderByParent.get(parentSessionId) ?? [];
    const subagents = cardIds
      .map((cardId) => this.subagentStates.get(cardId))
      .filter((state): state is SubagentState => Boolean(state))
      .sort((left, right) => left.createdAt - right.createdAt)
      .map((state) => ({
        cardId: state.cardId,
        sessionId: state.sessionId,
        parentSessionId: state.parentSessionId,
        agent: state.agent,
        description: state.description,
        prompt: state.prompt,
        command: state.command,
        status: state.status,
        providerID: state.providerID,
        modelID: state.modelID,
        currentTool: state.currentTool,
        currentToolInput: state.currentToolInput ? { ...state.currentToolInput } : undefined,
        currentToolTitle: state.currentToolTitle,
        terminalMessage: state.terminalMessage,
        updatedAt: state.updatedAt,
      }));

    if (this.isDefaultRoute(parentRoute)) {
      this.onSubagentCallback(parentRoute.sessionId, subagents);
    } else {
      this.onSubagentCallback(parentRoute.sessionId, subagents, parentRoute);
    }
  }

  private createSubagentState(parentSessionId: string, sessionId: string | null): SubagentState {
    const cardId = `subagent-${parentSessionId}-${Date.now()}-${this.subagentStates.size}`;
    const state: SubagentState = {
      cardId,
      sessionId: sessionId ? this.routesByKey.get(sessionId)?.sessionId ?? null : null,
      parentSessionId: this.routesByKey.get(parentSessionId)?.sessionId ?? "",
      agent: "",
      description: "",
      prompt: "",
      status: "pending",
      providerID: undefined,
      modelID: undefined,
      currentTool: undefined,
      currentToolInput: undefined,
      currentToolTitle: undefined,
      terminalMessage: undefined,
      updatedAt: Date.now(),
      hasSubtaskMetadata: false,
      hasTaskToolMetadata: false,
      hasSessionTitleMetadata: false,
      createdAt: Date.now(),
    };

    this.subagentStates.set(cardId, state);
    this.getQueue(this.subagentOrderByParent, parentSessionId).push(cardId);
    if (sessionId) {
      this.subagentCardIdBySessionId.set(sessionId, cardId);
    }
    return state;
  }

  private enrichSubagentFromSubtask(
    state: SubagentState,
    details: { agent: string; description: string; prompt: string; command?: string },
  ): void {
    state.agent = details.agent || state.agent;
    state.description = details.description || details.prompt || state.description;
    state.prompt = details.prompt;
    state.command = details.command;
    state.hasSubtaskMetadata = true;
    state.updatedAt = Date.now();
  }

  private enrichSubagentFromTaskTool(
    state: SubagentState,
    details: { agent?: string; description?: string; prompt?: string; command?: string },
  ): void {
    const nextDescription = details.description?.trim() || details.prompt?.trim();
    if (details.agent?.trim()) {
      state.agent = details.agent.trim();
    }
    if (nextDescription) {
      state.description = nextDescription;
    }
    if (details.prompt?.trim()) {
      state.prompt = details.prompt.trim();
    }
    if (details.command?.trim()) {
      state.command = details.command.trim();
    }
    state.hasTaskToolMetadata = true;
    state.updatedAt = Date.now();
  }

  private enrichSubagentFromSessionTitle(state: SubagentState, title?: string): void {
    const trimmedTitle = title?.trim();
    if (!trimmedTitle) {
      return;
    }

    const match = trimmedTitle.match(/^(.*?)(?:\s+\(@([^\s)]+)\s+subagent\))?$/i);
    const rawDescription = match?.[1]?.trim() || trimmedTitle;
    const rawAgent = match?.[2]?.trim();

    if (rawDescription) {
      state.description = rawDescription;
    }

    if (rawAgent) {
      state.agent = rawAgent.replace(/^@/, "");
    }

    state.hasSessionTitleMetadata = true;
    state.updatedAt = Date.now();
  }

  private attachSessionToSubagent(cardId: string, sessionId: string): void {
    const state = this.subagentStates.get(cardId);
    if (!state) {
      return;
    }

    state.sessionId = this.routesByKey.get(sessionId)?.sessionId ?? null;
    state.updatedAt = Date.now();
    this.subagentCardIdBySessionId.set(sessionId, cardId);
    this.removeFromQueue(
      this.pendingSubagentCardIdsByParent,
      this.getSessionKey(state.parentSessionId),
      cardId,
    );
  }

  private findNextSubagentForTaskTool(parentSessionId: string): SubagentState | null {
    const cardIds = this.subagentOrderByParent.get(parentSessionId) ?? [];
    for (const cardId of cardIds) {
      const state = this.subagentStates.get(cardId);
      if (state && !state.hasTaskToolMetadata) {
        return state;
      }
    }

    return null;
  }

  private updateSubagentFromTaskTool(
    parentSessionId: string,
    input?: { [key: string]: unknown },
  ): void {
    const parentSessionKey = this.getSessionKey(parentSessionId);
    if (!input) {
      return;
    }

    const description = typeof input.description === "string" ? input.description : undefined;
    const prompt = typeof input.prompt === "string" ? input.prompt : undefined;
    const agent = typeof input.subagent_type === "string" ? input.subagent_type : undefined;
    const command = typeof input.command === "string" ? input.command : undefined;

    if (!description && !prompt && !agent && !command) {
      return;
    }

    if (!description && !prompt && !agent && !command) {
      return;
    }

    const pendingSubagent = this.findNextSubagentForTaskTool(parentSessionKey);
    const subagent = pendingSubagent ?? this.createSubagentState(parentSessionKey, null);
    if (!pendingSubagent) {
      this.getQueue(this.pendingSubagentCardIdsByParent, parentSessionKey).push(subagent.cardId);
    }
    this.enrichSubagentFromTaskTool(subagent, { agent, description, prompt, command });
    this.emitSubagentState(parentSessionKey);
  }

  private applyV2TaskMetadata(call: V2ToolCall, input: { readonly [key: string]: unknown } | undefined): void {
    if (call.tool !== "task" || call.taskMetadataApplied) return;
    this.updateSubagentFromTaskTool(call.sessionId, input);
    call.taskMetadataApplied = true;
  }

  private getOrCreateSubagentForSession(sessionId: string): SubagentState {
    const sessionKey = this.getSessionKey(sessionId);
    const existingCardId = this.subagentCardIdBySessionId.get(sessionKey);
    if (existingCardId) {
      return this.subagentStates.get(existingCardId)!;
    }

    const parentSessionKey = this.trackedSessionParents.get(sessionKey) ?? sessionKey;
    this.removeFromQueue(this.pendingChildSessionIdsByParent, parentSessionKey, sessionKey);
    const state = this.createSubagentState(parentSessionKey, sessionKey);
    this.getQueue(this.fallbackSubagentCardIdsByParent, parentSessionKey).push(state.cardId);
    return state;
  }

  private updateV2SubagentTool(sessionId: string, tool: string): void {
    const subagent = this.getOrCreateSubagentForSession(sessionId);
    subagent.status = "running";
    subagent.terminalMessage = undefined;
    subagent.currentTool = tool;
    subagent.updatedAt = Date.now();
    this.emitSubagentState(this.getSessionKey(subagent.parentSessionId));
  }

  private setV2SubagentTerminalStatus(
    sessionId: string,
    status: Extract<SubagentStatus, "completed" | "error">,
    terminalMessage?: string,
  ): void {
    const cardId = this.subagentCardIdBySessionId.get(this.getSessionKey(sessionId));
    if (!cardId) return;
    const subagent = this.subagentStates.get(cardId);
    if (!subagent) return;
    subagent.status = status;
    subagent.currentTool = undefined;
    subagent.currentToolInput = undefined;
    subagent.currentToolTitle = undefined;
    subagent.terminalMessage = terminalMessage?.trim() || undefined;
    subagent.updatedAt = Date.now();
    this.emitSubagentState(this.getSessionKey(subagent.parentSessionId));
  }

  private registerSubtaskPart(
    parentSessionId: string,
    partId: string,
    agent: string,
    description: string,
    prompt: string,
    command?: string,
  ): void {
    const parentSessionKey = this.getSessionKey(parentSessionId);
    const fallbackCardId = this.dequeue(this.fallbackSubagentCardIdsByParent, parentSessionKey);
    if (fallbackCardId) {
      const fallbackState = this.subagentStates.get(fallbackCardId);
      if (fallbackState) {
        this.enrichSubagentFromSubtask(fallbackState, { agent, description, prompt, command });
        this.emitSubagentState(parentSessionKey);
        return;
      }
    }

    const state = this.createSubagentState(parentSessionKey, null);
    this.enrichSubagentFromSubtask(state, { agent, description, prompt, command });

    const pendingChildSessionId = this.dequeue(
      this.pendingChildSessionIdsByParent,
      parentSessionKey,
    );
    if (pendingChildSessionId) {
      this.attachSessionToSubagent(state.cardId, pendingChildSessionId);
    } else {
      this.getQueue(this.pendingSubagentCardIdsByParent, parentSessionKey).push(state.cardId);
    }

    this.emitSubagentState(parentSessionKey);
  }

  private trackChildSession(sessionId: string, parentSessionId: string): void {
    const sessionKey = this.getSessionKey(sessionId);
    const parentSessionKey = this.getSessionKey(parentSessionId);
    this.routesByKey.set(sessionKey, this.routeForSessionId(sessionId));
    this.trackedSessionParents.set(sessionKey, parentSessionKey);

    const pendingCardId = this.dequeue(this.pendingSubagentCardIdsByParent, parentSessionKey);
    if (pendingCardId) {
      this.attachSessionToSubagent(pendingCardId, sessionKey);
      this.emitSubagentState(parentSessionKey);
      return;
    }

    this.getQueue(this.pendingChildSessionIdsByParent, parentSessionKey).push(sessionKey);
  }

  private clearCompletionTimer(messageKey: string): void {
    const timer = this.completionTimers.get(messageKey);
    if (!timer) {
      return;
    }

    clearTimeout(timer);
    this.completionTimers.delete(messageKey);
  }

  private clearPendingSessionWork(sessionId: string): void {
    for (const [messageKey, message] of this.messages.entries()) {
      if (message.route.serverId !== this.currentRoute.serverId || message.route.sessionId !== sessionId) continue;
      this.clearCompletionTimer(messageKey);
      this.currentMessageParts.delete(messageKey);
      this.messages.delete(messageKey);
      this.pendingParts.delete(messageKey);
      this.partHashes.delete(messageKey);
      this.stepFinishCosts.delete(messageKey);
      this.lastStreamedMessageText.delete(messageKey);
      this.thinkingFiredForMessages.delete(messageKey);
    }
  }

  private clearV2ToolCallsForSession(sessionId: string): void {
    this.clearV2ToolCallsForRoute(this.routeForSessionId(sessionId));
  }

  private clearV2ToolCallsForRoute(route: SessionRoute): void {
    this.clearV2ToolCallsForRoutes(new Set([sessionRouteKey(route)]));
  }

  private clearV2ToolCallsForRoutes(routeKeys: ReadonlySet<string>): void {
    for (const [toolKey, call] of this.v2ToolCalls.entries()) {
      if (routeKeys.has(sessionRouteKey(call.route))) {
        this.v2ToolCalls.delete(toolKey);
      }
    }
  }

  private emitMessageUpdated(messageKey: string, sessionId: string): void {
    if (!this.onMessageUpdatedCallback) {
      return;
    }

    const parts = this.currentMessageParts.get(messageKey) || [];
    const messageText = parts.join("");
    if (!messageText) {
      return;
    }

    if (this.lastStreamedMessageText.get(messageKey) === messageText) {
      return;
    }

    this.lastStreamedMessageText.set(messageKey, messageText);
    if (!this.messages.has(messageKey)) {
      return;
    }

    const message = this.messages.get(messageKey);
    if (!message) {
      return;
    }
    if (this.isDefaultRoute(message.route)) {
      this.onMessageUpdatedCallback(sessionId, message.messageId, messageText);
    } else {
      this.onMessageUpdatedCallback(sessionId, message.messageId, messageText, message.route);
    }
  }

  private scheduleMessageCompletion(messageKey: string, sessionId: string): void {
    this.clearCompletionTimer(messageKey);

    const timer = setTimeout(() => {
      this.completionTimers.delete(messageKey);
      this.finalizeMessageCompletion(messageKey, sessionId);
    }, SummaryAggregator.COMPLETION_DEBOUNCE_MS);

    this.completionTimers.set(messageKey, timer);
  }

  private flushPendingCompletionsForSession(sessionId: string): void {
    for (const [messageKey, message] of this.messages.entries()) {
      if (
        message.route.serverId !== this.currentRoute.serverId ||
        message.route.sessionId !== sessionId ||
        !this.completionTimers.has(messageKey)
      ) {
        continue;
      }

      this.clearCompletionTimer(messageKey);
      this.finalizeMessageCompletion(messageKey, sessionId);
    }
  }

  private finalizeMessageCompletion(messageKey: string, sessionId: string): void {
    const parts = this.currentMessageParts.get(messageKey) || [];
    const messageText = parts.join("");

    logger.debug(
      `[Aggregator] Message completed: messageKey=${messageKey}, textLength=${messageText.length}, totalParts=${parts.length}, session=${sessionId}`,
    );

    if (this.onCompleteCallback && messageText.length > 0) {
      const message = this.messages.get(messageKey);
      if (message) {
        this.completedAssistantMessages.set(sessionMessageKey(message.route, message.messageId), {
          route: message.route, text: messageText,
        });
        while (this.completedAssistantMessages.size > SummaryAggregator.COMPLETED_ASSISTANT_HISTORY_LIMIT) {
          const oldestKey = this.completedAssistantMessages.keys().next().value;
          if (oldestKey === undefined) break;
          this.completedAssistantMessages.delete(oldestKey);
        }
        this.emitAssistantCompletion(sessionId, message.messageId, messageText, message.route);
      }
    }

    this.currentMessageParts.delete(messageKey);
    this.messages.delete(messageKey);
    this.pendingParts.delete(messageKey);
    this.partHashes.delete(messageKey);
    this.stepFinishCosts.delete(messageKey);
    this.lastStreamedMessageText.delete(messageKey);
    this.thinkingFiredForMessages.delete(messageKey);

    logger.debug(
      `[Aggregator] Message completed cleanup: remaining messages=${this.currentMessageParts.size}`,
    );
  }
}

export const summaryAggregator = new SummaryAggregator();
