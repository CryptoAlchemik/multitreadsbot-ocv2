import fs from "node:fs";
import path from "node:path";

export function resolveMcpDownloadRoot(configured: string): string {
  const root = path.resolve(configured);
  let current = path.parse(root).root;
  for (const component of root.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error("MCP_TELEGRAM_DOWNLOAD_ROOT must be a canonical directory without symlinks");
    }
  }
  if (fs.realpathSync(root) !== root) {
    throw new Error("MCP_TELEGRAM_DOWNLOAD_ROOT must be canonical");
  }
  return root;
}
