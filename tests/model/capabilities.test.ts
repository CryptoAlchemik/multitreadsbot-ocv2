import { describe, expect, it } from "vitest";
import { supportsInput, supportsAttachment } from "../../src/model/capabilities.js";
import type { OpenCodeModelCapabilities } from "../../src/opencode/models.js";

function makeCapabilities(input: string[]): OpenCodeModelCapabilities {
  return { tools: true, input, output: ["text"] };
}

describe("model/capabilities", () => {
  describe("supportsInput", () => {
    it("returns true when model supports image input", () => {
      expect(supportsInput(makeCapabilities(["text", "image"]), "image")).toBe(true);
    });

    it("returns false when model does not support image input", () => {
      expect(supportsInput(makeCapabilities(["text"]), "image")).toBe(false);
    });

    it("returns true when model supports PDF input", () => {
      expect(supportsInput(makeCapabilities(["text", "image", "pdf"]), "pdf")).toBe(true);
    });

    it("returns false when capabilities is null", () => {
      expect(supportsInput(null, "image")).toBe(false);
      expect(supportsInput(null, "pdf")).toBe(false);
      expect(supportsInput(null, "audio")).toBe(false);
      expect(supportsInput(null, "video")).toBe(false);
    });

    it("checks all input types", () => {
      const capabilities = makeCapabilities(["text", "audio", "image", "video", "pdf"]);

      expect(supportsInput(capabilities, "image")).toBe(true);
      expect(supportsInput(capabilities, "pdf")).toBe(true);
      expect(supportsInput(capabilities, "audio")).toBe(true);
      expect(supportsInput(capabilities, "video")).toBe(true);
    });
  });

  describe("supportsAttachment", () => {
    it("returns true when model supports attachments", () => {
      expect(supportsAttachment(makeCapabilities(["text", "image"]))).toBe(true);
    });

    it("returns false when model does not support attachments", () => {
      expect(supportsAttachment(makeCapabilities(["text"]))).toBe(false);
    });

    it("returns false when capabilities is null", () => {
      expect(supportsAttachment(null)).toBe(false);
    });
  });
});
