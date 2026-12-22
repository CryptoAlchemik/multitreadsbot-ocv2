import type { ModelInfo } from "../model/types.js";
import type {
  ScheduledTask,
  ScheduledTaskDeliveryTarget,
  ScheduledTaskModel,
  ScheduledTaskTopicBinding,
} from "../scheduled-task/types.js";
import type { DevopsSettings } from "../devops/types.js";
import type { TranscribeSettings } from "../transcribe/types.js";
import {
  DEFAULT_STT_SETTINGS,
  sanitizeSttSettingsValue,
  type SttSettings,
} from "../stt/model.js";
import {
  ORCHESTRATOR_AUTONOMY_LEVELS,
  ORCHESTRATOR_MODES,
  ORCHESTRATOR_PRIORITY_LEVELS,
  type OrchestratorPriorityLevel,
  type OrchestratorSettings,
} from "../orchestrator/types.js";
import path from "node:path";
import {
  GLOBAL_SCOPE_KEY,
  SCOPE_CONTEXT,
  createScopeKeyFromParams,
  parseScopeKey,
} from "../bot/scope.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";
import { writeFileAtomically } from "./atomic-write.js";
import {
  getQuotaProfile,
  isQuotaProfileName,
  resolveQuotaProfileModel,
  type QuotaProfileName,
  type QuotaTier,
  QUOTA_TIERS,
} from "../quotas/model-profiles.js";
import { recordTopicLedgerEvent, TOPIC_LEDGER_EVENT, type TopicLedgerEvent } from "./topic-ledger.js";

export interface ProjectInfo {
  serverId?: string;
  id: string;
  worktree: string;
  name?: string;
}

export interface SessionInfo {
  serverId?: string;
  id: string;
  title: string;
  directory: string;
}

export interface ServerProcessInfo {
  pid: number;
  startTime: string;
}

export interface ScheduledTaskSessionIgnoreInfo {
  sessionId: string;
  createdAt: string;
}

export interface SessionDirectoryCacheInfo {
  version: 1;
  lastSyncedUpdatedAt: number;
  directories: Array<{
    worktree: string;
    lastUpdated: number;
  }>;
}

export const TOPIC_SESSION_STATUS = {
  ACTIVE: "active",
  CLOSED: "closed",
  STALE: "stale",
  ABANDONED: "abandoned",
  ERROR: "error",
} as const;

export type TopicSessionStatus = (typeof TOPIC_SESSION_STATUS)[keyof typeof TOPIC_SESSION_STATUS];

export interface TopicSessionBinding {
  serverId?: string;
  scopeKey: string;
  chatId: number;
  threadId: number;
  sessionId: string;
  projectId: string;
  projectWorktree?: string;
  topicName?: string;
  status: TopicSessionStatus;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  isRemote?: boolean;
  allowedUserIds?: number[];
  /** Commands (without slash) remote group users may run; undefined means all commands. */
  allowedCommands?: string[];
  originChatId?: number;
  originThreadId?: number | null;
  approvalMode?: "admin" | "local";
}

export const TOOL_OUTPUT_MODES = ["full", "short", "off"] as const;
export type ToolOutputMode = (typeof TOOL_OUTPUT_MODES)[number];
export const DEFAULT_TOOL_OUTPUT_MODE: ToolOutputMode = "full";

export type TtsProviderId = "openai" | "gemini" | "gcloud" | "piper";
export const TTS_PROVIDER_IDS: readonly TtsProviderId[] = ["openai", "gemini", "gcloud", "piper"];

/** TTS choices made in the /tts wizard; unset fields fall back to the env configuration. */
export interface TtsSelection {
  provider?: TtsProviderId;
  geminiModel?: string;
  geminiVoice?: string;
  piperVoice?: string;
}

export interface ScopeState {
  selectedServerId?: string;
  project?: ProjectInfo;
  session?: SessionInfo;
  agent?: string;
  model?: ModelInfo;
  pendingSessionSelection?: {
    sessionId: string;
    model?: boolean;
    agent?: boolean;
  };
  pinnedMessageId?: number;
  ttsEnabled?: boolean;
  ttsSelection?: TtsSelection;
  toolOutputMode?: ToolOutputMode;
  orchestration?: OrchestrationSettings;
}

export type OrchestrationPermissionEffect = "allow" | "ask" | "deny";
export type OrchestrationPermissionMode = "ask" | "allow_all" | "custom";
export const ORCHESTRATION_PERMISSION_CATEGORIES = [
  "edit",
  "shell",
  "web",
  "external_directory",
] as const;
export type OrchestrationPermissionCategory = (typeof ORCHESTRATION_PERMISSION_CATEGORIES)[number];

export interface OrchestrationSettings {
  enabled: boolean;
  subagentModel?: ModelInfo;
  permissionMode: OrchestrationPermissionMode;
  customPermissions?: Partial<
    Record<OrchestrationPermissionCategory, OrchestrationPermissionEffect>
  >;
  /** Briefing + acceptance-criteria + /goal flow. Treated as on unless explicitly false. */
  goalFlow?: boolean;
}

export interface TopicScopeState extends ScopeState {
  binding?: TopicSessionBinding;
}

export interface GroupSettings {
  general?: ScopeState;
  topics?: Record<string, TopicScopeState>;
  /** Users allowed to work in this group's topics without global access (set by /remote_se). */
  allowedUserIds?: number[];
}

export interface ServerAvailabilityNotificationTarget {
  chatId: number;
  threadId: number | null;
}

export interface ServerAvailabilityRecord {
  serverId: string;
  unavailableSince: string;
  lastError: string;
  notificationTargets: ServerAvailabilityNotificationTarget[];
  nextNotificationAt?: string;
  notificationIntervalMs?: number;
  notificationsMuted?: boolean;
}

export interface PendingRestartNotice {
  chatId: number;
  threadId: number | null;
  serverName: string;
  requestedAt: string;
}

export interface DeliveryOrigin {
  readonly serverId: string;
  readonly sessionId: string;
  readonly chatId: number;
  readonly threadId: number | null;
  readonly scopeKey?: string;
  readonly updateId?: number;
  readonly messageId?: number;
}

export interface AssistantDelivery {
  readonly serverId: string;
  readonly sessionId: string;
  readonly openCodeMessageId: string;
  readonly status: "claimed" | "retryable" | "unresolved" | "exhausted" | "delivered";
  readonly attempts: number;
  readonly telegramMessageIds: readonly number[];
  readonly attemptsByChunk?: Readonly<Record<string, number>>;
  readonly route?: { readonly chatId: number; readonly threadId: number | null };
  readonly telegramTtsMessageId?: number;
}

type MutableAssistantDelivery = {
  -readonly [Key in keyof AssistantDelivery]: AssistantDelivery[Key];
};

export interface Settings {
  settingsVersion: 2;
  global?: ScopeState;
  dmScopes?: Record<string, ScopeState>;
  groups?: Record<string, GroupSettings>;
  scheduledTasks?: ScheduledTask[];
  scheduledTaskTopics?: ScheduledTaskTopicBinding[];
  scheduledTaskSessionIgnores?: ScheduledTaskSessionIgnoreInfo[];
  serverProcess?: ServerProcessInfo;
  sessionDirectoryCache?: SessionDirectoryCacheInfo;
  unavailableServers?: Record<string, ServerAvailabilityRecord>;
  pendingRestartNotice?: PendingRestartNotice;
  devops?: DevopsSettings;
  transcribe?: TranscribeSettings;
  stt?: SttSettings;
  orchestrator?: OrchestratorSettings;
  projectTags?: Record<string, string>;
  /** Tool output mode set from the General topic; applies to every topic of the project. */
  projectToolOutputModes?: Record<string, ToolOutputMode>;
  globalTtsGeminiKeyId?: string;
  deliveryOrigins?: DeliveryOrigin[];
  assistantDeliveries?: AssistantDelivery[];
}

/**
 * One pending global notice. Missing kind means profile-changed (records written before protection
 * notices existed). Protection kinds carry the remaining percent and the earliest reset time.
 */
export interface QuotaNoticePending {
  readonly id: string;
  readonly kind?: "profile-changed" | "protection-started" | "protection-restored";
  readonly from: string;
  readonly to: string;
  readonly percent?: number;
  readonly resetAt?: number;
  readonly reason?: "threshold" | "unknown";
}

export interface QuotaRoutingState {
  readonly configuredProfile: QuotaProfileName;
  readonly groupChatId?: number;
  readonly defaultAutoTier?: QuotaTier;
  readonly pendingNotificationOriginScopeKey?: string;
  readonly notificationOrigins?: Readonly<Record<string, number>>;
  readonly deliveredTransitionIds?: readonly string[];
  readonly protection?: {
    readonly active: boolean;
    readonly resetAt: Readonly<Record<string, number>>;
    readonly observedResetAt?: number;
    readonly reason?: "threshold" | "unknown";
    readonly lastGoodPercent?: number;
    readonly confirmedAt?: number;
    /** When the current protection state was last set. Recovery evidence must be fetched at or after it. */
    readonly transitionAt?: number;
    readonly latestOperatorProfile: QuotaProfileName;
  };
  readonly lastNoticeId?: string;
  readonly lastNoticeStatus?: "sent" | "failed" | "target-unconfigured";
  readonly notificationInFlightId?: string;
  readonly transitionId?: string;
  readonly pendingNotification?: QuotaNoticePending;
  /** Protection start/restore notice, kept apart from the profile-change slot so neither overwrites the other. */
  readonly pendingProtectionNotice?: QuotaNoticePending;
}

export const DEFAULT_AUTO_TIER: QuotaTier = "M";
export type DialogAutoTier = QuotaTier;
/** Provenance of the dialog model: `auto` follows the Auto tier, `pinned` is a manual or legacy choice. */
export type DialogModelSource = "auto" | "pinned";
const DIALOG_AUTO_TIERS_FILE_NAME = "dialog-auto-tiers.json";
let dialogAutoTiers: Record<string, DialogAutoTier> = {};
let dialogModelSources: Record<string, DialogModelSource> = {};

function dialogAutoTierKey(scopeKey: string): string {
  return normalizeScopeKey(scopeKey);
}

export function getDialogAutoTier(scopeKey: string): DialogAutoTier {
  return dialogAutoTiers[dialogAutoTierKey(scopeKey)] ?? DEFAULT_AUTO_TIER;
}

/**
 * Missing provenance is pinned: legacy saved choices, manual picks and undefined all stay
 * untouched. Auto is set only explicitly (new dialog default M or the 🤖 keyboard).
 */
export function getDialogModelSource(scopeKey: string): DialogModelSource {
  return dialogModelSources[dialogAutoTierKey(scopeKey)] ?? "pinned";
}

export function getConfiguredAutoTier(): QuotaTier {
  return quotaRoutingState.defaultAutoTier ?? DEFAULT_AUTO_TIER;
}

async function persistDialogAutoState(
  tiers: Record<string, DialogAutoTier>,
  sources: Record<string, DialogModelSource>,
): Promise<void> {
  const fs = await import("fs/promises");
  const filePath = path.join(path.dirname(getSettingsFilePath()), DIALOG_AUTO_TIERS_FILE_NAME);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await writeFileAtomically(filePath, JSON.stringify({ schemaVersion: 2, tiers, sources }, null, 2));
  dialogAutoTiers = tiers;
  dialogModelSources = sources;
}

/** Selecting an Auto tier makes the dialog model Auto; the tier and provenance share one private sidecar. */
export async function setDialogAutoTier(scopeKey: string, tier: DialogAutoTier): Promise<void> {
  if (!parseScopeKey(scopeKey)) return;
  return enqueueDialogAutoTierMutation(() =>
    persistDialogAutoState(
      { ...dialogAutoTiers, [dialogAutoTierKey(scopeKey)]: tier },
      { ...dialogModelSources, [dialogAutoTierKey(scopeKey)]: "auto" },
    ),
  );
}

/** A manual model pick resets provenance to pinned. */
export async function setDialogModelSource(scopeKey: string, source: DialogModelSource): Promise<void> {
  if (!parseScopeKey(scopeKey)) return;
  return enqueueDialogAutoTierMutation(() =>
    persistDialogAutoState(dialogAutoTiers, { ...dialogModelSources, [dialogAutoTierKey(scopeKey)]: source }),
  );
}

