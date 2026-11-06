import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatBookProgressLabel } from "../../src/book/progress-label.js";
import { setRuntimeLocale } from "../../src/i18n/index.js";

describe("book progress label", () => {
  beforeEach(() => setRuntimeLocale("ru"));
  afterEach(() => setRuntimeLocale("en"));
  it("separates the overall fragment ordinal from a source chapter part", () => {
    const label = formatBookProgressLabel({
      current: 5,
      total: 34,
      title: "Глава 4 (part 1/2)",
      done: 4,
      subChunks: 4,
    });

    expect(label).toContain("Фрагмент 5/34");
    expect(label).toContain("Глава 4, часть 1/2");
    expect(label).toContain("подчасть 4/4");
  });

  it("does not invent a structural part for an ordinary chapter", () => {
    const label = formatBookProgressLabel({
      current: 6,
      total: 34,
      title: "Глава 6",
      done: 1,
      subChunks: 1,
    });

    expect(label).toContain("Фрагмент 6/34");
    expect(label).toContain("Глава 6");
    expect(label).toContain("подчасть 1/1");
  });
});
