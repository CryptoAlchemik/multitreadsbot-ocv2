import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_TRANSLATE_ENDPOINT,
  GOOGLE_TRANSLATE_KEY_ENDPOINT,
  GoogleTranslateError,
  translateWithGoogle,
} from "../../src/book/translate-google.js";

const TEST_KEY = "test-google-translate-key-123";
const KEY_MODE = { mode: "key", apiKey: TEST_KEY } as const;

function officialBody(...texts: string[]): unknown {
  return { data: { translations: texts.map((translatedText) => ({ translatedText })) } };
}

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

describe("translateWithGoogle (official Cloud Translation v2, key mode)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts JSON to the official endpoint with the key in a header and not in the URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(officialBody("Привет, мир.")));
    vi.stubGlobal("fetch", fetchMock);

    const result = await translateWithGoogle("Hello, world.", KEY_MODE);

    expect(result).toBe("Привет, мир.");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://translation.googleapis.com/language/translate/v2");
    expect(GOOGLE_TRANSLATE_KEY_ENDPOINT).toBe(url);
    expect(url).not.toContain(TEST_KEY);
    expect(url).not.toContain("key=");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("x-goog-api-key")).toBe(TEST_KEY);
    expect(headers.get("content-type")).toContain("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ q: "Hello, world.", target: "ru", format: "text" });
  });

  it("does not call the free endpoint in key mode", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(officialBody("Да")));
    vi.stubGlobal("fetch", fetchMock);

    await translateWithGoogle("Yes", KEY_MODE);

    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain("translate_a/single");
  });

  it("joins translatedText values in order", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(officialBody("Первая. ", "Вторая."))));

    await expect(translateWithGoogle("One. Two.", KEY_MODE)).resolves.toBe("Первая. Вторая.");
  });

  it.each([429, 403])("maps HTTP %i to a typed error that never contains the key or the body", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(`denied for ${TEST_KEY}`, { status })));

    const error = await translateWithGoogle("text", KEY_MODE).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GoogleTranslateError);
    expect((error as GoogleTranslateError).status).toBe(status);
    expect((error as GoogleTranslateError).kind).toBe(status === 403 ? "auth" : "http");
    expect(String((error as Error).message)).not.toContain(TEST_KEY);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(TEST_KEY);
  });

  it("throws a shape error when data.translations is missing or malformed", async () => {
    for (const body of [{ data: {} }, { translations: [] }, { data: { translations: [{ translatedText: 5 }] } }]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));
      const error = await translateWithGoogle("text", KEY_MODE).catch((caught: unknown) => caught);
      expect((error as GoogleTranslateError).kind).toBe("shape");
    }
  });

  it("throws an empty error when the translated text is blank", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(officialBody("   "))));

    const error = await translateWithGoogle("text", KEY_MODE).catch((caught: unknown) => caught);
    expect((error as GoogleTranslateError).kind).toBe("empty");
  });

  it("keeps the key out of the network error and its cause", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError(`fetch failed ${TEST_KEY}`)));

    const error = await translateWithGoogle("text", KEY_MODE).catch((caught: unknown) => caught);
    expect((error as GoogleTranslateError).kind).toBe("network");
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(TEST_KEY);
  });

  it("refuses key mode without a key before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(translateWithGoogle("text", { mode: "key", apiKey: "" })).rejects.toBeInstanceOf(GoogleTranslateError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