let dialogAutoTierMutationQueue: Promise<void> = Promise.resolve();
function enqueueDialogAutoTierMutation(mutation: () => Promise<void>): Promise<void> {
  const operation = dialogAutoTierMutationQueue.then(mutation);
  dialogAutoTierMutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

/** Unknown, stale or unparseable quota is protected, never treated as healthy (AC-6). */
export function isClaudeQuotaProtected(
  state: QuotaRoutingState,
  evidence?: ClaudeQuotaEvidence,
): boolean {
  if (state.protection?.active === true) return true;
  if (evidence === undefined) return false;
  if (evidence.kind === "unknown") return true;
  return evidence.remainingPercent <= 30;
}

export async function resolveAutomaticSessionModel(
  serverId: string,
  sessionId: string,
  tier: QuotaTier,
  evidence?: ClaudeQuotaEvidence,
) {
  const profile = resolveSessionModelProfile(serverId, sessionId);
  const protectedMode = isClaudeQuotaProtected(getQuotaRoutingState(), evidence);
  return resolveQuotaProfileModel(profile, tier, protectedMode);
}

/**
 * Returns undefined for a pinned dialog: a pin is a manual choice and is never
 * rerouted by quota protection or any other automatic rule.
 */
export function resolveAutomaticDialogModel(
  scopeKey: string,
  tier: QuotaTier,
  evidence?: ClaudeQuotaEvidence,
) {
  if (getDialogModelSource(scopeKey) !== "auto") return undefined;
  const state = getQuotaRoutingState();
  return resolveQuotaProfileModel(state.configuredProfile, tier, isClaudeQuotaProtected(state, evidence));
}

/**
 * Dispatch seam for normal prompt and /new. Only explicit Auto is rerouted. Pinned dialogs get
 * undefined without loading quota evidence. A failing quota read is unknown and fails closed.
 */
export async function resolveAutomaticDispatchModel(
  scopeKey: string,
  loadEvidence: () => Promise<ClaudeQuotaEvidence>,
  session?: { serverId: string; sessionId: string },
) {
  // Precedence: pinned (undefined here) > session profile > global profile.
  if (getDialogModelSource(scopeKey) !== "auto") return undefined;
  let evidence: ClaudeQuotaEvidence;
  try {
    evidence = await loadEvidence();
  } catch {
    evidence = { kind: "unknown", reason: "invalid_quota" };
  }
  const state = getQuotaRoutingState();
  const profile = session
    ? resolveSessionModelProfile(session.serverId, session.sessionId)
    : state.configuredProfile;
  return resolveQuotaProfileModel(profile, getDialogAutoTier(scopeKey), isClaudeQuotaProtected(state, evidence));
}

export type SessionModelProfileOverride = Extract<QuotaProfileName, "claude-primary" | "balanced" | "economy">;

const SESSION_MODEL_PROFILES_FILE_NAME = "session-model-profiles.json";
let sessionModelProfileOverrides: Record<string, SessionModelProfileOverride> = {};

function sessionModelProfileKey(serverId: string, sessionId: string): string {
  return JSON.stringify([normalizeServerId(serverId), sessionId]);
}

export function getSessionModelProfileOverride(
  serverId: string,
  sessionId: string,
): SessionModelProfileOverride | undefined {
  return sessionModelProfileOverrides[sessionModelProfileKey(serverId, sessionId)];
}

export async function setSessionModelProfileOverride(
  serverId: string,
  sessionId: string,
  profile: SessionModelProfileOverride | undefined,
): Promise<void> {
  if (!sessionId.trim() || (profile !== undefined && !isQuotaProfileName(profile))) return;
  return enqueueSessionProfileMutation(async () => {
    const overrides = { ...sessionModelProfileOverrides };
    const key = sessionModelProfileKey(serverId, sessionId);
    if (profile === undefined) delete overrides[key];
    else overrides[key] = profile;
    const fs = await import("fs/promises");
    const filePath = path.join(path.dirname(getSettingsFilePath()), SESSION_MODEL_PROFILES_FILE_NAME);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await writeFileAtomically(filePath, JSON.stringify({ schemaVersion: 1, overrides }, null, 2));
    sessionModelProfileOverrides = overrides;
  });
}

let sessionProfileMutationQueue: Promise<void> = Promise.resolve();
function enqueueSessionProfileMutation(mutation: () => Promise<void>): Promise<void> {
  const operation = sessionProfileMutationQueue.then(mutation);
  sessionProfileMutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export function resolveSessionModelProfile(serverId: string, sessionId: string): QuotaProfileName {
  return getSessionModelProfileOverride(serverId, sessionId) ?? getQuotaRoutingState().configuredProfile;
}

export type OperatorQuotaProfileSelection = Extract<QuotaProfileName, "claude-primary" | "balanced" | "economy">;

/** Returns true only for a real configured-profile change; a no-op returns false and changes nothing. */
export async function selectQuotaProfile(profile: OperatorQuotaProfileSelection, originScopeKey?: string): Promise<boolean> {
  return enqueueQuotaRoutingMutation(async () => {
    const state = quotaRoutingState;
    if (state.configuredProfile === profile) return false;
    const protection = state.protection?.active
      ? { ...state.protection, latestOperatorProfile: profile }
      : state.protection;
    const transitionId = `${Date.now()}:${state.configuredProfile}->${profile}`;
    await persistQuotaRoutingState({
      ...state,
      configuredProfile: profile,
      ...(protection ? { protection } : {}),
      transitionId,
      pendingNotification: { id: transitionId, from: state.configuredProfile, to: profile },
      ...(originScopeKey ? { pendingNotificationOriginScopeKey: originScopeKey } : {}),
    });
    return true;
  });
}

export type ClaudeQuotaEvidence =
  | { readonly kind: "known"; readonly fetchedAt: number; readonly remainingPercent: number; readonly windows: readonly string[]; readonly resetAt: Readonly<Record<string, number>> }
  | { readonly kind: "unknown"; readonly reason: "missing_account" | "stale" | "invalid_quota" };

export interface EffectiveQuotaRoutingStatus {
  readonly configuredProfile: QuotaProfileName;
  readonly effectiveProfile: QuotaProfileName;
  readonly protectedProfile: QuotaProfileName;
  readonly protected: boolean;
  readonly resetAt: Readonly<Record<string, number>>;
  readonly transitionId: string;
  readonly modelByTier: Readonly<Record<"S" | "M" | "L", { readonly providerID: string; readonly modelID: string }>>;
}

export type QuotaRoutingNotificationResult = "recorded" | "duplicate";

export async function updateQuotaRoutingNotification(input: {
  readonly transitionId: string;
  readonly from: string;
  readonly to: string;
  readonly groupChatId: number;
  readonly delivered?: boolean;
}): Promise<QuotaRoutingNotificationResult> {
  return enqueueQuotaRoutingMutation(async () => {
    const state = quotaRoutingState;
    const origins = state.notificationOrigins ?? {};
    const boundChatId = origins[input.transitionId] ?? input.groupChatId;
    if (state.deliveredTransitionIds?.includes(input.transitionId)) return "duplicate";
    await persistQuotaRoutingState({
      ...state,
    notificationOrigins: { ...origins, [input.transitionId]: boundChatId },
      ...(input.delivered
        ? {
            lastNoticeId: input.transitionId,
            deliveredTransitionIds: [...(state.deliveredTransitionIds ?? []), input.transitionId],
            pendingNotification: undefined,
            pendingNotificationOriginScopeKey: undefined,
          }
        : { pendingNotification: { id: input.transitionId, from: input.from, to: input.to } }),
    });
    return "recorded";
  });
}

/**
 * Serialized claim/outcome for the General notice. `claim` returns the pending transition only
 * once (it is marked delivered-in-flight by moving it out of pending); a second caller sees
 * duplicate. Delivery failure releases the claim so the transition is retried, never rerouted.
 */
export async function recordQuotaNoticeOutcome(input:
  | { readonly claim: true }
  | { readonly status: "sent" | "failed" | "target-unconfigured"; readonly deliveredId?: string; readonly releaseId?: string },
): Promise<
  | { readonly kind: "claimed"; readonly pending: QuotaNoticePending }
  | { readonly kind: "duplicate" | "none" }
> {
  let result: Awaited<ReturnType<typeof recordQuotaNoticeOutcome>> = { kind: "none" };
  await enqueueQuotaRoutingMutation(async () => {
    const state = quotaRoutingState;
    const pending = state.pendingNotification;
    if ("claim" in input) {
      if (!pending) {
        result = { kind: "none" };
        return;
      }
      if (state.deliveredTransitionIds?.includes(pending.id)) {
        result = { kind: "duplicate" };
        return;
      }
      // First caller claims the id; a concurrent second caller sees it in flight.
      if (state.notificationInFlightId === pending.id) {
        result = { kind: "duplicate" };
        return;
      }
      await persistQuotaRoutingState({ ...state, notificationInFlightId: pending.id });
      result = { kind: "claimed", pending: { ...pending } };
      return;
    }
    if (input.status === "target-unconfigured") {
      await persistQuotaRoutingState({ ...state, lastNoticeStatus: "target-unconfigured" });
      return;
    }
    if (input.status === "failed") {
      await persistQuotaRoutingState({ ...state, lastNoticeStatus: "failed", notificationInFlightId: undefined });
      return;
    }
    if (input.status === "sent" && input.deliveredId) {
      await persistQuotaRoutingState({
        ...state,
        lastNoticeId: input.deliveredId,
        lastNoticeStatus: "sent",
        deliveredTransitionIds: [...(state.deliveredTransitionIds ?? []), input.deliveredId],
        pendingNotification: undefined,
        pendingNotificationOriginScopeKey: undefined,
        notificationInFlightId: undefined,
      });
    }
  });
  return result;
}

/** Startup: a claim left in flight by a crash mid-send is released so the transition retries. */
export async function releaseStaleQuotaNoticeClaim(): Promise<void> {
  return enqueueQuotaRoutingMutation(async () => {
    const state = quotaRoutingState;
    if (state.notificationInFlightId === undefined) return;
    await persistQuotaRoutingState({ ...state, notificationInFlightId: undefined });
  });
}

export function getPendingQuotaRoutingNotification(): QuotaRoutingState["pendingNotification"] {
  return quotaRoutingState.pendingNotification;
}

export function getPendingQuotaRoutingNotificationOrigin(): string | undefined {
  const pending = quotaRoutingState.pendingNotification;
  if (!pending) return undefined;
  return quotaRoutingState.notificationOrigins?.[pending.id] === undefined
    ? quotaRoutingState.pendingNotificationOriginScopeKey
    : undefined;
}

export async function persistQuotaRoutingNotificationOrigin(scopeKey: string): Promise<void> {
  return enqueueQuotaRoutingMutation(async () => {
    const pending = quotaRoutingState.pendingNotification;
    if (!pending || quotaRoutingState.notificationOrigins?.[pending.id] !== undefined) return;
    await persistQuotaRoutingState({ ...quotaRoutingState, pendingNotificationOriginScopeKey: scopeKey });
  });
}

export function resolveEffectiveQuotaProfile(state: QuotaRoutingState): QuotaProfileName {
  return state.protection?.active ? "balanced" : state.configuredProfile;
}

interface LegacySettings {
  toolMessagesIntervalSec?: unknown;
  currentProject?: unknown;
  currentSession?: unknown;
  currentAgent?: unknown;
  currentModel?: unknown;
  pinnedMessageId?: unknown;
  scopedProjects?: Record<string, unknown>;
  scopedSessions?: Record<string, unknown>;
  scopedAgents?: Record<string, unknown>;
  scopedModels?: Record<string, unknown>;
  scopedPinnedMessageIds?: Record<string, unknown>;
  topicSessionBindings?: unknown;
  deliveryOrigins?: unknown;
  assistantDeliveries?: unknown;
  serverProcess?: unknown;
  sessionDirectoryCache?: unknown;
}

interface SettingsIndexes {
  scopedProjects: Record<string, ProjectInfo>;
  scopedSessions: Record<string, SessionInfo>;
  scopedAgents: Record<string, string>;
  scopedModels: Record<string, ModelInfo>;
  scopedPinnedMessageIds: Record<string, number>;
  scopedTtsEnabled: Record<string, boolean>;
  scopedTtsSelection: Record<string, TtsSelection>;
  scopedToolOutputMode: Record<string, ToolOutputMode>;
  scopedOrchestration: Record<string, OrchestrationSettings>;
  topicSessionBindings: Record<string, TopicSessionBinding>;
}

function createEmptySettings(): Settings {
  return { settingsVersion: 2 };
}

function createEmptyIndexes(): SettingsIndexes {
  return {
    scopedProjects: {},
    scopedSessions: {},
    scopedAgents: {},
    scopedModels: {},
    scopedPinnedMessageIds: {},
    scopedTtsEnabled: {},
    scopedTtsSelection: {},
    scopedToolOutputMode: {},
    scopedOrchestration: {},
    topicSessionBindings: {},
  };
}

export function getSettingsFilePath(): string {
  return getRuntimePaths().settingsFilePath;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function sanitizePendingNotice(value: Record<string, unknown>): QuotaNoticePending {
  const kind = value.kind === "protection-started" || value.kind === "protection-restored" || value.kind === "profile-changed"
    ? value.kind
    : undefined;
  const percent = typeof value.percent === "number" && Number.isFinite(value.percent) ? value.percent : undefined;
  const resetAt = typeof value.resetAt === "number" && Number.isFinite(value.resetAt) ? value.resetAt : undefined;
  const reason = value.reason === "threshold" || value.reason === "unknown" ? value.reason : undefined;
  return {
    id: String(value.id),
    from: String(value.from),
    to: String(value.to),
    ...(kind ? { kind } : {}),
    ...(percent !== undefined ? { percent } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(reason ? { reason } : {}),
  };
}

function normalizeServerId(value: unknown): string {
  return typeof value === "string" && value.trim().length > 0 ? value : "default";
}

function cloneProjectInfo(project: ProjectInfo): ProjectInfo {
  return { ...project, serverId: normalizeServerId(project.serverId) };
}

function cloneSessionInfo(session: SessionInfo): SessionInfo {
  return { ...session, serverId: normalizeServerId(session.serverId) };
}

function cloneServerAvailabilityRecord(record: ServerAvailabilityRecord): ServerAvailabilityRecord {
  return {
    ...record,
    notificationTargets: record.notificationTargets.map((target) => ({ ...target })),
  };
}

function sanitizeServerAvailabilityRecord(value: unknown): ServerAvailabilityRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const serverId = typeof value.serverId === "string" ? value.serverId.trim() : "";
  const unavailableSince = typeof value.unavailableSince === "string" ? value.unavailableSince : "";
  const lastError = typeof value.lastError === "string" ? value.lastError : "";
  if (!serverId || !unavailableSince || !lastError || !Array.isArray(value.notificationTargets)) {
    return undefined;
  }

  const notificationTargets = value.notificationTargets.flatMap((target) => {
    if (!isObject(target) || typeof target.chatId !== "number") {
      return [];
    }
    if (target.threadId !== null && typeof target.threadId !== "number") {
      return [];
    }
    return [{ chatId: target.chatId, threadId: target.threadId }];
  });

  const nextNotificationAt =
    typeof value.nextNotificationAt === "string" &&
    Number.isFinite(Date.parse(value.nextNotificationAt))
      ? value.nextNotificationAt
      : undefined;
  const notificationIntervalMs =
    typeof value.notificationIntervalMs === "number" &&
    Number.isInteger(value.notificationIntervalMs) &&
    value.notificationIntervalMs > 0 &&
    value.notificationIntervalMs <= 12 * 60 * 60 * 1000
      ? value.notificationIntervalMs
      : undefined;
  const notificationsMuted =
    typeof value.notificationsMuted === "boolean" ? value.notificationsMuted : undefined;

  return {
    serverId,
    unavailableSince,
    lastError,
    notificationTargets,
    ...(nextNotificationAt !== undefined ? { nextNotificationAt } : {}),
    ...(notificationIntervalMs !== undefined ? { notificationIntervalMs } : {}),
    ...(notificationsMuted !== undefined ? { notificationsMuted } : {}),
  };
}

function cloneModelInfo(model: ModelInfo): ModelInfo {
  return { ...model };
}

function cloneScheduledTaskModel(model: ScheduledTaskModel): ScheduledTaskModel {
  return { ...model };
}

function cloneScheduledTask(task: ScheduledTask): ScheduledTask {
  return {
    ...task,
    model: cloneScheduledTaskModel(task.model),
    delivery: cloneScheduledTaskDeliveryTarget(task.delivery),
  };
}

function cloneScheduledTaskDeliveryTarget(
  delivery: ScheduledTaskDeliveryTarget,
): ScheduledTaskDeliveryTarget {
  return { ...delivery };
}

function cloneScheduledTaskTopicBinding(
  binding: ScheduledTaskTopicBinding,
): ScheduledTaskTopicBinding {
  return { ...binding };
}

function cloneTopicSessionBinding(binding: TopicSessionBinding): TopicSessionBinding {
  return { ...binding, serverId: normalizeServerId(binding.serverId) };
}

function cloneScheduledTaskSessionIgnores(
  ignores: ScheduledTaskSessionIgnoreInfo[] | undefined,
): ScheduledTaskSessionIgnoreInfo[] | undefined {
  return ignores?.map((ignore) => ({ ...ignore }));
}

function normalizeScopeKey(scopeKey: string): string {
  if (scopeKey === GLOBAL_SCOPE_KEY) {
    return scopeKey;
  }

  const parsed = parseScopeKey(scopeKey);
  if (!parsed) {
    return scopeKey;
  }

  if (parsed.context === SCOPE_CONTEXT.GROUP_GENERAL) {
    return createScopeKeyFromParams({
      chatId: parsed.chatId,
      context: SCOPE_CONTEXT.GROUP_GENERAL,
    });
  }

  return createScopeKeyFromParams(parsed);
}

function isLegacySettingsShape(value: unknown): value is LegacySettings {
  if (!isObject(value)) {
    return false;
  }

  return (
    "scopedProjects" in value ||
    "scopedSessions" in value ||
    "scopedAgents" in value ||
    "scopedModels" in value ||
    "scopedPinnedMessageIds" in value ||
    "topicSessionBindings" in value ||
    "deliveryOrigins" in value ||
    "assistantDeliveries" in value ||
    "currentProject" in value ||
    "currentSession" in value ||
    "currentAgent" in value ||
    "currentModel" in value ||
    "pinnedMessageId" in value ||
    "toolMessagesIntervalSec" in value
  );
}

function looksLikeNestedSettingsShape(value: unknown): boolean {
  if (!isObject(value)) {
    return false;
  }

  return (
    "global" in value ||
    "dmScopes" in value ||
    "groups" in value ||
    "serverProcess" in value ||
    "sessionDirectoryCache" in value
    || "deliveryOrigins" in value
    || "assistantDeliveries" in value
  );
}

function createTopicBindingRecordKey(chatId: number, threadId: number): string {
  return `${chatId}:${threadId}`;
}

function createTopicBindingScopeKey(chatId: number, threadId: number): string {
  return createScopeKeyFromParams({
    chatId,
    threadId,
    context: SCOPE_CONTEXT.GROUP_TOPIC,
  });
}

function assertTopicBindingKeyMatchesBinding(
  bindingKey: string,
  binding: TopicSessionBinding,
): void {
  const expectedKey = createTopicBindingRecordKey(binding.chatId, binding.threadId);
  if (bindingKey !== expectedKey) {
    throw new Error(
      `[SettingsManager] Topic binding key mismatch: key=${bindingKey}, expected=${expectedKey}`,
    );
  }

  const normalizedScopeKey = normalizeScopeKey(binding.scopeKey);
  const expectedScopeKey = createTopicBindingScopeKey(binding.chatId, binding.threadId);
  if (normalizedScopeKey !== expectedScopeKey) {
    throw new Error(
      `[SettingsManager] Topic binding scope mismatch: scope=${binding.scopeKey}, expected=${expectedScopeKey}`,
    );
  }
}

function sanitizeProjectInfo(value: unknown): ProjectInfo | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const id = typeof value.id === "string" ? value.id : "";
  const worktree = typeof value.worktree === "string" ? value.worktree : "";
  if (!id || !worktree) {
    return undefined;
  }

  return {
    serverId: normalizeServerId(value.serverId),
    id,
    worktree,
    name: typeof value.name === "string" ? value.name : undefined,
  };
}

function sanitizeSessionInfo(value: unknown): SessionInfo | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const id = typeof value.id === "string" ? value.id : "";
  const title = typeof value.title === "string" ? value.title : "";
  const directory = typeof value.directory === "string" ? value.directory : "";
  if (!id || !title || !directory) {
    return undefined;
  }

  return { serverId: normalizeServerId(value.serverId), id, title, directory };
}

function sanitizeModelInfo(value: unknown): ModelInfo | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const providerID = typeof value.providerID === "string" ? value.providerID : "";
  const modelID = typeof value.modelID === "string" ? value.modelID : "";
  if (!providerID || !modelID) {
    return undefined;
  }

  return {
    providerID,
    modelID,
    variant: typeof value.variant === "string" ? value.variant : undefined,
  };
}

function sanitizeServerProcessInfo(value: unknown): ServerProcessInfo | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const pid = typeof value.pid === "number" ? value.pid : null;
  const startTime = typeof value.startTime === "string" ? value.startTime : "";
  if (pid === null || !startTime) {
    return undefined;
  }

  return { pid, startTime };
}

function sanitizePendingRestartNotice(value: unknown): PendingRestartNotice | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const { chatId, threadId, serverName, requestedAt } = value;
  if (typeof chatId !== "number" || !Number.isInteger(chatId)) {
    return undefined;
  }
  if (threadId !== null && (typeof threadId !== "number" || !Number.isInteger(threadId))) {
    return undefined;
  }
  if (typeof serverName !== "string" || !isValidIsoDatetime(requestedAt)) {
    return undefined;
  }

  return { chatId, threadId, serverName, requestedAt };
}

