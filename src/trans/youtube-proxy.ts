import { readFile } from "node:fs/promises";
import { logger } from "../utils/logger.js";
import { YoutubeDownloadError } from "./youtube-error.js";

const PROXY_PROTOCOLS = new Set(["http:", "https:", "socks4:", "socks5:", "socks5h:"]);

export interface ParsedProxyList {
  readonly proxies: string[];
  /** 1-based line numbers that were not recognized; their content is never returned. */
  readonly skippedLines: number[];
}

function isPort(value: string | undefined): boolean {
  return value !== undefined && /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;
}

/** Normalizes one line to a proxy URL, or undefined when the line is not a supported form. */
function parseLine(line: string): string | undefined {
  if (line.includes("://")) {
    try {
      const url = new URL(line);
      return PROXY_PROTOCOLS.has(url.protocol) && url.hostname && isPort(url.port) ? line : undefined;
    } catch {
      return undefined;
    }
  }
  const parts = line.split(":");
  const [host, port] = parts;
  if (!host || !isPort(port) || parts.length === 3) return undefined;
  if (parts.length === 2) return `http://${host}:${port}`;
  const [, , user, ...rest] = parts;
  const password = rest.join(":");
  return `http://${encodeURIComponent(user!)}:${encodeURIComponent(password)}@${host}:${port}`;
}

/** Parses the proxy file: `scheme://[user:pass@]host:port` or `host:port[:user:pass]`, one per line. */
export function parseYoutubeProxyList(text: string): ParsedProxyList {
  const proxies: string[] = [];
  const skippedLines: number[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const proxy = parseLine(line);
    if (!proxy) {
      skippedLines.push(index + 1);
      return;
    }
    if (!proxies.includes(proxy)) proxies.push(proxy);
  });
  return { proxies, skippedLines };
}

/** Reads the proxy file and fails closed (no direct download) when it is missing or has no usable line. */
export async function loadYoutubeProxies(file: string): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new YoutubeDownloadError("proxyConfig", "YouTube proxy file cannot be read");
  }
  const { proxies, skippedLines } = parseYoutubeProxyList(text);
  if (skippedLines.length > 0) logger.warn(`[Trans] YouTube proxy file: ignored unsupported lines ${skippedLines.join(", ")}`);
  if (proxies.length === 0) throw new YoutubeDownloadError("proxyConfig", "YouTube proxy file has no usable proxies");
  return proxies;
}

/** Round-robin start index kept in memory, so successive requests begin at different proxies. */
export class ProxyRotation {
  private cursor = 0;

  /** Every index once, starting at the next round-robin position. */
  order(count: number): number[] {
    if (count === 0) return [];
    const start = this.cursor % count;
    this.cursor += 1;
    return Array.from({ length: count }, (_, offset) => (start + offset) % count);
  }
}

/** Removes every listed proxy URL, its credentials and its host:port from text (yt-dlp may echo any of them). */
export function scrubProxySecrets(text: string, proxies: readonly string[]): string {
  return proxies.reduce((clean, proxy) => {
    const url = new URL(proxy);
    const secrets = [proxy, decodeURIComponent(url.username), decodeURIComponent(url.password), url.host];
    return secrets.filter(Boolean).reduce((inner, secret) => inner.split(secret).join("***"), clean);
  }, text);
}
