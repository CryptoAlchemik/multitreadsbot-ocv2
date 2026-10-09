import { describe, expect, it } from "vitest";
import { removeEmptyEnvVars } from "../../src/runtime/env.js";

describe("runtime/env", () => {
  it("removes empty and whitespace-only variables listed in the key list", () => {
    // Given: listed credentials that are empty or whitespace-only
    const env: NodeJS.ProcessEnv = {
      OPENCODE_SERVER_PASSWORD: "",
      OPENCODE_SERVER_USERNAME: "   ",
      TELEGRAM_BOT_TOKEN: "token",
    };

    // When: the listed variables are cleaned up
    removeEmptyEnvVars(["OPENCODE_SERVER_PASSWORD", "OPENCODE_SERVER_USERNAME", "TELEGRAM_BOT_TOKEN"], env);

    // Then: empty listed variables are removed and non-empty values are kept untrimmed
    expect(env).toEqual({ TELEGRAM_BOT_TOKEN: "token" });
  });

  it("keeps non-empty listed values without trimming them", () => {
    // Given: a listed variable with surrounding spaces
    const env: NodeJS.ProcessEnv = { OPENCODE_API_URL: " http://localhost:4097 " };

    // When: cleanup runs for that key
    removeEmptyEnvVars(["OPENCODE_API_URL"], env);

    // Then: the value is unchanged
    expect(env).toEqual({ OPENCODE_API_URL: " http://localhost:4097 " });
  });

  it("leaves empty variables that are not in the key list untouched", () => {
    // Given: empty variables that are not credentials
    const env: NodeJS.ProcessEnv = { NO_COLOR: "", HTTP_PROXY: "", PDF_MODEL: "  " };

    // When: cleanup runs with a key list that does not name them
    removeEmptyEnvVars(["OPENCODE_SERVER_PASSWORD"], env);

    // Then: they are preserved
    expect(env).toEqual({ NO_COLOR: "", HTTP_PROXY: "", PDF_MODEL: "  " });
  });
});
