import { Question, QuestionState, QuestionAnswer, FormAnswerValue } from "./types.js";
import { logger } from "../utils/logger.js";
import type { SessionRoute } from "../session/route.js";

class QuestionManager {
  private stateByScope: Map<string, QuestionState> = new Map();

  private createDefaultState(): QuestionState {
    return {
      questions: [],
      currentIndex: 0,
      selectedOptions: new Map(),
      customAnswers: new Map(),
      formAnswers: new Map(),
      customInputQuestionIndex: null,
      activeMessageId: null,
      messageIds: [],
      isActive: false,
      requestID: null,
      sessionRoute: null,
      detached: false,
      topicHasLaterMessage: false,
    };
  }

  private getState(scopeKey: string): QuestionState {
    const state = this.stateByScope.get(scopeKey);
    if (state) {
      return state;
    }

    const next = this.createDefaultState();
    this.stateByScope.set(scopeKey, next);
    return next;
  }

  startQuestions(
    questions: Question[],
    requestID: string,
    scopeKey: string = "global",
    sessionRoute: SessionRoute | null = null,
  ): void {
    const state = this.getState(scopeKey);

    logger.debug(
      `[QuestionManager] startQuestions called: isActive=${state.isActive}, currentQuestions=${state.questions.length}, newQuestions=${questions.length}, requestID=${requestID}`,
    );

    if (state.isActive) {
      logger.info(`[QuestionManager] Poll already active! Forcing reset before starting new poll.`);
      this.clear(scopeKey);
    }

    logger.info(
      `[QuestionManager] Starting new poll with ${questions.length} questions, requestID=${requestID}`,
    );

    this.stateByScope.set(scopeKey, {
      questions,
      currentIndex: 0,
      selectedOptions: new Map(),
      customAnswers: new Map(),
      formAnswers: new Map(),
      customInputQuestionIndex: null,
      activeMessageId: null,
      messageIds: [],
      isActive: true,
      requestID,
      sessionRoute,
      detached: false,
      topicHasLaterMessage: false,
    });
  }

  /** Marks the active question as no longer backed by a pending server-side form. */
  markDetached(scopeKey: string = "global"): boolean {
    const state = this.getState(scopeKey);
    if (!state.isActive || state.detached) {
      return false;
    }

    state.detached = true;
    return true;
  }

  markTopicMessageAfterQuestion(scopeKey: string): void {
    const state = this.getState(scopeKey);
    if (state.isActive && state.activeMessageId !== null) state.topicHasLaterMessage = true;
  }

  consumeTopicMessageAfterQuestion(scopeKey: string): boolean {
    const state = this.getState(scopeKey);
    const hadLaterMessage = state.topicHasLaterMessage;
    state.topicHasLaterMessage = false;
    return state.isActive && hadLaterMessage;
  }

  isDetached(scopeKey: string = "global"): boolean {
    const state = this.getState(scopeKey);
    return state.isActive && state.detached;
  }

  getRequestID(scopeKey: string = "global"): string | null {
    return this.getState(scopeKey).requestID;
  }

  findScopeKeysByRequestID(requestID: string): string[] {
    return Array.from(this.stateByScope)
      .filter(([, state]) => state.isActive && state.requestID === requestID)
      .map(([scopeKey]) => scopeKey);
  }

  getSessionRoute(scopeKey: string = "global"): SessionRoute | null {
    return this.getState(scopeKey).sessionRoute;
  }

  getCurrentQuestion(scopeKey: string = "global"): Question | null {
    const state = this.getState(scopeKey);
    if (state.currentIndex >= state.questions.length) {
      return null;
    }

    return state.questions[state.currentIndex];
  }

  selectOption(questionIndex: number, optionIndex: number, scopeKey: string = "global"): void {
    const state = this.getState(scopeKey);
    if (!state.isActive) {
      return;
    }

    const question = state.questions[questionIndex];
    if (!question) {
      return;
    }

    const selected = state.selectedOptions.get(questionIndex) || new Set();

    if (question.multiple) {
      if (selected.has(optionIndex)) {
        selected.delete(optionIndex);
      } else {
        selected.add(optionIndex);
      }
    } else {
      selected.clear();
      selected.add(optionIndex);
    }

    state.selectedOptions.set(questionIndex, selected);

    logger.debug(
      `[QuestionManager] Selected options for question ${questionIndex}: ${Array.from(selected).join(", ")}`,
    );
  }

  getSelectedOptions(questionIndex: number, scopeKey: string = "global"): Set<number> {
    return this.getState(scopeKey).selectedOptions.get(questionIndex) || new Set();
  }

  getSelectedAnswer(questionIndex: number, scopeKey: string = "global"): string {
    const state = this.getState(scopeKey);
    const question = state.questions[questionIndex];
    if (!question) {
      return "";
    }

    const selected = state.selectedOptions.get(questionIndex) || new Set();
    const options = Array.from(selected)
      .map((idx) => question.options[idx])
      .filter((opt) => opt)
      .map((opt) => `* ${opt.label}: ${opt.description}`);

    return options.join("\n");
  }

