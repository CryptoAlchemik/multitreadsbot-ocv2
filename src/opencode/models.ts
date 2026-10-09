import type { ModelInfo as ClientModelInfo } from "@opencode/client";
import type { OpenCodeClientV2 } from "./client.js";

export type OpenCodeModelInfo = ClientModelInfo;
export type OpenCodeModelCapabilities = ClientModelInfo["capabilities"];

export async function listModels(
  client: OpenCodeClientV2,
  directory?: string,
): Promise<OpenCodeModelInfo[]> {
  const response = await client.model.list(directory ? { location: { directory } } : {});
  return [...response.data];
}

export async function findModel(
  client: OpenCodeClientV2,
  providerID: string,
  modelID: string,
  directory?: string,
): Promise<OpenCodeModelInfo | null> {
  const models = await listModels(client, directory);
  return (
    models.find((model) => model.providerID === providerID && model.modelID === modelID) ?? null
  );
}

export function groupModelsByProvider(
  models: readonly OpenCodeModelInfo[],
): Map<string, OpenCodeModelInfo[]> {
  const grouped = new Map<string, OpenCodeModelInfo[]>();
  for (const model of models) {
    const list = grouped.get(model.providerID) ?? [];
    list.push(model);
    grouped.set(model.providerID, list);
  }
  return grouped;
}
