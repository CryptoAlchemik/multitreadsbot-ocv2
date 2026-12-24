import { describe, expect, it } from "vitest";
import { parseYoutubeProxyList, ProxyRotation, scrubProxySecrets } from "../../src/trans/youtube-proxy.js";

describe("parseYoutubeProxyList", () => {
  it("accepts URL and host:port:user:pass lines, ignoring comments, blanks and duplicates", () => {
    const text = [
      "# comment",
      "",
      "socks5://tuser:tpass@192.0.2.1:1080",
      "192.0.2.2:3128:tuser:tpass",
      "socks5://tuser:tpass@192.0.2.1:1080",
      "   ",
      "192.0.2.3:3128",
    ].join("\n");
    const parsed = parseYoutubeProxyList(text);
    expect(parsed.proxies).toEqual([
      "socks5://tuser:tpass@192.0.2.1:1080",
      "http://tuser:tpass@192.0.2.2:3128",
      "http://192.0.2.3:3128",
    ]);
    expect(parsed.skippedLines).toEqual([]);
  });

  it("reports unrecognized lines by 1-based index and never includes their content", () => {
    const parsed = parseYoutubeProxyList("192.0.2.1:3128:tuser:tpass\n192.0.2.2:3128:onlytoken\nnot a proxy\n");
    expect(parsed.proxies).toEqual(["http://tuser:tpass@192.0.2.1:3128"]);
    expect(parsed.skippedLines).toEqual([2, 3]);
    expect(JSON.stringify(parsed)).not.toContain("onlytoken");
  });

  it("returns no proxies for empty input", () => {
    expect(parseYoutubeProxyList("\n# only comments\n")).toEqual({ proxies: [], skippedLines: [] });
  });
});

describe("ProxyRotation", () => {
  it("starts each request at the next proxy and tries every proxy once", () => {
    const rotation = new ProxyRotation();
    expect(rotation.order(3)).toEqual([0, 1, 2]);
    expect(rotation.order(3)).toEqual([1, 2, 0]);
    expect(rotation.order(3)).toEqual([2, 0, 1]);
    expect(rotation.order(3)).toEqual([0, 1, 2]);
  });

  it("returns an empty order for an empty list", () => {
    expect(new ProxyRotation().order(0)).toEqual([]);
  });
});

describe("scrubProxySecrets", () => {
  it("removes the proxy URL and its credentials from text", () => {
    const proxy = "http://tuser:tpass@192.0.2.1:3128";
    const scrubbed = scrubProxySecrets(`ERROR via ${proxy} and tuser:tpass`, [proxy]);
    expect(scrubbed).not.toContain("tpass");
    expect(scrubbed).not.toContain("192.0.2.1");
  });

  it("scrubs every listed proxy, not only the one in use", () => {
    const proxies = ["http://u1:p1@192.0.2.1:3128", "http://u2:p2@192.0.2.2:3128"];
    const scrubbed = scrubProxySecrets("ERROR 192.0.2.2:3128 u1:p1", proxies);
    expect(scrubbed).not.toMatch(/192\.0\.2\.2|p1/);
  });
});
