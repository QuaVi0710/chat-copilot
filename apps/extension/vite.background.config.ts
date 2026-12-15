import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const rootDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(rootDir, "../..");

export default defineConfig({
  root: rootDir,
  publicDir: false,
  resolve: {
    conditions: ["development"],
    alias: {
      "@chat-copilot/core": resolve(repoRoot, "packages/core/src/index.ts"),
    },
  },
  build: {
    outDir: resolve(rootDir, "dist"),
    emptyOutDir: false,
    lib: {
      entry: resolve(rootDir, "src/background/index.ts"),
      formats: ["es"],
      fileName: () => "background.js",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
