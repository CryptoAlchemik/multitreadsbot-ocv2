import type { OpenCodeClientV2 } from "../client.js";

export type SessionListPage = Awaited<ReturnType<OpenCodeClientV2["session"]["list"]>>;
type SessionListClient = Pick<OpenCodeClientV2, "session">;

export async function listAllSessions(
  client: SessionListClient,
  directory?: string,
  limit = 100,
): Promise<SessionListPage["data"]> {
  const sessions: SessionListPage["data"] = [];
  let cursor: string | null | undefined;

  do {
    const result = await client.session.list({
      limit,
      ...(directory ? { directory } : {}),
      ...(cursor ? { cursor } : {}),
    });
    sessions.push(...result.data);
    cursor = result.cursor.next;
  } while (cursor);

  return sessions;
}

export async function listSessionPage(
  client: SessionListClient,
  directory: string,
  page: number,
  limit: number,
): Promise<SessionListPage> {
  let result = await client.session.list({ directory, parentID: null, limit });

  for (let currentPage = 0; currentPage < page; currentPage += 1) {
    if (!result.cursor.next) {
      return { ...result, data: [] };
    }

    result = await client.session.list({
      directory,
      parentID: null,
      limit,
      cursor: result.cursor.next,
    });
  }

  return result;
}
