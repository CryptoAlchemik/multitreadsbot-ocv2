import type { Root, RootContent, PhrasingContent } from "mdast";
import { unified } from "unified";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";

const processor = unified().use(remarkParse).use(remarkGfm);

function inlineText(nodes: readonly PhrasingContent[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "inlineCode":
          return node.value;
        case "image":
        case "imageReference":
          return node.alt ?? "";
        case "break":
          return "\n";
        case "html":
          return node.value;
        default:
          return "children" in node ? inlineText(node.children) : "";
      }
    })
    .join("");
}

function blockText(node: RootContent): string {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return inlineText(node.children);
    case "blockquote":
      return node.children.map(blockText).filter(Boolean).join("\n");
    case "list":
      return node.children
        .map((item) => item.children.map(blockText).filter(Boolean).join("\n"))
        .filter(Boolean)
        .join("\n");
    case "code":
      return node.value;
    case "table":
      return node.children
        .map((row) => row.children.map((cell) => inlineText(cell.children)).join(" | "))
        .join("\n");
    case "html":
      return node.value;
    default:
      return "";
  }
}

export function sanitizeMarkdownForTts(markdown: string): string {
  const tree = processor.parse(markdown) as Root;
  return tree.children
    .map(blockText)
    .filter(Boolean)
    .join("\n\n")
    .replace(/[\t ]+\n/g, "\n")
    .trim();
}
