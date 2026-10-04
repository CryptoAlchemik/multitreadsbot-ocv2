import { describe, expect, it, vi } from "vitest";
import { listAllSessions, listSessionPage } from "../../../src/opencode/session/sessions.js";

describe("listSessionPage", () => {
  it("uses the next cursor to load a later page", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "first" }], cursor: { next: "cursor-2" } })
      .mockResolvedValueOnce({ data: [{ id: "second" }], cursor: { next: null } });

    const page = await listSessionPage({ session: { list } }, "/repo", 1, 20);

    expect(page.data).toEqual([{ id: "second" }]);
    expect(page.cursor.next).toBeNull();
    expect(list).toHaveBeenNthCalledWith(1, {
      directory: "/repo",
      parentID: null,
      limit: 20,
    });
    expect(list).toHaveBeenNthCalledWith(2, {
      directory: "/repo",
      parentID: null,
      limit: 20,
      cursor: "cursor-2",
    });
  });

  it("collects all cursored session results", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: "first" }], cursor: { next: "cursor-2" } })
      .mockResolvedValueOnce({ data: [{ id: "second" }], cursor: { next: null } });

    const sessions = await listAllSessions({ session: { list } }, "/repo", 50);

    expect(sessions).toEqual([{ id: "first" }, { id: "second" }]);
    expect(list).toHaveBeenNthCalledWith(1, { directory: "/repo", limit: 50 });
    expect(list).toHaveBeenNthCalledWith(2, { directory: "/repo", limit: 50, cursor: "cursor-2" });
  });
});