function isValidIsoDatetime(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function sanitizeScheduledTaskModel(value: unknown): ScheduledTaskModel | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const providerID = typeof value.providerID === "string" ? value.providerID : "";
  const modelID = typeof value.modelID === "string" ? value.modelID : "";
  if (!providerID || !modelID) {
    return undefined;
  }

  return {
    providerID,
    modelID,
    variant: typeof value.variant === "string" ? value.variant : null,
  };
}

function sanitizeScheduledTaskDeliveryTarget(
  value: unknown,
): ScheduledTaskDeliveryTarget | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const chatId = typeof value.chatId === "number" ? value.chatId : null;
  const threadId =
    value.threadId === null
      ? null
      : typeof value.threadId === "number"
        ? value.threadId
        : undefined;

  if (chatId === null || threadId === undefined) {
    return undefined;
  }

  return { chatId, threadId };
}

function sanitizeScheduledTaskTopicBinding(value: unknown): ScheduledTaskTopicBinding | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const chatId = typeof value.chatId === "number" ? value.chatId : null;
  const projectId = typeof value.projectId === "string" ? value.projectId : "";
  const projectWorktree = typeof value.projectWorktree === "string" ? value.projectWorktree : "";
  const threadId = typeof value.threadId === "number" ? value.threadId : null;
  const topicName = typeof value.topicName === "string" ? value.topicName.trim() : "";
  const createdAt = isValidIsoDatetime(value.createdAt) ? value.createdAt : "";
  const updatedAt = isValidIsoDatetime(value.updatedAt) ? value.updatedAt : "";

  if (
    chatId === null ||
    !projectId ||
    !projectWorktree ||
    threadId === null ||
    threadId <= 0 ||
    !topicName ||
    !createdAt ||
    !updatedAt
  ) {
    return undefined;
  }

  return {
    chatId,
    projectId,
    projectWorktree,
    threadId,
    topicName,
    createdAt,
    updatedAt,
  };
}

function sanitizeScheduledTaskTopics(value: unknown): ScheduledTaskTopicBinding[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const bindings = value
    .map((binding) => sanitizeScheduledTaskTopicBinding(binding))
    .filter((binding): binding is ScheduledTaskTopicBinding => binding !== undefined);

  return bindings.length > 0 ? bindings : undefined;
}

function sanitizeScheduledTaskSessionIgnoreInfo(
  value: unknown,
): ScheduledTaskSessionIgnoreInfo | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const sessionId = typeof value.sessionId === "string" ? value.sessionId : "";
  const createdAt = isValidIsoDatetime(value.createdAt) ? value.createdAt : "";

  if (!sessionId || !createdAt) {
    return undefined;
  }

  return { sessionId, createdAt };
}

function sanitizeScheduledTaskSessionIgnores(
  value: unknown,
): ScheduledTaskSessionIgnoreInfo[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const ignores = value
    .map((ignore) => sanitizeScheduledTaskSessionIgnoreInfo(ignore))
    .filter((ignore): ignore is ScheduledTaskSessionIgnoreInfo => ignore !== undefined);

  return ignores.length > 0 ? ignores : undefined;
}

function sanitizeScheduledTask(value: unknown): ScheduledTask | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const id = typeof value.id === "string" ? value.id : "";
  const serverId = normalizeServerId(value.serverId);
  const kind = value.kind;
  const projectId = typeof value.projectId === "string" ? value.projectId : "";
  const projectWorktree = typeof value.projectWorktree === "string" ? value.projectWorktree : "";
  const createdFromScopeKey =
    typeof value.createdFromScopeKey === "string" ? value.createdFromScopeKey : "";
  const agent = value.agent === null || typeof value.agent === "string" ? value.agent : undefined;
  const model = sanitizeScheduledTaskModel(value.model);
  const delivery = sanitizeScheduledTaskDeliveryTarget(value.delivery);
  const scheduleText = typeof value.scheduleText === "string" ? value.scheduleText : "";
  const scheduleSummary = typeof value.scheduleSummary === "string" ? value.scheduleSummary : "";
  const timezone = typeof value.timezone === "string" ? value.timezone : "";
  const prompt = typeof value.prompt === "string" ? value.prompt : "";
  const createdAt = isValidIsoDatetime(value.createdAt) ? value.createdAt : "";
  const nextRunAt =
    value.nextRunAt === null || isValidIsoDatetime(value.nextRunAt) ? value.nextRunAt : undefined;
  const lastRunAt =
    value.lastRunAt === null || isValidIsoDatetime(value.lastRunAt) ? value.lastRunAt : undefined;
  const runCount =
    typeof value.runCount === "number" && value.runCount >= 0 ? value.runCount : null;
  const lastStatus = value.lastStatus;
  const lastError =
    value.lastError === null || typeof value.lastError === "string" ? value.lastError : undefined;

  if (
    !id ||
    !projectId ||
    !projectWorktree ||
    !createdFromScopeKey ||
    agent === undefined ||
    !model ||
    !delivery ||
    !scheduleText ||
    !scheduleSummary ||
    !timezone ||
    !prompt ||
    !createdAt ||
    nextRunAt === undefined ||
    lastRunAt === undefined ||
    runCount === null ||
    (lastStatus !== "idle" &&
      lastStatus !== "running" &&
      lastStatus !== "success" &&
      lastStatus !== "error") ||
    lastError === undefined
  ) {
    return undefined;
  }

  if (kind === "cron") {
    const cron = typeof value.cron === "string" ? value.cron : "";
    if (!cron || "runAt" in value) {
      return undefined;
    }

    return {
      id,
      serverId,
      kind,
      projectId,
      projectWorktree,
      createdFromScopeKey,
      agent,
      model,
      delivery,
      scheduleText,
      scheduleSummary,
      timezone,
      prompt,
      createdAt,
      nextRunAt,
      lastRunAt,
      runCount,
      lastStatus,
      lastError,
      cron,
    };
  }

  if (kind === "once") {
    const runAt = isValidIsoDatetime(value.runAt) ? value.runAt : "";
    if (!runAt || "cron" in value) {
      return undefined;
    }

    return {
      id,
      serverId,
      kind,
      projectId,
      projectWorktree,
      createdFromScopeKey,
      agent,
      model,
      delivery,
      scheduleText,
      scheduleSummary,
      timezone,
      prompt,
      createdAt,
      nextRunAt,
      lastRunAt,
      runCount,
      lastStatus,
      lastError,
      runAt,
    };
  }

  return undefined;
}

function sanitizeScheduledTasks(value: unknown): ScheduledTask[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const tasks = value
    .map((task) => sanitizeScheduledTask(task))
    .filter((task): task is ScheduledTask => task !== undefined);

  return tasks.length > 0 ? tasks : undefined;
}

function sanitizeProjectTags(value: unknown): Record<string, string> | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && entry[1].trim().length > 0,
  );

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function sanitizeProjectToolOutputModes(
  value: unknown,
): Record<string, ToolOutputMode> | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const entries = Object.entries(value).filter((entry): entry is [string, ToolOutputMode] =>
    TOOL_OUTPUT_MODES.some((mode) => mode === entry[1]),
  );

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function sanitizeSessionDirectoryCacheInfo(value: unknown): SessionDirectoryCacheInfo | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const version = value.version === 1 ? 1 : null;
  const lastSyncedUpdatedAt =
    typeof value.lastSyncedUpdatedAt === "number" ? value.lastSyncedUpdatedAt : null;
  const directories = Array.isArray(value.directories)
    ? value.directories
        .map((entry) => {
          if (!isObject(entry)) {
            return null;
          }

          const worktree = typeof entry.worktree === "string" ? entry.worktree : "";
          const lastUpdated = typeof entry.lastUpdated === "number" ? entry.lastUpdated : null;
          if (!worktree || lastUpdated === null) {
            return null;
          }

          return { worktree, lastUpdated };
        })
        .filter((entry): entry is { worktree: string; lastUpdated: number } => entry !== null)
    : [];

  if (version === null || lastSyncedUpdatedAt === null) {
    return undefined;
  }

  return {
    version,
    lastSyncedUpdatedAt,
    directories,
  };
}

function isTopicSessionStatus(value: unknown): value is TopicSessionStatus {
  return Object.values(TOPIC_SESSION_STATUS).includes(value as TopicSessionStatus);
}

function sanitizeTopicSessionBindingValue(
  value: unknown,
  expectedScopeKey?: string,
  expectedChatId?: number,
  expectedThreadId?: number,
): TopicSessionBinding | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const now = Date.now();
  const scopeKey = typeof value.scopeKey === "string" ? value.scopeKey : "";
  const chatId = typeof value.chatId === "number" ? value.chatId : null;
  const threadId = typeof value.threadId === "number" ? value.threadId : null;
  const sessionId = typeof value.sessionId === "string" ? value.sessionId : "";
  const projectId = typeof value.projectId === "string" ? value.projectId : "";

  if (!scopeKey || chatId === null || threadId === null || !sessionId || !projectId) {
    return undefined;
  }

  if (expectedScopeKey && scopeKey !== expectedScopeKey) {
    return undefined;
  }

  if (expectedChatId !== undefined && chatId !== expectedChatId) {
    return undefined;
  }

  if (expectedThreadId !== undefined && threadId !== expectedThreadId) {
    return undefined;
  }

  const createdAt = typeof value.createdAt === "number" ? value.createdAt : now;
  const updatedAt = typeof value.updatedAt === "number" ? value.updatedAt : createdAt;
  const normalizedScopeKey = normalizeScopeKey(scopeKey);
  const canonicalScopeKey = createTopicBindingScopeKey(chatId, threadId);

  if (normalizedScopeKey !== canonicalScopeKey) {
    return undefined;
  }

  return {
    serverId: normalizeServerId(value.serverId),
    scopeKey: canonicalScopeKey,
    chatId,
    threadId,
    sessionId,
    projectId,
    projectWorktree: typeof value.projectWorktree === "string" ? value.projectWorktree : undefined,
    topicName: typeof value.topicName === "string" ? value.topicName : undefined,
    isRemote: typeof value.isRemote === "boolean" ? value.isRemote : undefined,
    allowedUserIds: Array.isArray(value.allowedUserIds)
      ? value.allowedUserIds.filter((id): id is number => typeof id === "number")
      : undefined,
    allowedCommands: Array.isArray(value.allowedCommands)
      ? value.allowedCommands.filter((command): command is string => typeof command === "string")
      : undefined,
    originChatId: typeof value.originChatId === "number" ? value.originChatId : undefined,
    originThreadId:
      value.originThreadId === null
        ? null
        : typeof value.originThreadId === "number"
          ? value.originThreadId
          : undefined,
    approvalMode:
      value.approvalMode === "admin" || value.approvalMode === "local"
        ? value.approvalMode
        : undefined,
    status: isTopicSessionStatus(value.status) ? value.status : TOPIC_SESSION_STATUS.ACTIVE,
    createdAt,
    updatedAt,
    closedAt: typeof value.closedAt === "number" ? value.closedAt : undefined,
  };
}

function sanitizeLegacyTopicSessionBindings(
  value: unknown,
): Record<string, TopicSessionBinding> | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const entries = Object.entries(value)
    .map(([bindingKey, rawBinding]) => {
      const binding = sanitizeTopicSessionBinding(rawBinding);
      return binding ? ([bindingKey, binding] as const) : null;
    })
    .filter((entry): entry is readonly [string, TopicSessionBinding] => entry !== null);

  if (entries.length === 0) {
    return undefined;
  }

  return Object.fromEntries(entries);
}

function sanitizeScopeState(value: unknown): ScopeState | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const project = sanitizeProjectInfo(value.project);
  const session = sanitizeSessionInfo(value.session);
  const selectedServerId =
    typeof value.selectedServerId === "string" && value.selectedServerId.trim().length > 0
      ? value.selectedServerId
      : undefined;
  const agent = typeof value.agent === "string" ? value.agent : undefined;
  const model = sanitizeModelInfo(value.model);
  const pendingSessionValue = value.pendingSessionSelection;
  const pendingSessionSelection =
    isObject(pendingSessionValue) && typeof pendingSessionValue.sessionId === "string"
      ? {
          sessionId: pendingSessionValue.sessionId,
          ...(pendingSessionValue.model === true ? { model: true } : {}),
          ...(pendingSessionValue.agent === true ? { agent: true } : {}),
        }
      : undefined;
  const pinnedMessageId =
    typeof value.pinnedMessageId === "number" ? value.pinnedMessageId : undefined;
  const ttsEnabled = typeof value.ttsEnabled === "boolean" ? value.ttsEnabled : undefined;
  const ttsSelection = sanitizeTtsSelection(value.ttsSelection);
  const toolOutputMode = TOOL_OUTPUT_MODES.find((mode) => mode === value.toolOutputMode);
  const orchestration = sanitizeOrchestrationSettings(value.orchestration);

  if (
    !project &&
    !session &&
    !selectedServerId &&
    !agent &&
    !model &&
    !pendingSessionSelection &&
    pinnedMessageId === undefined &&
    ttsEnabled === undefined &&
    !ttsSelection &&
    toolOutputMode === undefined &&
    !orchestration
  ) {
    return undefined;
  }

  return {
    selectedServerId,
    project,
    session,
    agent,
    model,
    pendingSessionSelection,
    pinnedMessageId,
    ttsEnabled,
    ttsSelection,
    toolOutputMode,
    orchestration,
  };
}

function sanitizeTtsText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 120
    ? value.trim()
    : undefined;
}

function sanitizeTtsSelection(value: unknown): TtsSelection | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const raw = value as Record<string, unknown>;
  const provider = TTS_PROVIDER_IDS.find((id) => id === raw.provider);
  const selection: TtsSelection = {
    provider,
    geminiModel: sanitizeTtsText(raw.geminiModel),
    geminiVoice: sanitizeTtsText(raw.geminiVoice),
    piperVoice: sanitizeTtsText(raw.piperVoice),
  };

  return Object.values(selection).some((entry) => entry !== undefined) ? selection : undefined;
}

const ORCHESTRATION_PERMISSION_MODES: readonly OrchestrationPermissionMode[] = [
  "ask",
  "allow_all",
  "custom",
];
const ORCHESTRATION_PERMISSION_EFFECTS: readonly OrchestrationPermissionEffect[] = [
  "allow",
  "ask",
  "deny",
];

function sanitizeOrchestrationSettings(value: unknown): OrchestrationSettings | undefined {
  if (!isObject(value) || typeof value.enabled !== "boolean") {
    return undefined;
  }

  const permissionMode = ORCHESTRATION_PERMISSION_MODES.includes(
    value.permissionMode as OrchestrationPermissionMode,
  )
    ? (value.permissionMode as OrchestrationPermissionMode)
    : "ask";
  const subagentModel = sanitizeModelInfo(value.subagentModel);

  let customPermissions: OrchestrationSettings["customPermissions"];
  if (isObject(value.customPermissions)) {
    const rawPermissions = value.customPermissions;
    const entries = ORCHESTRATION_PERMISSION_CATEGORIES.flatMap((category) => {
      const effect = rawPermissions[category];
      return ORCHESTRATION_PERMISSION_EFFECTS.includes(effect as OrchestrationPermissionEffect)
        ? [[category, effect as OrchestrationPermissionEffect] as const]
        : [];
    });
    customPermissions = entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }

  return {
    enabled: value.enabled,
    ...(subagentModel ? { subagentModel } : {}),
    permissionMode,
    ...(customPermissions ? { customPermissions } : {}),
    ...(typeof value.goalFlow === "boolean" ? { goalFlow: value.goalFlow } : {}),
  };
}

function cloneOrchestrationSettings(settings: OrchestrationSettings): OrchestrationSettings {
  return {
    ...settings,
    ...(settings.subagentModel ? { subagentModel: cloneModelInfo(settings.subagentModel) } : {}),
    ...(settings.customPermissions ? { customPermissions: { ...settings.customPermissions } } : {}),
  };
}

function sanitizeTopicScopeState(
  value: unknown,
  chatId: number,
  threadId: number,
): TopicScopeState | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const scopeKey = createScopeKeyFromParams({
    chatId,
    threadId,
    context: SCOPE_CONTEXT.GROUP_TOPIC,
  });

  const baseState = sanitizeScopeState(value);
  const binding = sanitizeTopicSessionBinding(value.binding, scopeKey, chatId, threadId);

  if (!baseState && !binding) {
    return undefined;
  }

  return {
    ...(baseState ?? {}),
    binding,
  };
}

function sanitizeGroupSettings(value: unknown, chatId: number): GroupSettings | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const general = sanitizeScopeState(value.general);
  const topics = isObject(value.topics)
    ? Object.fromEntries(
        Object.entries(value.topics)
          .map(([threadIdKey, topicState]) => {
            const threadId = Number.parseInt(threadIdKey, 10);
            if (!Number.isInteger(threadId) || threadId <= 0) {
              return null;
            }

            const sanitized = sanitizeTopicScopeState(topicState, chatId, threadId);
            return sanitized ? ([threadIdKey, sanitized] as const) : null;
          })
          .filter((entry): entry is readonly [string, TopicScopeState] => entry !== null),
      )
    : undefined;

  const allowedUserIds = sanitizeUserIds(value.allowedUserIds);

  if (!general && (!topics || Object.keys(topics).length === 0) && !allowedUserIds) {
    return undefined;
  }

  return {
    general,
    topics: topics && Object.keys(topics).length > 0 ? topics : undefined,
    allowedUserIds,
  };
}

