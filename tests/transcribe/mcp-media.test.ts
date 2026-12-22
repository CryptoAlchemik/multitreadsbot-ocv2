import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { downloadLargeMediaWithMcp, removeDeliveredOriginal, McpDownloadTimeoutError, MAX_MCP_MEDIA_BYTES, MAX_CONFIRMED_MCP_MEDIA_BYTES } from "../../src/transcribe/mcp-media.js";

const syncPathCall = (path: string) => async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ result: JSON.stringify({ path }) }) }] });
const hasMkfifo = spawnSync("sh", ["-c", "command -v mkfifo"]).status === 0;
// /tmp can be mounted nodev on some hosts; device nodes are created under the scratch directory instead.
const deviceScratchParent = tmpdir();
const charDeviceSkipReason = (() => {
  if (spawnSync("sh", ["-c", "command -v mknod"]).status !== 0) return "mknod is not installed";
  if (process.getuid?.() !== 0) return "mknod for a character device requires root";
  const probe = spawnSync("sh", ["-c", `d=$(mktemp -d "${deviceScratchParent}/vitest-chardev-probe-XXXXXX") && mknod "$d/c" c 1 3; s=$?; rm -rf "$d"; exit $s`]);
  return probe.status === 0 ? undefined : "mknod in the scratch directory failed (EPERM or unsupported filesystem)";
})();

