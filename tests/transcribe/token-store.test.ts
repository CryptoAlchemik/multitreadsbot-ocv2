import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetTranscriptStoreForTests,
  getTranscript,
  saveTranscript,
} from "../../src/transcribe/token-store.js";

describe("transcript token store", () => {
  beforeEach(() => {
    __resetTranscriptStoreForTests();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns a stored transcript by its token and keeps tokens short", () => {
    // Given
    const token = saveTranscript("hello world");

    // When
    const text = getTranscript(token);

    // Then
    expect(text).toBe("hello world");
    expect(token.length).toBeLessThanOrEqual(32);
  });

  it("returns null for an unknown token", () => {
    expect(getTranscript("missing")).toBeNull();
  });

  it("keeps a transcript available after 24 hours", () => {
    // Given
    const token = saveTranscript("old but usable");

    // When
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);

    // Then
    expect(getTranscript(token)).toBe("old but usable");
  });

  it("evicts the oldest transcript when the cap is reached", () => {
    // Given
    const first = saveTranscript("first");
    for (let index = 0; index < 200; index += 1) {
      saveTranscript(`item-${index}`);
    }

    // Then
    expect(getTranscript(first)).toBeNull();
  });
});
