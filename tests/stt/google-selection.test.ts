import { describe, expect, it } from "vitest";
import {
  GOOGLE_STT_MODELS,
  isGoogleSttModel,
  isGoogleSttMode,
} from "../../src/stt/google-selection.js";

describe("google STT selection", () => {
  it("allows only gemini-3.5-transcribe", () => {
    expect(GOOGLE_STT_MODELS).toEqual(["gemini-3.5-transcribe"]);
    expect(isGoogleSttModel("gemini-3.5-transcribe")).toBe(true);
    expect(isGoogleSttModel("gemini-2.5-flash")).toBe(false);
    expect(isGoogleSttModel(undefined)).toBe(false);
  });

  it("accepts only verbatim and smart modes", () => {
    expect(isGoogleSttMode("verbatim")).toBe(true);
    expect(isGoogleSttMode("smart")).toBe(true);
    expect(isGoogleSttMode("loose")).toBe(false);
  });
});
