import { describe, expect, it } from "vitest";
import { formatTopicTitle, stripTopicTag } from "../../src/topic/title-format.js";

describe("topic/title-format", () => {
  it("returns the plain title when no tag is set", () => {
    expect(formatTopicTitle("  Fix bug  ")).toBe("Fix bug");
  });

  it("prefixes the title with the project tag", () => {
    expect(formatTopicTitle("Fix bug", undefined, "❤️")).toBe("❤️: Fix bug");
  });

  it("ignores a blank tag", () => {
    expect(formatTopicTitle("Fix bug", undefined, "   ")).toBe("Fix bug");
  });

  it("keeps the tag when the title is truncated", () => {
    const title = formatTopicTitle("a".repeat(300), undefined, "🔥");

    expect(title.startsWith("🔥: ")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(128);
    expect(title.endsWith("...")).toBe(true);
  });

  it("strips a known tag prefix", () => {
    expect(stripTopicTag("❤️: Fix bug", "❤️")).toBe("Fix bug");
    expect(stripTopicTag("Fix bug", "❤️")).toBe("Fix bug");
    expect(stripTopicTag("❤️: Fix bug", undefined)).toBe("❤️: Fix bug");
  });
});