  setCustomAnswer(questionIndex: number, answer: string, scopeKey: string = "global"): void {
    logger.debug(
      `[QuestionManager] Custom answer received for question ${questionIndex}: ${answer}`,
    );
    this.getState(scopeKey).customAnswers.set(questionIndex, answer);
  }

  getCustomAnswer(questionIndex: number, scopeKey: string = "global"): string | undefined {
    return this.getState(scopeKey).customAnswers.get(questionIndex);
  }

  hasCustomAnswer(questionIndex: number, scopeKey: string = "global"): boolean {
    return this.getState(scopeKey).customAnswers.has(questionIndex);
  }

  setFormAnswer(questionIndex: number, answer: FormAnswerValue, scopeKey: string = "global"): void {
    this.getState(scopeKey).formAnswers.set(questionIndex, answer);
  }

  getFormAnswer(questionIndex: number, scopeKey: string = "global"): FormAnswerValue | undefined {
    return this.getState(scopeKey).formAnswers.get(questionIndex);
  }

  nextQuestion(scopeKey: string = "global"): void {
    const state = this.getState(scopeKey);
    state.currentIndex++;
    state.customInputQuestionIndex = null;
    state.activeMessageId = null;

    logger.debug(
      `[QuestionManager] Moving to next question: ${state.currentIndex}/${state.questions.length}`,
    );
  }

  hasNextQuestion(scopeKey: string = "global"): boolean {
    const state = this.getState(scopeKey);
    return state.currentIndex < state.questions.length;
  }

  getCurrentIndex(scopeKey: string = "global"): number {
    return this.getState(scopeKey).currentIndex;
  }

  getTotalQuestions(scopeKey: string = "global"): number {
    return this.getState(scopeKey).questions.length;
  }

  getQuestions(scopeKey: string = "global"): readonly Question[] {
    return this.getState(scopeKey).questions;
  }

  addMessageId(messageId: number, scopeKey: string = "global"): void {
    this.getState(scopeKey).messageIds.push(messageId);
  }

  setActiveMessageId(messageId: number, scopeKey: string = "global"): void {
    this.getState(scopeKey).activeMessageId = messageId;
  }

  clearActiveMessage(scopeKey: string = "global"): void {
    this.getState(scopeKey).activeMessageId = null;
  }

  getActiveMessageId(scopeKey: string = "global"): number | null {
    return this.getState(scopeKey).activeMessageId;
  }

  isActiveMessage(messageId: number | null, scopeKey: string = "global"): boolean {
    const state = this.getState(scopeKey);
    return state.isActive && state.activeMessageId !== null && messageId === state.activeMessageId;
  }

  startCustomInput(questionIndex: number, scopeKey: string = "global"): void {
    const state = this.getState(scopeKey);
    if (!state.isActive || !state.questions[questionIndex]) {
      return;
    }

    state.customInputQuestionIndex = questionIndex;
  }

  clearCustomInput(scopeKey: string = "global"): void {
    this.getState(scopeKey).customInputQuestionIndex = null;
  }

  isWaitingForCustomInput(questionIndex: number, scopeKey: string = "global"): boolean {
    return this.getState(scopeKey).customInputQuestionIndex === questionIndex;
  }

  getMessageIds(scopeKey: string = "global"): number[] {
    return [...this.getState(scopeKey).messageIds];
  }

  clearMessageIds(scopeKey: string = "global"): void {
    this.getState(scopeKey).messageIds = [];
  }

  isActive(scopeKey: string = "global"): boolean {
    const state = this.getState(scopeKey);
    logger.debug(
      `[QuestionManager] isActive check: ${state.isActive}, questions=${state.questions.length}, currentIndex=${state.currentIndex}`,
    );
    return state.isActive;
  }

  cancel(scopeKey: string = "global"): void {
    const state = this.getState(scopeKey);
    logger.info("[QuestionManager] Poll cancelled");
    state.isActive = false;
    state.customInputQuestionIndex = null;
    state.activeMessageId = null;
  }

  clear(scopeKey: string = "global"): void {
    this.stateByScope.set(scopeKey, this.createDefaultState());
  }

  getSnapshot(scopeKey: string = "global"): QuestionState {
    return structuredClone(this.getState(scopeKey));
  }

  restore(scopeKey: string, state: QuestionState): void {
    this.stateByScope.set(scopeKey, state);
  }

  getAllAnswers(scopeKey: string = "global"): QuestionAnswer[] {
    const state = this.getState(scopeKey);
    const answers: QuestionAnswer[] = [];

    for (let i = 0; i < state.questions.length; i++) {
      const question = state.questions[i];
      const selectedAnswer = this.getSelectedAnswer(i, scopeKey);
      const customAnswer = this.getCustomAnswer(i, scopeKey);

      const finalAnswer = customAnswer || selectedAnswer;

      if (finalAnswer) {
        answers.push({
          question: question.question,
          answer: finalAnswer,
        });
      }
    }

    return answers;
  }
}

export const questionManager = new QuestionManager();
