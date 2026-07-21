import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { projectListMock, cachedSessionProjectsMock } = vi.hoisted(() => ({
  projectListMock: vi.fn(),
  cachedSessionProjectsMock: vi.fn(),
}));

vi.mock("../../src/opencode/client.js", () => ({
  opencodeClient: {
    project: {
      list: projectListMock,
    },
  },
}));

vi.mock("../../src/session/cache-manager.js", () => ({
  getCachedSessionProjects: cachedSessionProjectsMock,
  __resetSessionDirectoryCacheForTests: vi.fn(),
}));

import {
  createProjectInfoFromWorktree,
  getProjectById,
  getProjectByWorktree,
  getProjects,
} from "../../src/project/manager.js";

describe("project/manager", () => {
  let tempRoot = "";

  beforeEach(() => {
    projectListMock.mockReset();
    cachedSessionProjectsMock.mockReset();
  });

  afterEach(async () => {
    if (!tempRoot) {
      return;
    }

    await rm(tempRoot, { recursive: true, force: true });
    tempRoot = "";
  });

  it("merges API projects with cached session directories", async () => {
    projectListMock.mockResolvedValueOnce({
      data: [
        { id: "p1", worktree: "D:/repo-a", name: "Repo A" },
        { id: "p2", worktree: "D:/repo-b", name: "" },
      ],
      error: null,
    });
    cachedSessionProjectsMock.mockResolvedValueOnce([
      { id: "dir_1", worktree: "D:/repo-c", name: "D:/repo-c" },
      { id: "dir_2", worktree: "D:/repo-b", name: "D:/repo-b" },
    ]);

    const projects = await getProjects();

    expect(projects).toEqual([
      { id: "p1", worktree: "D:/repo-a", name: "Repo A", serverId: "default" },
      { id: "p2", worktree: "D:/repo-b", name: "D:/repo-b", serverId: "default" },
      { id: "dir_1", worktree: "D:/repo-c", name: "D:/repo-c", serverId: "default" },
    ]);
  });

  it("throws when API returns error", async () => {
    projectListMock.mockResolvedValueOnce({
      data: null,
      error: new Error("boom"),
    });

    await expect(getProjects()).rejects.toThrow("boom");
  });

  it("keeps linked git worktrees visible", async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "opencode-projects-"));

    const mainWorktree = path.join(tempRoot, "repo-main");
    const linkedWorktree = path.join(tempRoot, "repo-feature");

    await mkdir(path.join(mainWorktree, ".git"), { recursive: true });
    await mkdir(linkedWorktree, { recursive: true });
    await writeFile(
      path.join(linkedWorktree, ".git"),
      `gitdir: ${path.join(mainWorktree, ".git", "worktrees", "feature")}`,
      "utf-8",
    );

    projectListMock.mockResolvedValueOnce({
      data: [
        { id: "main", worktree: mainWorktree, name: "Main" },
        { id: "feature", worktree: linkedWorktree, name: "Feature" },
      ],
      error: null,
    });
    cachedSessionProjectsMock.mockResolvedValueOnce([]);

    const projects = await getProjects();

    expect(projects).toEqual([
      { id: "main", worktree: mainWorktree, name: "Main", serverId: "default" },
      { id: "feature", worktree: linkedWorktree, name: "Feature", serverId: "default" },
    ]);
  });

  it("creates a virtual project for unknown worktrees", async () => {
    projectListMock.mockResolvedValueOnce({
      data: [{ id: "p1", worktree: "/repo-a", name: "Repo A" }],
      error: null,
    });
    cachedSessionProjectsMock.mockResolvedValueOnce([]);

    await expect(getProjectByWorktree("/var/opt/new-repo")).resolves.toEqual(
      createProjectInfoFromWorktree("/var/opt/new-repo"),
    );
  });

  it("looks up a project by id with the provided non-default client", async () => {
    const alternateProjectList = vi.fn().mockResolvedValue({
      data: [{ id: "alternate-project", worktree: "/alternate/repo", name: "Alternate" }],
      error: null,
    });

    const alternateClient = {
      project: { list: alternateProjectList },
    } satisfies Pick<typeof import("../../src/opencode/client.js").opencodeClient, "project">;

    await expect(getProjectById("alternate-project", alternateClient, "staging")).resolves.toEqual({
      id: "alternate-project",
      worktree: "/alternate/repo",
      name: "Alternate",
      serverId: "staging",
    });

    expect(alternateProjectList).toHaveBeenCalledOnce();
    expect(projectListMock).not.toHaveBeenCalled();
  });

  it("looks up a worktree with the provided non-default client", async () => {
    const alternateProjectList = vi.fn().mockResolvedValue({
      data: [{ id: "alternate-project", worktree: "/alternate/repo", name: "Alternate" }],
      error: null,
    });

    const alternateClient = {
      project: { list: alternateProjectList },
    } satisfies Pick<typeof import("../../src/opencode/client.js").opencodeClient, "project">;

    await expect(getProjectByWorktree("/alternate/repo", alternateClient, "staging")).resolves.toEqual({
      id: "alternate-project",
      worktree: "/alternate/repo",
      name: "Alternate",
      serverId: "staging",
    });

    expect(alternateProjectList).toHaveBeenCalledOnce();
    expect(projectListMock).not.toHaveBeenCalled();
  });
});
