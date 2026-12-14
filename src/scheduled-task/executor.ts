import type { FormInfo, SessionMessageAssistant, SessionMessageInfo } from "@opencode/client";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { applySessionSelection } from "../opencode/session/selection.js";
import { getClientForServer } from "../server/client-scope.js";
import { logger } from "../utils/logger.js";
import {
  cleanupScheduledTaskSessionIgnores,
  registerScheduledTaskSessionIgnore,
} from "./session-ignore.js";
import type { ScheduledTask, ScheduledTaskExecutionResult } from "./types.js";
import { startAssistantRun, clearAssistantRun } from "../bot/assistant-run-dispatch.js";

type ScheduledTaskClient = Awaited<ReturnType<typeof getClientForServer>>["client"];

export const SCHEDULED_TASK_AGENT = "build";
const SCHEDULED_TASK_SESSION_TITLE = "Scheduled task run";
const EXECUTION_POLL_INTERVAL_MS = 2000;
const MAX_IDLE_POLLS_WITHOUT_RESULT = 3;
const COMPLETED_EMPTY_RESULT_RECHECK_INTERVAL_MS = 500;
const MAX_COMPLETED_EMPTY_RESULT_RECHECKS = 3;
const MODELS_DOCS_URL = "https://opencode.ai/docs/config/#models";
const EXECUTION_TIMEOUT_ERROR_PREFIX = "Scheduled task exceeded bot execution timeout";
const INTERACTIVE_PERMISSION_REJECT_MESSAGE =
  "Scheduled task cannot continue because it requires interactive permission.";

type InteractiveRequestKind = "form" | "permission";

type PendingPermissionRequest = {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  save?: string[];
};

type PendingInteractiveRequest =
  | { kind: "form"; request: FormInfo }
  | { kind: "permission"; request: PendingPermissionRequest };

type MessagePartSnapshot = {
  id?: string;
  type?: string;
  text?: string;
  ignored?: boolean;
  tool?: string;
  reason?: string;
  state?: { status?: string };
};

type TextLikePart = Pick<MessagePartSnapshot, "type" | "text" | "ignored">;

type AssistantMessageSnapshot = {
  info: {
    id?: string;
    role: string;
    summary?: unknown;
    finish?: string;
    time?: { completed?: number };
    error?: unknown;
  };
  parts: MessagePartSnapshot[];
};

class ScheduledTaskEmptyAssistantResponseError extends Error {
  constructor() {
    super("Scheduled task returned an empty assistant response");
    this.name = "ScheduledTaskEmptyAssistantResponseError";
  }
}

class ScheduledTaskInteractiveRequestError extends Error {
  constructor(kind: InteractiveRequestKind) {
    super(
      t(
        kind === "form"
          ? "task.run.error.interactive_question"
          : "task.run.error.interactive_permission",
      ),
    );
    this.name = "ScheduledTaskInteractiveRequestError";
  }
}

function collectResponseText(parts: TextLikePart[]): string {
  return parts
    .filter((part) => part.type === "text" && typeof part.text === "string" && !part.ignored)
    .map((part) => part.text)
    .join("")
    .trim();
}

function extractErrorMessage(error: unknown): string | null {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }

  if (!error || typeof error !== "object") {
    return null;
  }

  const typedError = error as {
    message?: unknown;
    name?: unknown;
    data?: { message?: unknown };
  };

  if (typeof typedError.data?.message === "string" && typedError.data.message.trim()) {
    return typedError.data.message.trim();
  }

  if (typeof typedError.message === "string" && typedError.message.trim()) {
    return typedError.message.trim();
  }

  if (typeof typedError.name === "string" && typedError.name.trim()) {
    return typedError.name.trim();
  }

  return null;
}

function isTimeoutErrorMessage(message: string): boolean {
  return /(timed out|timeout|time out|deadline exceeded|request aborted)/i.test(message);
}

function isBotExecutionTimeoutMessage(message: string): boolean {
  return message.startsWith(EXECUTION_TIMEOUT_ERROR_PREFIX);
}

function createExecutionTimeoutMessage(timeoutMs: number = getExecutionTimeoutMs()): string {
  if (timeoutMs !== getExecutionTimeoutMs()) return `${EXECUTION_TIMEOUT_ERROR_PREFIX} after ${timeoutMs} ms.`;
  return `${EXECUTION_TIMEOUT_ERROR_PREFIX} after ${config.bot.scheduledTaskExecutionTimeoutMinutes} minutes.`;
}

