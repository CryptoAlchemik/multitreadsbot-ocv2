import { describe, expect, it, vi } from "vitest";
import { checkAvailability } from "../../src/opencode/availability.js";

describe("checkAvailability", () => {
  it("returns true when server.info succeeds", async () => {
    const info = vi.fn().mockResolvedValue({ version: "2.0" });

    const available = await checkAvailability({ server: { info } });

    expect(available).toBe(true);
    expect(info).toHaveBeenCalledOnce();
  });

  it("returns false when server.info throws", async () => {
    const info = vi.fn().mockRejectedValue(new Error("offline"));

    const available = await checkAvailability({ server: { info } });

    expect(available).toBe(false);
  });
});