describe("downloadLargeMediaWithMcp", () => {
  it("preserves the server-owned artifact when consumption fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const filePath = join(directory, "media.ogg");
    await writeFile(filePath, "audio");
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          }),
          "-1",
          1,
          async () => {
            throw new Error("STT failed");
          },
          { downloadRoot: directory },
        ),
      ).rejects.toThrow("STT failed");
      await expect(readFile(filePath, "utf8")).resolves.toBe("audio");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("polls a started download to completion and preserves the server-owned file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const filePath = join(directory, "media.ogg");
    const call = vi.fn(
      async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => {
        await writeFile(filePath, "audio");
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "queued" }
                  : { state: "complete", path: filePath },
              ),
            },
          ],
        };
      },
    );
    try {
      const text = await downloadLargeMediaWithMcp(
        call,
        "-100123",
        42,
        async (path) => readFile(path, "utf8"),
        { downloadRoot: directory },
      );
      expect(text).toBe("audio");
      expect(call).toHaveBeenCalledWith(
        {
          name: "media_download_start",
          arguments: { entity: "-100123", message_id: 42 },
        },
        { signal: undefined, timeoutMs: 30_000 },
      );
      expect(call).toHaveBeenNthCalledWith(
        2,
        {
          name: "media_download_status",
          arguments: { job_id: "job-1" },
        },
        { signal: undefined, timeoutMs: 30_000 },
      );
      await expect(readFile(filePath, "utf8")).resolves.toBe("audio");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("copies bytes from the validated descriptor before exposing media to the consumer", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-swap-"));
    const filePath = join(directory, "media.ogg");
    const replacementPath = join(directory, "replacement.ogg");
    await writeFile(filePath, "trusted audio");
    await writeFile(replacementPath, "swapped audio");
    try {
      const consumed = await downloadLargeMediaWithMcp(
        async (request) => {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          };
        },
        "-1",
        45,
        async (privatePath) => {
          expect(privatePath).not.toBe(filePath);
          return readFile(privatePath, "utf8");
        },
        {
          downloadRoot: directory,
          afterSourceOpen: async () => {
            await rm(filePath);
            await writeFile(filePath, "swapped audio");
          },
        },
      );
      expect(consumed).toBe("trusted audio");
      expect(await readFile(filePath, "utf8")).toBe("swapped audio");
      expect((await readdir(directory)).sort()).toEqual(["media.ogg", "replacement.ogg"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("removes only its private copy when the consumer fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-cleanup-"));
    const filePath = join(directory, "media.ogg");
    await writeFile(filePath, "audio");
    let privatePath = "";
    let privateDirectory = "";
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          }),
          "-1",
          46,
          async (path) => {
            privatePath = path;
            privateDirectory = path.slice(0, path.lastIndexOf("/"));
            throw new Error("consumer failed");
          },
          { downloadRoot: directory },
        ),
      ).rejects.toThrow("consumer failed");
      await expect(stat(privatePath)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(privateDirectory)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(filePath, "utf8")).toBe("audio");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects MCP tool errors without invoking the consumer", async () => {
    const consume = vi.fn();
    await expect(
      downloadLargeMediaWithMcp(async () => ({ isError: true, content: [] }), "1", 2, consume, {
        downloadRoot: "/tmp",
      }),
    ).rejects.toThrow("media_download_start failed");
    expect(consume).not.toHaveBeenCalled();
  });

  it("downloads a synchronous result only after validating and privately copying its artifact", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-"));
    const filePath = join(directory, "media.ogg");
    await writeFile(filePath, "audio");
    const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ result: JSON.stringify({ path: filePath }) }) }] }));
    const consume = vi.fn(async (path: string) => {
      expect(path).not.toBe(filePath);
      return readFile(path, "utf8");
    });
    try {
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, consume, { downloadRoot: directory }, { kind: "sync" })).resolves.toBe("audio");
      expect(call).toHaveBeenCalledWith({ name: "download_media", arguments: { chat_id: "-1", message_id: 42, include_metadata: true } }, { signal: undefined, timeoutMs: 30_000 });
      expect(consume).toHaveBeenCalledOnce();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  describe("chigwell result shapes", () => {
    const withFile = async (run: (directory: string, filePath: string) => Promise<void>) => {
      const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-shape-"));
      const filePath = join(directory, "media.aac");
      await writeFile(filePath, "audio");
      try {
        await run(directory, filePath);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    };

    it("accepts plain metadata JSON in the text content with the same JSON mirrored in structuredContent", async () => {
      await withFile(async (directory, filePath) => {
        const metadata = JSON.stringify({ path: filePath, original_filename: "a.aac", size_bytes: 5, sha256: "abc" });
        const call = vi.fn(async () => ({
          content: [{ type: "text" as const, text: metadata }],
          structuredContent: { result: metadata },
        }));
        await expect(downloadLargeMediaWithMcp(call, "-1", 42, async (path) => readFile(path, "utf8"), { downloadRoot: directory }, { kind: "sync" })).resolves.toBe("audio");
      });
    });

    it("accepts a result carried only by structuredContent", async () => {
      await withFile(async (directory, filePath) => {
        const call = vi.fn(async () => ({
          content: [],
          structuredContent: { result: JSON.stringify({ path: filePath, size_bytes: 5 }) },
        }));
        await expect(downloadLargeMediaWithMcp(call, "-1", 42, async (path) => readFile(path, "utf8"), { downloadRoot: directory }, { kind: "sync" })).resolves.toBe("audio");
      });
    });

    it("still rejects plain metadata whose size disagrees with the opened file", async () => {
      await withFile(async (directory, filePath) => {
        const consume = vi.fn();
        const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ path: filePath, size_bytes: 999 }) }] }));
        await expect(downloadLargeMediaWithMcp(call, "-1", 42, consume, { downloadRoot: directory }, { kind: "sync" })).rejects.toThrow("download_media returned an invalid response");
        expect(consume).not.toHaveBeenCalled();
      });
    });

    it("rejects plain metadata that carries an error code", async () => {
      const consume = vi.fn();
      const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ path: "/x/y.aac", error_code: "download_failed" }) }] }));
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, consume, { downloadRoot: tmpdir() }, { kind: "sync" })).rejects.toThrow("download_media returned an invalid response");
      expect(consume).not.toHaveBeenCalled();
    });
  });

  it("calls chigwell with chat_id and parses its metadata JSON result", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-chigwell-"));
    const filePath = join(directory, "media.ogg");
    await writeFile(filePath, "audio");
    const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ result: JSON.stringify({ path: filePath, original_filename: "voice.ogg", size_bytes: 5, sha256: "abc" }) }) }] }));
    try {
      await expect(downloadLargeMediaWithMcp(call, "-100123", 42, async (path) => readFile(path, "utf8"), { downloadRoot: directory }, { kind: "sync" })).resolves.toBe("audio");
      expect(call).toHaveBeenCalledWith({ name: "download_media", arguments: { chat_id: "-100123", message_id: 42, include_metadata: true } }, { signal: undefined, timeoutMs: 30_000 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  describe("synchronous download timeout", () => {
    const failingCall = (error: unknown) => vi.fn(async () => { throw error; });

    it("scales the per-call timeout with the expected file size (L-49)", async () => {
      const call = vi.fn(async () => ({ isError: true, content: [{ type: "text" as const, text: "nope" }] }));
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, vi.fn(), { downloadRoot: "/tmp", expectedBytes: 77_000_000 }, { kind: "sync" })).rejects.toThrow();
      const options = (call.mock.calls[0] as unknown as [unknown, { timeoutMs: number }])[1];
      expect(options.timeoutMs).toBeGreaterThan(90_000);
      expect(options.timeoutMs).toBeLessThanOrEqual(600_000);
    });

    it("keeps the 30 s base timeout when the size is unknown", async () => {
      const call = vi.fn(async () => ({ isError: true, content: [] }));
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, vi.fn(), { downloadRoot: "/tmp" }, { kind: "sync" })).rejects.toThrow();
      expect((call.mock.calls[0] as unknown as [unknown, { timeoutMs: number }])[1].timeoutMs).toBe(30_000);
    });

    it("never exceeds the overall download deadline", async () => {
      const call = vi.fn(async () => ({ isError: true, content: [] }));
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, vi.fn(), { downloadRoot: "/tmp", expectedBytes: 900 * 1024 * 1024, deadlineMs: 60_000 }, { kind: "sync" })).rejects.toThrow();
      expect((call.mock.calls[0] as unknown as [unknown, { timeoutMs: number }])[1].timeoutMs).toBeLessThanOrEqual(60_000);
    });

    it("turns an MCP request timeout into a typed timeout error", async () => {
      const call = failingCall(new McpError(ErrorCode.RequestTimeout, "Request timed out"));
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, vi.fn(), { downloadRoot: "/tmp" }, { kind: "sync" }))
        .rejects.toBeInstanceOf(McpDownloadTimeoutError);
    });

    it("turns the server GEN-TIMEOUT result into a typed timeout error", async () => {
      const call = vi.fn(async () => ({
        isError: true,
        content: [{ type: "text" as const, text: "Telegram MCP tool timed out after 55s (code: GEN-TIMEOUT). Completion is unknown." }],
      }));
      await expect(downloadLargeMediaWithMcp(call, "-1", 42, vi.fn(), { downloadRoot: "/tmp" }, { kind: "sync" }))
        .rejects.toBeInstanceOf(McpDownloadTimeoutError);
    });
  });

  it.each([
    ["server success text", "Media downloaded to /x/y.mp4."],
    ["server error text", "file too large"],
  ])("rejects %s without treating response text as a path", async (_label, text) => {
    const root = await mkdtemp(join(tmpdir(), "adapter-media-text-"));
    const embeddedPath = join(root, "y.mp4");
    await writeFile(embeddedPath, "must not be read");
    const consume = vi.fn();
    try {
      await expect(downloadLargeMediaWithMcp(
        async () => ({ content: [{ type: "text", text }] }),
        "-1", 42, consume, { downloadRoot: root }, { kind: "sync" },
      )).rejects.toMatchObject({ name: "McpMediaServerError", code: "download_failed" });
      expect(consume).not.toHaveBeenCalled();
      await expect(readFile(embeddedPath, "utf8")).resolves.toBe("must not be read");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a synchronous response whose result is not a string", async () => {
    const consume = vi.fn();
    await expect(downloadLargeMediaWithMcp(
      async () => ({ content: [{ type: "text", text: JSON.stringify({ result: { path: "/x/y.mp4" } }) }] }),
      "-1", 42, consume, { downloadRoot: tmpdir() }, { kind: "sync" },
    )).rejects.toThrow("download_media returned an invalid response");
    expect(consume).not.toHaveBeenCalled();
  });

  it("rejects synchronous size metadata that disagrees with the opened file", async () => {
    const root = await mkdtemp(join(tmpdir(), "adapter-media-size-"));
    const filePath = join(root, "media.ogg");
    await writeFile(filePath, "audio");
    const consume = vi.fn();
    try {
      await expect(downloadLargeMediaWithMcp(
        async () => ({ content: [{ type: "text", text: JSON.stringify({ result: JSON.stringify({ path: filePath, size_bytes: 999 }) }) }] }),
        "-1", 42, consume, { downloadRoot: root }, { kind: "sync" },
      )).rejects.toThrow("download_media returned an invalid response");
      expect(consume).not.toHaveBeenCalled();
      await expect(readFile(filePath, "utf8")).resolves.toBe("audio");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a synchronous path outside the trusted root without consuming it", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-root-"));
    const outside = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-outside-"));
    const filePath = join(outside, "media.ogg");
    await writeFile(filePath, "audio");
    const consume = vi.fn();
    try {
      await expect(downloadLargeMediaWithMcp(async () => ({ content: [{ type: "text", text: JSON.stringify({ result: JSON.stringify({ path: filePath }) }) }] }), "-1", 42, consume, { downloadRoot: root }, { kind: "sync" })).rejects.toThrow("outside the trusted download root");
      expect(consume).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("does not fall back when a selected synchronous result is malformed", async () => {
    const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ result: JSON.stringify({ error_code: "download_failed" }) }) }] }));
    const consume = vi.fn();
    await expect(downloadLargeMediaWithMcp(call, "-1", 42, consume, { downloadRoot: "/tmp" }, { kind: "sync" })).rejects.toThrow("download_media returned an invalid response");
    expect(call).toHaveBeenCalledOnce();
    expect(consume).not.toHaveBeenCalled();
  });

  it("rejects confirmed large media on the synchronous adapter without calling the server", async () => {
    const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ result: JSON.stringify({ path: "/unused" }) }) }] }));
    const consume = vi.fn();
    await expect(
      downloadLargeMediaWithMcp(call, "-1", 42, consume, { downloadRoot: "/tmp", confirmedLargeMedia: true, maxMediaBytes: MAX_CONFIRMED_MCP_MEDIA_BYTES }, { kind: "sync" }),
    ).rejects.toMatchObject({ name: "ConfirmedLargeMediaUnsupportedError" });
    await expect(
      downloadLargeMediaWithMcp(vi.fn(), "-1", 42, vi.fn(), { downloadRoot: "/tmp", confirmedLargeMedia: true, maxMediaBytes: MAX_CONFIRMED_MCP_MEDIA_BYTES }, { kind: "sync" }),
    ).rejects.toThrow("Confirmed large media requires the asynchronous MCP download adapter");
    expect(call).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
  });

  it("rejects a relative synchronous path without consuming it", async () => {
    const consume = vi.fn();
    await expect(
      downloadLargeMediaWithMcp(syncPathCall("media.ogg"), "-1", 42, consume, { downloadRoot: "/tmp" }, { kind: "sync" }),
    ).rejects.toThrow("invalid path");
    expect(consume).not.toHaveBeenCalled();
  });

  it("rejects a missing synchronous file without consuming it", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-missing-"));
    const consume = vi.fn();
    try {
      await expect(
        downloadLargeMediaWithMcp(syncPathCall(join(root, "missing.ogg")), "-1", 42, consume, { downloadRoot: root }, { kind: "sync" }),
      ).rejects.toMatchObject({ code: "ENOENT" });
      expect(consume).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a synchronous directory without consuming it", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-dir-"));
    const directory = join(root, "folder");
    await mkdir(directory);
    const consume = vi.fn();
    try {
      await expect(
        downloadLargeMediaWithMcp(syncPathCall(directory), "-1", 42, consume, { downloadRoot: root }, { kind: "sync" }),
      ).rejects.toThrow("outside the trusted download root");
      expect(consume).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(charDeviceSkipReason !== undefined)("rejects an out-of-root device before opening it", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-mcp-root-"));
    const outside = await mkdtemp(join(tmpdir(), "transcribe-mcp-outside-"));
    const devicePath = join(outside, "device.ogg");
    execFileSync("mknod", [devicePath, "c", "1", "3"]);
    try {
      await expect(
        downloadLargeMediaWithMcp(syncPathCall(devicePath), "-1", 42, vi.fn(), { downloadRoot: root }, { kind: "sync" }),
      ).rejects.toThrow("outside the trusted download root");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasMkfifo)("rejects a synchronous FIFO without blocking on open", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-fifo-"));
    const fifoPath = join(root, "media.ogg");
    execFileSync("mkfifo", [fifoPath]);
    const consume = vi.fn();
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    const hang = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error("opening the FIFO blocked"));
      }, 2_000);
    });
    try {
      await expect(
        Promise.race([
          downloadLargeMediaWithMcp(syncPathCall(fifoPath), "-1", 42, consume, { downloadRoot: root }, { kind: "sync" }),
          hang,
        ]),
      ).rejects.toThrow("outside the trusted download root");
      expect(consume).not.toHaveBeenCalled();
    } finally {
      clearTimeout(timer);
      if (timedOut) await (await open(fifoPath, "w")).close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(charDeviceSkipReason !== undefined)(`rejects a synchronous character device that opens without blocking${charDeviceSkipReason ? ` (skipped: ${charDeviceSkipReason})` : ""}`, async () => {
    const root = await mkdtemp(join(deviceScratchParent, "vitest-chardev-"));
    const devicePath = join(root, "device.ogg");
    execFileSync("mknod", [devicePath, "c", "1", "3"]);
    const consume = vi.fn();
    try {
      await expect(
        downloadLargeMediaWithMcp(syncPathCall(devicePath), "-1", 42, consume, { downloadRoot: root }, { kind: "sync" }),
      ).rejects.toThrow("outside the trusted download root");
      expect(consume).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a synchronous symlink that escapes the trusted root without touching its target", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-symlink-"));
    const root = join(directory, "downloads");
    const outside = join(directory, "outside.ogg");
    await mkdir(root);
    await writeFile(outside, "keep");
    await symlink(outside, join(root, "link.ogg"));
    const consume = vi.fn();
    try {
      await expect(
        downloadLargeMediaWithMcp(syncPathCall(join(root, "link.ogg")), "-1", 42, consume, { downloadRoot: root }, { kind: "sync" }),
      ).rejects.toThrow("outside the trusted download root");
      expect(consume).not.toHaveBeenCalled();
      expect(await readFile(outside, "utf8")).toBe("keep");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects an oversized synchronous file from observed size without consuming it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-sync-oversized-"));
    const filePath = join(directory, "oversized.mp4");
    const handle = await open(filePath, "w");
    await handle.truncate(MAX_MCP_MEDIA_BYTES + 1);
    await handle.close();
    const consume = vi.fn();
    try {
      await expect(
        downloadLargeMediaWithMcp(syncPathCall(filePath), "-1", 42, consume, { downloadRoot: directory }, { kind: "sync" }),
      ).rejects.toThrow("safety limit");
      expect(consume).not.toHaveBeenCalled();
      await expect(stat(filePath)).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects invalid JSON from a synchronous download without consuming it", async () => {
    const consume = vi.fn();
    await expect(
      downloadLargeMediaWithMcp(async () => ({ content: [{ type: "text", text: "{" }] }), "-1", 42, consume, { downloadRoot: "/tmp" }, { kind: "sync" }),
    ).rejects.toThrow("MCP Telegram returned an invalid response");
    expect(consume).not.toHaveBeenCalled();
  });

  it("rejects a synchronous MCP tool error without consuming it", async () => {
    const consume = vi.fn();
    await expect(
      downloadLargeMediaWithMcp(async () => ({ isError: true, content: [{ type: "text", text: JSON.stringify({ path: "/unused" }) }] }), "-1", 42, consume, { downloadRoot: "/tmp" }, { kind: "sync" }),
    ).rejects.toThrow("download_media failed");
    expect(consume).not.toHaveBeenCalled();
  });

  it("surfaces queue_full from a structured MCP start error", async () => {
    const call = vi.fn(async () => ({
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ error_code: "queue_full" }) }],
    }));
    await expect(
      downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), { downloadRoot: "/tmp" }),
    ).rejects.toMatchObject({ code: "queue_full" });
  });

  it("surfaces typed server admission errors returned as successful tool results", async () => {
    const call = vi.fn(async () => ({
      content: [{ type: "text" as const, text: JSON.stringify({ error_code: "queue_full" }) }],
    }));
    await expect(
      downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), { downloadRoot: "/tmp" }),
    ).rejects.toMatchObject({ code: "queue_full" });
  });

  it.each([
    ["start", "invalid_input", "request is invalid"],
    ["start", "message_not_found", "not found"],
    ["start", "no_media", "no downloadable media"],
    ["start", "queue_full", "queue is full"],
    ["start", "media_too_large", "512 MiB"],
    ["start", "telegram_lookup_failed", "retry"],
    ["start", "telegram_lookup_timeout", "retry"],
    ["start", "unsafe_download_root", "unsafe"],
    ["start", "service_unavailable", "retry"],
    ["status", "invalid_job", "expired"],
    ["status", "unknown_or_expired_job", "expired"],
    ["status", "service_unavailable", "retry"],
  ] as const)(
    "maps %s server code %s without exposing its raw code",
    async (phase, errorCode, expectedMessage) => {
      for (const isError of [false, true]) {
        const call = vi.fn(
          async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => {
            const response =
              phase === "start"
                ? { error_code: errorCode }
                : request.name === "media_download_start"
                  ? { job_id: "job-1", state: "queued" }
                  : { error_code: errorCode };
            return {
              isError: isError && (phase === "start" || request.name === "media_download_status"),
              content: [{ type: "text" as const, text: JSON.stringify(response) }],
            };
          },
        );
        const rejection = downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
          downloadRoot: "/tmp",
          sleep: async () => undefined,
        });
        await expect(rejection).rejects.toMatchObject({ code: errorCode });
        await expect(rejection).rejects.toThrow(new RegExp(expectedMessage, "i"));
        await expect(rejection).rejects.not.toThrow(errorCode);
      }
    },
  );

  it.each([
    ["download_failed", "download failed"],
    ["unsafe_partial", "unsafe"],
  ] as const)("maps terminal failure %s to a safe message", async (errorCode, expectedMessage) => {
    for (const isError of [false, true]) {
      const call = vi.fn(
        async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
          isError: request.name === "media_download_status" && isError,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "queued" }
                  : isError
                    ? { error_code: errorCode }
                    : { state: "failed", error_code: errorCode },
              ),
            },
          ],
        }),
      );
      const rejection = downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
        downloadRoot: "/tmp",
        sleep: async () => undefined,
      });
      await expect(rejection).rejects.toMatchObject({ code: errorCode });
      await expect(rejection).rejects.toMatchObject({
        message: expect.stringMatching(new RegExp(expectedMessage, "i")),
      });
      await expect(rejection).rejects.not.toThrow(/\/root|stack|\.ts:\d/);
    }
  });

  it.each([
    ["queue_full", true],
    ["unknown_or_expired_job", true],
    ["not_a_server_code", false],
  ] as const)(
    "rejects %s as a malformed terminal failure (isError=%s)",
    async (errorCode, isKnown) => {
      const call = vi.fn(
        async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "queued" }
                  : { state: "failed", error_code: errorCode },
              ),
            },
          ],
        }),
      );
      await expect(
        downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
          downloadRoot: "/tmp",
          sleep: async () => undefined,
        }),
      ).rejects.toThrow("media_download_status returned an invalid response");
      expect(isKnown).toBe(errorCode !== "not_a_server_code");
    },
  );

  it.each([
    [
      "media_download_start",
      "unknown_or_expired_job",
      "media_download_start returned an invalid response",
    ],
    ["media_download_status", "queue_full", "media_download_status returned an invalid response"],
  ] as const)(
    "treats an isError %s response carrying wrong-category code %s as malformed",
    async (operation, errorCode, expectedError) => {
      const call = vi.fn(
        async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
          isError: request.name === operation,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? operation === "media_download_start"
                    ? { error_code: errorCode }
                    : { job_id: "job-1", state: "queued" }
                  : { error_code: errorCode },
              ),
            },
          ],
        }),
      );
      await expect(
        downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
          downloadRoot: "/tmp",
          sleep: async () => undefined,
        }),
      ).rejects.toThrow(expectedError);
    },
  );

  it("stops polling immediately for failed and expired jobs", async () => {
    for (const state of ["failed", "expired"] as const) {
      const calls = vi.fn(
        async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "queued" }
                  : state === "failed"
                    ? { state, error_code: "download_failed" }
                    : { error_code: "unknown_or_expired_job" },
              ),
            },
          ],
        }),
      );
      await expect(
        downloadLargeMediaWithMcp(calls, "1", 2, vi.fn(), {
          downloadRoot: "/tmp",
          sleep: async () => undefined,
        }),
      ).rejects.toMatchObject(
        state === "failed" ? { code: "download_failed" } : { code: "unknown_or_expired_job" },
      );
      expect(calls).toHaveBeenCalledTimes(2);
    }
  });

  it("does not read a path exposed before a complete status", async () => {
    const calls = vi.fn(
      async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              request.name === "media_download_start"
                ? { job_id: "job-1", state: "queued" }
                : { state: "downloading", path: "/outside/secret" },
            ),
          },
        ],
      }),
    );
    await expect(
      downloadLargeMediaWithMcp(calls, "1", 2, vi.fn(), {
        downloadRoot: "/tmp",
        sleep: async () => undefined,
        deadlineMs: 2_000,
      }),
    ).rejects.toThrow("timed out");
  });

  it("obeys cancellation while waiting for job status", async () => {
    const controller = new AbortController();
    const calls = vi.fn(async () => ({
      content: [
        { type: "text" as const, text: JSON.stringify({ job_id: "job-1", state: "queued" }) },
      ],
    }));
    await expect(
      downloadLargeMediaWithMcp(calls, "1", 2, vi.fn(), {
        downloadRoot: "/tmp",
        signal: controller.signal,
        sleep: async () => controller.abort(new Error("cancelled")),
      }),
    ).rejects.toThrow("cancelled");
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("passes the cancellation signal into a pending MCP call", async () => {
    const controller = new AbortController();
    let resolveCall:
      | ((result: {
          readonly isError: boolean;
          readonly content: readonly { readonly type: "text"; readonly text: string }[];
        }) => void)
      | undefined;
    let receivedSignal: AbortSignal | undefined;
    const call = vi.fn((_request, callOptions) => {
      receivedSignal = callOptions?.signal;
      return new Promise((resolve) => {
        resolveCall = resolve;
      });
    });
    const pending = downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
      downloadRoot: "/tmp",
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(receivedSignal).toBe(controller.signal));
    controller.abort(new Error("cancelled"));
    resolveCall?.({
      isError: false,
      content: [{ type: "text", text: JSON.stringify({ job_id: "job", state: "queued" }) }],
    });
    await expect(pending).rejects.toThrow("cancelled");
  });

  it("stops waiting when cancellation occurs during a call that ignores its signal", async () => {
    const controller = new AbortController();
    let receivedSignal: AbortSignal | undefined;
    const call = vi.fn((_request, callOptions) => {
      receivedSignal = callOptions?.signal;
      return new Promise(() => {});
    });
    const pending = downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
      downloadRoot: "/tmp",
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(receivedSignal).toBe(controller.signal));
    controller.abort(new Error("cancelled"));
    await expect(pending).rejects.toThrow("cancelled");
  });

  it("removes its abort listener after the polling timer completes", async () => {
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, "addEventListener");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const calls = vi.fn(
      async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              request.name === "media_download_start"
                ? { job_id: "job-1", state: "queued" }
                : { state: "failed" },
            ),
          },
        ],
      }),
    );
    await expect(
      downloadLargeMediaWithMcp(calls, "1", 2, vi.fn(), {
        downloadRoot: "/tmp",
        signal: controller.signal,
      }),
    ).rejects.toThrow("failed");
    expect(add).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    expect(remove).toHaveBeenCalledWith("abort", add.mock.calls[0]?.[1]);
  });

  it("caps the MCP start request at the remaining overall deadline", async () => {
    const call = vi.fn(async () => ({
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ error_code: "queue_full" }) }],
    }));
    await expect(
      downloadLargeMediaWithMcp(call, "1", 2, vi.fn(), {
        downloadRoot: "/tmp",
        deadlineMs: 75,
      }),
    ).rejects.toMatchObject({ code: "queue_full" });
    expect(call).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ timeoutMs: expect.any(Number) }),
    );
    const callOptions = call.mock.calls[0]?.[1];
    expect(callOptions?.timeoutMs).toBeGreaterThan(0);
    expect(callOptions?.timeoutMs).toBeLessThanOrEqual(75);
  });

  it("returns a controlled error for malformed JSON", async () => {
    await expect(
      downloadLargeMediaWithMcp(
        async () => ({ content: [{ type: "text", text: "{" }] }),
        "1",
        2,
        async () => "unused",
        { downloadRoot: "/tmp" },
      ),
    ).rejects.toThrow("MCP Telegram returned an invalid response");
  });

  it("rejects paths outside the trusted mcp-tg download root", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const filePath = join(directory, "media.ogg");
    await writeFile(filePath, "audio");
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          }),
          "-1",
          1,
          async () => "used",
          { downloadRoot: directory + "/trusted" },
        ),
      ).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a completed artifact that is a symlink without touching its target", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const outside = join(directory, "outside.ogg");
    const root = join(directory, "downloads");
    await mkdir(root);
    await symlink(outside, join(root, "link.ogg"));
    await writeFile(outside, "keep");
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: join(root, "link.ogg") },
                ),
              },
            ],
          }),
          "-1",
          1,
          async () => "unused",
          { downloadRoot: root },
        ),
      ).rejects.toThrow();
      expect(await readFile(outside, "utf8")).toBe("keep");
      await expect(stat(join(root, "link.ogg"))).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects hard-linked completed artifacts", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-hardlink-"));
    const filePath = join(directory, "media.ogg");
    const aliasPath = join(directory, "alias.ogg");
    await writeFile(filePath, "audio");
    await (await import("node:fs/promises")).link(filePath, aliasPath);
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          }),
          "-1",
          47,
          vi.fn(),
          { downloadRoot: directory },
        ),
      ).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a parent path that resolves outside the trusted root", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-swap-"));
    const root = join(directory, "downloads");
    const outside = join(directory, "outside");
    await mkdir(root);
    await mkdir(outside);
    const path = join(root, "media.ogg");
    await writeFile(path, "inside");
    await writeFile(join(outside, "media.ogg"), "outside");
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => {
            if (request.name === "media_download_status") {
              await rm(path);
              await rm(root, { recursive: true });
              await symlink(outside, root);
              await symlink(join(outside, "media.ogg"), join(root, "media.ogg"));
              return {
                content: [
                  {
                    type: "text" as const,
                    text: JSON.stringify({ state: "complete", path: join(root, "media.ogg") }),
                  },
                ],
              };
            }
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    request.name === "media_download_start"
                      ? { job_id: "job-1", state: "complete" }
                      : { state: "complete", path },
                  ),
                },
              ],
            };
          },
          "-1",
          43,
          async () => "consumed",
          { downloadRoot: root },
        ),
      ).rejects.toThrow();
      expect(await readFile(join(outside, "media.ogg"), "utf8")).toBe("outside");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects the trusted root itself rather than treating it as a file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    await expect(
      downloadLargeMediaWithMcp(
        async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
          content: [
            {
              type: "text",
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "complete" }
                  : { state: "complete", path: directory },
              ),
            },
          ],
        }),
        "-1",
        1,
        async () => "unused",
        { downloadRoot: directory },
      ),
    ).rejects.toThrow("outside the trusted download root");
    await rm(directory, { recursive: true, force: true });
  });

  it("rejects a trusted root configured through a symlink", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-root-link-"));
    const actualRoot = join(directory, "actual");
    const linkedRoot = join(directory, "linked");
    await mkdir(actualRoot);
    await symlink(actualRoot, linkedRoot);
    const filePath = join(actualRoot, "media.ogg");
    await writeFile(filePath, "audio");
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          }),
          "-1",
          1,
          async () => "unused",
          { downloadRoot: linkedRoot },
        ),
      ).rejects.toThrow("trusted download root is not canonical");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("does not pass through or delete media larger than the configured safety ceiling", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const filePath = join(directory, "oversized.ogg");
    const call = vi.fn(
      async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => {
        const handle = await open(filePath, "w");
        await handle.truncate(MAX_MCP_MEDIA_BYTES + 1);
        await handle.close();
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "complete" }
                  : { state: "complete", path: filePath },
              ),
            },
          ],
        };
      },
    );
    const consume = vi.fn();
    try {
      await expect(
        downloadLargeMediaWithMcp(call, "-1", 1, consume, { downloadRoot: directory }),
      ).rejects.toThrow("safety limit");
      expect(consume).not.toHaveBeenCalled();
      await expect(stat(filePath)).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("accepts a video within the MCP safety ceiling", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const filePath = join(directory, "large-video.mp4");
    try {
      const handle = await open(filePath, "w");
      await handle.truncate(MAX_MCP_MEDIA_BYTES);
      await handle.close();
      const result = await downloadLargeMediaWithMcp(
        async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
          content: [
            {
              type: "text",
              text: JSON.stringify(
                request.name === "media_download_start"
                  ? { job_id: "job-1", state: "complete" }
                  : { state: "complete", path: filePath },
              ),
            },
          ],
        }),
        "-1",
        41,
        async (path) => (await stat(path)).size,
        { downloadRoot: directory },
      );
      expect(result).toBe(MAX_MCP_MEDIA_BYTES);
      await expect(stat(filePath)).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 60_000);

  it("accepts media above the baseline only for an explicitly confirmed job", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-confirmed-"));
    const filePath = join(directory, "confirmed.mp4");
    const handle = await open(filePath, "w");
    await handle.truncate(MAX_MCP_MEDIA_BYTES + 1);
    await handle.close();
    const requests: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0][] = [];
    try {
      await downloadLargeMediaWithMcp(
        async (request) => {
          requests.push(request);
          return { content: [{ type: "text", text: JSON.stringify(request.name === "media_download_start" ? { job_id: "large-job", state: "complete" } : { state: "complete", path: filePath }) }] };
        },
        "-1",
        55,
        async (path) => (await stat(path)).size,
        { downloadRoot: directory, confirmedLargeMedia: true, maxMediaBytes: MAX_CONFIRMED_MCP_MEDIA_BYTES },
      );
      expect(requests[0]?.arguments).toEqual({ entity: "-1", message_id: 55, confirmed_large_media: true });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 15_000);

  it("rejects one byte above one GiB for a confirmed job", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-confirmed-cap-"));
    const filePath = join(directory, "too-large.mp4");
    const handle = await open(filePath, "w");
    await handle.truncate(MAX_CONFIRMED_MCP_MEDIA_BYTES + 1);
    await handle.close();
    try {
      await expect(downloadLargeMediaWithMcp(
        async (request) => ({ content: [{ type: "text", text: JSON.stringify(request.name === "media_download_start" ? { job_id: "job", state: "complete" } : { state: "complete", path: filePath }) }] }),
        "-1", 56, async () => "unused", { downloadRoot: directory, confirmedLargeMedia: true, maxMediaBytes: MAX_CONFIRMED_MCP_MEDIA_BYTES },
      )).rejects.toThrow("1 GiB");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 15_000);

  it("rejects a downloader artifact that already exceeds its actual byte cap", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-actual-cap-"));
    const filePath = join(directory, "oversized.mp4");
    await writeFile(filePath, Buffer.alloc(513));
    try {
      await expect(downloadLargeMediaWithMcp(
        async (request) => ({ content: [{ type: "text", text: JSON.stringify(request.name === "media_download_start" ? { job_id: "job", state: "complete" } : { state: "complete", path: filePath }) }] }),
        "-1", 56, async () => "unused", { downloadRoot: directory, maxMediaBytes: 512 },
      )).rejects.toThrow("512 MiB");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps confirmed requests at baseline when their requested maximum is not above baseline", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-confirmed-baseline-"));
    const filePath = join(directory, "large.mp4");
    const handle = await open(filePath, "w");
    await handle.truncate(MAX_MCP_MEDIA_BYTES + 1);
    await handle.close();
    try {
      await expect(downloadLargeMediaWithMcp(
        async (request) => ({ content: [{ type: "text", text: JSON.stringify(request.name === "media_download_start" ? { job_id: "job", state: "complete" } : { state: "complete", path: filePath }) }] }),
        "-1", 56, async () => "unused", { downloadRoot: directory, confirmedLargeMedia: true, maxMediaBytes: MAX_MCP_MEDIA_BYTES },
      )).rejects.toThrow("512 MiB");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 15_000);

  it("rejects exactly one byte over the MCP ceiling without deleting the sparse file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-test-"));
    const filePath = join(directory, "too-large.mp4");
    const handle = await open(filePath, "w");
    await handle.truncate(MAX_MCP_MEDIA_BYTES + 1);
    await handle.close();
    try {
      await expect(
        downloadLargeMediaWithMcp(
          async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  request.name === "media_download_start"
                    ? { job_id: "job-1", state: "complete" }
                    : { state: "complete", path: filePath },
                ),
              },
            ],
          }),
          "-1",
          42,
          async () => "unused",
          { downloadRoot: directory },
        ),
      ).rejects.toThrow("safety limit");
      await expect(stat(filePath)).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a growing downloader artifact that crosses the requested cap", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-growing-artifact-"));
    const artifact = join(directory, "media.bin");
    await writeFile(artifact, Buffer.alloc(1024));
    const requests = vi.fn(async (request: Parameters<Parameters<typeof downloadLargeMediaWithMcp>[0]>[0]) => ({ content: [{ type: "text" as const, text: JSON.stringify(request.name === "media_download_start" ? { job_id: "growing", state: "downloading" } : { state: "complete", path: artifact }) }] }));
    try {
      await expect(downloadLargeMediaWithMcp(requests as never, "-1", 5, async () => "consumed", {
        downloadRoot: directory, maxMediaBytes: 512, sleep: async () => {},
      })).rejects.toThrow("512 MiB");
      expect(requests).toHaveBeenCalledTimes(2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("does not let an explicit custom byte cap raise the baseline above 512 MiB", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mcp-cap-test-"));
    const path = join(directory, "media");
    await writeFile(path, Buffer.alloc(MAX_MCP_MEDIA_BYTES + 1));
    try {
      await expect(downloadLargeMediaWithMcp(
        async (request) => ({ content: [{ type: "text", text: JSON.stringify(request.name === "media_download_start" ? { job_id: "job", state: "complete" } : { state: "complete", path }) }] }),
        "-100",
        4,
        async () => "unused",
        { downloadRoot: directory, maxMediaBytes: MAX_MCP_MEDIA_BYTES + 2 },
      )).rejects.toThrow("512 MiB");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("removeDeliveredOriginal", () => {
  it("removes a regular file inside the trusted root", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-remove-root-"));
    const file = join(root, "telegram_1_2_x");
    await writeFile(file, "audio");
    try {
      await removeDeliveredOriginal(file, root);
      await expect(stat(file)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses a path outside the root and the root itself", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-remove-root-"));
    const outside = await mkdtemp(join(tmpdir(), "transcribe-remove-outside-"));
    const file = join(outside, "keep.ogg");
    await writeFile(file, "audio");
    try {
      await removeDeliveredOriginal(file, root);
      await removeDeliveredOriginal(root, root);
      await expect(stat(file)).resolves.toBeDefined();
      await expect(stat(root)).resolves.toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("does not follow a symlink out of the root", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-remove-root-"));
    const outside = await mkdtemp(join(tmpdir(), "transcribe-remove-outside-"));
    const target = join(outside, "keep.ogg");
    await writeFile(target, "audio");
    const link = join(root, "link");
    await symlink(target, link);
    try {
      await removeDeliveredOriginal(link, root);
      await expect(stat(target)).resolves.toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("onOriginalPath", () => {
  it("reports the canonical server-side original of a sync download", async () => {
    const root = await mkdtemp(join(tmpdir(), "transcribe-original-root-"));
    const file = join(root, "telegram_1_2_x");
    await writeFile(file, "audio");
    const seen: string[] = [];
    try {
      await downloadLargeMediaWithMcp(syncPathCall(file), "-1", 2, async () => "ok", { downloadRoot: root, onOriginalPath: (path) => seen.push(path) }, { kind: "sync" });
      expect(seen).toEqual([await (await import("node:fs/promises")).realpath(file)]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