function getExecutionTimeoutMs(): number {
  return config.bot.scheduledTaskExecutionTimeoutMinutes * 60 * 1000;
}

function normalizeScheduledTaskErrorMessage(message: string): string {
  if (
    isBotExecutionTimeoutMessage(message) ||
    !isTimeoutErrorMessage(message) ||
    message.includes(MODELS_DOCS_URL)
  ) {
    return message;
  }

  return `${message} Check OpenCode model timeout settings: ${MODELS_DOCS_URL}`;
}

function toErrorMessage(error: unknown): string {
  const message = extractErrorMessage(error);
  if (message) {
    return normalizeScheduledTaskErrorMessage(message);
  }

  return "Unknown scheduled task execution error";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toAssistantSnapshot(message: SessionMessageAssistant): AssistantMessageSnapshot {
  return {
    info: {
      id: message.id,
      role: "assistant",
      finish: message.finish,
      time: message.time,
      error: message.error,
    },
    parts: message.content.map((part) => {
      if (part.type === "tool") {
        return {
          id: part.id,
          type: part.type,
          tool: part.name,
          state: { status: part.state.status },
        };
      }

      return { type: part.type, text: part.text };
    }),
  };
}

function findLatestAssistantMessage(
  messages: ReadonlyArray<SessionMessageInfo>,
): AssistantMessageSnapshot | null {
  for (const message of messages) {
    if (message.type === "assistant") {
      return toAssistantSnapshot(message);
    }
  }

  return null;
}

function getAssistantFinishReason(message: AssistantMessageSnapshot): string | null {
  for (let index = message.parts.length - 1; index >= 0; index -= 1) {
    const part = message.parts[index];
    if (part?.type === "step-finish" && typeof part.reason === "string" && part.reason.trim()) {
      return part.reason.trim();
    }
  }

  if (typeof message.info.finish === "string" && message.info.finish.trim()) {
    return message.info.finish.trim();
  }

  return null;
}

function extractAssistantResult(message: AssistantMessageSnapshot | null): {
  resultText: string | null;
  errorMessage: string | null;
  completed: boolean;
  message: AssistantMessageSnapshot | null;
} {
  if (!message) {
    return {
      resultText: null,
      errorMessage: null,
      completed: false,
      message: null,
    };
  }

  const errorMessage = extractErrorMessage(message.info.error);
  if (errorMessage) {
    return {
      resultText: null,
      errorMessage: normalizeScheduledTaskErrorMessage(errorMessage),
      completed: true,
      message,
    };
  }

  const resultText = collectResponseText(message.parts);
  const completed = Boolean(message.info.time?.completed);
  const finishReason = getAssistantFinishReason(message);
  const awaitingToolCalls = completed && finishReason === "tool-calls";

  return {
    resultText: awaitingToolCalls ? null : resultText,
    errorMessage: null,
    completed: completed && !awaitingToolCalls,
    message,
  };
}

function summarizeAssistantParts(parts: MessagePartSnapshot[]): Array<{
  id?: string;
  type?: string;
  ignored?: boolean;
  textLength?: number;
  tool?: string;
  status?: string;
}> {
  return parts.map((part) => ({
    id: part.id,
    type: part.type,
    ignored: part.ignored,
    reason: part.reason,
    ...(typeof part.text === "string" ? { textLength: part.text.length } : {}),
    ...(part.tool ? { tool: part.tool } : {}),
    ...(part.state?.status ? { status: part.state.status } : {}),
  }));
}

function logEmptyAssistantResponseDiagnostics(
  taskId: string,
  sessionId: string,
  directory: string,
  message: AssistantMessageSnapshot | null,
  readCount: number,
): void {
  logger.warn("[ScheduledTaskExecutor] Empty completed assistant response diagnostics", {
    taskId,
    sessionId,
    directory,
    readCount,
    assistantMessage: message
      ? {
          id: message.info.id,
          completed: Boolean(message.info.time?.completed),
          summary: Boolean(message.info.summary),
          finish: getAssistantFinishReason(message),
          errorMessage: extractErrorMessage(message.info.error),
          parts: summarizeAssistantParts(message.parts),
        }
      : null,
  });
}

async function loadPendingInteractiveRequest(
  client: ScheduledTaskClient,
  sessionId: string,
): Promise<PendingInteractiveRequest | null> {
  try {
    const forms = await client.session.form.list({ sessionID: sessionId });
    const form = forms.find((candidate) => candidate.sessionID === sessionId);
    if (form) {
      return { kind: "form", request: form };
    }
  } catch (error) {
    logger.warn(
      `[ScheduledTaskExecutor] Failed to list pending forms: sessionId=${sessionId}`,
      error,
    );
  }

  try {
    const permissions = await client.permission.request.list();
    const permission = permissions.data.find((candidate) => candidate.sessionID === sessionId);
    if (permission) {
      return { kind: "permission", request: permission };
    }
  } catch (error) {
    logger.warn(
      `[ScheduledTaskExecutor] Failed to list pending permissions: sessionId=${sessionId}`,
      error,
    );
  }

  return null;
}

async function rejectInteractiveRequest(
  client: ScheduledTaskClient,
  request: PendingInteractiveRequest,
): Promise<void> {
  try {
    if (request.kind === "form") {
      await client.session.form.cancel({
        sessionID: request.request.sessionID,
        formID: request.request.id,
      });
      return;
    }

    await client.permission.reply({
      sessionID: request.request.sessionID,
      requestID: request.request.id,
      decision: "reject",
      message: INTERACTIVE_PERMISSION_REJECT_MESSAGE,
    });
  } catch (error) {
    logger.warn(
      `[ScheduledTaskExecutor] Failed to reject pending interactive request: requestId=${request.request.id}`,
      error,
    );
  }
}

async function abortScheduledTaskSession(
  client: ScheduledTaskClient,
  sessionId: string,
  directory: string,
): Promise<void> {
  try {
    await client.session.interrupt({ sessionID: sessionId });
  } catch (error) {
    logger.warn(
      `[ScheduledTaskExecutor] Failed to abort interactive scheduled task session: sessionId=${sessionId}, directory=${directory}`,
      error,
    );
  }
}

async function failIfInteractiveRequest(
  client: ScheduledTaskClient,
  taskId: string,
  sessionId: string,
  directory: string,
): Promise<void> {
  const interactiveRequest = await loadPendingInteractiveRequest(client, sessionId);
  if (!interactiveRequest) {
    return;
  }

  logger.warn("[ScheduledTaskExecutor] Scheduled task requested interactive action", {
    taskId,
    sessionId,
    directory,
    kind: interactiveRequest.kind,
    requestId: interactiveRequest.request.id,
    ...(interactiveRequest.kind === "form"
      ? { formFieldCount: interactiveRequest.request.fields.length }
      : {
          action: interactiveRequest.request.action,
          resources: interactiveRequest.request.resources,
          save: interactiveRequest.request.save,
        }),
  });

  await rejectInteractiveRequest(client, interactiveRequest);
  await abortScheduledTaskSession(client, sessionId, directory);
  throw new ScheduledTaskInteractiveRequestError(interactiveRequest.kind);
}

async function loadAssistantResult(
  client: ScheduledTaskClient,
  sessionId: string,
  directory: string,
): Promise<ReturnType<typeof extractAssistantResult>> {
  const response = await client.message.list({
    sessionID: sessionId,
    limit: 1,
    order: "desc",
    type: "assistant",
  });

  logger.debug(
    `[ScheduledTaskExecutor] Loaded assistant messages: sessionId=${sessionId}, directory=${directory}, count=${response.data.length}`,
  );

  return extractAssistantResult(findLatestAssistantMessage(response.data));
}

export async function waitForScheduledTaskResult(
  client: ScheduledTaskClient,
  taskId: string,
  sessionId: string,
  directory: string,
  executionTimeoutMs: number = getExecutionTimeoutMs(),
): Promise<string> {
  const startedAtMs = Date.now();
  let idlePollsWithoutResult = 0;
  let completedEmptyResultReadCount = 0;

  while (true) {
    if (Date.now() - startedAtMs >= executionTimeoutMs) {
      throw new Error(createExecutionTimeoutMessage(executionTimeoutMs));
    }

    await failIfInteractiveRequest(client, taskId, sessionId, directory);

    const assistantResult = await loadAssistantResult(client, sessionId, directory);

    if (assistantResult.errorMessage) {
      throw new Error(assistantResult.errorMessage);
    }

    if (assistantResult.completed) {
      if (assistantResult.resultText) {
        return assistantResult.resultText;
      }

      completedEmptyResultReadCount += 1;
      if (completedEmptyResultReadCount > MAX_COMPLETED_EMPTY_RESULT_RECHECKS) {
        logEmptyAssistantResponseDiagnostics(
          taskId,
          sessionId,
          directory,
          assistantResult.message,
          completedEmptyResultReadCount,
        );
        throw new ScheduledTaskEmptyAssistantResponseError();
      }

      await sleep(COMPLETED_EMPTY_RESULT_RECHECK_INTERVAL_MS);
      continue;
    }

    completedEmptyResultReadCount = 0;

    const activeSessions = await client.session.active();
    const sessionStatus = activeSessions[sessionId];
    if (!sessionStatus) {
      const confirmedAssistantResult = await loadAssistantResult(client, sessionId, directory);

      if (confirmedAssistantResult.errorMessage) {
        throw new Error(confirmedAssistantResult.errorMessage);
      }

      if (confirmedAssistantResult.completed) {
        if (confirmedAssistantResult.resultText) {
          return confirmedAssistantResult.resultText;
        }

        completedEmptyResultReadCount += 1;
        if (completedEmptyResultReadCount > MAX_COMPLETED_EMPTY_RESULT_RECHECKS) {
          logEmptyAssistantResponseDiagnostics(
            taskId,
            sessionId,
            directory,
            confirmedAssistantResult.message,
            completedEmptyResultReadCount,
          );
          throw new ScheduledTaskEmptyAssistantResponseError();
        }

        await sleep(COMPLETED_EMPTY_RESULT_RECHECK_INTERVAL_MS);
        continue;
      }

      idlePollsWithoutResult += 1;
      if (idlePollsWithoutResult >= MAX_IDLE_POLLS_WITHOUT_RESULT) {
        throw new Error("Scheduled task finished without a completed assistant response");
      }
    } else {
      idlePollsWithoutResult = 0;
    }

    await sleep(EXECUTION_POLL_INTERVAL_MS);
  }
}

export async function executeScheduledTask(
  task: ScheduledTask,
): Promise<ScheduledTaskExecutionResult> {
  const startedAt = new Date().toISOString();
  let sessionId: string | null = null;
  let deleteTemporarySession = true;
  const { client } = await getClientForServer(task.serverId ?? "default");

  try {
    await cleanupScheduledTaskSessionIgnores();

    const session = await client.session.create({
      location: { directory: task.projectWorktree },
      title: SCHEDULED_TASK_SESSION_TITLE,
    });

    sessionId = session.id;
    await registerScheduledTaskSessionIgnore(session.id);

    await applySessionSelection(client, session.id, {
      agent: task.agent ?? SCHEDULED_TASK_AGENT,
      providerID: task.model.providerID,
      modelID: task.model.modelID,
      variant: task.model.variant,
    });

    const route = { serverId: task.serverId ?? "default", sessionId: session.id };
    startAssistantRun(route, { agent: task.agent ?? SCHEDULED_TASK_AGENT, model: task.model });
    try {
      await client.session.prompt({ sessionID: session.id, text: task.prompt });
    } catch (error) {
      clearAssistantRun(route, "scheduled_prompt_dispatch_failed");
      throw error;
    }

    const resultText = await waitForScheduledTaskResult(
      client,
      task.id,
      session.id,
      session.location.directory,
    );
    return {
      taskId: task.id,
      sessionId: session.id,
      status: "success",
      startedAt,
      finishedAt: new Date().toISOString(),
      resultText,
      errorMessage: null,
    };
  } catch (error) {
    const errorMessage = toErrorMessage(error);
    if (error instanceof ScheduledTaskEmptyAssistantResponseError && sessionId) {
      deleteTemporarySession = false;
      logger.warn(
        `[ScheduledTaskExecutor] Keeping temporary session for inspection: id=${task.id}, sessionId=${sessionId}`,
      );
    }

    logger.warn(
      `[ScheduledTaskExecutor] Task execution failed: id=${task.id}, message=${errorMessage}`,
    );

    return {
      taskId: task.id,
      status: "error",
      startedAt,
      finishedAt: new Date().toISOString(),
      resultText: null,
      errorMessage,
    };
  } finally {
    if (sessionId && deleteTemporarySession) {
      try {
        await client.session.remove({ sessionID: sessionId });
      } catch (error) {
        logger.warn(
          `[ScheduledTaskExecutor] Failed to delete temporary session: sessionId=${sessionId}`,
          error,
        );
      }
    }
  }
}
