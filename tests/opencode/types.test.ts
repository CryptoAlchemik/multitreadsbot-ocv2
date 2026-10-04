import type { SessionInfo } from "@opencode/client";
import { describe, expect, it } from "vitest";
import { locationFromSession, locationParam } from "../../src/opencode/types.js";

describe("opencode/types", () => {
  it("extracts the V2 public location from a session", () => {
    const session = {
      id: "session-1",
      projectID: "project-1",
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      time: { created: 0, updated: 0 },
      location: { directory: "/home/user/project" },
    } satisfies SessionInfo;

    expect(locationFromSession(session)).toEqual({ directory: "/home/user/project" });
  });

  it("wraps a V2 location reference for API calls", () => {
    const ref = { directory: "/home/user/project", workspaceID: "workspace-1" };

    expect(locationParam(ref)).toEqual({ location: ref });
  });
});
