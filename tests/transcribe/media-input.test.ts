import { describe, expect, it } from "vitest";
import { getTranscribeMediaInput } from "../../src/transcribe/media-input.js";

describe("getTranscribeMediaInput filename normalization", () => {
  it("uses the final component for POSIX and Windows separators before sanitizing", () => {
    for (const filename of ["folder/audio sample.mp3", "folder\\audio sample.mp3"]) {
      const result = getTranscribeMediaInput({
        message: { audio: { file_id: "id", file_name: filename } },
      } as never);
      expect(result?.filename).toBe("audio sample.mp3");
    }
  });
});
