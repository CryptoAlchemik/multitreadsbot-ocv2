// Records the version the code was actually built from, so the running bot reports
// the build and not whatever package.json says after a later `npm version`.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("package.json", root), "utf-8"));

let commit = null;
try {
  commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: root,
    encoding: "utf-8",
  }).trim();
} catch {
  // Built outside a git checkout.
}

writeFileSync(
  new URL("dist/build-info.json", root),
  `${JSON.stringify({ version, commit, builtAt: new Date().toISOString() }, null, 2)}\n`,
);
