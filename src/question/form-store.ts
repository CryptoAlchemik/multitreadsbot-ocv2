import fs from "node:fs";
import path from "node:path";
import type { SessionRoute } from "../session/route.js";
import { logger } from "../utils/logger.js";
import { questionManager } from "./manager.js";
import type { FormAnswerValue, Question, QuestionState } from "./types.js";

interface StoredQuestionForm {
  readonly requestID: string;
  readonly sessionRoute: SessionRoute | null;
  readonly questions: Question[];
  readonly currentIndex: number;
  readonly selectedOptions: Array<[number, number[]]>;
  readonly customAnswers: Array<[number, string]>;
  readonly formAnswers: Array<[number, FormAnswerValue]>;
  readonly activeMessageId: number | null;
  readonly messageIds: number[];
  readonly detached: boolean;
}

const forms = new Map<string, StoredQuestionForm>();
let storagePath: string | null = null;

function isStoredForm(value: unknown): value is StoredQuestionForm {
  if (!value || typeof value !== "object") {
    return false;
  }

  const form = value as Partial<StoredQuestionForm>;
  return (
    typeof form.requestID === "string" &&
    typeof form.currentIndex === "number" &&
    Array.isArray(form.questions) &&
    Array.isArray(form.selectedOptions) &&
    Array.isArray(form.customAnswers) &&
    Array.isArray(form.formAnswers) &&
    Array.isArray(form.messageIds)
  );
}

function toStored(requestID: string, state: QuestionState): StoredQuestionForm {
  return {
    requestID,
    sessionRoute: state.sessionRoute,
    questions: state.questions,
    currentIndex: state.currentIndex,
    selectedOptions: [...state.selectedOptions].map(([index, options]): [number, number[]] => [
      index,
      [...options],
    ]),
    customAnswers: [...state.customAnswers],
    formAnswers: [...state.formAnswers],
    activeMessageId: state.activeMessageId,
    messageIds: [...state.messageIds],
    detached: state.detached,
  };
}

function fromStored(stored: StoredQuestionForm): QuestionState {
  return {
    questions: stored.questions,
    currentIndex: stored.currentIndex,
    selectedOptions: new Map(
      stored.selectedOptions.map(([index, options]): [number, Set<number>] => [index, new Set(options)]),
    ),
    customAnswers: new Map(stored.customAnswers),
    formAnswers: new Map(stored.formAnswers),
    customInputQuestionIndex: null,
    activeMessageId: stored.activeMessageId,
    messageIds: [...stored.messageIds],
    isActive: true,
    requestID: stored.requestID,
    sessionRoute: stored.sessionRoute,
    detached: stored.detached,
    topicHasLaterMessage: false,
  };
}

function writeNow(): void {
  if (!storagePath) {
    return;
  }

  const tmpPath = `${storagePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(storagePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(Object.fromEntries(forms)), "utf8");
    fs.renameSync(tmpPath, storagePath);
  } catch (error) {
    logger.warn("[QuestionForm] Failed to persist pending form state", error);
  }
}

/** Loads pending form state saved before a restart. A missing or unreadable file is ignored. */
export function initQuestionFormStore(filePath: string): void {
  storagePath = filePath;
  forms.clear();

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn("[QuestionForm] Failed to load pending form state, ignoring it", error);
    }
    return;
  }

  if (!parsed || typeof parsed !== "object") {
    logger.warn("[QuestionForm] Pending form state is malformed, ignoring it");
    return;
  }

  for (const [scopeKey, value] of Object.entries(parsed)) {
    if (isStoredForm(value)) {
      forms.set(scopeKey, value);
    } else {
      logger.warn("[QuestionForm] Ignoring malformed pending form", { scopeKey });
    }
  }
}

export function resetQuestionFormStore(): void {
  storagePath = null;
  forms.clear();
}

/** Persists the active form of a scope; does nothing when the scope has no active form. */
export function saveQuestionForm(scopeKey: string): void {
  const state = questionManager.getSnapshot(scopeKey);
  if (!storagePath || !state.isActive || state.requestID === null) {
    return;
  }

  forms.set(scopeKey, toStored(state.requestID, state));
  writeNow();
}

export function removeQuestionForm(scopeKey: string): void {
  if (forms.delete(scopeKey)) {
    writeNow();
  }
}

/** Returns the stored state of a scope when it belongs to the given server-side request. */
export function takeStoredQuestionForm(scopeKey: string, requestID: string): QuestionState | null {
  const stored = forms.get(scopeKey);
  return stored?.requestID === requestID ? fromStored(stored) : null;
}
