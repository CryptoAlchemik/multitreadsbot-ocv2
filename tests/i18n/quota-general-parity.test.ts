import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, t } from "../../src/i18n/index.js";

// Every General quota notice key must render in every supported locale with its placeholders.
describe.each(SUPPORTED_LOCALES)("General quota notice keys (%s)", (locale) => {
  it("renders the profile change with both profile names", () => {
    const text = t("quotas.general.profile_changed", { from: "FROMX", to: "TOX" }, locale);
    expect(text).toContain("FROMX");
    expect(text).toContain("TOX");
  });

  it("renders protection started with the remaining percent and reset time", () => {
    const text = t("quotas.general.protection_started", { percent: 12, reset: "RESETX" }, locale);
    expect(text).toContain("12");
    expect(text).toContain("RESETX");
  });

  it("renders protection started for unknown evidence without a percent", () => {
    const text = t("quotas.general.protection_unknown", undefined, locale);
    expect(text).not.toBe("quotas.general.protection_unknown");
    expect(text.length).toBeGreaterThan(0);
  });

  it("renders restored with the fresh remaining percent", () => {
    const text = t("quotas.general.protection_restored", { percent: 80 }, locale);
    expect(text).toContain("80");
  });
});
