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

  it("keeps visible HTML text while stripping markup and comments", () => {
    expect(sanitizeMarkdownForTts("<p>Visible <strong>text</strong></p><!-- hidden -->")).toBe("Visible text");
  });

  it("omits script and style contents while preserving surrounding HTML text", () => {
    const html = [
      "Before",
      '<SCRIPT type="text/javascript">alert("hidden");\nrun()</SCRIPT>',
      "<style media=\"screen\">\n.secret { display: none; }\n</style>",
      "<script/>After",
    ].join("\n");

    expect(sanitizeMarkdownForTts(html)).toBe("Before\n\nAfter");
  });

  it("discards the remainder after an unclosed script tag with attributes", () => {
    expect(sanitizeMarkdownForTts('Before<script type="text/javascript">hidden <p>markup</p>\n\nAfter')).toBe("Before");
  });

  it("discards the remainder after an unclosed style tag case-insensitively", () => {
    expect(sanitizeMarkdownForTts("Before<STYLE media='screen'>.secret { display: none; }\n\nAfter")).toBe("Before");
  });

  it("discards the remainder after an unclosed inline tag with a quoted greater-than attribute", () => {
    expect(sanitizeMarkdownForTts('Before<script data-note="a > b">hidden <p>markup</p>\n\nAfter')).toBe("Before");
  });

  it("keeps text after a closed inline script in the same paragraph", () => {
    expect(sanitizeMarkdownForTts('Before<script type="text/javascript">hidden</script>After')).toBe("BeforeAfter");
  });

  it("omits hidden HTML whose opening and closing tags are in separate blocks", () => {
    const markdown = "Before\n\n<script>\n\nnever speak this\n\n</script>\n\nAfter";

    expect(sanitizeMarkdownForTts(markdown)).toBe("Before\n\nAfter");
  });

  it("does not let a stray closing tag expose a later script body", () => {
    const markdown = "</script>\n\nBefore\n\n<script>\n\nnever speak this\n\n</script>\n\nAfter";

    expect(sanitizeMarkdownForTts(markdown)).toBe("Before\n\nAfter");
  });

  it("omits hidden HTML whose tags span inline AST nodes", () => {
    const markdown = "Before <script>hidden **formatting**";

    expect(sanitizeMarkdownForTts(markdown)).toBe("Before");
  });

  it("does not treat script-like text inside an HTML comment as an opener", () => {
    const markdown = "<!-- <script> -->\n\nVisible text";

    expect(sanitizeMarkdownForTts(markdown)).toBe("Visible text");
  });
});