function sanitizeUserIds(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const ids = value.filter((id): id is number => Number.isInteger(id) && id > 0);
  return ids.length > 0 ? [...new Set(ids)] : undefined;
}

export const MAX_TTS_KEY_ID_LENGTH = 64;

const MAX_DELIVERY_ORIGINS = 500;
const MAX_ASSISTANT_DELIVERIES = 500;

function sanitizeDeliveryOrigins(value: unknown): DeliveryOrigin[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const origins = value
    .filter((item): item is Record<string, unknown> => isObject(item))
    .filter(
      (item) =>
        typeof item.serverId === "string" &&
        typeof item.sessionId === "string" &&
        isValidTelegramChatId(item.chatId) &&
        (item.threadId === null || isValidTelegramMessageId(item.threadId)) &&
        (item.updateId === undefined || isValidTelegramUpdateId(item.updateId)) &&
        (item.messageId === undefined || isValidTelegramMessageId(item.messageId)) &&
        (item.scopeKey === undefined || (typeof item.scopeKey === "string" && parseScopeKey(item.scopeKey) !== null)),
    )
    .map((item) => ({
      serverId: item.serverId as string,
      sessionId: item.sessionId as string,
      chatId: item.chatId as number,
      threadId: item.threadId as number | null,
      ...(typeof item.scopeKey === "string" ? { scopeKey: item.scopeKey } : {}),
      ...(typeof item.updateId === "number" ? { updateId: item.updateId } : {}),
      ...(typeof item.messageId === "number" ? { messageId: item.messageId } : {}),
    }));
  return origins.length ? origins.slice(0, MAX_DELIVERY_ORIGINS) : undefined;
}

function isValidTelegramChatId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value !== 0;
}

function isValidTelegramMessageId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

function isValidTelegramUpdateId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function mergeTelegramMessageIds(previous: readonly number[], next: readonly number[]): number[] {
  return Array.from({ length: Math.max(previous.length, next.length) }, (_, index) => {
    if (next.length === 1 && previous.length > 1) return previous[index] ?? next[0] ?? 0;
    const nextId = next[index];
    return nextId !== undefined && nextId > 0 ? nextId : previous[index] ?? 0;
  });
}

function sanitizeAssistantDeliveries(value: unknown): AssistantDelivery[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const records = value
    .filter((item): item is Record<string, unknown> => isObject(item))
    .filter(
      (item) =>
        typeof item.serverId === "string" &&
        typeof item.sessionId === "string" &&
        typeof item.openCodeMessageId === "string" &&
        (item.status === "claimed" || item.status === "retryable" || item.status === "unresolved" || item.status === "exhausted" || item.status === "delivered") &&
        typeof item.attempts === "number" && Number.isSafeInteger(item.attempts) && item.attempts >= 0 &&
        Array.isArray(item.telegramMessageIds),
    )
    .map((item) => ({
      serverId: item.serverId as string,
      sessionId: item.sessionId as string,
      openCodeMessageId: item.openCodeMessageId as string,
      status: item.status as AssistantDelivery["status"],
      attempts: item.attempts as number,
      telegramMessageIds: (item.telegramMessageIds as unknown[]).map(
        (id): number => isValidTelegramMessageId(id) ? id : 0,
      ),
      attemptsByChunk: isObject(item.attemptsByChunk)
        ? Object.fromEntries(
            Object.entries(item.attemptsByChunk).filter(
              (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isSafeInteger(entry[1]) && entry[1] >= 0,
            ),
          )
        : undefined,
      ...(isObject(item.route) && isValidTelegramChatId(item.route.chatId) &&
        (item.route.threadId === null || isValidTelegramMessageId(item.route.threadId))
        ? { route: { chatId: item.route.chatId, threadId: item.route.threadId === null ? null : item.route.threadId } }
        : {}),
      ...(isValidTelegramMessageId(item.telegramTtsMessageId) ? { telegramTtsMessageId: item.telegramTtsMessageId } : {}),
    }));
  if (records.length <= MAX_ASSISTANT_DELIVERIES) return records.length ? records : undefined;
  const removable = new Set(records.filter((record) => record.status === "delivered").slice(0, records.length - MAX_ASSISTANT_DELIVERIES));
  return records.filter((record) => !removable.has(record));
}

function sanitizeTtsGeminiKeyId(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TTS_KEY_ID_LENGTH) {
    return undefined;
  }
  return trimmed;
}

function sanitizeSettingsV2(value: unknown): Settings {
  if (!isObject(value)) {
    return createEmptySettings();
  }

  const global = sanitizeScopeState(value.global);
  const dmScopes = isObject(value.dmScopes)
    ? Object.fromEntries(
        Object.entries(value.dmScopes)
          .map(([chatId, scopeState]) => {
            const sanitized = sanitizeScopeState(scopeState);
            return sanitized ? ([chatId, sanitized] as const) : null;
          })
          .filter((entry): entry is readonly [string, ScopeState] => entry !== null),
      )
    : undefined;
  const groups = isObject(value.groups)
    ? Object.fromEntries(
        Object.entries(value.groups)
          .map(([chatIdKey, group]) => {
            const chatId = Number.parseInt(chatIdKey, 10);
            if (Number.isNaN(chatId)) {
              return null;
            }

            const sanitized = sanitizeGroupSettings(group, chatId);
            return sanitized ? ([chatIdKey, sanitized] as const) : null;
          })
          .filter((entry): entry is readonly [string, GroupSettings] => entry !== null),
      )
    : undefined;
  const unavailableServers = isObject(value.unavailableServers)
    ? Object.fromEntries(
        Object.entries(value.unavailableServers)
          .map(([serverId, record]) => {
            const sanitized = sanitizeServerAvailabilityRecord(record);
            return sanitized && sanitized.serverId === serverId
              ? ([serverId, sanitized] as const)
              : null;
          })
          .filter((entry): entry is readonly [string, ServerAvailabilityRecord] => entry !== null),
      )
    : undefined;

  const deliveryOrigins = sanitizeDeliveryOrigins(value.deliveryOrigins);
  const assistantDeliveries = sanitizeAssistantDeliveries(value.assistantDeliveries);
  return {
    settingsVersion: 2,
    global,
    dmScopes: dmScopes && Object.keys(dmScopes).length > 0 ? dmScopes : undefined,
    groups: groups && Object.keys(groups).length > 0 ? groups : undefined,
    scheduledTasks: sanitizeScheduledTasks(value.scheduledTasks),
    scheduledTaskTopics: sanitizeScheduledTaskTopics(value.scheduledTaskTopics),
    scheduledTaskSessionIgnores: sanitizeScheduledTaskSessionIgnores(
      value.scheduledTaskSessionIgnores,
    ),
    serverProcess: sanitizeServerProcessInfo(value.serverProcess),
    sessionDirectoryCache: sanitizeSessionDirectoryCacheInfo(value.sessionDirectoryCache),
    unavailableServers:
      unavailableServers && Object.keys(unavailableServers).length > 0
        ? unavailableServers
        : undefined,
    pendingRestartNotice: sanitizePendingRestartNotice(value.pendingRestartNotice),
    devops: sanitizeDevopsSettings(value.devops),
    transcribe: sanitizeTranscribeSettings(value.transcribe),
    stt: sanitizeSttSettingsValue(value.stt),
    orchestrator: sanitizeOrchestratorSettings(value.orchestrator),
    projectTags: sanitizeProjectTags(value.projectTags),
    projectToolOutputModes: sanitizeProjectToolOutputModes(value.projectToolOutputModes),
    globalTtsGeminiKeyId: sanitizeTtsGeminiKeyId(value.globalTtsGeminiKeyId),
    deliveryOrigins,
    assistantDeliveries,
  };
}

export function sanitizeQuotaRoutingState(rawValue: unknown): QuotaRoutingState {
  if (!isObject(rawValue)) return { configuredProfile: "balanced" };
  const value = rawValue;
  const rawProtection = isObject(value.protection) ? value.protection : undefined;
  const resetAt = rawProtection && isObject(rawProtection.resetAt)
    ? Object.fromEntries(Object.entries(rawProtection.resetAt).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])))
    : undefined;
  const latestOperatorProfile = rawProtection && isQuotaProfileName(rawProtection.latestOperatorProfile)
    ? rawProtection.latestOperatorProfile
    : isQuotaProfileName(value.configuredProfile) ? value.configuredProfile : "balanced";
  const reason: "unknown" | "threshold" | undefined = rawProtection?.reason === "unknown" || rawProtection?.reason === "threshold" ? rawProtection.reason : undefined;
  const protection = rawProtection && typeof rawProtection.active === "boolean" && resetAt
    ? {
        active: rawProtection.active,
        resetAt,
        latestOperatorProfile,
        ...(typeof rawProtection.observedResetAt === "number" ? { observedResetAt: rawProtection.observedResetAt } : {}),
        ...(reason ? { reason } : {}),
        ...(typeof rawProtection.confirmedAt === "number" ? { confirmedAt: rawProtection.confirmedAt } : {}),
        ...(typeof rawProtection.transitionAt === "number" ? { transitionAt: rawProtection.transitionAt } : {}),
        ...(typeof rawProtection.lastGoodPercent === "number" ? { lastGoodPercent: rawProtection.lastGoodPercent } : {}),
      }
    : undefined;
  return {
    configuredProfile: isQuotaProfileName(value.configuredProfile) ? value.configuredProfile : "balanced",
    ...(typeof value.groupChatId === "number" && Number.isSafeInteger(value.groupChatId) ? { groupChatId: value.groupChatId } : {}),
    ...(QUOTA_TIERS.includes(value.defaultAutoTier as QuotaTier) ? { defaultAutoTier: value.defaultAutoTier as QuotaTier } : {}),
    ...(isObject(value.notificationOrigins)
      ? { notificationOrigins: Object.fromEntries(Object.entries(value.notificationOrigins).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isSafeInteger(entry[1]))) }
      : {}),
    ...(typeof value.pendingNotificationOriginScopeKey === "string"
      ? { pendingNotificationOriginScopeKey: value.pendingNotificationOriginScopeKey }
      : {}),
    ...(Array.isArray(value.deliveredTransitionIds)
      ? { deliveredTransitionIds: value.deliveredTransitionIds.filter((entry): entry is string => typeof entry === "string") }
      : {}),
    ...(protection ? { protection } : {}),
    ...(typeof value.lastNoticeId === "string" ? { lastNoticeId: value.lastNoticeId } : {}),
    ...(value.lastNoticeStatus === "sent" || value.lastNoticeStatus === "failed" || value.lastNoticeStatus === "target-unconfigured"
      ? { lastNoticeStatus: value.lastNoticeStatus }
      : {}),
    ...(typeof value.notificationInFlightId === "string" ? { notificationInFlightId: value.notificationInFlightId } : {}),
    ...(typeof value.transitionId === "string" ? { transitionId: value.transitionId } : {}),
    ...(isObject(value.pendingNotification) && typeof value.pendingNotification.id === "string" && typeof value.pendingNotification.from === "string" && typeof value.pendingNotification.to === "string"
      ? { pendingNotification: sanitizePendingNotice(value.pendingNotification) }
      : {}),
    ...(isObject(value.pendingProtectionNotice) && typeof value.pendingProtectionNotice.id === "string"
      ? { pendingProtectionNotice: sanitizePendingNotice(value.pendingProtectionNotice) }
      : {}),
  };
}

function getOrCreateGroup(settings: Settings, chatId: number): GroupSettings {
  settings.groups ??= {};
  settings.groups[String(chatId)] ??= {};
  return settings.groups[String(chatId)]!;
}

function getOrCreateScopeState(
  settings: Settings,
  scopeKey: string,
): ScopeState | TopicScopeState | null {
  const normalizedScopeKey = normalizeScopeKey(scopeKey);

  if (normalizedScopeKey === GLOBAL_SCOPE_KEY) {
    settings.global ??= {};
    return settings.global;
  }

  const parsed = parseScopeKey(normalizedScopeKey);
  if (!parsed) {
    return null;
  }

  if (parsed.context === SCOPE_CONTEXT.DM) {
    settings.dmScopes ??= {};
    settings.dmScopes[String(parsed.chatId)] ??= {};
    return settings.dmScopes[String(parsed.chatId)]!;
  }

  const group = getOrCreateGroup(settings, parsed.chatId);
  if (parsed.context === SCOPE_CONTEXT.GROUP_GENERAL || parsed.threadId === undefined) {
    group.general ??= {};
    return group.general;
  }

  group.topics ??= {};
  group.topics[String(parsed.threadId)] ??= {};
  return group.topics[String(parsed.threadId)]!;
}

function isEmptyScopeState(state: ScopeState | TopicScopeState | undefined): boolean {
  if (!state) {
    return true;
  }

  return (
    state.selectedServerId === undefined &&
    state.project === undefined &&
    state.session === undefined &&
    state.agent === undefined &&
    state.model === undefined &&
    state.pendingSessionSelection === undefined &&
    state.pinnedMessageId === undefined &&
    state.ttsEnabled === undefined &&
    state.ttsSelection === undefined &&
    state.toolOutputMode === undefined &&
    state.orchestration === undefined &&
    (!("binding" in state) || state.binding === undefined)
  );
}

function pruneEmptySettings(settings: Settings, scopeKey?: string): void {
  if (!scopeKey) {
    if (isEmptyScopeState(settings.global)) {
      settings.global = undefined;
    }

    if (settings.dmScopes) {
      for (const [chatId, state] of Object.entries(settings.dmScopes)) {
        if (isEmptyScopeState(state)) {
          delete settings.dmScopes[chatId];
        }
      }
      if (Object.keys(settings.dmScopes).length === 0) {
        settings.dmScopes = undefined;
      }
    }

    if (settings.groups) {
      for (const [chatId, group] of Object.entries(settings.groups)) {
        if (group.topics) {
          for (const [threadId, topicState] of Object.entries(group.topics)) {
            if (isEmptyScopeState(topicState)) {
              delete group.topics[threadId];
            }
          }
          if (Object.keys(group.topics).length === 0) {
            group.topics = undefined;
          }
        }

        if (isEmptyScopeState(group.general)) {
          group.general = undefined;
        }

        if (!group.general && !group.topics && !group.allowedUserIds) {
          delete settings.groups[chatId];
        }
      }
      if (Object.keys(settings.groups).length === 0) {
        settings.groups = undefined;
      }
    }
    if (settings.globalTtsGeminiKeyId === undefined) {
      delete settings.globalTtsGeminiKeyId;
    }
    if (settings.deliveryOrigins?.length === 0) settings.deliveryOrigins = undefined;
    if (settings.assistantDeliveries?.length === 0) settings.assistantDeliveries = undefined;
    return;
  }

  if (scopeKey === GLOBAL_SCOPE_KEY) {
    if (isEmptyScopeState(settings.global)) {
      settings.global = undefined;
    }
    return;
  }

  const parsed = parseScopeKey(scopeKey);
  if (!parsed) {
    return;
  }

  if (parsed.context === SCOPE_CONTEXT.DM) {
    if (isEmptyScopeState(settings.dmScopes?.[String(parsed.chatId)])) {
      if (settings.dmScopes) {
        delete settings.dmScopes[String(parsed.chatId)];
        if (Object.keys(settings.dmScopes).length === 0) {
          settings.dmScopes = undefined;
        }
      }
    }
    return;
  }

  const chatIdKey = String(parsed.chatId);
  const group = settings.groups?.[chatIdKey];
  if (!group) {
    return;
  }

  if (parsed.context === SCOPE_CONTEXT.GROUP_GENERAL || parsed.threadId === undefined) {
    if (isEmptyScopeState(group.general)) {
      group.general = undefined;
    }
  } else if (group.topics) {
    const threadIdKey = String(parsed.threadId);
    if (isEmptyScopeState(group.topics[threadIdKey])) {
      delete group.topics[threadIdKey];
    }
    if (Object.keys(group.topics).length === 0) {
      group.topics = undefined;
    }
  }

  if (!group.general && !group.topics && !group.allowedUserIds) {
    delete settings.groups?.[chatIdKey];
    if (settings.groups && Object.keys(settings.groups).length === 0) {
      settings.groups = undefined;
    }
  }
}

