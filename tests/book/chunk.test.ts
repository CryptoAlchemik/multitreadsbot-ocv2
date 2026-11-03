import { describe, it, expect } from "vitest";
import {
  cleanBookText,
  splitInHalf,
  splitIntoSubchunks,
  splitIntoLogicalChunks,
} from "../../src/book/chunk.js";

describe("cleanBookText", () => {
  it("normalizes unicode, zero-width chars and soft hyphens", () => {
    const raw = "За\u00ADго\u200Bло\uFEFFвок\r\n\r\n\r\nТекст   со   пробелами.\u00A0";
    const cleaned = cleanBookText(raw);
    expect(cleaned).toBe("Заголовок\n\nТекст со пробелами.");
  });

  it("collapses multiple newlines to double newline", () => {
    const raw = "Para 1\n\n\n\n\nPara 2\n\n\nPara 3";
    expect(cleanBookText(raw)).toBe("Para 1\n\nPara 2\n\nPara 3");
  });
});

describe("splitInHalf", () => {
  it("returns null for text <= 600 chars", () => {
    const shortText = "Короткий текст. Всего пара предложений.";
    expect(splitInHalf(shortText)).toBeNull();
  });

  it("splits at the sentence boundary nearest the middle", () => {
    const s1 = "Первое предложение о природе и погоде. ".repeat(10);
    const s2 = "Второе предложение о книгах и поэтах. ".repeat(10);
    const text = s1.trim() + " " + s2.trim();
    expect(text.length).toBeGreaterThan(600);

    const res = splitInHalf(text);
    expect(res).not.toBeNull();
    if (res) {
      const [left, right] = res;
      expect(left.endsWith(".")).toBe(true);
      expect(left.length + right.length).toBeLessThanOrEqual(text.length);
      expect(Math.abs(left.length - right.length)).toBeLessThan(text.length * 0.3);
    }
  });
});

describe("splitIntoSubchunks", () => {
  it("does not split on abbreviations or initials", () => {
    const text =
      "А. С. Пушкин родился в 1799 г. в Москве. Он был великим поэтом, драматургом и т.д. " +
      "Его произведения известны во всем мире. Это классика литературы.";
    const chunks = splitIntoSubchunks(text, { target: 120, max: 200 });
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    for (const chunk of chunks) {
      expect(chunk).not.toMatch(/^С\. Пушкин/);
      expect(chunk).not.toMatch(/^в Москве/);
    }
  });

  it("packs paragraphs greedily up to target", () => {
    const p1 = "A".repeat(1500) + ".";
    const p2 = "B".repeat(1500) + ".";
    const p3 = "C".repeat(1500) + ".";
    const text = `${p1}\n\n${p2}\n\n${p3}`;
    const chunks = splitIntoSubchunks(text, { target: 3500, max: 4500 });
    expect(chunks.length).toBe(2);
    expect(chunks[0]).toContain(p1);
    expect(chunks[0]).toContain(p2);
    expect(chunks[1]).toBe(p3);
  });
});

