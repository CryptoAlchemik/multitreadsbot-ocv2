import { describe, expect, it } from "vitest";
import { sanitizeMarkdownForTts } from "../../../src/bot/utils/tts-markdown-sanitizer.js";

describe("sanitizeMarkdownForTts", () => {
  it("removes Markdown formatting while keeping spoken content", () => {
    const markdown = [
      "# Heading **bold** and *italic* ~~gone~~",
      "[label](https://example.com) ![alt](image.png)",
      "```ts\nconst value = `hello`;\n```\n\nAnd `inline`",
      "> quote\n> second line",
      "- item one\n1. item two",
      "| Name | Value |\n| --- | --- |\n| 中文 | two |",
      String.raw`Escaped \*stars\* https://plain.example/path`,
    ].join("\n\n");

    expect(sanitizeMarkdownForTts(markdown)).toBe(
      "Heading bold and italic gone\n\nlabel alt\n\nconst value = `hello`;\n\nAnd inline\n\nquote\nsecond line\n\nitem one\n\nitem two\n\nName | Value\n中文 | two\n\nEscaped *stars* https://plain.example/path",
    );
  });

  it("returns empty text for formatting-only input", () => {
    expect(sanitizeMarkdownForTts("# \n---\n***")).toBe("");
  });
});
