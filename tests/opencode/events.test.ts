import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenCodeClient, V2Event, V2EventServerConnected } from "@opencode/client";
import {
  stopEventListening,
  subscribeToServerEvents,
  subscribeToEvents,
  unsubscribeFromServerEvents,
} from "../../src/opencode/events.js";

const mocked = vi.hoisted(() => ({
  getClientForServer: vi.fn(),
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServer,
}));

function sessionIdle(
  sessionID: string,
  directory: string,
  aggregateID: string,
  seq: number,
): Extract<V2Event, { readonly type: "session.idle" }> {
  return {
    id: `${aggregateID}:${seq}`,
    created: 1,
    type: "session.idle",
    durable: { aggregateID, seq, version: 1 },
    location: { directory },
    data: { sessionID },
  };
}

function serverConnected(): V2EventServerConnected {
  return { id: "connected", created: 1, type: "server.connected", data: {} };
}

function stream(events: readonly V2Event[]): AsyncIterable<V2Event> {
  return (async function* (): AsyncGenerator<V2Event> {
    yield* events;
  })();
}

function pendingStream(signal: AbortSignal): AsyncIterable<V2Event> {
  return (async function* (): AsyncGenerator<V2Event> {
    await new Promise<void>((resolve) => signal.addEventListener("abort", resolve, { once: true }));
  })();
}

function clientWith(subscribe: () => AsyncIterable<V2Event>): Pick<OpenCodeClient, "event"> {
  return { event: { subscribe } };
}

describe("opencode/events", () => {
  afterEach(() => {
    stopEventListening();
  });

  it("delivers a durable aggregate sequence only once", async () => {
    // Given: a global stream that repeats a durable event
    const subscribe = vi.fn(() => stream([sessionIdle("s1", "/repo/a", "session:s1", 4), sessionIdle("s1", "/repo/a", "session:s1", 4)]));
    const client = clientWith(subscribe);
    const controller = new AbortController();
    const onEvent = vi.fn();

    // When: the global subscriber consumes the stream
    const loop = subscribeToEvents(client, onEvent, controller.signal);
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledTimes(1));
    controller.abort();
    await loop;

    // Then: only the first sequence is delivered
    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it("delivers only events for the supplied location", async () => {
    // Given: a global stream with events for two locations
    const events = [
      sessionIdle("a", "/repo/a", "session:a", 1),
      sessionIdle("b", "/repo/b", "session:b", 1),
    ];
    const client = clientWith(() => stream(events));
    const controller = new AbortController();
    const received: V2Event[] = [];

    // When: the consumer filters the global stream for its location
    const loop = subscribeToEvents(
      client,
      (event) => {
        if (event.location?.directory === "/repo/a") {
          received.push(event);
        }
      },
      controller.signal,
    );
    await vi.waitFor(() => expect(received).toHaveLength(1));
    controller.abort();
    await loop;

    // Then: the session lane only receives its own location
    expect(received[0]?.data.sessionID).toBe("a");
  });

  it("reconnects after a stream failure and stops retrying when cancelled", async () => {
    // Given: a failed connection followed by a blocking connection
    const controller = new AbortController();
    const subscribe = vi
      .fn<() => AsyncIterable<V2Event>>()
      .mockImplementationOnce(() => {
        throw new Error("stream failed");
      })
      .mockImplementationOnce(() => pendingStream(controller.signal));
    const client = clientWith(subscribe);

    // When: the loop reconnects and is then cancelled
    const loop = subscribeToEvents(client, () => undefined, controller.signal);
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2), { timeout: 1_500 });
    controller.abort();
    await loop;

    // Then: cancellation ends the loop without a further reconnect
    expect(subscribe).toHaveBeenCalledTimes(2);
  });

  it("delivers server.connected so consumers can restore state", async () => {
    // Given: a server reconnect marker has no location
    const controller = new AbortController();
    const client = clientWith(() => stream([serverConnected()]));
    const onEvent = vi.fn(() => controller.abort());

    // When: the global subscriber receives the reconnect marker
    await subscribeToEvents(client, onEvent, controller.signal);

    // Then: the consumer can invoke its state restoration path
    expect(onEvent).toHaveBeenCalledWith(serverConnected());
  });

  it("routes location-less session events by the last known session directory", async () => {
    // Given: a session emitted a located event, then a completion event without location
    const located = sessionIdle("s1", "/repo/a", "session:s1", 1);
    const locationless = {
      id: "succeeded",
      created: 2,
      type: "session.execution.succeeded",
      durable: { aggregateID: "session:s1", seq: 2, version: 1 },
      data: { sessionID: "s1" },
    } as unknown as V2Event;
    const controller = new AbortController();
    mocked.getClientForServer.mockResolvedValue({
      client: clientWith(() => stream([located, locationless])),
    });
    const callbackA = vi.fn();
    const callbackB = vi.fn();

    // When: both directories subscribe and the stream is consumed
    await subscribeToServerEvents("routing", "/repo/a", callbackA);
    await subscribeToServerEvents("routing", "/repo/b", callbackB);
    await vi.waitFor(() => expect(callbackA).toHaveBeenCalledTimes(2));
    controller.abort();

    // Then: only the owning directory receives the location-less event
    expect(callbackA).toHaveBeenLastCalledWith(locationless);
    expect(callbackB).not.toHaveBeenCalled();

    unsubscribeFromServerEvents("routing", "/repo/a", callbackA);
    unsubscribeFromServerEvents("routing", "/repo/b", callbackB);
  });

  it("falls back to all subscribers for a location-less event of an unknown session", async () => {
    // Given: a completion event without location for a session never seen before
    const locationless = {
      id: "succeeded",
      created: 2,
      type: "session.execution.succeeded",
      durable: { aggregateID: "session:s9", seq: 2, version: 1 },
      data: { sessionID: "s9" },
    } as unknown as V2Event;
    mocked.getClientForServer.mockResolvedValue({ client: clientWith(() => stream([locationless])) });
    const callbackA = vi.fn();
    const callbackB = vi.fn();

    // When: both directories are subscribed
    await subscribeToServerEvents("fallback", "/repo/a", callbackA);
    await subscribeToServerEvents("fallback", "/repo/b", callbackB);
    await vi.waitFor(() => expect(callbackA).toHaveBeenCalledTimes(1));

    // Then: every subscriber gets the event so no completion is lost
    expect(callbackB).toHaveBeenCalledWith(locationless);

    unsubscribeFromServerEvents("fallback", "/repo/a", callbackA);
    unsubscribeFromServerEvents("fallback", "/repo/b", callbackB);
  });

  it("uses one global stream for multiple locations on the same server", async () => {
    // Given: two forum lanes routed through one server
    const controller = new AbortController();
    const subscribe = vi.fn(() => pendingStream(controller.signal));
    mocked.getClientForServer.mockResolvedValue({ client: clientWith(subscribe) });
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();

    // When: both locations subscribe
    await subscribeToServerEvents("staging", "/repo/a", firstCallback);
    await subscribeToServerEvents("staging", "/repo/b", secondCallback);
    await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1));

    // Then: the server owns one global subscription, not one per directory
    expect(mocked.getClientForServer).toHaveBeenCalledTimes(1);

    unsubscribeFromServerEvents("staging", "/repo/a", firstCallback);
    unsubscribeFromServerEvents("staging", "/repo/b", secondCallback);
  });
});