function rebuildIndexes(settings: Settings): SettingsIndexes {
  const indexes = createEmptyIndexes();

  const addScopeState = (scopeKey: string, state: ScopeState | TopicScopeState | undefined) => {
    if (!state) {
      return;
    }

    if (state.project) {
      indexes.scopedProjects[scopeKey] = cloneProjectInfo(state.project);
    }

    if (state.session) {
      indexes.scopedSessions[scopeKey] = cloneSessionInfo(state.session);
    }

    if (state.agent) {
      indexes.scopedAgents[scopeKey] = state.agent;
    }

    if (state.model) {
      indexes.scopedModels[scopeKey] = cloneModelInfo(state.model);
    }

    if (state.pinnedMessageId !== undefined) {
      indexes.scopedPinnedMessageIds[scopeKey] = state.pinnedMessageId;
    }

    if (state.ttsEnabled !== undefined) {
      indexes.scopedTtsEnabled[scopeKey] = state.ttsEnabled;
    }

    if (state.ttsSelection) {
      indexes.scopedTtsSelection[scopeKey] = { ...state.ttsSelection };
    }

    if (state.toolOutputMode !== undefined) {
      indexes.scopedToolOutputMode[scopeKey] = state.toolOutputMode;
    }

    if (state.orchestration) {
      indexes.scopedOrchestration[scopeKey] = cloneOrchestrationSettings(state.orchestration);
    }

    if ("binding" in state && state.binding) {
      indexes.topicSessionBindings[`${state.binding.chatId}:${state.binding.threadId}`] =
        cloneTopicSessionBinding(state.binding);
    }
  };

  addScopeState(GLOBAL_SCOPE_KEY, settings.global);

  for (const [chatId, state] of Object.entries(settings.dmScopes ?? {})) {
    addScopeState(
      createScopeKeyFromParams({
        chatId: Number.parseInt(chatId, 10),
        context: SCOPE_CONTEXT.DM,
      }),
      state,
    );
  }

  for (const [chatId, group] of Object.entries(settings.groups ?? {})) {
    const numericChatId = Number.parseInt(chatId, 10);

    addScopeState(
      createScopeKeyFromParams({
        chatId: numericChatId,
        context: SCOPE_CONTEXT.GROUP_GENERAL,
      }),
      group.general,
    );

    for (const [threadId, topicState] of Object.entries(group.topics ?? {})) {
      addScopeState(
        createScopeKeyFromParams({
          chatId: numericChatId,
          threadId: Number.parseInt(threadId, 10),
          context: SCOPE_CONTEXT.GROUP_TOPIC,
        }),
        topicState,
      );
    }
  }

  return indexes;
}

function migrateLegacySettings(legacy: LegacySettings): Settings {
  const migrated = createEmptySettings();

  migrated.deliveryOrigins = sanitizeDeliveryOrigins(legacy.deliveryOrigins);
  migrated.assistantDeliveries = sanitizeAssistantDeliveries(legacy.assistantDeliveries);

  migrated.serverProcess = sanitizeServerProcessInfo(legacy.serverProcess);
  migrated.sessionDirectoryCache = sanitizeSessionDirectoryCacheInfo(legacy.sessionDirectoryCache);

  const setScopeValue = <K extends keyof ScopeState>(
    scopeKey: string,
    key: K,
    value: ScopeState[K] | undefined,
  ) => {
    if (value === undefined) {
      return;
    }

    const scopeState = getOrCreateScopeState(migrated, scopeKey);
    if (!scopeState) {
      return;
    }

    scopeState[key] = value;
  };

  const globalProject = sanitizeProjectInfo(legacy.currentProject);
  const globalSession = sanitizeSessionInfo(legacy.currentSession);
  const globalAgent = typeof legacy.currentAgent === "string" ? legacy.currentAgent : undefined;
  const globalModel = sanitizeModelInfo(legacy.currentModel);
  const globalPinned =
    typeof legacy.pinnedMessageId === "number" ? legacy.pinnedMessageId : undefined;

  setScopeValue(GLOBAL_SCOPE_KEY, "project", globalProject);
  setScopeValue(GLOBAL_SCOPE_KEY, "session", globalSession);
  setScopeValue(GLOBAL_SCOPE_KEY, "agent", globalAgent);
  setScopeValue(GLOBAL_SCOPE_KEY, "model", globalModel);
  setScopeValue(GLOBAL_SCOPE_KEY, "pinnedMessageId", globalPinned);

  for (const [scopeKey, project] of Object.entries(legacy.scopedProjects ?? {})) {
    setScopeValue(scopeKey, "project", sanitizeProjectInfo(project));
  }

  for (const [scopeKey, session] of Object.entries(legacy.scopedSessions ?? {})) {
    setScopeValue(scopeKey, "session", sanitizeSessionInfo(session));
  }

  for (const [scopeKey, agent] of Object.entries(legacy.scopedAgents ?? {})) {
    setScopeValue(scopeKey, "agent", typeof agent === "string" ? agent : undefined);
  }

  for (const [scopeKey, model] of Object.entries(legacy.scopedModels ?? {})) {
    setScopeValue(scopeKey, "model", sanitizeModelInfo(model));
  }

  for (const [scopeKey, pinnedMessageId] of Object.entries(legacy.scopedPinnedMessageIds ?? {})) {
    setScopeValue(
      scopeKey,
      "pinnedMessageId",
      typeof pinnedMessageId === "number" ? pinnedMessageId : undefined,
    );
  }

  const topicSessionBindings =
    sanitizeLegacyTopicSessionBindings(legacy.topicSessionBindings) ?? {};
  for (const binding of Object.values(topicSessionBindings)) {
    const scopeState = getOrCreateScopeState(migrated, binding.scopeKey) as TopicScopeState | null;
    if (!scopeState) {
      continue;
    }

    scopeState.binding = binding;
  }

  pruneEmptySettings(migrated);
  return migrated;
}

async function readSettingsFile(): Promise<unknown> {
  try {
    const fs = await import("fs/promises");
    const content = await fs.readFile(getSettingsFilePath(), "utf-8");
    return JSON.parse(content) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.error("[SettingsManager] Error reading settings file:", error);
    }
    return createEmptySettings();
  }
}

let settingsWriteQueue: Promise<void> = Promise.resolve();
let settingsWriteBlockedReason: string | null = null;
let quotaRoutingState: QuotaRoutingState = { configuredProfile: "balanced" };

type SettingsWriteFailureMode = "best_effort" | "delivery";

function writeSettingsFile(
  settings: Settings,
  failureMode: SettingsWriteFailureMode = "best_effort",
): Promise<void> {
  const write = settingsWriteQueue.catch((error: unknown) => {
    logger.error("[SettingsManager] Previous settings write failed", error);
  }).then(async () => {
    if (settingsWriteBlockedReason) {
      throw new Error(`Settings writes are blocked: ${settingsWriteBlockedReason}`);
    }

    const fs = await import("fs/promises");
    const settingsFilePath = getSettingsFilePath();
    await fs.mkdir(path.dirname(settingsFilePath), { recursive: true });
    await writeFileAtomically(settingsFilePath, JSON.stringify(settings, null, 2));
  });
  settingsWriteQueue = write.catch((error: unknown) => {
    logger.error("[SettingsManager] Error writing settings file:", error);
  });

  return failureMode === "delivery" ? write : settingsWriteQueue;
}

let settingsMutationQueue: Promise<void> = Promise.resolve();

function enqueueDeliveryMutation<T>(mutation: () => T, failureMode: SettingsWriteFailureMode | null): Promise<T> {
  const operation = settingsMutationQueue.then(async () => {
    const result = mutation();
    if (failureMode) await writeSettingsFile(structuredClone(currentSettings), failureMode);
    return result;
  });
  settingsMutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

function mutateAndPersistDelivery<T>(mutation: () => T): Promise<T> {
  return enqueueDeliveryMutation(mutation, "delivery");
}

let currentSettings: Settings = createEmptySettings();
let currentIndexes: SettingsIndexes = createEmptyIndexes();

function syncIndexes(): void {
  currentIndexes = rebuildIndexes(currentSettings);
}

function guardWritableSettings(operation: string): boolean {
  if (!settingsWriteBlockedReason) {
    return true;
  }

  logger.warn(`[SettingsManager] Skipping ${operation}: ${settingsWriteBlockedReason}`);
  return false;
}

function getScopedMap<T>(map: Record<string, T>, scopeKey: string): T | undefined {
  return map[scopeKey];
}

function updateScopeState<K extends keyof ScopeState>(
  scopeKey: string,
  key: K,
  value: ScopeState[K] | undefined,
): void {
  if (!guardWritableSettings(`scope update for ${normalizeScopeKey(scopeKey)}`)) {
    return;
  }

  const normalizedScopeKey = normalizeScopeKey(scopeKey);
  const scopeState = getOrCreateScopeState(currentSettings, normalizedScopeKey);
  if (!scopeState) {
    return;
  }

  if (value === undefined) {
    delete scopeState[key];
  } else {
    scopeState[key] = value;
  }

  pruneEmptySettings(currentSettings, normalizedScopeKey);
  syncIndexes();
  void writeSettingsFile(currentSettings);
}

function updateTopicBindingState(
  bindingKey: string,
  binding: TopicSessionBinding | undefined,
  reason?: string,
  ledgerEvent?: TopicLedgerEvent,
): void {
  if (!guardWritableSettings(`topic binding update for ${bindingKey}`)) {
    return;
  }

  const existingBinding = currentIndexes.topicSessionBindings[bindingKey];
  const targetScopeKey = normalizeScopeKey(binding?.scopeKey ?? existingBinding?.scopeKey ?? "");
  if (!targetScopeKey) {
    return;
  }

  const scopeState = getOrCreateScopeState(
    currentSettings,
    targetScopeKey,
  ) as TopicScopeState | null;
  if (!scopeState) {
    return;
  }

  if (binding === undefined) {
    delete scopeState.binding;
  } else {
    scopeState.binding = cloneTopicSessionBinding(binding);
  }

  pruneEmptySettings(currentSettings, targetScopeKey);
  syncIndexes();
  void writeSettingsFile(currentSettings);
  recordBindingLedgerEvent(existingBinding, binding, reason, ledgerEvent);
}

/** Derives the ledger event for a binding change and records it. Never throws. */
function recordBindingLedgerEvent(
  previous: TopicSessionBinding | undefined,
  next: TopicSessionBinding | undefined,
  reason: string | undefined,
  explicitEvent?: TopicLedgerEvent,
): void {
  // rebound_away is recorded by topic/manager with movedToChatId/movedToThreadId.
  // Writing it here too would make a later entry without the destination the last event.
  if (reason === "rebound_away") {
    return;
  }
  // rebound_away is recorded by topic/manager with movedToChatId/movedToThreadId.
  // Writing it here too would make a later entry without the destination the last event.
  try {
    if (next) {
      const event =
        explicitEvent ??
        (!previous
          ? TOPIC_LEDGER_EVENT.BOUND
          : previous.sessionId === next.sessionId
            ? null
            : TOPIC_LEDGER_EVENT.REBOUND);
      if (event === null) {
        return;
      }
      recordTopicLedgerEvent({
        event,
        chatId: next.chatId,
        threadId: next.threadId,
        serverId: next.serverId ?? "default",
        sessionId: next.sessionId,
        projectId: next.projectId,
        projectWorktree: next.projectWorktree,
        source: "runtime",
      });
      return;
    }
    if (previous) {
      recordTopicLedgerEvent({
        event: TOPIC_LEDGER_EVENT.UNBOUND,
        chatId: previous.chatId,
        threadId: previous.threadId,
        serverId: previous.serverId ?? "default",
        sessionId: previous.sessionId,
        projectId: previous.projectId,
        projectWorktree: previous.projectWorktree,
        source: "runtime",
        reason: reason ?? "unspecified",
      });
    }
  } catch (error) {
    logger.error("[SettingsManager] Failed to record topic ledger event", error);
  }
}

export function getCurrentProject(scopeKey: string = GLOBAL_SCOPE_KEY): ProjectInfo | undefined {
  const project = getScopedMap(currentIndexes.scopedProjects, normalizeScopeKey(scopeKey));
  return project ? cloneProjectInfo(project) : undefined;
}

function currentSettingsForScope(scopeKey: string): ScopeState | undefined {
  const normalizedScopeKey = normalizeScopeKey(scopeKey);
  if (normalizedScopeKey === GLOBAL_SCOPE_KEY) {
    return currentSettings.global;
  }
  const parsed = parseScopeKey(normalizedScopeKey);
  if (!parsed) {
    return undefined;
  }
  if (parsed.context === SCOPE_CONTEXT.DM) {
    return currentSettings.dmScopes?.[String(parsed.chatId)];
  }
  const group = currentSettings.groups?.[String(parsed.chatId)];
  return parsed.threadId === undefined
    ? group?.general
    : group?.topics?.[String(parsed.threadId)];
}

export function setCurrentProject(
  projectInfo: ProjectInfo,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  const normalizedScopeKey = normalizeScopeKey(scopeKey);
  const selectedServerId = getSelectedServerId(normalizedScopeKey);
  updateScopeState(
    normalizedScopeKey,
    "project",
    cloneProjectInfo({
      ...projectInfo,
      serverId: selectedServerId ?? projectInfo.serverId,
    }),
  );
}

export function clearProject(scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "project", undefined);
}

export function getSelectedServerId(scopeKey: string = GLOBAL_SCOPE_KEY): string | undefined {
  const normalizedScopeKey = normalizeScopeKey(scopeKey);
  const parsed = parseScopeKey(normalizedScopeKey);

  if (normalizedScopeKey === GLOBAL_SCOPE_KEY) {
    return currentSettings.global?.selectedServerId;
  }

  if (!parsed) {
    return undefined;
  }

  if (parsed.context === SCOPE_CONTEXT.DM) {
    return currentSettings.dmScopes?.[String(parsed.chatId)]?.selectedServerId;
  }

  const group = currentSettings.groups?.[String(parsed.chatId)];
  if (parsed.context === SCOPE_CONTEXT.GROUP_GENERAL || parsed.threadId === undefined) {
    return group?.general?.selectedServerId;
  }

  return group?.topics?.[String(parsed.threadId)]?.selectedServerId;
}

export function setSelectedServerId(serverId: string, scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "selectedServerId", serverId);
}

export function getCurrentSession(scopeKey: string = GLOBAL_SCOPE_KEY): SessionInfo | undefined {
  const session = getScopedMap(currentIndexes.scopedSessions, normalizeScopeKey(scopeKey));
  return session ? cloneSessionInfo(session) : undefined;
}

export function setCurrentSession(
  sessionInfo: SessionInfo,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  if (getCurrentSession(scopeKey)?.id !== sessionInfo.id) {
    updateScopeState(scopeKey, "pendingSessionSelection", undefined);
  }
  updateScopeState(scopeKey, "session", cloneSessionInfo(sessionInfo));
}

export function clearSession(scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "pendingSessionSelection", undefined);
  updateScopeState(scopeKey, "session", undefined);
}

export function getScopedSessions(): Record<string, SessionInfo> {
  return Object.fromEntries(
    Object.entries(currentIndexes.scopedSessions).map(([scopeKey, session]) => [
      scopeKey,
      cloneSessionInfo(session),
    ]),
  );
}

export function setScopedSession(scopeKey: string, sessionInfo: SessionInfo): void {
  setCurrentSession(sessionInfo, scopeKey);
}

export function clearScopedSession(scopeKey: string): void {
  clearSession(scopeKey);
}

export function getCurrentAgent(scopeKey: string = GLOBAL_SCOPE_KEY): string | undefined {
  return getScopedMap(currentIndexes.scopedAgents, normalizeScopeKey(scopeKey));
}

export function setCurrentAgent(agentName: string, scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "agent", agentName);
}

export function clearCurrentAgent(scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "agent", undefined);
}

export function getCurrentModel(scopeKey: string = GLOBAL_SCOPE_KEY): ModelInfo | undefined {
  const model = getScopedMap(currentIndexes.scopedModels, normalizeScopeKey(scopeKey));
  return model ? cloneModelInfo(model) : undefined;
}

export function getScopedModels(): Record<string, ModelInfo> {
  return Object.fromEntries(
    Object.entries(currentIndexes.scopedModels).map(([scopeKey, model]) => [
      scopeKey,
      cloneModelInfo(model),
    ]),
  );
}

export function setCurrentModel(modelInfo: ModelInfo, scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "model", cloneModelInfo(modelInfo));
}

export function clearCurrentModel(scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "model", undefined);
}

export function getPendingSessionSelection(
  scopeKey: string,
): ScopeState["pendingSessionSelection"] | undefined {
  return currentSettingsForScope(scopeKey)?.pendingSessionSelection;
}

export function markPendingSessionSelection(
  scopeKey: string,
  sessionId: string,
  field: "model" | "agent",
): void {
  const pending = getPendingSessionSelection(scopeKey);
  const session = getCurrentSession(scopeKey);
  if (session && session.id !== sessionId) {
    return;
  }
  updateScopeState(scopeKey, "pendingSessionSelection", {
    sessionId,
    ...(pending?.sessionId === sessionId ? pending : {}),
    [field]: true,
  });
}

export function clearPendingSessionSelection(
  scopeKey: string,
  sessionId: string,
  field?: "model" | "agent",
): void {
  const pending = getPendingSessionSelection(scopeKey);
  if (pending?.sessionId !== sessionId) {
    return;
  }
  if (!field) {
    updateScopeState(scopeKey, "pendingSessionSelection", undefined);
    return;
  }
  const remaining = { ...pending, [field]: undefined };
  if (!remaining.model && !remaining.agent) {
    updateScopeState(scopeKey, "pendingSessionSelection", undefined);
  } else {
    updateScopeState(scopeKey, "pendingSessionSelection", remaining);
  }
}

export function getScopedPinnedMessageId(scopeKey: string): number | undefined {
  return getScopedMap(currentIndexes.scopedPinnedMessageIds, normalizeScopeKey(scopeKey));
}

export function setScopedPinnedMessageId(scopeKey: string, messageId: number): void {
  updateScopeState(scopeKey, "pinnedMessageId", messageId);
}

