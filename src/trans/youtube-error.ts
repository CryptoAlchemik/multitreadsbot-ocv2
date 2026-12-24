import { t } from "../i18n/index.js";
import type { I18nKey } from "../i18n/en.js";

export type YoutubeErrorKind =
  | "botCheck"
  | "ageRestricted"
  | "privateOrUnavailable"
  | "geoBlocked"
  | "rateLimited"
  | "network"
  | "proxiesExhausted"
  | "proxyConfig"
  | "other";

/** Failure of a yt-dlp download. `stderr` keeps the raw yt-dlp output for logs only; never shown to users. */
export class YoutubeDownloadError extends Error {
  constructor(
    readonly kind: YoutubeErrorKind,
    message: string,
    readonly stderr = "",
    /** For proxiesExhausted: the kind of the last proxy attempt. */
    readonly lastKind?: YoutubeErrorKind,
  ) {
    super(message);
    this.name = "YoutubeDownloadError";
  }
}

// Order matters: geo-blocked texts also contain "not available", so they are checked before private/unavailable.
const STDERR_PATTERNS: ReadonlyArray<readonly [YoutubeErrorKind, RegExp]> = [
  ["botCheck", /confirm you(?:'|’)?re not a bot/i],
  ["ageRestricted", /confirm your age|age-restricted|age restricted/i],
  ["geoBlocked", /in your country/i],
  ["privateOrUnavailable", /private video|video unavailable|video is unavailable|this video is not available/i],
  ["rateLimited", /HTTP Error 429|Too Many Requests/i],
  ["network", /HTTP Error (?:403|407|5\d\d)|Unable to connect to proxy|Proxy|Connection (?:refused|reset)|timed out|Tunnel connection failed/i],
];

/** Maps raw yt-dlp stderr to a failure kind. Unknown output maps to "other". */
export function classifyYoutubeStderr(stderr: string): YoutubeErrorKind {
  return STDERR_PATTERNS.find(([, pattern]) => pattern.test(stderr))?.[0] ?? "other";
}

const USER_MESSAGE_KEY: Record<Exclude<YoutubeErrorKind, "other">, I18nKey> = {
  botCheck: "trans.youtube.error.botCheck",
  ageRestricted: "trans.youtube.error.ageRestricted",
  privateOrUnavailable: "trans.youtube.error.privateOrUnavailable",
  geoBlocked: "trans.youtube.error.geoBlocked",
  rateLimited: "trans.youtube.error.rateLimited",
  network: "trans.youtube.error.network",
  proxiesExhausted: "trans.youtube.error.proxiesExhausted",
  proxyConfig: "trans.youtube.error.proxyConfig",
};

/** Localized message for a classified YouTube failure; undefined for generic failures (caller shows the generic text). */
export function youtubeErrorUserMessage(error: unknown): string | undefined {
  if (!(error instanceof YoutubeDownloadError) || error.kind === "other") {
    return undefined;
  }
  return t(USER_MESSAGE_KEY[error.kind]);
}
