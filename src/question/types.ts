export interface QuestionOption {
  label: string;
  description: string;
  value?: string;
}

export type FormAnswerValue = string | number | boolean | readonly string[];

export interface FormCondition {
  key: string;
  op: "eq" | "neq";
  value: string | number | boolean;
}

export interface Question {
  question: string;
  header: string;
  options: QuestionOption[];
  multiple?: boolean;
  key?: string;
  protocol?: "value";
  type?: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
  required?: boolean;
  custom?: boolean;
  url?: string;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  placeholder?: string;
  patternInvalid?: boolean;
  format?: "email" | "uri" | "date" | "date-time";
  hidden?: boolean;
  when?: FormCondition[];
  default?: FormAnswerValue;
}

export interface QuestionAnswer {
  question: string;
  answer: string;
}

export interface QuestionState {
  questions: Question[];
  currentIndex: number;
  selectedOptions: Map<number, Set<number>>;
  customAnswers: Map<number, string>;
  formAnswers: Map<number, FormAnswerValue>;
  customInputQuestionIndex: number | null;
  activeMessageId: number | null;
  messageIds: number[];
  isActive: boolean;
  requestID: string | null;
  sessionRoute: SessionRoute | null;
  /** True when the server-side form is gone (cancelled) but the Telegram prompt is kept. */
  detached: boolean;
  topicHasLaterMessage: boolean;
}
import type { SessionRoute } from "../session/route.js";
