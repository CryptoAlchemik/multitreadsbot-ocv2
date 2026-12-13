import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_TRANSLATE_ENDPOINT,
  GoogleTranslateError,
  translateWithGoogle,
} from "../../src/book/translate-google.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("translateWithGoogle (unofficial endpoint)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the text as a form body with client=gtx, sl=auto, tl=ru, dt=t", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([[["Привет, мир.", "Hello, world.", null, null, 10]], null, "en"]));
    vi.stubGlobal("fetch", fetchMock);

    await translateWithGoogle("Hello, world.");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(url);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(GOOGLE_TRANSLATE_ENDPOINT);
    expect(GOOGLE_TRANSLATE_ENDPOINT).toBe("https://translate.googleapis.com/translate_a/single");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ client: "gtx", sl: "auto", tl: "ru", dt: "t" });
    expect(init.method).toBe("POST");
    expect(new URLSearchParams(String(init.body)).get("q")).toBe("Hello, world.");
    expect(new Headers(init.headers).get("content-type")).toContain("application/x-www-form-urlencoded");
  });

  it("concatenates the translated segments in order", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse([
      [["Первая фраза. ", "One. "], ["Вторая фраза.", "Two."]],
      null,
      "en",
    ])));

    await expect(translateWithGoogle("One. Two.")).resolves.toBe("Первая фраза. Вторая фраза.");
  });

  it("throws a typed error on a non-200 response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("blocked", { status: 429 })));

    const error = await translateWithGoogle("text").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GoogleTranslateError);
    expect((error as GoogleTranslateError).kind).toBe("http");
    expect((error as GoogleTranslateError).status).toBe(429);
    expect((error as GoogleTranslateError).message).not.toContain("blocked");
  });

  it("throws a typed error on an unexpected response shape", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "nope" })));

    const error = await translateWithGoogle("text").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GoogleTranslateError);
    expect((error as GoogleTranslateError).kind).toBe("shape");
  });

  it("throws a typed error when the translation is empty", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse([[["  ", "x"]], null, "en"])));

    const error = await translateWithGoogle("text").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GoogleTranslateError);
    expect((error as GoogleTranslateError).kind).toBe("empty");
  });

  it("wraps a network failure in the typed error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const error = await translateWithGoogle("text").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GoogleTranslateError);
    expect((error as GoogleTranslateError).kind).toBe("network");
  });
});
