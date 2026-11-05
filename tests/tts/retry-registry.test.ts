import { describe, it, expect, beforeEach } from "vitest";
import {
  registerRetryOperation,
  getRetryOperation,
  claimRetryOperation,
  releaseRetryOperation,
  consumeRetryOperation,
  resetRetryRegistryForTests,
  MAX_RETRY_OPERATION_TEXT_BYTES,
  MAX_RETRY_AGGREGATE_TEXT_BYTES,
  MAX_RETRY_OPERATIONS,
  RETRY_OPERATION_TTL_MS,
  type RetryOperationParams,
} from "../../src/tts/retry-registry.js";

describe("TTS retry registry", () => {
  const baseParams: RetryOperationParams = {
    actorId: 1001,
    chatId: 2002,
    threadId: 3003,
    sourceMessageId: 4004,
    sessionRoute: { serverId: "srv1", sessionId: "ses1" },
    text: "Sample reply text for voice synthesis",
    nextChunkIndex: 0,
  };

  beforeEach(() => {
    resetRetryRegistryForTests();
  });

  it("registers an operation and generates an opaque token", () => {
    const token = registerRetryOperation(baseParams);
    expect(token).toBeTruthy();
    expect(typeof token).toBe("string");
    expect(token!.length).toBeGreaterThan(6);

    const op = getRetryOperation(token!);
    expect(op).toBeDefined();
    expect(op?.token).toBe(token);
    expect(op?.actorId).toBe(1001);
    expect(op?.chatId).toBe(2002);
    expect(op?.threadId).toBe(3003);
    expect(op?.sourceMessageId).toBe(4004);
    expect(op?.sessionRoute).toEqual({ serverId: "srv1", sessionId: "ses1" });
    expect(op?.text).toBe(baseParams.text);
    expect(op?.state).toBe("pending");
    expect(op?.nextChunkIndex).toBe(0);
  });

  it("enforces the per-operation UTF-8 byte limit", () => {
    // Exact limit
    const exactLimitText = "a".repeat(MAX_RETRY_OPERATION_TEXT_BYTES);
    const token1 = registerRetryOperation({ ...baseParams, text: exactLimitText });
    expect(token1).toBeTruthy();

    resetRetryRegistryForTests();

    // 1 byte over limit
    const overLimitText = "a".repeat(MAX_RETRY_OPERATION_TEXT_BYTES + 1);
    const token2 = registerRetryOperation({ ...baseParams, text: overLimitText });
    expect(token2).toBeNull();
  });

  it("enforces aggregate pending text limit", () => {
    const chunkSize = 16 * 1024; // 16 KiB
    const count = MAX_RETRY_AGGREGATE_TEXT_BYTES / chunkSize; // 64

    for (let i = 0; i < count; i++) {
      const token = registerRetryOperation({
        ...baseParams,
        text: "x".repeat(chunkSize),
      });
      expect(token).toBeTruthy();
    }

    // Next registration should exceed aggregate limit
    const overflowToken = registerRetryOperation({
      ...baseParams,
      text: "hello world",
    });
    expect(overflowToken).toBeNull();
  });

  it("enforces maximum operation count limit", () => {
    for (let i = 0; i < MAX_RETRY_OPERATIONS; i++) {
      const token = registerRetryOperation({
        ...baseParams,
        text: `short text ${i}`,
      });
      expect(token).toBeTruthy();
    }

    // 101st operation
    const overToken = registerRetryOperation({
      ...baseParams,
      text: "short text 101",
    });
    expect(overToken).toBeNull();
  });

  it("prunes expired operations by TTL", () => {
    const startTime = 1_000_000;
    const token = registerRetryOperation(baseParams, startTime);
    expect(token).toBeTruthy();

    // Still valid before TTL
    expect(getRetryOperation(token!, startTime + RETRY_OPERATION_TTL_MS - 1)).toBeDefined();

    // Expired at or after TTL
    expect(getRetryOperation(token!, startTime + RETRY_OPERATION_TTL_MS)).toBeUndefined();
    // Subsequent lookup confirms removal
    expect(getRetryOperation(token!, startTime + RETRY_OPERATION_TTL_MS + 1000)).toBeUndefined();
  });

  it("supports synchronous claim-before-await to prevent double retries", () => {
    const token = registerRetryOperation(baseParams);
    expect(token).toBeTruthy();

    // First claim succeeds
    const firstClaim = claimRetryOperation(token!);
    expect(firstClaim).toBeDefined();
    expect(firstClaim?.state).toBe("claimed");

    // Second claim fails immediately
    const secondClaim = claimRetryOperation(token!);
    expect(secondClaim).toBeNull();
  });

  it("allows releasing a claimed operation back to pending on failed retry chunk", () => {
    const token = registerRetryOperation(baseParams);
    expect(token).toBeTruthy();

    const claim = claimRetryOperation(token!);
    expect(claim).toBeDefined();

    // Release after failure at chunk 1
    releaseRetryOperation(token!, 1);

    const updated = getRetryOperation(token!);
    expect(updated?.state).toBe("pending");
    expect(updated?.nextChunkIndex).toBe(1);

    // Can be claimed again
    const reClaim = claimRetryOperation(token!);
    expect(reClaim).toBeDefined();
    expect(reClaim?.nextChunkIndex).toBe(1);
  });

  it("consumes an operation upon success", () => {
    const token = registerRetryOperation(baseParams);
    expect(token).toBeTruthy();

    claimRetryOperation(token!);
    consumeRetryOperation(token!);

    expect(getRetryOperation(token!)).toBeUndefined();
  });
});
