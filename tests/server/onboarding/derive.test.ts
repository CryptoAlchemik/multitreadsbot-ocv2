import { describe, expect, test } from "vitest";
import {
  createServerConfigFromDefaults,
  deriveServerOnboardingDefaults,
  parseServerIp,
} from "../../../src/server/onboarding/derive.js";

describe("server onboarding derivation", () => {
  test("parses IPv4 addresses and rejects invalid input", () => {
    expect(parseServerIp("203.0.113.10")).toBe("203.0.113.10");
    expect(parseServerIp(" 203.0.113.10 ")).toBe("203.0.113.10");
    expect(parseServerIp("999.0.113.10")).toBeNull();
    expect(parseServerIp("example.com")).toBeNull();
  });

  test("derives stable config defaults from an IP address", () => {
    const defaults = deriveServerOnboardingDefaults({ ip: "203.0.113.10" });

    expect(defaults).toEqual({
      ip: "203.0.113.10",
      serverId: "server-203-0-113-10",
      serverName: "OpenCode 203.0.113.10",
      sshAlias: "opencode-203-0-113-10",
      apiUrl: "http://127.0.0.1:14410",
      fallbackUrl: "https://203.0.113.10:4443",
      localPort: 14410,
      passwordEnv: "OPENCODE_SERVER_SERVER_203_0_113_10_PASSWORD",
      stackScript: "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
    });
  });

  test("rejects SSH aliases outside the safe character set", () => {
    expect(() => deriveServerOnboardingDefaults({ ip: "203.0.113.10", alias: "a;id" })).toThrow(
      "Invalid SSH alias: a;id",
    );
  });

  test("allows explicit server id and name overrides", () => {
    const defaults = deriveServerOnboardingDefaults({
      ip: "203.0.113.10",
      serverId: "prod-eu-1",
      serverName: "Prod EU 1",
    });

    expect(defaults.serverId).toBe("prod-eu-1");
    expect(defaults.serverName).toBe("Prod EU 1");
    expect(defaults.passwordEnv).toBe("OPENCODE_SERVER_PROD_EU_1_PASSWORD");
  });

  test("creates a server registry config without SSH key material", () => {
    const config = createServerConfigFromDefaults(
      deriveServerOnboardingDefaults({ ip: "203.0.113.10" }),
    );

    expect(config).toEqual({
      id: "server-203-0-113-10",
      name: "OpenCode 203.0.113.10",
      enabled: true,
      api: {
        url: "http://127.0.0.1:14410",
        fallbackUrl: "https://203.0.113.10:4443",
        tlsCaFile: "/etc/opencode/tls/server-203-0-113-10-ca.crt",
        username: "opencode",
        passwordEnv: "OPENCODE_SERVER_SERVER_203_0_113_10_PASSWORD",
      },
      management: {
        mode: "stack",
        sshAlias: "opencode-203-0-113-10",
        stackScript: "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
        statusFormat: "json",
      },
      policy: {
        requiresConfirmation: true,
        protectedActions: ["prompt", "stop", "restart", "service"],
      },
    });
    expect(JSON.stringify(config)).not.toContain("fake-key");
  });

  test("allows explicit tunnel port override", () => {
    const defaults = deriveServerOnboardingDefaults({ ip: "89.167.23.99", alias: "her", localPort: 14417 });

    expect(defaults.apiUrl).toBe("http://127.0.0.1:14417");
    expect(defaults.fallbackUrl).toBe("https://89.167.23.99:4443");
    expect(defaults.localPort).toBe(14417);
  });
});
