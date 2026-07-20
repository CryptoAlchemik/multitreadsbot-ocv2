import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getCachedSessionProjects: vi.fn(),
}));

vi.mock("../../src/session/cache-manager.js", () => ({
  getCachedSessionProjects: mocked.getCachedSessionProjects,
  __resetSessionDirectoryCacheForTests: vi.fn(),
}));

describe("project/manager server client", () => {
  beforeEach(() => {
    mocked.getCachedSessionProjects.mockReset();
    mocked.getCachedSessionProjects.mockResolvedValue([]);
  });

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

  it("does not merge default session cache projects into a non-default server list", async () => {
    const projectList = vi.fn(async () => ({
      data: [{ id: "p1", worktree: "/srv/app", name: "App", time: { updated: 1 } }],
      error: null,
    }));
    mocked.getCachedSessionProjects.mockResolvedValue([
      { id: "default-cache", worktree: "/default-only", name: "Default", lastUpdated: 2 },
    ]);
    const { getProjects } = await import("../../src/project/manager.js");

    const projects = await getProjects({ project: { list: projectList } } as never, "staging");

    expect(projects).toEqual([
      { id: "p1", worktree: "/srv/app", name: "App", serverId: "staging" },
    ]);
    expect(mocked.getCachedSessionProjects).not.toHaveBeenCalled();
  });
});
