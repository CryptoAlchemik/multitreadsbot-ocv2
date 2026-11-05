import { describe, expect, it } from "vitest";
import { resolveTimezone } from "../../src/runtime/timezone.js";

describe("resolveTimezone", () => {
  it("preserves a valid Asia/Ho_Chi_Minh timezone", () => {
    expect(resolveTimezone("Asia/Ho_Chi_Minh")).toBe("Asia/Ho_Chi_Minh");
  });
});
