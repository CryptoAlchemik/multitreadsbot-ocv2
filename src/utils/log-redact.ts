/**
 * Reduces an unknown thrown value to log-safe metadata. Error messages, stacks and raw values can carry
 * URLs, headers or keys (for example a query-string key), so only the error name and an HTTP status are kept.
 */
export function redactErrorForLog(value: unknown): { name: string; status?: number } | string {
  if (value instanceof Error) {
    const status = (value as { status?: unknown }).status;
    return typeof status === "number" ? { name: value.name, status } : { name: value.name };
  }
  if (value === undefined) return "unknown";
  return typeof value;
}
