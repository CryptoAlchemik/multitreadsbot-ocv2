import { TOPIC_NAME_MAX_LENGTH, TOPIC_NAME_TRUNCATION_SUFFIX } from "./title-constants.js";

const TOPIC_TITLE_FALLBACK = "Session";
const TOPIC_TAG_SEPARATOR = ": ";

export function formatTopicTitle(rawTitle: string, fallbackTitle?: string, tag?: string): string {
  const baseTitle = rawTitle.trim() || fallbackTitle?.trim() || TOPIC_TITLE_FALLBACK;
  const normalizedTag = tag?.trim();
  const fullTitle = normalizedTag
    ? `${normalizedTag}${TOPIC_TAG_SEPARATOR}${baseTitle}`
    : baseTitle;

  if (fullTitle.length <= TOPIC_NAME_MAX_LENGTH) {
    return fullTitle;
  }

  const allowedLength = TOPIC_NAME_MAX_LENGTH - TOPIC_NAME_TRUNCATION_SUFFIX.length;
  return `${fullTitle.slice(0, allowedLength).trimEnd()}${TOPIC_NAME_TRUNCATION_SUFFIX}`;
}

export function stripTopicTag(topicName: string, tag: string | undefined): string {
  const normalizedTag = tag?.trim();
  if (!normalizedTag) {
    return topicName;
  }

  const prefix = `${normalizedTag}${TOPIC_TAG_SEPARATOR}`;
  return topicName.startsWith(prefix) ? topicName.slice(prefix.length) : topicName;
}
