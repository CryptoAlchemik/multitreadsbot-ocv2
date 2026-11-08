import { interactionManager } from "../../interaction/manager.js";
import type { ModelStatus } from "../../stt/availability.js";
import type { SttSettings } from "../../stt/model.js";

export const WHISPER_MODEL_MENU = "whisper_model";
export const IDLE_INPUT_TIMEOUT_MS = 5 * 60 * 1000;
export const MENU_TIMEOUT_MS = 30 * 60 * 1000;

export interface MenuState {
  userId: number;
  menuMessageId: number;
  staged: SttSettings;
  /** Backend state of the staged model as last read. */
  view: ModelStatus;
}

export function readMenuState(scopeKey: string): MenuState | null {
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.metadata.menu !== WHISPER_MODEL_MENU) {
    return null;
  }
  return {
    userId: state.metadata.userId as number,
    menuMessageId: state.metadata.menuMessageId as number,
    staged: state.metadata.staged as SttSettings,
    view: state.metadata.view as ModelStatus,
  };
}

export function toMetadata(menu: MenuState): Record<string, unknown> {
  return {
    menu: WHISPER_MODEL_MENU,
    userId: menu.userId,
    menuMessageId: menu.menuMessageId,
    staged: menu.staged,
    view: menu.view,
  };
}

/** Stores the menu state. `mixed` waits for idle minutes text and also accepts button presses. */
export function saveMenu(
  scopeKey: string,
  menu: MenuState,
  expectedInput: "callback" | "mixed",
): void {
  interactionManager.transition(
    {
      expectedInput,
      expiresInMs: expectedInput === "mixed" ? IDLE_INPUT_TIMEOUT_MS : MENU_TIMEOUT_MS,
      metadata: toMetadata(menu),
    },
    scopeKey,
  );
}