export function clearScopedPinnedMessageId(scopeKey: string): void {
  updateScopeState(scopeKey, "pinnedMessageId", undefined);
}

export function isTtsEnabled(scopeKey: string = GLOBAL_SCOPE_KEY): boolean {
  return getScopedMap(currentIndexes.scopedTtsEnabled, normalizeScopeKey(scopeKey)) === true;
}

export function setTtsEnabled(enabled: boolean, scopeKey: string = GLOBAL_SCOPE_KEY): void {
  updateScopeState(scopeKey, "ttsEnabled", enabled);
}

export function getTtsSelection(scopeKey: string = GLOBAL_SCOPE_KEY): TtsSelection {
  return { ...getScopedMap(currentIndexes.scopedTtsSelection, normalizeScopeKey(scopeKey)) };
}

/** Merges the given fields into the stored selection; an explicit `undefined` clears a field. */
export function updateTtsSelection(
  patch: Partial<TtsSelection>,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  const next: TtsSelection = { ...getTtsSelection(scopeKey), ...patch };
  updateScopeState(scopeKey, "ttsSelection", sanitizeTtsSelection(next));
}

export function getGlobalTtsGeminiKeyId(): string | undefined {
  return currentSettings.globalTtsGeminiKeyId;
}

export function setGlobalTtsGeminiKeyId(id: string | undefined): Promise<void> {
  if (!guardWritableSettings("global TTS Gemini key update")) {
    return Promise.resolve();
  }
  const sanitized = sanitizeTtsGeminiKeyId(id);
  if (sanitized === undefined) {
    delete currentSettings.globalTtsGeminiKeyId;
  } else {
    currentSettings.globalTtsGeminiKeyId = sanitized;
  }
  return writeSettingsFile(currentSettings);
}

/** Mode explicitly chosen for this scope (topic/DM/General); undefined means "inherit". */
export function getScopeToolOutputMode(
  scopeKey: string = GLOBAL_SCOPE_KEY,
): ToolOutputMode | undefined {
  return getScopedMap(currentIndexes.scopedToolOutputMode, normalizeScopeKey(scopeKey));
}

export function getToolOutputMode(scopeKey: string = GLOBAL_SCOPE_KEY): ToolOutputMode {
  return getScopeToolOutputMode(scopeKey) ?? DEFAULT_TOOL_OUTPUT_MODE;
}

/** Passing undefined clears the explicit scope mode so the scope inherits again. */
export function setToolOutputMode(
  mode: ToolOutputMode | undefined,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  updateScopeState(scopeKey, "toolOutputMode", mode);
}

function createProjectKey(serverId: string | undefined, worktree: string): string {
  return `${normalizeServerId(serverId)}:${worktree}`;
}

export function getProjectToolOutputMode(
  serverId: string | undefined,
  worktree: string,
): ToolOutputMode | undefined {
  return currentSettings.projectToolOutputModes?.[createProjectKey(serverId, worktree)];
}

export function setProjectToolOutputMode(
  serverId: string | undefined,
  worktree: string,
  mode: ToolOutputMode | undefined,
): Promise<void> {
  if (!guardWritableSettings("project tool output mode update")) {
    return Promise.resolve();
  }

  const key = createProjectKey(serverId, worktree);
  const next = { ...currentSettings.projectToolOutputModes };
  if (mode) {
    next[key] = mode;
  } else {
    delete next[key];
  }

  currentSettings.projectToolOutputModes = Object.keys(next).length > 0 ? next : undefined;
  return writeSettingsFile(currentSettings);
}

/** Topic mode wins over the project mode set from General; undefined falls back to env defaults. */
export function resolveToolOutputMode(scopeKey: string): ToolOutputMode | undefined {
  const scopeMode = getScopeToolOutputMode(scopeKey);
  if (scopeMode) {
    return scopeMode;
  }

  const project = getCurrentProject(scopeKey);
  return project ? getProjectToolOutputMode(project.serverId, project.worktree) : undefined;
}

export function getOrchestrationSettings(
  scopeKey: string = GLOBAL_SCOPE_KEY,
): OrchestrationSettings | undefined {
  const settings = getScopedMap(currentIndexes.scopedOrchestration, normalizeScopeKey(scopeKey));
  return settings ? cloneOrchestrationSettings(settings) : undefined;
}

export function setOrchestrationSettings(
  settings: OrchestrationSettings | undefined,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  updateScopeState(
    scopeKey,
    "orchestration",
    settings ? cloneOrchestrationSettings(settings) : undefined,
  );
}

export function getTopicSessionBindings(): Record<string, TopicSessionBinding> {
  return Object.fromEntries(
    Object.entries(currentIndexes.topicSessionBindings).map(([bindingKey, binding]) => [
      bindingKey,
      cloneTopicSessionBinding(binding),
    ]),
  );
}

export function getTopicSessionBinding(bindingKey: string): TopicSessionBinding | undefined {
  const binding = getScopedMap(currentIndexes.topicSessionBindings, bindingKey);
  return binding ? cloneTopicSessionBinding(binding) : undefined;
}

export function setTopicSessionBinding(
  bindingKey: string,
  binding: TopicSessionBinding,
  ledgerEvent?: TopicLedgerEvent,
): void {
  assertTopicBindingKeyMatchesBinding(bindingKey, binding);
  updateTopicBindingState(bindingKey, binding, undefined, ledgerEvent);
}

export function clearTopicSessionBinding(bindingKey: string, reason: string = "unspecified"): void {
  updateTopicBindingState(bindingKey, undefined, reason);
}

export function findTopicSessionBindingBySessionId(
  sessionId: string,
): TopicSessionBinding | undefined {
  const bindings = Object.values(currentIndexes.topicSessionBindings).filter(
    (candidate) => candidate.sessionId === sessionId,
  );
  return bindings.length === 1 ? cloneTopicSessionBinding(bindings[0]) : undefined;
}

export function findTopicSessionBindingByServerAndSessionId(
  serverId: string,
  sessionId: string,
): TopicSessionBinding | undefined {
  const binding = Object.values(currentIndexes.topicSessionBindings).find(
    (candidate) =>
      normalizeServerId(candidate.serverId) === normalizeServerId(serverId) &&
      candidate.sessionId === sessionId,
  );
  return binding ? cloneTopicSessionBinding(binding) : undefined;
}

export function findTopicSessionBindingByScopeKey(
  scopeKey: string,
): TopicSessionBinding | undefined {
  const normalizedScopeKey = normalizeScopeKey(scopeKey);
  const binding = Object.values(currentIndexes.topicSessionBindings).find(
    (candidate) => candidate.scopeKey === normalizedScopeKey,
  );
  return binding ? cloneTopicSessionBinding(binding) : undefined;
}

export function getTopicSessionBindingsByChat(chatId: number): TopicSessionBinding[] {
  return Object.values(currentIndexes.topicSessionBindings)
    .filter((binding) => binding.chatId === chatId)
    .map((binding) => cloneTopicSessionBinding(binding));
}

export function updateTopicSessionBindingStatus(
  bindingKey: string,
  status: TopicSessionStatus,
): void {
  const binding = currentIndexes.topicSessionBindings[bindingKey];
  if (!binding) {
    return;
  }

  const now = Date.now();
  updateTopicBindingState(bindingKey, {
    ...binding,
    status,
    updatedAt: now,
    closedAt:
      status === TOPIC_SESSION_STATUS.CLOSED || status === TOPIC_SESSION_STATUS.STALE
        ? now
        : binding.closedAt,
  });
}

export function hasScopeSettings(scopeKey: string): boolean {
  const normalized = normalizeScopeKey(scopeKey);
  if (normalized === GLOBAL_SCOPE_KEY) {
    return Boolean(currentSettings.global && !isEmptyScopeState(currentSettings.global));
  }

  const parsed = parseScopeKey(normalized);
  if (!parsed) {
    return false;
  }

  if (findTopicSessionBindingByScopeKey(normalized)) {
    return true;
  }

  const orch = getOrchestratorSettings();
  if (orch.chatId === parsed.chatId && orch.threadId === parsed.threadId) {
    return true;
  }

  if (
    currentIndexes.scopedSessions[normalized] ||
    currentIndexes.scopedProjects[normalized] ||
    currentIndexes.scopedModels[normalized] ||
    currentIndexes.scopedAgents[normalized] ||
    currentIndexes.scopedPinnedMessageIds[normalized]
  ) {
    return true;
  }

  if (parsed.context === SCOPE_CONTEXT.GROUP_GENERAL) {
    const group = currentSettings.groups?.[String(parsed.chatId)];
    return Boolean(group?.general && !isEmptyScopeState(group.general));
  }

  return false;
}

export function getServerProcess(): ServerProcessInfo | undefined {
  return currentSettings.serverProcess ? { ...currentSettings.serverProcess } : undefined;
}

export function getServerAvailability(serverId: string): ServerAvailabilityRecord | undefined {
  const record = currentSettings.unavailableServers?.[serverId];
  return record ? cloneServerAvailabilityRecord(record) : undefined;
}

export function getUnavailableServerIds(): readonly string[] {
  return Object.keys(currentSettings.unavailableServers ?? {});
}

export function setServerUnavailable(record: ServerAvailabilityRecord): void {
  currentSettings.unavailableServers ??= {};
  currentSettings.unavailableServers[record.serverId] = cloneServerAvailabilityRecord(record);
  void writeSettingsFile(currentSettings);
}

export function getPendingRestartNotice(): PendingRestartNotice | undefined {
  return currentSettings.pendingRestartNotice
    ? { ...currentSettings.pendingRestartNotice }
    : undefined;
}

export async function setPendingRestartNotice(notice: PendingRestartNotice): Promise<void> {
  currentSettings.pendingRestartNotice = { ...notice };
  await writeSettingsFile(currentSettings, "delivery");
}

export async function clearPendingRestartNotice(): Promise<void> {
  if (!currentSettings.pendingRestartNotice) {
    return;
  }

  currentSettings.pendingRestartNotice = undefined;
  await writeSettingsFile(currentSettings, "delivery");
}

function identity(serverId: string, sessionId: string, messageId: string): string {
  return JSON.stringify([serverId, sessionId, messageId]);
}

export function getDeliveryOrigin(serverId: string, sessionId: string): DeliveryOrigin | undefined {
  const origin = currentSettings.deliveryOrigins?.find((item) => item.serverId === serverId && item.sessionId === sessionId);
  return origin ? { ...origin } : undefined;
}

export async function persistDeliveryOrigin(origin: DeliveryOrigin): Promise<void> {
  if (!guardWritableSettings("delivery origin update")) {
    throw new Error("Delivery origin settings are not writable");
  }
  if (!isValidTelegramChatId(origin.chatId) || (origin.threadId !== null && !isValidTelegramMessageId(origin.threadId)) ||
      (origin.updateId !== undefined && !isValidTelegramUpdateId(origin.updateId)) ||
      (origin.messageId !== undefined && !isValidTelegramMessageId(origin.messageId)) ||
      (origin.scopeKey !== undefined && !parseScopeKey(origin.scopeKey))) {
    throw new Error("Invalid Telegram delivery origin");
  }
  await enqueueDeliveryMutation(() => {
    const origins = currentSettings.deliveryOrigins ?? [];
    const existing = origins.some((item) => item.serverId === origin.serverId && item.sessionId === origin.sessionId);
    if (!existing && origins.length >= MAX_DELIVERY_ORIGINS) throw new Error("Delivery origin capacity reached; existing routes were preserved");
    currentSettings.deliveryOrigins = [
      ...origins.filter((item) => item.serverId !== origin.serverId || item.sessionId !== origin.sessionId),
      { ...origin },
    ];
  }, "delivery");
}

export async function claimAssistantDelivery(
  serverId: string,
  sessionId: string,
  messageId: string,
): Promise<"claimed" | "already_claimed" | "delivered" | "exhausted"> {
  if (!messageId.trim() || !guardWritableSettings("assistant delivery claim")) return "already_claimed";
  return mutateAndPersistDelivery(() => {
    currentSettings.assistantDeliveries ??= [];
    const deliveries = currentSettings.assistantDeliveries;
    const record = deliveries.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (record?.status === "delivered") return "delivered";
    if (record?.status === "exhausted") return "exhausted";
    if (record?.status === "unresolved" || record?.status === "claimed") return "already_claimed";
    if (!record && deliveries.length >= MAX_ASSISTANT_DELIVERIES && !deliveries.some((item) => item.status === "delivered")) {
      throw new Error("Assistant delivery capacity reached; retryable records were preserved");
    }
    const origin = getDeliveryOrigin(serverId, sessionId);
    const createdRecord: AssistantDelivery = {
      serverId,
      sessionId,
      openCodeMessageId: messageId,
      status: "claimed",
      attempts: record?.attempts ?? 0,
      telegramMessageIds: record ? [...record.telegramMessageIds] : [],
      ...(record?.attemptsByChunk ? { attemptsByChunk: { ...record.attemptsByChunk } } : {}),
      ...(record?.telegramTtsMessageId ? { telegramTtsMessageId: record.telegramTtsMessageId } : {}),
      ...(origin ? { route: { chatId: origin.chatId, threadId: origin.threadId } } : {}),
    };
    if (record) Object.assign(record, createdRecord);
    else deliveries.push(createdRecord);
    if (deliveries.length > MAX_ASSISTANT_DELIVERIES) {
      const removableIndex = deliveries.findIndex((item) => item.status === "delivered");
      if (removableIndex >= 0) deliveries.splice(removableIndex, 1);
    }
    return "claimed";
  });
}

export function getAssistantDeliveries(): AssistantDelivery[] {
  return (currentSettings.assistantDeliveries ?? []).map((record) => ({
    ...record,
    telegramMessageIds: [...record.telegramMessageIds],
    attemptsByChunk: record.attemptsByChunk ? { ...record.attemptsByChunk } : undefined,
  }));
}

export async function markAssistantDeliveryUnresolved(serverId: string, sessionId: string, messageId: string): Promise<void> {
  await mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery record not found");
    (record as MutableAssistantDelivery).status = "unresolved";
  });
}

export async function markAssistantDeliveryRetryable(serverId: string, sessionId: string, messageId: string): Promise<void> {
  await mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery record not found");
    (record as MutableAssistantDelivery).status = "retryable";
  });
}

export async function markAssistantDeliveryExhausted(serverId: string, sessionId: string, messageId: string): Promise<boolean> {
  return mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery record not found");
    if (record.status === "exhausted") return false;
    (record as MutableAssistantDelivery).status = "exhausted";
    return true;
  });
}

export async function persistAssistantTtsMessage(serverId: string, sessionId: string, messageId: string, telegramMessageId: number): Promise<void> {
  if (!isValidTelegramMessageId(telegramMessageId)) throw new Error("Invalid Telegram TTS message ID");
  await mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery record not found");
    (record as MutableAssistantDelivery).telegramTtsMessageId = telegramMessageId;
  });
}

export async function persistAssistantChunkRetry(
  serverId: string,
  sessionId: string,
  messageId: string,
  attempts: number,
): Promise<void> {
  if (!guardWritableSettings("assistant chunk retry state")) {
    throw new Error("Assistant delivery settings are not writable");
  }
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error("Invalid assistant delivery retry count");
  await mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery claim disappeared before retry persistence");
    const mutableRecord = record as MutableAssistantDelivery;
    mutableRecord.status = "retryable";
    mutableRecord.attempts = attempts;
  });
}

export async function persistAssistantChunkAttempt(
  serverId: string,
  sessionId: string,
  messageId: string,
  chunk: number,
  attempts: number,
): Promise<void> {
  if (!guardWritableSettings("assistant chunk attempt")) throw new Error("Assistant delivery settings are not writable");
  if (!Number.isSafeInteger(chunk) || chunk < 0 || !Number.isSafeInteger(attempts) || attempts < 1) throw new Error("Invalid assistant delivery attempt");
  await mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery claim disappeared before attempt persistence");
    (record as MutableAssistantDelivery).attemptsByChunk = { ...(record.attemptsByChunk ?? {}), [String(chunk)]: attempts };
  });
}

export async function persistAssistantChunkMessage(
  serverId: string,
  sessionId: string,
  messageId: string,
  chunk: number,
  telegramMessageId: number,
): Promise<void> {
  if (!guardWritableSettings("assistant chunk delivery")) {
    throw new Error("Assistant delivery settings are not writable");
  }
  if (!Number.isSafeInteger(chunk) || chunk < 0 || !isValidTelegramMessageId(telegramMessageId)) throw new Error("Invalid Telegram chunk checkpoint");
  await mutateAndPersistDelivery(() => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!record) throw new Error("Assistant delivery claim disappeared before chunk persistence");
    const mutableRecord = record as MutableAssistantDelivery;
    const messageIds = [...record.telegramMessageIds];
    while (messageIds.length <= chunk) messageIds.push(0);
    messageIds[chunk] = telegramMessageId;
    mutableRecord.telegramMessageIds = messageIds;
    if (mutableRecord.status === "claimed") mutableRecord.status = "retryable";
  }).catch((error: unknown) => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (record?.status === "claimed") (record as MutableAssistantDelivery).status = "retryable";
    throw error;
  });
}

