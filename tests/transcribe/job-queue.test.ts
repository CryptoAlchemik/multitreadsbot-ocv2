import { describe, expect, it, vi } from "vitest";
import { FifoSlotQueue } from "../../src/transcribe/job-queue.js";

describe("FifoSlotQueue", () => {
  it("admits one holder at a time in arrival order and reports positions", async () => {
    const queue = new FifoSlotQueue();
    const first = await queue.acquire();
    const secondPositions: Array<[number, number]> = [];
    const thirdPositions: Array<[number, number]> = [];
    const order: string[] = [];

    const second = queue.acquire((position, total) => secondPositions.push([position, total])).then((release) => {
      order.push("second");
      return release;
    });
    const third = queue.acquire((position, total) => thirdPositions.push([position, total])).then((release) => {
      order.push("third");
      return release;
    });
    await Promise.resolve();

    expect(secondPositions.at(-1)).toEqual([2, 3]);
    expect(thirdPositions.at(-1)).toEqual([3, 3]);

    first();
    const secondRelease = await second;
    expect(order).toEqual(["second"]);
    expect(thirdPositions.at(-1)).toEqual([2, 2]);

    secondRelease();
    (await third)();
    expect(order).toEqual(["second", "third"]);
  });

  it("ignores a double release", async () => {
    const queue = new FifoSlotQueue();
    const release = await queue.acquire();
    release();
    release();
    const next = await queue.acquire();
    const waiting = vi.fn();
    void queue.acquire(waiting);
    await Promise.resolve();
    expect(waiting).toHaveBeenCalledWith(2, 2);
    next();
  });

  it("drops an aborted waiter without blocking the queue", async () => {
    const queue = new FifoSlotQueue();
    const first = await queue.acquire();
    const controller = new AbortController();
    const aborted = queue.acquire(undefined, controller.signal);
    const abortedResult = expect(aborted).rejects.toThrow();
    const third = queue.acquire();
    controller.abort();
    await abortedResult;
    first();
    (await third)();
  });
});
