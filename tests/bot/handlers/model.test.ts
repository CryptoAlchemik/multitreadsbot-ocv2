import { describe, expect, it } from "vitest";
import { buildModelSelectionMenu } from "../../../src/bot/handlers/model.js";
import type { FavoriteModel, ModelSelectionLists } from "../../../src/model/types.js";

const makeModel = (modelID: string): FavoriteModel => ({ providerID: "provider", modelID });
const buttonCount = (keyboard: Awaited<ReturnType<typeof buildModelSelectionMenu>>): number =>
  keyboard.inline_keyboard.flat().length;

describe("buildModelSelectionMenu", () => {
  it("reserves exactly one model slot for the common Cancel button", async () => {
    const keyboard = await buildModelSelectionMenu(
      undefined,
      {
        favorites: [],
        recent: [],
        available: Array.from({ length: 100 }, (_, index) => makeModel(`cancel-${index}`)),
      },
      { withCancel: true },
    );

    expect(buttonCount(keyboard)).toBe(99);
    expect(keyboard.inline_keyboard.flat().at(-1)?.callback_data).toBe("model:provider:cancel-97");
  });

  it("reserves Cancel alongside the Search slot", async () => {
    const keyboard = await buildModelSelectionMenu(
      undefined,
      {
        favorites: [],
        recent: [],
        available: Array.from({ length: 100 }, (_, index) => makeModel(`search-${index}`)),
      },
      { withCancel: true, withSearch: true, reservedButtons: 1 },
    );

    expect(buttonCount(keyboard)).toBe(98);
    expect(keyboard.inline_keyboard.flat().at(-1)?.callback_data).toBe("model:provider:search-96");
  });

  it("caps total buttons while keeping favorites then recent ahead of available", async () => {
    const favorites = [makeModel("favorite")];
    const recent = [makeModel("recent")];
    const available = Array.from({ length: 100 }, (_, index) => makeModel(`available-${index}`));
    const lists: ModelSelectionLists = { favorites, recent, available };

    const keyboard = await buildModelSelectionMenu(undefined, lists);

    expect(buttonCount(keyboard)).toBeLessThanOrEqual(100);
    const callbacks = keyboard.inline_keyboard.flat().map((button) => button.callback_data);
    expect(callbacks.slice(1, 3)).toEqual(["model:provider:favorite", "model:provider:recent"]);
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

  it("reserves the requested slots beyond the model buttons", async () => {
    const lists: ModelSelectionLists = {
      favorites: [],
      recent: [],
      available: Array.from({ length: 100 }, (_, index) => makeModel(`available-${index}`)),
    };

    expect(
      buttonCount(
        await buildModelSelectionMenu(undefined, lists, {
          withSearch: false,
          reservedButtons: 1,
        }),
      ),
    ).toBe(99);
  });

  it.each([100, 1000])(
    "reserves the search slot when reserving %i buttons",
    async (reservedButtons) => {
      const keyboard = await buildModelSelectionMenu(
        undefined,
        { favorites: [], recent: [], available: [makeModel("only")] },
        { reservedButtons },
      );

      expect(buttonCount(keyboard)).toBe(1);
      expect(buttonCount(keyboard) - 1).toBe(0);
    },
  );

  it("reserves all 100 buttons when search is disabled", async () => {
    const keyboard = await buildModelSelectionMenu(
      undefined,
      { favorites: [], recent: [], available: [makeModel("only")] },
      { withSearch: false, reservedButtons: 100 },
    );

    expect(buttonCount(keyboard)).toBe(0);
  });

  it.each([98, 99, 100])(
    "clamps reservedButtons=%i against the search slot",
    async (reservedButtons) => {
      const keyboard = await buildModelSelectionMenu(
        undefined,
        {
          favorites: [],
          recent: [],
          available: Array.from({ length: 100 }, (_, i) => makeModel(`m${i}`)),
        },
        { reservedButtons },
      );

      const models = buttonCount(keyboard) - 1;
      const clampedReservations = Math.min(99, reservedButtons);
      expect(models + clampedReservations + 1).toBeLessThanOrEqual(100);
      expect(models).toBe(99 - clampedReservations);
    },
  );

  it("keeps exact boundaries of 99, 100, and 101 total buttons", async () => {
    const buttonTotalForModels = async (count: number): Promise<number> =>
      buttonCount(
        await buildModelSelectionMenu(undefined, {
          favorites: [],
          recent: [],
          available: Array.from({ length: count }, (_, index) => makeModel(`m${index}`)),
        }),
      );

    expect(await buttonTotalForModels(98)).toBe(99);
    expect(await buttonTotalForModels(99)).toBe(100);
    expect(await buttonTotalForModels(100)).toBe(100);
  });

  it("returns only the search button for empty model lists", async () => {
    expect(
      buttonCount(
        await buildModelSelectionMenu(undefined, { favorites: [], recent: [], available: [] }),
      ),
    ).toBe(1);
  });

  it("preserves duplicate models across categories in priority order", async () => {
    const duplicate = makeModel("same");
    const keyboard = await buildModelSelectionMenu(undefined, {
      favorites: [duplicate],
      recent: [duplicate],
      available: [duplicate],
    });

    expect(keyboard.inline_keyboard.flat().map((button) => button.callback_data)).toEqual([
      "model:search",
      "model:provider:same",
      "model:provider:same",
      "model:provider:same",
    ]);
  });

  it("uses custom callback data for every retained model", async () => {
    const keyboard = await buildModelSelectionMenu(
      undefined,
      { favorites: [], recent: [], available: [makeModel("custom")] },
      { callbackData: (model) => `picked:${model.modelID}` },
    );

    expect(keyboard.inline_keyboard.flat().at(-1)?.callback_data).toBe("picked:custom");
  });

  it("keeps catalogs below capacity intact", async () => {
    const lists: ModelSelectionLists = {
      favorites: [makeModel("favorite")],
      recent: [makeModel("recent")],
      available: [makeModel("available")],
    };

    const callbacks = (await buildModelSelectionMenu(undefined, lists)).inline_keyboard
      .flat()
      .map((button) => button.callback_data);

    expect(callbacks).toEqual([
      "model:search",
      "model:provider:favorite",
      "model:provider:recent",
      "model:provider:available",
    ]);
  });

  it("keeps custom callbacks for model buttons", async () => {
    const keyboard = await buildModelSelectionMenu(
      undefined,
      { favorites: [], recent: [], available: [makeModel("custom")] },
      { callbackData: (model) => `picked:${model.modelID}` },
    );

    expect(keyboard.inline_keyboard.flat().at(-1)?.callback_data).toBe("picked:custom");
  });

  it.each([
    ["negative", -1, 99, true],
    ["over limit", 101, 0, true],
    ["NaN", Number.NaN, 99, true],
    ["infinity", Number.POSITIVE_INFINITY, 99, true],
    ["fractional", 1.9, 98, true],
    ["search enabled", 1, 98, true],
    ["search disabled", 1, 99, false],
  ])(
    "clamps reserved button count for %s",
    async (_case, reservedButtons, expectedModels, withSearch) => {
      const keyboard = await buildModelSelectionMenu(
        undefined,
        {
          favorites: [],
          recent: [],
          available: Array.from({ length: 101 }, (_, index) => makeModel(`reserve-${index}`)),
        },
        { reservedButtons, withSearch },
      );

      const callbacks = keyboard.inline_keyboard.flat().map((button) => button.callback_data);
      expect(callbacks).toHaveLength(expectedModels + Number(withSearch));
      expect(callbacks.length).toBeLessThanOrEqual(100);
    },
  );
});
