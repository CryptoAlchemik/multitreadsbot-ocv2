import { beforeEach, describe, expect, it } from "vitest";
import { __resetSettingsForTests } from "../../src/settings/manager.js";

describe("server/scope", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("uses the default server until a scope selects another server", async () => {
    const { getCurrentServerId, setCurrentServerId } = await import("../../src/server/scope.js");

    expect(getCurrentServerId("chat:-100")).toBe("default");

    setCurrentServerId("staging", "chat:-100");

    expect(getCurrentServerId("chat:-100")).toBe("staging");
    expect(getCurrentServerId("chat:-200")).toBe("default");
  });

  it("resolves an unselected scope to the registry default server", async () => {
    const { resolveCurrentServerId } = await import("../../src/server/scope.js");
    const registry = {
      hasServer: (serverId: string) => ["default", "prod"].includes(serverId),
      getDefaultServer: () => ({ id: "prod" }),
    };

    await expect(resolveCurrentServerId("chat:-100", registry as never)).resolves.toBe("prod");
  });
});
