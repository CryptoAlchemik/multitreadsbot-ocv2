import { describe, expect, it, vi } from "vitest";
import {
  CliproxyManagementClient,
  loadCliproxySection,
  summarizeAccounts,
} from "../../src/quotas/cliproxy.js";
import type { CliproxyAccount } from "../../src/quotas/types.js";

const BASE_URL = "http://cliproxy.test:8317";
const KEY = "test-management-key";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("summarizeAccounts", () => {
  it("groups accounts per provider and counts active, unavailable and disabled", () => {
    const files: CliproxyAccount[] = [
      { id: "a1", provider: "claude", label: "one", status: "active", success: 10, failed: 1 },
      {
        id: "a2",
        provider: "claude",
        label: "two",
        status: "error",
        unavailable: true,
        success: 2,
        failed: 5,
        status_message: "quota",
      },
      { id: "a3", provider: "claude", label: "three", disabled: true, status: "disabled" },
      { id: "b1", provider: "codex", label: "solo", status: "active", success: 3 },
    ];

    const [claude, codex] = summarizeAccounts(files);

    expect(claude).toMatchObject({
      provider: "claude",
      total: 3,
      active: 1,
      unavailable: 1,
      disabled: 1,
      success: 12,
      failed: 6,
    });
    expect(codex).toMatchObject({ provider: "codex", total: 1, active: 1, unavailable: 0 });
  });

  it("lists unavailable accounts with trimmed status message and retry time, never ids", () => {
    const longMessage = "x".repeat(200);
    const [summary] = summarizeAccounts([
      {
        id: "secret-id-123",
        provider: "gemini",
        label: "gem@example.com",
        status: "error",
        unavailable: true,
        status_message: longMessage,
        next_retry_after: "2026-10-16T12:00:00Z",
      },
    ]);

    const [account] = summary?.unavailableAccounts ?? [];
    expect(account?.label).toBe("gem@example.com");
    expect(account?.statusMessage.length).toBeLessThanOrEqual(80);
    expect(account?.nextRetryAt).toBe(Date.parse("2026-10-16T12:00:00Z"));
    expect(JSON.stringify(summary)).not.toContain("secret-id-123");
  });

  it("returns an empty list for no accounts", () => {
    expect(summarizeAccounts([])).toEqual([]);
  });
});

describe("CliproxyManagementClient", () => {
  it("sends the Bearer key to the auth-files endpoint with a timeout signal", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { files: [] }));
    const client = new CliproxyManagementClient(
      BASE_URL,
      KEY,
      fetchMock as unknown as typeof fetch,
    );

    await client.listAccounts(1_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/v0/management/auth-files`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(init.signal).toBeDefined();
  });

  it("does not retry on 401 and reports the key as rejected", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(401, { error: "unauthorized" }));
    const client = new CliproxyManagementClient(
      BASE_URL,
      KEY,
      fetchMock as unknown as typeof fetch,
    );

    const section = await loadCliproxySection(client);

    expect(section).toEqual({ status: "rejected" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not hit the network again within 60s after a rejection", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(403, {}));
    const client = new CliproxyManagementClient(
      BASE_URL,
      KEY,
      fetchMock as unknown as typeof fetch,
    );

    await expect(client.listAccounts(1_000)).rejects.toThrow();
    await expect(client.listAccounts(2_000)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("serves successful responses from cache within 60s and refetches after", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { files: [{ provider: "claude", status: "active" }] }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { files: [] }));
    const client = new CliproxyManagementClient(
      BASE_URL,
      KEY,
      fetchMock as unknown as typeof fetch,
    );

    const first = await client.listAccounts(1_000);
    const cached = await client.listAccounts(60_999);
    const refreshed = await client.listAccounts(61_000);

    expect(first).toHaveLength(1);
    expect(cached).toHaveLength(1);
    expect(refreshed).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("maps a network failure to an error section without throwing", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED"));
    const client = new CliproxyManagementClient(
      BASE_URL,
      KEY,
      fetchMock as unknown as typeof fetch,
    );

    const section = await loadCliproxySection(client);

    expect(section.status).toBe("error");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports the disabled state when no client is configured", async () => {
    expect(await loadCliproxySection(null)).toEqual({ status: "disabled" });
  });
});
