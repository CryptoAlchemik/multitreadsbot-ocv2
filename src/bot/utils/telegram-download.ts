import http from "node:http";
import https from "node:https";
import { URL } from "node:url";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";
import { config } from "../../config.js";
import { logger } from "../../utils/logger.js";

const TELEGRAM_DOWNLOAD_TIMEOUT_MS = 30_000;
const TELEGRAM_DOWNLOAD_MAX_REDIRECTS = 3;
export const TELEGRAM_DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024;

export class MediaTooLargeError extends Error {
  readonly name = "MediaTooLargeError";

  constructor(readonly maxBytes: number) {
    super(`Telegram media exceeds the ${maxBytes} byte safety limit`);
  }
}

let telegramDownloadAgent: https.RequestOptions["agent"] | null | undefined;

function getTelegramDownloadAgent(): https.RequestOptions["agent"] | undefined {
  if (telegramDownloadAgent !== undefined) {
    return telegramDownloadAgent || undefined;
  }

  const proxyUrl = config.telegram.proxyUrl.trim();
  if (!proxyUrl) {
    telegramDownloadAgent = null;
    return undefined;
  }

  telegramDownloadAgent = proxyUrl.startsWith("socks")
    ? new SocksProxyAgent(proxyUrl)
    : new HttpsProxyAgent(proxyUrl);

  logger.info(
    `[TelegramDownload] Using Telegram download proxy: ${proxyUrl.replace(/\/\/.*@/, "//***@")}`,
  );
  return telegramDownloadAgent;
}

export async function downloadTelegramFileByUrl(
  url: string,
  redirectDepth: number = 0,
  maxBytes = TELEGRAM_DOWNLOAD_MAX_BYTES,
): Promise<Buffer> {
  return downloadTelegramFile(url, redirectDepth, maxBytes, { consumed: 0 });
}

interface DownloadBudget {
  consumed: number;
}

async function downloadTelegramFile(
  url: string,
  redirectDepth: number,
  maxBytes: number,
  budget: DownloadBudget,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const targetUrl = new URL(url);
    const requestModule = targetUrl.protocol === "http:" ? http : https;

    const request = requestModule.get(
      targetUrl,
      { agent: getTelegramDownloadAgent() },
      (response) => {
        const statusCode = response.statusCode ?? 0;

        if (statusCode >= 300 && statusCode < 400 && response.headers.location) {
          if (redirectDepth >= TELEGRAM_DOWNLOAD_MAX_REDIRECTS) {
            response.resume();
            reject(new Error("Too many redirects while downloading Telegram file"));
            return;
          }

          const redirectUrl = new URL(response.headers.location, targetUrl).toString();
          response.destroy();
          void downloadTelegramFile(redirectUrl, redirectDepth + 1, maxBytes, budget).then(resolve).catch(reject);
          return;
        }

        if (statusCode < 200 || statusCode >= 300) {
          response.resume();
          reject(new Error(`Telegram file download failed with HTTP ${statusCode}`));
          return;
        }

        const contentLength = Number(response.headers["content-length"]);
        if (Number.isFinite(contentLength) && contentLength + budget.consumed > maxBytes) {
          request.destroy(new MediaTooLargeError(maxBytes));
          response.destroy();
          return;
        }

        const chunks: Buffer[] = [];
        let exceededLimit = false;

        response.on("data", (chunk: Buffer | string) => {
          const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          budget.consumed += bytes.length;
          if (budget.consumed > maxBytes) {
            exceededLimit = true;
            request.destroy(new MediaTooLargeError(maxBytes));
            response.destroy();
            return;
          }
          chunks.push(bytes);
        });

        response.on("end", () => {
          if (!exceededLimit) resolve(Buffer.concat(chunks));
        });

        response.on("error", reject);
      },
    );

    request.on("error", reject);
    request.setTimeout(TELEGRAM_DOWNLOAD_TIMEOUT_MS, () => {
      request.destroy(
        new Error(`Telegram file download timed out after ${TELEGRAM_DOWNLOAD_TIMEOUT_MS}ms`),
      );
    });
  });
}
