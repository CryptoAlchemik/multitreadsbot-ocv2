import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/session/cache-manager.js", () => ({
  getCachedSessionProjects: vi.fn(async () => []),
  __resetSessionDirectoryCacheForTests: vi.fn(),
}));

describe("project/manager server client", () => {
  it("lists projects from provided client and tags them with server id", async () => {
    const projectList = vi.fn(async () => ({
      data: [{ id: "p1", worktree: "/srv/app", name: "App", time: { updated: 1 } }],
      error: null,
    }));
    const { getProjects } = await import("../../src/project/manager.js");

    const projects = await getProjects({ project: { list: projectList } } as never, "staging");

    expect(projectList).toHaveBeenCalled();
    expect(projects).toEqual([
      { id: "p1", worktree: "/srv/app", name: "App", serverId: "staging" },
    ]);
  });
});
