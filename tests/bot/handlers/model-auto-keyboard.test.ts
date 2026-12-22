import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  setDialogAutoTierMock: vi.fn(async () => undefined),
  setDialogModelSourceMock: vi.fn(async () => undefined),
  selectModelMock: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", () => ({
  setDialogAutoTier: mocked.setDialogAutoTierMock,
  setDialogModelSource: mocked.setDialogModelSourceMock,
  getDialogAutoTier: vi.fn(() => "M"),
  getDialogModelSource: vi.fn(() => "auto"),
}));

vi.mock("../../../src/model/manager.js", () => ({
  selectModel: mocked.selectModelMock,
  getModelSelectionLists: vi.fn(async () => ({ favorites: [], recent: [], available: [] })),
}));

import { buildModelSelectionMenu, handleAutoTierCallback } from "../../../src/bot/handlers/model.js";

describe("bot/handlers/model Auto S/M/L keyboard", () => {
  beforeEach(() => {
    mocked.setDialogAutoTierMock.mockClear();
    mocked.setDialogModelSourceMock.mockClear();
    mocked.selectModelMock.mockClear();
  });

  it("offers an Auto S, M and L row whose callbacks carry the tier", async () => {
    const keyboard = await buildModelSelectionMenu(undefined, { favorites: [], recent: [], available: [] }, { withSearch: false });
    const callbacks = keyboard.inline_keyboard.flat().map((button) => ("callback_data" in button ? button.callback_data : ""));
    expect(callbacks).toEqual(expect.arrayContaining(["model:auto:S", "model:auto:M", "model:auto:L"]));
  });

  it("selecting an Auto tier stores auto provenance with that tier for the dialog", async () => {
    await handleAutoTierCallback("dm:500", "L");
    expect(mocked.setDialogAutoTierMock).toHaveBeenCalledWith("dm:500", "L");
    expect(mocked.setDialogModelSourceMock).not.toHaveBeenCalledWith("dm:500", "pinned");
  });
});
