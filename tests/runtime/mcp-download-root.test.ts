import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveMcpDownloadRoot } from "../../src/runtime/mcp-download-root.js";

describe("resolveMcpDownloadRoot", () => {
  let root: string;

  afterEach(() => {
    if (root) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("accepts an existing canonical directory", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-download-root-"));

    expect(resolveMcpDownloadRoot(root)).toBe(root);
  });

  it("rejects a symlinked directory", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-download-root-"));
    const target = path.join(root, "target");
    const link = path.join(root, "link");
    fs.mkdirSync(target);
    fs.symlinkSync(target, link, "dir");

    expect(() => resolveMcpDownloadRoot(link)).toThrow(
      "MCP_TELEGRAM_DOWNLOAD_ROOT must be a canonical directory without symlinks",
    );
  });
});
