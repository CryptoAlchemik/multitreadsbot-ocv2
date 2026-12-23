import { describe, expect, it } from "vitest";
import { buildModelSelectionMenu } from "../../../src/bot/handlers/model.js";
import type { FavoriteModel, ModelSelectionLists } from "../../../src/model/types.js";

const makeModel = (modelID: string): FavoriteModel => ({ providerID: "provider", modelID });
const buttonCount = (keyboard: Awaited<ReturnType<typeof buildModelSelectionMenu>>): number =>
  keyboard.inline_keyboard.flat().length;

describe("buildModelSelectionMenu", () => {
  it("caps total buttons while keeping favorites then recent ahead of available", async () => {
    const favorites = [makeModel("favorite")];
    const recent = [makeModel("recent")];
    const available = Array.from({ length: 100 }, (_, index) => makeModel(`available-${index}`));
    const lists: ModelSelectionLists = { favorites, recent, available };

    const keyboard = await buildModelSelectionMenu(undefined, lists);

    expect(buttonCount(keyboard)).toBeLessThanOrEqual(100);
    const callbacks = keyboard.inline_keyboard.flat().map((button) => button.callback_data);
    expect(callbacks.slice(1, 3)).toEqual([
      "model:provider:favorite",
      "model:provider:recent",
    ]);
    expect(callbacks.at(-1)).toBe("model:provider:available-96");
  });

  it("keeps a catalog of 100 available models within the button limit", async () => {
    const lists: ModelSelectionLists = {
      favorites: [],
      recent: [],
      available: Array.from({ length: 100 }, (_, index) => makeModel(`available-${index}`)),
    };

    expect(buttonCount(await buildModelSelectionMenu(undefined, lists))).toBeLessThanOrEqual(100);
  });

  it("applies the same cap when the search button is disabled", async () => {
    const lists: ModelSelectionLists = {
      favorites: [],
      recent: [],
      available: Array.from({ length: 100 }, (_, index) => makeModel(`available-${index}`)),
    };

    expect(
      buttonCount(await buildModelSelectionMenu(undefined, lists, { withSearch: false })),
    ).toBeLessThanOrEqual(100);
  });
});
