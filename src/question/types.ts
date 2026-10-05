export interface QuestionOption {
  label: string;
  description: string;
  value?: string;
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
  patternInvalid?: boolean;
  format?: "email" | "uri" | "date" | "date-time";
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
  customInputQuestionIndex: number | null;
  activeMessageId: number | null;
  messageIds: number[];
  isActive: boolean;
  requestID: string | null;
  sessionRoute: SessionRoute | null;
}
import type { SessionRoute } from "../session/route.js";
