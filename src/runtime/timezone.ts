/** Resolves one configured IANA timezone, falling back explicitly to UTC. */
export function resolveTimezone(value: string | undefined): string {
  const timezone = value?.trim() ?? "";
  if (!timezone) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return timezone;
  } catch (error) {
    if (error instanceof RangeError) return "UTC";
    throw error;
  }
}