describe("splitIntoLogicalChunks", () => {
  it("prefers chapter headings when available", () => {
    const head1 = "Глава 1. Начало";
    const body1 = "Слово ".repeat(20);
    const head2 = "Глава 2. Продолжение";
    const body2 = "Дело ".repeat(20);
    const full = `${head1}\n\n${body1}\n\n${head2}\n\n${body2}`;

    const chunks = splitIntoLogicalChunks(full, { min: 40, target: 120, max: 180 });
    expect(chunks.length).toBe(2);
    expect(chunks[0]).toContain("Глава 1");
    expect(chunks[1].startsWith("Глава 2")).toBe(true);
  });

  it("preserves all text without losing or duplicating words", () => {
    const sentences = [
      "Первое предложение книги.",
      "Второе предложение книги описывает героев.",
      "Третье предложение книги описывает сюжет.",
      "Четвертое предложение книги переходит к финалу.",
      "Пятое предложение завершает первую часть.",
      "Шестое предложение начинает вторую часть.",
    ];
    const full = sentences.join(" ");

    const chunks = splitIntoLogicalChunks(full, { min: 30, target: 60, max: 90 });
    expect(chunks.length).toBeGreaterThan(1);

    const reassembled = chunks.join(" ");
    const wordsOriginal = full.split(/\s+/).filter(Boolean);
    const wordsReassembled = reassembled.split(/\s+/).filter(Boolean);
    expect(wordsReassembled).toEqual(wordsOriginal);
  });

  const RUSSIAN_SENTENCES = [
    "В тихом городке на берегу широкой реки жизнь текла неторопливо и размеренно.",
    "Каждое утро начиналось с колокольного звона старой церкви на высоком зеленом холме.",
    "Жители выходили на мощеные улицы, открывали лавки и приветствовали соседей теплой улыбкой.",
    "Маленькие дети весело бежали в школу через тенистый липовый парк, шурша листьями.",
    "Старый мастер чинил старинные часы в своей уютной мастерской с резными ставнями.",
    "Ветер с реки приносил приятную прохладу, запах цветущей сирени и сосновой смолы.",
    "Вечерами на набережной собирались поэты, музыканты и задумчивые путешественники.",
    "Они негромко обсуждали прочитанные книги, спорили об искусстве и любовались закатом.",
  ];

  function makeProse(targetLength: number, withParagraphs = true): string {
    const parts: string[] = [];
    let cur = 0;
    let i = 0;
    let inPara = 0;
    while (cur < targetLength) {
      const s = RUSSIAN_SENTENCES[i % RUSSIAN_SENTENCES.length];
      i++;
      inPara++;
      const sep = parts.length === 0 ? "" : withParagraphs && inPara >= 4 ? "\n\n" : " ";
      if (sep === "\n\n") inPara = 0;
      parts.push(sep + s);
      cur += sep.length + s.length;
    }
    const full = parts.join("");
    return full.slice(0, targetLength);
  }

  const standardSizes = [25_000, 45_000, 59_000, 60_000, 61_000, 110_000, 120_018, 150_000];

  for (const size of standardSizes) {
    it(`splits ~${size} char prose into valid [20000, 30000] pieces without losing text`, () => {
      const text = makeProse(size, true);
      const chunks = splitIntoLogicalChunks(text);

      expect(chunks.length).toBeGreaterThanOrEqual(1);
      for (const chunk of chunks) {
        expect(chunk.length).toBeGreaterThanOrEqual(20_000);
        expect(chunk.length).toBeLessThanOrEqual(30_000);
      }

      const origWords = text.split(/\s+/).filter(Boolean);
      const chunkWords = chunks.join(" ").split(/\s+/).filter(Boolean);
      expect(chunkWords).toEqual(origWords);
    });
  }

  it("handles 31k chars preferring max bound when ceil(total/max) > floor(total/min)", () => {
    const text = makeProse(31_000, true);
    const chunks = splitIntoLogicalChunks(text);

    expect(chunks.length).toBe(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(30_000);
      expect(chunk.length).toBeGreaterThan(0);
    }

    const origWords = text.split(/\s+/).filter(Boolean);
    const chunkWords = chunks.join(" ").split(/\s+/).filter(Boolean);
    expect(chunkWords).toEqual(origWords);
  });

  it("splits text without paragraph breaks into valid [20000, 30000] pieces", () => {
    const text = makeProse(120_018, false);
    const chunks = splitIntoLogicalChunks(text);

    expect(chunks.length).toBe(5);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThanOrEqual(20_000);
      expect(chunk.length).toBeLessThanOrEqual(30_000);
    }

    const origWords = text.split(/\s+/).filter(Boolean);
    const chunkWords = chunks.join(" ").split(/\s+/).filter(Boolean);
    expect(chunkWords).toEqual(origWords);
  });

  it("prefers 'Глава N' headings as cut points when within the window", () => {
    const parts: string[] = [];
    const chapterCount = 5;
    for (let c = 1; c <= chapterCount; c++) {
      parts.push(`Глава ${c}. Повествование ${c}\n\n` + makeProse(24_000, true));
    }
    const text = parts.join("\n\n");
    const chunks = splitIntoLogicalChunks(text);

    expect(chunks.length).toBe(chapterCount);
    for (let i = 0; i < chunks.length; i++) {
      expect(chunks[i].length).toBeGreaterThanOrEqual(20_000);
      expect(chunks[i].length).toBeLessThanOrEqual(30_000);
      if (i > 0) {
        expect(chunks[i].startsWith(`Глава ${i + 1}`)).toBe(true);
      }
    }

    const origWords = text.split(/\s+/).filter(Boolean);
    const chunkWords = chunks.join(" ").split(/\s+/).filter(Boolean);
    expect(chunkWords).toEqual(origWords);
  });
});
