import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("node:https", () => ({ default: { get: mocked.get } }));
vi.mock("node:http", () => ({ default: { get: mocked.get } }));
vi.mock("https-proxy-agent", () => ({ HttpsProxyAgent: class {} }));
vi.mock("socks-proxy-agent", () => ({ SocksProxyAgent: class {} }));
vi.mock("../../../src/config.js", () => ({ config: { telegram: { proxyUrl: "" }, opencode: { apiUrl: "http://localhost" } } }));
vi.mock("../../../src/utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { downloadTelegramFileByUrl, MediaTooLargeError, TELEGRAM_DOWNLOAD_MAX_BYTES } from "../../../src/bot/utils/telegram-download.js";


describe("downloadTelegramFileByUrl size ceiling", () => {
  it("destroys the request when a streamed response exceeds the cap", async () => {
    const response = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, destroy: vi.fn() });
    const request = Object.assign(new EventEmitter(), {
      destroy: vi.fn((error?: Error) => { if (error) queueMicrotask(() => request.emit("error", error)); return request; }),
      setTimeout: vi.fn(),
    });
    mocked.get.mockImplementation((_url, _options, callback) => { callback(response); return request; });
    const pending = downloadTelegramFileByUrl("https://api.telegram.org/file", 0, 2);
    response.emit("data", Buffer.from("abc"));
    await expect(pending).rejects.toThrow("2 byte safety limit");
    expect(request.destroy).toHaveBeenCalledOnce();
  });

  it("accepts a streamed response exactly at the default ceiling", async () => {
    const response = new EventEmitter() as EventEmitter & { statusCode: number; headers: Record<string, string> };
    response.statusCode = 200;
    response.headers = {};
    const request = Object.assign(new EventEmitter(), { destroy: vi.fn(), setTimeout: vi.fn() });
    mocked.get.mockImplementation((_url, _options, callback) => { callback(response); return request; });
    const pending = downloadTelegramFileByUrl("https://api.telegram.org/file", 0, TELEGRAM_DOWNLOAD_MAX_BYTES);
    response.emit("data", Buffer.alloc(TELEGRAM_DOWNLOAD_MAX_BYTES));
    response.emit("end");
    await expect(pending).resolves.toHaveLength(TELEGRAM_DOWNLOAD_MAX_BYTES);
  });

  it("does not charge redirect bodies against media budget and follows after headers", async () => {
    let redirectBodyResumed = false;
    const redirect = Object.assign(new EventEmitter(), {
      statusCode: 302, headers: { location: "/next" }, destroy: vi.fn(() => {
      }), resume: vi.fn(() => { redirectBodyResumed = true; }),
    });
    const final = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, destroy: vi.fn() });
    const requests: Array<EventEmitter & { destroy: ReturnType<typeof vi.fn>; setTimeout: ReturnType<typeof vi.fn> }> = [];
    mocked.get.mockImplementation((_url, _options, callback) => {
      const req = Object.assign(new EventEmitter(), {
        destroy: vi.fn((error?: Error) => { if (error) queueMicrotask(() => req.emit("error", error)); return req; }),
        setTimeout: vi.fn(),
      });
      requests.push(req);
      const requestIndex = requests.length;
      queueMicrotask(() => {
        if (requestIndex === 1) {
          callback(redirect);
        } else {
          callback(final);
        }
        if (requestIndex !== 1) {
          final.emit("data", Buffer.from("def"));
          final.emit("end");
        }
      });
      return req;
    });

    const pending = downloadTelegramFileByUrl("https://api.telegram.org/file", 0, 3);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(await pending).toEqual(Buffer.from("def"));
    expect(redirect.destroy).toHaveBeenCalledOnce();
    expect(redirect.resume).not.toHaveBeenCalled();
    expect(redirectBodyResumed).toBe(false);
  });

  it("rejects an over-limit Content-Length before reading the response body", async () => {
    const response = Object.assign(new EventEmitter(), {
      statusCode: 200, headers: { "content-length": "6" }, destroy: vi.fn(),
    });
    const request = Object.assign(new EventEmitter(), {
      destroy: vi.fn((error?: Error) => { if (error) queueMicrotask(() => request.emit("error", error)); return request; }),
      setTimeout: vi.fn(),
    });
    mocked.get.mockImplementation((_url, _options, callback) => { queueMicrotask(() => callback(response)); return request; });

    await expect(downloadTelegramFileByUrl("https://api.telegram.org/file", 0, 5)).rejects.toBeInstanceOf(MediaTooLargeError);
    expect(request.destroy).toHaveBeenCalledOnce();
    expect(response.destroy).toHaveBeenCalledOnce();
  });
});
