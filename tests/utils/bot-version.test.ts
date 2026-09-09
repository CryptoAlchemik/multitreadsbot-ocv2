import { describe, expect, it } from "vitest";
import { formatBotVersion } from "../../src/utils/bot-version.js";

describe("utils/bot-version", () => {
  describe("formatBotVersion", () => {
    it("returns the plain version when the branch is a release branch", () => {
      expect(formatBotVersion("0.19.1", "main")).toBe("0.19.1");
      expect(formatBotVersion("0.19.1", "master")).toBe("0.19.1");
    });

    it("returns the plain version when the branch is missing", () => {
      expect(formatBotVersion("0.19.1", null)).toBe("0.19.1");
      expect(formatBotVersion("0.19.1", undefined)).toBe("0.19.1");
    });

    it("returns the plain version when git reports a detached HEAD", () => {
      expect(formatBotVersion("0.19.1", "HEAD")).toBe("0.19.1");
    });

    it("appends the branch name for a feature branch", () => {
      expect(formatBotVersion("0.19.1", "feature/session-final-response-tts")).toBe(
        "0.19.1-feature/session-final-response-tts",
      );
    });

    it("appends the branch name for a plain dev branch", () => {
      expect(formatBotVersion("0.19.1", "dev")).toBe("0.19.1-dev");
    });
  });
});