export async function persistAssistantDeliveryCompletion(
  serverId: string,
  sessionId: string,
  messageId: string,
  telegramMessageIds: readonly number[],
): Promise<void> {
  if (!guardWritableSettings("assistant delivery completion")) {
    throw new Error("Assistant delivery settings are not writable");
  }
  if (telegramMessageIds.some((id) => !isValidTelegramMessageId(id))) throw new Error("Invalid Telegram completion checkpoint");
  await mutateAndPersistDelivery(() => {
    const currentRecord = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (!currentRecord) throw new Error("Assistant delivery claim disappeared before completion persistence");
    if (currentRecord.status === "delivered") return;
    const mutableRecord = currentRecord as MutableAssistantDelivery;
    const origin = getDeliveryOrigin(serverId, sessionId);
    if (telegramMessageIds.length > 0 && origin && !currentRecord.route) mutableRecord.route = { chatId: origin.chatId, threadId: origin.threadId };
    mutableRecord.status = "delivered";
    mutableRecord.telegramMessageIds = mergeTelegramMessageIds(currentRecord.telegramMessageIds, telegramMessageIds);
  }).catch((error: unknown) => {
    const record = currentSettings.assistantDeliveries?.find((item) => identity(item.serverId, item.sessionId, item.openCodeMessageId) === identity(serverId, sessionId, messageId));
    if (record?.status === "delivered") (record as MutableAssistantDelivery).status = "retryable";
    throw error;
  });
}

export function muteServerAvailabilityNotifications(serverId: string): boolean {
  const unavailableServers = currentSettings.unavailableServers;
  const record = unavailableServers?.[serverId];
  if (!unavailableServers || !record) {
    return false;
  }

  unavailableServers[serverId] = {
    ...record,
    notificationsMuted: true,
  };
  void writeSettingsFile(currentSettings);
  return true;
}

export function clearServerUnavailable(serverId: string): void {
  if (!currentSettings.unavailableServers?.[serverId]) {
    return;
  }

  delete currentSettings.unavailableServers[serverId];
  if (Object.keys(currentSettings.unavailableServers).length === 0) {
    currentSettings.unavailableServers = undefined;
  }
  void writeSettingsFile(currentSettings);
}

export function getScheduledTasks(): ScheduledTask[] {
  return (currentSettings.scheduledTasks ?? []).map((task) => cloneScheduledTask(task));
}

export function getScheduledTaskTopics(): ScheduledTaskTopicBinding[] {
  return (currentSettings.scheduledTaskTopics ?? []).map((binding) =>
    cloneScheduledTaskTopicBinding(binding),
  );
}

export function setScheduledTasks(tasks: ScheduledTask[]): Promise<void> {
  if (!guardWritableSettings("scheduled tasks update")) {
    return Promise.resolve();
  }

  currentSettings.scheduledTasks =
    tasks.length > 0 ? tasks.map((task) => cloneScheduledTask(task)) : undefined;
  return writeSettingsFile(currentSettings);
}

export function setScheduledTaskTopics(topics: ScheduledTaskTopicBinding[]): Promise<void> {
  if (!guardWritableSettings("scheduled task topics update")) {
    return Promise.resolve();
  }

  currentSettings.scheduledTaskTopics =
    topics.length > 0
      ? topics.map((binding) => cloneScheduledTaskTopicBinding(binding))
      : undefined;
  return writeSettingsFile(currentSettings);
}

export function getScheduledTaskSessionIgnores(): ScheduledTaskSessionIgnoreInfo[] {
  return cloneScheduledTaskSessionIgnores(currentSettings.scheduledTaskSessionIgnores) ?? [];
}

export function setScheduledTaskSessionIgnores(
  ignores: ScheduledTaskSessionIgnoreInfo[],
): Promise<void> {
  currentSettings.scheduledTaskSessionIgnores = cloneScheduledTaskSessionIgnores(ignores);
  return writeSettingsFile(currentSettings);
}

export function setServerProcess(processInfo: ServerProcessInfo): void {
  if (!guardWritableSettings("server process update")) {
    return;
  }

  currentSettings.serverProcess = { ...processInfo };
  void writeSettingsFile(currentSettings);
}

export function clearServerProcess(): void {
  if (!guardWritableSettings("server process clear")) {
    return;
  }

  currentSettings.serverProcess = undefined;
  void writeSettingsFile(currentSettings);
}

export function getSessionDirectoryCache(): SessionDirectoryCacheInfo | undefined {
  return currentSettings.sessionDirectoryCache
    ? {
        version: currentSettings.sessionDirectoryCache.version,
        lastSyncedUpdatedAt: currentSettings.sessionDirectoryCache.lastSyncedUpdatedAt,
        directories: currentSettings.sessionDirectoryCache.directories.map((entry) => ({
          ...entry,
        })),
      }
    : undefined;
}

export function setSessionDirectoryCache(cache: SessionDirectoryCacheInfo): Promise<void> {
  if (!guardWritableSettings("session directory cache update")) {
    return Promise.resolve();
  }

  currentSettings.sessionDirectoryCache = {
    version: cache.version,
    lastSyncedUpdatedAt: cache.lastSyncedUpdatedAt,
    directories: cache.directories.map((entry) => ({ ...entry })),
  };
  return writeSettingsFile(currentSettings);
}

export function clearSessionDirectoryCache(): void {
  if (!guardWritableSettings("session directory cache clear")) {
    return;
  }

  currentSettings.sessionDirectoryCache = undefined;
  void writeSettingsFile(currentSettings);
}

function createProjectTagKey(serverId: string | undefined, worktree: string): string {
  return `${normalizeServerId(serverId)}:${worktree}`;
}

export function getProjectTag(serverId: string | undefined, worktree: string): string | undefined {
  return currentSettings.projectTags?.[createProjectTagKey(serverId, worktree)];
}

export function setProjectTag(
  serverId: string | undefined,
  worktree: string,
  tag: string | undefined,
): Promise<void> {
  if (!guardWritableSettings("project tag update")) {
    return Promise.resolve();
  }

  const key = createProjectTagKey(serverId, worktree);
  const normalizedTag = tag?.trim();
  const nextTags = { ...currentSettings.projectTags };
  if (normalizedTag) {
    nextTags[key] = normalizedTag;
  } else {
    delete nextTags[key];
  }

  currentSettings.projectTags = Object.keys(nextTags).length > 0 ? nextTags : undefined;
  return writeSettingsFile(currentSettings);
}

export function getGroupAllowedUserIds(chatId: number): number[] {
  return [...(currentSettings.groups?.[String(chatId)]?.allowedUserIds ?? [])];
}

export function setGroupAllowedUserIds(chatId: number, userIds: readonly number[]): void {
  if (!guardWritableSettings(`group allowed users update for ${chatId}`)) {
    return;
  }
  const group = getOrCreateGroup(currentSettings, chatId);
  group.allowedUserIds = sanitizeUserIds(userIds);
  pruneEmptySettings(currentSettings);
  void writeSettingsFile(currentSettings);
}

export function getKnownGroupChatIds(): number[] {
  if (!currentSettings.groups) {
    return [];
  }

  return Object.keys(currentSettings.groups)
    .map((key) => Number.parseInt(key, 10))
    .filter((id) => Number.isInteger(id));
}

export function __resetSettingsForTests(): void {
  currentSettings = createEmptySettings();
  currentIndexes = createEmptyIndexes();
  settingsWriteQueue = Promise.resolve();
  settingsMutationQueue = Promise.resolve();
  quotaRoutingMutationQueue = Promise.resolve();
  sessionProfileMutationQueue = Promise.resolve();
  dialogAutoTierMutationQueue = Promise.resolve();
  sessionModelProfileOverrides = {};
  dialogAutoTiers = {};
  dialogModelSources = {};
  settingsWriteBlockedReason = null;
  quotaRoutingState = { configuredProfile: "balanced" };
}

const QUOTA_ROUTING_FILE_NAME = "quota-routing.json";

function getQuotaRoutingFilePath(): string {
  return path.join(path.dirname(getSettingsFilePath()), QUOTA_ROUTING_FILE_NAME);
}

async function readQuotaRoutingState(): Promise<QuotaRoutingState> {
  try {
    const fs = await import("fs/promises");
    const value: unknown = JSON.parse(await fs.readFile(getQuotaRoutingFilePath(), "utf8"));
    if (!isObject(value) || value.schemaVersion !== 1) return { configuredProfile: "balanced" };
    return sanitizeQuotaRoutingState(value.state);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.error("[SettingsManager] Error reading quota routing state:", error);
    }
    return { configuredProfile: "balanced" };
  }
}

export function getQuotaRoutingState(): QuotaRoutingState {
  return structuredClone(quotaRoutingState);
}

let quotaRoutingMutationQueue: Promise<void> = Promise.resolve();

function enqueueQuotaRoutingMutation<T>(mutation: () => T | Promise<T>): Promise<T> {
  const operation = quotaRoutingMutationQueue.then(mutation);
  quotaRoutingMutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

async function persistQuotaRoutingState(state: QuotaRoutingState): Promise<void> {
  if (!guardWritableSettings("quota routing update")) return;
  if (!isQuotaProfileName(state.configuredProfile)) throw new Error("Invalid quota profile");
  const parsedState = sanitizeQuotaRoutingState(state);
  const fs = await import("fs/promises");
  const filePath = getQuotaRoutingFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await writeFileAtomically(filePath, JSON.stringify({ schemaVersion: 1, state: parsedState }, null, 2));
  quotaRoutingState = structuredClone(parsedState);
}

export async function setQuotaRoutingState(state: QuotaRoutingState): Promise<void> {
  return enqueueQuotaRoutingMutation(() => persistQuotaRoutingState(state));
}

export function getEffectiveQuotaRoutingStatus(): EffectiveQuotaRoutingStatus {
  const state = quotaRoutingState;
  const effectiveProfile = resolveEffectiveQuotaProfile(state);
  const protection = state.protection?.active === true;
  const protectedProfile = state.protection?.latestOperatorProfile ?? state.configuredProfile;
  const profile = getQuotaProfile(protection ? protectedProfile : effectiveProfile);
  const modelByTier = Object.fromEntries((Object.keys(profile.tiers) as Array<"S" | "M" | "L">).map((tier) => [
    tier,
    resolveQuotaProfileModel(protection ? protectedProfile : effectiveProfile, tier, protection),
  ])) as Record<"S" | "M" | "L", { readonly providerID: string; readonly modelID: string }>;
  return {
    configuredProfile: state.configuredProfile,
    effectiveProfile,
    protectedProfile: protection ? protectedProfile : effectiveProfile,
    protected: protection,
    resetAt: protection ? state.protection?.resetAt ?? {} : {},
    transitionId: state.transitionId ?? "initial",
    modelByTier,
  };
}

export async function applyClaudeQuotaEvidence(evidence: ClaudeQuotaEvidence, now: number): Promise<void> {
  return enqueueQuotaRoutingMutation(async () => {
    const state = quotaRoutingState;
    const previouslyProtected = state.protection?.active === true;
    const wasUnknownProtection = state.protection?.reason === "unknown";
    let active = previouslyProtected;
    let reason = state.protection?.reason;
    let resetAt = state.protection?.resetAt ?? {};
    if (evidence.kind === "unknown") {
      active = true;
      reason = "unknown";
      // M1: a transient unknown read keeps the recorded reset so the recovery timer stays armed.
    } else if (evidence.fetchedAt <= now && Number.isFinite(evidence.remainingPercent) && evidence.remainingPercent >= 0 && evidence.remainingPercent <= 100) {
      resetAt = evidence.resetAt;
      if (evidence.remainingPercent <= 30 || wasUnknownProtection) {
        active = true;
        reason = evidence.remainingPercent <= 30 ? "threshold" : "unknown";
      }
    } else {
      active = true;
      reason = "unknown";
    }
    if (active === previouslyProtected) {
      if (state.protection && active && (reason !== state.protection.reason || JSON.stringify(resetAt) !== JSON.stringify(state.protection.resetAt))) {
        const transitionId = reason === "unknown" && state.protection.reason !== "unknown"
          ? `${now}:protected:unknown`
          : state.transitionId;
        await persistQuotaRoutingState({
          ...state,
          protection: { ...state.protection, reason, resetAt, transitionAt: now },
          ...(transitionId ? { transitionId } : {}),
        });
      }
      return;
    }
    const transitionId = `${now}:${active ? "protected" : "recovered"}`;
    const protection = active ? { active: true, resetAt, latestOperatorProfile: state.configuredProfile, transitionAt: now, ...(reason ? { reason } : {}) } : undefined;
    const percent = evidence.kind === "known" ? evidence.remainingPercent : undefined;
    const earliestReset = Object.values(resetAt);
    await persistQuotaRoutingState({
      ...state,
      ...(protection ? { protection } : { protection: undefined }),
      transitionId,
      pendingProtectionNotice: {
        id: transitionId,
        kind: active ? "protection-started" : "protection-restored",
        from: state.configuredProfile,
        to: state.configuredProfile,
        ...(percent !== undefined ? { percent } : {}),
        ...(earliestReset.length > 0 ? { resetAt: Math.min(...earliestReset) } : {}),
        ...(reason ? { reason } : {}),
      },
    });
  });
}

export async function reconcileClaudeQuotaProtection(
  fetchFresh: () => Promise<ClaudeQuotaEvidence>,
  now: number = Date.now(),
): Promise<void> {
  const protection = quotaRoutingState.protection;
  if (!protection?.active || !Object.values(protection.resetAt).some((resetAt) => resetAt <= now)) return;
  const evidence = await fetchFresh();
  // AC-7: restoration needs a reading taken after the recorded reset that is due, not an older one.
  if (evidence.kind !== "known" || !isFreshRecoveryReading(evidence, protection, now) || evidence.remainingPercent <= 30) return;
  const refreshedResetAt = Object.values(evidence.resetAt);
  if (refreshedResetAt.length === 0 || !refreshedResetAt.some((resetAt) => resetAt > now)) return;
  return enqueueQuotaRoutingMutation(async () => {
    const currentProtection = quotaRoutingState.protection;
    // Re-check freshness at commit time: a transition may have landed during the await above.
    if (!currentProtection?.active || !isFreshRecoveryReading(evidence, currentProtection, now)) return;
    await persistQuotaRoutingState({
      ...quotaRoutingState,
      protection: { ...currentProtection, active: false, observedResetAt: now, lastGoodPercent: evidence.remainingPercent },
      transitionId: `${evidence.fetchedAt}:recovered`,
      pendingProtectionNotice: {
        id: `${evidence.fetchedAt}:recovered`,
        kind: "protection-restored",
        from: currentProtection.latestOperatorProfile,
        to: currentProtection.latestOperatorProfile,
        percent: evidence.remainingPercent,
      },
    });
  });
}

/** Claims or clears the pending protection notice. Same claim/in-flight semantics as profile notices. */
export async function recordProtectionNoticeOutcome(
  input: { readonly claim: true } | { readonly status: "sent" | "failed"; readonly deliveredId?: string },
): Promise<{ readonly kind: "claimed"; readonly pending: QuotaNoticePending } | { readonly kind: "duplicate" | "none" }> {
  let result: { readonly kind: "claimed"; readonly pending: QuotaNoticePending } | { readonly kind: "duplicate" | "none" } = { kind: "none" };
  await enqueueQuotaRoutingMutation(async () => {
    const state = quotaRoutingState;
    const pending = state.pendingProtectionNotice;
    if ("claim" in input) {
      if (!pending) return;
      if (state.deliveredTransitionIds?.includes(pending.id) || state.notificationInFlightId === pending.id) {
        result = { kind: "duplicate" };
        return;
      }
      await persistQuotaRoutingState({ ...state, notificationInFlightId: pending.id });
      result = { kind: "claimed", pending: { ...pending } };
      return;
    }
    if (input.status === "failed") {
      await persistQuotaRoutingState({ ...state, lastNoticeStatus: "failed", notificationInFlightId: undefined });
      return;
    }
    if (input.deliveredId) {
      await persistQuotaRoutingState({
        ...state,
        lastNoticeId: input.deliveredId,
        lastNoticeStatus: "sent",
        deliveredTransitionIds: [...(state.deliveredTransitionIds ?? []), input.deliveredId],
        pendingProtectionNotice: undefined,
        notificationInFlightId: undefined,
      });
    }
  });
  return result;
}

export async function loadClaudeQuotaEvidence(): Promise<ClaudeQuotaEvidence> {
  const { getCliproxyClient } = await import("../bot/commands/quotas.js");
  const { loadClaudeAdmissionSnapshot } = await import("../quotas/provider-quotas.js");
  const snapshot = await loadClaudeAdmissionSnapshot(getCliproxyClient(), Date.now());
  return snapshot;
}

export async function reconcileClaudeQuotaProtectionFromAdapter(): Promise<void> {
  return reconcileClaudeQuotaProtection(loadClaudeQuotaEvidence, Date.now());
}

/**
 * Dispatch/refresh entry point (gap 3). A loader that throws is treated as unknown (fail closed).
 * A due reset is reconciled BEFORE the new reading is applied, so the reset is not overwritten
 * first, which would block restoration.
 */
export async function refreshClaudeQuotaProtection(
  loadEvidence: () => Promise<ClaudeQuotaEvidence>,
  now: number = Date.now(),
): Promise<void> {
  let evidence: ClaudeQuotaEvidence;
  try {
    evidence = await loadEvidence();
  } catch {
    evidence = { kind: "unknown", reason: "invalid_quota" };
  }
  // One read per refresh: a due reset with a fresh complete >30% reading restores; otherwise apply.
  const protection = quotaRoutingState.protection;
  const dueReset = protection?.active && Object.values(protection.resetAt).some((resetAt) => resetAt <= now);
  if (dueReset && evidence.kind === "known") {
    await restoreIfFreshReading(evidence, now);
  }
  await applyClaudeQuotaEvidence(evidence, now);
}

/**
 * AC-7 freshness, shared by reconcile and dispatch restore. The reading must be taken at or before now,
 * at or after the due reset, and at or after the last protection transition (so a reading fetched before
 * a newer transition cannot restore).
 */
function isFreshRecoveryReading(
  evidence: { readonly fetchedAt: number },
  protection: { readonly resetAt: Readonly<Record<string, number>>; readonly transitionAt?: number },
  now: number,
): boolean {
  const dueResetAt = Math.min(...Object.values(protection.resetAt).filter((resetAt) => resetAt <= now));
  if (!Number.isFinite(dueResetAt)) return false;
  return evidence.fetchedAt <= now && evidence.fetchedAt >= dueResetAt && evidence.fetchedAt >= (protection.transitionAt ?? 0);
}

/** Restore only on a fresh (at/after the due reset) complete >30% reading (AC-7). Same rules as reconcile. */
async function restoreIfFreshReading(evidence: Extract<ClaudeQuotaEvidence, { kind: "known" }>, now: number): Promise<void> {
  const protection = quotaRoutingState.protection;
  if (!protection?.active) return;
  if (!isFreshRecoveryReading(evidence, protection, now) || evidence.remainingPercent <= 30) return;
  if (!Object.values(evidence.resetAt).some((resetAt) => resetAt > now)) return;
  await enqueueQuotaRoutingMutation(async () => {
    const current = quotaRoutingState.protection;
    if (!current?.active || !isFreshRecoveryReading(evidence, current, now)) return;
    await persistQuotaRoutingState({
      ...quotaRoutingState,
      protection: { ...current, active: false, observedResetAt: now, lastGoodPercent: evidence.remainingPercent },
      transitionId: `${evidence.fetchedAt}:recovered`,
      pendingProtectionNotice: {
        id: `${evidence.fetchedAt}:recovered`,
        kind: "protection-restored",
        from: current.latestOperatorProfile,
        to: current.latestOperatorProfile,
        percent: evidence.remainingPercent,
      },
    });
  });
}

export async function reconcileClaudeQuotaProtectionAtStartup(): Promise<void> {
  await releaseStaleQuotaNoticeClaim();
  await reconcileClaudeQuotaProtectionFromAdapter();
}

/**
 * Arms one timer at the earliest recorded reset time of active protection. When it fires, a fresh
 * reading is required: restoration happens only on a complete >30% result (AC-7). Returns the
 * timer so callers can clear it; undefined when protection is not active.
 */
export function scheduleClaudeQuotaRecovery(now: number = Date.now()): ReturnType<typeof setTimeout> | undefined {
  const protection = quotaRoutingState.protection;
  if (!protection?.active) return undefined;
  const resets = Object.values(protection.resetAt).filter((resetAt) => resetAt > now);
  if (resets.length === 0) return undefined;
  const delayMs = Math.max(0, Math.min(...resets) - now);
  return setTimeout(() => {
    void reconcileClaudeQuotaProtectionFromAdapter().catch((error: unknown) => {
      logger.warn("[Quota] Timed recovery recheck failed; protection stays", error);
    });
  }, delayMs);
}

export function __waitForSettingsWritesForTests(): Promise<void> {
  return settingsMutationQueue.then(() => settingsWriteQueue);
}

const DEFAULT_DEVOPS_SETTINGS: DevopsSettings = {
  enabled: true,
  checkIntervalMinutes: 10,
};

function sanitizeDevopsSettings(value: unknown): DevopsSettings | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : DEFAULT_DEVOPS_SETTINGS.enabled,
    checkIntervalMinutes:
      typeof value.checkIntervalMinutes === "number" &&
      Number.isFinite(value.checkIntervalMinutes) &&
      value.checkIntervalMinutes >= 1
        ? value.checkIntervalMinutes
        : DEFAULT_DEVOPS_SETTINGS.checkIntervalMinutes,
    chatId: typeof value.chatId === "number" ? value.chatId : undefined,
    threadId: typeof value.threadId === "number" ? value.threadId : undefined,
    pinnedMessageId: typeof value.pinnedMessageId === "number" ? value.pinnedMessageId : undefined,
    cliPath: typeof value.cliPath === "string" ? value.cliPath : undefined,
    cwd: typeof value.cwd === "string" ? value.cwd : undefined,
  };
}

