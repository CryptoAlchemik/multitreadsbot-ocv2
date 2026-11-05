import { loadOrCreateKeyIdSecret } from "../../src/book/key-id-secret.js";
import { loadGeminiKeyCatalog } from "../../src/book/key-pool.js";

/**
 * Resolves the opaque ID the catalog assigns to `apiKey`, using the same
 * per-install secret file production reads from `appHome`.
 */
export async function keyIdFor(
  keysDir: string,
  primaryKey: string,
  apiKey: string,
  appHome: string,
): Promise<string> {
  const idSecret = await loadOrCreateKeyIdSecret(appHome);
  const catalog = await loadGeminiKeyCatalog({ keysDir, primaryKey, idSecret });
  const entry = catalog.entries.find((candidate) => candidate.apiKey === apiKey);
  if (!entry) throw new Error("Fixture key is not in the catalog");
  return entry.id;
}
