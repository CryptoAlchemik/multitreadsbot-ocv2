import type { Root, RootContent, PhrasingContent } from "mdast";
import { unified } from "unified";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";

const processor = unified().use(remarkParse).use(remarkGfm);

function inlineText(nodes: readonly PhrasingContent[]): string {
  return nodes
    .map((node): string => {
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
          return sanitizeHtmlText(node.value);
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
      return sanitizeHtmlText(node.value);
    default:
      return "";
  }
}

function sanitizeHtmlText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|style)\b[^>]*\/\s*>/gi, "")
    .replace(/<[^>]*>/g, "");
}

export function sanitizeMarkdownForTts(markdown: string): string {
  const source = sanitizeHiddenHtml(markdown);
  const tree = processor.parse(source) as Root;
  return tree.children
    .map(blockText)
    .filter(Boolean)
    .join("\n\n")
    .replace(/[\t ]+\n/g, "\n")
    .trim();
}

function sanitizeHiddenHtml(markdown: string): string {
  const tags = /<!--([\s\S]*?)-->|<\/?(script|style)\b(?:"[^"]*"|'[^']*'|[^'">])*?>/gi;
  let result = "";
  let offset = 0;
  let hiddenTag: string | undefined;
  for (const match of markdown.matchAll(tags)) {
    const index = match.index;
    if (index === undefined) continue;
    if (match[1] !== undefined) {
      if (!hiddenTag) result += markdown.slice(offset, index);
      offset = index + match[0].length;
      continue;
    }
    result += hiddenTag ? "" : markdown.slice(offset, index);
    const token = match[0];
    const closing = /^<\//.test(token);
    const selfClosing = /\/\s*>$/.test(token);
    const name = match[2]?.toLowerCase();
    if (hiddenTag === name && closing) hiddenTag = undefined;
    else if (!hiddenTag && !closing && !selfClosing && (name === "script" || name === "style")) hiddenTag = name;
    offset = index + token.length;
  }
  return result + (hiddenTag ? "" : markdown.slice(offset));
}
