// Removes the listed variables when they are empty or whitespace-only, so an
// empty value inherited from the launcher cannot shadow the .env file (dotenv
// never overrides an existing variable). Other variables are left untouched.
export function removeEmptyEnvVars(
  keys: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): void {
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined && value.trim() === "") {
      delete env[key];
    }
  }
}
