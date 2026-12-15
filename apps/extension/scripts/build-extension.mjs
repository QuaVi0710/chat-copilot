import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const extRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const configs = [
  "vite.sidepanel.config.ts",
  "vite.background.config.ts",
  "vite.content.config.ts",
];

for (const configFile of configs) {
  await build({
    configFile: resolve(extRoot, configFile),
  });
}
