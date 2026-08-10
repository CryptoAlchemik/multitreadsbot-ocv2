import crypto from "node:crypto";
import { opencodeClient } from "../opencode/client.js";
import type { ProjectInfo } from "../settings/manager.js";
import { getCachedSessionProjects } from "../session/cache-manager.js";
import { logger } from "../utils/logger.js";

interface InternalProject extends ProjectInfo {
  lastUpdated: number;
}

/**
 * Create a short, deterministic hash from an input string.
 * Used to keep callback data within Telegram's 64-byte limit.
 */
function shortHash(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 12);
}

function worktreeKey(worktree: string): string {
  if (process.platform === "win32") {
    return worktree.toLowerCase();
  }

  return worktree;
}

function createVirtualProjectId(worktree: string): string {
  return shortHash(worktree);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

export function createProjectInfoFromWorktree(worktree: string, serverId = "default"): ProjectInfo {
  return {
    serverId,
    id: createVirtualProjectId(worktree),
    worktree,
    name: worktree,
  };
}

export async function getProjects(
  client: Pick<typeof opencodeClient, "project"> = opencodeClient,
  serverId = "default",
): Promise<ProjectInfo[]> {
  const { data: projects, error } = await withTimeout(
    client.project.list(),
    10000,
    `project list for ${serverId}`,
  );

  if (error || !projects) {
    throw error || new Error("No data received from server");
  }

  const apiProjects: InternalProject[] = projects.map((project) => ({
    id: project.id,
    worktree: project.worktree,
    name: project.name || project.worktree,
    lastUpdated: project.time?.updated ?? 0,
  }));

  for (const project of projects) {
    const sandboxes = Array.isArray((project as { sandboxes?: unknown[] }).sandboxes)
      ? ((project as { sandboxes?: unknown[] }).sandboxes as unknown[])
      : [];

    for (const sandbox of sandboxes) {
      if (typeof sandbox !== "string" || sandbox.trim().length === 0) {
        continue;
      }

      const normalizedSandbox = sandbox.trim();
      apiProjects.push({
        id: `${project.id}:${shortHash(normalizedSandbox)}`,
        worktree: normalizedSandbox,
        name: normalizedSandbox,
        lastUpdated: project.time?.updated ?? 0,
      });
    }
  }

  const cachedProjects = serverId === "default" ? await getCachedSessionProjects() : [];
  const mergedByWorktree = new Map<string, InternalProject>();

  for (const apiProject of apiProjects) {
    mergedByWorktree.set(worktreeKey(apiProject.worktree), apiProject);
  }

  for (const cachedProject of cachedProjects) {
    const key = worktreeKey(cachedProject.worktree);
    const existing = mergedByWorktree.get(key);

    if (existing) {
      if ((cachedProject.lastUpdated ?? 0) > existing.lastUpdated) {
        existing.lastUpdated = cachedProject.lastUpdated;
      }
      continue;
    }

    mergedByWorktree.set(key, {
      id: cachedProject.id,
      worktree: cachedProject.worktree,
      name: cachedProject.name,
      lastUpdated: cachedProject.lastUpdated ?? 0,
    });
  }

  const visibleProjects = Array.from(mergedByWorktree.values()).sort(
    (left, right) => right.lastUpdated - left.lastUpdated,
  );

  logger.debug(
    `[ProjectManager] Projects resolved: api=${projects.length}, expanded=${apiProjects.length}, cached=${cachedProjects.length}, total=${visibleProjects.length}`,
  );

  return visibleProjects.map(({ id, worktree, name }) => ({ id, worktree, name, serverId }));
}

export async function getProjectById(id: string, serverId?: string): Promise<ProjectInfo>;
export async function getProjectById(
  id: string,
  client: Pick<typeof opencodeClient, "project">,
  serverId?: string,
): Promise<ProjectInfo>;
export async function getProjectById(
  id: string,
  clientOrServerId: Pick<typeof opencodeClient, "project"> | string = opencodeClient,
  serverId = "default",
): Promise<ProjectInfo> {
  const client = typeof clientOrServerId === "string" ? opencodeClient : clientOrServerId;
  const resolvedServerId = typeof clientOrServerId === "string" ? clientOrServerId : serverId;
  const projects = await getProjects(client, resolvedServerId);
  const project = projects.find((p) => p.id === id);
  if (!project) {
    throw new Error(`Project with id ${id} not found`);
  }
  return project;
}

export async function getProjectByWorktree(worktree: string, serverId?: string): Promise<ProjectInfo>;
export async function getProjectByWorktree(
  worktree: string,
  client: Pick<typeof opencodeClient, "project">,
  serverId?: string,
): Promise<ProjectInfo>;
export async function getProjectByWorktree(
  worktree: string,
  clientOrServerId: Pick<typeof opencodeClient, "project"> | string = opencodeClient,
  serverId = "default",
): Promise<ProjectInfo> {
  const client = typeof clientOrServerId === "string" ? opencodeClient : clientOrServerId;
  const resolvedServerId = typeof clientOrServerId === "string" ? clientOrServerId : serverId;
  let projects: ProjectInfo[];
  try {
    projects = await getProjects(client, resolvedServerId);
  } catch (error) {
    logger.warn(
      `[ProjectManager] Could not load projects for ${resolvedServerId}; creating virtual project for: ${worktree}`,
      error,
    );
    return createProjectInfoFromWorktree(worktree, resolvedServerId);
  }
  const project = projects.find((p) => p.worktree === worktree);
  if (!project) {
    logger.info(
      `[ProjectManager] Worktree not found in OpenCode projects, creating virtual project for: ${worktree}`,
    );
    return createProjectInfoFromWorktree(worktree, resolvedServerId);
  }
  return project;
}
