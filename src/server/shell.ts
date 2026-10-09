const SSH_ALIAS_PATTERN = /^[A-Za-z0-9._-]+$/;

export function quoteShellArg(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function assertValidSshAlias(alias: string): void {
  if (!SSH_ALIAS_PATTERN.test(alias)) {
    throw new Error(`Invalid SSH alias: ${alias}`);
  }
}

export function isValidSshAlias(alias: string): boolean {
  return SSH_ALIAS_PATTERN.test(alias);
}
