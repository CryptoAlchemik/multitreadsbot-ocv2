import fs from "node:fs/promises";
import path from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";

const GOAL_PIN_FILE_NAME = "goal-pins.json";

export interface GoalPin {
  sessionId: string;
  messageId: number;
}

type GoalPinMap = Record<string, GoalPin>;

let writeQueue: Promise<void> = Promise.resolve();

function getGoalPinFilePath(): string {
  return path.join(getRuntimePaths().appHome, GOAL_PIN_FILE_NAME);
}

async function readGoalPins(): Promise<GoalPinMap> {
  try {
    const raw = await fs.readFile(getGoalPinFilePath(), "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as GoalPinMap) : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn("[GoalPin] Failed to read goal pin store", error);
    }
    return {};
  }
}

async function writeGoalPins(pins: GoalPinMap): Promise<void> {
  const filePath = getGoalPinFilePath();
  const tmpPath = `${filePath}.tmp`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(tmpPath, JSON.stringify(pins, null, 2));
  await fs.rename(tmpPath, filePath);
}

function updateGoalPins(update: (pins: GoalPinMap) => void): Promise<void> {
  const next = writeQueue.then(async () => {
    const pins = await readGoalPins();
    update(pins);
    await writeGoalPins(pins);
  });
  writeQueue = next.catch(() => undefined);
  return next;
}

export async function getGoalPin(scopeKey: string): Promise<GoalPin | null> {
  const pins = await readGoalPins();
  return pins[scopeKey] ?? null;
}

export async function setGoalPin(scopeKey: string, pin: GoalPin): Promise<void> {
  await updateGoalPins((pins) => {
    pins[scopeKey] = pin;
  });
}

export async function removeGoalPin(scopeKey: string): Promise<void> {
  await updateGoalPins((pins) => {
    delete pins[scopeKey];
  });
}
