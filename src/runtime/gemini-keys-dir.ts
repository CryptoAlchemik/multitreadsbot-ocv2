import path from "node:path";

/**
 * Resolves TTS_GEMINI_KEYS_DIR. Empty input disables the key pool; relative
 * paths are anchored at the project root (the runtime app home).
 */
export function resolveGeminiKeysDir(rawValue: string, projectRoot: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "";
  }
  return path.resolve(projectRoot, trimmed);
}
