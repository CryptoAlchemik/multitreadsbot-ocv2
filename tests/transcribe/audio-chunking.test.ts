import { describe, expect, it } from "vitest";
import { createAudioChunkPlan } from "../../src/transcribe/audio-chunking.js";

describe("createAudioChunkPlan", () => {
  it("rejects non-positive and non-finite durations", () => {
    expect(() => createAudioChunkPlan(0)).toThrow();
    expect(() => createAudioChunkPlan(Number.NaN)).toThrow();
  });

  it("bounds plans for unreasonable durations", () => {
    expect(() => createAudioChunkPlan(570 * 20_000)).toThrow("too many chunks");
  });

  it("keeps audio through a maximum-duration boundary with five-second overlap", () => {
    expect(createAudioChunkPlan(570)).toEqual([
      { index: 0, startSeconds: 0, endSeconds: 570, durationSeconds: 570 },
    ]);
    expect(createAudioChunkPlan(571)).toEqual([
      { index: 0, startSeconds: 0, endSeconds: 570, durationSeconds: 570 },
      { index: 1, startSeconds: 565, endSeconds: 571, durationSeconds: 6 },
    ]);
  });

  it("preserves a very short final chunk in source order", () => {
    const chunks = createAudioChunkPlan(1135.5);
    expect(chunks.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds])).toEqual([
      [0, 570],
      [565, 1135],
      [1130, 1135.5],
    ]);
  });
});