function sanitizeTranscribeSettings(value: unknown): TranscribeSettings | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  const chatId = typeof value.chatId === "number" ? value.chatId : undefined;
  const threadId = typeof value.threadId === "number" ? value.threadId : undefined;
  if (chatId === undefined && threadId === undefined) {
    return undefined;
  }

  return { chatId, threadId };
}

const DEFAULT_ORCHESTRATOR_SETTINGS: OrchestratorSettings = {
  enabled: false,
  mode: "manual",
  checkIntervalMinutes: 15,
  autonomy: "propose",
  priorities: {},
};

const MIN_ORCHESTRATOR_CHECK_INTERVAL_MINUTES = 5;

function sanitizeOrchestratorPriorities(value: unknown): Record<string, OrchestratorPriorityLevel> {
  if (!isObject(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, OrchestratorPriorityLevel] =>
        entry[0].trim().length > 0 &&
        ORCHESTRATOR_PRIORITY_LEVELS.includes(entry[1] as OrchestratorPriorityLevel),
    ),
  );
}

function sanitizeOrchestratorSettings(value: unknown): OrchestratorSettings | undefined {
  if (!isObject(value)) {
    return undefined;
  }

  return {
    enabled:
      typeof value.enabled === "boolean" ? value.enabled : DEFAULT_ORCHESTRATOR_SETTINGS.enabled,
    mode: ORCHESTRATOR_MODES.includes(value.mode as (typeof ORCHESTRATOR_MODES)[number])
      ? (value.mode as OrchestratorSettings["mode"])
      : DEFAULT_ORCHESTRATOR_SETTINGS.mode,
    checkIntervalMinutes:
      typeof value.checkIntervalMinutes === "number" &&
      Number.isFinite(value.checkIntervalMinutes) &&
      value.checkIntervalMinutes >= MIN_ORCHESTRATOR_CHECK_INTERVAL_MINUTES
        ? value.checkIntervalMinutes
        : DEFAULT_ORCHESTRATOR_SETTINGS.checkIntervalMinutes,
    chatId: typeof value.chatId === "number" ? value.chatId : undefined,
    threadId: typeof value.threadId === "number" ? value.threadId : undefined,
    pinnedMessageId: typeof value.pinnedMessageId === "number" ? value.pinnedMessageId : undefined,
    sessionId: typeof value.sessionId === "string" ? value.sessionId : undefined,
    serverId: typeof value.serverId === "string" ? value.serverId : undefined,
    directory: typeof value.directory === "string" ? value.directory : undefined,
    lastDigestSignature:
      typeof value.lastDigestSignature === "string" ? value.lastDigestSignature : undefined,
    autonomy: ORCHESTRATOR_AUTONOMY_LEVELS.includes(
      value.autonomy as (typeof ORCHESTRATOR_AUTONOMY_LEVELS)[number],
    )
      ? (value.autonomy as OrchestratorSettings["autonomy"])
      : DEFAULT_ORCHESTRATOR_SETTINGS.autonomy,
    priorities: sanitizeOrchestratorPriorities(value.priorities),
  };
}

export class SettingsManager {
  private filePath: string;
  private settings: Settings;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.settings = { settingsVersion: 2 };
  }

  async load(): Promise<void> {
    const fs = await import("fs/promises");
    try {
      const content = await fs.readFile(this.filePath, "utf-8");
      const raw = JSON.parse(content) as unknown;
      this.settings = isObject(raw) ? sanitizeSettingsV2(raw) : { settingsVersion: 2 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        logger.error("[SettingsManager] Error reading settings file:", error);
      }
      this.settings = { settingsVersion: 2 };
    }
  }

  private async save(): Promise<void> {
    const fs = await import("fs/promises");
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    // Same atomic path as the main settings writer (D-10): never a plain writeFile.
    await writeFileAtomically(this.filePath, JSON.stringify(this.settings, null, 2));
  }

  getDevopsSettings(): DevopsSettings {
    return sanitizeDevopsSettings(this.settings.devops) ?? { ...DEFAULT_DEVOPS_SETTINGS };
  }

  async setDevopsThreadId(threadId: number): Promise<void> {
    this.settings.devops = {
      ...this.getDevopsSettings(),
      threadId,
    };
    await this.save();
  }

  async setDevopsPinnedMessageId(pinnedMessageId?: number): Promise<void> {
    this.settings.devops = {
      ...this.getDevopsSettings(),
      pinnedMessageId,
    };
    await this.save();
  }
}

export function getDevopsSettings(): DevopsSettings {
  return sanitizeDevopsSettings(currentSettings.devops) ?? { ...DEFAULT_DEVOPS_SETTINGS };
}

export async function setDevopsThreadId(threadId?: number): Promise<void> {
  currentSettings.devops = {
    ...getDevopsSettings(),
    threadId,
  };
  await writeSettingsFile(currentSettings);
}

export async function setDevopsPinnedMessageId(pinnedMessageId?: number): Promise<void> {
  currentSettings.devops = {
    ...getDevopsSettings(),
    pinnedMessageId,
  };
  await writeSettingsFile(currentSettings);
}

export async function setDevopsChatId(chatId?: number): Promise<void> {
  currentSettings.devops = {
    ...getDevopsSettings(),
    chatId,
  };
  await writeSettingsFile(currentSettings);
}

export const devopsSettingsManager = {
  getDevopsSettings,
  setDevopsThreadId,
  setDevopsPinnedMessageId,
  setDevopsChatId,
};

export function getTranscribeSettings(): TranscribeSettings {
  return sanitizeTranscribeSettings(currentSettings.transcribe) ?? {};
}

export async function setTranscribeTopic(chatId: number, threadId: number): Promise<void> {
  currentSettings.transcribe = { chatId, threadId };
  await writeSettingsFile(currentSettings);
}

/** Applied (not staged) global STT settings used by the voice flow and the transcription topic. */
export function getSttSettings(): SttSettings {
  return sanitizeSttSettingsValue(currentSettings.stt) ?? { ...DEFAULT_STT_SETTINGS };
}

export async function setSttSettings(settings: SttSettings): Promise<void> {
  currentSettings.stt = { ...settings };
  await writeSettingsFile(currentSettings);
}

export function getOrchestratorSettings(): OrchestratorSettings {
  return (
    sanitizeOrchestratorSettings(currentSettings.orchestrator) ?? {
      ...DEFAULT_ORCHESTRATOR_SETTINGS,
      priorities: {},
    }
  );
}

export async function setOrchestratorSettings(
  partial: Partial<OrchestratorSettings>,
): Promise<void> {
  currentSettings.orchestrator = sanitizeOrchestratorSettings({
    ...getOrchestratorSettings(),
    ...partial,
  });
  await writeSettingsFile(currentSettings);
}

export async function setOrchestratorPriority(
  project: string,
  level: OrchestratorPriorityLevel | null,
): Promise<void> {
  const current = getOrchestratorSettings();
  const priorities = { ...current.priorities };
  if (level === null) {
    delete priorities[project];
  } else {
    priorities[project] = level;
  }
  currentSettings.orchestrator = { ...current, priorities };
  await writeSettingsFile(currentSettings);
}

export const orchestratorSettingsManager = {
  getOrchestratorSettings,
  setOrchestratorSettings,
  setOrchestratorPriority,
};

export async function loadSettings(): Promise<void> {
  const loadedSettings = await readSettingsFile();
  quotaRoutingState = await readQuotaRoutingState();
  await loadSessionModelProfileOverrides();
  await loadDialogAutoTiers();
  settingsWriteBlockedReason = null;

  if (!isObject(loadedSettings)) {
    currentSettings = createEmptySettings();
    syncIndexes();
    return;
  }

  if (loadedSettings.settingsVersion === undefined) {
    if (isLegacySettingsShape(loadedSettings)) {
      currentSettings = migrateLegacySettings(loadedSettings);
      syncIndexes();
      await writeSettingsFile(currentSettings);
      logger.info("[SettingsManager] Migrated settings.json from v1 to v2");
      return;
    }

    currentSettings = looksLikeNestedSettingsShape(loadedSettings)
      ? sanitizeSettingsV2(loadedSettings)
      : createEmptySettings();
    pruneEmptySettings(currentSettings);
    syncIndexes();
    await writeSettingsFile(currentSettings);
    logger.info("[SettingsManager] Upgraded nested settings.json to v2 metadata");
    return;
  }

  if (loadedSettings.settingsVersion !== 2) {
    logger.warn(
      `[SettingsManager] Unsupported settingsVersion=${String(loadedSettings.settingsVersion)}; loading known fields without rewriting file`,
    );
    currentSettings = sanitizeSettingsV2(loadedSettings);
    pruneEmptySettings(currentSettings);
    syncIndexes();
    settingsWriteBlockedReason = `settingsVersion ${String(loadedSettings.settingsVersion)} is read-only`;
    return;
  }

  currentSettings = sanitizeSettingsV2(loadedSettings);
  currentSettings.assistantDeliveries = currentSettings.assistantDeliveries?.map((record) =>
      record.status === "claimed" ? { ...record, status: "retryable" } : record,
  );
  pruneEmptySettings(currentSettings);
  syncIndexes();
}

async function loadSessionModelProfileOverrides(): Promise<void> {
  try {
    const fs = await import("fs/promises");
    const raw: unknown = JSON.parse(await fs.readFile(path.join(path.dirname(getSettingsFilePath()), SESSION_MODEL_PROFILES_FILE_NAME), "utf8"));
    sessionModelProfileOverrides = isObject(raw) && raw.schemaVersion === 1 && isObject(raw.overrides)
      ? Object.fromEntries(
          Object.entries(raw.overrides).filter(
            (entry): entry is [string, SessionModelProfileOverride] => isQuotaProfileName(entry[1]),
          ),
        )
      : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.error("[SettingsManager] Error reading session model profile overrides:", error);
    }
    sessionModelProfileOverrides = {};
  }
}

async function loadDialogAutoTiers(): Promise<void> {
  try {
    const fs = await import("fs/promises");
    const raw: unknown = JSON.parse(await fs.readFile(path.join(path.dirname(getSettingsFilePath()), DIALOG_AUTO_TIERS_FILE_NAME), "utf8"));
    const versionOk = isObject(raw) && (raw.schemaVersion === 1 || raw.schemaVersion === 2);
    dialogAutoTiers = versionOk && isObject(raw.tiers)
      ? Object.fromEntries(Object.entries(raw.tiers).filter((entry): entry is [string, QuotaTier] => QUOTA_TIERS.includes(entry[1] as QuotaTier)))
      : {};
    dialogModelSources = versionOk && isObject(raw.sources)
      ? Object.fromEntries(
          Object.entries(raw.sources).filter((entry): entry is [string, DialogModelSource] => entry[1] === "auto" || entry[1] === "pinned"),
        )
      : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") logger.error("[SettingsManager] Error reading dialog Auto tiers:", error);
    dialogAutoTiers = {};
    dialogModelSources = {};
  }
}

/**
 * Sanitizes a stored topic binding. A dropped binding is never silent: it is logged as WARN
 * and journaled as unbound(sanitize_drop), so the gate can say the topic is not linked.
 */
function sanitizeTopicSessionBinding(
  value: unknown,
  expectedScopeKey?: string,
  expectedChatId?: number,
  expectedThreadId?: number,
): TopicSessionBinding | undefined {
  const binding = sanitizeTopicSessionBindingValue(
    value,
    expectedScopeKey,
    expectedChatId,
    expectedThreadId,
  );
  if (!binding && isObject(value)) {
    reportDroppedTopicBinding(value, expectedChatId, expectedThreadId);
  }
  return binding;
}

function reportDroppedTopicBinding(
  value: Record<string, unknown>,
  expectedChatId?: number,
  expectedThreadId?: number,
): void {
  const chatId = expectedChatId ?? (typeof value.chatId === "number" ? value.chatId : undefined);
  const threadId =
    expectedThreadId ?? (typeof value.threadId === "number" ? value.threadId : undefined);
  if (chatId === undefined || threadId === undefined) {
    logger.warn("[Settings] Dropped an invalid topic binding without topic ids");
    return;
  }
  const sessionId = typeof value.sessionId === "string" ? value.sessionId : undefined;
  logger.warn(
    `[Settings] sanitize dropped invalid topic binding for ${chatId}:${threadId}; the topic is now unbound`,
  );
  recordTopicLedgerEvent({
    event: TOPIC_LEDGER_EVENT.UNBOUND,
    chatId,
    threadId,
    sessionId,
    source: "settings",
    reason: "sanitize_drop",
  });
}
