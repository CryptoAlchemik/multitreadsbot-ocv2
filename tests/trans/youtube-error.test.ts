import { describe, expect, it } from "vitest";
import { t } from "../../src/i18n/index.js";
import { classifyYoutubeStderr, YoutubeDownloadError, youtubeErrorUserMessage } from "../../src/trans/youtube-error.js";

describe("classifyYoutubeStderr", () => {
  it.each([
    ["ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot.", "botCheck"],
    ["ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you’re not a bot. This helps protect our community.", "botCheck"],
    ["ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm your age. This video may be inappropriate", "ageRestricted"],
    ["ERROR: [youtube] jNQXAC9IVRw: Video is age-restricted", "ageRestricted"],
    ["ERROR: [youtube] jNQXAC9IVRw: Private video. Sign in if you've been granted access", "privateOrUnavailable"],
    ["ERROR: [youtube] jNQXAC9IVRw: Video unavailable", "privateOrUnavailable"],
    ["ERROR: [youtube] jNQXAC9IVRw: This video is not available", "privateOrUnavailable"],
    ["ERROR: [youtube] jNQXAC9IVRw: The uploader has not made this video available in your country", "geoBlocked"],
    ["ERROR: [youtube] jNQXAC9IVRw: The uploader has blocked it in your country", "geoBlocked"],
    ["ERROR: unable to download video data: HTTP Error 429: Too Many Requests", "rateLimited"],
    ["ERROR: Unable to download webpage: HTTP Error 407: Proxy Authentication Required", "network"],
    ["ERROR: unable to download video data: HTTP Error 503: Service Unavailable", "network"],
    ["ERROR: Unable to connect to proxy", "network"],
    ["ERROR: [Errno 111] Connection refused", "network"],
    ["ERROR: [youtube] jNQXAC9IVRw: Requested format is not available", "other"],
    ["", "other"],
  ] as const)("classifies %s as %s", (stderr, kind) => {
    expect(classifyYoutubeStderr(stderr)).toBe(kind);
  });
});

describe("youtubeErrorUserMessage", () => {
  it("returns the localized bot-check message and never the raw stderr", () => {
    const error = new YoutubeDownloadError("botCheck", "ERROR: Sign in to confirm you're not a bot. https://host/?token=secret");
    const message = youtubeErrorUserMessage(error);
    expect(message).toBe(t("trans.youtube.error.botCheck"));
    expect(message).not.toContain("token=secret");
    expect(t("trans.youtube.error.botCheck", undefined, "ru")).toMatch(/cookie|куки/i);
  });

  it("returns undefined for generic failures and non-YouTube errors", () => {
    expect(youtubeErrorUserMessage(new YoutubeDownloadError("other", "x"))).toBeUndefined();
    expect(youtubeErrorUserMessage(new Error("boom"))).toBeUndefined();
  });
});
