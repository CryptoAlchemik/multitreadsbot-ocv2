import { normalizeTitle, truncateCodePoints } from "./text-utils.js";

export const TOPIC_NAME_MAX_CODE_POINTS = 128;
const TOPIC_PREFIX = "🔊 ";
const AUTHOR_MAX_CODE_POINTS = 60;
const AUTHOR_SEPARATOR = " - ";
const ELLIPSIS = "…";

/**
 * Forum topic name: "🔊 <Author> - <Title>", or "🔊 <Title>" when there is no author.
 * The whole name is capped at 128 code points including the prefix. The author is cut
 * to 60 code points first; the title is then cut to whatever budget remains.
 */
export function buildTopicName(title: string, author?: string): string {
  const budget = TOPIC_NAME_MAX_CODE_POINTS - Array.from(TOPIC_PREFIX).length;
  const cleanTitle = normalizeTitle(title, TOPIC_NAME_MAX_CODE_POINTS);
  const cleanAuthor = author
    ? truncateCodePoints(
        normalizeTitle(author, TOPIC_NAME_MAX_CODE_POINTS),
        AUTHOR_MAX_CODE_POINTS,
        ELLIPSIS,
      )
    : "";

  if (!cleanAuthor) {
    return TOPIC_PREFIX + truncateCodePoints(cleanTitle, budget, ELLIPSIS);
  }

  const titleBudget =
    budget - Array.from(cleanAuthor).length - Array.from(AUTHOR_SEPARATOR).length;
  return (
    TOPIC_PREFIX +
    cleanAuthor +
    AUTHOR_SEPARATOR +
    truncateCodePoints(cleanTitle, titleBudget, ELLIPSIS)
  );
}
