import { t } from "../i18n/index.js";
import type { ServerConfig } from "./types.js";

export function formatServerLabel(server: Pick<ServerConfig, "name"> | undefined): string {
  return t("common.server_label", { server: server?.name ?? t("common.unknown") });
}
